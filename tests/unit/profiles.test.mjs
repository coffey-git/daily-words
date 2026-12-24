import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeInitialState, completeOnboarding, completeWord, dateKey } from '../../js/domain.js';
import { WORDBOOK } from '../../js/wordbook.js';
import { WORDBOOK_1A } from '../../js/wordbook-1a.js';
import { WORDBOOKS, DEFAULT_BOOK_ID, getBook, shortBookTitle } from '../../js/wordbooks.js';
import * as P from '../../js/profiles.js';
import { loadState, persistState, exportState, importState, restoreBackup, getBackups, STATE_KEY, BACKUP_KEY } from '../../js/storage.js';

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

test('内置词书注册表：五年级上册与一年级上册均可按 bookId 获取', () => {
  assert.equal(WORDBOOKS.length, 2);
  assert.equal(DEFAULT_BOOK_ID, 'hujiao_oxford_5a_v1');
  assert.equal(getBook('hujiao_oxford_5a_v1').title, '沪教版牛津英语 五年级上册（新版）');
  assert.equal(getBook('hujiao_oxford_1a_v1').title, '沪教版牛津英语 一年级上册（新版）');
  assert.equal(getBook('unknown').bookId, 'hujiao_oxford_5a_v1');
  assert.equal(shortBookTitle(WORDBOOK), '五年级上册');
  assert.equal(shortBookTitle(WORDBOOK_1A), '一年级上册');
  assert.equal(shortBookTitle('hujiao_oxford_1a_v1'), '一年级上册');
});

