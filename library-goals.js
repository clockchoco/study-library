(function () {
  'use strict';

  const KST_OFFSET_HOURS = 9;
  const HOUR_MS = 3600000;
  const DEFAULT_PINNED_MAJOR = Object.freeze(['소프트웨어공학', '정보보호']);
  const DEFAULT_SETTINGS = Object.freeze({
    resetHour: 0,
    autoEnabled: true,
    psatPerCategory: 5,
    majorSubjectCount: 3,
    majorPerCategory: 5,
    ncsSubjectCount: 3,
    ncsPerCategory: 5,
    pinnedMajorCategories: DEFAULT_PINNED_MAJOR,
    planVersion: 4
  });
  const SETTINGS_KEY = 'goal.settings';
  const DEF_PREFIX = 'goal.def.';
  const DAY_PREFIX = 'goal.day.';
  const DEF_KEY_RE = /^goal\.def\.([\w-]{1,64})$/;
  const DAY_KEY_RE = /^goal\.day\.(\d{4}-\d{2}-\d{2})$/;
  const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const EPS = 1e-9;

  let deps = null;
  let settings = {
    ...DEFAULT_SETTINGS,
    pinnedMajorCategories: [...DEFAULT_PINNED_MAJOR]
  };
  const defs = new Map();
  const days = new Map();
  const sessionSolved = {date: '', map: Object.create(null)};
  let cachedVirtual = null; // { date, day }
  const swapHistory = new Map(); // itemId -> Set(leafKey)
  let regenCount = 0;

  function stableHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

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

  function dateDayNumber(dateKey) {
    const parsed = parseDateKey(dateKey);
    if (!parsed) return 0;
    return Math.floor(parsed.utc.getTime() / 86400000);
  }

  function normalizePinnedMajor(raw, ver) {
    if (Array.isArray(raw)) {
      const seen = new Set();
      const out = [];
      for (const item of raw) {
        const name = String(item || '').trim().slice(0, 80);
        if (!name || seen.has(name)) continue;
        seen.add(name);
        out.push(name);
        if (out.length >= 11) break;
      }
      return out;
    }
    return ver < 3 ? [...DEFAULT_PINNED_MAJOR] : [];
  }

  function arraysEqual(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const ver = Number(src.planVersion) || 1;
    let rawPsat = src.psatPerCategory;
    let rawMajorCount = src.majorSubjectCount;
    let rawMajorPer = src.majorPerCategory;
    let rawNcsCount = src.ncsSubjectCount;
    let rawNcsPer = src.ncsPerCategory;
    if (ver < 4) {
      if (rawPsat === undefined || Number(rawPsat) === 10) rawPsat = DEFAULT_SETTINGS.psatPerCategory;
      if (rawMajorCount === undefined || Number(rawMajorCount) === 5) rawMajorCount = DEFAULT_SETTINGS.majorSubjectCount;
      if (rawMajorPer === undefined || Number(rawMajorPer) === 10) rawMajorPer = DEFAULT_SETTINGS.majorPerCategory;
      if (rawNcsCount === undefined) rawNcsCount = DEFAULT_SETTINGS.ncsSubjectCount;
      if (rawNcsPer === undefined) rawNcsPer = DEFAULT_SETTINGS.ncsPerCategory;
    }
    const majorSubjectCount = clampInt(rawMajorCount, 1, 11, DEFAULT_SETTINGS.majorSubjectCount);
    const pinnedMajorCategories = normalizePinnedMajor(src.pinnedMajorCategories, ver).slice(0, majorSubjectCount);
    return {
      resetHour: clampInt(src.resetHour, 0, 11, DEFAULT_SETTINGS.resetHour),
      autoEnabled: src.autoEnabled === undefined ? DEFAULT_SETTINGS.autoEnabled : Boolean(src.autoEnabled),
      psatPerCategory: clampInt(rawPsat, 1, 100, DEFAULT_SETTINGS.psatPerCategory),
      majorSubjectCount,
      majorPerCategory: clampInt(rawMajorPer, 1, 100, DEFAULT_SETTINGS.majorPerCategory),
      ncsSubjectCount: clampInt(rawNcsCount, 0, 10, DEFAULT_SETTINGS.ncsSubjectCount),
      ncsPerCategory: clampInt(rawNcsPer, 1, 100, DEFAULT_SETTINGS.ncsPerCategory),
      pinnedMajorCategories,
      planVersion: DEFAULT_SETTINGS.planVersion
    };
  }

  function getSettings() {
    return {
      ...settings,
      pinnedMajorCategories: [...(settings.pinnedMajorCategories || [])]
    };
  }

  function getResetHour() {
    return settings.resetHour;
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
      return [norm.group, norm.category, norm.topic].filter(Boolean).join(' › ');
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

  function leafKeyOf(scope) {
    return [scope.group || '', scope.category || '', scope.topic || '', scope.subtopic || ''].join('\0');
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
    const auto = Boolean(raw.auto);
    const autoGroup = auto && ['PSAT', '전공', 'NCS 모듈형'].includes(raw.autoGroup) ? raw.autoGroup : '';
    const reason = typeof raw.reason === 'string' ? raw.reason.slice(0, 80) : '';
    return {id, title, type, target, unit, step, link, autoCount, manualDelta, manualDone, auto, autoGroup, reason};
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
      manualDone: null,
      auto: false,
      autoGroup: '',
      reason: ''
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

  // --- Automatic Daily Study Planner (PSAT: solved count, Major: progress ratio) ---

  function pct1(ratio) {
    if (!ratio || ratio <= 0) return '0';
    const p = ratio * 100;
    return p >= 10 ? String(Math.round(p)) : p.toFixed(1);
  }

  function getRecentHistory(todayKey, lookback = 4) {
    const leafRecency = new Map(); // leafKey -> daysAgo (1 = yesterday)
    const majorCatRecency = new Map(); // category -> daysAgo
    const ncsCatRecency = new Map(); // category -> daysAgo
    for (let ago = 1; ago <= lookback; ago++) {
      const k = shiftDateKey(todayKey, -ago);
      const day = days.get(k);
      if (!day) continue;
      for (const item of day.items) {
        if (item.link?.kind !== 'scope') continue;
        const lk = leafKeyOf(item.link);
        if (!leafRecency.has(lk)) leafRecency.set(lk, ago);
        if (item.link.group === '전공' && item.link.category && !majorCatRecency.has(item.link.category)) {
          majorCatRecency.set(item.link.category, ago);
        } else if (item.link.group === 'NCS 모듈형' && item.link.category && !ncsCatRecency.has(item.link.category)) {
          ncsCatRecency.set(item.link.category, ago);
        }
      }
    }
    return {leafRecency, majorCatRecency, ncsCatRecency};
  }

  function collectCatalogProgress() {
    const allQs = deps?.questions || [];
    const orderList = deps?.order || [];
    const catOrder = name => {
      const i = orderList.indexOf(name);
      return i < 0 ? orderList.length : i;
    };
    const isSolved = q => deps?.getState ? deps.getState(q) !== 'empty' : Boolean(deps?.records?.has(q.id));

    const groups = {PSAT: new Map(), 전공: new Map(), 'NCS 모듈형': new Map()};
    for (const q of allQs) {
      const gMap = groups[q.group];
      if (!gMap || !q.category || !q.subtopic) continue;
      let catEntry = gMap.get(q.category);
      if (!catEntry) {
        catEntry = {group: q.group, category: q.category, total: 0, done: 0, leaves: new Map()};
        gMap.set(q.category, catEntry);
      }
      const done = isSolved(q) ? 1 : 0;
      catEntry.total++;
      catEntry.done += done;

      const lKey = `${q.topic || ''}\0${q.subtopic}`;
      let leaf = catEntry.leaves.get(lKey);
      if (!leaf) {
        leaf = {
          group: q.group,
          category: q.category,
          topic: q.topic || '',
          subtopic: q.subtopic,
          leafKey: leafKeyOf(q),
          total: 0,
          done: 0
        };
        catEntry.leaves.set(lKey, leaf);
      }
      leaf.total++;
      leaf.done += done;
    }

    const sortCats = map => Array.from(map.values())
      .map(c => ({
        ...c,
        empty: c.total - c.done,
        ratio: c.total ? c.done / c.total : 1,
        orderIndex: catOrder(c.category),
        leafList: Array.from(c.leaves.values())
          .map(l => ({...l, empty: l.total - l.done, ratio: l.total ? l.done / l.total : 1}))
          .sort((a, b) => a.topic.localeCompare(b.topic, 'ko') || a.subtopic.localeCompare(b.subtopic, 'ko'))
      }))
      .sort((a, b) => a.orderIndex - b.orderIndex || a.category.localeCompare(b.category, 'ko'));

    return {
      psatCats: sortCats(groups.PSAT),
      majorCats: sortCats(groups.전공),
      ncsCats: sortCats(groups['NCS 모듈형'])
    };
  }

  function rankLeaves(leaves, mode, targetCount, recentLeaves, seed, excludedLeaves) {
    const candidates = leaves.filter(l => l.empty > 0);
    if (!candidates.length) return [];
    const indexed = candidates.map(leaf => ({
      leaf,
      excluded: excludedLeaves?.has(leaf.leafKey) ? 1 : 0,
      recency: recentLeaves.get(leaf.leafKey) ?? 99, // 99 = not recent (best)
      hasEnough: leaf.empty >= targetCount ? 0 : 1,
      rot: stableHash(`${seed}|${leaf.leafKey}`)
    }));

    indexed.sort((a, b) => {
      // 1. Respect explicit exclusions (e.g. swap or regenerate avoiding current leaf)
      if (a.excluded !== b.excluded) return a.excluded - b.excluded;
      // 2. Core metric: PSAT -> solved count asc; Major -> progress ratio asc
      if (mode === 'count') {
        if (a.leaf.done !== b.leaf.done) return a.leaf.done - b.leaf.done;
      } else {
        const diff = a.leaf.ratio - b.leaf.ratio;
        if (Math.abs(diff) > EPS) return diff;
      }
      // 3. Avoid leaves assigned in recent days when tied
      if (a.recency !== b.recency) return b.recency - a.recency;
      // 4. Prefer leaves with enough unsolved questions for full target
      if (a.hasEnough !== b.hasEnough) return a.hasEnough - b.hasEnough;
      // 5. Well-distributed deterministic rotation among ties
      return a.rot - b.rot;
    });

    return indexed.map(x => x.leaf);
  }

  function makeAutoPsatItem(leaf, targetCount, slotId, solvedMap) {
    const target = Math.min(targetCount, Math.max(1, leaf.empty));
    const link = {
      kind: 'scope',
      group: 'PSAT',
      category: leaf.category,
      topic: leaf.topic,
      subtopic: leaf.subtopic,
      rightOnly: false
    };
    return {
      id: slotId,
      title: leaf.subtopic,
      type: 'count',
      target,
      unit: '문항',
      step: 1,
      link,
      autoCount: computeAutoCount(link, solvedMap),
      manualDelta: 0,
      manualDone: null,
      auto: true,
      autoGroup: 'PSAT',
      reason: `푼 ${leaf.done}문항 · 미풀이 ${leaf.empty}문항`
    };
  }

  function makeAutoMajorItem(cat, leaf, targetCount, slotId, solvedMap) {
    const target = Math.min(targetCount, Math.max(1, leaf.empty));
    const link = {
      kind: 'scope',
      group: '전공',
      category: leaf.category,
      topic: leaf.topic,
      subtopic: leaf.subtopic,
      rightOnly: false
    };
    return {
      id: slotId,
      title: leaf.subtopic,
      type: 'count',
      target,
      unit: '문항',
      step: 1,
      link,
      autoCount: computeAutoCount(link, solvedMap),
      manualDelta: 0,
      manualDone: null,
      auto: true,
      autoGroup: '전공',
      reason: `과목 ${pct1(cat.ratio)}% · 분류 ${pct1(leaf.ratio)}%`
    };
  }

  function makeAutoNcsItem(cat, leaf, targetCount, slotId, solvedMap) {
    const target = Math.min(targetCount, Math.max(1, leaf.empty));
    const link = {
      kind: 'scope',
      group: 'NCS 모듈형',
      category: leaf.category,
      topic: leaf.topic,
      subtopic: leaf.subtopic,
      rightOnly: false
    };
    return {
      id: slotId,
      title: leaf.subtopic,
      type: 'count',
      target,
      unit: '문항',
      step: 1,
      link,
      autoCount: computeAutoCount(link, solvedMap),
      manualDelta: 0,
      manualDone: null,
      auto: true,
      autoGroup: 'NCS 모듈형',
      reason: `영역 ${pct1(cat.ratio)}% · 분류 ${pct1(leaf.ratio)}%`
    };
  }

  function buildAutoPlanItems(todayKey, solvedMap, options = {}) {
    if (!settings.autoEnabled || !deps?.questions?.length) return [];
    const {
      keepCompleted = [],
      excludeLeaves = new Set(),
      excludeMajorCats = new Set(),
      excludeNcsCats = new Set(),
      seedOffset = 0
    } = options;
    const {psatCats, majorCats, ncsCats} = collectCatalogProgress();
    const {leafRecency, majorCatRecency, ncsCatRecency} = getRecentHistory(todayKey, 4);
    const seed = Math.abs(dateDayNumber(todayKey) + seedOffset);

    const keptPsatByCat = new Map();
    const keptMajorByCat = new Map();
    const keptNcsByCat = new Map();
    const usedLeaves = new Set(excludeLeaves);

    for (const item of keepCompleted) {
      if (!item.auto || item.link?.kind !== 'scope') continue;
      usedLeaves.add(leafKeyOf(item.link));
      if (item.autoGroup === 'PSAT') keptPsatByCat.set(item.link.category, item);
      else if (item.autoGroup === '전공') keptMajorByCat.set(item.link.category, item);
      else if (item.autoGroup === 'NCS 모듈형') keptNcsByCat.set(item.link.category, item);
    }

    const result = [];

    // 1. PSAT: 1 leaf per PSAT category (언어논리, 자료해석, 상황판단), lowest solved count first
    psatCats.forEach((cat, idx) => {
      const kept = keptPsatByCat.get(cat.category);
      if (kept) {
        result.push({...kept, link: {...kept.link}});
        return;
      }
      const ranked = rankLeaves(cat.leafList, 'count', settings.psatPerCategory, leafRecency, seed + idx * 7, usedLeaves);
      const chosen = ranked[0];
      if (!chosen) return;
      usedLeaves.add(chosen.leafKey);
      result.push(makeAutoPsatItem(chosen, settings.psatPerCategory, `auto_psat_${idx + 1}`, solvedMap));
    });

    // 2. Major: always include pinned subjects first, then fill remaining slots by lowest progress ratio
    const majorTargetCats = settings.majorSubjectCount;
    const keptMajorItems = Array.from(keptMajorByCat.values());
    const remainingMajorSlots = Math.max(0, majorTargetCats - keptMajorItems.length);
    const pinnedSet = new Set(settings.pinnedMajorCategories || []);

    const eligibleMajorCats = majorCats.filter(c => c.empty > 0 && !keptMajorByCat.has(c.category));
    const pinnedEligible = eligibleMajorCats.filter(c => pinnedSet.has(c.category));
    const chosenPinned = pinnedEligible.slice(0, remainingMajorSlots);
    const unpinnedSlots = Math.max(0, remainingMajorSlots - chosenPinned.length);

    const chosenUnpinned = eligibleMajorCats
      .filter(c => !pinnedSet.has(c.category))
      .map(cat => ({
        cat,
        excluded: excludeMajorCats.has(cat.category) ? 1 : 0,
        recency: majorCatRecency.get(cat.category) ?? 99,
        rot: stableHash(`${seed}|major|${cat.category}`)
      }))
      .sort((a, b) => {
        if (a.excluded !== b.excluded) return a.excluded - b.excluded;
        const diff = a.cat.ratio - b.cat.ratio;
        if (Math.abs(diff) > EPS) return diff;
        if (a.recency !== b.recency) return b.recency - a.recency;
        return a.rot - b.rot;
      })
      .slice(0, unpinnedSlots)
      .map(x => x.cat);

    const selectedMajorCats = [...chosenPinned, ...chosenUnpinned];

    // Keep pinned subjects anchored at the top of the Major group, then consistent catalog order
    const orderList = deps?.order || [];
    const catRank = name => {
      const i = orderList.indexOf(name);
      return i < 0 ? orderList.length : i;
    };
    const pinRank = name => (pinnedSet.has(name) ? 0 : 1);

    const majorItems = [...keptMajorItems.map(it => ({...it, link: {...it.link}}))];
    selectedMajorCats.forEach((cat, idx) => {
      const ranked = rankLeaves(cat.leafList, 'ratio', settings.majorPerCategory, leafRecency, seed + idx * 11, usedLeaves);
      const chosen = ranked[0];
      if (!chosen) return;
      usedLeaves.add(chosen.leafKey);
      const slotId = `auto_major_${catRank(cat.category) + 1}`;
      majorItems.push(makeAutoMajorItem(cat, chosen, settings.majorPerCategory, slotId, solvedMap));
    });

    majorItems.sort((a, b) =>
      pinRank(a.link.category) - pinRank(b.link.category) ||
      catRank(a.link.category) - catRank(b.link.category)
    );
    result.push(...majorItems);

    // 3. NCS 모듈형: select N areas by lowest progress ratio, 1 leaf subtopic each
    const ncsTargetCats = settings.ncsSubjectCount;
    const keptNcsItems = Array.from(keptNcsByCat.values());
    const remainingNcsSlots = Math.max(0, ncsTargetCats - keptNcsItems.length);

    const selectedNcsCats = remainingNcsSlots > 0
      ? ncsCats
          .filter(c => c.empty > 0 && !keptNcsByCat.has(c.category))
          .map(cat => ({
            cat,
            excluded: excludeNcsCats.has(cat.category) ? 1 : 0,
            recency: ncsCatRecency.get(cat.category) ?? 99,
            rot: stableHash(`${seed}|ncs|${cat.category}`)
          }))
          .sort((a, b) => {
            if (a.excluded !== b.excluded) return a.excluded - b.excluded;
            const diff = a.cat.ratio - b.cat.ratio;
            if (Math.abs(diff) > EPS) return diff;
            if (a.recency !== b.recency) return b.recency - a.recency;
            return a.rot - b.rot;
          })
          .slice(0, remainingNcsSlots)
          .map(x => x.cat)
      : [];

    const ncsItems = [...keptNcsItems.map(it => ({...it, link: {...it.link}}))];
    selectedNcsCats.forEach((cat, idx) => {
      const ranked = rankLeaves(cat.leafList, 'ratio', settings.ncsPerCategory, leafRecency, seed + idx * 13, usedLeaves);
      const chosen = ranked[0];
      if (!chosen) return;
      usedLeaves.add(chosen.leafKey);
      const slotId = `auto_ncs_${catRank(cat.category) + 1}`;
      ncsItems.push(makeAutoNcsItem(cat, chosen, settings.ncsPerCategory, slotId, solvedMap));
    });

    ncsItems.sort((a, b) => catRank(a.link.category) - catRank(b.link.category));
    result.push(...ncsItems);
    return result;
  }

  function invalidateVirtualCache() {
    cachedVirtual = null;
  }

  function persistKey(shortKey, value, sync = true) {
    deps.persist(deps.prefix + shortKey, value, sync);
  }

  function saveDay(day, sync = true) {
    days.set(day.date, day);
    if (cachedVirtual?.date === day.date) cachedVirtual = null;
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
    if (cachedVirtual && cachedVirtual.date === today && cachedVirtual.day) {
      const copy = cloneDay(cachedVirtual.day);
      const solved = collectSeededTodaySolved(today);
      Object.assign(copy.solved, solved);
      recomputeAutoCounts(copy);
      return {...copy, virtual: true};
    }
    const solved = collectSeededTodaySolved(today);
    const autoItems = buildAutoPlanItems(today, solved);
    const customItems = listDefs().map(def => {
      const item = makeSnapshotItemFromDef(def);
      item.autoCount = computeAutoCount(item.link, solved);
      return item;
    });
    const day = {
      date: today,
      resetHour: getResetHour(),
      memo: '',
      solved,
      items: [...autoItems, ...customItems]
    };
    cachedVirtual = {date: today, day: cloneDay(day)};
    return {...day, virtual: true};
  }

  function withMissingAutoPlan(day, today) {
    if (day.date !== today || !settings.autoEnabled) return day;
    if (day.items.some(it => it.auto)) return day;
    const autoItems = cachedVirtual?.date === today && cachedVirtual.autoItems
      ? cachedVirtual.autoItems.map(it => ({...it, link: {...it.link}}))
      : buildAutoPlanItems(today, day.solved);
    if (!autoItems.length) return day;
    cachedVirtual = {date: today, day: cachedVirtual?.day || null, autoItems: autoItems.map(it => ({...it, link: {...it.link}}))};
    const merged = {...day, items: [...autoItems, ...day.items]};
    recomputeAutoCounts(merged);
    return merged;
  }

  function getDayView(dateKey) {
    const today = getStudyDateKey();
    const stored = days.get(dateKey);
    if (stored) {
      const copy = withMissingAutoPlan(cloneDay(stored), today);
      return {...copy, isToday: dateKey === today, hasRecord: true};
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
      const copy = withMissingAutoPlan(cloneDay(existing), today);
      if (sessionSolved.date === today) {
        Object.assign(copy.solved, sessionSolved.map);
      }
      recomputeAutoCounts(copy);
      return copy;
    }
    const base = buildVirtualToday(today);
    delete base.virtual;
    return base;
  }

  function lockTodayPlan() {
    const today = getStudyDateKey();
    if (days.has(today)) return days.get(today);
    const day = ensureTodayRecord();
    if (!day.items.length) return day;
    return saveDay(day);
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
    invalidateVirtualCache();
    const today = getStudyDateKey();
    const existing = days.get(today);
    if (!existing) return;
    const prevCustomById = new Map(existing.items.filter(it => !it.auto).map(it => [it.id, it]));
    const keptAuto = existing.items.filter(it => it.auto).map(it => ({...it, link: {...it.link}}));
    const next = cloneDay(existing);
    next.resetHour = getResetHour();
    const nextCustom = listDefs().map(def => {
      const prev = prevCustomById.get(def.id);
      const item = makeSnapshotItemFromDef(def);
      if (prev) {
        if (item.type === 'count' && prev.type === 'count') item.manualDelta = prev.manualDelta;
        else if (item.type === 'check' && prev.type === 'check') item.manualDone = prev.manualDone;
      }
      item.autoCount = computeAutoCount(item.link, next.solved);
      return item;
    });
    next.items = [...keptAuto, ...nextCustom];
    saveDay(next);
  }

  function regenerateTodayAutoPlan() {
    invalidateVirtualCache();
    swapHistory.clear();
    regenCount++;
    const today = getStudyDateKey();
    const day = ensureTodayRecord();
    const customItems = day.items.filter(it => !it.auto);
    const completedAuto = day.items.filter(it => it.auto && evalItem(it).done);
    const prevUncompletedLeaves = new Set(
      day.items
        .filter(it => it.auto && !evalItem(it).done && it.link?.kind === 'scope')
        .map(it => leafKeyOf(it.link))
    );
    const prevUncompletedMajorCats = new Set(
      day.items
        .filter(it => it.auto && it.autoGroup === '전공' && !evalItem(it).done && it.link?.kind === 'scope')
        .map(it => it.link.category)
        .filter(Boolean)
    );
    const prevUncompletedNcsCats = new Set(
      day.items
        .filter(it => it.auto && it.autoGroup === 'NCS 모듈형' && !evalItem(it).done && it.link?.kind === 'scope')
        .map(it => it.link.category)
        .filter(Boolean)
    );
    const newAuto = buildAutoPlanItems(today, day.solved, {
      keepCompleted: completedAuto,
      excludeLeaves: prevUncompletedLeaves,
      excludeMajorCats: prevUncompletedMajorCats,
      excludeNcsCats: prevUncompletedNcsCats,
      seedOffset: regenCount * 997
    });
    day.items = [...newAuto, ...customItems];
    recomputeAutoCounts(day);
    return saveDay(day);
  }

  function isLegacyV1Preset(obj) {
    if (!obj || typeof obj !== 'object') return false;
    const lk = obj.link || {kind: 'none'};
    if (obj.title === 'PSAT 기출 풀기' && obj.type === 'count' && Number(obj.target) === 20 && lk.kind === 'group' && lk.value === 'PSAT') {
      return true;
    }
    if (obj.title === '전공 기출 풀기' && obj.type === 'count' && Number(obj.target) === 30 && lk.kind === 'group' && lk.value === '전공') {
      return true;
    }
    if (obj.title === '오답·개념 필기 정리' && obj.type === 'check' && (!lk.kind || lk.kind === 'none')) {
      return true;
    }
    return false;
  }

  function upgradeLegacyState() {
    if (!deps) return false;
    let changed = false;
    let upgradedFromBeforeV4 = false;

    const rawSettings = deps.read(deps.prefix + SETTINGS_KEY, null);
    if (rawSettings && typeof rawSettings === 'object' && (Number(rawSettings.planVersion) || 1) < DEFAULT_SETTINGS.planVersion) {
      if ((Number(rawSettings.planVersion) || 1) < 4) upgradedFromBeforeV4 = true;
      settings = normalizeSettings(rawSettings);
      persistKey(SETTINGS_KEY, settings);
      changed = true;
    }

    const removedLegacyIds = new Set();
    for (const def of Array.from(defs.values())) {
      if (isLegacyV1Preset(def)) {
        removedLegacyIds.add(def.id);
        defs.delete(def.id);
        persistKey(DEF_PREFIX + def.id, null);
        changed = true;
      }
    }

    const today = getStudyDateKey();
    const existing = days.get(today);
    if (existing) {
      const day = cloneDay(existing);
      let dayChanged = false;

      day.items = day.items.filter(it => {
        if (!it.auto && (removedLegacyIds.has(it.id) || isLegacyV1Preset(it))) {
          const ev = evalItem(it);
          if (it.manualDelta === 0 && it.manualDone === null && !ev.done) {
            dayChanged = true;
            return false;
          }
        }
        return true;
      });

      if (dayChanged && !day.items.length && !day.memo.trim() && !Object.keys(day.solved).length) {
        days.delete(today);
        persistKey(DAY_PREFIX + today, null);
        invalidateVirtualCache();
        return true;
      }

      if (settings.autoEnabled && !day.items.some(it => it.auto)) {
        const autoItems = buildAutoPlanItems(today, day.solved);
        if (autoItems.length) {
          day.items = [...autoItems, ...day.items];
          dayChanged = true;
        }
      }

      const {majorCats, ncsCats} = collectCatalogProgress();
      const hasEligibleNcs = settings.ncsSubjectCount > 0 && ncsCats.some(c => c.empty > 0);
      const missingNcs = hasEligibleNcs && !day.items.some(it => it.auto && it.autoGroup === 'NCS 모듈형');

      if (settings.autoEnabled && (upgradedFromBeforeV4 || missingNcs)) {
        const customItems = day.items.filter(it => !it.auto);
        const keepAuto = day.items
          .filter(it => it.auto && (evalItem(it).done || evalItem(it).current > 0))
          .map(it => {
            const copy = {...it, link: {...it.link}};
            const groupTarget = copy.autoGroup === 'PSAT'
              ? settings.psatPerCategory
              : copy.autoGroup === '전공'
                ? settings.majorPerCategory
                : settings.ncsPerCategory;
            if (copy.target === 10 && groupTarget < 10) {
              copy.target = groupTarget;
            }
            return copy;
          });
        const rebuiltAuto = buildAutoPlanItems(today, day.solved, {keepCompleted: keepAuto});
        day.items = [...rebuiltAuto, ...customItems];
        dayChanged = true;
      }

      const pinnedList = settings.pinnedMajorCategories || [];
      if (settings.autoEnabled && pinnedList.length) {
        const eligiblePinned = new Set(
          majorCats.filter(c => c.empty > 0 && pinnedList.includes(c.category)).map(c => c.category)
        );
        const currentMajorCats = new Set(
          day.items
            .filter(it => it.auto && it.autoGroup === '전공' && it.link?.kind === 'scope')
            .map(it => it.link.category)
        );
        const missingPinned = Array.from(eligiblePinned).some(cat => !currentMajorCats.has(cat));
        const hasUnstartedMajor = day.items.some(
          it => it.auto && it.autoGroup === '전공' && !evalItem(it).done && evalItem(it).current === 0
        );
        if (missingPinned && hasUnstartedMajor) {
          const customItems = day.items.filter(it => !it.auto);
          const keepAuto = day.items.filter(it => it.auto && (evalItem(it).done || evalItem(it).current > 0));
          const rebuiltAuto = buildAutoPlanItems(today, day.solved, {keepCompleted: keepAuto});
          day.items = [...rebuiltAuto, ...customItems];
          dayChanged = true;
        }
      }

      if (dayChanged) {
        recomputeAutoCounts(day);
        saveDay(day);
        changed = true;
      }
    }

    if (changed) invalidateVirtualCache();
    return changed;
  }

  function swapTodayAutoItem(itemId) {
    const today = getStudyDateKey();
    const day = ensureTodayRecord();
    const idx = day.items.findIndex(it => it.id === itemId && it.auto && it.link?.kind === 'scope');
    if (idx < 0) return null;
    const targetItem = day.items[idx];
    const group = targetItem.autoGroup || targetItem.link.group;
    const category = targetItem.link.category;
    const currentLeafKey = leafKeyOf(targetItem.link);

    let tried = swapHistory.get(itemId);
    if (!tried) {
      tried = new Set();
      swapHistory.set(itemId, tried);
    }
    tried.add(currentLeafKey);

    const {psatCats, majorCats, ncsCats} = collectCatalogProgress();
    const catList = group === 'PSAT' ? psatCats : group === '전공' ? majorCats : ncsCats;
    const cat = catList.find(c => c.category === category);
    if (!cat) return null;

    const {leafRecency} = getRecentHistory(today, 4);
    const seed = Math.abs(dateDayNumber(today));
    const targetCount = group === 'PSAT'
      ? settings.psatPerCategory
      : group === '전공' ? settings.majorPerCategory : settings.ncsPerCategory;
    const mode = group === 'PSAT' ? 'count' : 'ratio';

    const otherUsed = new Set(
      day.items
        .filter((it, i) => i !== idx && it.link?.kind === 'scope')
        .map(it => leafKeyOf(it.link))
    );
    const exclude = new Set([...otherUsed, ...tried]);
    let ranked = rankLeaves(cat.leafList, mode, targetCount, leafRecency, seed, exclude);
    let chosen = ranked.find(l => !exclude.has(l.leafKey));
    if (!chosen) {
      // Cycled through all leaves in this category -> restart excluding only current & other active items
      tried.clear();
      tried.add(currentLeafKey);
      const fallbackExclude = new Set([...otherUsed, currentLeafKey]);
      ranked = rankLeaves(cat.leafList, mode, targetCount, leafRecency, seed, fallbackExclude);
      chosen = ranked.find(l => !fallbackExclude.has(l.leafKey));
    }
    if (!chosen) return null;

    const replacement = group === 'PSAT'
      ? makeAutoPsatItem(chosen, targetCount, targetItem.id, day.solved)
      : group === '전공'
        ? makeAutoMajorItem(cat, chosen, targetCount, targetItem.id, day.solved)
        : makeAutoNcsItem(cat, chosen, targetCount, targetItem.id, day.solved);
    day.items[idx] = replacement;
    saveDay(day);
    return replacement;
  }

  function getMatchingTodayItems(question) {
    if (!question) return [];
    const todayView = getDayView(getStudyDateKey());
    return todayView.items
      .filter(it => matchesLinkScope(it.link, question))
      .map(it => ({item: it, evaluated: evalItem(it)}));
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
      invalidateVirtualCache();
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

  function updateSettings(patch, opts = {}) {
    const prev = settings;
    const next = normalizeSettings({...settings, ...patch});
    const pinnedChanged = !arraysEqual(next.pinnedMajorCategories, prev.pinnedMajorCategories);
    const changed = pinnedChanged ||
      next.resetHour !== prev.resetHour ||
      next.autoEnabled !== prev.autoEnabled ||
      next.psatPerCategory !== prev.psatPerCategory ||
      next.majorSubjectCount !== prev.majorSubjectCount ||
      next.majorPerCategory !== prev.majorPerCategory ||
      next.ncsSubjectCount !== prev.ncsSubjectCount ||
      next.ncsPerCategory !== prev.ncsPerCategory ||
      next.planVersion !== prev.planVersion;
    if (!changed) return getSettings();
    const autoPlanChanged =
      pinnedChanged ||
      next.autoEnabled !== prev.autoEnabled ||
      next.psatPerCategory !== prev.psatPerCategory ||
      next.majorSubjectCount !== prev.majorSubjectCount ||
      next.majorPerCategory !== prev.majorPerCategory ||
      next.ncsSubjectCount !== prev.ncsSubjectCount ||
      next.ncsPerCategory !== prev.ncsPerCategory;
    settings = next;
    invalidateVirtualCache();
    persistKey(SETTINGS_KEY, settings);

    // If auto plan parameters changed and today already has a saved snapshot, update uncompleted auto items cleanly
    const today = getStudyDateKey();
    if (autoPlanChanged && days.has(today)) {
      const day = cloneDay(days.get(today));
      const customItems = day.items.filter(it => !it.auto);
      if (!next.autoEnabled) {
        day.items = customItems;
      } else {
        const keepAuto = day.items.filter(it =>
          it.auto && (evalItem(it).done || (opts.preserveInProgress && evalItem(it).current > 0))
        );
        const rebuiltAuto = buildAutoPlanItems(today, day.solved, {keepCompleted: keepAuto});
        day.items = [...rebuiltAuto, ...customItems];
      }
      recomputeAutoCounts(day);
      saveDay(day);
    }
    return getSettings();
  }

  function togglePinnedMajor(category) {
    const name = String(category || '').trim();
    if (!name) return {ok: false, reason: 'invalid', settings: getSettings()};
    const current = [...(settings.pinnedMajorCategories || [])];
    const idx = current.indexOf(name);
    if (idx >= 0) {
      current.splice(idx, 1);
      const updated = updateSettings({pinnedMajorCategories: current}, {preserveInProgress: true});
      return {ok: true, pinned: false, settings: updated};
    }
    if (current.length >= settings.majorSubjectCount) {
      return {ok: false, reason: 'limit', max: settings.majorSubjectCount, settings: getSettings()};
    }
    current.push(name);
    const orderList = deps?.order || [];
    current.sort((a, b) => {
      const ia = orderList.indexOf(a), ib = orderList.indexOf(b);
      return (ia < 0 ? orderList.length : ia) - (ib < 0 ? orderList.length : ib) || a.localeCompare(b, 'ko');
    });
    const updated = updateSettings({pinnedMajorCategories: current}, {preserveInProgress: true});
    return {ok: true, pinned: true, settings: updated};
  }

  function setResetHour(hour) {
    updateSettings({resetHour: hour});
    return getResetHour();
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

    if (!settings.autoEnabled && !defs.size && !days.has(today)) {
      return {changed: false, newlyCompleted: [], allDoneNow: false, wasAllDone: false};
    }

    const hadRecord = days.has(today);
    const day = ensureTodayRecord();
    const beforeSummary = summarizeItems(day.items);
    const beforeDoneIds = new Set(day.items.filter(it => evalItem(it).done).map(it => it.id));

    const prevResult = day.solved[question.id];
    day.solved[question.id] = result;
    recomputeAutoCounts(day);

    // Only persist today's day record if a goal matched or today was already materialized
    const matchesAnyItem = day.items.some(it => matchesLinkScope(it.link, question));
    if (!hadRecord && !matchesAnyItem) {
      return {changed: false, newlyCompleted: [], allDoneNow: beforeSummary.allDone, wasAllDone: beforeSummary.allDone};
    }
    if (hadRecord && !matchesAnyItem && prevResult === result) {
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

  function unrecordSolve(question) {
    if (!question?.id) return false;
    const today = getStudyDateKey();
    if (sessionSolved.date === today) {
      delete sessionSolved.map[question.id];
    }
    invalidateVirtualCache();
    const existing = days.get(today);
    if (!existing || !(question.id in existing.solved)) return false;
    const day = cloneDay(existing);
    delete day.solved[question.id];
    recomputeAutoCounts(day);
    saveDay(day);
    return true;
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
    invalidateVirtualCache();
    if (shortKey === SETTINGS_KEY) {
      settings = normalizeSettings(value);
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
    invalidateVirtualCache();
    swapHistory.clear();
    regenCount = 0;
    settings = {...DEFAULT_SETTINGS, pinnedMajorCategories: [...DEFAULT_PINNED_MAJOR]};
    if (!deps) return;
    const savedSettings = deps.read(deps.prefix + SETTINGS_KEY, null);
    if (savedSettings && typeof savedSettings === 'object') {
      settings = normalizeSettings(savedSettings);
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
    invalidateVirtualCache();
    swapHistory.clear();
    regenCount = 0;
    settings = {...DEFAULT_SETTINGS, pinnedMajorCategories: [...DEFAULT_PINNED_MAJOR]};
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
    getSettings,
    updateSettings,
    togglePinnedMajor,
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
    lockTodayPlan,
    invalidateVirtual: invalidateVirtualCache,
    regenerateTodayAutoPlan,
    swapTodayAutoItem,
    upgradeLegacyState,
    evalItem,
    summarizeItems,
    toggleTodayCheck,
    adjustTodayCount,
    setTodayCount,
    saveMemo,
    recordSolve,
    unrecordSolve,
    getStreak,
    getMonthCalendar
  });
})();
