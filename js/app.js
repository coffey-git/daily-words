import * as D from './domain.js';
import * as S from './storage.js';
import * as P from './profiles.js';
import { WORDBOOKS, DEFAULT_BOOK_ID, getBook, shortBookTitle } from './wordbooks.js';
import { speak, stopSpeak, recognizeWord, AudioRecorder, isRecognitionSupported } from './speech.js';
import { HandwritingPad, recognizeHandwriting } from './handwriting.js';

const app = document.getElementById('app');
const overlayRoot = document.getElementById('overlay-root');
let state = S.loadState(localStorage, D.dateKey());
let book = getBook(state.plan.activeBookId);
function syncBookFromState() {
  const active = P.activeProfile(state);
  book = getBook(active?.bookId || state.plan?.activeBookId);
  state.plan.activeBookId = book.bookId;
}
syncBookFromState();
if (!state.dictation) state.dictation = { lastSource: 'todayNew', lastMode: 'dictation', lastRepeatCount: 2, lastIntervalSeconds: 5, lastUnitId: null };
state.__wordIds = book.words.map(w => w.wordId);
const ui = {
  toast: null, modal: null, profileDraft: null, phonOpen: false, studyFeedback: null, studySub: null, options: null,
  read: { recording: false, audioUrl: null, feedback: null, busy: false },
  reviewRevealed: false, reviewFeedback: null, reviewSub: null, reviewOptions: null,
  reviewDoneSummary: null, statsMonth: null, selectedDay: D.dateKey(),
  dictation: null, lastDictation: null, lastAutoKey: null, lastReviewAutoKey: null,
  writeAttempts: 0, reviewWriteAttempts: 0
};
let recorder = null;
let handwritingPad = null;
let dictationToken = 0;
let toastTimer = null;

