import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WORDBOOK } from '../../js/wordbook.js';

test('内置词书：唯一书、8 单元、124 词、ID 唯一', () => {
  assert.equal(WORDBOOK.bookId, 'hujiao_oxford_5a_v1');
  assert.equal(WORDBOOK.title, '沪教版牛津英语 五年级上册（新版）');
  assert.equal(WORDBOOK.units.length, 8);
  assert.equal(WORDBOOK.words.length, 124);
  const ids = new Set(WORDBOOK.words.map(w => w.wordId));
  assert.equal(ids.size, 124);
  for (const u of WORDBOOK.units) {
    assert.ok(WORDBOOK.words.some(w => w.unitId === u.id), `unit ${u.id} should have words`);
  }
});

test('每个词条字段完整：释义、美式音标、词块、字母、例句、单元', () => {
  for (const w of WORDBOOK.words) {
    assert.ok(w.word && w.meaningZh, w.wordId);
    assert.match(w.phoneticUS, /^\/.+\/$/, `${w.word} phonetic`);
    assert.ok(Array.isArray(w.syllableBlocks) && w.syllableBlocks.length >= 1, `${w.word} blocks`);
    assert.ok(Array.isArray(w.letters) && w.letters.length === w.word.replace(/[^A-Za-z'-]/g, '').length, `${w.word} letters`);
    assert.ok(w.exampleSentence && w.exampleSentence.toLowerCase().includes(w.word.toLowerCase()), `${w.word} sentence must contain word: ${w.exampleSentence}`);
    assert.ok(w.exampleSentence && !w.exampleSentence.startsWith('We learn the word'), `${w.word} should have a natural example`);
    assert.ok(WORDBOOK.units.some(u => u.id === w.unitId), `${w.word} unit`);
  }
});

test('holiday 音标与词块符合确认口径', () => {
  const w = WORDBOOK.words.find(x => x.word === 'holiday');
  assert.ok(w);
  assert.equal(w.phoneticUS, '/ˈhɑːlədeɪ/');
  assert.deepEqual(w.syllableBlocks, ['ho', 'li', 'day']);
  assert.equal(w.exampleSentence, 'We have a long holiday in July and August.');
});

test('data/wordbook.json 与 js/wordbook.js 数据一致', () => {
  const json = JSON.parse(readFileSync(new URL('../../data/wordbook.json', import.meta.url), 'utf8'));
  assert.deepEqual(json, WORDBOOK);
});
