// 同一账号下的多个学习档案：每个档案绑定自己的词书与完整学习记录。
import { makeInitialState, dateKey } from './domain.js';

export const DEFAULT_BOOK_ID = 'hujiao_oxford_5a_v1';
export const KNOWN_BOOK_IDS = [DEFAULT_BOOK_ID, 'hujiao_oxford_1a_v1'];
export const MAX_PROFILE_NAME = 12;
const RECORD_KEYS = ['schemaVersion', 'meta', 'plan', 'settings', 'words', 'reviews', 'dailyLog', 'sessions', 'dictation'];

const clone = v => JSON.parse(JSON.stringify(v));
const nowIso = () => new Date().toISOString();

export function normalizeBookId(bookId) {
  return KNOWN_BOOK_IDS.includes(bookId) ? bookId : DEFAULT_BOOK_ID;
}

function normalizeName(name, fallback = '学员 1') {
  const n = String(name ?? '').trim().slice(0, MAX_PROFILE_NAME);
  return n || fallback;
}

export function snapshotRecord(source) {
  const record = {};
  for (const key of RECORD_KEYS) {
    if (source && source[key] !== undefined) record[key] = clone(source[key]);
  }
  return record;
}

function applyRecord(target, record) {
  const base = makeInitialState(dateKey());
  for (const key of RECORD_KEYS) {
    target[key] = clone(record && record[key] !== undefined ? record[key] : base[key]);
  }
  target.schemaVersion = 1;
  target.sessions ||= { study: null, review: null };
  target.dictation ||= base.dictation;
  return target;
}

function nextProfileId(items) {
  const ids = new Set(items.map(it => it.id));
  let n = 1;
  while (ids.has(`p_${n}`)) n++;
  return `p_${n}`;
}

export function activeProfile(state) {
  const p = state?.profiles;
  if (!p || !Array.isArray(p.items) || !p.items.length) return null;
  return p.items.find(it => it.id === p.activeId) || p.items[0] || null;
}

// 确保 state.profiles 结构完整；旧版单档案数据会自动迁移为第一个档案。
export function ensureProfiles(state) {
  if (!state || typeof state !== 'object') return state;
  state.plan ||= {};
  const existing = state.profiles;
  let items = Array.isArray(existing?.items)
    ? existing.items.filter(it => it && typeof it === 'object' && typeof it.id === 'string' && it.id)
    : [];
  const seen = new Set();
  items = items.filter(it => { if (seen.has(it.id)) return false; seen.add(it.id); return true; });

  if (!items.length) {
    const id = 'p_1';
    const bookId = normalizeBookId(state.plan.activeBookId);
    state.plan.activeBookId = bookId;
    items = [{
      id,
      name: '学员 1',
      bookId,
      createdAt: state.meta?.createdAt || nowIso(),
      updatedAt: state.meta?.updatedAt || nowIso(),
      record: snapshotRecord(state),
    }];
    state.profiles = { version: 1, activeId: id, items };
    return state;
  }

  items.forEach((it, idx) => {
    it.name = normalizeName(it.name, `学员 ${idx + 1}`);
    it.bookId = normalizeBookId(it.bookId);
    it.createdAt ||= state.meta?.createdAt || nowIso();
    it.updatedAt ||= it.createdAt;
    if (!it.record || typeof it.record !== 'object') it.record = null;
  });

  let activeId = existing?.activeId;
  if (!items.some(it => it.id === activeId)) activeId = items[0].id;
  const act = items.find(it => it.id === activeId);
  const planBook = state.plan.activeBookId;
  const bookId = KNOWN_BOOK_IDS.includes(planBook) ? planBook : normalizeBookId(act.bookId);
  act.bookId = bookId;
  state.plan.activeBookId = bookId;
  if (!act.record) act.record = snapshotRecord(state);

  state.profiles = { version: 1, activeId, items };
  return state;
}

// 把当前顶层学习记录同步进活动档案，保证切换、备份、导出时其他档案不丢。
export function syncActiveProfile(state, timestamp = nowIso()) {
  ensureProfiles(state);
  const act = activeProfile(state);
  if (!act) return state;
  act.bookId = normalizeBookId(act.bookId);
  state.plan.activeBookId = act.bookId;
  act.record = snapshotRecord(state);
  act.updatedAt = timestamp;
  return state;
}

export function switchProfile(state, profileId) {
  ensureProfiles(state);
  const cur = activeProfile(state);
  if (cur && cur.id === profileId) return cur;
  const target = state.profiles.items.find(it => it.id === profileId);
  if (!target) return null;
  syncActiveProfile(state);
  applyRecord(state, target.record || {});
  state.plan.activeBookId = normalizeBookId(target.bookId);
  state.profiles.activeId = target.id;
  syncActiveProfile(state);
  return target;
}

export function createProfile(state, { name, bookId, today = dateKey() } = {}) {
  ensureProfiles(state);
  syncActiveProfile(state);
  const items = state.profiles.items;
  const id = nextProfileId(items);
  const normalizedBook = normalizeBookId(bookId);
  const record = makeInitialState(today);
  record.plan.activeBookId = normalizedBook;
  const item = {
    id,
    name: normalizeName(name, `孩子 ${items.length + 1}`),
    bookId: normalizedBook,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    record: snapshotRecord(record),
  };
  items.push(item);
  state.profiles.activeId = id;
  applyRecord(state, item.record);
  state.plan.activeBookId = normalizedBook;
  syncActiveProfile(state);
  return item;
}

export function renameProfile(state, profileId, name) {
  ensureProfiles(state);
  const item = state.profiles.items.find(it => it.id === profileId);
  if (!item) return null;
  const next = normalizeName(name, '');
  if (!next) return null;
  item.name = next;
  item.updatedAt = nowIso();
  return item;
}

export function profileProgress(state, item) {
  const isActive = state.profiles?.activeId === item?.id;
  const words = isActive ? state.words : item?.record?.words;
  const done = Object.values(words || {}).filter(w => w?.status === 'completed').length;
  return { done };
}