const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => D.dateKey();
const wordOf = id => D.wordById(book, id);
const rateOf = () => state.settings.speechRate || 1;
function save(opts = {}) { state.__wordIds = book.words.map(w => w.wordId); S.persistState(localStorage, state, opts); delete state.__wordIds; }
function toast(msg) {
  ui.toast = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { ui.toast = null; renderOverlay(); }, 1800);
  renderOverlay();
}
function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function escapeRegExp(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function maskSentence(sentence, word) {
  const re = new RegExp(escapeRegExp(word), 'i');
  if (re.test(sentence)) return sentence.replace(re, '{{BLANK}}');
  return `We learn {{BLANK}} today.`;
}
function cleanLetters(word) { return [...word.replace(/[^A-Za-z'-]/g, '').toLowerCase()]; }
function syllablesOf(w) {
  let parts = w.syllableBlocks?.length ? [...w.syllableBlocks] : [];
  if (parts.length <= 1) {
    const s = w.word.replace(/\s+/g, ' ');
    if (s.includes(' ')) parts = s.split(' ').flatMap(p => p.length > 2 ? [p.slice(0, Math.ceil(p.length / 2)), p.slice(Math.ceil(p.length / 2))] : [p]);
    else if (s.length > 1) { const cut = Math.max(1, Math.floor(s.length / 2)); parts = [s.slice(0, cut), s.slice(cut)]; }
    else parts = [s];
  }
  return parts;
}
function emptySub(type) { return { type, slots: [], tiles: [], usedTiles: [], filled: [], candidate: [], usedCandidates: [], solved: false, wrong: false }; }

// ---------- Router ----------
function currentRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  return h || (state.plan.onboardingDone ? 'home' : 'onboarding');
}
function go(route) {
  const h = '#/' + route;
  if (location.hash === h) render(); else location.hash = h;
}
window.addEventListener('hashchange', () => { stopSpeak(); if (!location.hash.includes('dictation/play')) dictationToken++; render(); });

function render() {
  const route = currentRoute();
  if (!state.plan.onboardingDone && route !== 'onboarding') { location.hash = '#/onboarding'; return; }
  if (state.plan.onboardingDone && route === 'onboarding') { location.hash = '#/home'; return; }
  let html = '';
  switch (route) {
    case 'onboarding': html = renderOnboarding(); break;
    case 'home': html = renderHome(); break;
    case 'plan-daily': html = renderPlanDaily(); break;
    case 'plan-unit': html = renderPlanUnit(); break;
    case 'stats': html = renderStats(); break;
    case 'settings': html = renderSettings(); break;
    case 'study': html = renderStudy(); break;
    case 'today-done': html = renderTodayDone(); break;
    case 'review-plan': html = renderReviewPlan(); break;
    case 'review': html = renderReview(); break;
    case 'review-done': html = renderReviewDone(); break;
    case 'dictation': html = renderDictationSetup(); break;
    case 'dictation/play': html = renderDictationPlay(); break;
    case 'dictation/done': html = renderDictationDone(); break;
    case 'dictation/check': html = renderDictationCheck(); break;
    default: location.hash = '#/home'; return;
  }
  app.innerHTML = html;
  renderOverlay();
  afterRender(route);
}

function tabbar(active) {
  const tabs = [
    ['home','今日','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 10.5 12 3.8l8.5 6.7V20a1 1 0 0 1-1 1h-5v-6.5h-5V21h-5a1 1 0 0 1-1-1z"/></svg>'],
    ['review-plan','复习','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.6-4M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.6 4M20 20v-4h-4"/></svg>'],
    ['dictation','听写','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="7" rx="2"/><rect x="17" y="13" width="4" height="7" rx="2"/></svg>'],
    ['plan-daily','我的','<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>']
  ];
  return `<nav class="tabbar">${tabs.map(([r,l,ic]) => `<button class="tab ${active===r?'active':''}" data-action="tab" data-route="${r}"><span class="ico">${ic}</span><span>${l}</span></button>`).join('')}</nav>`;
}
function shell({ title, subtitle = '', content, nav = null, full = false }) {
  return `<div class="app-shell">
    <header class="topbar"><div><h1>${title}</h1>${subtitle ? `<div class="sub">${subtitle}</div>` : ''}</div><div id="top-extra"></div></header>
    <main class="content ${full ? 'full' : ''}">${content}</main>
    ${nav ? tabbar(nav) : ''}
  </div>`;
}

// ---------- Onboarding ----------
let onboardingMode = 'daily', onboardingCount = 10;
function renderOnboarding() {
  const total = book.words.length;
  const days = Math.max(1, Math.ceil(total / Math.max(1, onboardingCount)));
  const units = book.units.length;
  const active = P.activeProfile(state);
  return shell({ title: '每日单词', subtitle: '每天一点，记住每一个词', full: true, content: `
    <div class="onboard">
      <div class="logo">词</div>
      <h2>每天学几个，复习刚刚好</h2>
      <p class="lead">按教材计划学习新词，按艾宾浩斯遗忘曲线自动安排复习</p>
      <div class="card stack">
        <div class="card-h"><span class="card-title">当前单词本</span><span class="pill soft">学习档案 · ${esc(active?.name || '学员 1')}</span></div>
        <div class="row between wrap">
          <div><div class="strong" style="font-size:20px">${esc(book.title)}</div><div class="muted small" style="margin-top:4px">${units} 个单元 · ${total} 个词条</div></div>
          <span class="pill">内置词书 · 共 ${WORDBOOKS.length} 本</span>
        </div>
        <div class="muted small">每个孩子的学习档案会独立保存单词本、计划、复习和统计；之后可在「我的」中切换或添加孩子。</div>
        <div class="divider"></div>
        <div class="row between wrap">
          <div><div class="strong">学习方式</div><div class="muted small">之后可在「我的 → 计划」里修改</div></div>
          <div class="seg" id="onboard-mode">
            <button class="${onboardingMode==='daily'?'active':''}" data-action="onboard-mode" data-mode="daily">计划学</button>
            <button class="${onboardingMode==='unit'?'active':''}" data-action="onboard-mode" data-mode="unit">单元学</button>
          </div>
        </div>
        ${onboardingMode==='daily' ? `<div class="row between wrap" style="padding-top:4px">
          <div><div class="strong">每天学多少个新词</div><div class="muted small">整本书预计分成 ${days} 个 DAY</div></div>
          <div class="stepper"><button data-action="onboard-dec" aria-label="减少">−</button><span class="val" id="onboard-count">${onboardingCount}</span><button data-action="onboard-inc" aria-label="增加">＋</button></div>
        </div>` : `<div class="muted small" style="background:#F7F8FA;border-radius:12px;padding:12px 14px">单元学按教材单元顺序学习，每天不限制新词数；可在单元列表中任选单元。整本书共 ${units} 个单元。</div>`}
        <button class="btn primary lg full" data-action="start-onboarding" style="margin-top:6px">开始学习 →</button>
        <div class="muted small center">计划将从今天（${D.formatShortCN(today())}）开始</div>
      </div>
    </div>` });
}

function todayNewInfo() {
  if (state.plan.mode !== 'daily') return D.todayNewWords(state, book, today());
  const day = state.plan.days.find(d => d.status !== 'completed' && d.plannedDate <= today()) || null;
  if (!day) return { mode: 'daily', day: null, words: [], total: 0, done: 0 };
  const words = day.wordIds.map(id => wordOf(id)).filter(Boolean);
  const pending = words.filter(w => state.words[w.wordId]?.status !== 'completed');
  return { mode: 'daily', day, words: pending, total: words.length, done: words.length - pending.length };
}
// ---------- Home ----------
function renderHome() {
  const tw = todayNewInfo();
  const rs = D.getReviewSummary(state, book, today());
  const stats = D.calculateStats(state, today());
  const hasSession = !!state.sessions.study && state.sessions.study.wordIds?.some(id => state.words[id]?.status !== 'completed');
  let newCard;
  if (tw.mode === 'daily') {
    if (!tw.day) {
      newCard = `<div class="card new-card"><div class="card-h"><span class="pill soft">今日新词</span><span class="pill green">全部完成</span></div><div class="day">今日新词已完成</div><div class="muted" style="margin-top:8px">去复习今天学过的词吧</div><div style="margin-top:18px"><button class="btn primary lg" data-action="go" data-route="review-plan">去复习</button></div></div>`;
    } else {
      const statusPill = hasSession ? `<span class="pill soft">学习中</span>` : (tw.done === 0 ? `<span class="pill">未开始</span>` : `<span class="pill soft">学习中</span>`);
      const btnText = hasSession ? '继续学习' : '开始学习';
      newCard = `<div class="card new-card">
        <div class="card-h"><span class="pill soft">今日新词</span>${statusPill}</div>
        <div class="day">DAY ${tw.day.index}</div>
        <div class="date">${D.formatCN(tw.day.plannedDate)} · 共 ${tw.total} 个新词</div>
        <div class="progress"><i style="width:${tw.total ? Math.round(tw.done/tw.total*100) : 0}%"></i></div>
        <div class="row between wrap"><span class="muted">已完成 <b style="color:var(--ink)">${tw.done}</b> / ${tw.total}</span><button class="btn primary lg" data-action="${hasSession ? 'resume-study' : 'start-study'}">${btnText} →</button></div>
      </div>`;
    }
  } else {
    if (!tw.unit) {
      newCard = `<div class="card new-card"><div class="card-h"><span class="pill soft">今日新词</span><span class="pill green">全部完成</span></div><div class="day">整本书已学完</div><div class="muted" style="margin-top:8px">继续复习巩固已学单词</div><div style="margin-top:18px"><button class="btn primary lg" data-action="go" data-route="review-plan">去复习</button></div></div>`;
    } else {
      newCard = `<div class="card new-card">
        <div class="card-h"><span class="pill soft">今日新词 · 单元学</span><span class="pill ${(!hasSession && tw.done===0)?'':'soft'}">${(!hasSession && tw.done===0)?'未开始':'学习中'}</span></div>
        <div class="day">Unit ${tw.unit.order}</div>
        <div class="date">${esc(tw.unit.title)} · 剩余 ${tw.words.length} 个词</div>
        <div class="progress"><i style="width:${tw.total ? Math.round(tw.done/tw.total*100) : 0}%"></i></div>
        <div class="row between wrap"><span class="muted">已完成 <b style="color:var(--ink)">${tw.done}</b> / ${tw.total}</span><button class="btn primary lg" data-action="${hasSession ? 'resume-study' : 'start-study'}">${hasSession ? '继续学习' : '开始学习'} →</button></div>
      </div>`;
    }
  }
  const active = P.activeProfile(state);
  return shell({ title: '今日', subtitle: `${D.formatCN(today())} · ${esc(active?.name || '学员 1')} · ${esc(shortBookTitle(book))}`, nav: 'home', content: `
    <div class="hero">
      ${newCard}
      <div class="side-stack">
        <div class="card">
          <div class="card-h"><span class="card-title">复习计划</span><span class="pill">按遗忘曲线</span></div>
          ${rs.total ? `<div class="stat-big">${rs.total}<small>个词待复习</small></div>
          <div class="group-pills"><span class="pill soft">今日新学 ${rs.counts.todayNew}</span><span class="pill">今天到期 ${rs.counts.dueToday}</span><span class="pill orange">过期未复习 ${rs.counts.overdue}</span></div>
          ${rs.counts.todayNew === 0 && tw.words.length ? `<div class="muted small" style="margin-bottom:8px">学完今日新词之后，再来复习效果最好</div>` : ''}
          <button class="btn outline full" style="margin-top:6px" data-action="go" data-route="review-plan">开始复习</button>` : `<div class="muted" style="padding:10px 0">今天没有待复习的单词，学完新词后会出现在这里。</div>`}
        </div>
        <div class="card dict-card">
          <div class="card-h"><span class="card-title">听写 / 跟读</span><span class="pill">可选</span></div>
          <div class="muted small">今日新词 ${state.dailyLog[today()]?.newWordIds?.length || 0} 个 · 今日复习 ${state.dailyLog[today()]?.reviewWordIds?.length || 0} 个<br>也可以按教材单元开始</div>
          <button class="btn outline full" style="margin-top:14px" data-action="go" data-route="dictation">打开听写设置</button>
        </div>
      </div>
    </div>
    <div class="card" style="margin-top:18px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap">
      <div><div class="card-title">今日学习概览</div><div class="muted small" style="margin-top:4px">新学 ${stats.todayNew} · 复习 ${stats.todayReview} · 连续 ${stats.streak} 天</div></div>
      <div class="row wrap"><span class="streak">🔥 连续学习 ${stats.streak} 天</span><button class="btn ghost sm" data-action="go" data-route="stats">查看统计</button></div>
    </div>` });
}

// ---------- Today done ----------
function renderTodayDone() {
  const log = state.dailyLog[today()];
  const newCount = log?.newWordIds?.length || 0;
  const rs = D.getReviewSummary(state, book, today());
  return shell({ title: '今日新词完成', full: true, content: `
    <div class="done-wrap">
      <div class="done-ring">✓</div>
      <h2 style="font-size:40px;margin:0 0 8px">今日新词完成！</h2>
      <div class="muted" style="font-size:17px">今天新学 ${newCount} 个词，已经安排进复习计划</div>
      <div class="done-stats">
        <div class="done-stat"><b>${newCount}</b><span>今日新学</span></div>
        <div class="done-stat"><b>${rs.total}</b><span>待复习单词</span></div>
      </div>
      <div class="stage-actions">
        <button class="btn primary lg" style="min-width:280px" data-action="go" data-route="review-plan">去复习（${rs.total} 个词） →</button>
        <button class="btn outline lg" data-action="go" data-route="home">先回首页</button>
      </div>
    </div>` });
}

// ---------- Study session ----------
function resetStageUi() {
  ui.phonOpen = false; ui.studyFeedback = null; ui.studySub = null; ui.options = null;
  ui.read = { recording: false, audioUrl: null, feedback: null, busy: false };
  ui.writeAttempts = 0;
}
function resetForProfileChange() {
  stopSpeak();
  dictationToken++;
  ui.modal = null; ui.profileDraft = null; ui.toast = null;
  ui.dictation = null; ui.lastDictation = null; ui.lastAutoKey = null; ui.lastReviewAutoKey = null;
  ui.reviewRevealed = false; ui.reviewFeedback = null; ui.reviewSub = null; ui.reviewOptions = null; ui.reviewDoneSummary = null;
  ui.statsMonth = null; ui.selectedDay = today();
  resetStageUi();
  onboardingMode = 'daily'; onboardingCount = 10;
}
function normalizeStudy() {
  const s = state.sessions.study;
  if (!s || !s.wordIds?.length) return null;
  if (s.wordIndex == null) s.wordIndex = 0;
  while (s.wordIndex < s.wordIds.length && state.words[s.wordIds[s.wordIndex]]?.status === 'completed') s.wordIndex++;
  if (s.wordIndex >= s.wordIds.length) { state.sessions.study = null; save(); return null; }
  if (!s.step) s.step = 'learn';
  return s;
}
function startStudyWithWords(wordIds, opts = {}) {
  const ids = wordIds.filter(id => state.words[id]?.status !== 'completed');
  if (!ids.length) { toast('这些单词已经学完了'); return; }
  const first = ids[0];
  state.sessions.study = {
    wordIds: ids, wordIndex: 0, step: 'learn', dayId: opts.dayId || null,
    unitId: opts.unitId || null, attempts: { read: 0, write: 0 }, startedAt: new Date().toISOString()
  };
  D.startWord(state, first, today());
  D.setWordStep(state, first, 'learn');
  resetStageUi(); ui.lastAutoKey = null;
  save(); go('study');
}
function startOrResumeToday() {
  const s = state.sessions.study;
  if (s && s.wordIds?.some(id => state.words[id]?.status !== 'completed')) {
    if (s.wordIds[s.wordIndex] && state.words[s.wordIds[s.wordIndex]]?.status === 'completed') {
      const rest = s.wordIds.filter(id => state.words[id]?.status !== 'completed');
      if (rest.length) { s.wordIds = rest; s.wordIndex = 0; s.step = state.words[rest[0]].currentStep || 'learn'; }
    }
    save(); go('study'); return;
  }
  const tw = todayNewInfo();
  if (!tw.words.length) { toast('今天的新词已经学完了'); return; }
  startStudyWithWords(tw.words.map(w => w.wordId), tw.mode === 'daily' ? { dayId: tw.day?.id } : { unitId: tw.unit?.unitId });
}
function studyStepIndex(step) { return Math.max(0, D.STEPS.indexOf(step)); }
function goStudyStep(next) {
  const s = normalizeStudy(); if (!s) { go('today-done'); return; }
  const id = s.wordIds[s.wordIndex];
  D.setWordStep(state, id, next); s.step = next;
  resetStageUi(); ui.lastAutoKey = null; save(); render();
}
function advanceStudy() {
  const s = normalizeStudy(); if (!s) return;
  const step = s.step || 'learn';
  const idx = studyStepIndex(step);
  if (idx < D.STEPS.length - 1) { goStudyStep(D.STEPS[idx + 1]); return; }
  finishCurrentWord();
}
function finishCurrentWord() {
  const s = normalizeStudy(); if (!s) return;
  const id = s.wordIds[s.wordIndex];
  D.completeWord(state, id, book, today());
  resetStageUi(); ui.lastAutoKey = null;
  if (!state.sessions.study || s.wordIndex >= s.wordIds.length) {
    state.sessions.study = null; save(); go('today-done'); return;
  }
  const nextId = s.wordIds[s.wordIndex];
  D.startWord(state, nextId, today());
  D.setWordStep(state, nextId, 'learn');
  s.step = 'learn';
  save(); render();
}
function renderStudy() {
  const s = normalizeStudy();
  if (!s) return `<div class="app-shell"><main class="content full"></main></div>`;
  const w = wordOf(s.wordIds[s.wordIndex]);
  const step = s.step || 'learn';
  const idx = studyStepIndex(step);
  const stepbar = D.STEPS.map((st, i) => `<div class="step-dot ${i < idx ? 'done' : ''} ${i === idx ? 'active' : ''}"><span class="n">${i < idx ? '✓' : i + 1}</span><span>${D.STEP_LABELS[i]}</span></div>`).join('');
  const stage = renderStudyStage(w, step, s);
  return `<div class="app-shell"><div class="content full" style="padding-top:14px">
    <div class="study-top">
      <div class="row"><button class="round-btn" data-action="exit-study" aria-label="退出学习">←</button><div><div class="study-progress">新词 <b>${s.wordIndex + 1}</b> / ${s.wordIds.length} · ${esc(w.unitId.toUpperCase())}</div><div class="muted small">固定 7 步：学 → 读 → 义 → 拆 → 拼 → 写 → 练</div></div></div>
      <span class="pill soft">${D.STEP_LABELS[studyStepIndex(step)]}</span>
    </div>
    <div class="stepbar">${stepbar}</div>
    ${stage}
  </div></div>`;
}
function phonToggleHtml(extraClass = '') {
  const on = ui.phonOpen;
  return `<button class="phon-toggle ${on?'on':''} ${extraClass}" data-action="toggle-phon" aria-expanded="${on}">${on ? '音标 ▴' : '音标 ▾'}</button>`;
}
function phonRowHtml(w, withToggle = true, withSpeaker = true) {
  return `<div class="phon-row">
    ${withSpeaker ? `<button class="speaker-btn" data-action="speak-word" aria-label="播放单词发音">🔊</button>` : ''}
    ${withToggle ? phonToggleHtml() : ''}
    ${withToggle && ui.phonOpen ? `<span class="phon">${esc(w.phoneticUS)}</span>` : ''}
  </div>`;
}
function renderStudyStage(w, step, s) {
  const id = w.wordId;
  if (step === 'learn') {
    const blocks = (w.phonicsBlocks || []).map((b, i) => `<div class="ph-block ${i===0?'a':''}"><div class="txt">${esc(b.text)}</div><div class="rule">${esc(b.rule)}</div></div>`).join('');
    return `<div class="stage">
      <div class="stage-tag">学 · 认识这个词</div>
      <div class="word-big">${esc(w.word)}</div>
      ${phonRowHtml(w)}
      <div class="phonics-blocks">${blocks}</div>
      <div class="meaning-box"><span class="meaning">${esc(w.meaningZh)}</span></div>
      <div class="rules">${(w.phonicsBlocks || []).map(b => `<span class="rule-chip">${esc(b.text)} → ${esc(b.rule)}</span>`).join('')}</div>
      <div class="stage-actions"><button class="btn primary lg" style="min-width:240px" data-action="study-next">下一步：读 →</button></div>
    </div>`;
  }
  if (step === 'read') {
    const fb = ui.read.feedback;
    const attempts = s.attempts?.read || 0;
    const fbHtml = fb === 'pass' ? `<div class="feedback-slot ok">识别通过，可以进入下一步。</div>`
      : fb === 'fail' ? `<div class="feedback-slot bad">这次没有识别通过，再听一遍标准音，跟着读一遍（已尝试 ${attempts} 次）。</div>`
      : `<div class="feedback-slot">点麦克风跟读，再点「检测发音」。需要完成这一步才能继续。</div>`;
    return `<div class="stage" style="text-align:left">
      <div style="text-align:center"><div class="stage-tag">读 · 跟读单词</div><div class="word-big" style="font-size:52px">${esc(w.word)}</div>${phonRowHtml(w)}</div>
      <div class="read-grid">
        <div class="record-panel">
          <div class="muted small" style="margin-bottom:10px">跟着标准音读，然后录下自己</div>
          <button class="mic-btn ${ui.read.recording?'recording':''}" data-action="toggle-record" aria-label="录音">${ui.read.recording ? '■' : '🎤'}</button>
          <div class="strong">${ui.read.recording ? '正在录音…再点一次停止' : (ui.read.audioUrl ? '已录音，可以检测发音' : '点击开始录音')}</div>
          ${ui.read.audioUrl ? `<div style="margin-top:12px"><audio controls src="${esc(ui.read.audioUrl)}" style="width:100%"></audio></div>` : ''}
          ${ui.read.audioUrl ? `<div class="row" style="justify-content:center;margin-top:12px"><button class="btn primary sm" data-action="detect-read" ${ui.read.busy?'disabled':''}>${ui.read.busy?'检测中…':'检测发音'}</button></div>` : ''}
        </div>
        <div class="clip-panel">
          <div class="mini-label">标准发音与对比</div>
          <div class="row between"><span class="muted small">美式标准音 · 语速 ${rateOf().toFixed(2).replace(/0$/,'')}×</span><button class="btn outline sm" data-action="speak-word">🔊 再听一遍</button></div>
          ${fbHtml}
          ${attempts >= 3 ? `<button class="btn outline sm" data-action="skip-step">先跳过这一步</button>` : ''}
          ${fb === 'pass' ? `<button class="btn primary full" data-action="study-next">下一步：义 →</button>` : ''}
        </div>
      </div>
    </div>`;
  }
  if (step === 'meaning') {
    const key = id + ':meaning';
    if (!ui.options || ui.options.key !== key) {
      const distractors = shuffle(book.words.filter(x => x.wordId !== id && x.unitId === w.unitId).map(x => x.meaningZh));
      const pool = [...new Set([...distractors, ...shuffle(book.words.filter(x => x.wordId !== id).map(x => x.meaningZh))])].slice(0, 3);
      ui.options = { key, items: shuffle([w.meaningZh, ...pool]) };
    }
    const fb = ui.studyFeedback;
    const opts = ui.options.items.map((m, i) => {
      const isCorrect = m === w.meaningZh;
      let cls = '';
      if (fb) { if (isCorrect) cls = 'correct'; else if (fb.index === i) cls = 'wrong'; }
      return `<button class="opt ${cls}" data-action="pick-meaning" data-index="${i}"><span class="letter">${'ABCD'[i]}</span><span>${esc(m)}</span></button>`;
    }).join('');
    return `<div class="stage">
      <div class="stage-tag">义 · 选择正确中文意思</div>
      <div class="word-big" style="font-size:56px">${esc(w.word)}</div>
      ${phonRowHtml(w, true, true)}
      <div class="option-grid">${opts}</div>
      ${fb && fb.correct ? `<div class="feedback-slot ok" style="max-width:800px;margin:16px auto 0">回答正确！${esc(w.word)} = ${esc(w.meaningZh)}</div><div class="stage-actions"><button class="btn primary lg" style="min-width:240px" data-action="study-next">下一步：拆 →</button></div>` : ''}
      ${fb && !fb.correct ? `<div class="feedback-slot bad" style="max-width:800px;margin:16px auto 0">还不对，再想想；正确选项已标出，点击它继续。</div>` : ''}
      ${!fb ? `<div class="muted small" style="margin-top:16px">选择单词对应的中文意思</div>` : ''}
    </div>`;
  }
  if (step === 'split' || step === 'spell') {
    return renderBuildStage(w, step, s);
  }
  if (step === 'write') {
    return `<div class="stage">
      <div class="stage-tag">写 · 听音拼写</div>
      <div class="stage-title" style="margin-bottom:4px">听发音，在四线格里写出这个单词</div>
      <div class="audio-cue"><button class="speaker-btn" data-action="speak-word" aria-label="播放单词发音">🔊</button><span>点击喇叭可以再听一遍（界面不会显示拼写）</span></div>
      <div class="canvas-wrap"><canvas id="write-canvas"></canvas><div class="canvas-hint" id="canvas-hint">在这里手写单词</div></div>
      <div class="row" style="justify-content:center;gap:12px;margin-top:14px">
        <button class="btn outline" data-action="clear-write">清空重写</button>
        <button class="btn primary" data-action="check-write">检查</button>
      </div>
      <div id="write-feedback" style="max-width:720px;margin:14px auto 0"><div class="feedback-slot">写完后点「检查」。连续 3 次未通过可以选择先跳过。</div></div>
      <div id="write-actions" class="stage-actions"></div>
    </div>`;
  }
  if (step === 'practice') {
    return renderPracticeStage(w, 'study');
  }
  return '';
}
function renderBuildStage(w, step, s) {
  const id = w.wordId;
  const isSplit = step === 'split';
  if (!ui.studySub || ui.studySub.key !== id + ':' + step) {
    let parts;
    if (isSplit) parts = syllablesOf(w);
    else parts = cleanLetters(w.word);
    // 若只有一个片段，拆成字母，避免直接露出完整单词
    if (parts.length <= 1 && w.word.length > 1) parts = cleanLetters(w.word);
    ui.studySub = { key: id + ':' + step, type: step, parts, slots: new Array(parts.length).fill(null),
      tiles: shuffle(parts.map((p, i) => ({ p, i }))), solved: false, wrong: false };
  }
  const sub = ui.studySub;
  const slots = sub.slots.map((val, i) => val === null
    ? `<button class="slot ${isSplit?'phrase':''}" data-action="slot-click" data-index="${i}"></button>`
    : `<button class="slot filled ${sub.wrong?'bad':''} ${isSplit?'phrase':''}" data-action="slot-click" data-index="${i}">${esc(val)}</button>`).join('');
  const usedIdx = new Set(sub.slots.filter(v => v !== null).map(v => sub.tiles.find(t => t.p === v && !t._used)?.i));
  // 跟踪使用过的候选块：按槽位对应值匹配（允许重复字母时用槽位顺序）
  const remaining = [...sub.tiles];
  for (const v of sub.slots) { if (v === null) break; const k = remaining.findIndex(t => t.p === v); if (k >= 0) remaining.splice(k, 1); }
  const remainingIdx = new Set(remaining.map(t => t.i));
  const tiles = sub.tiles.map((t, idx) => `<button class="tile ${isSplit?'':'sm'}" data-action="pick-tile" data-index="${t.i}" ${remainingIdx.has(t.i)?'':'disabled'} style="${remainingIdx.has(t.i)?'':'opacity:.22'}">${esc(t.p)}</button>`).join('');
  const title = isSplit ? '拆 · 把单词按块排成正确顺序' : '拼 · 把字母排成正确顺序';
  const lead = isSplit ? '把打乱的词块排成单词（只显示词块，不显示完整单词）' : '把打乱的字母排成正确顺序（只显示字母，不显示完整单词）';
  return `<div class="stage">
    <div class="stage-tag">${isSplit ? '拆 · 词块重排' : '拼 · 字母重排'}</div>
    <div class="stage-title" style="margin-bottom:4px">${isSplit ? '听发音，把词块排成单词' : '听发音，把字母排成单词'}</div>
    <div class="phon-row">
      <button class="speaker-btn" data-action="speak-word" aria-label="播放单词发音">🔊</button>
      ${phonToggleHtml()}
      ${ui.phonOpen ? `<span class="phon">${esc(w.phoneticUS)}</span>` : ''}
    </div>
    ${!isSplit ? `<div class="muted small" style="margin-bottom:4px">点下方字母填入上方空格；点已填入的格子可以取回</div>` : ''}
    <div class="slot-row">${slots}</div>
    <div class="mini-label">${lead}</div>
    <div class="tile-row ${isSplit ? '' : 'small'}">${tiles}</div>
    ${sub.solved ? `<div class="feedback-slot ok" style="max-width:640px;margin:6px auto 0">排列正确！</div><div class="stage-actions"><button class="btn primary lg" style="min-width:240px" data-action="study-next">下一步：${isSplit ? '拼' : '写'} →</button></div>` : ''}
    <div class="stage-actions" style="margin-top:12px"><button class="btn ghost sm" data-action="build-backspace">⌫ 退格</button><button class="btn ghost sm" data-action="reset-build">重置本题</button></div>
  </div>`;
}
function renderPracticeStage(w, context) {
  const type = w.index % 2 === 0 ? 'choice' : 'cloze';
  return type === 'choice' ? renderChoiceStage(w, context) : renderClozeStage(w, context);
}
function practiceState() { return ui.studySub; }
function renderChoiceStage(w, context) {
  const isReview = context === 'review';
  const key = w.wordId + ':practice:' + context;
  const holder = isReview ? ui : ui;
  if (!ui.options || ui.options.key !== key) {
    const sameUnit = shuffle(book.words.filter(x => x.wordId !== w.wordId && x.unitId === w.unitId).map(x => x.word));
    const others = shuffle(book.words.filter(x => x.wordId !== w.wordId).map(x => x.word));
    const pool = [...new Set([...sameUnit, ...others])].slice(0, 3);
    ui.options = { key, items: shuffle([w.word, ...pool]) };
  }
  const masked = maskSentence(w.exampleSentence, w.word).replace('{{BLANK}}', '<span class="blank"></span>');
  const fb = isReview ? ui.reviewFeedback : ui.studyFeedback;
  const opts = ui.options.items.map((opt, i) => {
    const correct = opt.toLowerCase() === w.word.toLowerCase();
    let cls = '';
    if (fb) { if (correct) cls = 'correct'; else if (fb.index === i) cls = 'wrong'; }
    return `<button class="opt ${cls}" data-action="pick-choice" data-index="${i}" data-correct="${correct?1:0}"><span class="letter">${'ABCD'[i]}</span><span>${esc(opt)}</span></button>`;
  }).join('');
  return `<div class="stage">
    <div class="stage-tag">${isReview ? '复习 · 选择' : '练 · 选择题'}</div>
    <div class="stage-title" style="margin-bottom:4px">${isReview ? '选择正确的单词' : '读例句，选择正确的单词'}</div>
    <div class="audio-cue"><button class="speaker-btn" data-action="speak-sentence" aria-label="播放例句">🔊</button><span>例句：${esc(w.exampleSentence.replace(new RegExp(escapeRegExp(w.word),'ig'), '____'))}</span></div>
    <div class="sentence-card">${masked}</div>
    <div class="option-grid">${opts}</div>
    ${fb ? `<div class="feedback-slot ${fb.correct?'ok':'bad'}" style="max-width:800px;margin:16px auto 0">${fb.correct ? `回答正确！<b>${esc(w.word)}</b> = ${esc(w.meaningZh)}` : `再想想。正确答案已标出：<b>${esc(w.word)}</b>（${esc(w.meaningZh)}）`}</div>
      <div class="stage-actions"><button class="btn primary lg" style="min-width:240px" data-action="${isReview?'review-next':'practice-next'}">${isReview ? '下一个形式 →' : '下一步：完成这个单词 →'}</button></div>` : ''}
  </div>`;
}
function clozeData(w) {
  const letters = [...w.word];
  const letterIndexes = letters.map((ch, i) => /[A-Za-z]/.test(ch) ? i : -1).filter(i => i >= 0);
  const hiddenSet = new Set();
  letterIndexes.forEach((origIdx, k) => { if (letterIndexes.length <= 1) hiddenSet.add(origIdx); else if (k % 2 === 1) hiddenSet.add(origIdx); });
  if (hiddenSet.size === 0) hiddenSet.add(letterIndexes[letterIndexes.length - 1]);
  if (hiddenSet.size === letterIndexes.length && letterIndexes.length > 1) hiddenSet.delete(letterIndexes[0]);
  const missing = letters.filter((ch, i) => hiddenSet.has(i)).map(ch => ch.toLowerCase());
  const extras = shuffle([...new Set([...'aeioustrnld'])].filter(ch => !missing.includes(ch))).slice(0, 2);
  const candidates = shuffle([...missing, ...extras].map((ch, i) => ({ ch, i })));
  return { letters, hiddenSet, missing, candidates };
}
function clozeSentenceHtml(w, data, filled, solved) {
  const word = w.word;
  const re = new RegExp(escapeRegExp(word), 'i');
  let html = ''; let replaced = false;
  const boxesForWord = () => word.split('').map((ch, i) => {
    if (ch === ' ') return ' ';
    if (!data.hiddenSet.has(i)) return `<span class="cl-box fixed">${esc(ch)}</span>`;
    const k = [...data.hiddenSet].filter(x => x < i).length;
    const val = filled[k] !== undefined ? filled[k] : '';
    return `<span class="cl-box blank ${solved && val ? 'ok' : ''}">${esc(val)}</span>`;
  }).join('');
  if (re.test(w.exampleSentence)) html = esc(w.exampleSentence).replace(esc(w.word), '§§').replace(/§§/i, () => { replaced = true; return `<span class="cl-inline">${boxesForWord()}</span>`; });
  // 若因大小写或转义未匹配，则按原句分段处理
  if (!replaced) {
    const m = w.exampleSentence.match(re);
    if (m) { const idx = m.index; html = `${esc(w.exampleSentence.slice(0, idx))}<span class="cl-inline">${boxesForWord()}</span>${esc(w.exampleSentence.slice(idx + m[0].length))}`; }
    else html = `<span class="cl-inline">${boxesForWord()}</span>`;
  }
  return html;
}
function ensureClozeSub(w, key, isReview) {
  if (!ui.studySub || ui.studySub.key !== key) {
    const data = clozeData(w);
    ui.studySub = { key, type: 'cloze', data, filled: [], used: [], wrong: false, solved: false, isReview };
  }
  return ui.studySub;
}
function renderClozeStage(w, context) {
  const isReview = context === 'review';
  const key = w.wordId + ':cloze:' + context;
  const sub = ensureClozeSub(w, key, isReview);
  const sentence = clozeSentenceHtml(w, sub.data, sub.filled, sub.solved);
  const fb = isReview ? ui.reviewFeedback : ui.studyFeedback;
  const tiles = sub.data.candidates.map((c, i) => `<button class="tile sm" data-action="pick-cloze-letter" data-index="${i}" ${sub.used.includes(i)?'disabled':''} style="${sub.used.includes(i)?'opacity:.22':''}">${esc(c.ch)}</button>`).join('');
  return `<div class="stage">
    <div class="stage-tag">${isReview ? '复习 · 填空' : '练 · 填空题'}</div>
    <div class="stage-title" style="margin-bottom:4px">${isReview ? '看例句，填出空缺的字母' : '读例句，补全单词缺少的字母'}</div>
    <div class="audio-cue"><button class="speaker-btn" data-action="speak-sentence" aria-label="播放例句">🔊</button><span>例句：${esc(w.exampleSentence.replace(new RegExp(escapeRegExp(w.word),'ig'), '____'))}</span></div>
    <div class="sentence-card">${sentence}</div>
    <div class="mini-label center" style="margin-top:14px">点字母填入空格，填错可以退格</div>
    <div class="tile-row small">${tiles}</div>
    <div class="stage-actions" style="margin-top:6px"><button class="btn ghost sm" data-action="cloze-backspace">⌫ 退格</button><button class="btn ghost sm" data-action="cloze-reset">重置</button></div>
    ${fb ? `<div class="feedback-slot ${fb.correct?'ok':'bad'}" style="max-width:800px;margin:12px auto 0">${fb.correct ? `回答正确！<b>${esc(w.word)}</b> = ${esc(w.meaningZh)}` : `正确答案：<b>${esc(w.word)}</b>（${esc(w.meaningZh)}）`}</div>
      <div class="stage-actions"><button class="btn primary lg" style="min-width:240px" data-action="${isReview?'review-next':'practice-next'}">${isReview ? '下一个形式 →' : '下一步：完成这个单词 →'}</button></div>` : ''}
  </div>`;
}

// ---------- Review ----------
function normalizeReview() {
  const s = state.sessions.review;
  if (!s || !s.queue?.length) return null;
  if (s.day !== today()) { state.sessions.review = null; save(); return null; }
  if (s.wordIndex >= s.queue.length) return s;
  return s;
}
function resetReviewUi() { ui.reviewRevealed = false; ui.reviewFeedback = null; ui.reviewSub = null; ui.reviewOptions = null; ui.reviewWriteAttempts = 0; ui.lastReviewAutoKey = null; }
function renderReviewPlan() {
  const rs = D.getReviewSummary(state, book, today());
  const tw = todayNewInfo();
  const groupHtml = (key, label, cls, desc, foot) => {
    const words = rs.groups[key];
    const tags = words.slice(0, 5).map(w => `<span class="word-tag">${esc(w.word)}</span>`).join('') + (words.length > 5 ? `<span class="word-tag more">+${words.length - 5}</span>` : '');
    return `<div class="card rgroup">
      <div class="row between"><span class="pill ${cls}">${label}</span><span class="count">${words.length} 词</span></div>
      <div class="muted small" style="margin-top:6px">${desc}</div>
      <div class="word-tags">${tags || '<span class="muted small">暂无</span>'}</div>
      <div class="foot">${foot}</div>
    </div>`;
  };
  const hintNoNew = rs.counts.todayNew === 0 && rs.total > 0 && tw.words.length ? `<div class="muted small" style="margin-top:12px">提示：今天的新词还没学，学完后「今日新学」会显示在这里。</div>` : '';
  const existing = state.sessions.review && state.sessions.review.day === today() && state.sessions.review.wordIndex < state.sessions.review.queue.length;
  return shell({ title: '复习', subtitle: `${D.formatCN(today())} · 按遗忘曲线安排`, nav: 'review-plan', content: `
    <div class="card review-summary" style="flex-wrap:wrap">
      <div>
        <div class="row" style="align-items:baseline"><span class="card-title" style="font-size:20px">今天要复习</span><span class="num">${rs.total}</span><span class="muted">个词</span></div>
        <div class="group-pills" style="margin-bottom:0"><span class="pill soft">今日新学 ${rs.counts.todayNew}</span><span class="pill">今天到期 ${rs.counts.dueToday}</span><span class="pill orange">过期未复习 ${rs.counts.overdue}</span></div>
        <div class="muted small" style="margin-top:8px">每个词抽 2 种不同形式（看中文、字母排序、手写、选择、填空）</div>
      </div>
      <button class="btn primary lg" style="min-width:220px" data-action="start-review" ${rs.total ? '' : 'disabled'}>${existing ? '继续复习' : '开始复习'} →</button>
    </div>
    ${hintNoNew}
    <div class="review-groups">
      ${groupHtml('todayNew', '今日新学', 'soft', '今天刚学会，趁热复习一遍', '学完后的当天第 1 次复习')}
      ${groupHtml('dueToday', '今天到期', '', '按遗忘曲线今天该复习了', '到期当天没复习，会自动变成「过期」')}
      ${groupHtml('overdue', '过期未复习', 'orange', '前几天漏掉的，自动顺延到今天', '先清过期，再跟今天的到期')}
    </div>
    <div class="card" style="margin-top:18px">
      <div class="card-title" style="margin-bottom:8px">复习规则</div>
      <div class="muted small" style="line-height:1.9">
        · 复习顺序：今日新学 → 今天到期 → 过期未复习；每个词抽 2 种不同形式。<br>
        · 到期规则：学完当天第 1 次，之后第 1、2、4、7、15 天各 1 次，共 6 次。<br>
        · 今天没做完的词会自动变成「过期」，顺延到下一个学习日；不影响已完成的记录。
      </div>
    </div>` });
}
function startReviewSession() {
  const existing = state.sessions.review;
  if (existing && existing.day === today() && existing.wordIndex < existing.queue.length) { resetReviewUi(); save(); go('review'); return; }
  D.startReviewSession(state, book, today());
  resetReviewUi(); save(); go('review');
}
function renderReview() {
  const s = normalizeReview();
  if (!s) { go('review-plan'); return `<div class="app-shell"></div>`; }
  if (s.wordIndex >= s.queue.length) { state.sessions.review = null; save(); go('review-done'); return `<div class="app-shell"></div>`; }
  const item = s.queue[s.wordIndex];
  const w = wordOf(item.wordId);
  const form = item.forms[s.formIndex];
  const formChips = item.forms.map((f, i) => `<span class="form-chip ${item.completedForms.includes(f)?'done':''} ${i===s.formIndex?'active':''}">${i+1} · ${D.REVIEW_FORM_LABELS[f] || f}</span>`).join('');
  const body = renderReviewForm(w, form, item, s);
  return `<div class="app-shell"><div class="content full" style="padding-top:14px">
    <div class="study-top">
      <div class="row"><button class="round-btn" data-action="exit-review" aria-label="退出复习">←</button><div><div class="study-progress">复习 <b>${s.wordIndex + 1}</b> / ${s.queue.length}</div><div class="muted small">${formChips}</div></div></div>
      <span class="pill soft">形式 ${s.formIndex + 1} / 2</span>
    </div>
    ${body}
  </div></div>`;
}
function renderReviewForm(w, form, item, s) {
  if (form === 'meaning') {
    if (!ui.reviewRevealed) {
      return `<div class="stage">
        <div class="stage-tag">看中文 · 回忆英文</div>
        <div class="stage-title" style="margin-bottom:8px">看到中文意思，先在心里回忆英文</div>
        <div class="meaning-box" style="margin:18px auto"><span class="meaning" style="font-size:34px">${esc(w.meaningZh)}</span></div>
        <div class="muted small">看答案前不显示英文、不自动播放</div>
        <div class="stage-actions"><button class="btn primary lg" style="min-width:240px" data-action="review-reveal">看答案</button></div>
      </div>`;
    }
    return `<div class="stage">
      <div class="stage-tag">看中文 · 核对答案</div>
      <div class="meaning-box" style="margin:12px auto"><span class="meaning">${esc(w.meaningZh)}</span></div>
      <div class="word-big">${esc(w.word)}</div>
      <div class="phon-row"><button class="speaker-btn" data-action="speak-word" aria-label="播放单词发音">🔊</button><span class="phon">${esc(w.phoneticUS)}</span></div>
      <div class="muted small">自评只影响你自己的判断，不影响本词是否完成</div>
      <div class="stage-actions">
        <button class="btn primary lg" style="min-width:200px" data-action="review-self-eval" data-eval="good">记住了</button>
        <button class="btn outline lg" style="min-width:200px" data-action="review-self-eval" data-eval="again">没记住</button>
      </div>
    </div>`;
  }
  if (form === 'letterSort') {
    const key = w.wordId + ':reviewSort';
    if (!ui.reviewSub || ui.reviewSub.key !== key) {
      const parts = cleanLetters(w.word);
      ui.reviewSub = { key, type: 'letterSort', parts, slots: new Array(parts.length).fill(null), tiles: shuffle(parts.map((p, i) => ({ p, i }))), solved: false };
    }
    const sub = ui.reviewSub;
    return `<div class="stage">
      <div class="stage-tag">字母排序 · 听音重排</div>
      <div class="stage-title" style="margin-bottom:4px">听发音，把字母排成正确的顺序</div>
      <div class="audio-cue"><button class="speaker-btn" data-action="speak-word" aria-label="播放单词发音">🔊</button><span>点击喇叭可以再听一遍（界面不会显示拼写）</span></div>
      <div class="muted small" style="margin-bottom:4px">点下方字母填入上方空格；点已填入的格子可以取回</div>
      <div class="slot-row">${sub.slots.map((v,i)=>v===null?`<button class="slot" data-action="review-slot-click" data-index="${i}"></button>`:`<button class="slot filled" data-action="review-slot-click" data-index="${i}">${esc(v)}</button>`).join('')}</div>
      <div class="tile-row small">${reviewTilesHtml(sub)}</div>
      ${sub.solved ? `<div class="feedback-slot ok" style="max-width:640px;margin:6px auto 0">排列正确！</div><div class="stage-actions"><button class="btn primary lg" style="min-width:240px" data-action="review-next">下一个形式 →</button></div>` : `<div class="stage-actions" style="margin-top:12px"><button class="btn ghost sm" data-action="review-reset-build">重置本题</button></div>`}
    </div>`;
  }
  if (form === 'handwriting') {
    return `<div class="stage">
      <div class="stage-tag">手写 · 听音默写</div>
      <div class="stage-title" style="margin-bottom:4px">听发音，在四线格里写出这个单词</div>
      <div class="audio-cue"><button class="speaker-btn" data-action="speak-word" aria-label="播放单词发音">🔊</button><span>点击喇叭可以再听一遍（界面不会显示拼写）</span></div>
      <div class="canvas-wrap"><canvas id="review-write-canvas"></canvas><div class="canvas-hint" id="review-canvas-hint">在这里手写单词</div></div>
      <div class="row" style="justify-content:center;gap:12px;margin-top:14px">
        <button class="btn outline" data-action="review-clear-write">清空重写</button>
        <button class="btn primary" data-action="review-check-write">检查</button>
      </div>
      <div id="review-write-feedback" style="max-width:720px;margin:14px auto 0"><div class="feedback-slot">写完后点「检查」。连续 3 次未通过可以选择先跳过。</div></div>
      <div id="review-write-actions" class="stage-actions"></div>
    </div>`;
  }
  if (form === 'choice') {
    return renderChoiceStage(w, 'review');
  }
  if (form === 'cloze') {
    return `<div class="stage">${renderClozeStage(w, 'review')}</div>`;
  }
  return `<div class="stage"><div class="empty">未知复习形式：${esc(form)}</div></div>`;
}
function reviewTilesHtml(sub) {
  const remaining = [...sub.tiles];
  for (const v of sub.slots) { if (v === null) break; const k = remaining.findIndex(t => t.p === v); if (k >= 0) remaining.splice(k, 1); }
  const remainingIdx = new Set(remaining.map(t => t.i));
  return sub.tiles.map(t => `<button class="tile sm" data-action="review-pick-tile" data-index="${t.i}" ${remainingIdx.has(t.i)?'':'disabled'} style="${remainingIdx.has(t.i)?'':'opacity:.22'}">${esc(t.p)}</button>`).join('');
}
function completeCurrentReviewForm() {
  const s = normalizeReview(); if (!s) { go('review-plan'); return; }
  const item = s.queue[s.wordIndex]; if (!item) { go('review-done'); return; }
  const res = D.completeReviewForm(state, item.wordId, today());
  resetReviewUi();
  if (res.allDone) {
    state.sessions.review = null;
    const log = state.dailyLog[today()];
    ui.reviewDoneSummary = { total: log?.reviewWordIds?.length || s.queue.length, queueSize: s.queue.length };
    save(); go('review-done'); return;
  }
  save(); render();
}
function renderReviewDone() {
  const log = state.dailyLog[today()];
  const total = ui.reviewDoneSummary?.total ?? (log?.reviewWordIds?.length || 0);
  return shell({ title: '复习完成', full: true, content: `
    <div class="done-wrap">
      <div class="done-ring">✓</div>
      <h2 style="font-size:40px;margin:0 0 8px">今日复习完成！</h2>
      <div class="muted" style="font-size:17px">今天共复习 ${total} 个词，每个词完成了 2 种形式</div>
      <div class="done-stats">
        <div class="done-stat"><b>${total}</b><span>今日复习词数</span></div>
        <div class="done-stat"><b>${total * 2}</b><span>完成形式数</span></div>
      </div>
      <div class="stage-actions">
        <button class="btn primary lg" style="min-width:260px" data-action="go" data-route="home">回首页</button>
        <button class="btn outline lg" data-action="go" data-route="dictation">去听写 / 跟读</button>
      </div>
    </div>` });
}

// ---------- Dictation ----------
function getDictationSourceWords(source, unitId) {
  const log = state.dailyLog[today()] || { newWordIds: [], reviewWordIds: [] };
  if (source === 'todayNew') return (log.newWordIds || []).map(wordOf).filter(Boolean);
  if (source === 'todayReview') return (log.reviewWordIds || []).map(wordOf).filter(Boolean);
  if (source === 'unit') {
    const uid = [unitId, state.dictation.lastUnitId, state.plan.currentUnitId].find(id => D.unitById(book, id)) || book.units[0].id;
    return D.unitWords(book, uid);
  }
  return [];
}
function renderDictationSetup() {
  const cfg = state.dictation;
  const source = cfg.lastSource || 'todayNew';
  const unitId = [cfg.lastUnitId, state.plan.currentUnitId].find(id => D.unitById(book, id)) || book.units[0].id;
  const words = getDictationSourceWords(source, unitId);
  const sources = [
    ['todayNew', '今日新词', `${state.dailyLog[today()]?.newWordIds?.length || 0} 个词`, (state.dailyLog[today()]?.newWordIds?.length || 0) === 0],
    ['todayReview', '今日复习', `${state.dailyLog[today()]?.reviewWordIds?.length || 0} 个词`, (state.dailyLog[today()]?.reviewWordIds?.length || 0) === 0],
    ['unit', '按单元', `Unit ${D.unitById(book, unitId)?.order || 1} · ${D.unitWords(book, unitId).length} 个词`, false]
  ];
  const mode = cfg.lastMode === 'follow' ? 'follow' : 'dictation';
  const repeat = cfg.lastRepeatCount || 2;
  const interval = cfg.lastIntervalSeconds || 5;
  return shell({ title: '听写 / 跟读', subtitle: '不评分、不录音、不计入学习日历，纯练习工具', nav: 'dictation', content: `
    <div class="grid2" style="align-items:start">
      <div class="card">
        <div class="card-h"><span class="card-title">1. 选择单词来源</span><span class="pill">${words.length} 个词</span></div>
        <div class="source-grid">
          ${sources.map(([key,label,desc,disabled]) => `<button class="source-card ${source===key?'active':''} ${disabled?'disabled':''}" data-action="dict-source" data-source="${key}" ${disabled?'disabled':''}>
            <div class="st">${label}</div><div class="sd">${esc(desc)}</div>
          </button>`).join('')}
        </div>
        ${source === 'unit' ? `<div class="row" style="margin-top:14px"><span class="muted small">选择单元</span><select class="select grow" id="dict-unit-select">${book.units.map(u => `<option value="${u.id}" ${u.id===unitId?'selected':''}>Unit ${u.order} · ${esc(u.title)}</option>`).join('')}</select></div>` : ''}
        ${words.length === 0 ? `<div class="muted small" style="margin-top:12px;background:#FFF7E8;border-radius:12px;padding:10px 12px">这个来源今天还没有单词。可以先学新词，或切换到「按单元」。</div>` : ''}
        <div class="divider"></div>
        <div class="mini-label">单词预览</div>
        <div class="word-tags">${words.slice(0, 8).map(w => `<span class="word-tag">${esc(w.word)}</span>`).join('')}${words.length > 8 ? `<span class="word-tag more">+${words.length - 8}</span>` : ''}${!words.length ? '<span class="muted small">暂无</span>' : ''}</div>
      </div>
      <div class="card">
        <div class="card-h"><span class="card-title">2. 设置</span><span class="pill soft">美式标准音</span></div>
        <div class="setting-row"><div><div class="strong">模式</div><div class="muted small">听写：听音写在本子上；跟读：听音跟读</div></div><div class="seg"><button class="${mode==='dictation'?'active':''}" data-action="dict-mode" data-mode="dictation">听写</button><button class="${mode==='follow'?'active':''}" data-action="dict-mode" data-mode="follow">跟读</button></div></div>
        <div class="setting-row"><div><div class="strong">每个词读几遍</div><div class="muted small">1–5 遍，记住上次设置</div></div><div class="stepper"><button data-action="dict-repeat" data-delta="-1">−</button><span class="val" id="dict-repeat-val" style="font-size:22px">${repeat}</span><button data-action="dict-repeat" data-delta="1">＋</button></div></div>
        <div class="setting-row"><div><div class="strong">每遍之间间隔</div><div class="muted small">1–30 秒，记住上次设置</div></div><div class="stepper"><button data-action="dict-interval" data-delta="-1">−</button><span class="val" id="dict-interval-val" style="font-size:22px">${interval} 秒</span><button data-action="dict-interval" data-delta="1">＋</button></div></div>
        <div class="muted small" style="margin-top:12px">播放页不会显示任何拼写、音标或中文。</div>
        <button class="btn primary lg full" style="margin-top:16px" data-action="dict-start" ${words.length ? '' : 'disabled'}>${mode === 'dictation' ? '开始听写' : '开始跟读'} →</button>
      </div>
    </div>
    <div class="card" style="margin-top:18px">
      <div class="card-title" style="margin-bottom:8px">播放节奏</div>
      <div class="muted small" style="line-height:1.9">读一遍 → 间隔（听写 / 跟读）→ 读下一遍……读满设定遍数 → 停间隔 → 下一个词。<br>听写 / 跟读不评分、不录音，也不计入学习日历和连续天数。</div>
    </div>` });
}
function renderDictationPlay() {
  const d = ui.dictation;
  if (!d) { go('dictation'); return `<div class="app-shell"></div>`; }
  const w = d.words[0];
  return `<div class="app-shell"><div class="content full" style="padding-top:14px">
    <div class="study-top"><button class="round-btn" data-action="dict-exit" aria-label="退出听写">←</button><span class="pill soft">${d.mode === 'follow' ? '跟读' : '听写'} · ${d.source === 'unit' ? '按单元' : d.source === 'todayNew' ? '今日新词' : '今日复习'}</span></div>
    <div class="play-screen">
      <div class="idx" id="play-index">第 1 / ${d.words.length} 词</div>
      <div class="status" id="play-status">正在播放…</div>
      <div class="countdown" id="play-countdown">—</div>
      <div class="progress"><i id="play-progress" style="width:0%"></i></div>
      <div class="muted" id="play-detail">每个词读 ${d.repeat} 遍 · 间隔 ${d.interval} 秒</div>
      <div class="play-actions">
        <button class="btn outline" data-action="dict-prev">← 上一词</button>
        <button class="btn primary lg" style="min-width:170px" data-action="dict-pause" id="dict-pause-btn">暂停</button>
        <button class="btn outline" data-action="dict-next">下一词 →</button>
      </div>
      <div class="muted small" style="margin-top:18px">播放页不显示拼写、音标和中文</div>
    </div>
  </div></div>`;
}

function dictationSourceLabel(last) {
  if (!last) return '';
  if (last.source === 'todayNew') return '今日新词';
  if (last.source === 'todayReview') return '今日复习';
  return '按单元';
}
function renderDictationDone() {
  const last = ui.lastDictation;
  if (!last) return shell({ title: '听写完成', full: true, content: `<div class="done-wrap"><div class="empty">还没有本次听写记录</div><button class="btn primary" data-action="go" data-route="dictation">去听写设置</button></div>` });
  return shell({ title: last.mode === 'follow' ? '跟读完成' : '听写完成', full: true, content: `
    <div class="done-wrap">
      <div class="done-ring">✓</div>
      <h2 style="font-size:40px;margin:0 0 8px">${last.mode === 'follow' ? '跟读完成！' : '听写完成！'}</h2>
      <div class="muted" style="font-size:17px">来源：${esc(dictationSourceLabel(last))} · 本次共 ${last.words.length} 个词 · 每个词 ${last.repeat} 遍 · 间隔 ${last.interval} 秒</div>
      <div class="done-stats"><div class="done-stat"><b>${last.words.length}</b><span>本次单词数</span></div><div class="done-stat"><b>${last.mode === 'follow' ? '跟读' : '听写'}</b><span>练习模式</span></div></div>
      <div class="stage-actions">
        <button class="btn primary lg" style="min-width:280px" data-action="dict-check">检查${last.mode === 'follow' ? '跟读' : '听写'}的单词</button>
        <button class="btn outline lg" data-action="dict-replay">再听一遍</button>
        <button class="btn outline lg" data-action="go" data-route="dictation">换一组</button>
        <button class="btn outline lg" data-action="go" data-route="home">回首页</button>
      </div>
      <div class="muted small" style="margin-top:18px">检查只用于核对，不判分、不改结果、不计入统计</div>
    </div>` });
}
function renderDictationCheck() {
  const last = ui.lastDictation;
  if (!last) return shell({ title: '检查听写单词', full: true, content: `<div class="done-wrap"><div class="empty">还没有本次听写记录</div><button class="btn primary" data-action="go" data-route="dictation">去听写设置</button></div>` });
  const items = last.words.map((w, i) => `<div class="check-item">
    <span class="check-no">${String(i + 1).padStart(2, '0')}</span>
    <div style="flex:1;text-align:left"><div class="check-word">${esc(w.word)}</div><div class="check-phon">${esc(w.phoneticUS)} · ${esc(w.meaningZh)}</div></div>
    <button class="check-play" data-action="speak-check-word" data-word-id="${w.wordId}" aria-label="播放 ${esc(w.word)}">🔊</button>
  </div>`).join('');
  return shell({ title: '检查听写单词', subtitle: '对照本子核对拼写，点击喇叭可重听', full: true, content: `
    <div class="row between wrap" style="margin-bottom:14px"><span class="pill soft">共 ${last.words.length} 个词 · 只核对不判分 · 来源：${esc(dictationSourceLabel(last))}</span><div class="row wrap"><button class="btn outline sm" data-action="go" data-route="dictation/done">← 返回完成页</button><button class="btn outline sm" data-action="dict-replay">再听一遍</button><button class="btn outline sm" data-action="go" data-route="home">回首页</button><button class="btn primary sm" data-action="go" data-route="dictation">换一组</button></div></div>
    <div class="check-grid">${items}</div>` });
}

// ---------- Me: plan / stats / settings ----------
function meTabs(active) {
  return `<div class="row" style="margin-bottom:16px;gap:10px"><button class="btn ${active==='plan'?'primary':'outline'} sm" data-action="go" data-route="plan-daily">计划</button><button class="btn ${active==='stats'?'primary':'outline'} sm" data-action="go" data-route="stats">统计</button><button class="btn ${active==='settings'?'primary':'outline'} sm" data-action="go" data-route="settings">设置</button></div>`;
}
function profileCardHtml() {
  P.ensureProfiles(state);
  const prof = state.profiles;
  const active = P.activeProfile(state);
  const chips = prof.items.map((it, idx) => {
    const isActive = it.id === prof.activeId;
    const b = getBook(it.bookId);
    const done = P.profileProgress(state, it).done;
    const status = isActive && !state.plan.onboardingDone ? '待设置计划' : `已学 ${done} / ${b.words.length} 词`;
    const initial = (it.name || '学').trim().slice(0, 1).toUpperCase();
    return `<div class="profile-item ${isActive ? 'active' : ''}">
      <button class="profile-chip" data-action="switch-profile" data-profile-id="${esc(it.id)}" aria-pressed="${isActive}">
        <span class="profile-avatar tone-${idx % 4}">${esc(initial)}</span>
        <span class="profile-meta">
          <span class="profile-name">${esc(it.name)}${isActive ? '<em class="profile-now">当前</em>' : ''}</span>
          <span class="profile-book">${esc(shortBookTitle(b))} · ${esc(status)}</span>
        </span>
      </button>
      ${isActive ? `<button class="profile-rename" data-action="rename-profile" aria-label="修改档案名称" title="修改名字">✎</button>` : ''}
    </div>`;
  }).join('');
  return `<div class="card profile-card" id="profile-card">
    <div class="profile-head">
      <div><div class="card-title">学习档案</div><div class="muted small">同一个账号，可为不同孩子分别保存单词本、学习计划与复习记录</div></div>
      <button class="btn outline sm" data-action="open-add-profile">＋ 添加孩子</button>
    </div>
    <div class="profile-strip">${chips}</div>
    <div class="profile-tip">当前使用：<b>${esc(active?.name || '学员 1')}</b> · ${esc(book.title)}</div>
  </div>`;
}
function renderPlanDaily() {
  const plan = state.plan;
  const mode = plan.mode;
  const modeSeg = `<div class="seg"><button class="${mode==='daily'?'active':''}" data-action="plan-mode" data-mode="daily">计划学</button><button class="${mode==='unit'?'active':''}" data-action="plan-mode" data-mode="unit">单元学</button></div>`;
  let body;
  if (mode === 'daily') {
    const list = plan.days.map(d => {
      const done = d.wordIds.filter(id => state.words[id]?.status === 'completed').length;
      const total = d.wordIds.length;
      const pillCls = d.status === 'completed' ? 'green' : d.status === 'inProgress' ? 'soft' : '';
      const pillText = d.status === 'completed' ? `已完成 · ${done}/${total}` : d.status === 'inProgress' ? `学习中 · ${done}/${total}` : `未开始 · ${total} 词`;
      const extra = d.status === 'completed' && d.completedDate ? `完成于 ${D.formatShortCN(d.completedDate)}` : `${D.formatShortCN(d.plannedDate)} · 未完成会自动顺延`;
      return `<button class="day-card ${d.status === 'completed' ? 'completed' : ''} ${d.status === 'inProgress' ? 'active' : ''}" data-action="open-day" data-day-id="${d.id}">
        <div><div class="dn">DAY ${d.index}</div><div class="dd">${D.formatShortCN(d.plannedDate)} · ${done}/${total}${d.status==='completed'&&d.completedDate?` · 完成于 ${D.formatShortCN(d.completedDate)}`:''}</div></div>
        <span class="pill ${pillCls}">${pillText}</span>
      </button>`;
    }).join('');
    body = `<div class="card">
      <div class="card-h"><span class="card-title">每日新词数</span><span class="muted small">只重排未开始的 DAY，保留已完成/进行中的进度</span></div>
      <div class="row between wrap"><div><div class="strong" style="font-size:24px">每天 ${plan.dailyNewCount} 个新词</div><div class="muted small">修改后会从今天起重新安排未开始的 DAY</div></div><div class="stepper"><button data-action="plan-count" data-delta="-1">−</button><span class="val">${plan.dailyNewCount}</span><button data-action="plan-count" data-delta="1">＋</button></div></div>
      <div class="divider"></div>
      <div class="muted small">共 ${plan.days.length} 个 DAY · 已学 ${Object.values(state.words).filter(w=>w.status==='completed').length} / ${book.words.length} 词</div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="card-h"><span class="card-title">学习计划</span><span class="pill soft">计划学</span></div>
      <div class="muted small" style="margin-bottom:12px">到当天没学完的 DAY 会自动顺延到下一个学习日；完成的 DAY 会显示实际完成日期。</div>
      <div class="day-list">${list}</div>
    </div>`;
  } else {
    const list = book.units.map(u => {
      const p = D.unitProgress(book, state, u.id);
      const active = state.plan.currentUnitId === u.id;
      return `<button class="unit-card ${active?'active':''}" data-action="open-unit" data-unit-id="${u.id}">
        <div><div class="ut">Unit ${u.order} · ${esc(u.title)}</div><div class="us">${p.done} / ${p.total} 词已学${p.remaining===0?' · 已完成':` · 剩余 ${p.remaining} 词`}</div></div>
        <span class="pill ${p.remaining===0?'green':active?'soft':''}">${p.remaining===0?'✓ 已学完':active?'当前单元':'开始学习 →'}</span>
      </button>`;
    }).join('');
    body = `<div class="card">
      <div class="card-h"><span class="card-title">单元列表</span><span class="pill soft">可乱序选择</span></div>
      <div class="muted small" style="margin-bottom:12px">按教材单元学习，每天不限制新词数；切换学习方式不会清空任何进度。</div>
      ${list}
    </div>`;
  }
  return shell({ title: '我的', subtitle: '学习计划、统计与设置', nav: 'plan-daily', content: `${meTabs('plan')}
    ${profileCardHtml()}
    <div class="card" style="margin-bottom:16px"><div class="row between wrap"><div><div class="card-title">学习方式</div><div class="muted small" style="margin-top:4px">计划学按天分配；单元学按教材单元推进；两者共用同一份学习进度</div></div>${modeSeg}</div></div>
    ${body}` });
}
function renderStats() {
  const t = today(); const td = D.parseDate(t);
  if (!ui.statsMonth) ui.statsMonth = { year: td.getFullYear(), month: td.getMonth() };
  const { year, month } = ui.statsMonth;
  const stats = D.calculateStats(state, t);
  const cells = D.monthDays(year, month);
  const grid = ['日','一','二','三','四','五','六'].map(d => `<div class="cal-dow">${d}</div>`).join('') +
    cells.map(c => {
      if (!c) return `<div class="cal-cell empty"></div>`;
      const counts = D.getDailyCounts(state, c.key);
      const effective = counts.newCount > 0 || counts.reviewCount > 0;
      return `<button class="cal-cell ${effective?'has':''} ${c.key===ui.selectedDay?'selected':''} ${c.key===t?'today':''}" data-action="select-day" data-date="${c.key}"><span>${c.day}</span>${effective?`<span class="dot"></span>`:''}</button>`;
    }).join('');
  const sel = ui.selectedDay; const sc = D.getDailyCounts(state, sel);
  const selLog = state.dailyLog[sel];
  const words = selLog ? [...new Set([...(selLog.newWordIds||[]), ...(selLog.reviewWordIds||[])])].map(wordOf).filter(Boolean) : [];
  const monthLabel = `${year}年${month + 1}月`;
  const isCurrentMonth = year === td.getFullYear() && month === td.getMonth();
  return shell({ title: '我的', subtitle: '学习统计', nav: 'plan-daily', content: `${meTabs('stats')}
    ${profileCardHtml()}
    <div class="stat-cards">
      <div class="stat-card"><div class="label">今日新学</div><div class="num">${stats.todayNew}<small>词</small></div></div>
      <div class="stat-card"><div class="label">今日复习</div><div class="num">${stats.todayReview}<small>词</small></div></div>
      <div class="stat-card"><div class="label">连续学习</div><div class="num">${stats.streak}<small>天</small></div></div>
    </div>
    <div class="cal-layout">
      <div class="card">
        <div class="cal-head"><button class="btn sm outline" data-action="cal-prev">‹</button><span class="card-title">${monthLabel}</span><button class="btn sm outline" data-action="cal-next">›</button></div>
        <div class="cal-grid">${grid}</div>
        <div class="muted small" style="margin-top:12px">蓝色标记 = 有效学习日（新学 ≥ 1 或复习 ≥ 1）；同一天同一词新学与复习各计 1 次。</div>
      </div>
      <div class="cal-detail">
        <div class="card-h"><span class="card-title">${D.formatCN(sel)}</span>${sel === t ? '<span class="pill soft">今天</span>' : ''}</div>
        <div class="row" style="gap:10px;margin:10px 0 14px"><span class="pill soft">新学 ${D.getDailyCounts(state, sel).newCount}</span><span class="pill">复习 ${D.getDailyCounts(state, sel).reviewCount}</span>${(sc.newCount||sc.reviewCount)?'<span class="pill green">有效学习日</span>':''}</div>
        <div class="mini-label">当天学过的词</div>
        <div class="word-tags">${words.length ? words.slice(0,12).map(w=>`<span class="word-tag">${esc(w.word)}</span>`).join('') + (words.length>12?`<span class="word-tag more">+${words.length-12}</span>`:'') : '<span class="muted small">当天没有学习记录</span>'}</div>
      </div>
    </div>
    <div class="card" style="margin-top:16px"><div class="row between wrap"><span class="card-title">累计</span><span class="muted">累计新学 ${stats.totalNew} 词 · 累计复习 ${stats.totalReview} 词</span></div></div>` });
}
function renderSettings() {
  const s = state.settings;
  const backups = S.getBackups(localStorage);
  const lastBackup = backups[0]?.createdAt ? new Date(backups[0].createdAt).toLocaleString('zh-CN', { hour12: false }) : '暂无';
  return shell({ title: '我的', subtitle: '设置', nav: 'plan-daily', content: `${meTabs('settings')}
    ${profileCardHtml()}
    <div class="set-block">
      <h3>发音</h3>
      <div class="setting-row"><div><div class="strong">发音口音</div><div class="muted small">V1 固定使用美式标准音（不可切换）</div></div><span class="pill soft">美式标准音</span></div>
      <div class="setting-row" style="align-items:flex-start"><div style="flex:0 0 170px"><div class="strong">语速</div><div class="muted small">0.5× – 1.25×，全局生效</div></div><div style="flex:1"><div class="slider-row"><input type="range" id="speech-rate" min="0.5" max="1.25" step="0.05" value="${s.speechRate}"><span class="slider-val" id="speech-rate-val">${Number(s.speechRate).toFixed(2)}×</span></div><button class="btn outline sm" data-action="test-voice" style="margin-top:8px">🔊 试听 holiday</button></div></div>
      <div class="setting-row"><div><div class="strong">进入阶段自动发音</div><div class="muted small">进入学新词/复习阶段时自动读一遍；V1 固定开启</div></div><span class="pill green">固定开启</span></div>
    </div>
    <div class="set-block" id="backup-block">
      <h3>数据与备份</h3>
      <div class="setting-row"><div><div class="strong">自动备份</div><div class="muted small">每次数据变化自动保留最近 7 份快照；最近备份：${esc(lastBackup)}</div></div><span class="pill green">已开启 · ${backups.length} 份</span></div>
      <div class="backup-actions">
        <button class="btn primary" data-action="export-data">导出备份（JSON）</button>
        <button class="btn outline" data-action="open-restore">从备份恢复</button>
        <button class="btn outline" data-action="trigger-import">导入备份文件</button>
        <input type="file" id="import-file" accept=".json,application/json" style="display:none">
      </div>
      <div class="muted small" style="margin-top:10px">所有数据（含全部学习档案）保存在本机浏览器（离线可用）。换设备或清理浏览器前，请先导出备份文件；导入会替换当前全部数据。</div>
    </div>
    <div class="muted small center">每日单词 PWA · 数据文件随应用离线缓存，无需登录、不上传服务器</div>` });
}

// ---------- Modal / Toast ----------
function showModal({ title, bodyHtml = '', confirmText = '确认', cancelText = '取消', onConfirm = null, onCancel = null, hideCancel = false }) {
  ui.modal = { title, bodyHtml, confirmText, cancelText, onConfirm, onCancel, hideCancel };
  renderOverlay();
}
function closeModal() { ui.modal = null; renderOverlay(); }
function renderOverlay() {
  let html = '';
  if (ui.modal) {
    const m = ui.modal;
    html += `<div class="overlay" id="modal-overlay"><div class="modal" role="dialog" aria-modal="true">
      <h3>${esc(m.title)}</h3>
      <div class="mbody">${m.bodyHtml || ''}</div>
      <div class="mactions">
        ${!m.hideCancel ? `<button class="btn outline" data-action="modal-cancel">${esc(m.cancelText)}</button>` : ''}
        ${m.onConfirm ? `<button class="btn primary" data-action="modal-confirm">${esc(m.confirmText)}</button>` : `<button class="btn primary" data-action="modal-cancel">关闭</button>`}
      </div>
    </div></div>`;
  }
  if (ui.toast) html += `<div class="toast" role="status">${esc(ui.toast)}</div>`;
  overlayRoot.innerHTML = html;
}

// ---------- Dictation engine ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
function timeScale() { const v = typeof window !== 'undefined' ? Number(window.__TEST_TIME_SCALE__) : 1; return v > 0 ? v : 1; }
function updatePlayDom(phase = null, countdown = null) {
  const d = ui.dictation; if (!d) return;
  if (phase) d.phase = phase;
  const idxEl = document.getElementById('play-index');
  const statusEl = document.getElementById('play-status');
  const cdEl = document.getElementById('play-countdown');
  const detailEl = document.getElementById('play-detail');
  const progEl = document.getElementById('play-progress');
  const pauseBtn = document.getElementById('dict-pause-btn');
  if (idxEl) idxEl.textContent = `第 ${Math.min(d.index + 1, d.words.length)} / ${d.words.length} 词`;
  if (progEl) progEl.style.width = `${d.words.length ? Math.round(((d.index + (d.repeatIndex / Math.max(1, d.repeat))) / d.words.length) * 100) : 0}%`;
  if (pauseBtn) pauseBtn.textContent = d.paused ? '继续' : '暂停';
  if (detailEl) detailEl.textContent = `正在读第 ${Math.min(d.repeatIndex + 1, d.repeat)} / ${d.repeat} 遍 · 间隔 ${d.interval} 秒`;
  if (d.paused) {
    if (statusEl) statusEl.textContent = '已暂停';
    if (cdEl) cdEl.textContent = d.remainingSeconds != null ? `${d.remainingSeconds} 秒` : '已暂停';
    return;
  }
  if (d.phase === 'speaking') {
    if (statusEl) statusEl.textContent = d.mode === 'follow' ? '正在播放标准音…' : '正在播放…';
    if (cdEl) cdEl.textContent = '…';
  } else if (d.phase === 'follow') {
    if (statusEl) statusEl.textContent = '跟读中 · 轮到你读';
    if (cdEl) cdEl.textContent = `${countdown ?? d.interval} 秒`;
  } else {
    if (statusEl) statusEl.textContent = d.mode === 'follow' ? '跟读间隔 · 准备下一遍' : '间隔时间 · 准备下一遍';
    if (cdEl) cdEl.textContent = `${countdown ?? d.interval} 秒`;
  }
}
async function runDictationLoop(token) {
  const d = ui.dictation; if (!d) return;
  while (ui.dictation && token === dictationToken && d.index < d.words.length) {
    if (d.paused) { updatePlayDom(); await sleep(50); continue; }
    const w = d.words[d.index];
    updatePlayDom('speaking', null);
    await speak(w.word, rateOf());
    if (token !== dictationToken || !ui.dictation) return;
    const scale = timeScale();
    let remaining = Math.max(0, Math.round(d.interval * 1000 * scale));
    const waitPhase = d.mode === 'follow' ? 'follow' : 'waiting';
    while (remaining > 0) {
      if (token !== dictationToken || !ui.dictation) return;
      const secs = Math.max(1, Math.ceil(remaining / 1000 / scale));
      d.remainingSeconds = secs;
      if (d.paused) { updatePlayDom(); await sleep(50); continue; }
      updatePlayDom(waitPhase, secs);
      const step = Math.min(80, remaining);
      await sleep(Math.max(4, step));
      remaining -= step;
    }
    if (token !== dictationToken || !ui.dictation) return;
    while (d.paused) {
      if (token !== dictationToken || !ui.dictation) return;
      await sleep(50);
    }
    if (d.repeatIndex + 1 < d.repeat) d.repeatIndex += 1;
    else { d.index += 1; d.repeatIndex = 0; }
    updatePlayDom(d.phase || 'waiting', d.interval);
  }
  if (token === dictationToken && ui.dictation && d.index >= d.words.length) finishDictation();
}
function finishDictation() {
  const d = ui.dictation; if (!d) return;
  ui.lastDictation = { words: [...d.words], source: d.source, mode: d.mode, repeat: d.repeat, interval: d.interval, finishedAt: new Date().toISOString() };
  ui.dictation = null;
  stopSpeak();
  go('dictation/done');
}
function replayLastDictation() {
  const last = ui.lastDictation; if (!last) { go('dictation'); return; }
  ui.dictation = { words: [...last.words], source: last.source, mode: last.mode, repeat: last.repeat, interval: last.interval, index: 0, repeatIndex: 0, paused: false, phase: 'speaking' };
  go('dictation/play');
}

// ---------- Handwriting & study actions ----------
function ensureDictationState() {
  if (!state.dictation) state.dictation = { lastSource: 'todayNew', lastMode: 'dictation', lastRepeatCount: 2, lastIntervalSeconds: 5, lastUnitId: null };
}
function currentStudyWord() { const s = state.sessions.study; return s && s.wordIds?.[s.wordIndex] ? wordOf(s.wordIds[s.wordIndex]) : null; }
function currentReviewWord() { const s = state.sessions.review; return s && s.queue?.[s.wordIndex] ? wordOf(s.queue[s.wordIndex].wordId) : null; }
function currentWord() { return currentRoute() === 'review' ? currentReviewWord() : currentStudyWord(); }
function speakCurrentWord() { const w = currentWord(); if (w) speak(w.word, rateOf()); }
function canAdvanceStudy() {
  const s = state.sessions.study; if (!s) return false;
  const step = s.step;
  if (step === 'learn') return true;
  if (step === 'read') return ui.read.feedback === 'pass';
  if (step === 'meaning') return !!ui.studyFeedback?.correct;
  if (step === 'split' || step === 'spell') return !!ui.studySub?.solved;
  if (step === 'write') return ui.studyFeedback === 'pass';
  if (step === 'practice') return !!ui.studyFeedback;
  return false;
}
function pickTileInto(sub, index, parts, slotClass) {
  if (!sub || sub.solved) return;
  const tile = sub.tiles.find(t => t.i === index);
  if (!tile) return;
  // 检查该 tile 是否还在候选区：按值匹配尚未填写的
  const usedCount = sub.slots.filter(v => v !== null).length;
  const remaining = [...sub.tiles];
  for (let k = 0; k < usedCount; k++) { const p = sub.slots[k]; const pos = remaining.findIndex(t => t.p === p); if (pos >= 0) remaining.splice(pos, 1); }
  if (!remaining.some(t => t.i === index)) return;
  const slotIdx = sub.slots.findIndex(v => v === null);
  if (slotIdx < 0) return;
  sub.slots[slotIdx] = tile.p;
  sub.wrong = false;
  if (sub.slots.every(v => v !== null)) {
    if (sub.slots.join('') === parts.join('')) sub.solved = true;
    else sub.wrong = true;
  }
}
function removeSlotAt(sub, index, parts) {
  if (!sub || sub.solved) return;
  if (sub.slots[index] === null) return;
  const vals = sub.slots.filter((v, i) => v !== null && i !== index);
  sub.slots = [...vals, ...new Array(sub.slots.length - vals.length).fill(null)];
  sub.wrong = false;
}
function writeFeedbackDom(prefix, result, attempts) {
  const fbId = prefix ? `${prefix}-write-feedback` : 'write-feedback';
  const actId = prefix ? `${prefix}-write-actions` : 'write-actions';
  const fbEl = document.getElementById(fbId);
  const actEl = document.getElementById(actId);
  if (!fbEl || !actEl) return;
  if (result === 'pass') {
    fbEl.innerHTML = `<div class="feedback-slot ok">书写通过，可以进入下一步。</div>`;
    actEl.innerHTML = `<button class="btn primary lg" style="min-width:240px" data-action="${prefix === 'review' ? 'review-next' : 'study-next'}">${prefix === 'review' ? '下一个形式 →' : '下一步：练 →'}</button>`;
  } else if (result === 'empty') {
    fbEl.innerHTML = `<div class="feedback-slot">还没有写内容，先在四线格里写下单词。</div>`;
  } else {
    const skip = attempts >= 3 ? `<button class="btn outline" data-action="${prefix === 'review' ? 'review-skip' : 'skip-step'}">先跳过这一步</button>` : '';
    fbEl.innerHTML = `<div class="feedback-slot bad">这次书写检查未通过，可以清空后重写（已尝试 ${attempts} 次）。</div>`;
    actEl.innerHTML = skip;
  }
}

async function handleAction(action, el) {
  const w = currentWord();
  switch (action) {
    case 'tab': go(el.dataset.route); break;
    case 'go': go(el.dataset.route); break;
    case 'onboard-mode': onboardingMode = el.dataset.mode; render(); break;
    case 'onboard-dec': onboardingCount = Math.max(1, onboardingCount - 1); render(); break;
    case 'onboard-inc': onboardingCount = Math.min(50, onboardingCount + 1); render(); break;
    case 'start-onboarding': {
      state.__wordIds = book.words.map(x => x.wordId);
      state.plan.activeBookId = book.bookId;
      D.completeOnboarding(state, { mode: onboardingMode, dailyNewCount: onboardingCount, today: today() });
      delete state.__wordIds;
      resetStageUi(); save(); go('home'); break;
    }
    case 'switch-profile': {
      if (!el.dataset.profileId || P.activeProfile(state)?.id === el.dataset.profileId) break;
      const target = P.switchProfile(state, el.dataset.profileId);
      if (!target) { toast('找不到该学习档案'); break; }
      syncBookFromState();
      resetForProfileChange();
      save();
      const name = P.activeProfile(state)?.name || target.name;
      toast(`已切换到「${name}」`);
      go(state.plan.onboardingDone ? 'home' : 'onboarding');
      break;
    }
    case 'open-add-profile': {
      P.ensureProfiles(state);
      const items = state.profiles.items;
      const otherBook = WORDBOOKS.find(b => b.bookId !== book.bookId) || WORDBOOKS[0];
      ui.profileDraft = { name: `孩子 ${items.length + 1}`, bookId: otherBook.bookId };
      const opts = WORDBOOKS.map(b => `<button type="button" class="book-option ${ui.profileDraft.bookId === b.bookId ? 'selected' : ''}" data-action="pick-profile-book" data-book-id="${esc(b.bookId)}">
        <span class="book-radio">${ui.profileDraft.bookId === b.bookId ? '●' : '○'}</span>
        <span class="book-option-text"><span class="strong">${esc(b.title)}</span><span class="muted small">${b.units.length} 个单元 · ${b.words.length} 个词条</span></span>
      </button>`).join('');
      showModal({
        title: '添加孩子学习档案', confirmText: '创建并开始', bodyHtml: `<div class="stack">
          <div><label class="mini-label" for="new-profile-name">孩子名字</label><input class="input" id="new-profile-name" maxlength="${P.MAX_PROFILE_NAME}" value="${esc(ui.profileDraft.name)}" placeholder="例如：姐姐 / 弟弟" autocomplete="off"></div>
          <div><div class="mini-label">选择单词本</div><div class="book-options">${opts}</div></div>
          <div class="muted small">新档案会拥有独立的单词本、学习计划、复习安排和统计；切换档案不会互相影响。</div>
        </div>`,
        onConfirm: () => {
          const d = ui.profileDraft || {};
          const items2 = state.profiles.items;
          const name = String(d.name ?? '').trim().slice(0, P.MAX_PROFILE_NAME) || `孩子 ${items2.length + 1}`;
          const created = P.createProfile(state, { name, bookId: d.bookId || DEFAULT_BOOK_ID, today: today() });
          syncBookFromState();
          resetForProfileChange();
          save();
          toast(`已创建「${created.name}」的学习档案`);
          go('onboarding');
        }
      });
      break;
    }
    case 'pick-profile-book': {
      if (!ui.profileDraft) break;
      ui.profileDraft.bookId = el.dataset.bookId || DEFAULT_BOOK_ID;
      overlayRoot.querySelectorAll('.book-option').forEach(btn => {
        const selected = btn.dataset.bookId === ui.profileDraft.bookId;
        btn.classList.toggle('selected', selected);
        const radio = btn.querySelector('.book-radio');
        if (radio) radio.textContent = selected ? '●' : '○';
      });
      break;
    }
    case 'rename-profile': {
      const active = P.activeProfile(state); if (!active) break;
      ui.profileDraft = { profileId: active.id, name: active.name };
      showModal({
        title: '修改档案名称', confirmText: '保存', bodyHtml: `<div><label class="mini-label" for="rename-profile-name">孩子名字</label><input class="input" id="rename-profile-name" maxlength="${P.MAX_PROFILE_NAME}" value="${esc(active.name)}" autocomplete="off"><div class="muted small" style="margin-top:8px">最多 ${P.MAX_PROFILE_NAME} 个字，只修改当前档案名称，不影响学习记录。</div></div>`,
        onConfirm: () => {
          const d = ui.profileDraft || {};
          const targetId = d.profileId || P.activeProfile(state)?.id;
          const name = String(d.name ?? '').trim();
          if (!name) { ui.profileDraft = null; toast('名字不能为空'); return; }
          const item = P.renameProfile(state, targetId, name);
          ui.profileDraft = null;
          if (!item) { toast('修改失败'); return; }
          save(); render(); toast('档案名称已修改');
        }
      });
      break;
    }
    case 'start-study': startOrResumeToday(); break;
    case 'resume-study': startOrResumeToday(); break;
    case 'exit-study': stopSpeak(); save({ backup: false }); go('home'); break;
    case 'toggle-phon': ui.phonOpen = !ui.phonOpen; render(); break;
    case 'speak-word': speakCurrentWord(); break;
    case 'speak-sentence': { const cw = currentWord(); if (cw) speak(cw.exampleSentence, rateOf()); break; }
    case 'study-next': if (canAdvanceStudy()) advanceStudy(); break;
    case 'practice-next': if (canAdvanceStudy()) advanceStudy(); break;
    case 'skip-step': {
      const s = state.sessions.study; if (!s) return;
      if (s.step === 'read' && (s.attempts?.read || 0) < 3) return;
      if (s.step === 'write' && (s.attempts?.write || 0) < 3) return;
      advanceStudy(); break;
    }
    case 'toggle-record': {
      if (ui.read.busy) return;
      try {
        if (!recorder) recorder = new AudioRecorder();
        if (!ui.read.recording) {
          await recorder.start();
          ui.read.recording = true; ui.read.feedback = null; render();
        } else {
          const url = await recorder.stop();
          ui.read.recording = false; ui.read.audioUrl = url || null; ui.read.feedback = null; render();
        }
      } catch (err) { ui.read.recording = false; toast(err?.message || '无法使用麦克风'); render(); }
      break;
    }
    case 'detect-read': {
      const s = state.sessions.study; if (!s || !w) return;
      if (!ui.read.audioUrl) { toast('请先录下自己的读音'); break; }
      if (ui.read.busy) break;
      ui.read.busy = true; render();
      const result = await recognizeWord(w.word);
      ui.read.busy = false;
      if (result === 'pass') { ui.read.feedback = 'pass'; ui.studyFeedback = 'pass'; }
      else {
        ui.read.feedback = 'fail'; ui.studyFeedback = null;
        s.attempts = s.attempts || { read: 0, write: 0 };
        s.attempts.read = (s.attempts.read || 0) + 1;
      }
      save(); render();
      if (result === 'unsupported') toast('当前浏览器无法进行语音识别，本次按未通过计；连续 3 次后可先跳过');
      else if (result === 'denied') toast('没有麦克风权限，请在浏览器设置中允许后重试');
      break;
    }
    case 'pick-meaning': {
      if (ui.studyFeedback?.correct) break;
      const idx = Number(el.dataset.index);
      const item = ui.options?.items?.[idx];
      if (!item || !w) break;
      ui.studyFeedback = { index: idx, correct: item === w.meaningZh };
      render(); break;
    }
    case 'slot-click': {
      const sub = ui.studySub; if (!sub || !w) break;
      removeSlotAt(sub, Number(el.dataset.index), sub.parts); render(); break;
    }
    case 'pick-tile': {
      const sub = ui.studySub; const s = state.sessions.study; if (!sub || !s) break;
      pickTileInto(sub, Number(el.dataset.index), sub.parts, 'slot');
      if (sub.solved) ui.studyFeedback = 'solved';
      render(); break;
    }
    case 'reset-build': ui.studySub = null; render(); break;
    case 'build-backspace': {
      const sub = ui.studySub; if (!sub || sub.solved) break;
      let k = -1; for (let i = sub.slots.length - 1; i >= 0; i--) if (sub.slots[i] !== null) { k = i; break; }
      if (k >= 0) removeSlotAt(sub, k, sub.parts);
      render(); break;
    }
    case 'clear-write': if (handwritingPad) { handwritingPad.clear(); const h = $('#canvas-hint'); if (h) h.style.display = ''; } break;
    case 'check-write': {
      const s = state.sessions.study; const pad = handwritingPad; if (!s || !w || !pad) break;
      const writeMocked = typeof window !== 'undefined' && typeof window.__mockHandwritingResult === 'string';
      if (!writeMocked && pad.inkRatio < 0.001) { writeFeedbackDom('', 'empty', 0); break; }
      const res = recognizeHandwriting(pad.canvas, w.word);
      const attempts = s.attempts?.write || 0;
      if (res === 'pass') { ui.studyFeedback = 'pass'; writeFeedbackDom('', 'pass', attempts); }
      else {
        s.attempts = s.attempts || { read: 0, write: 0 };
        s.attempts.write = attempts + 1; save();
        writeFeedbackDom('', 'fail', s.attempts.write);
      }
      break;
    }
    case 'pick-choice': {
      if (!w || !ui.options) break;
      const idx = Number(el.dataset.index);
      const opt = ui.options.items?.[idx]; if (opt == null) break;
      const correct = opt.toLowerCase() === w.word.toLowerCase();
      const isReview = currentRoute() === 'review';
      if (isReview) ui.reviewFeedback = { index: idx, correct };
      else ui.studyFeedback = { index: idx, correct };
      render(); break;
    }
    case 'pick-cloze-letter': {
      const sub = ui.studySub; const isReview = currentRoute() === 'review'; if (!sub || !sub.data || !w) break;
      const fb = isReview ? ui.reviewFeedback : ui.studyFeedback;
      if (fb) break;
      const idx = Number(el.dataset.index);
      if (sub.used.includes(idx)) break;
      const cand = sub.data.candidates[idx]; if (!cand) break;
      sub.used.push(idx); sub.filled.push(cand.ch);
      if (sub.filled.length >= sub.data.missing.length) {
        const correct = sub.filled.join('') === sub.data.missing.join('');
        sub.solved = correct;
        const feedback = { correct };
        if (isReview) ui.reviewFeedback = feedback; else ui.studyFeedback = feedback;
      }
      render(); break;
    }
    case 'cloze-backspace': {
      const sub = ui.studySub; const isReview = currentRoute() === 'review'; if (!sub || !sub.data) break;
      if (isReview ? ui.reviewFeedback : ui.studyFeedback) break;
      sub.filled.pop(); sub.used.pop(); render(); break;
    }
    case 'cloze-reset': {
      const sub = ui.studySub; if (!sub || !sub.data) break;
      sub.filled = []; sub.used = []; sub.solved = false;
      if (currentRoute() === 'review') ui.reviewFeedback = null; else ui.studyFeedback = null;
      render(); break;
    }
    case 'start-review': startReviewSession(); break;
    case 'exit-review': save({ backup: false }); go('review-plan'); break;
    case 'review-reveal': {
      ui.reviewRevealed = true; render();
      const rw = currentReviewWord(); if (rw) speak(rw.word, rateOf());
      break;
    }
    case 'review-self-eval': completeCurrentReviewForm(); break;
    case 'review-next': {
      const route = currentRoute();
      if (route === 'review') {
        const s = state.sessions.review; const item = s?.queue?.[s.wordIndex]; const form = item?.forms?.[s.formIndex];
        if (form === 'letterSort' && !ui.reviewSub?.solved) break;
        if (form === 'handwriting' && ui.reviewFeedback?.correct !== true) break;
        if ((form === 'choice' || form === 'cloze') && !ui.reviewFeedback) break;
        completeCurrentReviewForm();
      }
      break;
    }
    case 'review-skip': completeCurrentReviewForm(); break;
    case 'review-slot-click': {
      const sub = ui.reviewSub; if (!sub) break;
      removeSlotAt(sub, Number(el.dataset.index), sub.parts); render(); break;
    }
    case 'review-pick-tile': {
      const sub = ui.reviewSub; if (!sub) break;
      pickTileInto(sub, Number(el.dataset.index), sub.parts, 'slot');
      render(); break;
    }
    case 'review-reset-build': ui.reviewSub = null; render(); break;
    case 'review-clear-write': if (handwritingPad) { handwritingPad.clear(); const h = $('#review-canvas-hint'); if (h) h.style.display = ''; } break;
    case 'review-check-write': {
      const pad = handwritingPad; const rw = currentReviewWord(); if (!pad || !rw) break;
      const reviewWriteMocked = typeof window !== 'undefined' && typeof window.__mockHandwritingResult === 'string';
      if (!reviewWriteMocked && pad.inkRatio < 0.001) { writeFeedbackDom('review', 'empty', 0); break; }
      const res = recognizeHandwriting(pad.canvas, rw.word);
      ui.reviewWriteAttempts = (ui.reviewWriteAttempts || 0);
      if (res === 'pass') { ui.reviewFeedback = { correct: true }; writeFeedbackDom('review', 'pass', 0); }
      else { ui.reviewWriteAttempts++; writeFeedbackDom('review', 'fail', ui.reviewWriteAttempts); }
      break;
    }
    case 'dict-source': {
      const src = el.dataset.source; state.dictation.lastSource = src;
      if (src === 'unit' && !D.unitById(book, state.dictation.lastUnitId)) state.dictation.lastUnitId = D.unitById(book, state.plan.currentUnitId) ? state.plan.currentUnitId : book.units[0].id;
      save(); render(); break;
    }
    case 'dict-mode': state.dictation.lastMode = el.dataset.mode === 'follow' ? 'follow' : 'dictation'; save(); render(); break;
    case 'dict-repeat': {
      const d = Number(el.dataset.delta);
      state.dictation.lastRepeatCount = Math.max(1, Math.min(5, (state.dictation.lastRepeatCount || 2) + d));
      save(); render(); break;
    }
    case 'dict-interval': {
      const d = Number(el.dataset.delta);
      state.dictation.lastIntervalSeconds = Math.max(1, Math.min(30, (state.dictation.lastIntervalSeconds || 5) + d));
      save(); render(); break;
    }
    case 'dict-start': {
      const cfg = state.dictation;
      const words = getDictationSourceWords(cfg.lastSource, cfg.lastUnitId);
      if (!words.length) { toast('这个来源暂时没有单词'); break; }
      ui.dictation = { words: [...words], source: cfg.lastSource, mode: cfg.lastMode === 'follow' ? 'follow' : 'dictation', repeat: cfg.lastRepeatCount || 2, interval: cfg.lastIntervalSeconds || 5, index: 0, repeatIndex: 0, paused: false, phase: 'speaking' };
      save({ backup: false }); go('dictation/play'); break;
    }
    case 'dict-exit': {
      const d = ui.dictation; if (!d) { go('dictation'); break; }
      const wasPaused = d.paused;
      dictationToken++; stopSpeak(); d.paused = true; updatePlayDom();
      showModal({
        title: '退出本次听写？', bodyHtml: '退出后本次听写进度不会保存，已完成的听写记录也不会记录。', confirmText: '退出', cancelText: '继续听',
        onConfirm: () => { ui.dictation = null; closeModal(); go('dictation'); },
        onCancel: () => { closeModal(); if (!wasPaused && ui.dictation) { ui.dictation.paused = false; dictationToken++; updatePlayDom('speaking', null); runDictationLoop(dictationToken); } else if (ui.dictation) updatePlayDom(); }
      });
      break;
    }
    case 'dict-pause': {
      const d = ui.dictation; if (!d) break;
      d.paused = !d.paused;
      if (d.paused) {
        if (d.phase === 'speaking') { d.cutSpeaking = true; stopSpeak(); }
        updatePlayDom();
      } else {
        d.remainingSeconds = null;
        if (d.cutSpeaking) {
          d.cutSpeaking = false; dictationToken++;
          updatePlayDom('speaking', null); runDictationLoop(dictationToken);
        } else {
          updatePlayDom(d.phase || 'waiting', null);
        }
      }
      break;
    }
    case 'dict-prev': case 'dict-next': {
      const d = ui.dictation; if (!d) break;
      dictationToken++; stopSpeak();
      if (action === 'dict-prev') d.index = Math.max(0, d.index - 1);
      else d.index = Math.min(d.words.length - 1, d.index + 1);
      d.repeatIndex = 0; d.paused = false;
      updatePlayDom('speaking', null);
      if (d.index < d.words.length) runDictationLoop(dictationToken);
      break;
    }
    case 'dict-check': go('dictation/check'); break;
    case 'dict-replay': replayLastDictation(); break;
    case 'speak-check-word': { const cw = wordOf(el.dataset.wordId); if (cw) speak(cw.word, rateOf()); break; }
    case 'plan-mode': D.setPlanMode(state, el.dataset.mode); save(); render(); break;
    case 'plan-count': {
      const delta = Number(el.dataset.delta);
      state.plan.dailyNewCount = Math.max(1, Math.min(50, (state.plan.dailyNewCount || 10) + delta));
      D.reflowPlanDays(state, today());
      save(); render(); toast(`每天 ${state.plan.dailyNewCount} 个新词，已重排未开始的 DAY`); break;
    }
    case 'open-day': {
      const day = state.plan.days.find(d => d.id === el.dataset.dayId); if (!day) break;
      if (day.status === 'completed') {
        const ws = day.wordIds.map(wordOf).filter(Boolean);
        showModal({ title: `DAY ${day.index} · 已完成`, hideCancel: true, bodyHtml: `<div class="muted small">共 ${ws.length} 个词${day.completedDate ? ` · 完成于 ${D.formatCN(day.completedDate)}` : ''}</div><div class="word-tags">${ws.map(x => `<span class="word-tag">${esc(x.word)} · ${esc(x.meaningZh)}</span>`).join('')}</div>` });
      } else {
        startStudyWithWords(day.wordIds, { dayId: day.id });
      }
      break;
    }
    case 'open-unit': {
      const u = D.unitById(book, el.dataset.unitId); if (!u) break;
      const p = D.unitProgress(book, state, u.id);
      if (p.remaining === 0) {
        const ws = D.unitWords(book, u.id);
        showModal({ title: `Unit ${u.order} · 已学完`, hideCancel: true, bodyHtml: `<div class="muted small">${esc(u.title)} · 共 ${ws.length} 个词</div><div class="word-tags">${ws.map(x => `<span class="word-tag">${esc(x.word)} · ${esc(x.meaningZh)}</span>`).join('')}</div>` });
      } else {
        state.plan.currentUnitId = u.id; save();
        startStudyWithWords(D.unitWords(book, u.id).map(x => x.wordId), { unitId: u.id });
      }
      break;
    }
    case 'select-day': ui.selectedDay = el.dataset.date; render(); break;
    case 'cal-prev': { const { year, month } = ui.statsMonth; const d = new Date(year, month - 1, 1); ui.statsMonth = { year: d.getFullYear(), month: d.getMonth() }; render(); break; }
    case 'cal-next': { const { year, month } = ui.statsMonth; const d = new Date(year, month + 1, 1); ui.statsMonth = { year: d.getFullYear(), month: d.getMonth() }; render(); break; }
    case 'test-voice': speak('holiday', rateOf()); break;
    case 'export-data': {
      const text = S.exportState(state);
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const n = new Date(); const pad2 = x => String(x).padStart(2, '0');
      const stamp = `${n.getFullYear()}${pad2(n.getMonth()+1)}${pad2(n.getDate())}-${pad2(n.getHours())}${pad2(n.getMinutes())}${pad2(n.getSeconds())}`;
      a.href = url; a.download = `每日单词-备份-${stamp}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('已导出 JSON 备份文件');
      break;
    }
    case 'open-restore': {
      const backups = S.getBackups(localStorage);
      if (!backups.length) { showModal({ title: '从备份恢复', hideCancel: true, bodyHtml: '<div class="empty">暂无自动备份</div>' }); break; }
      const list = backups.map((b, i) => {
        const dt = new Date(b.createdAt).toLocaleString('zh-CN', { hour12: false });
        const sum = S.backupSummary(b.state);
        return `<div class="row between" style="padding:10px 0;border-bottom:1px solid var(--line)"><div><div class="strong">${esc(dt)}</div><div class="muted small">已学 ${sum.newCount} 词 · 第 ${i + 1} 近备份</div></div><button class="btn outline sm" data-action="restore-backup" data-time="${esc(b.createdAt)}">恢复</button></div>`;
      }).join('');
      showModal({ title: '从备份恢复', hideCancel: true, bodyHtml: `<div class="muted small" style="margin-bottom:8px">自动备份保留最近 ${backups.length} 份；恢复会替换当前数据。</div>${list}` });
      break;
    }
    case 'restore-backup': {
      const time = el.dataset.time;
      const target = S.restoreBackup(localStorage, time, today());
      if (!target.ok) { toast(target.error || '恢复失败'); break; }
      const when = new Date(time).toLocaleString('zh-CN', { hour12: false });
      showModal({
        title: '恢复这份备份？', bodyHtml: `将把当前数据替换为 ${esc(when)} 的备份（已学 ${S.backupSummary(target.state).newCount} 词）。恢复前会自动备份当前状态。`, confirmText: '确认恢复',
        onConfirm: () => {
          S.persistState(localStorage, state, { backup: true });
          state = target.state; ensureDictationState();
          syncBookFromState(); resetForProfileChange();
          S.persistState(localStorage, state, { backup: false });
          toast('已从备份恢复'); go('home');
        }
      });
      break;
    }
    case 'trigger-import': { const input = $('#import-file'); if (input) { input.value = ''; input.click(); } break; }
    case 'modal-confirm': {
      const m = ui.modal; if (!m) break;
      const fn = m.onConfirm; ui.modal = null; renderOverlay();
      if (fn) fn();
      break;
    }
    case 'modal-cancel': {
      const m = ui.modal; if (!m) break;
      const fn = m.onCancel; ui.modal = null; ui.profileDraft = null; renderOverlay();
      if (fn) fn();
      break;
    }
    default: break;
  }
}

function handleChange(e) {
  const t = e.target;
  if (t.id === 'speech-rate') {
    state.settings.speechRate = Number(t.value);
    save();
    const label = document.getElementById('speech-rate-val'); if (label) label.textContent = Number(t.value).toFixed(2) + '×';
  } else if (t.id === 'dict-unit-select') {
    state.dictation.lastUnitId = t.value; save(); render();
  } else if (t.id === 'import-file' && t.files?.[0]) {
    const file = t.files[0];
    const reader = new FileReader();
    reader.onload = () => {
      const res = S.importState(String(reader.result || ''));
      if (!res.ok) { showModal({ title: '导入失败', hideCancel: true, bodyHtml: `<div class="feedback-slot bad">${esc(res.error || '文件格式不正确')}</div>` }); return; }
      showModal({
        title: '导入备份文件', bodyHtml: `将用这份备份替换当前全部数据（已学 ${S.backupSummary(res.state).newCount} 词）。当前数据会先自动备份一份。`, confirmText: '导入并替换',
        onConfirm: () => {
          state = res.state; ensureDictationState();
          syncBookFromState(); resetForProfileChange();
          S.persistState(localStorage, state);
          toast('导入成功'); go('home');
        }
      });
    };
    reader.onerror = () => toast('读取文件失败');
    reader.readAsText(file);
  }
}

function afterRender(route) {
  if (route === 'study') {
    const s = state.sessions.study; if (!s) return;
    const w = wordOf(s.wordIds[s.wordIndex]); if (!w) return;
    const step = s.step || 'learn';
    if (step === 'write') {
      const canvas = document.getElementById('write-canvas');
      if (canvas) {
        handwritingPad = new HandwritingPad(canvas);
        canvas.addEventListener('pointerdown', () => { const h = document.getElementById('canvas-hint'); if (h) h.style.display = 'none'; });
      }
    }
    const key = `study:${w.wordId}:${step}:${s.wordIndex}`;
    if (ui.lastAutoKey !== key) {
      ui.lastAutoKey = key;
      if (state.settings.autoPlay !== false) {
        if (step === 'practice') speak(w.exampleSentence, rateOf()); else speak(w.word, rateOf());
      }
    }
  } else if (route === 'review') {
    const s = state.sessions.review; if (!s || s.wordIndex >= s.queue.length) return;
    const item = s.queue[s.wordIndex]; const w = wordOf(item.wordId); if (!w) return;
    const form = item.forms[s.formIndex];
    if (form === 'handwriting') {
      const canvas = document.getElementById('review-write-canvas');
      if (canvas) {
        handwritingPad = new HandwritingPad(canvas);
        canvas.addEventListener('pointerdown', () => { const h = document.getElementById('review-canvas-hint'); if (h) h.style.display = 'none'; });
      }
    }
    const key = `review:${w.wordId}:${form}:${s.wordIndex}:${s.formIndex}`;
    if (ui.lastReviewAutoKey !== key) {
      ui.lastReviewAutoKey = key;
      if (state.settings.autoPlay !== false && form !== 'meaning') {
        if (form === 'choice' || form === 'cloze') speak(w.exampleSentence, rateOf()); else speak(w.word, rateOf());
      }
    }
  } else if (route === 'dictation/play') {
    dictationToken++;
    const token = dictationToken;
    if (ui.dictation) {
      ui.dictation.paused = false; ui.dictation.phase = 'speaking';
      updatePlayDom('speaking', null);
      runDictationLoop(token);
    }
  }
}

// ---------- Boot ----------
app.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  e.preventDefault();
  handleAction(el.dataset.action, el).catch(err => { console.error(err); toast('操作失败：' + (err?.message || '未知错误')); });
});
overlayRoot.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (el) { e.preventDefault(); handleAction(el.dataset.action, el).catch(err => { console.error(err); toast('操作失败：' + (err?.message || '未知错误')); }); return; }
  if (e.target.id === 'modal-overlay') {
    const m = ui.modal; if (!m) return;
    const fn = m.onCancel; ui.modal = null; ui.profileDraft = null; renderOverlay(); if (fn) fn();
  }
});
document.addEventListener('change', handleChange);
document.addEventListener('input', e => {
  if (e.target.id === 'new-profile-name' || e.target.id === 'rename-profile-name') {
    if (ui.profileDraft) ui.profileDraft.name = e.target.value;
    return;
  }
  if (e.target.id === 'speech-rate') {
    state.settings.speechRate = Number(e.target.value);
    const label = document.getElementById('speech-rate-val'); if (label) label.textContent = Number(e.target.value).toFixed(2) + '×';
    try { S.persistState(localStorage, state, { backup: false }); } catch (_) {}
  }
});
// 供自动化测试读取的只读调试入口
window.__DAILY_WORDS__ = { getState: () => state, getUi: () => ui, routes: D.STEPS, version: '1.1.0-pwa' };

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => {}); });
}
render();