test('一年级上册词书：10 单元、106 词、字段完整、自然例句包含目标词', () => {
  assert.equal(WORDBOOK_1A.bookId, 'hujiao_oxford_1a_v1');
  assert.equal(WORDBOOK_1A.title, '沪教版牛津英语 一年级上册（新版）');
  assert.equal(WORDBOOK_1A.units.length, 10);
  assert.equal(WORDBOOK_1A.words.length, 106);
  assert.equal(new Set(WORDBOOK_1A.words.map(w => w.wordId)).size, 106);
  assert.ok(WORDBOOK_1A.units.every(u => WORDBOOK_1A.words.some(w => w.unitId === u.id)), '每个单元都有词');
  for (const w of WORDBOOK_1A.words) {
    assert.ok(w.word && w.meaningZh, w.wordId);
    assert.match(w.phoneticUS, /^\/[^/]+\/$/, `${w.word} phonetic`);
    assert.ok(Array.isArray(w.syllableBlocks) && w.syllableBlocks.length >= 1, `${w.word} syllableBlocks`);
    assert.ok(Array.isArray(w.phonicsBlocks) && w.phonicsBlocks.length >= 1, `${w.word} phonicsBlocks`);
    assert.deepEqual(w.letters, [...w.word.replace(/[^A-Za-z'-]/g, '').toLowerCase()], `${w.word} letters`);
    assert.ok(w.exampleSentence && w.exampleSentence.toLowerCase().includes(w.word.toLowerCase()), `${w.word} 例句需包含目标词: ${w.exampleSentence}`);
    assert.ok(!w.exampleSentence.startsWith('We learn the word'), `${w.word} 应为自然例句`);
    assert.ok(WORDBOOK_1A.units.some(u => u.id === w.unitId), `${w.word} unit`);
  }
  const first = WORDBOOK_1A.words.find(w => w.word === 'hello');
  assert.equal(first.exampleSentence, 'Hello, I am Lily.');
  assert.deepEqual(first.syllableBlocks, ['hel', 'lo']);
});

test('data/wordbook-1a.json 与 js/wordbook-1a.js 数据一致', () => {
  const json = JSON.parse(readFileSync(new URL('../../data/wordbook-1a.json', import.meta.url), 'utf8'));
  assert.deepEqual(json, WORDBOOK_1A);
});

test('旧版单档案数据：加载时自动迁移为默认档案，保留原有记录', () => {
  const st = mockStorage();
  const legacy = baseState();
  completeWord(legacy, legacy.plan.days[0].wordIds[0], WORDBOOK, TODAY);
  legacy.dictation.lastUnitId = 'u3';
  st.setItem(STATE_KEY, JSON.stringify(legacy));
  const loaded = loadState(st, TODAY);
  assert.ok(loaded.profiles && loaded.profiles.items.length === 1);
  assert.equal(loaded.profiles.activeId, 'p_1');
  assert.equal(loaded.profiles.items[0].name, '学员 1');
  assert.equal(loaded.profiles.items[0].bookId, 'hujiao_oxford_5a_v1');
  assert.equal(loaded.plan.activeBookId, 'hujiao_oxford_5a_v1');
  assert.equal(Object.keys(loaded.words).length, 1);
  assert.equal(loaded.dictation.lastUnitId, 'u3');
  assert.equal(loaded.profiles.items[0].record.words[legacy.plan.days[0].wordIds[0]].status, 'completed');
});

test('新增一年级孩子档案：词书与学习记录独立，切换后互不影响且可切回', () => {
  const st = mockStorage();
  const s = loadState(st, TODAY); // 自动建立默认 5A 档案
  s.__wordIds = WORDBOOK.words.map(w => w.wordId);
  completeOnboarding(s, { mode: 'daily', dailyNewCount: 10, today: TODAY });
  delete s.__wordIds;
  const firstWord = WORDBOOK.words[0].wordId;
  completeWord(s, firstWord, WORDBOOK, TODAY);
  persistState(st, s, { now: '2026-12-24T08:00:00.000Z' });

  const created = P.createProfile(s, { name: '弟弟', bookId: 'hujiao_oxford_1a_v1', today: TODAY });
  assert.equal(created.name, '弟弟');
  assert.equal(created.bookId, 'hujiao_oxford_1a_v1');
  assert.equal(s.profiles.items.length, 2);
  assert.equal(s.profiles.activeId, created.id);
  assert.equal(s.plan.activeBookId, 'hujiao_oxford_1a_v1');
  assert.equal(s.plan.onboardingDone, false);
  assert.equal(Object.keys(s.words).length, 0);

  // 新档案完成设置并学一个 1A 单词
  s.__wordIds = WORDBOOK_1A.words.map(w => w.wordId);
  completeOnboarding(s, { mode: 'daily', dailyNewCount: 10, today: TODAY });
  delete s.__wordIds;
  assert.equal(s.plan.days.length, Math.ceil(106 / 10));
  const word1a = WORDBOOK_1A.words[0].wordId;
  completeWord(s, word1a, WORDBOOK_1A, TODAY);
  persistState(st, s, { now: '2026-12-24T08:05:00.000Z' });

  // 切回默认 5A 档案
  const back = P.switchProfile(s, 'p_1');
  assert.equal(back.name, '学员 1');
  assert.equal(s.plan.activeBookId, 'hujiao_oxford_5a_v1');
  assert.equal(s.plan.onboardingDone, true);
  assert.equal(Object.keys(s.words).length, 1);
  assert.ok(s.words[firstWord].status === 'completed');
  assert.ok(!s.words[word1a], '1A 进度不应出现在 5A 档案');
  assert.equal(s.plan.days.length, 13);
  persistState(st, s, { now: '2026-12-24T08:10:00.000Z' });

  // 再切回 1A 档案：保留自己的设置与 1 个已学词
  const again = P.switchProfile(s, created.id);
  assert.equal(again.name, '弟弟');
  assert.equal(s.plan.activeBookId, 'hujiao_oxford_1a_v1');
  assert.equal(s.plan.onboardingDone, true);
  assert.equal(s.plan.days.length, Math.ceil(106 / 10));
  assert.equal(Object.keys(s.words).length, 1);
  assert.ok(s.words[word1a].status === 'completed');
  assert.ok(!s.words[firstWord]);
});

test('切换记录在新会话加载后保持：当前档案、词书和进度都能恢复', () => {
  const st = mockStorage();
  const s = loadState(st, TODAY);
  s.__wordIds = WORDBOOK.words.map(w => w.wordId);
  completeOnboarding(s, { mode: 'daily', dailyNewCount: 10, today: TODAY });
  delete s.__wordIds;
  persistState(st, s, { now: '2026-12-24T09:00:00.000Z' });
  const child = P.createProfile(s, { name: '妹妹', bookId: 'hujiao_oxford_1a_v1', today: TODAY });
  s.__wordIds = WORDBOOK_1A.words.map(w => w.wordId);
  completeOnboarding(s, { mode: 'unit', today: TODAY });
  delete s.__wordIds;
  persistState(st, s, { now: '2026-12-24T09:05:00.000Z' });

  const loaded = loadState(st, TODAY);
  assert.equal(loaded.profiles.items.length, 2);
  assert.equal(P.activeProfile(loaded).name, '妹妹');
  assert.equal(loaded.profiles.activeId, child.id);
  assert.equal(loaded.plan.activeBookId, 'hujiao_oxford_1a_v1');
  assert.equal(loaded.plan.mode, 'unit');
  assert.equal(loaded.profiles.items.find(it => it.id === 'p_1').bookId, 'hujiao_oxford_5a_v1');
  const first = P.switchProfile(loaded, 'p_1');
  assert.equal(first.name, '学员 1');
  assert.equal(loaded.plan.mode, 'daily');
  assert.equal(loaded.plan.days.length, 13);
});

test('档案改名：保存后保留，空名称拒绝', () => {
  const st = mockStorage();
  const s = loadState(st, TODAY);
  P.renameProfile(s, 'p_1', '  大宝  ');
  assert.equal(P.activeProfile(s).name, '大宝');
  assert.equal(P.renameProfile(s, 'p_1', '   '), null);
  assert.equal(P.activeProfile(s).name, '大宝');
  persistState(st, s);
  const loaded = loadState(st, TODAY);
  assert.equal(P.activeProfile(loaded).name, '大宝');
});

test('导出/导入：包含全部孩子档案，旧版单档案导出可兼容导入，且不出现敏感字段', () => {
  const st = mockStorage();
  const s = loadState(st, TODAY);
  s.__wordIds = WORDBOOK.words.map(w => w.wordId);
  completeOnboarding(s, { mode: 'daily', dailyNewCount: 10, today: TODAY });
  delete s.__wordIds;
  completeWord(s, s.plan.days[0].wordIds[0], WORDBOOK, TODAY);
  persistState(st, s, { now: '2026-12-24T10:00:00.000Z' });
  const child = P.createProfile(s, { name: '二宝', bookId: 'hujiao_oxford_1a_v1', today: TODAY });
  s.__wordIds = WORDBOOK_1A.words.map(w => w.wordId);
  completeOnboarding(s, { mode: 'daily', dailyNewCount: 10, today: TODAY });
  delete s.__wordIds;
  completeWord(s, s.plan.days[0].wordIds[0], WORDBOOK_1A, TODAY);

  const text = exportState(s);
  assert.ok(!text.includes('__wordIds'));
  assert.ok(!text.toLowerCase().includes('account'));
  const data = JSON.parse(text);
  assert.equal(data.profiles.items.length, 2);
  assert.equal(data.profiles.activeId, child.id);
  assert.equal(data.plan.activeBookId, 'hujiao_oxford_1a_v1');

  const imported = importState(text);
  assert.equal(imported.ok, true);
  assert.equal(imported.state.profiles.items.length, 2);
  assert.equal(P.activeProfile(imported.state).name, '二宝');
  assert.equal(imported.state.plan.activeBookId, 'hujiao_oxford_1a_v1');
  assert.equal(Object.keys(imported.state.words).length, 1);
  const back = P.switchProfile(imported.state, 'p_1');
  assert.equal(back.name, '学员 1');
  assert.equal(imported.state.plan.activeBookId, 'hujiao_oxford_5a_v1');
  assert.equal(Object.keys(imported.state.words).length, 1);
  assert.ok(imported.state.words[WORDBOOK.words[0].wordId], '导入后 5A 档案进度仍在');

  // 旧版单档案导出（无 profiles）仍可导入，并自动迁移为一个档案
  const legacy = baseState();
  completeWord(legacy, legacy.plan.days[0].wordIds[0], WORDBOOK, TODAY);
  delete legacy.profiles;
  const legacyImport = importState(JSON.stringify(legacy));
  assert.equal(legacyImport.ok, true);
  assert.equal(legacyImport.state.profiles.items.length, 1);
  assert.equal(Object.keys(legacyImport.state.words).length, 1);
  assert.equal(legacyImport.state.plan.activeBookId, 'hujiao_oxford_5a_v1');
});

test('备份/恢复与损坏回退：完整保留多孩子档案，恢复后按当前活动档案工作', () => {
  const st = mockStorage();
  const s = loadState(st, TODAY);
  s.__wordIds = WORDBOOK.words.map(w => w.wordId);
  completeOnboarding(s, { mode: 'daily', dailyNewCount: 10, today: TODAY });
  delete s.__wordIds;
  persistState(st, s, { now: '2026-12-24T11:00:00.000Z' });
  const snapshotTime = '2026-12-24T11:05:00.000Z';
  persistState(st, s, { now: snapshotTime });

  const child = P.createProfile(s, { name: '小宝', bookId: 'hujiao_oxford_1a_v1', today: TODAY });
  s.__wordIds = WORDBOOK_1A.words.map(w => w.wordId);
  completeOnboarding(s, { mode: 'daily', dailyNewCount: 10, today: TODAY });
  delete s.__wordIds;
  persistState(st, s, { now: '2026-12-24T11:10:00.000Z' });
  const word1a = WORDBOOK_1A.words[0].wordId;
  completeWord(s, word1a, WORDBOOK_1A, TODAY);
  persistState(st, s, { now: '2026-12-24T11:15:00.000Z' });

  const backups = getBackups(st);
  assert.ok(backups.length >= 2);
  // 恢复含两个档案但 1A 尚未学词的快照
  const beforeChildProgress = backups.find(b => b.state.profiles?.activeId === child.id && Object.keys(b.state.words || {}).length === 0);
  assert.ok(beforeChildProgress, '应有包含两个档案且 1A 未学词的备份');
  const restored = restoreBackup(st, beforeChildProgress.createdAt, TODAY);
  assert.equal(restored.ok, true);
  assert.equal(restored.state.profiles.items.length, 2);
  assert.equal(P.activeProfile(restored.state).name, '小宝');
  assert.equal(restored.state.plan.activeBookId, 'hujiao_oxford_1a_v1');
  assert.equal(Object.keys(restored.state.words).length, 0);
  const p5 = P.switchProfile(restored.state, 'p_1');
  assert.equal(p5.name, '学员 1');
  assert.equal(restored.state.plan.activeBookId, 'hujiao_oxford_5a_v1');

  // 损坏 state 时从最新备份回退，仍带 profiles 且学习记录有效
  st.setItem(STATE_KEY, '{broken');
  const recovered = loadState(st, TODAY);
  assert.equal(recovered.schemaVersion, 1);
  assert.ok(Array.isArray(recovered.profiles?.items) && recovered.profiles.items.length === 2);
  assert.ok(recovered.plan && recovered.words);
  assert.equal(recovered.plan.activeBookId, 'hujiao_oxford_1a_v1');
  assert.equal(Object.keys(recovered.words).length, 1);
  assert.ok(recovered.words[word1a]);
});

test('无效 profiles 结构：用当前顶层数据重建默认档案，不丢当前记录', () => {
  const s = baseState();
  completeWord(s, s.plan.days[0].wordIds[0], WORDBOOK, TODAY);
  s.profiles = { activeId: 'missing', items: [] };
  P.ensureProfiles(s);
  assert.equal(s.profiles.items.length, 1);
  assert.equal(P.activeProfile(s).name, '学员 1');
  assert.equal(s.profiles.items[0].bookId, 'hujiao_oxford_5a_v1');
  assert.equal(Object.keys(s.words).length, 1);
});