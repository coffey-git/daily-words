import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeInitialState, completeOnboarding, makeDays, reflowPlanDays, addDays, firstIncompleteDay,
  completeWord, todayNewWords, buildReviewQueue, getReviewSummary, startReviewSession,
  completeReviewForm, pickTwoForms, calculateStats, calculateStreak, setPlanMode, unitProgress, dateKey
} from '../../js/domain.js';
import { WORDBOOK } from '../../js/wordbook.js';

const TODAY = '2026-12-24';
const ids = WORDBOOK.words.map(w => w.wordId);
function fresh(mode = 'daily', count = 10) {
  const s = makeInitialState(TODAY);
  s.__wordIds = ids;
  completeOnboarding(s, { mode, dailyNewCount: count, today: TODAY });
  delete s.__wordIds;
  return s;
}

test('词书校验：8 单元、124 词，字段完整，letters 拼回 word', () => {
  assert.equal(WORDBOOK.units.length, 8);
  assert.equal(WORDBOOK.words.length, 124);
  const seen = new Set();
  for (const w of WORDBOOK.words) {
    assert.ok(w.wordId && !seen.has(w.wordId)); seen.add(w.wordId);
    assert.ok(w.word && w.phoneticUS && w.meaningZh && w.exampleSentence);
    const letters = w.letters.join('');
    const clean = w.word.replace(/[^A-Za-z'-]/g, '').toLowerCase();
    assert.equal(letters, clean, w.word);
    assert.ok(w.exampleSentence.toLowerCase().includes(w.word.toLowerCase()), w.word);
    assert.ok(w.phonicsBlocks.length > 0 && w.syllableBlocks.length > 0);
  }
  const holiday = WORDBOOK.words.find(w => w.word === 'holiday');
  assert.equal(holiday.phoneticUS, '/ˈhɑːlədeɪ/');
});

test('PlanGenerator：DAY 向上取整、日期连续、切片完整', () => {
  const days = makeDays(['a','b','c','d','e'], 2, TODAY);
  assert.equal(days.length, 3);
  assert.deepEqual(days.map(d => d.wordIds.length), [2, 2, 1]);
  assert.equal(days[0].plannedDate, TODAY);
  assert.equal(days[1].plannedDate, addDays(TODAY, 1));
  assert.equal(days[2].plannedDate, addDays(TODAY, 2));
});

test('Onboarding：未点开始不生成 DAY；开始后生成并可进入首页', () => {
  const s = makeInitialState(TODAY);
  assert.equal(s.plan.onboardingDone, false);
  assert.equal(s.plan.days.length, 0);
  s.__wordIds = ids;
  completeOnboarding(s, { mode: 'daily', dailyNewCount: 10, today: TODAY });
  assert.equal(s.plan.onboardingDone, true);
  assert.equal(s.plan.days.length, Math.ceil(124 / 10));
  assert.equal(s.plan.startDate, TODAY);
  assert.equal(firstIncompleteDay(s.plan).index, 1);
});

test('修改每日词数：保留已完成 / 进行中 DAY，只重排未开始 DAY', () => {
  const s = fresh('daily', 10);
  for (const id of s.plan.days[0].wordIds) completeWord(s, id, WORDBOOK, TODAY);
  assert.equal(s.plan.days[0].status, 'completed');
  assert.equal(s.plan.days[0].completedDate, TODAY);
  // start day 2 first word
  const firstDay2 = s.plan.days[1].wordIds[0];
  s.words[firstDay2] = { status: 'inProgress', currentStep: 'learn', attempts: { read: 0, write: 0 } };
  s.plan.days[1].status = 'inProgress';
  s.plan.dailyNewCount = 5;
  const beforeCompleted = JSON.stringify(s.plan.days[0]);
  reflowPlanDays(s, TODAY);
  assert.equal(JSON.stringify(s.plan.days[0]), beforeCompleted);
  assert.equal(s.plan.days[1].status, 'inProgress');
  assert.equal(s.plan.days[1].wordIds.length, 10);
  const notStarted = s.plan.days.filter(d => d.status === 'notStarted');
  assert.ok(notStarted.slice(0, -1).every(d => d.wordIds.length === 5));
  assert.ok(notStarted[notStarted.length - 1].wordIds.length <= 5 && notStarted[notStarted.length - 1].wordIds.length > 0);
  const allIds = s.plan.days.flatMap(d => d.wordIds);
  assert.equal(new Set(allIds).size, 124);
  assert.equal(allIds.length, 124);
});

test('今日新词：未完成 DAY 跨天仍为今天新词；单元学显示剩余', () => {
  const s = fresh('daily', 10);
  const nextDay = addDays(TODAY, 1);
  const tw = todayNewWords(s, WORDBOOK, nextDay);
  assert.equal(tw.day.index, 1);
  assert.equal(tw.words.length, 10);
  const u = fresh('unit', 10);
  const twu = todayNewWords(u, WORDBOOK, TODAY);
  assert.equal(twu.mode, 'unit');
  assert.equal(twu.unit.id, 'u1');
  assert.equal(twu.words.length, 17);
});

test('完成 7 步：计入新学、生成 6 次复习日期、dailyLog 去重', () => {
  const s = fresh('daily', 10);
  const id = s.plan.days[0].wordIds[0];
  completeWord(s, id, WORDBOOK, TODAY);
  assert.equal(s.words[id].status, 'completed');
  assert.equal(s.words[id].newCounted, true);
  assert.equal(s.dailyLog[TODAY].newWordIds.length, 1);
  assert.deepEqual(s.reviews[id].stages.map(x => x.dueDate), [
    '2026-12-24','2026-12-25','2026-12-26','2026-12-28','2026-12-31','2027-01-08'
  ]);
  completeWord(s, id, WORDBOOK, TODAY);
  assert.equal(s.dailyLog[TODAY].newWordIds.length, 1);
});

test('复习分组与排序：今日新学 → 今天到期 → 过期未复习；每词每天一次', () => {
  const s = fresh('daily', 10);
  const day = s.plan.days[0];
  for (const id of day.wordIds) completeWord(s, id, WORDBOOK, TODAY);
  // next day: all 10 todayNew become dueToday, none overdue yet (stage0 done? no stage0 pending)
  const tom = addDays(TODAY, 1);
  let summary = getReviewSummary(s, WORDBOOK, tom);
  // stage 0 was due today; on tomorrow it's overdue for all 10 because not reviewed today
  assert.equal(summary.counts.overdue, 10);
  // review all 10 on TODAY (stage 0)
  for (const id of day.wordIds) {
    s.reviews[id].stages[0].status = 'done';
    s.reviews[id].stages[0].completedAt = new Date().toISOString();
  }
  summary = getReviewSummary(s, WORDBOOK, tom);
  assert.equal(summary.counts.dueToday, 10);
  assert.equal(summary.counts.overdue, 0);
  // pick a word that's still pending stage0 today and a due word
  const s2 = fresh('daily', 10);
  for (const id of s2.plan.days[0].wordIds) completeWord(s2, id, WORDBOOK, TODAY);
  summary = getReviewSummary(s2, WORDBOOK, TODAY);
  assert.equal(summary.counts.todayNew, 10);
  assert.equal(summary.queue[0].group, 'todayNew');
});

test('复习会话：2 种不同形式、完成 2 形式才计 1 次复习、断点保持抽题', () => {
  const forms = pickTwoForms(() => 0.1);
  assert.equal(forms.length, 2); assert.notEqual(forms[0], forms[1]);
  const s = fresh('daily', 10);
  const id = s.plan.days[0].wordIds[0];
  completeWord(s, id, WORDBOOK, TODAY);
  const sess = startReviewSession(s, WORDBOOK, TODAY, () => 0.2);
  assert.equal(sess.queue.length, 1);
  assert.equal(sess.queue[0].forms.length, 2);
  const formsBefore = JSON.stringify(sess.queue[0].forms);
  let r = completeReviewForm(s, id, TODAY);
  assert.equal(r.wordCompleted, false);
  assert.equal(s.sessions.review.formIndex, 1);
  assert.equal(s.dailyLog[TODAY].reviewWordIds.length, 0);
  r = completeReviewForm(s, id, TODAY);
  assert.equal(r.wordCompleted, true);
  assert.equal(r.allDone, true);
  assert.equal(s.dailyLog[TODAY].reviewWordIds.length, 1);
  assert.equal(s.reviews[id].stages[0].status, 'done');
  assert.equal(JSON.stringify(JSON.parse(formsBefore)), JSON.stringify(sess.queue[0].forms));
});

test('复习：同词同日只计 1 次；过期阶段次日进入过期组', () => {
  const s = fresh('daily', 10);
  const id = s.plan.days[0].wordIds[0];
  completeWord(s, id, WORDBOOK, TODAY);
  s.reviews[id].stages[0].status = 'done';
  s.reviews[id].stages[1].status = 'done';
  s.reviews[id].stages[2].status = 'done';
  // stage 3 due 2026-12-28; on 2027-01-05 it's overdue
  const q = buildReviewQueue(s, WORDBOOK, '2027-01-05');
  assert.equal(q.length, 1);
  assert.equal(q[0].group, 'overdue');
  assert.equal(q[0].stage, 3);
});

test('统计：有效学习日、连续天数、同词同日新学/复习各计 1、听写不参与', () => {
  const s = fresh('daily', 10);
  const ids10 = s.plan.days[0].wordIds;
  completeWord(s, ids10[0], WORDBOOK, '2026-12-20');
  completeWord(s, ids10[1], WORDBOOK, '2026-12-21');
  completeWord(s, ids10[2], WORDBOOK, '2026-12-22');
  completeWord(s, ids10[3], WORDBOOK, '2026-12-23');
  // same word review on same day as learned
  s.dailyLog['2026-12-23'].reviewWordIds.push(ids10[3]);
  const stats = calculateStats(s, '2026-12-24');
  assert.equal(stats.streak, 4); // today not studied yet, count back from yesterday
  assert.equal(calculateStats(s, '2026-12-23').streak, 4);
  assert.equal(calculateStats(s, '2026-12-24').todayNew, 0);
  // break one day
  delete s.dailyLog['2026-12-21'];
  // 12-23、12-22 连续，12-21 缺失断开 -> 连续 2 天
  assert.equal(calculateStreak(s, '2026-12-24'), 2);
});

test('切换学习方式不清空进度；单元学可乱序选择、学完自动指向下一单元', () => {
  const s = fresh('daily', 10);
  const u1 = WORDBOOK.words.filter(w => w.unitId === 'u1');
  const id = u1[0].wordId;
  completeWord(s, id, WORDBOOK, TODAY);
  setPlanMode(s, 'unit');
  s.plan.currentUnitId = 'u1';
  assert.equal(s.words[id].status, 'completed');
  assert.equal(unitProgress(WORDBOOK, s, 'u1').done, 1);
  for (const w of u1.slice(1)) completeWord(s, w.wordId, WORDBOOK, TODAY);
  assert.equal(s.plan.currentUnitId, 'u2');
});
