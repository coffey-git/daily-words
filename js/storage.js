import { makeInitialState } from './domain.js';
import { ensureProfiles, syncActiveProfile } from './profiles.js';

export const STATE_KEY = 'dailywords.state.v1';
export const BACKUP_KEY = 'dailywords.backups.v1';
export const SCHEMA_VERSION = 1;
export const MAX_BACKUPS = 7;

export function validateState(state) {
  if (!state || typeof state !== 'object') return { ok: false, error: '不是有效对象' };
  if (state.schemaVersion !== SCHEMA_VERSION) return { ok: false, error: `schemaVersion 必须为 ${SCHEMA_VERSION}` };
  if (!state.plan || !Array.isArray(state.plan.days)) return { ok: false, error: '缺少 plan.days' };
  if (!state.settings || typeof state.settings.speechRate !== 'number') return { ok: false, error: '缺少 settings.speechRate' };
  if (!state.words || typeof state.words !== 'object') return { ok: false, error: '缺少 words' };
  if (!state.reviews || typeof state.reviews !== 'object') return { ok: false, error: '缺少 reviews' };
  if (!state.dailyLog || typeof state.dailyLog !== 'object') return { ok: false, error: '缺少 dailyLog' };
  return { ok: true };
}

export function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

function prepareLoadedState(state, timestamp) {
  ensureProfiles(state);
  syncActiveProfile(state, timestamp);
  return state;
}

export function loadState(storage, today) {
  const fresh = makeInitialState(today);
  let raw = null;
  try { raw = storage.getItem(STATE_KEY); } catch (_) { raw = null; }
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const v = validateState(parsed);
      if (v.ok) return prepareLoadedState(parsed);
    } catch (_) { /* fallthrough */ }
  }
  // try newest backups
  const backups = getBackups(storage);
  for (const b of backups) {
    const v = validateState(b.state);
    if (v.ok) return prepareLoadedState(clone(b.state));
  }
  return prepareLoadedState(fresh);
}

export function getBackups(storage) {
  try {
    const raw = storage.getItem(BACKUP_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter(b => b && b.state).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  } catch (_) { return []; }
}

export function persistState(storage, state, opts = {}) {
  const { backup = true, now = new Date().toISOString() } = opts;
  state.meta ||= {};
  state.meta.updatedAt = now;
  ensureProfiles(state);
  syncActiveProfile(state, now);
  storage.setItem(STATE_KEY, JSON.stringify(state));
  if (backup) {
    const backups = getBackups(storage);
    const last = backups[0]?.state;
    // avoid duplicate identical backups
    if (!last || JSON.stringify(last) !== JSON.stringify(state)) {
      backups.unshift({ createdAt: now, state: clone(state) });
      const trimmed = backups.slice(0, MAX_BACKUPS);
      storage.setItem(BACKUP_KEY, JSON.stringify(trimmed));
    }
  }
  return state;
}

export function exportState(state) {
  const copy = clone(state);
  delete copy.__wordIds;
  prepareLoadedState(copy);
  return JSON.stringify(copy, null, 2);
}

export function importState(jsonText) {
  let state;
  try { state = JSON.parse(jsonText); } catch (_) { return { ok: false, error: '文件不是有效 JSON' }; }
  if (state.schemaVersion > SCHEMA_VERSION) return { ok: false, error: '备份版本高于当前 App，请升级 App' };
  const v = validateState(state);
  if (!v.ok) return { ok: false, error: v.error };
  state.meta ||= {};
  prepareLoadedState(state);
  return { ok: true, state };
}

export function restoreBackup(storage, createdAt, today) {
  const b = getBackups(storage).find(x => x.createdAt === createdAt);
  if (!b) return { ok: false, error: '找不到该备份' };
  const v = validateState(b.state);
  if (!v.ok) return { ok: false, error: v.error };
  return { ok: true, state: prepareLoadedState(clone(b.state)) };
}

export function backupSummary(state) {
  return { newCount: Object.keys(state.words || {}).filter(id => state.words[id]?.status === 'completed').length };
}
