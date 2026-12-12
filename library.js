'use strict';
const main = document.querySelector('main'), dialog = document.querySelector('dialog');
const number = new Intl.NumberFormat('ko-KR'), fmt = n => number.format(n);
const esc = value =>
    String(value ?? '')
        .replace(
            /[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'}[c]));
const prefix = 'clockchoco.library.v1.', entry = prefix + 'item.';
const emptyScope = () => ({group: '', category: '', topic: '', subtopic: ''});
const questions = [], byId = new Map(), records = new Map();
const order = [
  '언어논리', '자료해석', '상황판단', '컴퓨터구조', '운영체제', '자료구조', '알고리즘', '프로그래밍언어',
  '데이터베이스', '소프트웨어공학', '네트워크', '정보보호', '인공지능·데이터분석', '최신IT·정보시스템',
  '의사소통능력', '수리능력', '문제해결능력', '자기관리능력', '대인관계능력', '디지털능력', '직업윤리',
  '[구체계 보완] 자원관리능력', '[구체계 보완] 조직이해능력', '[구체계 보완] 기술능력'
];
const glyphs = ['Aa', '▥', '◇', '⌘', '⊞', '⌬', 'ƒ', '{ }', '▤', '⎔', '◎', '◈', '✧', '▦',
  '≡', '∑', '❖', '◔', '⋈', '⬡', '◈', '▣', '◫', '⌘'];
const circledNums = ['①', '②', '③', '④', '⑤'];
const stateNames = {
  empty: '미풀이',
  right: '정답',
  wrong: '오답',
  pending: '채점 대기'
};
const rangeFields = Object.keys(emptyScope());
const goals = window.LibraryGoals;
let study = emptyScope(), draft = emptyScope(), tab = 'PSAT';
let expandedPath = [], pendingReset = null;
let selectedGoalDate = '', calendarYear = 0, calendarMonth = 0, lastKnownStudyDate = '';
let editingGoalId = null, memoTimer = null, rescheduleStudyDay = null;
let goalFormMode = 'scope', goalReturnToManage = false;
let goalDraft = {group: '', category: '', topic: '', subtopic: '', target: 10, rightOnly: false, title: '', type: 'check', unit: '회'};
let current, pool = [], index = 0, listPage = 0, listStatus = '', listed = [];
let historyTab = '', historyGroup = '', historyCategory = '', historySort = 'recent', historyPage = 0;
let review = null;
let editing = false, memoryOnly = false, toastTimer;
let syncState = 'local';
let syncReady = false;
let booting = true;
let deferredView = false;
let deferredCursor = '';
const codePattern = /^[A-Za-z0-9_-]{43}$/;
const incomingPair = /^#pair=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1];
if (incomingPair) history.replaceState(null, '', location.pathname + location.search);
const syncLabels = {
  local: '이 기기에 저장', connecting: '기기 연결 중', syncing: '진도 동기화 중',
  synced: '기기 동기화 완료', offline: '연결되면 동기화', error: '동기화 확인 필요'
};
const percent = (a, b) => b ? Number((a / b * 100).toFixed(2)) : 0;
const scopeName = s => s.subtopic || s.topic || s.category || s.group || '전체 문제';
const compareRangeNames = new Intl.Collator('ko-KR', {numeric: true}).compare;
function rangeNames(items, field) {
  const names = [...new Set(items.map(q => q[field]).filter(Boolean))];
  // A question moved from another subject should not determine a chapter's position in the menu.
  return field === 'topic' || field === 'subtopic' ? names.sort(compareRangeNames) : names;
}
const filtered = s => questions.filter(q => Object.keys(s).every(k => !s[k] || q[k] === s[k]));
const getLast = () => byId.get(read(prefix + 'last', null)) || filtered(study)[0] || questions[0];
function read(k, fallback) {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? fallback;
  } catch {
    return fallback;
  }
}
function persist(k, v, sync = true) {
  try {
    if (v === null)
      localStorage.removeItem(k);
    else
      localStorage.setItem(k, JSON.stringify(v));
  } catch {
    memoryOnly = true;
    toast('저장 공간을 사용할 수 없어 현재 탭에서만 기록됩니다.');
  }
  if (sync && syncReady) window.LibrarySync.record(k.slice(prefix.length), v);
}
function hydrate() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(entry) && byId.has(k.slice(entry.length))) {
        const r = read(k, null);
        if (r && typeof r === 'object')
          records.set(k.slice(entry.length), r);
      }
    }
  } catch {
    memoryOnly = true;
  }
}
const koreaOffsetMs = 9 * 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;
function currentStudyDay() {
  return goals ? goals.getStudyDateKey() : new Date(Date.now() + koreaOffsetMs).toISOString().slice(0, 10);
}
function save(answer, {draft = false} = {}) {
  const prev = records.get(current.id);
  const day = draft ? prev?.lastSolvedDay : currentStudyDay();
  const solvedAt = draft ? prev?.solvedAt : Date.now();
  const record = {...answer};
  if (day) record.lastSolvedDay = day;
  if (solvedAt) record.solvedAt = solvedAt;
  records.set(current.id, record);
  persist(entry + current.id, record);
}
function resetSingleQuestion(q) {
  if (!q) return false;
  const removed = records.delete(q.id);
  if (removed) {
    persist(entry + q.id, null);
    goals?.unrecordSolve?.(q);
    goals?.invalidateVirtual?.();
  }
  return removed;
}
function deviceSnapshot() {
  const result = {};
  for (const [id, value] of records) result['item.' + id] = value;
  for (const key of ['last', 'scope']) {
    const value = read(prefix + key, null);
    if (value !== null) result[key] = value;
  }
  if (goals) Object.assign(result, goals.snapshot());
  return result;
}
function isTextInputFocused() {
  const active = document.activeElement;
  if (!active) return false;
  return active.id === 'written' || active.id === 'daily-memo' || active.hasAttribute('data-goal-input');
}
function scopeDepth(scope) {
  if (scope.subtopic || (scope.group === 'PSAT' && scope.topic.includes(' · '))) return 4;
  if (scope.topic) return 3;
  return scope.category ? 2 : scope.group ? 1 : 0;
}
function questionScope(q, depth) {
  return scopeForPath(rangeFields.slice(0, depth).map(field => q[field]));
}
function restoreStudy() {
  const saved = read(prefix + 'scope', null);
  study = emptyScope();
  if (!saved) return;
  const previous = Object.fromEntries(rangeFields.map(field => [field, typeof saved[field] === 'string' ? saved[field] : '']));
  const depth = scopeDepth(previous), last = byId.get(read(prefix + 'last', null));
  let members = questions;
  for (const field of rangeFields.slice(0, depth)) {
    const children = members.filter(q => q[field] === previous[field]);
    if (!previous[field] || !children.length) {
      // A renamed or split range follows the same question where possible. A stale
      // cursor from another branch must not move an entire saved range to that branch.
      if (last && previous.group === last.group && (members.includes(last) ||
          last.category === previous.category || (previous.subtopic && previous.subtopic === last.subtopic)))
        study = questionScope(last, depth);
      else if (previous.subtopic) {
        const leaf = members.filter(q => q.subtopic === previous.subtopic);
        if (leaf.length && leaf.every(q => q.category === leaf[0].category && q.topic === leaf[0].topic))
          study = questionScope(leaf[0], 4);
      }
      break;
    }
    study[field] = previous[field];
    members = children;
  }
  if (rangeFields.some(k => study[k] !== previous[k])) persist(prefix + 'scope', study);
}
function applyDeviceChanges(changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (key.startsWith('item.')) {
      const id = key.slice(5);
      if (!byId.has(id)) continue;
      if (value === null) records.delete(id);
      else records.set(id, value);
    } else if (goals?.isGoalShortKey(key)) {
      goals.applyExternalKey(key, value);
    } else if (key !== 'scope' && key !== 'last') continue;
    persist(prefix + key, value, false);
  }
  if (booting) return;
  if (Object.keys(changes).some(k => k.startsWith('item.'))) goals?.invalidateVirtual?.();
  if ('goal.settings' in changes) rescheduleStudyDay?.();
  if ('scope' in changes || 'last' in changes) restoreStudy();
  deferredView = true;
  if ('last' in changes) deferredCursor = 'last';
  else if ('scope' in changes) deferredCursor = 'scope';
  refreshDeviceView();
}
function refreshDeviceView() {
  if (!deferredView) return;
  if (dialog.open || isTextInputFocused()) {
    refreshTodayCounts();
    return;
  }
  deferredView = false;
  if (location.hash.startsWith('#solve') && deferredCursor) {
    const items = filtered(study), anchor = getLast();
    const question = deferredCursor === 'last' || items.includes(anchor) ? anchor : items[0] || anchor;
    history.replaceState(null, '', '#solve/' + encodeURIComponent(question.id));
  }
  deferredCursor = '';
  render(false);
}
function setSyncState(status) {
  syncState = status;
  for (const tag of document.querySelectorAll('[data-sync-label]'))
    tag.textContent = syncLabels[status] || syncLabels.error;
}
function state(q) {
  const r = records.get(q.id);
  if (!r)
    return 'empty';
  if (r.pick && q.answer?.length)
    return q.answer.includes(r.pick) ? 'right' : 'wrong';
  return ['right', 'wrong'].includes(r.manual) ? r.manual : 'pending';
}
function stats(items) {
  const s = {right: 0, wrong: 0, pending: 0, empty: 0, today: 0, total: items.length};
  const day = currentStudyDay();
  for (const q of items) {
    s[state(q)]++;
    if (records.get(q.id)?.lastSolvedDay === day) s.today++;
  }
  s.done = s.total - s.empty;
  return s;
}
function toast(s) {
  const el = document.querySelector('#toast');
  el.textContent = s;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
}
function options(values, sel, all) {
  return `<option value="">${all}</option>` +
      values.map(v => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
}
function rangeLabels(group) {
  if (group === 'NCS 모듈형')
    return {group: '문제집', category: '영역', topic: '하위능력', subtopic: '세부 개념'};
  return {group: '문제집', category: '과목', topic: group === '전공' ? '단원' : '유형',
          subtopic: group === '전공' ? '세부 주제' : '세부 유형'};
}
function filters(s) {
  let part = questions;
  const labels = rangeLabels(s.group);
  const fields = rangeFields.map(k => {
    const label = labels[k], values = rangeNames(part, k);
    if (!values.length || (k === 'topic' && !s.category) || (k === 'subtopic' && !s.topic))
      return '';
    if (s[k]) part = part.filter(q => q[k] === s[k]);
    return `<label>${label}<select data-field="${k}">${options(values, s[k], '모든 ' + label)}</select></label>`;
  });
  return `<div class="filters">${fields.join('')}</div>`;
}
function changeField(s, k, value) {
  const keys = Object.keys(emptyScope());
  s[k] = value;
  for (const field of keys.slice(keys.indexOf(k) + 1)) s[field] = '';
  if (k === 'category' && value)
    s.group = questions.find(q => q.category === value)?.group || s.group;
}
function meter(s) {
  return `<div class="bar" aria-hidden="true"><i style="width:${
      s.total ? s.done / s.total * 100 : 0}%"></i></div>`;
}
const studyDateFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short'
});
const todayText = count => `오늘 ${fmt(count)}문항`;
function todayCount(s, scope) {
  return `<span data-today="${scope}" title="한국 시간 기준 오늘 푼 문제 수">${todayText(s.today)}</span>`;
}
function scopeCounts(s, scope) {
  return `<span class="scope-counts">${todayCount(s, scope)}<span>누적 ${fmt(s.done)} / ${fmt(s.total)}문항</span></span>`;
}
function refreshTodayCounts() {
  const date = main.querySelector('.date');
  if (date) {
    date.textContent = goals ? goals.formatKoreanDate(currentStudyDay()) : studyDateFormat.format(new Date());
  }
  for (const count of document.querySelectorAll('[data-today]')) {
    let items;
    switch (count.dataset.today) {
      case 'all': items = questions; break;
      case 'group': items = filtered({group: tab}); break;
      case 'study': items = pool; break;
      case 'draft': items = filtered(draft); break;
      case 'range':
        items = filtered(scopeForPath(JSON.parse(count.closest('.range-row').dataset.path)));
        break;
    }
    count.textContent = todayText(stats(items).today);
  }
}
function metrics(s, rateLabel) {
  const cards = [
    {key: '', label: rateLabel, n: percent(s.done, s.total), u: '%', icon: '◎', tone: 'sage', count: s.done, hint: ''},
    {key: 'done', label: '풀이 기록', n: fmt(s.done), u: '문항', icon: '▤', tone: 'blue', count: s.done,
      hint: s.done ? (historyTab === 'done' ? '목록 접기 ▴' : '문항 보기 ▾') : '기록 없음'},
    {key: 'right', label: '정답', n: fmt(s.right), u: '문항', icon: '✓', tone: 'sage', count: s.right,
      hint: s.right ? (historyTab === 'right' ? '목록 접기 ▴' : '문항 보기 ▾') : '기록 없음'},
    {key: 'wrong', label: '오답', n: fmt(s.wrong), u: '문항', icon: '×', tone: 'clay', count: s.wrong,
      hint: s.wrong ? (historyTab === 'wrong' ? '목록 접기 ▴' : '다시 풀기 ▾') : '오답 없음'}
  ];
  return `<div class="metrics">${cards.map(c => {
    if (!c.key) {
      return `<div class="metric"><span>${c.label}</span><i class="${c.tone}" aria-hidden="true">${c.icon}</i><strong>${c.n}<small>${c.u}</small></strong></div>`;
    }
    const active = historyTab === c.key;
    const cls = ['metric', 'metric-btn', `metric-${c.key}`, active ? 'is-active' : '',
      c.key === 'wrong' && c.count > 0 ? 'has-wrong' : ''].filter(Boolean).join(' ');
    const disabled = !c.count && !active;
    return `<button type="button" class="${cls}" data-history-tab="${c.key}" aria-expanded="${active}" aria-controls="history-panel" ${disabled ? 'disabled' : ''}>
      <span>${c.label}</span><i class="${c.tone}" aria-hidden="true">${c.icon}</i><strong>${c.n}<small>${c.u}</small></strong><em class="metric-hint">${c.hint}</em>
    </button>`;
  }).join('')}</div>`;
}
function questionsForHistory(tabKey) {
  if (tabKey === 'done') return questions.filter(q => state(q) !== 'empty');
  if (tabKey === 'right') return questions.filter(q => state(q) === 'right');
  if (tabKey === 'wrong') return questions.filter(q => state(q) === 'wrong');
  return [];
}
function sortHistoryItems(items, sortMode) {
  if (sortMode === 'catalog') return items;
  const indexMap = new Map(items.map((q, i) => [q.id, i]));
  return [...items].sort((a, b) => {
    const ra = records.get(a.id), rb = records.get(b.id);
    const da = ra?.lastSolvedDay || '', db = rb?.lastSolvedDay || '';
    if (da !== db) return db.localeCompare(da);
    const ta = Number(ra?.solvedAt) || 0, tb = Number(rb?.solvedAt) || 0;
    if (ta !== tb) return tb - ta;
    return indexMap.get(a.id) - indexMap.get(b.id);
  });
}
function formatSolvedDayBadge(day) {
  if (!day) return '';
  if (day === currentStudyDay()) return '<span class="history-day is-today">오늘</span>';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const label = m ? `${Number(m[2])}월 ${Number(m[3])}일` : day;
  return `<span class="history-day">${esc(label)}</span>`;
}
function answerComparisonHtml(q, st, r) {
  const parts = [];
  if (r?.pick) {
    parts.push(`<span class="history-pick ${st}">내 답 ${esc(formatAnswerLabel(q, r.pick))}</span>`);
  } else if (r?.text) {
    const preview = r.text.length > 28 ? r.text.slice(0, 28) + '…' : r.text;
    parts.push(`<span class="history-pick ${st}">내 답안: ${esc(preview)}</span>`);
  }
  if (q.answer?.length && (st === 'wrong' || !r?.pick)) {
    parts.push(`<span class="history-ans">정답 ${esc(q.answer.map(v => formatAnswerLabel(q, v)).join(' · '))}</span>`);
  }
  if (!parts.length && st === 'pending') {
    parts.push('<span class="history-pick pending">채점 대기</span>');
  }
  return parts.length ? `<div class="history-answers">${parts.join('<span class="history-sep" aria-hidden="true">·</span>')}</div>` : '';
}
function currentHistoryFilteredItems() {
  const allTabItems = questionsForHistory(historyTab);
  const groups = rangeNames(allTabItems, 'group');
  if (historyGroup && !groups.includes(historyGroup)) {
    historyGroup = '';
    historyCategory = '';
  }
  const byGroup = historyGroup ? allTabItems.filter(q => q.group === historyGroup) : allTabItems;
  const cats = rangeNames(byGroup, 'category');
  if (historyCategory && !cats.includes(historyCategory)) historyCategory = '';
  const items = historyCategory ? byGroup.filter(q => q.category === historyCategory) : byGroup;
  return {allTabItems, groups, byGroup, cats, sorted: sortHistoryItems(items, historySort)};
}
function historyPanelSection() {
  if (!historyTab) return '';
  const metaMap = {
    done: {title: '풀이 기록 문항', icon: '▤', tone: 'blue', empty: '풀이 기록이 없습니다.'},
    right: {title: '정답 문항', icon: '✓', tone: 'sage', empty: '정답으로 기록된 문항이 없습니다.'},
    wrong: {title: '오답 문항', icon: '×', tone: 'clay', empty: '남은 오답이 없습니다. 틀린 문제를 모두 해결했어요!'}
  };
  const meta = metaMap[historyTab];
  if (!meta) return '';
  const {allTabItems, groups, byGroup, cats, sorted} = currentHistoryFilteredItems();
  const isFiltered = Boolean(historyGroup || historyCategory);
  let subtitle = '';
  if (!allTabItems.length) {
    subtitle = meta.empty;
  } else if (isFiltered) {
    subtitle = `${fmt(sorted.length)}문항 표시 (전체 ${fmt(allTabItems.length)}문항)`;
  } else if (historyTab === 'done') {
    const st = stats(allTabItems);
    const parts = [`총 ${fmt(allTabItems.length)}문항`, `정답 ${fmt(st.right)}`, `오답 ${fmt(st.wrong)}`];
    if (st.pending) parts.push(`채점 대기 ${fmt(st.pending)}`);
    subtitle = parts.join(' · ');
  } else {
    subtitle = `총 ${fmt(allTabItems.length)}문항`;
  }

  const size = 20;
  const pages = Math.ceil(sorted.length / size);
  historyPage = pages ? Math.max(0, Math.min(historyPage, pages - 1)) : 0;
  const start = historyPage * size;
  const pageItems = sorted.slice(start, start + size);

  const groupOpts = `<option value="">모든 문제집 (${fmt(allTabItems.length)})</option>` +
    groups.map(g => {
      const cnt = allTabItems.filter(q => q.group === g).length;
      return `<option value="${esc(g)}" ${g === historyGroup ? 'selected' : ''}>${esc(g)} (${fmt(cnt)})</option>`;
    }).join('');
  const catOpts = `<option value="">모든 과목 (${fmt(byGroup.length)})</option>` +
    cats.map(c => {
      const cnt = byGroup.filter(q => q.category === c).length;
      return `<option value="${esc(c)}" ${c === historyCategory ? 'selected' : ''}>${esc(c)} (${fmt(cnt)})</option>`;
    }).join('');

  const rowsHtml = pageItems.length
    ? `<div class="history-list">${pageItems.map(q => {
        const st = state(q);
        const r = records.get(q.id);
        const tone = subjectTone(q.category);
        const crumb = [q.topic, q.subtopic].filter(Boolean).join(' › ');
        const stemPreview = isTextQuestion(q) && q.stem ? `<div class="history-stem">${esc(q.stem)}</div>` : '';
        return `<div class="history-row is-${st}">
          <button type="button" class="history-row-main" data-history-open="${esc(q.id)}">
            <div class="history-row-top">
              <span class="history-subj-pill ${tone}">${esc(q.category)}</span>
              <span class="history-state ${st}">${stateNames[st]}</span>
              ${crumb ? `<span class="history-crumb">${esc(crumb)}</span>` : ''}
              ${formatSolvedDayBadge(r?.lastSolvedDay)}
            </div>
            <div class="history-row-title"><strong>${esc(q.exam)} <span>${esc(q.number)}번</span></strong></div>
            ${stemPreview}
            ${answerComparisonHtml(q, st, r)}
          </button>
          <div class="history-row-actions">
            <button type="button" class="soft history-open-btn" data-history-open="${esc(q.id)}">보기</button>
            <button type="button" class="history-retry-btn${st === 'wrong' ? ' is-wrong' : ''}" data-history-retry="${esc(q.id)}">다시 풀기</button>
          </div>
        </div>`;
      }).join('')}</div>`
    : `<div class="history-empty"><p>${esc(meta.empty)}</p></div>`;

  const pagerHtml = pages > 1
    ? `<div class="history-pager">
        <button type="button" class="soft" data-act="history-prev" ${historyPage === 0 ? 'disabled' : ''}>← 이전</button>
        <span>${fmt(historyPage + 1)} / ${fmt(pages)} 페이지 · 총 ${fmt(sorted.length)}문항</span>
        <button type="button" class="soft" data-act="history-next" ${historyPage + 1 >= pages ? 'disabled' : ''}>다음 →</button>
      </div>`
    : '';

  const startBtn = sorted.length
    ? (historyTab === 'wrong'
        ? `<button type="button" class="history-retry-all" data-history-start="retry">오답 ${fmt(sorted.length)}문항 연속 다시 풀기 →</button>`
        : `<button type="button" class="soft" data-history-start="view">목록대로 보기 →</button>`)
    : '';

  return `<div class="panel history-panel is-${historyTab}" id="history-panel" role="region" aria-label="${esc(meta.title)}">
    <div class="history-head">
      <div class="history-head-left">
        <i class="history-badge-icon ${meta.tone}" aria-hidden="true">${meta.icon}</i>
        <div>
          <h3>${esc(meta.title)}</h3>
          <p class="history-sub">${esc(subtitle)}</p>
        </div>
      </div>
      <div class="history-head-actions">
        ${startBtn}
        <button type="button" class="soft history-close-btn" data-act="history-close">닫기</button>
      </div>
    </div>
    ${allTabItems.length ? `<div class="history-tools">
      <label>문제집<select id="history-group">${groupOpts}</select></label>
      <label>과목·영역<select id="history-category">${catOpts}</select></label>
      <label>정렬<select id="history-sort">
        <option value="recent" ${historySort === 'recent' ? 'selected' : ''}>최근 풀이순</option>
        <option value="catalog" ${historySort === 'catalog' ? 'selected' : ''}>과목·번호순</option>
      </select></label>
    </div>` : ''}
    ${rowsHtml}
    ${pagerHtml}
  </div>`;
}
function renderHomeProgress() {
  const s = stats(questions);
  return `<div class="section-title">
      <div class="progress-heading"><h2 id="home-progress-title">전체 학습 현황</h2>${todayCount(s, 'all')}</div>
      <button class="range-reset" data-reset="all" ${s.done ? '' : 'disabled'}>전체 기록 초기화</button></div>
      ${metrics(s, '전체 진도')}
      ${historyPanelSection()}`;
}
function refreshHomeProgress() {
  const el = main.querySelector('#home-progress');
  if (el) el.innerHTML = renderHomeProgress();
}
function startHistoryReview(targetId, {retrySession = false, resetTarget = false} = {}) {
  const {sorted} = currentHistoryFilteredItems();
  if (!sorted.length) {
    toast('표시할 문항이 없습니다.');
    return;
  }
  const target = (targetId && sorted.find(q => q.id === targetId)) || sorted[0];
  if (resetTarget) resetSingleQuestion(target);
  const title = historyTab === 'wrong'
    ? (retrySession ? '오답 다시 풀기' : '오답 문항')
    : historyTab === 'right' ? '정답 문항' : '풀이 기록';
  const scopeParts = [historyGroup, historyCategory].filter(Boolean);
  const subtitle = scopeParts.length
    ? `${scopeParts.join(' · ')} (${fmt(sorted.length)}문항)`
    : `전체 ${fmt(sorted.length)}문항`;
  review = {
    mode: historyTab,
    retry: retrySession,
    title,
    subtitle,
    ids: sorted.map(q => q.id),
    answeredIds: new Set(),
    peekedIds: new Set()
  };
  go(target);
}
function sheetArt() {
  return `<div class="sheet-art" aria-hidden="true"><div class="art-grid"></div><div class="back-sheet"></div><div class="front-sheet"><div class="sheet-edge"><b>Q.</b><i></i></div><div class="ink s1"></div><div class="ink s2"></div><div class="ink s3"></div><div class="sheet-answers"><span>1</span><span>2</span><span>3</span><span>4</span></div></div><div class="pencil"></div></div>`;
}
function scopeForPath(path) {
  const result = emptyScope();
  path.forEach((name, index) => { result[rangeFields[index]] = name; });
  return result;
}
function formatRangeTitle(name) {
  const token = '[구체계 보완] ';
  const pos = name.indexOf(token);
  if (pos < 0) return esc(name);
  const before = name.slice(0, pos);
  const after = name.slice(pos + token.length);
  return `${esc(before)}<span class="range-legacy-pill">구체계 보완</span>${esc(after)}`;
}
function rangeRows(items, parentPath) {
  const field = rangeFields[parentPath.length];
  const labels = rangeLabels(parentPath[0]);
  const isNcsRoot = parentPath.length === 1 && parentPath[0] === 'NCS 모듈형';
  let mainHeadShown = false, legacyHeadShown = false;
  return rangeNames(items, field).map(name => {
    const path = [...parentPath, name];
    const members = items.filter(q => q[field] === name);
    const s = stats(members);
    const childField = rangeFields[path.length];
    const children = childField ? rangeNames(members, childField) : [];
    const open = children.length > 0 && path.every((part, index) => expandedPath[index] === part);
    const counts = [`정답 ${fmt(s.right)}`, `오답 ${fmt(s.wrong)}`];
    if (s.pending) counts.push(`채점 대기 ${fmt(s.pending)}`);
    if (children.length) counts.unshift(`${fmt(children.length)}개 ${labels[childField]}`);
    const isLegacyArea = path.length === 2 && name.startsWith('[구체계 보완]');
    const markIndex = order.indexOf(name);
    const markTone = isLegacyArea ? 'amber' : ['sage','blue','clay','plum','wheat'][markIndex % 5];
    const mark = path.length === 2 && markIndex >= 0
      ? `<span class="subject-mark ${markTone}" aria-hidden="true">${esc(glyphs[markIndex])}</span>` : '';
    const label = `${mark}<span class="range-title"><strong>${formatRangeTitle(name)}</strong><small>${counts.join(' · ')}</small></span>`;
    const existingLeafGoal = goals && path.length === 4 ? goals.findDefByScope(scopeForPath(path)) : null;
    const leafGoalBtn = goals && path.length === 4
      ? `<button class="goal-leaf-btn ${existingLeafGoal ? 'is-set' : ''}" data-goal-leaf aria-label="${esc(name)} 일일 목표 ${existingLeafGoal ? '수정' : '추가'}">${existingLeafGoal ? `목표 ${fmt(existingLeafGoal.target)}` : '목표 +'}</button>` : '';
    let sectionHead = '';
    if (isNcsRoot) {
      if (!isLegacyArea && !mainHeadShown) {
        mainHeadShown = true;
        sectionHead = '<div class="range-section-head"><span>2026 직업공통능력 · 메인 7개 영역</span></div>';
      } else if (isLegacyArea && !legacyHeadShown) {
        legacyHeadShown = true;
        sectionHead = '<div class="range-section-head legacy"><span>과도기 보완 영역 · (구)직업기초능력 폐지 3개 영역</span></div>';
      }
    }
    return `${sectionHead}<div class="range-row${isLegacyArea ? ' is-legacy-area' : ''}" data-path="${esc(JSON.stringify(path))}" data-depth="${path.length - 2}">
      ${children.length ? `<button class="range-label" data-expand-range aria-expanded="${open}" aria-label="${esc(name)} ${labels[childField]} ${open ? '접기' : '보기'}">${label}<span class="range-chevron" aria-hidden="true">${open ? '▾' : '▸'}</span></button>` : `<div class="range-label">${label}</div>`}
      <div class="range-progress">${scopeCounts(s, 'range')}${meter(s)}</div>
      <div class="range-actions"><button class="soft" data-start-range aria-label="${esc(name)} 풀기">풀기</button>${leafGoalBtn}
        <button class="range-reset" data-reset="range" aria-label="${esc(name)} 기록 초기화" ${s.done ? '' : 'disabled'}>초기화</button></div>
    </div>${open ? rangeRows(members, path) : ''}`;
  }).join('');
}
function rangeLibrary() {
  const items = filtered({group: tab}), s = stats(items);
  const tabs = rangeNames(questions, 'group').map(name =>
    `<button data-group="${esc(name)}" aria-pressed="${name === tab}">${esc(name)}</button>`).join('');
  return `<div class="section-title"><h2 id="library-heading">과목별 문제집</h2></div>
    <div class="library-toolbar"><div class="tabs" aria-label="문제집 선택">${tabs}</div>
    <div class="range-heading-actions">${scopeCounts(s, 'group')}
    <button class="range-reset" data-reset="group" ${s.done ? '' : 'disabled'}>${esc(tab)} 초기화</button></div></div>
    <div class="range-list">${rangeRows(items, [tab])}</div>`;
}
function formatResetHour(hour) {
  return hour === 0 ? '자정 (00:00)' : `새벽 ${hour}시 (${String(hour).padStart(2, '0')}:00)`;
}
function syncStudyDayState() {
  if (!goals) return;
  const today = goals.getStudyDateKey();
  const parsed = goals.parseDateKey(today);
  if (!lastKnownStudyDate) lastKnownStudyDate = today;
  if (!selectedGoalDate || (selectedGoalDate === lastKnownStudyDate && lastKnownStudyDate !== today) || selectedGoalDate > today) {
    selectedGoalDate = today;
  }
  if (!calendarYear || !calendarMonth || (lastKnownStudyDate !== today && selectedGoalDate === today)) {
    calendarYear = parsed.year;
    calendarMonth = parsed.month;
  }
  lastKnownStudyDate = today;
}
function flushPendingMemo() {
  if (!goals) return;
  clearTimeout(memoTimer);
  memoTimer = null;
  const textarea = document.querySelector('#daily-memo');
  if (!textarea) return;
  const dateKey = textarea.dataset.memoDate;
  if (!dateKey) return;
  goals.saveMemo(dateKey, textarea.value);
  const statusEl = document.querySelector('#daily-memo-status');
  if (statusEl) statusEl.textContent = textarea.value.trim() ? '저장됨' : '자동 저장';
  const cell = main.querySelector(`.cal-cell[data-cal-date="${dateKey}"]`);
  if (cell) cell.classList.toggle('has-memo', Boolean(textarea.value.trim()));
}
function normalizeGoalScopeDraft(raw) {
  const next = {...raw};
  const groups = rangeNames(questions, 'group');
  if (!groups.includes(next.group)) next.group = groups.includes(tab) ? tab : (groups[0] || '');
  const groupItems = filtered({group: next.group});
  const categories = rangeNames(groupItems, 'category');
  if (!categories.includes(next.category)) next.category = categories[0] || '';
  const catItems = groupItems.filter(q => q.category === next.category);
  const topics = rangeNames(catItems, 'topic');
  if (!topics.includes(next.topic)) next.topic = topics[0] || '';
  const topicItems = catItems.filter(q => q.topic === next.topic);
  const subtopics = rangeNames(topicItems, 'subtopic');
  if (!subtopics.includes(next.subtopic)) next.subtopic = subtopics[0] || '';
  return next;
}
function openGoalAddModal(presetScope = null, editId = null, returnToManage = false) {
  if (!goals) return;
  editingGoalId = editId;
  goalReturnToManage = returnToManage;
  const editDef = editId ? goals.getDef(editId) : null;
  if (editDef) {
    const sc = goals.linkScope(editDef.link);
    if (editDef.link?.kind === 'scope' && sc?.subtopic) {
      goalFormMode = 'scope';
      goalDraft = normalizeGoalScopeDraft({
        ...goalDraft,
        ...sc,
        target: editDef.target || 10,
        rightOnly: Boolean(editDef.link.rightOnly)
      });
    } else {
      goalFormMode = 'manual';
      goalDraft = {
        ...normalizeGoalScopeDraft(goalDraft),
        title: editDef.title,
        type: editDef.type,
        target: editDef.target || 10,
        unit: editDef.unit || '회',
        rightOnly: false
      };
    }
  } else {
    goalFormMode = 'scope';
    const baseScope = presetScope || {group: tab, category: '', topic: '', subtopic: ''};
    goalDraft = normalizeGoalScopeDraft({
      group: baseScope.group || tab,
      category: baseScope.category || '',
      topic: baseScope.topic || '',
      subtopic: baseScope.subtopic || '',
      target: 10,
      rightOnly: false,
      title: '',
      type: 'check',
      unit: '회'
    });
  }
  goalAddModal();
}
function startGoalScope(item) {
  if (!goals || !item) return;
  goals.lockTodayPlan();
  const sc = goals.linkScope(item.link);
  if (!sc) return;
  const items = filtered(sc);
  if (!items.length) {
    toast('해당 분류의 문제를 찾지 못했습니다.');
    return;
  }
  review = null;
  setStudy(sc);
  go(items.find(q => state(q) === 'empty') || items[0]);
}
function remainingSummaryText(todayView, todaySummary) {
  if (!todaySummary.total) return '세부 주제를 골라 오늘 풀 문항을 정해 보세요';
  if (todaySummary.allDone) return '오늘의 목표를 모두 달성했어요!';
  const pending = todayView.items.filter(it => !goals.evalItem(it).done);
  const psatLeft = pending.filter(it => it.autoGroup === 'PSAT').length;
  const majorLeft = pending.filter(it => it.autoGroup === '전공').length;
  const ncsLeft = pending.filter(it => it.autoGroup === 'NCS 모듈형').length;
  const customLeft = pending.length - psatLeft - majorLeft - ncsLeft;
  if (psatLeft || majorLeft || ncsLeft) {
    const parts = [];
    if (psatLeft) parts.push(`PSAT ${psatLeft}`);
    if (majorLeft) parts.push(`전공 ${majorLeft}`);
    if (ncsLeft) parts.push(`NCS ${ncsLeft}`);
    if (customLeft) parts.push(`추가 ${customLeft}`);
    return parts.join(' · ') + ' 남음';
  }
  const first = pending[0];
  const e = goals.evalItem(first);
  const left = first.type === 'count'
    ? `${first.title} (${fmt(Math.max(1, e.target - e.current))}${first.unit ? first.unit + ' ' : ''}남음)`
    : first.title;
  return pending.length > 1 ? `${left} 외 ${pending.length - 1}건` : left;
}
function streakSummaryText(streak, todaySummary) {
  const parts = [];
  if (streak.best > 0) parts.push(`최고 ${fmt(streak.best)}일`);
  if (streak.todayDone) parts.push('오늘 달성 완료');
  else if (todaySummary.total > 0) parts.push(`오늘 완료 시 ${fmt(streak.current + 1)}일`);
  else parts.push('매일 100% 달성 시 누적');
  return parts.join(' · ');
}
function subjectTone(category) {
  if (String(category || '').startsWith('[구체계 보완]')) return 'amber';
  const idx = order.indexOf(category);
  return ['sage', 'blue', 'clay', 'plum', 'wheat'][idx >= 0 ? idx % 5 : 0];
}
function totalQuestionProgress(items) {
  let cur = 0, tgt = 0;
  for (const it of items) {
    if (it.type !== 'count' || it.unit !== '문항') continue;
    const e = goals.evalItem(it);
    cur += Math.min(e.current, e.target);
    tgt += e.target;
  }
  return {cur, tgt};
}
const pinIconSvg = () =>
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M9.8 2.2l4 4-1.1 1.1-1.3-.4-2.5 2.5.4 2.1-1.1 1.1-2.3-2.3-3.1 3.1-.8-.8 3.1-3.1-2.3-2.3 1.1-1.1 2.1.4 2.5-2.5-.4-1.3 1.1-1.1z"/></svg>';
function renderGoalItemRow(item, interactive, cfg = null) {
  const e = goals.evalItem(item);
  const isScope = item.link?.kind === 'scope';
  const rightOnlyBadge = item.link?.rightOnly ? '<span class="goal-right-tag">정답만</span>' : '';
  const isMajorAuto = Boolean(item.auto && item.autoGroup === '전공' && isScope && item.link.category);
  const isPinned = isMajorAuto && Boolean(cfg?.pinnedMajorCategories?.includes(item.link.category));
  const pinBadge = isPinned ? '<span class="goal-pin-tag">고정</span>' : '';
  const isLegacyCat = Boolean(isScope && item.link.category?.startsWith('[구체계 보완] '));
  const legacyBadge = isLegacyCat ? '<span class="goal-legacy-tag">구체계 보완</span>' : '';

  if (item.type === 'check') {
    const subText = e.done ? '완료됨' : '체크하여 완료';
    return `<div class="goal-row is-check ${e.done ? 'is-done' : ''}">
      <div class="goal-row-left">
        ${interactive
          ? `<button class="goal-check" data-goal-toggle="${esc(item.id)}" aria-pressed="${e.done}" aria-label="${esc(item.title)} ${e.done ? '완료 해제' : '완료 표시'}">${e.done ? '✓' : ''}</button>`
          : `<span class="goal-check readonly" aria-hidden="true">${e.done ? '✓' : ''}</span>`}
        <div class="goal-row-main">
          <div class="goal-row-title"><strong>${esc(item.title)}</strong>${rightOnlyBadge}</div>
          <div class="goal-row-meta">${esc(subText)}</div>
        </div>
      </div>
      <div class="goal-row-right">
        <span class="goal-state ${e.done ? 'done' : ''}">${e.done ? '완료' : '미완료'}</span>
      </div>
    </div>`;
  }

  const pct = Math.round(e.ratio * 100);
  const unitLabel = item.unit || '';
  const canSolve = Boolean(goals.linkScope(item.link));
  const canSwap = interactive && item.auto && !e.done;
  const canPin = interactive && isMajorAuto;

  let subjTag;
  if (isScope && item.link.category) {
    const tone = e.done ? 'is-done' : subjectTone(item.link.category);
    const pillText = isLegacyCat ? item.link.category.slice('[구체계 보완] '.length) : item.link.category;
    subjTag = `<span class="goal-subj-pill ${tone}" title="${esc(item.link.category)}">${e.done ? '✓ ' : ''}${esc(pillText)}</span>`;
  } else if (e.hasLink) {
    subjTag = `<span class="goal-subj-pill ${e.done ? 'is-done' : 'sage'}">${e.done ? '✓ ' : ''}${esc(goals.linkLabel(item.link))}</span>`;
  } else {
    subjTag = `<span class="goal-subj-pill ${e.done ? 'is-done' : 'wheat'}">${e.done ? '✓ ' : ''}직접</span>`;
  }

  const metaParts = [];
  if (isScope && item.link.topic) metaParts.push(item.link.topic);
  if (item.reason) metaParts.push(item.reason);
  if (e.hasLink && (e.autoCount > 0 || e.manualDelta !== 0)) {
    metaParts.push(`자동 ${fmt(e.autoCount)}`);
    if (e.manualDelta !== 0) metaParts.push(`수동 ${e.manualDelta > 0 ? '+' : ''}${fmt(e.manualDelta)}`);
  } else if (!interactive && !item.reason) {
    metaParts.push(e.done ? '목표 달성' : `${fmt(Math.max(0, e.target - e.current))}${unitLabel} 남음`);
  }

  return `<div class="goal-row ${e.done ? 'is-done' : ''}${isPinned ? ' is-pinned' : ''}">
    <div class="goal-row-left">
      ${subjTag}
      <div class="goal-row-main">
        <div class="goal-row-title"><strong>${esc(item.title)}</strong>${pinBadge}${legacyBadge}${rightOnlyBadge}</div>
        ${metaParts.length ? `<div class="goal-row-meta">${esc(metaParts.join(' · '))}</div>` : ''}
      </div>
    </div>
    <div class="goal-row-right">
      <div class="goal-progress-wrap">
        <div class="bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
        ${interactive
          ? `<div class="goal-counter">
              <button class="goal-cnt-btn" data-goal-step="${esc(item.id)}" data-delta="${-item.step}" aria-label="${esc(item.title)} 감소" ${e.current <= 0 ? 'disabled' : ''}>−</button>
              <input class="goal-cnt-input" type="number" min="0" max="99999" inputmode="numeric" data-goal-input="${esc(item.id)}" value="${e.current}" aria-label="${esc(item.title)} 현재 달성량">
              <span class="goal-cnt-denom">/${fmt(e.target)}</span>
              <button class="goal-cnt-btn" data-goal-step="${esc(item.id)}" data-delta="${item.step}" aria-label="${esc(item.title)} 증가">+</button>
            </div>`
          : `<span class="goal-readonly-frac"><b>${fmt(e.current)}</b>/${fmt(e.target)}${esc(unitLabel)}</span>`}
      </div>
      ${interactive && (canPin || canSwap || canSolve)
        ? `<div class="goal-row-actions">
            ${canPin ? `<button class="goal-icon-btn goal-pin-btn ${isPinned ? 'is-pinned' : ''}" data-goal-pin="${esc(item.link.category)}" aria-pressed="${isPinned}" title="${esc(item.link.category)} ${isPinned ? '고정 해제' : '항상 고정'}" aria-label="${esc(item.link.category)} ${isPinned ? '고정 해제' : '항상 고정'}">${pinIconSvg()}</button>` : ''}
            ${canSwap ? `<button class="goal-icon-btn" data-goal-swap="${esc(item.id)}" title="${esc(item.link?.category || '')}의 다른 세부유형으로 바꾸기" aria-label="${esc(item.link?.category || item.title)} 다른 세부유형으로 변경">↻</button>` : ''}
            ${canSolve ? `<button class="${e.done ? 'soft goal-go-done' : 'goal-go-btn'}" data-goal-start="${esc(item.id)}" aria-label="${esc(item.title)} 풀기">${e.done ? '복습' : '풀기'}</button>` : ''}
          </div>`
        : ''}
    </div>
  </div>`;
}
function renderGroupedGoalList(items, interactive, cfg) {
  const psatAuto = items.filter(it => it.auto && it.autoGroup === 'PSAT');
  const majorAuto = items.filter(it => it.auto && it.autoGroup === '전공');
  const ncsAuto = items.filter(it => it.auto && it.autoGroup === 'NCS 모듈형');
  const custom = items.filter(it => !it.auto);

  if (!psatAuto.length && !majorAuto.length && !ncsAuto.length) {
    return `<div class="goal-rows">${items.map(it => renderGoalItemRow(it, interactive, cfg)).join('')}</div>`;
  }

  const sections = [];
  if (psatAuto.length) {
    const s = goals.summarizeItems(psatAuto);
    const q = totalQuestionProgress(psatAuto);
    sections.push(`<div class="goal-group">
      <div class="goal-group-bar">
        <div class="goal-group-label">
          <strong>PSAT</strong>
          <span>과목별 최하위 세부유형 · 각 ${fmt(cfg.psatPerCategory)}문항</span>
        </div>
        <div class="goal-group-count"><b>${fmt(s.completed)}/${fmt(s.total)}</b><span>${fmt(q.cur)}/${fmt(q.tgt)}문항</span></div>
      </div>
      <div class="goal-rows">${psatAuto.map(it => renderGoalItemRow(it, interactive, cfg)).join('')}</div>
    </div>`);
  }
  if (majorAuto.length) {
    const s = goals.summarizeItems(majorAuto);
    const q = totalQuestionProgress(majorAuto);
    const pinnedSet = new Set(cfg.pinnedMajorCategories || []);
    const pinnedActive = majorAuto.filter(it => it.link?.category && pinnedSet.has(it.link.category)).length;
    const majorDesc = pinnedActive > 0
      ? (pinnedActive >= majorAuto.length
          ? `고정 ${fmt(majorAuto.length)}과목 · 각 ${fmt(cfg.majorPerCategory)}문항`
          : `고정 ${fmt(pinnedActive)}과목 + 진행비율 낮은 ${fmt(majorAuto.length - pinnedActive)}과목 · 각 ${fmt(cfg.majorPerCategory)}문항`)
      : `진행비율 낮은 ${fmt(majorAuto.length)}과목 · 각 ${fmt(cfg.majorPerCategory)}문항`;
    sections.push(`<div class="goal-group">
      <div class="goal-group-bar">
        <div class="goal-group-label">
          <strong>전공</strong>
          <span>${majorDesc}</span>
        </div>
        <div class="goal-group-count"><b>${fmt(s.completed)}/${fmt(s.total)}</b><span>${fmt(q.cur)}/${fmt(q.tgt)}문항</span></div>
      </div>
      <div class="goal-rows">${majorAuto.map(it => renderGoalItemRow(it, interactive, cfg)).join('')}</div>
    </div>`);
  }
  if (ncsAuto.length) {
    const s = goals.summarizeItems(ncsAuto);
    const q = totalQuestionProgress(ncsAuto);
    sections.push(`<div class="goal-group">
      <div class="goal-group-bar">
        <div class="goal-group-label">
          <strong>NCS 모듈형</strong>
          <span>진행비율 낮은 ${fmt(ncsAuto.length)}영역 · 각 ${fmt(cfg.ncsPerCategory)}문항</span>
        </div>
        <div class="goal-group-count"><b>${fmt(s.completed)}/${fmt(s.total)}</b><span>${fmt(q.cur)}/${fmt(q.tgt)}문항</span></div>
      </div>
      <div class="goal-rows">${ncsAuto.map(it => renderGoalItemRow(it, interactive, cfg)).join('')}</div>
    </div>`);
  }
  if (custom.length) {
    const s = goals.summarizeItems(custom);
    sections.push(`<div class="goal-group">
      <div class="goal-group-bar">
        <div class="goal-group-label">
          <strong>추가 목표</strong>
          <span>직접 추가한 ${fmt(custom.length)}개 항목</span>
        </div>
        <div class="goal-group-count"><b>${fmt(s.completed)}/${fmt(s.total)}</b></div>
      </div>
      <div class="goal-rows">${custom.map(it => renderGoalItemRow(it, interactive, cfg)).join('')}</div>
    </div>`);
  }
  return `<div class="goal-groups">${sections.join('')}</div>`;
}
function dailyGoalsSection() {
  if (!goals) return '';
  syncStudyDayState();
  const cfg = goals.getSettings();
  const today = goals.getStudyDateKey();
  const todayParsed = goals.parseDateKey(today);
  const resetHour = cfg.resetHour;
  const lateNight = goals.isLateNightExtension();
  const todayView = goals.getDayView(today);
  const todaySummary = goals.summarizeItems(todayView.items);
  const todayQ = totalQuestionProgress(todayView.items);
  const streak = goals.getStreak();
  const selectedView = selectedGoalDate === today ? todayView : goals.getDayView(selectedGoalDate);
  const selectedSummary = goals.summarizeItems(selectedView.items);
  const isTodaySelected = selectedGoalDate === today;
  const cal = goals.getMonthCalendar(calendarYear, calendarMonth);
  const canGoNext = calendarYear < todayParsed.year || (calendarYear === todayParsed.year && calendarMonth < todayParsed.month);
  const calCells = cal.cells.map(cell => {
    if (!cell) return '<span class="cal-empty" aria-hidden="true"></span>';
    const isSel = cell.dateKey === selectedGoalDate;
    const cls = [
      'cal-cell',
      `lvl-${cell.summary.level}`,
      cell.isToday ? 'is-today' : '',
      isSel ? 'is-selected' : '',
      cell.hasMemo ? 'has-memo' : ''
    ].filter(Boolean).join(' ');
    const statusText = cell.isFuture ? '미래 날짜' :
      cell.summary.total ? `${cell.summary.percent}% (${cell.summary.completed}/${cell.summary.total})` : '기록 없음';
    return `<button class="${cls}" data-cal-date="${cell.dateKey}" aria-pressed="${isSel}" aria-label="${cal.month}월 ${cell.day}일 ${statusText}${cell.hasMemo ? ', 메모 있음' : ''}" ${cell.isFuture ? 'disabled' : ''}>
      <span class="cal-day">${cell.day}</span>
      <i class="cal-memo-dot" aria-hidden="true"></i>
    </button>`;
  }).join('');

  let listHtml;
  if (selectedView.items.length) {
    listHtml = renderGroupedGoalList(selectedView.items, isTodaySelected, cfg);
  } else if (isTodaySelected) {
    listHtml = `<div class="goal-empty">
      <p>오늘 배정된 학습 목표가 없습니다</p>
      <small>자동 배정을 켜면 PSAT 과목별 ${fmt(cfg.psatPerCategory)}문항 + 전공 ${fmt(cfg.majorSubjectCount)}과목 ${fmt(cfg.majorPerCategory)}문항${cfg.ncsSubjectCount ? ` + NCS 모듈형 ${fmt(cfg.ncsSubjectCount)}영역 ${fmt(cfg.ncsPerCategory)}문항` : ''}씩 매일 자동 배정됩니다.</small>
      <div class="goal-empty-actions">
        <button class="primary" data-act="goal-add">+ 학습 주제 고르기</button>
        <button class="soft" data-act="goal-manage">자동 배정 설정</button>
      </div>
    </div>`;
  } else {
    listHtml = `<div class="goal-empty">
      <p>이 날짜에 저장된 목표 기록이 없습니다.</p>
      <small>오른쪽 일일 메모는 날짜별로 자유롭게 남길 수 있습니다.</small>
    </div>`;
  }

  const pastBar = isTodaySelected ? '' : `<div class="goals-past-bar">
    <div class="goals-past-info">
      <span class="goals-badge past">과거 스냅샷</span>
      <strong>${esc(goals.formatKoreanDate(selectedGoalDate, false))}</strong>
      <span>${selectedView.items.length ? `${selectedSummary.completed}/${selectedSummary.total} 완료 (${selectedSummary.percent}%)` : '저장된 목표 없음'}</span>
    </div>
    <button class="soft goals-back-btn" data-act="cal-today">오늘로</button>
  </div>`;

  return `<div class="section-title goals-section-head">
      <div>
        <h2 id="daily-goals-title">오늘의 공부 목표</h2>
        <p class="goals-sub">${esc(goals.formatKoreanDate(today))} · 매일 ${esc(formatResetHour(resetHour))} 초기화 (KST)${lateNight ? ' <span class="goals-late-badge">새벽 공부 · 전날 기록</span>' : ''}</p>
      </div>
      <div class="goals-head-actions">
        ${cfg.autoEnabled && isTodaySelected ? '<button class="soft goals-act-btn" data-act="goal-regen" title="완료하지 않은 항목을 현재 진행상황 기준으로 다시 뽑습니다">다시 배정</button>' : ''}
        <button class="soft goals-act-btn" data-act="goal-add">+ 목표 추가</button>
        <button class="soft goals-act-btn" data-act="goal-manage">설정</button>
      </div>
    </div>
    <div class="goal-overview">
      <div class="goal-overview-grid">
        <div class="goal-ov-cell">
          <span class="goal-ov-label">오늘 진행률</span>
          <div class="goal-ov-val">
            <strong>${todaySummary.percent}<small>%</small></strong>
            <span class="goal-ov-meta">${todaySummary.total ? `${fmt(todaySummary.completed)}/${fmt(todaySummary.total)} 완료${todayQ.tgt ? ` · ${fmt(todayQ.cur)}/${fmt(todayQ.tgt)}문항` : ''}` : '목표를 설정하세요'}</span>
          </div>
        </div>
        <div class="goal-ov-cell">
          <span class="goal-ov-label">남은 항목</span>
          <div class="goal-ov-val">
            <strong>${fmt(todaySummary.remaining)}<small>개</small></strong>
            <span class="goal-ov-meta">${esc(remainingSummaryText(todayView, todaySummary))}</span>
          </div>
        </div>
        <div class="goal-ov-cell">
          <span class="goal-ov-label">연속 달성일</span>
          <div class="goal-ov-val">
            <strong>${fmt(streak.current)}<small>일</small></strong>
            <span class="goal-ov-meta">${esc(streakSummaryText(streak, todaySummary))}</span>
          </div>
        </div>
      </div>
      <div class="goal-ov-track" aria-hidden="true"><i style="width:${todaySummary.percent}%"></i></div>
    </div>
    <div class="goals-grid">
      <div class="panel goals-board">
        ${pastBar}
        ${listHtml}
      </div>
      <div class="goals-side">
        <div class="panel goals-calendar" aria-label="월간 달성 캘린더">
          <div class="cal-head">
            <button class="soft cal-nav" data-act="cal-prev" aria-label="이전 달">←</button>
            <div class="cal-title">
              <strong>${cal.year}년 ${cal.month}월</strong>
              <small>100% 달성 ${fmt(cal.achievedCount)}일 · 기록 ${fmt(cal.activeCount)}일</small>
            </div>
            <button class="soft cal-nav" data-act="cal-next" aria-label="다음 달" ${canGoNext ? '' : 'disabled'}>→</button>
          </div>
          <div class="cal-weekdays" aria-hidden="true">
            <span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span>
          </div>
          <div class="cal-grid">${calCells}</div>
          <div class="cal-legend">
            <span>달성률</span>
            <i class="lvl-0" title="기록 없음"></i>
            <i class="lvl-1" title="1~49%"></i>
            <i class="lvl-2" title="50~99%"></i>
            <i class="lvl-3" title="100% 달성"></i>
            <span class="cal-legend-memo"><b class="cal-memo-dot"></b> 메모</span>
            <button class="text-btn cal-today-btn" data-act="cal-today">오늘</button>
          </div>
        </div>
        <div class="panel goals-memo-panel">
          <div class="goal-memo-head">
            <label for="daily-memo">${isTodaySelected ? '오늘의 학습 메모' : `${esc(goals.formatKoreanDate(selectedGoalDate, false))} 메모`}</label>
            <span id="daily-memo-status" class="muted">${selectedView.memo.trim() ? '저장됨' : '자동 저장'}</span>
          </div>
          <textarea id="daily-memo" data-memo-date="${esc(selectedGoalDate)}" rows="4" placeholder="필기 요약, 헷갈린 개념, 내일 보완할 점을 간단히 남겨 보세요.">${esc(selectedView.memo)}</textarea>
        </div>
      </div>
    </div>`;
}
function refreshGoalsSection() {
  const section = main.querySelector('#daily-goals');
  if (section) section.innerHTML = dailyGoalsSection();
  const lib = main.querySelector('#range-library');
  if (lib) lib.innerHTML = rangeLibrary();
  const dateEl = main.querySelector('.title-row .date');
  if (dateEl && goals) dateEl.textContent = goals.formatKoreanDate(currentStudyDay());
}
function goalAddModal() {
  if (!goals) return;
  const isEdit = Boolean(editingGoalId && goals.getDef(editingGoalId));
  if (editingGoalId && !isEdit) editingGoalId = null;

  let bodyForm;
  if (goalFormMode === 'scope') {
    goalDraft = normalizeGoalScopeDraft(goalDraft);
    const groups = rangeNames(questions, 'group');
    const labels = rangeLabels(goalDraft.group);
    const groupItems = filtered({group: goalDraft.group});
    const categories = rangeNames(groupItems, 'category');
    const catItems = groupItems.filter(q => q.category === goalDraft.category);
    const topics = rangeNames(catItems, 'topic');
    const topicItems = catItems.filter(q => q.topic === goalDraft.topic);
    const subtopics = rangeNames(topicItems, 'subtopic');
    const leafItems = topicItems.filter(q => q.subtopic === goalDraft.subtopic);
    const leafStats = stats(leafItems);
    const existingForLeaf = goals.findDefByScope(goalDraft);
    const duplicate = existingForLeaf && existingForLeaf.id !== editingGoalId;

    const subtopicOptions = subtopics.map(name => {
      const s = stats(topicItems.filter(q => q.subtopic === name));
      return `<option value="${esc(name)}" ${name === goalDraft.subtopic ? 'selected' : ''}>${esc(name)} (미풀이 ${fmt(s.empty)} / ${fmt(s.total)})</option>`;
    }).join('');

    const chips = [5, 10, 15, 20, 30].map(n =>
      `<button type="button" class="goal-chip ${Number(goalDraft.target) === n ? 'active' : ''}" data-goal-chip="${n}">${n}문항</button>`).join('');

    bodyForm = `
      <div class="goal-scope-grid">
        <label>문제집
          <select data-goal-scope="group">${groups.map(v => `<option value="${esc(v)}" ${v === goalDraft.group ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
        </label>
        <label>1단계 · ${esc(labels.category)}
          <select data-goal-scope="category">${categories.map(v => `<option value="${esc(v)}" ${v === goalDraft.category ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
        </label>
        <label>2단계 · ${esc(labels.topic)}
          <select data-goal-scope="topic">${topics.map(v => `<option value="${esc(v)}" ${v === goalDraft.topic ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
        </label>
        <label>3단계 · ${esc(labels.subtopic)} (최하위)
          <select data-goal-scope="subtopic">${subtopicOptions}</select>
        </label>
      </div>
      <div class="goal-leaf-summary">
        <div>
          <span class="goal-crumb">${esc([goalDraft.group, goalDraft.category, goalDraft.topic].filter(Boolean).join(' › '))}</span>
          <strong>${esc(goalDraft.subtopic)}</strong>
        </div>
        <span class="goal-leaf-counts">미풀이 <b>${fmt(leafStats.empty)}</b> / 전체 ${fmt(leafStats.total)}문항</span>
      </div>
      ${duplicate ? `<p class="goal-dup-note">이미 등록된 세부 주제입니다 (현재 ${fmt(existingForLeaf.target)}문항). 저장하면 목표 문항 수가 업데이트됩니다.</p>` : ''}
      <div class="goal-target-picker">
        <span class="goal-picker-label">하루 목표 문항 수</span>
        <div class="goal-chip-row">${chips}</div>
        <div class="goal-target-input-row">
          <input id="goal-target" type="number" min="1" max="9999" required value="${esc(goalDraft.target)}" aria-label="목표 문항 수">
          <span>문항 풀기</span>
        </div>
      </div>
      <label class="goal-checkbox">
        <input id="goal-right-only" type="checkbox" ${goalDraft.rightOnly ? 'checked' : ''}>
        <span>정답을 맞힌 문항만 자동 카운트</span>
      </label>`;
  } else {
    bodyForm = `
      <label>목표 이름
        <input id="goal-title" type="text" maxlength="60" required placeholder="예: 전공 오답노트 정리, 개념 필기 복습" value="${esc(goalDraft.title)}">
      </label>
      <label>목표 유형
        <select id="goal-type">
          <option value="check" ${goalDraft.type === 'check' ? 'selected' : ''}>단순 완료 체크형</option>
          <option value="count" ${goalDraft.type === 'count' ? 'selected' : ''}>직접 수치 입력형 (분·회·페이지 등)</option>
        </select>
      </label>
      <div class="goal-count-fields goal-count-two" ${goalDraft.type === 'count' ? '' : 'hidden'}>
        <label>목표 수치
          <input id="goal-target" type="number" min="1" max="9999" value="${esc(goalDraft.target || 10)}">
        </label>
        <label>단위
          <input id="goal-unit" type="text" maxlength="12" placeholder="분, 페이지, 회" value="${esc(goalDraft.unit || '회')}">
        </label>
      </div>`;
  }

  modal(isEdit ? '공부 목표 수정' : '공부 목표 추가', `
    <div class="goal-mode-tabs" role="tablist" aria-label="목표 종류 선택">
      <button type="button" class="goal-mode-tab" data-goal-mode="scope" aria-pressed="${goalFormMode === 'scope'}">세부 주제 풀이 (3단계)</button>
      <button type="button" class="goal-mode-tab" data-goal-mode="manual" aria-pressed="${goalFormMode === 'manual'}">직접 필기·체크</button>
    </div>
    <form id="goal-form" class="goal-form">
      ${bodyForm}
      <div class="modal-footer">
        <button class="soft" type="button" data-act="${goalReturnToManage ? 'goal-manage' : 'close'}">${goalReturnToManage ? '목표 관리로' : '취소'}</button>
        <button class="primary" type="submit">${isEdit ? '변경 저장' : '목표 추가'}</button>
      </div>
    </form>`, 'goals');
}
function goalManageModal() {
  if (!goals) return;
  editingGoalId = null;
  goalReturnToManage = false;
  const defs = goals.listDefs();
  const cfg = goals.getSettings();
  const resetHour = cfg.resetHour;
  const hourOptions = [0, 1, 2, 3, 4, 5, 6].map(h => {
    const label = h === 0 ? '00:00 (자정 · 기본)' : h === 4 ? '04:00 (새벽 4시 · 새벽 공부 추천)' : `${String(h).padStart(2, '0')}:00 (새벽 ${h}시)`;
    return `<option value="${h}" ${h === resetHour ? 'selected' : ''}>${label}</option>`;
  }).join('');

  const defList = defs.length
    ? `<div class="goal-def-list">${defs.map((def, i) => {
        const parent = def.link?.kind === 'scope' ? goals.scopeParentPath(def.link) : '';
        const meta = def.type === 'count' ? `${fmt(def.target)}${def.unit || ''}` : '체크형';
        const suffix = def.link?.rightOnly ? ' · 정답만' : def.link?.kind === 'none' ? ' · 직접 체크' : '';
        return `<div class="goal-def-row">
          <div class="goal-def-info">
            ${parent ? `<span class="goal-crumb">${esc(parent)}</span>` : ''}
            <strong>${esc(def.title)}</strong>
            <small>${esc(meta + suffix)}</small>
          </div>
          <div class="goal-def-actions">
            <button class="soft icon-btn" type="button" data-goal-move="${esc(def.id)}" data-dir="-1" aria-label="${esc(def.title)} 위로 이동" ${i === 0 ? 'disabled' : ''}>▲</button>
            <button class="soft icon-btn" type="button" data-goal-move="${esc(def.id)}" data-dir="1" aria-label="${esc(def.title)} 아래로 이동" ${i === defs.length - 1 ? 'disabled' : ''}>▼</button>
            <button class="soft" type="button" data-goal-edit="${esc(def.id)}">수정</button>
            <button class="range-reset" type="button" data-goal-delete="${esc(def.id)}">삭제</button>
          </div>
        </div>`;
      }).join('')}</div>`
    : '<p class="muted goal-def-empty">직접 추가한 추가 목표가 없습니다.</p>';

  const majorCats = rangeNames(filtered({group: '전공'}), 'category');
  const pinnedMajor = new Set(cfg.pinnedMajorCategories || []);
  const pinChips = majorCats.map(cat => {
    const active = pinnedMajor.has(cat);
    return `<button type="button" class="goal-chip goal-pin-chip ${active ? 'active' : ''}" data-goal-pin="${esc(cat)}" aria-pressed="${active}">${active ? pinIconSvg() : ''}<span>${esc(cat)}</span></button>`;
  }).join('');

  modal('공부 목표 설정', `
    <div class="goal-reset-row">
      <label class="goal-checkbox">
        <input id="goal-auto-enabled" type="checkbox" ${cfg.autoEnabled ? 'checked' : ''}>
        <span>진행상황에 따라 매일 자동 배정</span>
      </label>
      <p class="key-note">PSAT은 과목별(언어논리·자료해석·상황판단)로 푼 문제수가 적은 최하위 세부유형을 1개씩, 전공은 고정 과목을 우선 포함하고 남은 자리를 진행비율이 낮은 과목으로 채워 1개씩, NCS 모듈형은 진행비율이 낮은 영역에서 최하위 세부 개념을 1개씩 자동 배정합니다.</p>
      <div class="goal-auto-grid" ${cfg.autoEnabled ? '' : 'hidden'}>
        <label>PSAT 과목당 (문항)
          <input id="goal-psat-count" type="number" min="1" max="100" value="${cfg.psatPerCategory}">
        </label>
        <label>전공 선정 과목 수
          <input id="goal-major-cats" type="number" min="1" max="11" value="${cfg.majorSubjectCount}">
        </label>
        <label>전공 과목당 (문항)
          <input id="goal-major-count" type="number" min="1" max="100" value="${cfg.majorPerCategory}">
        </label>
        <label>NCS 선정 영역 수
          <input id="goal-ncs-cats" type="number" min="0" max="10" value="${cfg.ncsSubjectCount}">
        </label>
        <label>NCS 영역당 (문항)
          <input id="goal-ncs-count" type="number" min="1" max="100" value="${cfg.ncsPerCategory}">
        </label>
      </div>
      <div class="goal-pin-box" ${cfg.autoEnabled ? '' : 'hidden'}>
        <div class="goal-pin-box-head">
          <span>전공 고정 과목</span>
          <small>${fmt(pinnedMajor.size)} / ${fmt(cfg.majorSubjectCount)}과목 고정</small>
        </div>
        <div class="goal-chip-row">${pinChips}</div>
        <p class="key-note">선택한 과목은 매일 자동 배정과 ‘다시 배정’에 항상 포함됩니다.</p>
      </div>
    </div>
    <div class="goal-reset-row">
      <label for="goal-reset-hour">하루 초기화 시각 (한국 시간 KST)
        <select id="goal-reset-hour">${hourOptions}</select>
      </label>
      <p class="key-note">설정한 시각 이전의 새벽 공부는 전날 기록으로 인정됩니다.</p>
    </div>
    <div class="goal-modal-block">
      <h3>직접 추가한 반복 목표 (${fmt(defs.length)}개)</h3>
      ${defList}
      <p class="key-note">설정을 변경하거나 목표를 삭제해도 과거 날짜의 달성 기록 스냅샷은 그대로 보존됩니다.</p>
    </div>
    <div class="modal-footer">
      <button class="soft" type="button" data-act="close">닫기</button>
      <button class="primary" type="button" data-act="goal-add-from-manage">+ 추가 목표 만들기</button>
    </div>`, 'goals');
}
function asideGoalsHtml(q) {
  if (!goals || !q) return '';
  const matches = goals.getMatchingTodayItems(q);
  if (!matches.length) return '';
  return `<div class="aside-goals">${matches.map(({item, evaluated}) => {
    const pct = Math.round(evaluated.ratio * 100);
    return `<div class="aside-goal ${evaluated.done ? 'is-done' : ''}">
      <div class="aside-goal-head">
        <span>오늘 목표</span>
        <b>${evaluated.done ? '달성 ✓' : `${fmt(evaluated.current)} / ${fmt(evaluated.target)}${esc(item.unit || '')}`}</b>
      </div>
      <strong>${esc(item.title)}</strong>
      <div class="bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
    </div>`;
  }).join('')}</div>`;
}
function recordGoalSolve(q) {
  if (!goals || !q) return;
  const res = goals.recordSolve(q, state(q));
  if (!res.changed) return;
  if (res.allDoneNow && !res.wasAllDone) {
    toast('오늘의 공부 목표를 모두 달성했습니다!');
  } else if (res.newlyCompleted.length === 1) {
    toast(`오늘 목표 ‘${res.newlyCompleted[0].title}’을 달성했습니다!`);
  } else if (res.newlyCompleted.length > 1) {
    toast(`오늘 목표 ${res.newlyCompleted.length}개를 달성했습니다!`);
  }
}
function home() {
  const q = getLast(), visited = byId.has(read(prefix + 'last', null));
  const date = goals ? goals.formatKoreanDate(currentStudyDay()) : studyDateFormat.format(new Date());
  main.innerHTML = `<div class="title-row"><h1>학습 홈</h1><span class="date">${esc(date)}</span></div>
    <section class="hero"><div class="hero-text"><p class="eyeline"><i></i>${visited ? '최근 학습한 문제' : '첫 번째 문제'}</p>
      <h2>${esc(q.category)}<span> / </span>${esc(q.topic || q.exam)}</h2>
      <p class="hero-meta">${esc(q.exam)} · ${esc(q.number)}번</p>
      <button class="light-btn" data-act="resume">${visited ? '이어서 풀기' : '학습 시작하기'} <span>→</span></button></div>${sheetArt()}</section>
    ${goals ? `<section id="daily-goals" aria-labelledby="daily-goals-title">${dailyGoalsSection()}</section>` : ''}
    <section id="home-progress" aria-labelledby="home-progress-title">${renderHomeProgress()}</section>
    <section id="range-library" aria-labelledby="library-heading">${rangeLibrary()}</section>`;
}
// Reader
function go(q) {
  if (!q)
    return;
  deferredCursor = '';
  const dest = '#solve/' + encodeURIComponent(q.id);
  if (location.hash === dest)
    render();
  else
    location.hash = dest;
}
function setStudy(s, remember = true) {
  study = {...emptyScope(), ...s};
  if (remember) persist(prefix + 'scope', study);
}
function startScope(s) {
  review = null;
  setStudy(s);
  const items = filtered(s);
  go(items.find(q => q.id === getLast().id) || items.find(q => state(q) === 'empty') || items[0]);
}
function officialLink(href, label) {
  try {
    const url = new URL(href);
    if (url.protocol !== 'https:' || url.username || url.password ||
        !(url.hostname === 'gongmuwon.gosi.kr' || url.hostname.endsWith('.go.kr'))) return '';
    return `<a class="official-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  } catch {
    return '';
  }
}
const isOxQuestion = q => q?.kind === 'ox' || (q?.choices === 2 && Array.isArray(q.options) && q.options[0] === 'O' && q.options[1] === 'X');
const isTextQuestion = q => Boolean(q && !(q.images?.length) && q.stem);
const formatAnswerLabel = (q, v) => isOxQuestion(q) ? (v === 1 ? 'O' : 'X') : v + '번';
const formatMultiline = text => esc(text).replace(/\n/g, '<br>');
function questionBadgesHtml(q) {
  const badges = [];
  if (Array.isArray(q.tags)) {
    for (const tag of q.tags) {
      const cls = tag === '구체계 보완' ? 'q-badge legacy' : 'q-badge';
      badges.push(`<span class="${cls}">${esc(tag)}</span>`);
    }
  }
  if (isTextQuestion(q)) {
    badges.push(`<span class="q-badge kind${isOxQuestion(q) ? ' ox' : ''}">${isOxQuestion(q) ? 'O/X' : '4지선다'}</span>`);
    if (q.difficulty) badges.push(`<span class="q-badge diff">난이도 ${esc(q.difficulty)}</span>`);
    if (q.qtype) badges.push(`<span class="q-badge qtype">${esc(q.qtype)}</span>`);
  }
  return badges.length ? `<div class="question-badges">${badges.join('')}</div>` : '';
}
function questionSource(source) {
  if (!source) return '';
  const parts = [
    source.form && `<span>${esc(source.form)}책형</span>`,
    source.area && source.subAbility && `<span>${esc(source.area)} › ${esc(source.subAbility)}</span>`,
    source.name && `<span>${esc(source.name)}</span>`,
    source.page && `<span>${esc(source.page)}</span>`,
    officialLink(source.paper, '시험지 출처'),
    officialLink(source.url, 'NCS 공식 자료'),
  ].filter(Boolean);
  return parts.length ? `<div class="question-source">${parts.join('')}</div>` : '';
}
function explanationHtml(q) {
  if (!q?.explanation) return '';
  const lines = String(q.explanation).split('\n').map(s => s.trim()).filter(Boolean);
  const mainLines = [];
  const bullets = [];
  for (const line of lines) {
    if (line.startsWith('• ')) bullets.push(line.slice(2).trim());
    else mainLines.push(line);
  }
  const src = q.source;
  const srcParts = src ? [
    src.area && src.subAbility ? `${src.area} › ${src.subAbility}` : (src.area || src.subAbility),
    src.name,
    src.page,
  ].filter(Boolean) : [];
  const srcLink = src?.url ? officialLink(src.url, '공식 자료 바로가기') : '';
  return `<div class="q-explanation">
    <div class="exp-head">정답 및 해설</div>
    ${mainLines.map(l => `<p class="exp-main">${esc(l)}</p>`).join('')}
    ${bullets.length ? `<ul class="exp-list">${bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
    ${srcParts.length ? `<div class="exp-source"><span>원문 출처: ${esc(srcParts.join(' · '))}</span>${srcLink}</div>` : ''}
  </div>`;
}
function paperBodyHtml(q) {
  if (isTextQuestion(q)) {
    return `<div class="paper paper-text">
      <div class="q-stem"><span class="q-num">Q${esc(q.number)}.</span><span>${formatMultiline(q.stem)}</span></div>
      ${q.passage ? `<div class="q-passage">${formatMultiline(q.passage)}</div>` : ''}
    </div>`;
  }
  return `<div class="paper">${
          (q.images || [])
              .map(
                  (src, i) =>
                      `<img class="paper-image" ${window.LibraryPrivate ? '' : 'src="' + esc(src) + '"'} alt="${esc(q.category)} ${esc(q.exam)} ${
                          esc(q.number)}번 문제${q.images.length > 1 ? ' ' + (i + 1) + '쪽' : ''}">`)
              .join(
                  '')}</div><div class="image-error" hidden>문제 이미지를 불러오지 못했습니다. <button class="text-btn" data-act="reload">다시 시도</button></div>`;
}
function isReviewBlind(q) {
  return Boolean(
    review?.retry && q && review.ids.includes(q.id) &&
    records.has(q.id) && !review.answeredIds.has(q.id) && !review.peekedIds.has(q.id)
  );
}
function answerArea(q) {
  const blind = isReviewBlind(q);
  const stored = records.get(q.id);
  const r = blind ? null : stored, known = Boolean(q.answer?.length), locked = Boolean(r) && !editing && known;
  const choices = q.choices ?? 5, result = blind ? 'empty' : state(q);
  const ox = isOxQuestion(q);
  const hasTextOpts = isTextQuestion(q) && Array.isArray(q.options) && q.options.length > 0;
  const feedback = r && !editing ?
      `<div role="status" class="feedback ${result}"><strong>${
          {right: '정답입니다', wrong: '오답입니다', pending: '답안을 기록했습니다'}[result]}</strong><span>${
          known                    ? '정답 ' + q.answer.map(v => formatAnswerLabel(q, v)).join(' · ') :
              result === 'pending' ? '채점 대기' :
                                     '직접 채점한 결과'}</span>${q.source?.key ? officialLink(q.source.key, '공식 정답표') : ''}</div>` :
      '';
  const explanation = r && !editing ? explanationHtml(q) : '';
  const retryBanner = blind
    ? `<div class="retry-banner" role="note"><strong>오답 다시 풀기</strong><span>새 답안을 선택하면 기존 오답 기록이 바로 갱신됩니다.</span></div>`
    : '';
  let choiceHtml = '';
  if (choices) {
    if (ox) {
      const oxMeta = [
        {v: 1, mark: 'O', desc: '맞다'},
        {v: 2, mark: 'X', desc: '틀리다'},
      ];
      choiceHtml = `<div class="choices choices-ox">${oxMeta.map(({v, mark, desc}) => {
        const picked = !editing && r?.pick === v;
        const cls = locked && q.answer.includes(v) ? 'right' :
            picked                                 ? (locked ? 'wrong' : 'selected') :
                                                     '';
        return `<button data-choice="${v}" class="${cls}" aria-label="${mark} (${desc}) 선택" aria-pressed="${!!picked}" ${locked ? 'disabled' : ''}><b>${mark}</b><span>${desc}</span></button>`;
      }).join('')}</div>`;
    } else if (hasTextOpts) {
      choiceHtml = `<div class="choices choices-text">${q.options.map((opt, i) => {
        const v = i + 1, picked = !editing && r?.pick === v;
        const cls = locked && q.answer.includes(v) ? 'right' :
            picked                                 ? (locked ? 'wrong' : 'selected') :
                                                     '';
        return `<button data-choice="${v}" class="${cls}" aria-label="${v}번 선택" aria-pressed="${!!picked}" ${locked ? 'disabled' : ''}><span class="opt-num">${circledNums[i] || (v + '.')}</span><span class="opt-text">${formatMultiline(opt)}</span></button>`;
      }).join('')}</div>`;
    } else {
      choiceHtml = `<div class="choices">${
          Array
              .from(
                  {length: choices},
                  (_, i) => {
                    const v = i + 1, picked = !editing && r?.pick === v;
                    const cls = locked && q.answer.includes(v) ? 'right' :
                        picked                                 ? (locked ? 'wrong' : 'selected') :
                                                                 '';
                    return `<button data-choice="${v}" class="${cls}" aria-label="${
                        v}번 선택" aria-pressed="${!!picked}" ${locked ? 'disabled' : ''}><b>${
                        v}</b>번</button>`;
                  })
              .join('')}</div>`;
    }
  } else {
    choiceHtml = `<label class="written-label" for="written">내 답안</label><textarea id="written" rows="3" placeholder="답안을 입력하세요.">${
        esc(r?.text || '')}</textarea>`;
  }
  const topActions = blind
    ? `<div class="answer-top-actions"><button class="text-btn" data-act="review-peek">이전 기록 보기</button><button class="text-btn" data-act="retry">미풀이로 초기화</button></div>`
    : (stored ? '<button class="text-btn" data-act="retry">다시 풀기</button>' : '');
  return `<div class="answer-top"><h2>${ox ? 'O / X 선택' : choices ? '답안 선택' : '서술형 답안'}</h2>${topActions}</div>
  ${retryBanner}
  ${choiceHtml}
  ${feedback}${explanation}${
      !known ?
          `<p class="key-note">${
              choices ?
                  '확인된 정답표가 없어 선택한 답을 기록합니다. 정오를 알고 있다면 직접 채점할 수 있습니다.' :
                  '입력한 답안은 자동 저장됩니다. 풀이를 마치면 직접 채점할 수 있습니다.'}</p><div class="manual">${
              choices ?
                  '' :
                  '<button class="soft" data-act="written">답안 저장</button>'}<button class="soft" data-manual="right">정답으로 기록</button><button class="soft" data-manual="wrong">오답으로 기록</button></div>` :
          ''}
  ${q.answerNote ? `<p class="key-note">${esc(q.answerNote)}</p>` : ''}`;
}
function solve(remember = true) {
  let id;
  try {
    id = decodeURIComponent(location.hash.slice(7));
  } catch {
    id = '';
  }
  current = byId.get(id) || getLast();
  const inReview = Boolean(review && review.ids.includes(current.id));
  if (inReview) {
    pool = review.ids.map(qid => byId.get(qid)).filter(Boolean);
  } else {
    review = null;
    if (!study.category && !study.group && !read(prefix + 'scope', null))
      setStudy({group: current.group, category: current.category}, remember);
    pool = filtered(study);
    if (!pool.includes(current)) {
      const resuming = current.id === read(prefix + 'last', null);
      setStudy(questionScope(current, resuming && study.topic ? scopeDepth(study) : 2), remember || resuming);
      pool = filtered(study);
    }
  }
  index = pool.indexOf(current);
  if (location.hash === '#solve' || location.hash === '#solve/')
    history.replaceState(null, '', '#solve/' + encodeURIComponent(current.id));
  if (remember && read(prefix + 'last', null) !== current.id)
    persist(prefix + 'last', current.id);
  const q = current, s = stats(pool);
  let asideHtml;
  if (inReview) {
    const isWrong = review.mode === 'wrong';
    const pct = isWrong ? percent(s.right, pool.length) : percent(index + 1, pool.length);
    const statLine = isWrong
      ? `<span class="scope-counts"><span class="review-stat-right">정답 전환 ${fmt(s.right)} / ${fmt(pool.length)}문항</span><span>남은 오답 ${fmt(s.wrong)}문항</span></span>`
      : `<span class="scope-counts"><span>${fmt(index + 1)} / ${fmt(pool.length)}문항</span><span>정답 ${fmt(s.right)} · 오답 ${fmt(s.wrong)}</span></span>`;
    const solvedBadge = isWrong && s.wrong === 0 && s.right > 0
      ? '<p class="review-done-note">목록의 오답을 모두 해결했습니다 ✓</p>'
      : '';
    asideHtml = `<aside class="reader-aside is-review${isWrong ? ' is-wrong' : ''}">
      <span class="label review-label${isWrong ? ' is-wrong' : ''}">${esc(review.title)}</span>
      <h2>${esc(review.subtitle)}</h2>
      <div class="aside-stats"><b>${pct}%</b>${statLine}</div>
      <div class="bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
      ${solvedBadge}
      <div class="aside-nav"><button class="soft" data-act="prev" aria-label="이전 문제" ${
          index <= 0 ? 'disabled' : ''}>←</button><button class="soft" data-act="list">문제 목록</button><button class="soft" data-act="next" aria-label="다음 문제" ${
          index + 1 >= pool.length ? 'disabled' : ''}>→</button></div>
      <button class="soft wide review-exit-btn" data-act="review-exit">이 과목 문제집으로</button>
      ${asideGoalsHtml(q)}</aside>`;
  } else {
    asideHtml = `<aside class="reader-aside"><span class="label">선택한 문제집</span><h2>${
          esc(scopeName(study))}</h2><div class="aside-stats"><b>${percent(s.done, s.total)}%</b>${
          scopeCounts(s, 'study')}</div>${
          meter(s)}<div class="aside-nav"><button class="soft" data-act="prev" aria-label="이전 문제" ${
          index <= 0 ?
              'disabled' :
              ''}>←</button><button class="soft" data-act="list">문제 목록</button><button class="soft" data-act="next" aria-label="다음 문제" ${
          index + 1 >= pool.length ? 'disabled' : ''}>→</button></div>
          <button class="range-reset reader-range-reset" data-reset="study" ${s.done ? '' : 'disabled'}>현재 범위 초기화</button>${asideGoalsHtml(q)}</aside>`;
  }
  main.innerHTML =
      `<div class="title-row"><h1>문제 풀기</h1><button class="soft" data-act="filter">문제집 선택 ⌄</button></div><div class="reader-layout">
  ${asideHtml}
  <div class="reader-column"><article class="question"><div class="question-head"><div class="crumb">${esc([
        q.group, q.category, q.topic, q.subtopic
      ].filter(Boolean).join(' › '))}</div>${questionBadgesHtml(q)}<div class="question-title"><h2>${esc(q.exam)} <span>${
          esc(q.number)}번</span></h2><button class="soft capture" data-act="capture">${
          isTextQuestion(q) ? '문제 텍스트 복사' : '문제 이미지 복사'}</button></div>${questionSource(q.source)}</div>
  ${paperBodyHtml(q)}
  <div id="answer" class="answer">${
          answerArea(q)}</div></article><div class="reader-nav"><button class="soft" data-act="prev" ${
          index <= 0 ? 'disabled' : ''}>← 이전</button><button class="text-btn" data-act="list">${
          fmt(index + 1)} / ${fmt(pool.length)} ⌄</button><button class="primary" data-act="next" ${
          index + 1 >= pool.length ? 'disabled' : ''}>다음 →</button></div></div></div>`;
  const errorBox = main.querySelector('.image-error');
  main.querySelectorAll('.paper-image').forEach((img, i) => {
    img.addEventListener('error', () => { if (errorBox) errorBox.hidden = false; });
    if (window.LibraryPrivate) {
      window.LibraryPrivate.imageUrl(q.images[i]).then(url => {
        if (img.isConnected) img.src = url;
      }).catch(() => { if (errorBox) errorBox.hidden = false; });
    }
  });
}
function render(remember = true) {
  if (!questions.length)
    return;
  const legacyProgress = location.hash === '#progress';
  if (legacyProgress) {
    history.replaceState(null, '', '#home');
  }
  const view = location.hash.startsWith('#solve') ? 'solve' : 'home';
  document.querySelectorAll('[data-nav]').forEach(a => {
    if (a.dataset.nav === view)
      a.setAttribute('aria-current', 'page');
    else
      a.removeAttribute('aria-current');
  });
  if (view === 'solve') solve(remember);
  else home();
  document.title = (view === 'solve' ? '문제 풀기' : '학습 홈') + ' · 문제서재';
  if (legacyProgress) requestAnimationFrame(() => document.querySelector('#home-progress')?.scrollIntoView());
}
// Interaction
function modal(title, body, kind) {
  dialog.dataset.kind = kind;
  document.querySelector('#dialog-body').innerHTML = `<div class="modal-title"><h2 id="dialog-title">${
      esc(title)}</h2><button class="close" aria-label="닫기" data-act="close">×</button></div>${body}`;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  if (!dialog.open)
    dialog.showModal();
}
function deviceModal(message = '') {
  const code = window.LibraryPrivate?.pairingCode() || window.LibrarySync?.code();
  const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  let controls;
  if (code) {
    const link = new URL(location.pathname, location.origin);
    link.hash = (window.LibraryPrivate ? 'key=' : 'pair=') + code;
    const value = localHost ? code : link.href;
    const label = localHost ? '연결 코드' : '내 연결 링크';
    controls = `<p>다른 기기에서 ${localHost ? '문제서재를 열고 같은 코드를 입력하세요.' : '이 링크를 열면 같은 진도로 이어집니다.'} 링크와 코드를 가진 사람은 진도에 접근할 수 있습니다.</p>
      <label class="device-field">${label}<input id="pair-share" type="password" readonly autocomplete="off" value="${esc(value)}"></label>
      <div class="modal-footer"><button class="soft" data-act="sync-now">지금 동기화</button><button class="primary" data-act="copy-device">${label} 복사</button></div>`;
  } else {
    controls = `<p>먼저 사용한 기기의 개인 연결 링크를 열거나 여기에 붙여넣으세요.</p>
      <label class="device-field">연결 링크 또는 코드<input id="pair-input" type="password" autocomplete="off" spellcheck="false"></label>
      <div class="modal-footer">${window.PSAT_SYNC_CONFIG && !window.LibrarySyncConfigGate ? '<button class="soft" data-act="new-device">새 연결 만들기</button>' : '<span></span>'}
      <button class="primary" data-act="connect-device">연결하기</button></div>`;
  }
  modal('기기 연결', `<p class="device-status" role="status" data-sync-label>${esc(syncLabels[syncState])}</p>
    ${controls}<p id="pair-message" aria-live="polite">${esc(message)}</p>`, 'devices');
}
async function connectDevice(code, createIfMissing) {
  if (!codePattern.test(code)) throw new Error('연결 링크 또는 코드를 확인해 주세요.');
  if (window.LibrarySyncConfigGate && !await window.LibrarySyncConfigGate.unlock(code))
    throw new Error('이 문제서재의 개인 연결 링크를 확인해 주세요.');
  await window.LibrarySync.connect(code, {createIfMissing});
}
async function deviceAction(name, button) {
  button.disabled = true;
  const feedback = document.querySelector('#pair-message');
  try {
    if (name === 'copy-device') {
      const input = document.querySelector('#pair-share');
      try {
        await navigator.clipboard.writeText(input.value);
        feedback.textContent = '복사했습니다.';
      } catch {
        input.type = 'text'; input.select(); feedback.textContent = '선택된 내용을 복사해 주세요.';
      }
    } else if (name === 'sync-now') {
      if (!window.LibrarySync.code() && window.LibraryPrivate?.pairingCode())
        await connectDevice(window.LibraryPrivate.pairingCode(), true);
      const ok = await window.LibrarySync.flush();
      feedback.textContent = ok ? '최신 진도를 확인했습니다.' : '인터넷 연결을 확인하고 다시 시도해 주세요.';
    } else {
      if (name === 'new-device') await window.LibrarySync.create();
      else {
        const input = document.querySelector('#pair-input').value.trim();
        const code = codePattern.test(input) ? input : /#(?:pair|key)=([A-Za-z0-9_-]{43})$/.exec(input)?.[1];
        await connectDevice(code || '', Boolean(window.LibrarySyncConfigGate));
      }
      deviceModal('이 기기가 연결되었습니다.');
    }
  } catch {
    feedback.textContent = '연결하지 못했습니다. 개인 연결 링크와 인터넷 연결을 확인해 주세요.';
  } finally { button.disabled = false; }
}
function selectModal() {
  const s = stats(filtered(draft));
  modal(
      '문제집 선택',
      `${filters(draft)}<div class="scope-footer">${scopeCounts(s, 'draft')}
      <button class="range-reset" data-reset="draft" ${s.done ? '' : 'disabled'}>선택 범위 초기화</button>
      <button class="primary" data-act="apply" ${s.total ? '' : 'disabled'}>문제 풀기 →</button></div>`,
      'filter');
}
function listModal() {
  listed = pool.filter(q => !listStatus || state(q) === listStatus);
  const size = 40, pages = Math.ceil(listed.length / size);
  listPage = Math.max(0, Math.min(listPage, pages - 1));
  const start = listPage * size;
  modal(
      '문제 목록',
      `<div class="list-tools"><label>풀이 상태<select id="list-filter"><option value="">모든 상태</option>${
          Object.entries(stateNames)
              .map(([k, v]) => `<option value="${k}" ${listStatus === k ? 'selected' : ''}>${v}</option>`)
              .join('')}</select></label>
  <label>목록 순번<input id="jump-index" type="number" min="1" max="${listed.length}" placeholder="1–${
          fmt(listed.length)}"></label><button class="soft" data-act="jump">이동</button></div>
  <div class="q-list">${
          listed.slice(start, start + size)
              .map(
                  (q, i) => `<button class="q-row ${q === current ? 'active' : ''}" data-id="${
                      esc(q.id)}"><small>${fmt(start + i + 1)}</small><span>${review ? `[${esc(q.category)}] ` : ''}${esc(q.exam)} ${
                      esc(q.number)}번</span><em class="${state(q)}">${stateNames[state(q)]}</em></button>`)
              .join('') ||
          '<p class="muted">이 상태의 문제가 없습니다.</p>'}</div>
  <div class="reader-nav"><button data-act="list-prev" class="soft" ${
          listPage === 0 ? 'disabled' : ''}>이전 목록</button><span>${pages ? listPage + 1 : 0} / ${
          pages}</span><button data-act="list-next" class="soft" ${
          listPage + 1 >= pages ? 'disabled' : ''}>다음 목록</button></div>`,
      'list');
}
async function questionPng(q) {
  const images = await Promise.all(q.images.map(async src => {
    const img = new Image();
    img.src = window.LibraryPrivate ? await window.LibraryPrivate.imageUrl(src) : src;
    await img.decode();
    return img;
  }));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(...images.map(img => img.naturalWidth));
  const heights = images.map(img => Math.round(img.naturalHeight * canvas.width / img.naturalWidth));
  const gap = 12;
  canvas.height = heights.reduce((total, height) => total + height, 0) + gap * (images.length - 1);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let y = 0;
  images.forEach((img, i) => {
    ctx.drawImage(img, 0, y, canvas.width, heights[i]);
    y += heights[i] + gap;
  });
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png');
  });
}
async function capture(q, btn) {
  if (isTextQuestion(q)) {
    const lines = [`[${q.exam} ${q.number}번] ${q.stem}`];
    if (q.passage) lines.push('', q.passage);
    if (Array.isArray(q.options) && q.options.length) {
      lines.push('');
      if (isOxQuestion(q)) lines.push('(O / X)');
      else q.options.forEach((opt, i) => lines.push(`${circledNums[i] || (i + 1) + '.'} ${opt}`));
    }
    btn.disabled = true;
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast('문제 텍스트를 복사했습니다.');
    } catch {
      toast('복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.');
    } finally {
      btn.disabled = false;
    }
    return;
  }
  if (!navigator.clipboard?.write || !window.ClipboardItem) {
    toast('이 브라우저는 이미지 복사를 지원하지 않습니다. 최신 Safari, Chrome 또는 Edge에서 열어 주세요.');
    return;
  }
  btn.disabled = true;
  try {
    // Start the write during the click gesture, even when image decryption is still pending.
    const item = new ClipboardItem({'image/png': questionPng(q)});
    await navigator.clipboard.write([item]);
    toast('문제 이미지를 복사했습니다. 채팅창에 붙여넣으세요.');
  } catch (error) {
    toast(error.name === 'NotAllowedError'
        ? '복사가 차단되었습니다. 브라우저의 클립보드 권한을 확인하고 다시 눌러 주세요.'
        : '문제 이미지를 복사하지 못했습니다. 다시 시도해 주세요.');
  } finally {
    btn.disabled = false;
  }
}
function rowForPath(path) {
  const pathKey = JSON.stringify(path);
  return Array.from(main.querySelectorAll('.range-row')).find(row => row.dataset.path === pathKey);
}
function askReset(origin, path = []) {
  const targets = {all: {}, group: {group: tab}, range: scopeForPath(path), study, draft};
  const selection = {...emptyScope(), ...targets[origin]};
  const done = stats(filtered(selection)).done;
  if (!done) return;
  pendingReset = {origin, path, selection, done};
  showResetConfirmation();
}
function showResetConfirmation() {
  const {selection, done} = pendingReset;
  const label = rangeFields.map(field => selection[field]).filter(Boolean).join(' › ') || '전체 문제';
  modal('풀이 기록을 초기화할까요?',
    `<p><strong>${esc(label)}</strong></p><p>이 범위에 저장한 답안과 채점 기록 ${fmt(done)}건이 삭제됩니다.</p>
    <div class="modal-footer"><button class="soft" data-act="close">취소</button>
    <button class="danger" data-act="confirm-reset">기록 초기화</button></div>`, 'reset');
  dialog.querySelector('.modal-footer [data-act="close"]').focus();
}
function dismissDialog() {
  const returnToPicker = pendingReset?.origin === 'draft';
  pendingReset = null;
  if (returnToPicker) selectModal();
  else dialog.close();
}
function confirmReset() {
  if (!pendingReset || dialog.dataset.kind !== 'reset') return;
  const {origin, path, selection} = pendingReset;
  const items = filtered(selection), done = stats(items).done;
  if (done && done !== pendingReset.done) {
    pendingReset.done = done;
    showResetConfirmation();
    return;
  }
  if (done) {
    for (const q of items) {
      if (records.delete(q.id)) persist(entry + q.id, null, false);
    }
    const last = read(prefix + 'last', null);
    if (items.some(q => q.id === last)) persist(prefix + 'last', null, false);
    if (syncReady) window.LibrarySync.reset(items.map(q => 'item.' + q.id));
    goals?.invalidateVirtual?.();
    review = null;
  }
  pendingReset = null;
  if (origin !== 'draft') dialog.close();
  render(false);
  if (origin === 'draft') selectModal();
  else if (origin === 'range') rowForPath(path)?.querySelector('[data-start-range]')?.focus({preventScroll: true});
  else if (origin === 'study') main.querySelector('.aside-nav [data-act="list"]')?.focus({preventScroll: true});
  else main.querySelector(origin === 'group' ? '[data-group][aria-pressed="true"]' : '[data-act="resume"]')?.focus({preventScroll: true});
  toast(`${scopeName(selection)} 풀이 기록을 초기화했습니다.`);
}
function action(name, el) {
  switch (name) {
    case 'devices':
      deviceModal();
      break;
    case 'new-device':
    case 'connect-device':
    case 'copy-device':
    case 'sync-now':
      deviceAction(name, el);
      break;
    case 'resume':
      review = null;
      go(getLast());
      break;
    case 'filter':
      draft = {...study};
      selectModal();
      break;
    case 'apply':
      dialog.close();
      startScope(draft);
      break;
    case 'list':
      listStatus = '';
      listPage = Math.floor(index / 40);
      listModal();
      break;
    case 'list-prev':
      listPage--;
      listModal();
      break;
    case 'list-next':
      listPage++;
      listModal();
      break;
    case 'jump': {
      const v = Number(document.querySelector('#jump-index').value);
      if (!Number.isInteger(v) || v < 1 || v > listed.length) {
        toast('목록에 있는 순번을 입력해 주세요.');
        break;
      }
      dialog.close();
      go(listed[v - 1]);
      break;
    }
    case 'prev':
      go(pool[index - 1]);
      break;
    case 'next':
      go(pool[index + 1]);
      break;
    case 'close':
      dismissDialog();
      break;
    case 'capture':
      capture(current, el);
      break;
    case 'reload':
      solve();
      break;
    case 'retry':
      resetSingleQuestion(current);
      if (review && current) {
        review.answeredIds?.delete(current.id);
        review.peekedIds?.delete(current.id);
      }
      editing = false;
      solve();
      break;
    case 'review-peek':
      if (review?.retry && current) {
        review.peekedIds.add(current.id);
        solve();
      }
      break;
    case 'review-exit':
      review = null;
      if (current) setStudy(questionScope(current, 2));
      solve();
      break;
    case 'history-close': {
      const prev = historyTab;
      historyTab = '';
      refreshHomeProgress();
      if (prev) main.querySelector(`[data-history-tab="${prev}"]`)?.focus({preventScroll: true});
      break;
    }
    case 'history-prev':
      if (historyPage > 0) {
        historyPage--;
        refreshHomeProgress();
        main.querySelector('#history-panel')?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
      }
      break;
    case 'history-next':
      historyPage++;
      refreshHomeProgress();
      main.querySelector('#history-panel')?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
      break;
    case 'written': {
      const v = document.querySelector('#written').value.trim();
      if (!v) {
        toast('저장할 답안을 입력해 주세요.');
        break;
      }
      save({text: v});
      if (review?.retry && current) {
        review.answeredIds.add(current.id);
        review.peekedIds.delete(current.id);
      }
      recordGoalSolve(current);
      solve();
      break;
    }
    case 'confirm-reset':
      confirmReset();
      break;
    case 'goal-regen':
      if (goals) {
        flushPendingMemo();
        goals.regenerateTodayAutoPlan();
        refreshGoalsSection();
        toast('현재 진행상황 기준으로 오늘의 자동 배정을 새로 뽑았습니다.');
      }
      break;
    case 'goal-add':
      flushPendingMemo();
      openGoalAddModal(null, null, false);
      break;
    case 'goal-add-from-manage':
      openGoalAddModal(null, null, true);
      break;
    case 'goal-manage':
      flushPendingMemo();
      goalManageModal();
      break;
    case 'cal-prev':
      if (goals) {
        flushPendingMemo();
        calendarMonth--;
        if (calendarMonth < 1) {
          calendarMonth = 12;
          calendarYear--;
        }
        refreshGoalsSection();
        main.querySelector('[data-act="cal-prev"]')?.focus({preventScroll: true});
      }
      break;
    case 'cal-next':
      if (goals) {
        flushPendingMemo();
        const todayParsed = goals.parseDateKey(goals.getStudyDateKey());
        if (calendarYear < todayParsed.year || (calendarYear === todayParsed.year && calendarMonth < todayParsed.month)) {
          calendarMonth++;
          if (calendarMonth > 12) {
            calendarMonth = 1;
            calendarYear++;
          }
          refreshGoalsSection();
          main.querySelector('[data-act="cal-next"]')?.focus({preventScroll: true});
        }
      }
      break;
    case 'cal-today':
      if (goals) {
        flushPendingMemo();
        const today = goals.getStudyDateKey();
        const todayParsed = goals.parseDateKey(today);
        selectedGoalDate = today;
        calendarYear = todayParsed.year;
        calendarMonth = todayParsed.month;
        refreshGoalsSection();
      }
      break;
  }
}
document.addEventListener('click', e => {
  const el = e.target.closest('button');
  if (!el || el.disabled)
    return;
  if (el.dataset.historyTab) {
    flushPendingMemo();
    const next = el.dataset.historyTab;
    historyTab = historyTab === next ? '' : next;
    historyPage = 0;
    refreshHomeProgress();
    main.querySelector(`[data-history-tab="${next}"]`)?.focus({preventScroll: true});
    if (historyTab) {
      main.querySelector('#history-panel')?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    }
    return;
  }
  if (el.dataset.historyStart) {
    flushPendingMemo();
    startHistoryReview(null, {retrySession: el.dataset.historyStart === 'retry'});
    return;
  }
  if (el.dataset.historyOpen) {
    flushPendingMemo();
    startHistoryReview(el.dataset.historyOpen, {retrySession: false, resetTarget: false});
    return;
  }
  if (el.dataset.historyRetry) {
    flushPendingMemo();
    startHistoryReview(el.dataset.historyRetry, {retrySession: false, resetTarget: true});
    return;
  }
  if (el.dataset.calDate && goals) {
    flushPendingMemo();
    selectedGoalDate = el.dataset.calDate;
    refreshGoalsSection();
    main.querySelector(`.cal-cell[data-cal-date="${selectedGoalDate}"]`)?.focus({preventScroll: true});
    return;
  }
  if (el.dataset.goalToggle && goals) {
    const id = el.dataset.goalToggle;
    const beforeAll = goals.summarizeItems(goals.getDayView(goals.getStudyDateKey()).items).allDone;
    const res = goals.toggleTodayCheck(id);
    if (res) {
      refreshGoalsSection();
      main.querySelector(`[data-goal-toggle="${CSS.escape(id)}"]`)?.focus({preventScroll: true});
      if (res.summary.allDone && !beforeAll) toast('오늘의 공부 목표를 모두 달성했습니다!');
    }
    return;
  }
  if (el.dataset.goalStep && goals) {
    const id = el.dataset.goalStep;
    const delta = Number(el.dataset.delta);
    const beforeAll = goals.summarizeItems(goals.getDayView(goals.getStudyDateKey()).items).allDone;
    const res = goals.adjustTodayCount(id, delta);
    if (res) {
      refreshGoalsSection();
      const btn = main.querySelector(`[data-goal-step="${CSS.escape(id)}"][data-delta="${delta}"]`);
      if (btn && !btn.disabled) btn.focus({preventScroll: true});
      if (res.summary.allDone && !beforeAll) toast('오늘의 공부 목표를 모두 달성했습니다!');
    }
    return;
  }
  if (el.dataset.goalPin && goals) {
    flushPendingMemo();
    const cat = el.dataset.goalPin;
    const inModal = dialog.open && dialog.dataset.kind === 'goals';
    const res = goals.togglePinnedMajor(cat);
    if (!res.ok) {
      if (res.reason === 'limit') toast(`전공 자동 배정 과목 수(${fmt(res.max)}과목)까지 고정할 수 있습니다.`);
      return;
    }
    refreshGoalsSection();
    if (inModal) {
      goalManageModal();
      dialog.querySelector(`[data-goal-pin="${CSS.escape(cat)}"]`)?.focus({preventScroll: true});
    } else {
      main.querySelector(`[data-goal-pin="${CSS.escape(cat)}"]`)?.focus({preventScroll: true});
    }
    toast(res.pinned ? `‘${cat}’ 과목을 매일 자동 배정에 고정했습니다.` : `‘${cat}’ 과목 고정을 해제했습니다.`);
    return;
  }
  if (el.dataset.goalSwap && goals) {
    flushPendingMemo();
    const id = el.dataset.goalSwap;
    const replaced = goals.swapTodayAutoItem(id);
    if (replaced) {
      refreshGoalsSection();
      main.querySelector(`[data-goal-swap="${CSS.escape(id)}"]`)?.focus({preventScroll: true});
      toast(`‘${replaced.title}’ 주제로 바꿨습니다.`);
    } else {
      toast('이 과목에 변경할 다른 미풀이 세부 주제가 없습니다.');
    }
    return;
  }
  if (el.dataset.goalStart && goals) {
    flushPendingMemo();
    const todayView = goals.getDayView(goals.getStudyDateKey());
    const item = todayView.items.find(it => it.id === el.dataset.goalStart);
    if (item) startGoalScope(item);
    return;
  }
  if (el.dataset.goalMode && goals) {
    if (el.dataset.goalMode !== goalFormMode) {
      goalFormMode = el.dataset.goalMode;
      goalAddModal();
    }
    return;
  }
  if (el.dataset.goalChip && goals) {
    const val = Number(el.dataset.goalChip);
    if (Number.isFinite(val) && val >= 1) {
      goalDraft.target = val;
      const input = dialog.querySelector('#goal-target');
      if (input) input.value = String(val);
      dialog.querySelectorAll('[data-goal-chip]').forEach(btn =>
        btn.classList.toggle('active', Number(btn.dataset.goalChip) === val));
    }
    return;
  }
  if (el.dataset.goalMove && goals) {
    goals.moveGoalDef(el.dataset.goalMove, Number(el.dataset.dir));
    goalManageModal();
    refreshGoalsSection();
    return;
  }
  if (el.dataset.goalEdit && goals) {
    openGoalAddModal(null, el.dataset.goalEdit, true);
    return;
  }
  if (el.dataset.goalDelete && goals) {
    const id = el.dataset.goalDelete;
    goals.deleteGoalDef(id);
    if (editingGoalId === id) editingGoalId = null;
    goalManageModal();
    refreshGoalsSection();
    toast('목표를 삭제했습니다. 과거 날짜의 기록은 그대로 유지됩니다.');
    return;
  }
  const rangeRow = el.closest('.range-row');
  const path = rangeRow ? JSON.parse(rangeRow.dataset.path) : [];
  if (el.hasAttribute('data-goal-leaf') && goals) {
    flushPendingMemo();
    const sc = scopeForPath(path);
    const existing = goals.findDefByScope(sc);
    openGoalAddModal(sc, existing?.id || null, false);
    return;
  }
  if (el.dataset.reset) {
    askReset(el.dataset.reset, path);
    return;
  }
  if (el.hasAttribute('data-expand-range')) {
    expandedPath = el.getAttribute('aria-expanded') === 'true' ? path.slice(0, -1) : path;
    main.querySelector('#range-library').innerHTML = rangeLibrary();
    rowForPath(path)?.querySelector('[data-expand-range]')?.focus({preventScroll: true});
    return;
  }
  if (el.hasAttribute('data-start-range')) {
    startScope(scopeForPath(path));
    return;
  }
  if (el.dataset.act)
    return action(el.dataset.act, el);
  if (el.dataset.group) {
    if (el.dataset.group === tab) return;
    tab = el.dataset.group;
    expandedPath = [];
    main.querySelector('#range-library').innerHTML = rangeLibrary();
    main.querySelector('[data-group][aria-pressed="true"]').focus({preventScroll: true});
    return;
  }
  if (el.dataset.id) {
    dialog.close();
    go(byId.get(el.dataset.id));
    return;
  }
  if (el.dataset.choice) {
    save({pick: Number(el.dataset.choice)});
    if (review?.retry && current) {
      review.answeredIds.add(current.id);
      review.peekedIds.delete(current.id);
    }
    recordGoalSolve(current);
    editing = false;
    solve();
    return;
  }
  if (el.dataset.manual) {
    const r = {...records.get(current.id), manual: el.dataset.manual},
          input = document.querySelector('#written');
    if (input)
      r.text = input.value;
    save(r);
    if (review?.retry && current) {
      review.answeredIds.add(current.id);
      review.peekedIds.delete(current.id);
    }
    recordGoalSolve(current);
    solve();
  }
});
document.addEventListener('input', e => {
  if (e.target.id === 'goal-target' && dialog.open && dialog.dataset.kind === 'goals') {
    const val = Number(e.target.value);
    if (Number.isFinite(val) && val >= 1) goalDraft.target = val;
    dialog.querySelectorAll('[data-goal-chip]').forEach(btn =>
      btn.classList.toggle('active', Number(btn.dataset.goalChip) === val));
    return;
  }
  if (e.target.id === 'daily-memo' && goals) {
    const dateKey = e.target.dataset.memoDate;
    const value = e.target.value;
    const statusEl = document.querySelector('#daily-memo-status');
    if (statusEl) statusEl.textContent = '저장 중…';
    clearTimeout(memoTimer);
    memoTimer = setTimeout(() => {
      memoTimer = null;
      goals.saveMemo(dateKey, value);
      const sEl = document.querySelector('#daily-memo-status');
      if (sEl) sEl.textContent = value.trim() ? '저장됨' : '자동 저장';
      const cell = main.querySelector(`.cal-cell[data-cal-date="${dateKey}"]`);
      if (cell) cell.classList.toggle('has-memo', Boolean(value.trim()));
    }, 350);
    return;
  }
  if (e.target.id !== 'written' || !current)
    return;
  const text = e.target.value;
  if (text.trim())
    save({text}, {draft: true});
  else {
    records.delete(current.id);
    persist(entry + current.id, null);
  }
  main.querySelector('.feedback')?.remove();
  if (!review) {
    const s = stats(pool), sidebar = main.querySelector('.reader-aside');
    const asideStats = sidebar?.querySelector('.aside-stats');
    if (asideStats) asideStats.innerHTML = `<b>${percent(s.done, s.total)}%</b>${scopeCounts(s, 'study')}`;
    const barFill = sidebar?.querySelector('.bar i');
    if (barFill) barFill.style.width = (s.total ? s.done / s.total * 100 : 0) + '%';
    const resetBtn = sidebar?.querySelector('[data-reset="study"]');
    if (resetBtn) resetBtn.disabled = !s.done;
  }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'history-group') {
    historyGroup = el.value;
    historyCategory = '';
    historyPage = 0;
    refreshHomeProgress();
    main.querySelector('#history-group')?.focus({preventScroll: true});
    return;
  }
  if (el.id === 'history-category') {
    historyCategory = el.value;
    historyPage = 0;
    refreshHomeProgress();
    main.querySelector('#history-category')?.focus({preventScroll: true});
    return;
  }
  if (el.id === 'history-sort') {
    historySort = el.value === 'catalog' ? 'catalog' : 'recent';
    historyPage = 0;
    refreshHomeProgress();
    main.querySelector('#history-sort')?.focus({preventScroll: true});
    return;
  }
  if (el.hasAttribute('data-goal-input') && goals) {
    const id = el.dataset.goalInput;
    const beforeAll = goals.summarizeItems(goals.getDayView(goals.getStudyDateKey()).items).allDone;
    const res = goals.setTodayCount(id, el.value);
    if (res) {
      refreshGoalsSection();
      if (res.summary.allDone && !beforeAll) toast('오늘의 공부 목표를 모두 달성했습니다!');
    }
    return;
  }
  if (el.id === 'goal-auto-enabled' && goals) {
    goals.updateSettings({autoEnabled: el.checked});
    const grid = dialog.querySelector('.goal-auto-grid');
    if (grid) grid.hidden = !el.checked;
    const pinBox = dialog.querySelector('.goal-pin-box');
    if (pinBox) pinBox.hidden = !el.checked;
    refreshGoalsSection();
    toast(el.checked ? '진행상황 기반 자동 배정을 켰습니다.' : '자동 배정을 껐습니다.');
    return;
  }
  if ((el.id === 'goal-psat-count' || el.id === 'goal-major-cats' || el.id === 'goal-major-count' ||
       el.id === 'goal-ncs-cats' || el.id === 'goal-ncs-count') && goals) {
    const patch = {};
    if (el.id === 'goal-psat-count') patch.psatPerCategory = Number(el.value);
    if (el.id === 'goal-major-cats') patch.majorSubjectCount = Number(el.value);
    if (el.id === 'goal-major-count') patch.majorPerCategory = Number(el.value);
    if (el.id === 'goal-ncs-cats') patch.ncsSubjectCount = Number(el.value);
    if (el.id === 'goal-ncs-count') patch.ncsPerCategory = Number(el.value);
    const updated = goals.updateSettings(patch);
    el.value = String(
      el.id === 'goal-psat-count' ? updated.psatPerCategory :
      el.id === 'goal-major-cats' ? updated.majorSubjectCount :
      el.id === 'goal-major-count' ? updated.majorPerCategory :
      el.id === 'goal-ncs-cats' ? updated.ncsSubjectCount : updated.ncsPerCategory
    );
    if (el.id === 'goal-major-cats') {
      goalManageModal();
      dialog.querySelector('#goal-major-cats')?.focus({preventScroll: true});
    } else {
      const pinCountEl = dialog.querySelector('.goal-pin-box-head small');
      if (pinCountEl) pinCountEl.textContent = `${fmt(updated.pinnedMajorCategories.length)} / ${fmt(updated.majorSubjectCount)}과목 고정`;
    }
    refreshGoalsSection();
    toast('자동 배정 설정을 저장했습니다.');
    return;
  }
  if (el.id === 'goal-reset-hour' && goals) {
    const hour = goals.setResetHour(el.value);
    syncStudyDayState();
    rescheduleStudyDay?.();
    refreshTodayCounts();
    refreshGoalsSection();
    toast(`하루 초기화 시각을 ${formatResetHour(hour)} (KST)로 변경했습니다.`);
    return;
  }
  if (el.dataset.goalScope && goals) {
    const field = el.dataset.goalScope;
    const targetInput = dialog.querySelector('#goal-target');
    if (targetInput && Number(targetInput.value) >= 1) goalDraft.target = Number(targetInput.value);
    const rightInput = dialog.querySelector('#goal-right-only');
    if (rightInput) goalDraft.rightOnly = rightInput.checked;
    goalDraft[field] = el.value;
    const idx = rangeFields.indexOf(field);
    for (const deeper of rangeFields.slice(idx + 1)) goalDraft[deeper] = '';
    goalDraft = normalizeGoalScopeDraft(goalDraft);
    goalAddModal();
    dialog.querySelector(`[data-goal-scope="${field}"]`)?.focus({preventScroll: true});
    return;
  }
  if (el.id === 'goal-type') {
    goalDraft.type = el.value === 'count' ? 'count' : 'check';
    const countFields = dialog.querySelector('.goal-count-fields');
    if (countFields) countFields.hidden = el.value !== 'count';
    return;
  }
  if (el.id === 'goal-right-only') {
    goalDraft.rightOnly = el.checked;
    return;
  }
  if (el.id === 'list-filter') {
    listStatus = el.value;
    listPage = 0;
    listModal();
    return;
  }
  if (!el.dataset.field)
    return;
  if (dialog.open && dialog.dataset.kind === 'filter') {
    changeField(draft, el.dataset.field, el.value);
    selectModal();
  }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'goal-form' || !goals) return;
  e.preventDefault();
  const wasEdit = Boolean(editingGoalId);
  try {
    if (goalFormMode === 'scope') {
      goalDraft = normalizeGoalScopeDraft(goalDraft);
      if (!goalDraft.subtopic) {
        toast('학습할 세부 주제를 선택해 주세요.');
        return;
      }
      const target = Math.max(1, Math.round(Number(dialog.querySelector('#goal-target')?.value || 10)));
      const rightOnly = Boolean(dialog.querySelector('#goal-right-only')?.checked);
      const existing = goals.findDefByScope(goalDraft);
      const saveId = editingGoalId || existing?.id || undefined;
      goals.saveGoalDef({
        id: saveId,
        title: goalDraft.subtopic,
        type: 'count',
        target,
        unit: '문항',
        step: 1,
        link: {
          kind: 'scope',
          group: goalDraft.group,
          category: goalDraft.category,
          topic: goalDraft.topic,
          subtopic: goalDraft.subtopic,
          rightOnly
        }
      });
      toast(wasEdit || existing ? `‘${goalDraft.subtopic}’ 목표를 ${fmt(target)}문항으로 저장했습니다.` : `‘${goalDraft.subtopic}’ ${fmt(target)}문항 목표를 추가했습니다.`);
    } else {
      const title = dialog.querySelector('#goal-title')?.value.trim();
      if (!title) {
        toast('목표 이름을 입력해 주세요.');
        dialog.querySelector('#goal-title')?.focus();
        return;
      }
      const type = dialog.querySelector('#goal-type')?.value === 'count' ? 'count' : 'check';
      const target = type === 'count' ? Math.max(1, Math.round(Number(dialog.querySelector('#goal-target')?.value || 10))) : 1;
      const unit = type === 'count' ? (dialog.querySelector('#goal-unit')?.value ?? '') : '';
      goals.saveGoalDef({
        id: editingGoalId || undefined,
        title,
        type,
        target,
        unit,
        step: 1,
        link: {kind: 'none'}
      });
      toast(wasEdit ? '목표를 수정했습니다.' : '새 공부 목표를 추가했습니다.');
    }
    editingGoalId = null;
    refreshGoalsSection();
    if (goalReturnToManage) goalManageModal();
    else dialog.close();
  } catch (err) {
    toast(err?.message || '목표를 저장하지 못했습니다.');
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.hasAttribute?.('data-goal-input')) {
    e.target.blur();
  }
});
dialog.addEventListener('click', e => {
  if (e.target === dialog)
    dismissDialog();
});
dialog.addEventListener('cancel', e => {
  if (pendingReset?.origin === 'draft') {
    e.preventDefault();
    dismissDialog();
  }
});
dialog.addEventListener('close', () => {
  pendingReset = null;
  editingGoalId = null;
  goalReturnToManage = false;
  refreshDeviceView();
});
document.addEventListener('focusout', e => {
  if (e.target.id === 'daily-memo') flushPendingMemo();
  if ((e.target.id === 'written' || e.target.id === 'daily-memo' || e.target.hasAttribute('data-goal-input')) && deferredView) {
    setTimeout(refreshDeviceView, 0);
  }
});
window.addEventListener('pagehide', () => {
  if (memoTimer) {
    flushPendingMemo();
    if (syncReady) void window.LibrarySync?.flush?.();
  }
});
window.addEventListener('hashchange', () => {
  flushPendingMemo();
  if (dialog.open)
    dialog.close();
  editing = false;
  render();
  window.scrollTo(0, 0);
});
window.addEventListener('storage', e => {
  if (e.key?.startsWith(entry)) {
    const id = e.key.slice(entry.length), r = read(e.key, null);
    if (r)
      records.set(id, r);
    else
      records.delete(id);
    if (!dialog.open && !isTextInputFocused())
      render(false);
    else
      refreshTodayCounts();
  } else if (e.key?.startsWith(prefix) && goals?.isGoalShortKey(e.key.slice(prefix.length))) {
    const shortKey = e.key.slice(prefix.length);
    goals.applyExternalKey(shortKey, read(e.key, null));
    if (shortKey === 'goal.settings') rescheduleStudyDay?.();
    if (!dialog.open && !isTextInputFocused())
      render(false);
    else
      refreshTodayCounts();
  } else if (e.key === null) {
    records.clear();
    goals?.clearMemory();
    render(false);
  }
});
function watchStudyDay() {
  let displayedDay = currentStudyDay(), timer;
  function schedule() {
    clearTimeout(timer);
    const day = currentStudyDay();
    if (day !== displayedDay) {
      displayedDay = day;
      refreshTodayCounts();
      if (goals) {
        syncStudyDayState();
        if (!location.hash.startsWith('#solve') && !dialog.open && !isTextInputFocused()) {
          refreshGoalsSection();
        }
      }
    }
    const resetHour = goals ? goals.getResetHour() : 0;
    const nextBoundary = Date.parse(day) + dayMs - (koreaOffsetMs - resetHour * 3600000);
    timer = setTimeout(schedule, Math.max(0, nextBoundary - Date.now()));
  }
  rescheduleStudyDay = schedule;
  // A background tab or suspended phone may wake after the scheduled rollover.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  window.addEventListener('pageshow', schedule);
  window.addEventListener('focus', schedule);
  schedule();
}
async function boot() {
  try {
    const catalogFiles = ['psat', 'major', 'ncs'];
    const catalogGroups = ['PSAT', '전공', 'NCS 모듈형'];
    const sets = window.LibraryPrivate ? await window.LibraryPrivate.loadCatalogs() : await Promise.all(catalogFiles.map(async (file) => {
      const res = await fetch('data/' + file + '.json');
      if (!res.ok)
        throw new Error();
      return res.json();
    }));
    sets.forEach((rows, i) => {
      const group = catalogGroups[i] || 'NCS 모듈형';
      for (const q of rows) {
        q.group = group;
        byId.set(q.id, q);
        questions.push(q);
      }
    });
    const position = q => {
      const i = order.indexOf(q.category);
      return i < 0 ? order.length : i;
    };
    questions.sort((a, b) => position(a) - position(b));
    hydrate();
    goals?.init({prefix, read, persist, byId, records, getState: state, questions, order});
    const sync = window.LibrarySync;
    const profile = window.LibraryPrivate?.pairingCode() || incomingPair;
    if (sync) {
      const savedProfile = profile || sync.code();
      if (window.LibrarySyncConfigGate && savedProfile) await window.LibrarySyncConfigGate.unlock(savedProfile);
      syncReady = true;
      if (savedProfile) main.innerHTML = '<p class="loading" role="status">저장된 진도를 불러오는 중입니다…</p>';
      await Promise.race([
        sync.start({snapshot: deviceSnapshot, onApply: applyDeviceChanges, onStatus: setSyncState}),
        new Promise(resolve => setTimeout(resolve, 8000))
      ]);
      if (profile && profile !== sync.code()) {
        try {
          await Promise.race([
            connectDevice(profile, true),
            new Promise(resolve => setTimeout(resolve, 8000))
          ]);
        }
        catch { setSyncState('offline'); toast('기기 연결을 마치지 못했습니다. 개인 링크를 다시 열어 주세요.'); }
      }
    }
    // The synced cursor and range may arrive in either order. Restore them together
    // before the first render, keeping an explicit incoming question link intact.
    booting = false;
    goals?.upgradeLegacyState?.();
    restoreStudy();
    render(!profile && !sync?.code());
    watchStudyDay();
    if (memoryOnly)
      toast('브라우저 저장 공간을 사용할 수 없습니다.');
  } catch {
    main.innerHTML =
        '<div class="panel"><h1>문제집을 열 수 없습니다</h1><p>연결을 확인한 뒤 다시 시도해 주세요.</p><button class="primary" onclick="location.reload()">다시 불러오기</button></div>';
  }
}
boot();
