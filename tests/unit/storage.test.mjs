import test from 'node:test';
import assert from 'node:assert/strict';
import { makeInitialState, completeOnboarding, completeWord, dateKey } from '../../js/domain.js';
import { WORDBOOK } from '../../js/wordbook.js';
import {
  loadState, persistState, getBackups, exportState, importState, restoreBackup,
  validateState, STATE_KEY, BACKUP_KEY, MAX_BACKUPS
} from '../../js/storage.js';

function mockStorage() {
  const m = new Map();
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m };
}
const TODAY = '2026-12-24';
function baseState() {
  const s = makeInitialState(TODAY);
  s.__wordIds = WORDBOOK.words.map(w => w.wordId);
  completeOnboarding(s, { mode: 'daily', dailyNewCount: 10, today: TODAY });
  delete s.__wordIds;
  return s;
}

test('持久化：保存后读取一致', () => {
  const st = mockStorage(); const s = baseState();
  s.settings.speechRate = 1.1;
  persistState(st, s, { now: '2026-12-24T08:00:00.000Z' });
  const loaded = loadState(st, TODAY);
  assert.equal(loaded.settings.speechRate, 1.1);
  assert.equal(loaded.plan.days.length, 13);
});

test('自动备份：最多保留 7 份，最新在前', () => {
  const st = mockStorage(); const s = baseState();
  for (let i = 0; i < 10; i++) {
    s.settings.speechRate = 0.5 + i * 0.05;
    persistState(st, s, { now: `2026-12-24T08:0${i}:00.000Z` });
  }
  const bs = getBackups(st);
  assert.equal(bs.length, MAX_BACKUPS);
  assert.equal(bs[0].createdAt, '2026-12-24T08:09:00.000Z');
});

test('损坏恢复：state 无效时回退最新有效备份', () => {
  const st = mockStorage(); const s = baseState();
  persistState(st, s, { now: '2026-12-24T08:00:00.000Z', backup: true });
  s.settings.speechRate = 1.2;
  persistState(st, s, { now: '2026-12-24T08:05:00.000Z', backup: true });
  st.setItem(STATE_KEY, '{broken');
  const loaded = loadState(st, TODAY);
  assert.equal(loaded.settings.speechRate, 1.2);
});

test('无有效状态时生成全新状态', () => {
  const st = mockStorage();
  st.setItem(STATE_KEY, 'not json');
  st.setItem(BACKUP_KEY, 'bad');
  const loaded = loadState(st, TODAY);
  assert.equal(loaded.plan.onboardingDone, false);
  assert.equal(loaded.schemaVersion, 1);
});

test('导出/导入：有效 JSON 通过，缺字段/高版本/坏 JSON 拒绝', () => {
  const s = baseState();
  completeWord(s, s.plan.days[0].wordIds[0], WORDBOOK, TODAY);
  const txt = exportState(s);
  const r = importState(txt);
  assert.equal(r.ok, true);
  assert.equal(r.state.dailyLog[TODAY].newWordIds.length, 1);
  assert.equal(importState('{bad').ok, false);
  const missing = JSON.parse(txt); delete missing.plan.days;
  assert.equal(importState(JSON.stringify(missing)).ok, false);
  const high = JSON.parse(txt); high.schemaVersion = 99;
  assert.equal(importState(JSON.stringify(high)).ok, false);
});

test('从本机备份恢复：按 createdAt 找到快照', () => {
  const st = mockStorage(); const s = baseState();
  persistState(st, s, { now: '2026-12-24T08:00:00.000Z' });
  s.settings.speechRate = 1.25;
  persistState(st, s, { now: '2026-12-24T08:10:00.000Z' });
  const r = restoreBackup(st, '2026-12-24T08:00:00.000Z', TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.state.settings.speechRate, 0.85);
  assert.equal(restoreBackup(st, 'nope', TODAY).ok, false);
});

test('validateState 拒绝缺字段', () => {
  assert.equal(validateState(null).ok, false);
  assert.equal(validateState({ schemaVersion: 1 }).ok, false);
});
