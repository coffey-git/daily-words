// 核心业务规则：计划、复习排期、统计、学习/复习状态流转
export const STEPS = ['learn', 'read', 'meaning', 'split', 'spell', 'write', 'practice'];
export const STEP_LABELS = ['学', '读', '义', '拆', '拼', '写', '练'];
export const REVIEW_FORMS = ['meaning', 'letterSort', 'handwriting', 'choice', 'cloze'];
export const REVIEW_FORM_LABELS = {
  meaning: '看中文', letterSort: '字母排序', handwriting: '手写拼写', choice: '选择题', cloze: '填空题'
};
export const REVIEW_OFFSETS = [0, 1, 2, 4, 7, 15];
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
export function parseDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(key, n) {
  const d = parseDate(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}
export function formatCN(key) {
  if (!key) return '';
  const d = parseDate(key);
  return `${d.getMonth() + 1}月${d.getDate()}日 星期${WEEK[d.getDay()]}`;
}
export function formatShortCN(key) {
  if (!key) return '';
  const d = parseDate(key);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
export function monthDays(year, month) { // month 0-11 -> array of {key, day, inMonth}
  const first = new Date(year, month, 1);
  const startOffset = first.getDay();
  const total = new Date(year, month + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= total; d++) cells.push({ day: d, key: dateKey(new Date(year, month, d)) });
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function chunk(arr, size) {
  const n = Math.max(1, Number(size) || 1);
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export function makeDays(wordIds, dailyNewCount, startDate) {
  const chunks = chunk(wordIds, dailyNewCount);
  return chunks.map((ids, i) => ({
    id: `day-${i + 1}`,
    index: i + 1,
    plannedDate: addDays(startDate, i),
    wordIds: ids,
    status: 'notStarted',
    completedDate: null
  }));
}

export function makeInitialState(today = dateKey()) {
  return {
    schemaVersion: 1,
    meta: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), appVersion: '1.0.0' },
    plan: {
      activeBookId: 'hujiao_oxford_5a_v1',
      mode: 'daily',
      dailyNewCount: 10,
      startDate: today,
      onboardingDone: false,
      days: [],
      currentUnitId: null
    },
    settings: { speechRate: 0.85, autoPlay: true },
    words: {},
    reviews: {},
    dailyLog: {},
    sessions: { study: null, review: null },
    dictation: { lastSource: 'todayNew', lastMode: 'dictation', lastRepeatCount: 2, lastIntervalSeconds: 5, lastUnitId: null },
    backups: []
  };
}

export function completeOnboarding(state, { mode = 'daily', dailyNewCount = 10, today = dateKey() } = {}) {
  const bookIds = state.__wordIds || [];
  state.plan.mode = mode;
  state.plan.dailyNewCount = Math.max(1, Math.min(50, Number(dailyNewCount) || 10));
  state.plan.startDate = today;
  state.plan.days = makeDays(bookIds, state.plan.dailyNewCount, today);
  state.plan.onboardingDone = true;
  state.plan.currentUnitId = null;
  return state;
}

export function firstIncompleteDay(plan) {
  return plan.days.find(d => d.status !== 'completed') || null;
}

export function reflowPlanDays(state, today = dateKey()) {
  const plan = state.plan;
  const kept = plan.days.filter(d => d.status === 'completed' || d.status === 'inProgress');
  const remaining = [];
  for (const d of plan.days) {
    if (d.status === 'notStarted') {
      for (const id of d.wordIds) {
        if (state.words[id]?.status !== 'completed') remaining.push(id);
      }
    }
  }
  const newDays = kept.map(d => ({ ...d }));
  const chunks = chunk(remaining, plan.dailyNewCount);
  chunks.forEach((ids, i) => {
    newDays.push({
      id: `day-${newDays.length + i + 1}`,
      index: newDays.length + i + 1,
      plannedDate: addDays(today, i),
      wordIds: ids,
      status: 'notStarted',
      completedDate: null
    });
  });
  plan.days = newDays;
  return plan.days;
}

export function unitWords(book, unitId) {
  return book.words.filter(w => w.unitId === unitId).sort((a, b) => a.order - b.order);
}
export function wordById(book, id) {
  return book.words.find(w => w.wordId === id) || null;
}
export function unitById(book, unitId) {
  return book.units.find(u => u.id === unitId) || null;
}
export function unitProgress(book, state, unitId) {
  const words = unitWords(book, unitId);
  const done = words.filter(w => state.words[w.wordId]?.status === 'completed').length;
  return { total: words.length, done, remaining: words.length - done };
}
export function currentUnit(book, state) {
  let uid = state.plan.currentUnitId;
  if (!uid) {
    const first = book.units.find(u => unitProgress(book, state, u.id).remaining > 0);
    uid = first ? first.id : null;
    state.plan.currentUnitId = uid;
  }
  return uid ? unitById(book, uid) : null;
}
export function todayNewWords(state, book, today = dateKey()) {
  if (state.plan.mode === 'daily') {
    const day = firstIncompleteDay(state.plan);
    if (!day) return { mode: 'daily', day: null, words: [], total: 0, done: 0 };
    const words = day.wordIds.map(id => wordById(book, id)).filter(Boolean);
    const pending = words.filter(w => state.words[w.wordId]?.status !== 'completed');
    return { mode: 'daily', day, words: pending, total: words.length, done: words.length - pending.length };
  }
  const u = currentUnit(book, state);
  if (!u) return { mode: 'unit', unit: null, words: [], total: 0, done: 0 };
  const all = unitWords(book, u.id);
  const pending = all.filter(w => state.words[w.wordId]?.status !== 'completed');
  return { mode: 'unit', unit: u, words: pending, total: all.length, done: all.length - pending.length };
}

export function startWord(state, wordId, today = dateKey()) {
  state.sessions.study ||= { wordIds: [], index: 0, step: 'learn', attempts: { read: 0, write: 0 }, dayId: null };
  const s = state.sessions.study;
  if (!s.wordIds.includes(wordId)) s.wordIds.push(wordId);
  let wp = state.words[wordId];
  if (!wp) wp = state.words[wordId] = { status: 'notStarted', currentStep: 'learn', attempts: { read: 0, write: 0 }, startedAt: null, completedAt: null, learnedDate: null, newCounted: false };
  if (wp.status !== 'completed') {
    if (!wp.startedAt) wp.startedAt = new Date().toISOString();
    wp.status = 'inProgress';
    if (!wp.currentStep) wp.currentStep = 'learn';
  }
  // mark day in progress
  for (const d of state.plan.days) {
    if (d.wordIds.includes(wordId) && d.status === 'notStarted') d.status = 'inProgress';
  }
  return wp;
}

export function setWordStep(state, wordId, step) {
  const wp = state.words[wordId];
  if (!wp) return;
  wp.currentStep = step;
  if (state.sessions.study) state.sessions.study.step = step;
}

export function completeWord(state, wordId, book, today = dateKey()) {
  const wp = state.words[wordId] || (state.words[wordId] = { attempts: { read: 0, write: 0 } });
  if (wp.newCounted) return wp;
  wp.status = 'completed';
  wp.currentStep = 'done';
  wp.completedAt = new Date().toISOString();
  wp.learnedDate = today;
  wp.newCounted = true;
  wp.attempts ||= { read: 0, write: 0 };
  // day
  for (const d of state.plan.days) {
    if (d.wordIds.includes(wordId)) {
      const allDone = d.wordIds.every(id => state.words[id]?.status === 'completed');
      d.status = allDone ? 'completed' : 'inProgress';
      if (allDone) d.completedDate = today;
    }
  }
  // review 6 stages
  state.reviews[wordId] = {
    learnedDate: today,
    stages: REVIEW_OFFSETS.map((off, i) => ({ stage: i, dueDate: addDays(today, off), status: 'pending', completedAt: null }))
  };
  const log = state.dailyLog[today] || (state.dailyLog[today] = { newWordIds: [], reviewWordIds: [] });
  if (!log.newWordIds.includes(wordId)) log.newWordIds.push(wordId);
  // unit mode auto advance
  if (state.plan.mode === 'unit' && state.plan.currentUnitId) {
    const uid = state.plan.currentUnitId;
    if (unitProgress(book, state, uid).remaining === 0) {
      const cur = book.units.find(u => u.id === uid);
      const next = book.units.find(u => u.order > cur.order && unitProgress(book, state, u.id).remaining > 0);
      state.plan.currentUnitId = next ? next.id : null;
    }
  }
  if (state.sessions.study) {
    const s = state.sessions.study;
    s.wordIndex = Math.min((s.wordIndex || 0) + 1, s.wordIds.length);
    s.step = 'learn';
    s.attempts = { read: 0, write: 0 };
  }
  return wp;
}

export function queueGroupFor(state, wordId, today) {
  const rec = state.reviews[wordId];
  if (!rec) return null;
  const stage = rec.stages.find(s => s.status !== 'done');
  if (!stage) return null;
  if (stage.dueDate > today) return null;
  if (stage.stage === 0 && rec.learnedDate === today) return { stage: stage.stage, dueDate: stage.dueDate, group: 'todayNew' };
  if (stage.dueDate < today) return { stage: stage.stage, dueDate: stage.dueDate, group: 'overdue' };
  return { stage: stage.stage, dueDate: stage.dueDate, group: 'dueToday' };
}

export function buildReviewQueue(state, book, today) {
  const list = [];
  for (const w of book.words) {
    const info = queueGroupFor(state, w.wordId, today);
    if (info) list.push({ wordId: w.wordId, ...info, order: w.order });
  }
  const rank = { todayNew: 0, dueToday: 1, overdue: 2 };
  list.sort((a, b) => rank[a.group] - rank[b.group] || a.order - b.order);
  return list.map(x => ({ wordId: x.wordId, stage: x.stage, group: x.group }));
}

export function getReviewSummary(state, book, today = dateKey()) {
  const q = buildReviewQueue(state, book, today);
  const groups = {
    todayNew: q.filter(x => x.group === 'todayNew').map(x => wordById(book, x.wordId)).filter(Boolean),
    dueToday: q.filter(x => x.group === 'dueToday').map(x => wordById(book, x.wordId)).filter(Boolean),
    overdue: q.filter(x => x.group === 'overdue').map(x => wordById(book, x.wordId)).filter(Boolean)
  };
  const total = groups.todayNew.length + groups.dueToday.length + groups.overdue.length;
  return { queue: q, groups, total, counts: { todayNew: groups.todayNew.length, dueToday: groups.dueToday.length, overdue: groups.overdue.length } };
}

export function pickTwoForms(rng = Math.random) {
  const pool = [...REVIEW_FORMS];
  const a = Math.floor(rng() * pool.length);
  const first = pool.splice(a, 1)[0];
  const b = Math.floor(rng() * pool.length);
  const second = pool.splice(b, 1)[0];
  return [first, second];
}

export function startReviewSession(state, book, today = dateKey(), rng = Math.random) {
  const q = buildReviewQueue(state, book, today);
  state.sessions.review = {
    day: today,
    queue: q.map(item => ({ wordId: item.wordId, stage: item.stage, forms: pickTwoForms(rng), completedForms: [] })),
    wordIndex: 0,
    formIndex: 0
  };
  return state.sessions.review;
}

export function completeReviewForm(state, wordId, today = dateKey()) {
  const s = state.sessions.review;
  if (!s) return { wordCompleted: false, allDone: true };
  const item = s.queue[s.wordIndex];
  if (!item) return { wordCompleted: false, allDone: true };
  const form = item.forms[s.formIndex];
  if (form && !item.completedForms.includes(form)) item.completedForms.push(form);
  let wordCompleted = false;
  if (item.completedForms.length >= 2) {
    wordCompleted = true;
    const rec = state.reviews[wordId];
    const stage = rec?.stages.find(x => x.stage === item.stage);
    if (stage && stage.status !== 'done') {
      stage.status = 'done';
      stage.completedAt = new Date().toISOString();
      const log = state.dailyLog[today] || (state.dailyLog[today] = { newWordIds: [], reviewWordIds: [] });
      if (!log.reviewWordIds.includes(wordId)) log.reviewWordIds.push(wordId);
    }
    s.wordIndex += 1;
    s.formIndex = 0;
  } else {
    s.formIndex = item.completedForms.length;
  }
  return { wordCompleted, allDone: s.wordIndex >= s.queue.length };
}

export function getDailyCounts(state, key) {
  const log = state.dailyLog[key];
  return { newCount: log?.newWordIds?.length || 0, reviewCount: log?.reviewWordIds?.length || 0 };
}
export function isEffectiveDay(state, key) {
  const c = getDailyCounts(state, key);
  return c.newCount > 0 || c.reviewCount > 0;
}
export function calculateStreak(state, today = dateKey()) {
  let cursor = isEffectiveDay(state, today) ? today : addDays(today, -1);
  let streak = 0;
  while (isEffectiveDay(state, cursor)) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  return streak;
}
export function calculateStats(state, today = dateKey()) {
  const todayCounts = getDailyCounts(state, today);
  const totalNew = Object.values(state.dailyLog).reduce((n, l) => n + (l.newWordIds?.length || 0), 0);
  const totalReview = Object.values(state.dailyLog).reduce((n, l) => n + (l.reviewWordIds?.length || 0), 0);
  return { todayNew: todayCounts.newCount, todayReview: todayCounts.reviewCount, streak: calculateStreak(state, today), totalNew, totalReview };
}

export function setPlanMode(state, mode) {
  state.plan.mode = mode;
  if (mode === 'unit' && state.plan.currentUnitId == null) state.plan.currentUnitId = null;
  return state.plan;
}

export function findDayForWord(state, wordId) {
  return state.plan.days.find(d => d.wordIds.includes(wordId)) || null;
}
