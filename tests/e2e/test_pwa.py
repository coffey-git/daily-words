#!/usr/bin/env python3
"""每日单词 iPad Web/PWA 端到端验收测试（真实 Chromium + 本地 HTTP 服务）。
运行：python3 tests/e2e/test_pwa.py
"""
import functools, http.server, json, os, re, socket, subprocess, sys, threading, unittest, urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright, Error as PWError

ROOT = Path(__file__).resolve().parents[2]
BOOK = json.loads((ROOT / 'data' / 'wordbook.json').read_text(encoding='utf-8'))
WORDS = {w['wordId']: w for w in BOOK['words']}
BOOK_1A = json.loads((ROOT / 'data' / 'wordbook-1a.json').read_text(encoding='utf-8'))
STATE_KEY = 'dailywords.state.v1'
BACKUP_KEY = 'dailywords.backups.v1'

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args): pass

class PWABase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.port = free_port()
        handler = functools.partial(QuietHandler, directory=str(ROOT))
        cls.httpd = http.server.ThreadingHTTPServer(('127.0.0.1', cls.port), handler)
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f'http://127.0.0.1:{cls.port}/index.html'
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path='/usr/local/bin/chromium', headless=True, args=['--no-sandbox'])
    @classmethod
    def tearDownClass(cls):
        try: cls.browser.close()
        except Exception: pass
        try: cls.pw.stop()
        except Exception: pass
        cls.httpd.shutdown(); cls.httpd.server_close()

    def setUp(self):
        self.context = self.browser.new_context(viewport={'width': 1180, 'height': 840}, accept_downloads=True)
        self.page = self.context.new_page()
        self.page.add_init_script("window.__TEST_SPEECH__=true; window.__TEST_RECORDER__=true; window.__mockSpeechResult='pass'; window.__mockHandwritingResult='pass'; window.__TEST_TIME_SCALE__=0.01; window.__spokenLog=[];")
        self.page_errors = []
        self.page.on('pageerror', lambda e: self.page_errors.append(str(e)))

    def tearDown(self):
        try: self.context.close()
        except Exception: pass
        self.assertEqual(self.page_errors, [], '页面出现未捕获异常')

    # ---------- generic helpers ----------
    def wait_hash(self, pg, route, timeout=4000):
        pg.wait_for_function("h => location.hash === h", arg='#/' + route, timeout=timeout)
        pg.wait_for_timeout(90)  # 等待 hashchange 监听完成同步渲染

    def click(self, pg, selector, **kw):
        pg.locator(selector).first.click(**kw)

    def wait_text(self, pg, text, timeout=4000):
        pg.wait_for_function("t => document.body.innerText.includes(t)", arg=text, timeout=timeout)

    def state(self, pg):
        return pg.evaluate("window.__DAILY_WORDS__.getState()")

    def stored_state(self, pg):
        return pg.evaluate("k => JSON.parse(localStorage.getItem(k) || 'null')", STATE_KEY)

    def onboard(self, pg, count=10, mode='daily'):
        if not pg.url.startswith('http'):
            pg.goto(self.url)
        pg.wait_for_selector('.onboard')
        if mode == 'unit':
            pg.click('[data-action="onboard-mode"][data-mode="unit"]')
            pg.click('[data-action="onboard-mode"][data-mode="daily"]')
        cur = 10
        while cur < count:
            pg.click('[data-action="onboard-inc"]'); cur += 1
        while cur > count:
            pg.click('[data-action="onboard-dec"]'); cur -= 1
        if mode == 'unit':
            pg.click('[data-action="onboard-mode"][data-mode="unit"]')
        pg.click('[data-action="start-onboarding"]')
        self.wait_hash(pg, 'home')
        pg.wait_for_selector('.tabbar')

    def go(self, pg, route):
        if route in ('home', 'review-plan', 'dictation', 'plan-daily') and pg.locator(f'.tabbar [data-route="{route}"]').count():
            pg.click(f'.tabbar [data-route="{route}"]')
        else:
            pg.evaluate("r => location.hash = '#/' + r", route)
        self.wait_hash(pg, route)
        pg.wait_for_timeout(40)

    def click_opt(self, pg, text):
        opts = pg.locator('.opt')
        for i in range(opts.count()):
            last = opts.nth(i).locator('span').last
            if last.inner_text().strip() == text:
                opts.nth(i).click(); return
        raise AssertionError(f'找不到选项：{text}')

    def click_tile(self, pg, text, kind='small'):
        sel = '.tile-row.small .tile:not([disabled])' if kind == 'small' else '.tile-row:not(.small) .tile:not([disabled])'
        loc = pg.locator(sel).filter(has_text=re.compile('^' + re.escape(text) + '$'))
        assert loc.count() > 0, f'找不到可点词块/字母：{text} ({kind})'
        loc.first.click()

    def syllable_parts(self, w):
        parts = list(w.get('syllableBlocks') or [])
        if len(parts) <= 1:
            s = w['word']
            if ' ' in s:
                out = []
                for p in s.split(' '):
                    if len(p) > 2: out += [p[: (len(p)+1)//2], p[(len(p)+1)//2:]]
                    else: out.append(p)
                parts = out
            elif len(s) > 1:
                cut = max(1, len(s) // 2); parts = [s[:cut], s[cut:]]
            else: parts = [s]
        return parts

    def word_letters(self, w):
        return list(re.sub(r"[^A-Za-z'-]", '', w['word']).lower())

    def cloze_missing(self, w):
        letters = list(w['word'])
        li = [i for i, ch in enumerate(letters) if ('a' <= ch.lower() <= 'z')]
        hidden = set()
        for k, i in enumerate(li):
            if len(li) <= 1 or k % 2 == 1: hidden.add(i)
        if not hidden and li: hidden.add(li[-1])
        if len(hidden) == len(li) and len(li) > 1: hidden.discard(li[0])
        return [letters[i].lower() for i in sorted(hidden)]

    def assert_no_word(self, pg, word, exclude_option_grid=False):
        if exclude_option_grid:
            txt = pg.evaluate("""() => { const c = document.querySelector('.content').cloneNode(true); c.querySelectorAll('.option-grid').forEach(e => e.remove()); return c.innerText; }""")
        else:
            txt = pg.locator('.content').inner_text()
        self.assertNotIn(word.lower(), txt.lower(), f'界面不应出现完整答案词 {word}，实际文本片段：{txt[:260]}')

    def advance_learn_to_write(self, pg, w, check_phon=False, do_backspace=False):
        # 当前处于 learn 步骤
        if check_phon:
            self.assertIn(w['word'], pg.locator('.word-big').inner_text())
            self.assertEqual(pg.locator('.phon').count(), 0)
            pg.click('[data-action="toggle-phon"]')
            self.assertIn(w['phoneticUS'], pg.locator('.phon').inner_text())
            pg.click('[data-action="toggle-phon"]')
            self.assertEqual(pg.locator('.phon').count(), 0)
        pg.click('[data-action="study-next"]')
        # read
        pg.click('[data-action="toggle-record"]'); pg.wait_for_selector('.mic-btn.recording')
        pg.click('[data-action="toggle-record"]'); pg.wait_for_selector('[data-action="detect-read"]')
        pg.click('[data-action="detect-read"]'); pg.wait_for_selector('[data-action="study-next"]')
        pg.click('[data-action="study-next"]')
        # meaning
        pg.wait_for_selector('.option-grid .opt')
        self.assertEqual(pg.locator('.option-grid .opt').count(), 4)
        self.click_opt(pg, w['meaningZh']); pg.wait_for_selector('[data-action="study-next"]')
        pg.click('[data-action="study-next"]')
        # split
        pg.wait_for_selector('.tile-row:not(.small) .tile')
        self.assert_no_word(pg, w['word'])
        parts = self.syllable_parts(w)
        self.assertEqual(pg.locator('.slot-row .slot').count(), len(parts))
        if do_backspace:
            self.click_tile(pg, parts[0], 'big')
            self.assertEqual(pg.locator('.slot-row .slot.filled').count(), 1)
            pg.click('[data-action="build-backspace"]')
            self.assertEqual(pg.locator('.slot-row .slot.filled').count(), 0)
        for p in parts: self.click_tile(pg, p, 'big')
        pg.wait_for_selector('.feedback-slot.ok'); pg.click('[data-action="study-next"]')
        # spell
        pg.wait_for_selector('.tile-row.small .tile')
        self.assert_no_word(pg, w['word'])
        letters = self.word_letters(w)
        self.assertEqual(pg.locator('.slot-row .slot').count(), len(letters))
        if do_backspace:
            self.click_tile(pg, letters[0]); self.assertEqual(pg.locator('.slot-row .slot.filled').count(), 1)
            pg.click('[data-action="build-backspace"]'); self.assertEqual(pg.locator('.slot-row .slot.filled').count(), 0)
        for ch in letters: self.click_tile(pg, ch)
        pg.wait_for_selector('.feedback-slot.ok'); pg.click('[data-action="study-next"]')
        pg.wait_for_selector('#write-canvas')

    def finish_write(self, pg):
        pg.click('[data-action="check-write"]'); pg.wait_for_selector('#write-actions [data-action="study-next"]')
        pg.click('[data-action="study-next"]'); pg.wait_for_timeout(60)

    def finish_practice(self, pg, w, wrong_first=False):
        self.assertIn('练', pg.locator('.stage-tag').inner_text())
        if '选择题' in pg.locator('.stage-tag').inner_text():
            self.assert_no_word(pg, w['word'], exclude_option_grid=True)
            self.assertEqual(pg.locator('.sentence-card .blank').count(), 1)
            if wrong_first:
                opts = pg.locator('.opt')
                for i in range(opts.count()):
                    if opts.nth(i).locator('span').last.inner_text().strip() != w['word']:
                        opts.nth(i).click(); break
                pg.wait_for_selector('.feedback-slot.bad')
                self.assertEqual(pg.locator('.opt.correct').count(), 1)
                self.assertEqual(pg.locator('.opt.wrong').count(), 1)
                pg.click('[data-action="practice-next"]'); pg.wait_for_timeout(120); return
            self.click_opt(pg, w['word'])
        else:
            self.assertIn('填空题', pg.locator('.stage-tag').inner_text())
            self.assert_no_word(pg, w['word'])
            missing = self.cloze_missing(w)
            self.assertEqual(pg.locator('.cl-inline .cl-box.blank').count(), len(missing))
            for ch in missing: self.click_tile(pg, ch)
        pg.wait_for_selector('.feedback-slot.ok')
        pg.click('[data-action="practice-next"]'); pg.wait_for_timeout(120)

    def complete_study_word(self, pg, w, do_backspace=False, wrong_first=False):
        pg.wait_for_selector('.stage .word-big')
        self.assertIn(w['word'], pg.locator('.stage .word-big').inner_text())
        self.advance_learn_to_write(pg, w, check_phon=True, do_backspace=do_backspace)
        self.finish_write(pg)
        self.finish_practice(pg, w, wrong_first=wrong_first)
        pg.wait_for_timeout(80)

    # ---------- review helpers ----------
    def review_form_info(self, pg):
        st = self.state(pg)
        s = st['sessions']['review']; item = s['queue'][s['wordIndex']]
        return item['forms'][s['formIndex']], WORDS[item['wordId']], item, s

    def solve_review_form(self, pg, force_eval=None, stop_after=False):
        form, w, item, s = self.review_form_info(pg)
        if form == 'meaning':
            if not pg.locator('[data-action="review-reveal"]').count():
                raise AssertionError('看中文 initial state unexpected')
            pg.click('[data-action="review-reveal"]'); pg.wait_for_selector('[data-action="review-self-eval"]')
            label = '没记住' if force_eval == 'again' else '记住了'
            pg.locator('[data-action="review-self-eval"]', has_text=label).first.click()
            pg.wait_for_timeout(120); return form
        if form == 'letterSort':
            self.assert_no_word(pg, w['word'])
            letters = self.word_letters(w)
            self.assertEqual(pg.locator('.slot-row .slot').count(), len(letters))
            self.assertEqual(pg.locator('.tile-row.small .tile').count(), len(letters))
            if stop_after: return form
            for ch in letters: self.click_tile(pg, ch)
            pg.wait_for_selector('[data-action="review-next"]')
        elif form == 'handwriting':
            self.assert_no_word(pg, w['word'])
            if stop_after: return form
            pg.click('[data-action="review-check-write"]'); pg.wait_for_selector('[data-action="review-next"]')
        elif form == 'choice':
            if stop_after: return form
            self.assert_no_word(pg, w['word'], exclude_option_grid=True)
            self.click_opt(pg, w['word']); pg.wait_for_selector('[data-action="review-next"]')
        elif form == 'cloze':
            if stop_after: return form
            self.assert_no_word(pg, w['word'])
            for ch in self.cloze_missing(w): self.click_tile(pg, ch)
            pg.wait_for_selector('[data-action="review-next"]')
        else:
            raise AssertionError('未知复习形式 ' + form)
        pg.click('[data-action="review-next"]'); pg.wait_for_timeout(120)
        return form

    def complete_review_session(self, pg):
        guard = 0
        while '#/review-done' not in pg.evaluate('location.hash'):
            self.solve_review_form(pg)
            guard += 1
            self.assertLess(guard, 10, '复习流程未结束')


    # ================= Stage 1: PWA 壳、欢迎页、首页 =================
    def test_01_welcome_defaults_and_onboarding_daily_plan(self):
        pg = self.page
        pg.goto(self.url); pg.wait_for_selector('.onboard')
        self.assertIn('沪教版牛津英语 五年级上册（新版）', pg.locator('.content').inner_text())
        self.assertIn('8 个单元 · 124 个词条', pg.locator('.content').inner_text())
        self.assertEqual(pg.locator('[data-action="onboard-mode"][data-mode="daily"].active').count(), 1)
        self.assertEqual(pg.locator('#onboard-count').inner_text(), '10')
        self.assertEqual(pg.locator('.day-card').count(), 0)
        self.assertEqual(pg.evaluate("localStorage.getItem('dailywords.state.v1')"), None)
        # 选择单元学再切回计划学，调为 8 个/天
        pg.click('[data-action="onboard-mode"][data-mode="unit"]')
        self.assertEqual(pg.locator('#onboard-count').count(), 0)  # 单元学隐藏每日词数
        pg.click('[data-action="onboard-mode"][data-mode="daily"]')
        pg.click('[data-action="onboard-dec"]'); pg.click('[data-action="onboard-dec"]')
        self.assertEqual(pg.locator('#onboard-count').inner_text(), '8')
        pg.click('[data-action="start-onboarding"]'); self.wait_hash(pg, 'home')
        today = date.today().isoformat()
        st = self.stored_state(pg)
        self.assertTrue(st['plan']['onboardingDone'])
        self.assertEqual(st['plan']['mode'], 'daily')
        self.assertEqual(st['plan']['dailyNewCount'], 8)
        self.assertEqual(len(st['plan']['days']), 16)  # ceil(124/8)
        self.assertEqual(st['plan']['days'][0]['plannedDate'], today)
        self.assertEqual(len(st['plan']['days'][0]['wordIds']), 8)
        txt = pg.locator('.content').inner_text()
        self.assertIn('DAY 1', txt); self.assertIn('8 个新词', txt); self.assertIn('开始学习', txt)
        self.assertIn('复习计划', txt); self.assertIn('听写 / 跟读', txt)
        self.assertIn('12月', txt.replace('月', '月'))
        self.assertEqual(pg.locator('.tabbar .tab').count(), 4)
        self.assertIn('今日', pg.locator('.tabbar .tab.active').inner_text())

    def test_02_unit_mode_home_plan_and_mode_switch_preserves_progress(self):
        pg = self.page
        self.onboard(pg, count=10, mode='unit')
        txt = pg.locator('.new-card').inner_text()
        self.assertIn('单元学', txt); self.assertIn('Unit 1', txt); self.assertIn('剩余 17 个词', txt)
        self.go(pg, 'plan-daily')
        self.assertEqual(pg.locator('[data-action="plan-mode"][data-mode="unit"].active').count(), 1)
        self.assertNotIn('每天 10 个新词', pg.locator('.content').inner_text())
        self.assertIn('Unit 2', pg.locator('.content').inner_text())
        # 点 Unit 2 开始学习
        pg.click('[data-action="open-unit"][data-unit-id="u2"]'); self.wait_hash(pg, 'study')
        u2_first = next(w for w in BOOK['words'] if w['unitId'] == 'u2')
        self.assertEqual(pg.locator('.stage .word-big').inner_text().strip(), u2_first['word'])
        pg.click('[data-action="exit-study"]'); self.wait_hash(pg, 'home')
        self.assertIn('剩余 17 个词', pg.locator('.new-card').inner_text())  # 未完成仍 17
        st1 = self.state(pg)
        self.assertEqual(st1['plan']['currentUnitId'], 'u2')
        self.assertEqual(len(st1['plan']['days']), 13)  # 计划学数据保留
        # 切回计划学，进度与计划不变
        self.go(pg, 'plan-daily'); pg.click('[data-action="plan-mode"][data-mode="daily"]'); pg.wait_for_timeout(80)
        self.assertIn('DAY 1', pg.locator('.content').inner_text())
        st2 = self.state(pg)
        self.assertEqual(st2['plan']['days'], st1['plan']['days'])
        self.assertEqual(st2['words'], st1['words'])
        self.go(pg, 'home')
        self.assertIn('DAY 1', pg.locator('.new-card').inner_text())

    # ================= Stage 2: 学新词七步 =================
    def test_03_study_seven_steps_phon_meaning_wrong_and_speech(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.evaluate("window.__spokenLog = []")
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        steps = pg.locator('.stepbar .step-dot').all_inner_texts()
        self.assertEqual([s.split()[-1] for s in steps], ['学', '读', '义', '拆', '拼', '写', '练'])
        self.assertEqual(pg.locator('.stepbar [data-action]').count(), 0)
        self.assertIn(w['word'], pg.locator('.word-big').inner_text())
        self.assertEqual(pg.locator('.phon').count(), 0)
        self.assertFalse(pg.locator('[data-action="toggle-phon"]').get_attribute('aria-expanded') == 'true')
        pg.click('[data-action="toggle-phon"]')
        self.assertEqual(pg.locator('.phon').inner_text().strip(), w['phoneticUS'])
        pg.click('[data-action="toggle-phon"]')
        self.assertEqual(pg.locator('.phon').count(), 0)
        log = pg.evaluate('window.__spokenLog')
        self.assertTrue(any(w['word'] == x for x in log), f'进入学阶段应自动播报单词：{log}')
        # 读
        pg.click('[data-action="study-next"]'); pg.wait_for_timeout(80)
        self.assertIn('读', pg.locator('.stage-tag').inner_text())
        self.assertEqual(pg.locator('.phon').count(), 0)
        pg.click('[data-action="toggle-phon"]'); self.assertEqual(pg.locator('.phon').inner_text().strip(), w['phoneticUS'])
        pg.click('[data-action="toggle-phon"]'); self.assertEqual(pg.locator('.phon').count(), 0)
        pg.click('[data-action="toggle-record"]'); pg.wait_for_selector('.mic-btn.recording')
        pg.click('[data-action="toggle-record"]'); pg.wait_for_selector('[data-action="detect-read"]')
        self.assertEqual(pg.locator('audio').count(), 1)
        pg.click('[data-action="detect-read"]'); pg.wait_for_selector('[data-action="study-next"]')
        self.assertIn('识别通过', pg.locator('.feedback-slot.ok').inner_text())
        pg.click('[data-action="study-next"]')
        # 义：4 选项，先错后对
        pg.wait_for_selector('.option-grid .opt')
        self.assertIn('义', pg.locator('.stage-tag').inner_text())
        self.assertEqual(pg.locator('.phon').count(), 0)
        pg.click('[data-action="toggle-phon"]'); self.assertEqual(pg.locator('.phon').inner_text().strip(), w['phoneticUS'])
        pg.click('[data-action="toggle-phon"]')
        opts = pg.locator('.option-grid .opt')
        self.assertEqual(opts.count(), 4)
        correct_texts = 0
        for i in range(opts.count()):
            if opts.nth(i).locator('span').last.inner_text().strip() == w['meaningZh']: correct_texts += 1
        self.assertEqual(correct_texts, 1)
        wrong_idx = next(i for i in range(4) if opts.nth(i).locator('span').last.inner_text().strip() != w['meaningZh'])
        opts.nth(wrong_idx).click(); pg.wait_for_selector('.feedback-slot.bad')
        self.assertEqual(pg.locator('.opt.wrong').count(), 1)
        self.assertEqual(pg.locator('.opt.correct').count(), 1)
        self.assertEqual(pg.locator('[data-action="study-next"]').count(), 0)
        self.click_opt(pg, w['meaningZh']); pg.wait_for_selector('[data-action="study-next"]')
        self.assertTrue(pg.locator('.feedback-slot.ok').count() >= 1)
        pg.click('[data-action="study-next"]')
        # 拆
        pg.wait_for_selector('.tile-row:not(.small) .tile')
        self.assertIn('拆', pg.locator('.stage-tag').inner_text())
        self.assert_no_word(pg, w['word'])
        self.assertEqual(pg.locator('.phon').count(), 0)
        pg.click('[data-action="toggle-phon"]'); self.assertEqual(pg.locator('.phon').inner_text().strip(), w['phoneticUS'])
        pg.click('[data-action="toggle-phon"]'); self.assertEqual(pg.locator('.phon').count(), 0)
        parts = self.syllable_parts(w)
        self.assertEqual(pg.locator('.slot-row .slot').count(), len(parts))
        self.click_tile(pg, parts[0], 'big')
        self.assertEqual(pg.locator('.slot-row .slot.filled').count(), 1)
        self.assertEqual(pg.locator('[data-action="study-next"]').count(), 0)
        pg.click('[data-action="build-backspace"]')
        self.assertEqual(pg.locator('.slot-row .slot.filled').count(), 0)
        for p in parts: self.click_tile(pg, p, 'big')
        pg.wait_for_selector('.feedback-slot.ok'); pg.click('[data-action="study-next"]')
        # 拼
        pg.wait_for_selector('.tile-row.small .tile')
        self.assertIn('拼', pg.locator('.stage-tag').inner_text())
        self.assert_no_word(pg, w['word'])
        self.assertEqual(pg.locator('.phon').count(), 0)
        pg.click('[data-action="toggle-phon"]'); self.assertEqual(pg.locator('.phon').inner_text().strip(), w['phoneticUS'])
        pg.click('[data-action="toggle-phon"]'); self.assertEqual(pg.locator('.phon').count(), 0)
        letters = self.word_letters(w)
        self.assertEqual(pg.locator('.slot-row .slot').count(), len(letters))
        self.assertEqual(pg.locator('.tile-row.small .tile').count(), len(letters))
        self.click_tile(pg, letters[0]); pg.click('[data-action="build-backspace"]')
        self.assertEqual(pg.locator('.slot-row .slot.filled').count(), 0)
        for ch in letters: self.click_tile(pg, ch)
        pg.wait_for_selector('.feedback-slot.ok'); pg.click('[data-action="study-next"]')
        # 写
        pg.wait_for_selector('#write-canvas')
        self.assertIn('写', pg.locator('.stage-tag').inner_text())
        self.assert_no_word(pg, w['word'])
        pg.click('[data-action="clear-write"]')
        pg.click('[data-action="check-write"]'); pg.wait_for_selector('#write-actions [data-action="study-next"]')
        self.assertIn('书写通过', pg.locator('#write-feedback').inner_text())
        pg.click('[data-action="study-next"]')
        # 练（选择题）
        pg.wait_for_selector('.stage .sentence-card')
        self.assertIn('选择题', pg.locator('.stage-tag').inner_text())
        self.assert_no_word(pg, w['word'], exclude_option_grid=True)
        self.assertEqual(pg.locator('.opt').count(), 4)
        self.assertIn('____', pg.locator('.audio-cue').inner_text())
        self.click_opt(pg, w['word']); pg.wait_for_selector('.feedback-slot.ok')
        pg.click('[data-action="practice-next"]'); self.wait_hash(pg, 'today-done')
        st = self.stored_state(pg)
        self.assertEqual(st['words'][w['wordId']]['status'], 'completed')
        self.assertEqual(st['dailyLog'][date.today().isoformat()]['newWordIds'], [w['wordId']])
        stages = st['reviews'][w['wordId']]['stages']
        self.assertEqual([x['stage'] for x in stages], [0, 1, 2, 3, 4, 5])
        self.assertEqual(len({x['dueDate'] for x in stages}), 6)
        self.assertEqual(st['sessions']['study'], None)
        self.assertIn('今日新词完成', pg.locator('.content').inner_text())

    def test_04_study_cloze_sentence_alternation_and_answer_hidden(self):
        pg = self.page
        self.onboard(pg, count=2)
        w0, w1 = BOOK['words'][0], BOOK['words'][1]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w0, do_backspace=True)
        # 第二词应为填空（按词条顺序交替）
        pg.wait_for_selector('.stage .word-big')
        self.assertIn(w1['word'], pg.locator('.stage .word-big').inner_text())
        self.advance_learn_to_write(pg, w1); self.finish_write(pg)
        pg.wait_for_selector('.stage .sentence-card')
        self.assertIn('填空题', pg.locator('.stage-tag').inner_text())
        self.assert_no_word(pg, w1['word'])
        missing = self.cloze_missing(w1)
        self.assertEqual(pg.locator('.cl-inline .cl-box.blank').count(), len(missing))
        self.assertEqual(pg.locator('.cl-inline .cl-box.fixed').count(), len(w1['word'].replace(' ', '')) - len(missing))
        self.assertTrue(pg.locator('.stage .tile-row.small .tile').count() >= len(missing) + 1)  # 至少 1 个干扰字母
        # 未填完前仍不出现完整答案
        for ch in missing[:-1]:
            self.click_tile(pg, ch)
            self.assert_no_word(pg, w1['word'])
        self.assertEqual(pg.locator('[data-action="cloze-reset"]').count(), 1)
        pg.click('[data-action="cloze-reset"]')  # 重置后重新填
        for ch in missing: self.click_tile(pg, ch)
        pg.wait_for_selector('.feedback-slot.ok')
        pg.click('[data-action="practice-next"]'); self.wait_hash(pg, 'today-done')
        st = self.stored_state(pg)
        self.assertEqual(st['dailyLog'][date.today().isoformat()]['newWordIds'], [w0['wordId'], w1['wordId']])
        # 选择题/填空各 1 题，每词只练 1 题
        self.assertEqual(st['words'][w0['wordId']]['status'], 'completed')
        self.assertEqual(st['words'][w1['wordId']]['status'], 'completed')

    def test_05_study_exit_resume_and_six_steps_not_counted(self):
        pg = self.page
        self.onboard(pg, count=2)
        w0, w1 = BOOK['words'][0], BOOK['words'][1]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.advance_learn_to_write(pg, w0); self.finish_write(pg)
        # 现在在练（第 7 步），退出：未完成不计分
        self.assertIn('练', pg.locator('.stage-tag').inner_text())
        pg.click('[data-action="exit-study"]'); self.wait_hash(pg, 'home')
        txt = pg.locator('.new-card').inner_text()
        self.assertIn('学习中', txt); self.assertIn('已完成 0 / 2', txt); self.assertIn('继续学习', txt)
        st = self.stored_state(pg)
        self.assertEqual(st['words'][w0['wordId']]['status'], 'inProgress')
        self.assertNotIn('completed', str(st['words'][w0['wordId']]['status']))
        self.assertEqual(st['dailyLog'], {})
        self.assertEqual(st['reviews'], {})
        # 再次点击继续学习，应回到同一词当前步骤（练），不从头开始
        pg.click('[data-action="resume-study"]'); self.wait_hash(pg, 'study')
        self.assertIn('练', pg.locator('.stage-tag').inner_text())
        self.assertIn('新词 1 / 2', pg.locator('.study-progress').inner_text())
        self.finish_practice(pg, w0)
        # 自动进入第 2 个词学阶段
        pg.wait_for_selector('.stage .word-big')
        self.assertIn(w1['word'], pg.locator('.stage .word-big').inner_text())
        st2 = self.stored_state(pg)
        self.assertEqual(st2['words'][w0['wordId']]['status'], 'completed')
        self.assertEqual(len(st2['dailyLog'][date.today().isoformat()]['newWordIds']), 1)
        self.assertIn('新词 2 / 2', pg.locator('.study-progress').inner_text())
        pg.click('[data-action="exit-study"]'); self.wait_hash(pg, 'home')
        self.assertIn('已完成 1 / 2', pg.locator('.new-card').inner_text())

    def test_06_read_and_write_three_failures_show_skip(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        pg.click('[data-action="study-next"]')  # 读
        pg.evaluate("window.__mockSpeechResult = 'fail'")
        for i in range(3):
            pg.click('[data-action="toggle-record"]'); pg.wait_for_selector('.mic-btn.recording')
            pg.click('[data-action="toggle-record"]'); pg.wait_for_selector('[data-action="detect-read"]')
            pg.click('[data-action="detect-read"]'); pg.wait_for_selector('.feedback-slot.bad')
            if i < 2: self.assertEqual(pg.locator('[data-action="skip-step"]').count(), 0)
        self.assertEqual(pg.locator('[data-action="skip-step"]').count(), 1)
        self.assertIn('3', pg.locator('.feedback-slot.bad').inner_text())
        pg.click('[data-action="skip-step"]'); pg.wait_for_timeout(80)
        self.assertIn('义', pg.locator('.stage-tag').inner_text())
        # 义、拆、拼正常通过
        self.click_opt(pg, w['meaningZh']); pg.wait_for_selector('[data-action="study-next"]'); pg.click('[data-action="study-next"]')
        for p in self.syllable_parts(w): self.click_tile(pg, p, 'big')
        pg.wait_for_selector('.feedback-slot.ok'); pg.click('[data-action="study-next"]')
        for ch in self.word_letters(w): self.click_tile(pg, ch)
        pg.wait_for_selector('.feedback-slot.ok'); pg.click('[data-action="study-next"]')
        # 写：连续 3 次失败出现跳过
        pg.wait_for_selector('#write-canvas')
        pg.evaluate("window.__mockHandwritingResult = 'fail'")
        for i in range(3):
            pg.click('[data-action="check-write"]'); pg.wait_for_selector('#write-feedback .feedback-slot.bad')
            if i < 2: self.assertEqual(pg.locator('#write-actions [data-action="skip-step"]').count(), 0)
        self.assertEqual(pg.locator('#write-actions [data-action="skip-step"]').count(), 1)
        pg.click('#write-actions [data-action="skip-step"]'); pg.wait_for_timeout(80)
        self.assertIn('练', pg.locator('.stage-tag').inner_text())

    def test_07_practice_wrong_choice_reveals_correct_and_can_finish(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.advance_learn_to_write(pg, w); self.finish_write(pg)
        self.finish_practice(pg, w, wrong_first=True)
        self.wait_hash(pg, 'today-done')
        st = self.stored_state(pg)
        self.assertEqual(st['words'][w['wordId']]['status'], 'completed')

    def test_08_speech_rate_setting_autoplay_and_persistence(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        self.go(pg, 'plan-daily'); pg.click('[data-action="go"][data-route="settings"]'); self.wait_hash(pg, 'settings')
        self.assertIn('美式标准音', pg.locator('.content').inner_text())
        self.assertIn('固定开启', pg.locator('.content').inner_text())
        self.assertIn('0.5× – 1.25×', pg.locator('.content').inner_text())
        # 调整语速为 0.5x
        pg.evaluate("""() => { const el = document.getElementById('speech-rate'); el.value = '0.5'; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); }""")
        pg.wait_for_function("() => document.getElementById('speech-rate-val').textContent.includes('0.50')")
        pg.evaluate("delete window.__lastSpoken; window.__spokenLog = []")
        pg.click('[data-action="test-voice"]'); pg.wait_for_timeout(60)
        last = pg.evaluate('window.__lastSpoken')
        self.assertEqual(last['text'], 'holiday'); self.assertAlmostEqual(last['speed'], 0.5); self.assertAlmostEqual(last['rate'], 0.5)
        pg.reload(); pg.wait_for_selector('.tabbar')
        self.go(pg, 'plan-daily'); pg.click('[data-action="go"][data-route="settings"]'); self.wait_hash(pg, 'settings')
        self.assertEqual(pg.locator('#speech-rate').input_value(), '0.5')
        self.assertIn('0.50×', pg.locator('#speech-rate-val').inner_text())
        # 用 0.5x 进入学阶段自动播报
        self.go(pg, 'home'); pg.evaluate("window.__spokenLog = []")
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study'); pg.wait_for_timeout(60)
        last = pg.evaluate('window.__lastSpoken')
        self.assertEqual(last['text'], w['word']); self.assertAlmostEqual(last['speed'], 0.5)
        # 修改为 1.25x 后进入读阶段按新语速播放
        pg.click('[data-action="exit-study"]'); self.wait_hash(pg, 'home')
        self.go(pg, 'plan-daily'); pg.click('[data-action="go"][data-route="settings"]'); self.wait_hash(pg, 'settings')
        pg.evaluate("""() => { const el = document.getElementById('speech-rate'); el.value = '1.25'; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); }""")
        self.go(pg, 'home'); pg.click('[data-action="resume-study"]'); self.wait_hash(pg, 'study')
        pg.evaluate("window.__spokenLog = []")
        pg.click('[data-action="study-next"]'); pg.wait_for_timeout(60)
        last = pg.evaluate('window.__lastSpoken')
        self.assertEqual(last['text'], w['word']); self.assertAlmostEqual(last['speed'], 1.25)

    # ================= Stage 3: 复习 =================
    def test_09_review_plan_two_forms_resume_and_done(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w); self.wait_hash(pg, 'today-done')
        pg.click('[data-action="go"][data-route="review-plan"]'); self.wait_hash(pg, 'review-plan')
        txt = pg.locator('.content').inner_text()
        self.assertEqual(pg.locator('.review-summary .num').inner_text().strip(), '1')
        self.assertIn('今日新学 1', txt); self.assertIn('今天到期 0', txt); self.assertIn('过期未复习 0', txt)
        self.assertIn('go jogging', txt)
        pg.click('[data-action="start-review"]'); self.wait_hash(pg, 'review')
        st = self.state(pg); s = st['sessions']['review']
        self.assertEqual(len(s['queue']), 1)
        forms = s['queue'][0]['forms']
        self.assertEqual(len(forms), 2); self.assertEqual(len(set(forms)), 2)
        self.assertIn('复习 1 / 1', pg.locator('.study-progress').inner_text())
        self.assertIn('形式 1 / 2', pg.locator('.content').inner_text())
        first = self.solve_review_form(pg, force_eval='again')  # 若为看中文则点「没记住」
        # 完成 1 个形式后退出：该词未完成，记录不增加
        pg.click('[data-action="exit-review"]'); self.wait_hash(pg, 'review-plan')
        self.assertIn('继续复习', pg.locator('[data-action="start-review"]').inner_text())
        st = self.stored_state(pg)
        self.assertEqual(st['dailyLog'][date.today().isoformat()].get('reviewWordIds', []), [])
        self.assertEqual(len(st['sessions']['review']['queue'][0]['completedForms']), 1)
        pg.click('[data-action="start-review"]'); self.wait_hash(pg, 'review')
        st = self.state(pg); s = st['sessions']['review']
        self.assertEqual(s['wordIndex'], 0); self.assertEqual(s['formIndex'], 1)
        second = self.solve_review_form(pg)
        self.assertNotEqual(first, second)
        self.wait_hash(pg, 'review-done')
        txt = pg.locator('.content').inner_text()
        self.assertIn('今日复习完成', txt); self.assertIn('今天共复习 1 个词', txt)
        st = self.stored_state(pg)
        self.assertIn(w['wordId'], st['dailyLog'][date.today().isoformat()]['reviewWordIds'])
        self.assertIsNone(st['sessions']['review'])
        pg.click('[data-action="go"][data-route="home"]'); self.wait_hash(pg, 'home')
        self.go(pg, 'review-plan')
        self.assertEqual(pg.locator('.review-summary .num').inner_text().strip(), '0')
        self.assertTrue(pg.locator('[data-action="start-review"]').is_disabled())

    def test_10_review_all_five_forms_and_meaning_rules(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w); self.wait_hash(pg, 'today-done')
        pg.click('[data-action="go"][data-route="review-plan"]'); self.wait_hash(pg, 'review-plan')
        pg.click('[data-action="start-review"]'); self.wait_hash(pg, 'review')
        # 为覆盖 5 种形式，固定该词本次复习队列的抽题组合（真实抽题随机性由领域单测覆盖）
        pg.evaluate("""() => {
            const st = window.__DAILY_WORDS__.getState();
            const wid = st.sessions.review.queue[0].wordId;
            st.sessions.review.queue = [
              {wordId: wid, stage: 0, forms: ['meaning','letterSort'], completedForms: []},
              {wordId: wid, stage: 0, forms: ['handwriting','choice'], completedForms: []},
              {wordId: wid, stage: 0, forms: ['cloze','letterSort'], completedForms: []}
            ];
            st.sessions.review.wordIndex = 0; st.sessions.review.formIndex = 0;
            window.__spokenLog = []; window.__lastSpoken = null;
            window.dispatchEvent(new HashChangeEvent('hashchange'));
        }""")
        pg.wait_for_selector('[data-action="review-reveal"]')
        # 看中文：看答案前不出现英文、不自动发音
        self.assert_no_word(pg, w['word'])
        self.assertNotIn(w['word'].lower(), pg.locator('#app').inner_text().lower())
        self.assertEqual(pg.evaluate('window.__spokenLog'), [])
        self.assertIn(w['meaningZh'], pg.locator('.meaning-box').inner_text())
        pg.click('[data-action="review-reveal"]'); pg.wait_for_selector('[data-action="review-self-eval"]')
        self.assertIn(w['word'], pg.locator('.word-big').inner_text())
        self.assertIn(w['phoneticUS'], pg.locator('.phon').inner_text())
        self.assertIn(w['word'], pg.evaluate('window.__spokenLog'))
        # 选「没记住」仍进入第 2 种形式
        pg.locator('[data-action="review-self-eval"]', has_text='没记住').first.click(); pg.wait_for_timeout(120)
        form, _, _, s = self.review_form_info(pg)
        self.assertEqual((s['wordIndex'], s['formIndex'], form), (0, 1, 'letterSort'))
        self.solve_review_form(pg)  # letterSort
        # 第二项：手写 + 选择
        pg.wait_for_timeout(80)
        self.assertEqual(self.review_form_info(pg)[0], 'handwriting')
        self.solve_review_form(pg)
        pg.wait_for_timeout(80)
        self.assertEqual(self.review_form_info(pg)[0], 'choice')
        self.solve_review_form(pg)
        # 第三项：填空 + 字母排序
        pg.wait_for_timeout(80)
        self.assertEqual(self.review_form_info(pg)[0], 'cloze')
        self.solve_review_form(pg)
        pg.wait_for_timeout(80)
        self.assertEqual(self.review_form_info(pg)[0], 'letterSort')
        self.solve_review_form(pg)
        self.wait_hash(pg, 'review-done')
        st = self.stored_state(pg)
        self.assertEqual(st['dailyLog'][date.today().isoformat()]['reviewWordIds'], [w['wordId']])

    # ================= Stage 4: 听写 / 跟读 =================
    def test_11_dictation_settings_defaults_ranges_disabled_and_memory(self):
        pg = self.page
        self.onboard(pg, count=1)
        self.go(pg, 'dictation')
        self.assertEqual(pg.locator('[data-action="dict-source"][data-source="todayNew"]').is_disabled(), True)
        self.assertEqual(pg.locator('[data-action="dict-source"][data-source="todayReview"]').is_disabled(), True)
        self.assertEqual(pg.locator('[data-action="dict-source"][data-source="unit"]').is_disabled(), False)
        self.assertEqual(pg.locator('.seg [data-action="dict-mode"][data-mode="dictation"].active').count(), 1)
        self.assertEqual(pg.locator('#dict-repeat-val').inner_text().strip(), '2')
        self.assertEqual(pg.locator('#dict-interval-val').inner_text().strip(), '5 秒')
        # 范围 1-5 与 1-30
        for _ in range(10): pg.click('[data-action="dict-repeat"][data-delta="1"]')
        self.assertEqual(pg.locator('#dict-repeat-val').inner_text().strip(), '5')
        for _ in range(10): pg.click('[data-action="dict-repeat"][data-delta="-1"]')
        self.assertEqual(pg.locator('#dict-repeat-val').inner_text().strip(), '1')
        for _ in range(35): pg.click('[data-action="dict-interval"][data-delta="1"]')
        self.assertEqual(pg.locator('#dict-interval-val').inner_text().strip(), '30 秒')
        for _ in range(35): pg.click('[data-action="dict-interval"][data-delta="-1"]')
        self.assertEqual(pg.locator('#dict-interval-val').inner_text().strip(), '1 秒')
        # 改为：4 遍、3 秒、跟读、Unit 3
        for _ in range(3): pg.click('[data-action="dict-repeat"][data-delta="1"]')
        for _ in range(2): pg.click('[data-action="dict-interval"][data-delta="1"]')
        pg.click('[data-action="dict-mode"][data-mode="follow"]')
        pg.click('[data-action="dict-source"][data-source="unit"]'); pg.wait_for_selector('#dict-unit-select')
        pg.select_option('#dict-unit-select', 'u3'); pg.wait_for_timeout(80)
        self.assertEqual(pg.locator('.card-h .pill').first.inner_text().strip(), '15 个词')
        # 离开再进入：记住设置
        self.go(pg, 'home'); self.go(pg, 'dictation')
        self.assertEqual(pg.locator('.seg [data-action="dict-mode"][data-mode="follow"].active').count(), 1)
        self.assertEqual(pg.locator('#dict-repeat-val').inner_text().strip(), '4')
        self.assertEqual(pg.locator('#dict-interval-val').inner_text().strip(), '3 秒')
        self.assertEqual(pg.locator('#dict-unit-select').input_value(), 'u3')
        self.assertEqual(pg.locator('[data-action="dict-source"][data-source="unit"].active').count(), 1)
        st = self.stored_state(pg)
        self.assertEqual(st['dictation']['lastRepeatCount'], 4)
        self.assertEqual(st['dictation']['lastIntervalSeconds'], 3)
        self.assertEqual(st['dictation']['lastMode'], 'follow')
        self.assertEqual(st['dictation']['lastUnitId'], 'u3')

    def test_12_dictation_play_pause_exit_follow_done_check_and_stats_unchanged(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w); self.wait_hash(pg, 'today-done')
        self.go(pg, 'dictation')
        self.assertFalse(pg.locator('[data-action="dict-source"][data-source="todayNew"]').is_disabled())
        self.assertEqual(pg.locator('.card-h .pill').first.inner_text().strip(), '1 个词')
        pg.click('[data-action="dict-mode"][data-mode="follow"]')
        for _ in range(4): pg.click('[data-action="dict-interval"][data-delta="-1"]')
        self.assertEqual(pg.locator('#dict-interval-val').inner_text().strip(), '1 秒')
        before = self.stored_state(pg)
        # 放慢时间，便于测试暂停/退出
        pg.evaluate("window.__TEST_TIME_SCALE__ = 1; window.__spokenLog = []; window.__lastSpoken = null")
        pg.click('[data-action="dict-start"]'); self.wait_hash(pg, 'dictation/play'); pg.wait_for_selector('#play-status')
        txt = pg.locator('.content').inner_text()
        self.assertNotIn(w['word'].lower(), txt.lower())
        self.assertNotIn(w['phoneticUS'], txt)
        self.assertNotIn(w['meaningZh'], txt)
        self.assertIn('跟读', txt)
        pg.wait_for_function("() => document.getElementById('play-status').textContent.includes('跟读中 · 轮到你读')", timeout=2500)
        self.assertEqual(pg.locator('#play-countdown').inner_text().strip(), '1 秒')
        # 暂停：停住并保留状态
        pg.click('#dict-pause-btn'); pg.wait_for_function("() => document.getElementById('play-status').textContent === '已暂停'")
        d1 = pg.evaluate('window.__DAILY_WORDS__.getUi().dictation')
        self.assertTrue(d1['paused']); self.assertEqual(d1['index'], 0); self.assertEqual(d1['repeatIndex'], 0)
        pg.wait_for_timeout(350)
        d2 = pg.evaluate('window.__DAILY_WORDS__.getUi().dictation')
        self.assertEqual((d2['index'], d2['repeatIndex']), (0, 0))
        self.assertEqual(pg.locator('#play-status').inner_text().strip(), '已暂停')
        # 继续
        pg.click('#dict-pause-btn')
        pg.wait_for_function("() => document.getElementById('play-status').textContent.includes('跟读中')", timeout=2000)
        self.assertFalse(pg.evaluate('window.__DAILY_WORDS__.getUi().dictation.paused'))
        # 退出：二次确认，取消不退出
        pg.click('[data-action="dict-exit"]'); pg.wait_for_selector('.modal')
        self.assertIn('退出本次听写？', pg.locator('.modal').inner_text())
        pg.click('[data-action="modal-cancel"]'); pg.wait_for_timeout(80)
        self.assertEqual(pg.locator('.modal').count(), 0)
        self.assertEqual(pg.evaluate('location.hash'), '#/dictation/play')
        pg.click('[data-action="dict-exit"]'); pg.wait_for_selector('.modal')
        pg.click('[data-action="modal-confirm"]'); self.wait_hash(pg, 'dictation')
        # 快速完成一次（时间缩放 0.01）
        pg.evaluate("window.__TEST_TIME_SCALE__ = 0.01; window.__spokenLog = []")
        pg.click('[data-action="dict-start"]'); self.wait_hash(pg, 'dictation/play')
        self.wait_hash(pg, 'dictation/done', timeout=5000)
        done_txt = pg.locator('.content').inner_text()
        self.assertIn('来源：今日新词', done_txt); self.assertIn('1 个词', done_txt)
        self.assertIn('2 遍', done_txt); self.assertIn('1 秒', done_txt)
        for action in ['dict-check', 'dict-replay']:
            self.assertEqual(pg.locator(f'[data-action="{action}"]').count() >= 1, True)
        self.assertGreaterEqual(pg.locator('[data-action="go"][data-route="home"]').count(), 1)
        self.assertIn(w['word'], pg.evaluate('window.__spokenLog'))
        after = self.stored_state(pg)
        self.assertEqual(after['dailyLog'], before['dailyLog'])
        self.assertEqual(after['reviews'], before['reviews'])
        self.assertEqual(after['words'], before['words'])
        # 检查词表
        pg.click('[data-action="dict-check"]'); self.wait_hash(pg, 'dictation/check')
        txt = pg.locator('.content').inner_text()
        self.assertIn('共 1 个词', txt); self.assertIn('01', txt); self.assertIn(w['word'], txt); self.assertIn(w['phoneticUS'], txt)
        self.assertEqual(pg.locator('[data-action="speak-check-word"]').count(), 1)
        pg.evaluate("window.__lastSpoken = null")
        pg.click('[data-action="speak-check-word"]'); pg.wait_for_timeout(60)
        self.assertEqual(pg.evaluate('window.__lastSpoken.text'), w['word'])
        self.assertEqual(pg.locator('[data-action="dict-replay"]').count(), 1)
        self.assertGreaterEqual(pg.locator('[data-action="go"][data-route="home"]').count(), 1)
        self.assertLessEqual(pg.locator('[data-action="dict-replay"]').count(), 1)  # 检查页不自动开始播放
        after_check = self.stored_state(pg)
        self.assertEqual(after_check['dailyLog'], before['dailyLog'])
        # 返回完成页 -> 再听一遍
        pg.click('[data-action="go"][data-route="dictation/done"]'); self.wait_hash(pg, 'dictation/done')
        pg.evaluate("window.__TEST_TIME_SCALE__ = 0.01")
        pg.click('[data-action="dict-replay"]'); self.wait_hash(pg, 'dictation/play')
        self.wait_hash(pg, 'dictation/done', timeout=5000)
        self.assertEqual(self.stored_state(pg)['dailyLog'], before['dailyLog'])
        pg.click('[data-action="go"][data-route="home"]'); self.wait_hash(pg, 'home')
        self.assertIn('今日学习概览', pg.locator('.content').inner_text())

    # ================= Stage 5: 我的（计划 / 统计 / 设置） =================
    def test_13_plan_reflow_completed_day_and_overdue(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w); self.wait_hash(pg, 'today-done')
        pg.click('[data-action="go"][data-route="home"]'); self.wait_hash(pg, 'home')
        self.go(pg, 'plan-daily')
        self.assertIn('DAY 1', pg.locator('.content').inner_text())
        self.assertEqual(pg.locator('[data-action="open-day"][data-day-id="day-1"] .pill').inner_text().strip().startswith('已完成'), True)
        before = self.stored_state(pg)
        day1_before = before['plan']['days'][0]
        today = date.today().isoformat()
        # 已完成 DAY 可查看词表
        pg.click('[data-action="open-day"][data-day-id="day-1"]'); pg.wait_for_selector('.modal')
        self.assertIn('DAY 1 · 已完成', pg.locator('.modal').inner_text())
        self.assertIn(w['word'], pg.locator('.modal').inner_text())
        pg.click('[data-action="modal-cancel"]'); pg.wait_for_timeout(60)
        # 修改每日新词数为 5：只重排未开始的 DAY
        for _ in range(4): pg.click('[data-action="plan-count"][data-delta="1"]')
        pg.wait_for_timeout(100)
        st = self.stored_state(pg)
        self.assertEqual(st['plan']['dailyNewCount'], 5)
        self.assertEqual(st['plan']['days'][0], day1_before)
        self.assertEqual(len(st['plan']['days']), 1 + 25)  # 剩余 123 词 / 5 => 25 天
        self.assertEqual(len(st['plan']['days'][1]['wordIds']), 5)
        self.assertEqual(st['plan']['days'][1]['plannedDate'], today)
        self.assertEqual(len(st['plan']['days'][-1]['wordIds']), 3)
        self.assertEqual(st['plan']['days'][-1]['status'], 'notStarted')
        for d in st['plan']['days'][1:]:
            self.assertEqual(d['status'], 'notStarted')
        # 点未开始 DAY 直接进入该 DAY 学习
        pg.click('[data-action="open-day"][data-day-id="day-2"]'); self.wait_hash(pg, 'study')
        w2 = WORDS[st['plan']['days'][1]['wordIds'][0]]
        self.assertEqual(pg.locator('.stage .word-big').inner_text().strip(), w2['word'])
        self.assertIn('新词 1 / 5', pg.locator('.study-progress').inner_text())
        pg.click('[data-action="exit-study"]'); self.wait_hash(pg, 'home')
        # 未完成 DAY 跨天自动成为今日新词
        pg.evaluate("""() => {
            const st = window.__DAILY_WORDS__.getState();
            const d = new Date(); d.setDate(d.getDate() - 1);
            const y = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
            st.plan.days[1].plannedDate = y;
            window.dispatchEvent(new HashChangeEvent('hashchange'));
        }""")
        pg.wait_for_selector('.new-card')
        self.assertIn('DAY 2', pg.locator('.new-card').inner_text())
        self.assertIn('继续学习', pg.locator('.new-card').inner_text())

    def test_14_stats_calendar_month_switch_and_mode_progress_preserved(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w); self.wait_hash(pg, 'today-done')
        pg.click('[data-action="go"][data-route="review-plan"]'); self.wait_hash(pg, 'review-plan')
        pg.click('[data-action="start-review"]'); self.wait_hash(pg, 'review')
        self.complete_review_session(pg); self.wait_hash(pg, 'review-done')
        pg.click('[data-action="go"][data-route="home"]'); self.wait_hash(pg, 'home')
        self.go(pg, 'plan-daily'); pg.click('[data-action="go"][data-route="stats"]'); self.wait_hash(pg, 'stats')
        cards = pg.locator('.stat-card .num').all_inner_texts()
        self.assertEqual([re.match(r'\d+', c).group(0) for c in cards], ['1', '1', '1'])
        self.assertGreaterEqual(pg.locator('.cal-cell.has').count(), 1)
        today = date.today().isoformat()
        self.assertEqual(pg.locator(f'.cal-cell[data-date="{today}"]').get_attribute('class').find('has') >= 0, True)
        # 点今天看详情
        pg.click(f'.cal-cell[data-date="{today}"]'); pg.wait_for_timeout(80)
        detail = pg.locator('.cal-detail').inner_text()
        self.assertIn('新学 1', detail); self.assertIn('复习 1', detail); self.assertIn(w['word'], detail)
        self.assertIn('有效学习日', detail)
        # 点前一天：无记录
        y = (date.today() - timedelta(days=1)).isoformat()
        if pg.locator(f'.cal-cell[data-date="{y}"]').count():
            pg.click(f'.cal-cell[data-date="{y}"]'); pg.wait_for_timeout(80)
            detail = pg.locator('.cal-detail').inner_text()
            self.assertIn('新学 0', detail); self.assertIn('复习 0', detail); self.assertNotIn('有效学习日', detail)
        # 翻月
        head_before = pg.locator('.cal-head .card-title').inner_text()
        pg.click('[data-action="cal-prev"]'); pg.wait_for_timeout(80)
        head_prev = pg.locator('.cal-head .card-title').inner_text()
        self.assertNotEqual(head_prev, head_before)
        pg.click('[data-action="cal-next"]'); pg.wait_for_timeout(80)
        self.assertEqual(pg.locator('.cal-head .card-title').inner_text(), head_before)
        # 切到单元学：进度/统计/日历数据不变，计划学设置隐藏
        before = self.stored_state(pg)
        self.go(pg, 'plan-daily'); pg.click('[data-action="plan-mode"][data-mode="unit"]'); pg.wait_for_timeout(100)
        self.assertNotIn('每天 1 个新词', pg.locator('.content').inner_text())
        self.assertIn('Unit 2', pg.locator('.content').inner_text())
        after = self.stored_state(pg)
        self.assertEqual(after['plan']['mode'], 'unit')
        self.assertEqual(after['words'], before['words'])
        self.assertEqual(after['reviews'], before['reviews'])
        self.assertEqual(after['dailyLog'], before['dailyLog'])
        self.assertEqual(after['plan']['days'], before['plan']['days'])
        self.assertEqual(after['plan']['dailyNewCount'], before['plan']['dailyNewCount'])
        self.go(pg, 'home'); self.assertIn('单元学', pg.locator('.new-card').inner_text())

    # ================= Stage 6: 数据备份、恢复、导入、离线 =================
    def test_15_settings_export_restore_with_confirm(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w); self.wait_hash(pg, 'today-done')
        pg.click('[data-action="go"][data-route="home"]'); self.wait_hash(pg, 'home')
        self.go(pg, 'plan-daily'); pg.click('[data-action="go"][data-route="settings"]'); self.wait_hash(pg, 'settings')
        self.assertIn('数据与备份', pg.locator('.content').inner_text())
        self.assertIn('最近备份', pg.locator('.content').inner_text())
        self.assertIn('已开启', pg.locator('.content').inner_text())
        with pg.expect_download() as di:
            pg.click('[data-action="export-data"]')
        download = di.value
        self.assertRegex(download.suggested_filename, r'^每日单词-备份-\d{8}-\d{6}\.json$')
        data = json.loads(Path(download.path()).read_text(encoding='utf-8'))
        self.assertEqual(data['schemaVersion'], 1)
        self.assertNotIn('__wordIds', data)
        self.assertIn('plan', data); self.assertIn('settings', data); self.assertIn('words', data)
        self.assertIn('reviews', data); self.assertIn('dailyLog', data)
        self.assertEqual(sum(1 for x in data['words'].values() if x.get('status') == 'completed'), 1)
        self.assertNotIn('audio', json.dumps(data).lower())
        self.assertNotIn('account', json.dumps(data).lower())
        # 从旧备份恢复：有确认步骤；恢复前自动备份当前状态
        backups_before = pg.evaluate("k => JSON.parse(localStorage.getItem(k) || '[]').length", BACKUP_KEY)
        pg.click('[data-action="open-restore"]'); pg.wait_for_selector('.modal')
        btns = pg.locator('.modal [data-action="restore-backup"]')
        self.assertGreaterEqual(btns.count(), 2)
        btns.last.click(); pg.wait_for_timeout(80)
        self.assertIn('恢复这份备份？', pg.locator('.modal').inner_text())
        self.assertIn('恢复前会自动备份当前状态', pg.locator('.modal').inner_text())
        pg.click('[data-action="modal-confirm"]'); self.wait_hash(pg, 'home')
        pg.wait_for_selector('.tabbar')
        st = self.stored_state(pg)
        self.assertEqual(sum(1 for x in st['words'].values() if x.get('status') == 'completed'), 0)
        backups_after = pg.evaluate("k => JSON.parse(localStorage.getItem(k) || '[]').length", BACKUP_KEY)
        self.assertGreaterEqual(backups_after, min(2, backups_before))
        self.assertEqual(pg.locator('.new-card').inner_text().find('DAY 1') >= 0, True)
        card_txt = pg.locator('.new-card').inner_text()
        self.assertTrue(('开始学习' in card_txt) or ('继续学习' in card_txt))
        self.assertNotIn('已完成 1 / 1', card_txt)

    def test_16_import_valid_invalid_and_corrupt_state_recovery(self):
        pg = self.page
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w); self.wait_hash(pg, 'today-done')
        pg.click('[data-action="go"][data-route="home"]'); self.wait_hash(pg, 'home')
        self.go(pg, 'plan-daily'); pg.click('[data-action="go"][data-route="settings"]'); self.wait_hash(pg, 'settings')
        with pg.expect_download() as di:
            pg.click('[data-action="export-data"]')
        export_path = di.value.path()
        # 全新数据环境导入
        ctx2 = self.browser.new_context(viewport={'width': 1180, 'height': 840})
        pg2 = ctx2.new_page()
        pg2.add_init_script("window.__TEST_SPEECH__=true; window.__TEST_RECORDER__=true; window.__mockSpeechResult='pass'; window.__mockHandwritingResult='pass';")
        pg2.goto(self.url); self.onboard(pg2, count=1)
        pg2.click('[data-action="tab"][data-route="plan-daily"]'); pg2.wait_for_timeout(80)
        pg2.click('[data-action="go"][data-route="settings"]'); self.wait_hash(pg2, 'settings')
        pg2.set_input_files('#import-file', export_path); pg2.wait_for_selector('.modal')
        self.assertIn('导入备份文件', pg2.locator('.modal').inner_text())
        pg2.click('[data-action="modal-confirm"]'); self.wait_hash(pg2, 'home'); pg2.wait_for_selector('.tabbar')
        st2 = self.stored_state(pg2)
        self.assertEqual(sum(1 for x in st2['words'].values() if x.get('status') == 'completed'), 1)
        self.assertTrue(st2['plan']['onboardingDone'])
        self.assertEqual(st2['dailyLog'][date.today().isoformat()]['newWordIds'], [w['wordId']])
        # 无效导入：不改动当前数据并提示
        bad_path = str(ROOT / 'tests' / 'e2e' / '_tmp_invalid_import.json')
        Path(bad_path).write_text(json.dumps({'schemaVersion': 1, 'plan': {'mode': 'daily'}}), encoding='utf-8')
        try:
            self.go(pg2, 'plan-daily')
            pg2.click('[data-action="go"][data-route="settings"]'); self.wait_hash(pg2, 'settings')
            before_txt = json.dumps(st2, sort_keys=True)
            pg2.set_input_files('#import-file', bad_path); pg2.wait_for_selector('.modal')
            self.assertIn('导入失败', pg2.locator('.modal').inner_text())
            pg2.click('[data-action="modal-cancel"]'); pg2.wait_for_timeout(80)
            st2b = self.stored_state(pg2)
            self.assertEqual(json.dumps(st2b, sort_keys=True), before_txt)
            # 损坏 state.json：自动回退最近有效备份，不崩溃
            pg2.evaluate("k => localStorage.setItem(k, '{bad json')", STATE_KEY)
            pg2.reload(); pg2.wait_for_selector('.tabbar')
            self.assertNotEqual(pg2.locator('.onboard').count(), 1)
            pg2.wait_for_timeout(80)
            st_rec = pg2.evaluate("window.__DAILY_WORDS__.getState()")
            self.assertEqual(sum(1 for x in st_rec['words'].values() if x.get('status') == 'completed'), 1)
            self.go(pg2, 'home')
            home_txt = pg2.locator('.content').inner_text()
            self.assertIn('今日新词已完成', home_txt)
            self.assertIn('新学 1', home_txt)
            # 无备份且损坏：创建全新状态进入欢迎页
            ctx3 = self.browser.new_context(viewport={'width': 1180, 'height': 840})
            pg3 = ctx3.new_page(); pg3.goto(self.url); pg3.wait_for_selector('.onboard')
            pg3.evaluate("k => localStorage.setItem(k, '{bad json')", STATE_KEY)
            pg3.reload(); pg3.wait_for_selector('.onboard')
            self.assertEqual(pg3.locator('[data-action="start-onboarding"]').count(), 1)
            ctx3.close()
        finally:
            try: os.remove(bad_path)
            except OSError: pass
        ctx2.close()

    def test_17_manifest_icons_and_offline_pwa(self):
        # 静态 PWA 资源
        base = f'http://127.0.0.1:{self.port}/'
        manifest = json.loads(urllib.request.urlopen(base + 'manifest.webmanifest').read().decode('utf-8'))
        self.assertEqual(manifest['display'], 'standalone')
        self.assertIn('name', manifest); self.assertIn('short_name', manifest)
        for icon in manifest['icons']:
            data = urllib.request.urlopen(base + icon['src'].lstrip('./')).read()
            self.assertGreater(len(data), 500)
        sw = urllib.request.urlopen(base + 'sw.js').read().decode('utf-8')
        for asset in ['./index.html', './js/app.js', './js/wordbook.js', './icons/icon-192.png']:
            self.assertIn(asset, sw)
        html = urllib.request.urlopen(base + 'index.html').read().decode('utf-8')
        self.assertIn('rel="manifest"', html); self.assertIn('apple-mobile-web-app-capable', html)
        self.assertNotIn('http://', html); self.assertNotIn('https://', html)
        # 真实离线：注册 SW、断网重载、离线完成新学 + 复习 + 听写
        pg = self.page
        pg.goto(self.url); pg.wait_for_selector('.onboard')
        pg.evaluate("() => navigator.serviceWorker.ready.then(() => true)")
        pg.reload(); pg.wait_for_selector('.onboard'); pg.wait_for_timeout(150)
        self.assertTrue(pg.evaluate("() => !!navigator.serviceWorker.controller"))
        self.context.set_offline(True)
        pg.reload(); pg.wait_for_selector('.onboard')
        self.onboard(pg, count=1)
        w = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w); self.wait_hash(pg, 'today-done')
        pg.click('[data-action="go"][data-route="review-plan"]'); self.wait_hash(pg, 'review-plan')
        pg.click('[data-action="start-review"]'); self.wait_hash(pg, 'review')
        self.complete_review_session(pg); self.wait_hash(pg, 'review-done')
        pg.click('[data-action="go"][data-route="dictation"]'); self.wait_hash(pg, 'dictation')
        for _ in range(4): pg.click('[data-action="dict-interval"][data-delta="-1"]')
        pg.evaluate("window.__TEST_TIME_SCALE__ = 0.01")
        pg.click('[data-action="dict-start"]'); self.wait_hash(pg, 'dictation/play')
        self.wait_hash(pg, 'dictation/done', timeout=5000)
        st = self.stored_state(pg)
        self.assertEqual(st['dailyLog'][date.today().isoformat()]['newWordIds'], [w['wordId']])
        self.assertEqual(st['dailyLog'][date.today().isoformat()]['reviewWordIds'], [w['wordId']])

    def test_18_visual_design_and_responsive_ipad_layout(self):
        pg = self.page
        pg.goto(self.url); pg.wait_for_selector('.onboard')
        onboard = pg.evaluate("""() => {
          const css = el => getComputedStyle(el);
          const shell = css(document.querySelector('.app-shell'));
          const logo = css(document.querySelector('.logo'));
          const card = css(document.querySelector('.onboard .card'));
          const rect = document.querySelector('.onboard .card').getBoundingClientRect();
          return {
            shellBg: shell.backgroundImage,
            logoBg: logo.backgroundImage,
            logoRadius: parseFloat(logo.borderRadius),
            cardBg: card.backgroundImage,
            cardRadius: parseFloat(card.borderRadius),
            cardBottom: rect.bottom,
            overflow: document.documentElement.scrollWidth - window.innerWidth
          };
        }""")
        self.assertIn('radial-gradient', onboard['shellBg'], '全局背景应有层次渐变，而不是单一纯色')
        self.assertIn('linear-gradient', onboard['logoBg'])
        self.assertGreaterEqual(onboard['logoRadius'], 24)
        self.assertIn('linear-gradient', onboard['cardBg'])
        self.assertGreaterEqual(onboard['cardRadius'], 24)
        self.assertLessEqual(onboard['overflow'], 1)
        self.assertLessEqual(onboard['cardBottom'], pg.viewport_size['height'] + 1, '欢迎页主卡片在 iPad 横屏首屏内应完整显示')

        self.onboard(pg, count=10)
        design = pg.evaluate("""() => {
          const css = el => getComputedStyle(el);
          const tabbar = document.querySelector('.tabbar');
          const card = document.querySelector('.new-card');
          const dictCard = document.querySelector('.dict-card');
          const dictBtn = dictCard.querySelector('.btn');
          const tb = tabbar.getBoundingClientRect();
          const dc = dictCard.getBoundingClientRect();
          const db = dictBtn.getBoundingClientRect();
          return {
            tabbarPos: css(tabbar).position,
            tabbarRadius: parseFloat(css(tabbar).borderRadius),
            tabbarBottom: innerHeight - tb.bottom,
            tabbarWidth: tb.width,
            tabbarLeft: tb.left,
            tabbarRight: tb.right,
            tabCount: tabbar.querySelectorAll('.tab').length,
            svgCount: tabbar.querySelectorAll('.tab .ico svg').length,
            activeCount: tabbar.querySelectorAll('.tab.active').length,
            newBg: css(card).backgroundImage,
            newColor: css(card).color,
            newRadius: parseFloat(css(card).borderRadius),
            btnBg: css(card.querySelector('.btn.primary')).backgroundImage,
            btnGapBottom: dc.bottom - db.bottom,
            cardRadius: parseFloat(css(card).borderRadius),
            overflow: document.documentElement.scrollWidth - window.innerWidth
          };
        }""")
        self.assertEqual(design['tabbarPos'], 'fixed')
        self.assertGreaterEqual(design['tabbarRadius'], 24)
        self.assertGreaterEqual(design['tabbarBottom'], 8, '底部导航应悬浮并与屏幕底部留出间距')
        self.assertLess(design['tabbarWidth'], pg.viewport_size['width'] - 100, '底部导航应为居中悬浮 Dock，而不是通栏横条')
        self.assertGreaterEqual(design['tabbarLeft'], 0); self.assertLessEqual(design['tabbarRight'], pg.viewport_size['width'])
        self.assertEqual(design['tabCount'], 4)
        self.assertEqual(design['svgCount'], 4, '底部导航应使用统一线性 SVG 图标')
        self.assertEqual(design['activeCount'], 1)
        self.assertIn('linear-gradient', design['newBg'])
        self.assertEqual(design['newColor'], 'rgb(255, 255, 255)')
        self.assertGreaterEqual(design['newRadius'], 24)
        self.assertIn('linear-gradient', design['btnBg'])
        self.assertGreaterEqual(design['btnGapBottom'], 8, '首页右侧听写按钮应与卡片底边保留内边距')
        self.assertGreaterEqual(design['cardRadius'], 22)
        self.assertLessEqual(design['overflow'], 1)

        routes = ['home', 'review-plan', 'dictation', 'plan-daily', 'stats', 'settings']
        for width, height in [(1180, 840), (1024, 768), (768, 1024)]:
            pg.set_viewport_size({'width': width, 'height': height})
            pg.wait_for_timeout(80)
            for route in routes:
                if route in ('stats', 'settings'):
                    pg.evaluate("r => location.hash = '#/' + r", route)
                    self.wait_hash(pg, route)
                else:
                    self.go(pg, route)
                dims = pg.evaluate("""() => {
                  const c = document.querySelector('.content');
                  const tb = document.querySelector('.tabbar')?.getBoundingClientRect();
                  return {
                    docOverflow: document.documentElement.scrollWidth - window.innerWidth,
                    contentOverflow: c ? c.scrollWidth - c.clientWidth : 0,
                    tbLeft: tb ? tb.left : 0,
                    tbRight: tb ? tb.right : 0
                  };
                }""")
                self.assertLessEqual(dims['docOverflow'], 1, f'{route} @ {width}x{height} 出现横向溢出')
                self.assertLessEqual(dims['contentOverflow'], 2, f'{route} @ {width}x{height} 内容区出现横向溢出')
                if dims['tbRight']:
                    self.assertGreaterEqual(dims['tbLeft'], -1)
                    self.assertLessEqual(dims['tbRight'], width + 1)
        # 学习页在 iPad 横屏与竖屏都不溢出
        pg.set_viewport_size({'width': 768, 'height': 1024})
        self.go(pg, 'home')
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        pg.wait_for_selector('.stage')
        self.assertLessEqual(pg.evaluate("document.documentElement.scrollWidth - window.innerWidth"), 1)
        self.assertLessEqual(pg.evaluate("() => { const c = document.querySelector('.content'); return c.scrollWidth - c.clientWidth; }"), 2)
        self.assertEqual(pg.locator('.stage .word-big').count(), 1)

    def test_19_multiple_child_profiles_switch_wordbook_and_keep_progress(self):
        pg = self.page
        pg.goto(self.url); pg.wait_for_selector('.onboard')
        self.assertIn('沪教版牛津英语 五年级上册（新版）', pg.locator('.content').inner_text())
        self.assertIn('共 2 本', pg.locator('.content').inner_text())
        self.assertIn('学习档案 · 学员 1', pg.locator('.content').inner_text())
        self.onboard(pg, count=10)
        today = date.today().isoformat()

        # 默认 5A 档案先学 1 个词，作为切换后必须保留的进度
        w5 = BOOK['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.complete_study_word(pg, w5)
        pg.click('[data-action="exit-study"]'); self.wait_hash(pg, 'home')
        self.go(pg, 'plan-daily')
        card_txt = pg.locator('#profile-card').inner_text()
        self.assertIn('学习档案', card_txt)
        self.assertIn('学员 1', card_txt)
        self.assertIn('五年级上册 · 已学 1 / 124 词', card_txt)
        self.assertIn('当前使用：学员 1 · 沪教版牛津英语 五年级上册（新版）', card_txt)

        # 给默认档案改名
        pg.click('[data-action="rename-profile"]')
        pg.wait_for_selector('.modal')
        self.assertEqual(pg.locator('.modal h3').inner_text(), '修改档案名称')
        pg.fill('#rename-profile-name', '大宝')
        pg.click('.modal [data-action="modal-confirm"]')
        pg.wait_for_selector('#profile-card')
        self.assertIn('大宝', pg.locator('#profile-card').inner_text())
        self.assertEqual(self.state(pg)['profiles']['items'][0]['name'], '大宝')

        # 新增第二个孩子：默认推荐另一本词书（1A），也可切换选择
        pg.click('[data-action="open-add-profile"]')
        pg.wait_for_selector('.modal')
        self.assertEqual(pg.locator('.modal h3').inner_text(), '添加孩子学习档案')
        self.assertIn('一年级上册（新版）', pg.locator('.book-option.selected').inner_text())
        pg.fill('#new-profile-name', '二宝')
        # 点击词书选项会刷新弹窗，但名字应保留
        pg.locator('.book-option', has_text='五年级上册').click()
        self.assertIn('五年级上册（新版）', pg.locator('.book-option.selected').inner_text())
        self.assertEqual(pg.input_value('#new-profile-name'), '二宝')
        pg.locator('.book-option', has_text='一年级上册').click()
        self.assertIn('一年级上册（新版）', pg.locator('.book-option.selected').inner_text())
        self.assertEqual(pg.input_value('#new-profile-name'), '二宝')
        pg.click('.modal [data-action="modal-confirm"]')
        self.wait_hash(pg, 'onboarding')
        pg.wait_for_selector('.onboard')
        onboard_txt = pg.locator('.content').inner_text()
        self.assertIn('沪教版牛津英语 一年级上册（新版）', onboard_txt)
        self.assertIn('10 个单元 · 106 个词条', onboard_txt)
        self.assertIn('学习档案 · 二宝', onboard_txt)
        self.assertNotIn('五年级上册（新版）', onboard_txt)
        st = self.state(pg)
        self.assertEqual(len(st['profiles']['items']), 2)
        self.assertEqual(st['plan']['activeBookId'], 'hujiao_oxford_1a_v1')
        self.assertFalse(st['plan']['onboardingDone'])
        self.assertEqual(st['words'], {})

        # 新档案开始学习：为 1A 创建独立计划（11 个 DAY）
        self.onboard(pg, count=10)
        self.assertIn('二宝', pg.locator('.topbar .sub').inner_text())
        self.assertIn('一年级上册', pg.locator('.topbar .sub').inner_text())
        st = self.state(pg)
        self.assertEqual(len(st['plan']['days']), 11)
        self.assertTrue(st['plan']['days'][0]['wordIds'][0].startswith('1a-'))
        w1 = BOOK_1A['words'][0]
        pg.click('[data-action="start-study"]'); self.wait_hash(pg, 'study')
        self.assertIn(w1['word'], pg.locator('.stage .word-big').inner_text())
        self.complete_study_word(pg, w1)
        pg.click('[data-action="exit-study"]'); self.wait_hash(pg, 'home')
        st = self.state(pg)
        completed = [k for k, v in st['words'].items() if v.get('status') == 'completed']
        self.assertEqual(completed, [w1['wordId']])
        self.assertIn(w1['wordId'], st['words'])
        self.assertNotIn(w5['wordId'], st['words'])
        self.assertEqual(st['dailyLog'][today]['newWordIds'], [w1['wordId']])

        # 两个档案都出现在用户中心：各自展示自己的词书与进度
        self.go(pg, 'plan-daily')
        card_txt = pg.locator('#profile-card').inner_text()
        self.assertIn('一年级上册 · 已学 1 / 106 词', card_txt)
        self.assertIn('五年级上册 · 已学 1 / 124 词', card_txt)
        self.assertEqual(pg.locator('.profile-item').count(), 2)
        self.assertEqual(pg.locator('.profile-item.active').count(), 1)
        self.assertIn('二宝', pg.locator('.profile-item.active').inner_text())
        self.assertIn('当前使用：二宝 · 沪教版牛津英语 一年级上册（新版）', card_txt)
        # iPad 竖屏下两个档案卡片不溢出
        pg.set_viewport_size({'width': 768, 'height': 1024})
        pg.wait_for_timeout(80)
        self.assertLessEqual(pg.evaluate("document.documentElement.scrollWidth - window.innerWidth"), 1)
        self.assertLessEqual(pg.evaluate("() => { const c = document.querySelector('.content'); return c.scrollWidth - c.clientWidth; }"), 2)
        pg.set_viewport_size({'width': 1180, 'height': 840})
        pg.wait_for_timeout(60)

        # 切回大宝：恢复 5A 计划与进度，不显示 1A 的单词
        pg.locator('.profile-chip', has_text='大宝').click()
        self.wait_hash(pg, 'home')
        self.wait_text(pg, '大宝')
        sub = pg.locator('.topbar .sub').inner_text()
        self.assertIn('大宝', sub); self.assertIn('五年级上册', sub)
        st = self.state(pg)
        self.assertEqual(st['plan']['activeBookId'], 'hujiao_oxford_5a_v1')
        self.assertTrue(st['plan']['onboardingDone'])
        self.assertEqual(len(st['plan']['days']), 13)
        completed = [k for k, v in st['words'].items() if v.get('status') == 'completed']
        self.assertEqual(completed, [w5['wordId']])
        self.assertIn(w5['wordId'], st['words'])
        self.assertNotIn(w1['wordId'], st['words'])
        self.assertNotIn('二宝', pg.locator('.content').inner_text())

        # 刷新后仍停在当前档案，且两个档案都没有丢
        pg.reload(); self.wait_hash(pg, 'home'); pg.wait_for_selector('.tabbar')
        self.assertIn('大宝', pg.locator('.topbar .sub').inner_text())
        st = self.stored_state(pg)
        self.assertEqual(len(st['profiles']['items']), 2)
        self.assertEqual(st['profiles']['items'][0]['name'], '大宝')
        self.assertEqual(st['profiles']['items'][1]['name'], '二宝')
        self.assertEqual(st['plan']['activeBookId'], 'hujiao_oxford_5a_v1')

        # 再次切回二宝：1A 进度和计划仍在
        self.go(pg, 'plan-daily')
        pg.locator('.profile-chip', has_text='二宝').click()
        self.wait_hash(pg, 'home'); self.wait_text(pg, '一年级上册')
        st = self.state(pg)
        self.assertEqual(st['plan']['activeBookId'], 'hujiao_oxford_1a_v1')
        self.assertEqual(len(st['plan']['days']), 11)
        completed = [k for k, v in st['words'].items() if v.get('status') == 'completed']
        self.assertEqual(completed, [w1['wordId']])
        self.assertIn(w1['wordId'], st['words'])
        self.assertNotIn(w5['wordId'], st['words'])
        self.assertEqual(st['dailyLog'][today]['newWordIds'], [w1['wordId']])

        # 导出备份包含两个孩子的档案，而非只有当前档案
        self.go(pg, 'settings')
        with pg.expect_download() as dl_info:
            pg.click('[data-action="export-data"]')
        export_path = str(ROOT / 'tests' / 'e2e' / '_tmp_profiles_export.json')
        dl_info.value.save_as(export_path)
        try:
            data = json.loads(Path(export_path).read_text(encoding='utf-8'))
        finally:
            try: os.remove(export_path)
            except OSError: pass
        self.assertEqual(len(data['profiles']['items']), 2)
        names = [p['name'] for p in data['profiles']['items']]
        self.assertEqual(names, ['大宝', '二宝'])
        self.assertEqual(data['profiles']['activeId'], st['profiles']['activeId'])
        other = next(p for p in data['profiles']['items'] if p['name'] == '大宝')
        self.assertEqual(other['bookId'], 'hujiao_oxford_5a_v1')
        self.assertIn(w5['wordId'], other['record']['words'])
        self.assertNotIn(w1['wordId'], other['record']['words'])
        self.assertNotIn('__wordIds', json.dumps(data))
        self.assertNotIn('account', json.dumps(data).lower())

if __name__ == '__main__':
    unittest.main(verbosity=2)
