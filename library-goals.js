(function () {
  'use strict';

  const KST_OFFSET_HOURS = 9;
  const HOUR_MS = 3600000;
  const DEFAULT_RESET_HOUR = 0;
  const SETTINGS_KEY = 'goal.settings';
  const DEF_PREFIX = 'goal.def.';
  const DAY_PREFIX = 'goal.day.';
  const DEF_KEY_RE = /^goal\.def\.([\w-]{1,64})$/;
  const DAY_KEY_RE = /^goal\.day\.(\d{4}-\d{2}-\d{2})$/;
  const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

  let deps = null;
  let settings = {resetHour: DEFAULT_RESET_HOUR};
  const defs = new Map();
  const days = new Map();
  const sessionSolved = {date: '', map: Object.create(null)};

  function nowMs() {
    return deps?.now ? deps.now() : Date.now();
  }

  function clampInt(value, min, max, fallback) {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatUtcDateKey(dt) {
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function parseDateKey(key) {
    if (typeof key !== 'string' || !DATE_KEY_RE.test(key)) return null;
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return {year: y, month: m, day: d, utc: dt};
  }

  function shiftDateKey(key, deltaDays) {
    const parsed = parseDateKey(key);
    if (!parsed) return key;
    const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays));
    return formatUtcDateKey(dt);
  }

  function getResetHour() {
    return clampInt(settings.resetHour, 0, 11, DEFAULT_RESET_HOUR);
  }

  function getKstClock(ms = nowMs()) {
    const kst = new Date(ms + KST_OFFSET_HOURS * HOUR_MS);
    return {
      dateKey: formatUtcDateKey(kst),
      year: kst.getUTCFullYear(),
      month: kst.getUTCMonth() + 1,
      day: kst.getUTCDate(),
      hour: kst.getUTCHours(),
      minute: kst.getUTCMinutes()
    };
  }

  function getStudyDateKey(ms = nowMs(), resetHour = getResetHour()) {
    const adjusted = new Date(ms + (KST_OFFSET_HOURS - resetHour) * HOUR_MS);
    return formatUtcDateKey(adjusted);
  }

  function isLateNightExtension(ms = nowMs()) {
    const resetHour = getResetHour();
    if (resetHour <= 0) return false;
    const kst = getKstClock(ms);
    return kst.hour < resetHour;
  }

  function formatKoreanDate(dateKey, includeYear = true) {
    const parsed = parseDateKey(dateKey);
    if (!parsed) return dateKey;
    const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
    const wd = weekdays[parsed.utc.getUTCDay()];
    return includeYear
      ? `${parsed.year}년 ${parsed.month}월 ${parsed.day}일 (${wd})`
      : `${parsed.month}월 ${parsed.day}일 (${wd})`;
  }

  function normalizeLink(raw) {
    if (!raw || typeof raw !== 'object') {
      return {kind: 'none', value: '', rightOnly: false};
    }
    if (raw.kind === 'scope') {
      const group = String(raw.group || '').trim().slice(0, 40);
      const category = String(raw.category || '').trim().slice(0, 80);
      const topic = String(raw.topic || '').trim().slice(0, 80);
      const subtopic = String(raw.subtopic || '').trim().slice(0, 80);
      if (!group && !category && !topic && !subtopic) {
        return {kind: 'none', value: '', rightOnly: false};
      }
      return {kind: 'scope', group, category, topic, subtopic, rightOnly: Boolean(raw.rightOnly)};
    }
    const kind = ['none', 'all', 'group', 'category'].includes(raw.kind) ? raw.kind : 'none';
    const value = kind === 'group' || kind === 'category' ? String(raw.value || '').trim().slice(0, 80) : '';
    const validKind = (kind === 'group' || kind === 'category') && !value ? 'none' : kind;
    return {
      kind: validKind,
      value: validKind === 'group' || validKind === 'category' ? value : '',
      rightOnly: validKind !== 'none' && Boolean(raw.rightOnly)
    };
  }

  function linkScope(link) {
    const norm = normalizeLink(link);
    if (norm.kind === 'scope') {
      return {group: norm.group, category: norm.category, topic: norm.topic, subtopic: norm.subtopic};
    }
    if (norm.kind === 'group') return {group: norm.value, category: '', topic: '', subtopic: ''};
    if (norm.kind === 'category') return {group: '', category: norm.value, topic: '', subtopic: ''};
    if (norm.kind === 'all') return {group: '', category: '', topic: '', subtopic: ''};
    return null;
  }

  function scopeParentPath(link) {
    const norm = normalizeLink(link);
    if (norm.kind === 'scope') {
      const parts = [norm.group, norm.category, norm.topic].filter(Boolean);
      return parts.join(' › ');
    }
    return '';
  }

  function linkLabel(link) {
    const norm = normalizeLink(link);
    if (norm.kind === 'none') return '';
    if (norm.kind === 'scope') {
      const path = [norm.category, norm.topic, norm.subtopic].filter(Boolean).join(' › ') || norm.group;
      return norm.rightOnly ? `${path} (정답)` : path;
    }
    let base = '전체 풀이';
    if (norm.kind === 'group') base = `${norm.value} 풀이`;
    else if (norm.kind === 'category') base = `${norm.value} 풀이`;
    return norm.rightOnly ? `${base} (정답)` : base;
  }

  function normalizeDef(raw, fallbackId) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || fallbackId || '').trim();
    if (!/^[\w-]{1,64}$/.test(id)) return null;
    const title = String(raw.title || '').trim().slice(0, 60);
    if (!title) return null;
    const type = raw.type === 'count' ? 'count' : 'check';
    const target = type === 'count' ? clampInt(raw.target, 1, 9999, 10) : 1;
    const unit = type === 'count' ? String(raw.unit ?? '문항').trim().slice(0, 12) : '';
    const step = type === 'count' ? clampInt(raw.step, 1, 500, 1) : 1;
    const link = normalizeLink(raw.link);
    const order = Number.isFinite(Number(raw.order)) ? Number(raw.order) : 0;
    const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : nowMs();
    return {id, title, type, target, unit, step, link, order, createdAt};
  }

  function normalizeSnapshotItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').trim();
    if (!/^[\w-]{1,64}$/.test(id)) return null;
    const title = String(raw.title || '').trim().slice(0, 60);
    if (!title) return null;
    const type = raw.type === 'count' ? 'count' : 'check';
    const target = type === 'count' ? clampInt(raw.target, 1, 9999, 10) : 1;
    const unit = type === 'count' ? String(raw.unit ?? '').trim().slice(0, 12) : '';
    const step = type === 'count' ? clampInt(raw.step, 1, 500, 1) : 1;
    const link = normalizeLink(raw.link);
    const autoCount = clampInt(raw.autoCount, 0, 99999, 0);
    const manualDelta = type === 'count' ? clampInt(raw.manualDelta, -99999, 99999, 0) : 0;
    const manualDone = type === 'check' && typeof raw.manualDone === 'boolean' ? raw.manualDone : null;
    return {id, title, type, target, unit, step, link, autoCount, manualDelta, manualDone};
  }

  function normalizeSolvedMap(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [qId, status] of Object.entries(raw)) {
      if (['right', 'wrong', 'pending'].includes(status)) out[qId] = status;
    }
    return out;
  }

  function normalizeDay(raw, dateKey) {
    if (!raw || typeof raw !== 'object' || !parseDateKey(dateKey)) return null;
    const items = Array.isArray(raw.items) ? raw.items.map(normalizeSnapshotItem).filter(Boolean) : [];
    const solved = normalizeSolvedMap(raw.solved);
    const memo = typeof raw.memo === 'string' ? raw.memo.slice(0, 2000) : '';
    const resetHour = clampInt(raw.resetHour, 0, 11, getResetHour());
    return {date: dateKey, resetHour, memo, solved, items};
  }

  function makeSnapshotItemFromDef(def) {
    return {
      id: def.id,
      title: def.title,
      type: def.type,
      target: def.target,
      unit: def.unit,
      step: def.step,
      link: normalizeLink(def.link),
      autoCount: 0,
      manualDelta: 0,
      manualDone: null
    };
  }

  function cloneDay(day) {
    return {
      date: day.date,
      resetHour: day.resetHour,
      memo: day.memo,
      solved: {...day.solved},
      items: day.items.map(it => ({...it, link: {...it.link}}))
    };
  }

  function listDefs() {
    return Array.from(defs.values()).sort((a, b) =>
      a.order !== b.order ? a.order - b.order : a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  }

  function matchesLinkScope(link, question) {
    if (!link || link.kind === 'none' || !question) return false;
    if (link.kind === 'scope') {
      if (link.group && question.group !== link.group) return false;
      if (link.category && question.category !== link.category) return false;
      if (link.topic && question.topic !== link.topic) return false;
      if (link.subtopic && question.subtopic !== link.subtopic) return false;
      return true;
    }
    if (link.kind === 'all') return true;
    if (link.kind === 'group') return question.group === link.value;
    if (link.kind === 'category') return question.category === link.value;
    return false;
  }

  function matchesLink(link, question, result) {
    if (!matchesLinkScope(link, question)) return false;
    if (link.rightOnly && result !== 'right') return false;
    return true;
  }

  function findDefByScope(scope) {
    if (!scope) return null;
    for (const def of listDefs()) {
      if (def.link?.kind !== 'scope') continue;
      if (
        (def.link.group || '') === (scope.group || '') &&
        (def.link.category || '') === (scope.category || '') &&
        (def.link.topic || '') === (scope.topic || '') &&
        (def.link.subtopic || '') === (scope.subtopic || '')
      ) return def;
    }
    return null;
  }

  function getMatchingTodayItems(question) {
    if (!question) return [];
    const todayView = getDayView(getStudyDateKey());
    return todayView.items
      .filter(it => matchesLinkScope(it.link, question))
      .map(it => ({item: it, evaluated: evalItem(it)}));
  }

  function computeAutoCount(link, solvedMap) {
    if (!link || link.kind === 'none' || !deps?.byId) return 0;
    let count = 0;
    for (const [qId, result] of Object.entries(solvedMap || {})) {
      const q = deps.byId.get(qId);
      if (q && matchesLink(link, q, result)) count++;
    }
    return count;
  }

  function evalItem(item) {
    const hasLink = Boolean(item.link && item.link.kind !== 'none');
    const autoCount = Math.max(0, Math.round(Number(item.autoCount) || 0));
    if (item.type === 'check') {
      const autoDone = hasLink && autoCount >= 1;
      const done = typeof item.manualDone === 'boolean' ? item.manualDone : autoDone;
      return {
        current: done ? 1 : 0,
        target: 1,
        done,
        ratio: done ? 1 : 0,
        autoCount,
        manualDelta: 0,
        hasLink,
        autoDone
      };
    }
    const target = Math.max(1, Math.round(Number(item.target) || 1));
    const manualDelta = Math.round(Number(item.manualDelta) || 0);
    const current = Math.max(0, autoCount + manualDelta);
    const done = current >= target;
    return {
      current,
      target,
      done,
      ratio: Math.min(1, current / target),
      autoCount,
      manualDelta,
      hasLink,
      autoDone: false
    };
  }

  function summarizeItems(items) {
    const list = Array.isArray(items) ? items : [];
    const total = list.length;
    if (!total) {
      return {total: 0, completed: 0, remaining: 0, percent: 0, allDone: false, level: 0};
    }
    let completed = 0;
    let sumRatio = 0;
    for (const item of list) {
      const e = evalItem(item);
      if (e.done) completed++;
      sumRatio += e.ratio;
    }
    const remaining = total - completed;
    const allDone = completed === total;
    let percent = allDone ? 100 : Math.min(99, Math.round((sumRatio / total) * 100));
    if (sumRatio > 0 && percent === 0) percent = 1;
    const level = allDone ? 3 : percent >= 50 ? 2 : percent > 0 ? 1 : 0;
    return {total, completed, remaining, percent, allDone, level};
  }

  function persistKey(shortKey, value, sync = true) {
    deps.persist(deps.prefix + shortKey, value, sync);
  }

  function saveDay(day, sync = true) {
    days.set(day.date, day);
    persistKey(DAY_PREFIX + day.date, day, sync);
    return day;
  }

  function collectSeededTodaySolved(today) {
    const merged = {};
    if (deps?.records && deps?.byId && deps?.getState) {
      for (const [qId, rec] of deps.records) {
        if (rec?.lastSolvedDay !== today) continue;
        const q = deps.byId.get(qId);
        if (!q) continue;
        const st = deps.getState(q);
        if (['right', 'wrong', 'pending'].includes(st)) merged[qId] = st;
      }
    }
    if (sessionSolved.date === today) {
      Object.assign(merged, sessionSolved.map);
    }
    return merged;
  }

  function buildVirtualToday(today) {
    const solved = collectSeededTodaySolved(today);
    const items = listDefs().map(def => {
      const item = makeSnapshotItemFromDef(def);
      item.autoCount = computeAutoCount(item.link, solved);
      return item;
    });
    return {date: today, resetHour: getResetHour(), memo: '', solved, items, virtual: true};
  }

  function getDayView(dateKey) {
    const today = getStudyDateKey();
    const stored = days.get(dateKey);
    if (stored) {
      return {...cloneDay(stored), isToday: dateKey === today, hasRecord: true};
    }
    if (dateKey === today) {
      return {...buildVirtualToday(today), isToday: true, hasRecord: false};
    }
    return {
      date: dateKey,
      resetHour: getResetHour(),
      memo: '',
      solved: {},
      items: [],
      isToday: false,
      hasRecord: false
    };
  }

  function ensureTodayRecord() {
    const today = getStudyDateKey();
    const existing = days.get(today);
    if (existing) {
      const copy = cloneDay(existing);
      if (sessionSolved.date === today) {
        Object.assign(copy.solved, sessionSolved.map);
      }
      return copy;
    }
    const base = buildVirtualToday(today);
    delete base.virtual;
    return base;
  }

  function recomputeAutoCounts(day) {
    for (const item of day.items) {
      if (item.link && item.link.kind !== 'none') {
        item.autoCount = computeAutoCount(item.link, day.solved);
      } else {
        item.autoCount = 0;
      }
    }
  }

  function syncTodaySnapshotWithDefs() {
    const today = getStudyDateKey();
    const existing = days.get(today);
    if (!existing) return;
    const prevById = new Map(existing.items.map(it => [it.id, it]));
    const next = cloneDay(existing);
    next.resetHour = getResetHour();
    next.items = listDefs().map(def => {
      const prev = prevById.get(def.id);
      const item = makeSnapshotItemFromDef(def);
      if (prev) {
        if (item.type === 'count' && prev.type === 'count') {
          item.manualDelta = prev.manualDelta;
        } else if (item.type === 'check' && prev.type === 'check') {
          item.manualDone = prev.manualDone;
        }
      }
      item.autoCount = computeAutoCount(item.link, next.solved);
      return item;
    });
    saveDay(next);
  }

  function generateId() {
    const time = nowMs().toString(36);
    let rand = '';
    if (globalThis.crypto?.getRandomValues) {
      const bytes = crypto.getRandomValues(new Uint8Array(4));
      rand = Array.from(bytes, b => b.toString(36).padStart(2, '0')).join('').slice(0, 6);
    } else {
      rand = Math.random().toString(36).slice(2, 8);
    }
    return `g_${time}_${rand}`;
  }

  function saveGoalDef(input) {
    const isEdit = Boolean(input.id && defs.has(input.id));
    const existing = isEdit ? defs.get(input.id) : null;
    const ordered = listDefs();
    const maxOrder = ordered.length ? Math.max(...ordered.map(d => d.order)) : -1;
    const def = normalizeDef({
      id: isEdit ? existing.id : generateId(),
      title: input.title,
      type: input.type,
      target: input.target,
      unit: input.unit,
      step: input.step,
      link: input.link,
      order: existing ? existing.order : maxOrder + 1,
      createdAt: existing ? existing.createdAt : nowMs()
    });
    if (!def) throw new Error('목표 이름을 입력해 주세요.');
    defs.set(def.id, def);
    persistKey(DEF_PREFIX + def.id, def);
    const today = getStudyDateKey();
    if (!days.has(today) && Object.keys(collectSeededTodaySolved(today)).length > 0) {
      saveDay(ensureTodayRecord());
    } else {
      syncTodaySnapshotWithDefs();
    }
    return def;
  }

  function deleteGoalDef(id) {
    if (!defs.has(id)) return false;
    defs.delete(id);
    persistKey(DEF_PREFIX + id, null);
    syncTodaySnapshotWithDefs();
    return true;
  }

  function moveGoalDef(id, direction) {
    const ordered = listDefs();
    const idx = ordered.findIndex(d => d.id === id);
    const swapIdx = idx + (direction < 0 ? -1 : 1);
    if (idx < 0 || swapIdx < 0 || swapIdx >= ordered.length) return false;
    const swapped = [...ordered];
    [swapped[idx], swapped[swapIdx]] = [swapped[swapIdx], swapped[idx]];
    swapped.forEach((def, order) => {
      if (def.order !== order) {
        const updated = {...def, order};
        defs.set(updated.id, updated);
        persistKey(DEF_PREFIX + updated.id, updated);
      }
    });
    syncTodaySnapshotWithDefs();
    return true;
  }

  function setResetHour(hour) {
    const nextHour = clampInt(hour, 0, 11, DEFAULT_RESET_HOUR);
    if (nextHour === getResetHour()) return nextHour;
    settings = {resetHour: nextHour};
    persistKey(SETTINGS_KEY, settings);
    return nextHour;
  }

  function toggleTodayCheck(goalId) {
    const day = ensureTodayRecord();
    const item = day.items.find(it => it.id === goalId);
    if (!item || item.type !== 'check') return null;
    const before = evalItem(item);
    item.manualDone = !before.done;
    saveDay(day);
    return {item, evaluated: evalItem(item), summary: summarizeItems(day.items)};
  }

  function adjustTodayCount(goalId, delta) {
    const day = ensureTodayRecord();
    const item = day.items.find(it => it.id === goalId);
    if (!item || item.type !== 'count') return null;
    const before = evalItem(item);
    const nextValue = Math.max(0, before.current + Math.round(Number(delta) || 0));
    item.manualDelta = nextValue - before.autoCount;
    saveDay(day);
    return {item, evaluated: evalItem(item), summary: summarizeItems(day.items)};
  }

  function setTodayCount(goalId, totalValue) {
    const day = ensureTodayRecord();
    const item = day.items.find(it => it.id === goalId);
    if (!item || item.type !== 'count') return null;
    const before = evalItem(item);
    const clamped = clampInt(totalValue, 0, 99999, before.current);
    item.manualDelta = clamped - before.autoCount;
    saveDay(day);
    return {item, evaluated: evalItem(item), summary: summarizeItems(day.items)};
  }

  function saveMemo(dateKey, text) {
    if (!parseDateKey(dateKey)) return null;
    const memo = String(text ?? '').slice(0, 2000);
    const today = getStudyDateKey();
    let day;
    if (days.has(dateKey)) {
      day = cloneDay(days.get(dateKey));
    } else if (dateKey === today) {
      if (!memo.trim()) return null;
      day = ensureTodayRecord();
    } else {
      if (!memo.trim()) return null;
      day = {date: dateKey, resetHour: getResetHour(), memo: '', solved: {}, items: []};
    }
    if (day.memo === memo) return day;
    day.memo = memo;
    if (dateKey < today && !day.items.length && !Object.keys(day.solved).length && !memo.trim()) {
      days.delete(dateKey);
      persistKey(DAY_PREFIX + dateKey, null);
      return null;
    }
    return saveDay(day);
  }

  function recordSolve(question, result) {
    if (!question?.id || !['right', 'wrong', 'pending'].includes(result)) {
      return {changed: false, newlyCompleted: [], allDoneNow: false, wasAllDone: false};
    }
    const today = getStudyDateKey();
    if (sessionSolved.date !== today) {
      sessionSolved.date = today;
      sessionSolved.map = Object.create(null);
    }
    sessionSolved.map[question.id] = result;

    if (!defs.size && !days.has(today)) {
      return {changed: false, newlyCompleted: [], allDoneNow: false, wasAllDone: false};
    }

    const day = ensureTodayRecord();
    const beforeSummary = summarizeItems(day.items);
    const beforeDoneIds = new Set(day.items.filter(it => evalItem(it).done).map(it => it.id));

    const prevResult = day.solved[question.id];
    day.solved[question.id] = result;
    recomputeAutoCounts(day);

    const hasLinkedGoal = day.items.some(it => it.link && it.link.kind !== 'none');
    if (!hasLinkedGoal && prevResult === result && days.has(today)) {
      return {changed: false, newlyCompleted: [], allDoneNow: beforeSummary.allDone, wasAllDone: beforeSummary.allDone};
    }

    saveDay(day);
    const afterSummary = summarizeItems(day.items);
    const newlyCompleted = day.items.filter(it => !beforeDoneIds.has(it.id) && evalItem(it).done);
    return {
      changed: true,
      newlyCompleted,
      allDoneNow: afterSummary.allDone,
      wasAllDone: beforeSummary.allDone
    };
  }

  function isDayAchieved(dateKey) {
    const day = days.get(dateKey);
    if (!day) return false;
    return summarizeItems(day.items).allDone;
  }

  function getStreak() {
    const today = getStudyDateKey();
    const todayDone = isDayAchieved(today);
    let current = 0;
    let cursor = todayDone ? today : shiftDateKey(today, -1);
    while (isDayAchieved(cursor)) {
      current++;
      cursor = shiftDateKey(cursor, -1);
    }

    const achieved = [];
    for (const key of days.keys()) {
      if (key <= today && isDayAchieved(key)) achieved.push(key);
    }
    achieved.sort();

    let best = 0;
    let run = 0;
    let prev = '';
    for (const key of achieved) {
      if (prev && shiftDateKey(prev, 1) === key) run++;
      else run = 1;
      if (run > best) best = run;
      prev = key;
    }
    return {current, best, todayDone};
  }

  function getMonthCalendar(year, month) {
    const today = getStudyDateKey();
    const firstUtc = new Date(Date.UTC(year, month - 1, 1));
    const startWeekday = firstUtc.getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < startWeekday; i++) cells.push(null);

    let achievedCount = 0;
    let activeCount = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = `${year}-${pad2(month)}-${pad2(d)}`;
      const stored = days.get(dateKey);
      const summary = stored ? summarizeItems(stored.items) : {total: 0, completed: 0, remaining: 0, percent: 0, allDone: false, level: 0};
      const hasMemo = Boolean(stored?.memo?.trim());
      if (summary.allDone) achievedCount++;
      if (summary.percent > 0) activeCount++;
      cells.push({
        dateKey,
        day: d,
        isToday: dateKey === today,
        isFuture: dateKey > today,
        summary,
        hasMemo,
        hasRecord: Boolean(stored)
      });
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return {year, month, cells, achievedCount, activeCount, daysInMonth};
  }

  function isGoalShortKey(shortKey) {
    return shortKey === SETTINGS_KEY || DEF_KEY_RE.test(shortKey) || DAY_KEY_RE.test(shortKey);
  }

  function applyExternalKey(shortKey, value) {
    if (shortKey === SETTINGS_KEY) {
      settings = {resetHour: clampInt(value?.resetHour, 0, 11, DEFAULT_RESET_HOUR)};
      return true;
    }
    const defMatch = DEF_KEY_RE.exec(shortKey);
    if (defMatch) {
      const id = defMatch[1];
      if (value === null) defs.delete(id);
      else {
        const def = normalizeDef(value, id);
        if (def) defs.set(id, def);
      }
      return true;
    }
    const dayMatch = DAY_KEY_RE.exec(shortKey);
    if (dayMatch) {
      const dateKey = dayMatch[1];
      if (value === null) days.delete(dateKey);
      else {
        const day = normalizeDay(value, dateKey);
        if (day) days.set(dateKey, day);
      }
      return true;
    }
    return false;
  }

  function hydrate() {
    defs.clear();
    days.clear();
    settings = {resetHour: DEFAULT_RESET_HOUR};
    if (!deps) return;
    const savedSettings = deps.read(deps.prefix + SETTINGS_KEY, null);
    if (savedSettings && typeof savedSettings === 'object') {
      settings = {resetHour: clampInt(savedSettings.resetHour, 0, 11, DEFAULT_RESET_HOUR)};
    }
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const fullKey = localStorage.key(i);
        if (!fullKey || !fullKey.startsWith(deps.prefix)) continue;
        const shortKey = fullKey.slice(deps.prefix.length);
        if (shortKey === SETTINGS_KEY) continue;
        if (DEF_KEY_RE.test(shortKey) || DAY_KEY_RE.test(shortKey)) {
          const val = deps.read(fullKey, null);
          if (val !== null) applyExternalKey(shortKey, val);
        }
      }
    } catch {
      /* Storage access failures are handled by the host app. */
    }
  }

  function snapshot() {
    const out = {};
    const savedSettings = deps?.read(deps.prefix + SETTINGS_KEY, null);
    if (savedSettings && typeof savedSettings === 'object') {
      out[SETTINGS_KEY] = settings;
    }
    for (const [id, def] of defs) out[DEF_PREFIX + id] = def;
    for (const [dateKey, day] of days) out[DAY_PREFIX + dateKey] = day;
    return out;
  }

  function clearMemory() {
    defs.clear();
    days.clear();
    settings = {resetHour: DEFAULT_RESET_HOUR};
    sessionSolved.date = '';
    sessionSolved.map = Object.create(null);
  }

  function init(config) {
    deps = config;
    hydrate();
  }

  window.LibraryGoals = Object.freeze({
    init,
    hydrate,
    clearMemory,
    snapshot,
    isGoalShortKey,
    applyExternalKey,
    getResetHour,
    setResetHour,
    getKstClock,
    getStudyDateKey,
    isLateNightExtension,
    formatKoreanDate,
    parseDateKey,
    shiftDateKey,
    linkScope,
    scopeParentPath,
    linkLabel,
    findDefByScope,
    getMatchingTodayItems,
    listDefs,
    getDef: id => defs.get(id) || null,
    saveGoalDef,
    deleteGoalDef,
    moveGoalDef,
    getDayView,
    evalItem,
    summarizeItems,
    toggleTodayCheck,
    adjustTodayCount,
    setTodayCount,
    saveMemo,
    recordSolve,
    getStreak,
    getMonthCalendar
  });
})();
