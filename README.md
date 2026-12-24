# 每日单词 · iPad Web/PWA（V1.1）

按已确认的 **PRD V1.0**、**线框图 V1.1** 和 **8 周开发计划** 落地的可运行 iPad Web/PWA 版本。  
当前执行环境没有 Xcode / Swift 且 Mac 构建环境无法连接，经确认改为 **纯前端 ES Modules + HTML/CSS + PWA** 实现，功能口径与 PRD 保持一致。

## 运行方式

无需安装依赖（Node 仅用于单元测试，Python 仅用于本地静态服务和 E2E 测试）。

```bash
# 在项目根目录
python3 -m http.server 8080
# 浏览器打开 http://localhost:8080
```

在 iPad 上使用：把整个目录部署到任意 HTTPS 静态托管（Nginx / GitHub Pages / 对象存储静态网站等），用 iPad Safari 打开后点「分享 → 添加到主屏幕」，即可作为独立 App 全屏运行；首次在线加载后支持离线使用。

## 已实现范围（对应 PRD / 开发计划）

| 阶段 | 模块 | 实现 |
|---|---|---|
| 0 | 领域与存储 | 7 步学习、艾宾浩斯 6 次复习排期、2 种不同复习形式、计划/单元双模式、每日词数重排、统计、备份与导入校验 |
| 1 | PWA 壳与首页 | 欢迎页（内置词书、计划学/单元学、每日新词数）、今日首页、底部四 Tab、PWA manifest / 图标 / Service Worker 离线缓存 |
| 2 | 学新词 | 固定 7 步：学 → 读 → 义 → 拆 → 拼 → 写 → 练；学/读/义/拆/拼音标默认收起、点击展开再收起；进入阶段自动美式发音；读/写连续 3 次失败可「先跳过」；拆/拼/写/练界面不显示完整答案词；练以词库例句出题，选择题与填空题按词条顺序交替 |
| 3 | 复习 | 按记忆时间分「今日新学 / 今天到期 / 过期未复习」；每词每轮抽 2 种不同形式；看中文看答案前不显示英文、不自动播，看答案后显示单词+音标+自动播；字母排序为单字母乱序；手写、选择、填空；断点续做 |
| 4 | 听写 / 跟读 | 来源今日新词 / 今日复习 / 按单元；听写/跟读；重复 1–5 默认 2、间隔 1–30 秒默认 5，记住上次设置；播放页不显示拼写/音标/中文；暂停/继续/上下词/退出二次确认；完成页与检查词表（序号+单词+音标+喇叭）；不评分不录音不计统计 |
| 5 | 我的 | **学习档案**（同一账号下添加多个孩子，分别为每个孩子绑定词书并独立保存计划、复习与统计；一键切换、改名、添加孩子）、计划学（DAY 日期、状态、完成日期、每日词数重排）、单元学（进度、乱序选、学完推进）、统计（今日新学/复习/连续天数、学习日历、日期详情、翻月）、设置（美式固定、语速 0.5×–1.25×、试听 holiday、自动发音固定开） |
| 6 | 数据与备份 | 本地自动快照最多 7 份（包含全部孩子档案）、导出/导入 JSON（包含全部孩子档案）、恢复（二次确认并先备份当前）、旧版单档案备份自动迁移、损坏状态自动回退最近有效备份 |
| 7 | 测试与离线 | 32 项单元测试 + 19 项 Chromium 端到端测试（含真实离线 Service Worker 流程与多孩子档案切换流程） |

内置词书（共 2 本）：

- 《沪教版牛津英语 五年级上册（新版）》：8 个单元，124 个词条；`data/wordbook.json` / `js/wordbook.js`。
- 《沪教版牛津英语 一年级上册（新版）》：10 个单元，106 个词条；`data/wordbook-1a.json` / `js/wordbook-1a.js`。

每个词条含美式音标（基于 CMUdict 生成并人工校正 holiday 等）、词块、字母、中文释义和自然例句。首次欢迎页默认使用五年级上册；在「我的 → 学习档案」点「＋ 添加孩子」可为第二个孩子选择一年级上册，创建后进入该孩子自己的欢迎页设置计划。

## 与原 PRD（SwiftUI 版）的差异说明

1. **技术栈**：SwiftUI 原生 → 纯前端 PWA（已获确认）。iPad 上通过 Safari「添加到主屏幕」以独立 App 方式运行。
2. **本地数据文件**：
   - 原 PRD：`data/state.json`、`data/backups/state-*.json`、只读 `wordbooks/...json`。
   - PWA：使用浏览器 `localStorage` 保存当前活动档案状态（`dailywords.state.v1`，其中 `profiles` 字段同时保存全部孩子档案的元信息与各自学习记录）和最近 7 份自动快照（`dailywords.backups.v1`）；`data/wordbook*.json` 作为只读词书参考文件；导出/导入使用 JSON 文件，包含全部孩子档案。清理浏览器数据前请先导出备份。
3. **语音识别与手写**：
   - 发音播报使用浏览器 Web Speech API（`en-US` 美式音标/口音，语速全局生效）。实际音色取决于设备系统语音。
   - 发音检测调用浏览器 `SpeechRecognition / webkitSpeechRecognition`（本机/浏览器能力，无在线打分）。iPad Safari 对网页语音识别支持有限；不可用时本次按未通过计，连续 3 次失败后可「先跳过」，不阻断学习。
   - 手写采用 Canvas 四线格 + 本地模板相似度检查（非云端 OCR）；连续 3 次未通过可「先跳过」。正式原生版可替换为 Apple Pencil / Vision 能力。
   - 录音回放需要麦克风权限，且需要 `https://` 或 `localhost` 安全上下文。
4. **听写检查页**：除序号、单词、美式音标、喇叭外，额外显示中文释义帮助核对；不判分、不改结果、不计统计。

## 目录结构

```
index.html                 应用入口
css/styles.css             全局样式（iPad 横竖屏自适应）
js/app.js                  SPA 路由、全部页面与交互
js/domain.js               领域逻辑（计划、复习、统计等）
js/storage.js              本地持久化、自动备份、导入/导出校验（兼容旧版单档案）
js/profiles.js             多孩子学习档案：迁移、切换、创建、改名、记录同步
js/wordbooks.js            内置词书注册表（按 bookId 获取词书）
js/wordbook.js             内置词书：五年级上册（124 词）
js/wordbook-1a.js          内置词书：一年级上册（106 词）
js/speech.js               美式发音、录音、浏览器语音识别
js/handwriting.js          四线格手写与本地相似度检查
data/wordbook.json         五年级上册词书 JSON 参考数据
data/wordbook-1a.json      一年级上册词书 JSON 参考数据
manifest.webmanifest       PWA 清单
sw.js                      离线缓存 Service Worker
icons/                     PWA 图标（192 / 512）
scripts/build_wordbook.py    五年级上册词书生成脚本（依赖 Python cmudict）
scripts/build_wordbook_1a.py 一年级上册词书生成脚本（依赖 Python cmudict）
tests/unit/                领域、存储、词书单元测试（node:test）
tests/e2e/test_pwa.py      端到端测试（Python unittest + Playwright Chromium）
```

## 测试

```bash
# 单元测试（32 项）
node --test tests/unit/*.test.mjs

# 端到端测试（19 项，需本机 /usr/local/bin/chromium 与 Python playwright）
python3 tests/e2e/test_pwa.py

# 一次运行全部
npm test
```

端到端测试覆盖：欢迎页与计划生成、首页结构、七步学新词（含音标展开收起、答错反馈、3 次失败跳过、答案不泄漏检查、选择题/填空题例句与交替）、退出续学与 6 步不计分、五种复习形式与看中文规则、听写设置记忆/播放/暂停/退出确认/完成/检查/重播、计划重排与过期顺延、统计日历与模式切换保持进度、导出/恢复/导入/损坏恢复、离线 Service Worker 全流程、视觉设计与 iPad 响应式布局、多孩子学习档案（改名、添加一年级档案、独立计划与进度、切换与刷新持久化、导出包含全部档案）。

## 测试钩子

仅用于自动化测试，在页面初始化前注入；正常使用不生效：

- `window.__TEST_SPEECH__ = true`：不调用系统 TTS，记录 `window.__lastSpoken` / `window.__spokenLog`
- `window.__TEST_RECORDER__ = true`：录音走模拟对象
- `window.__mockSpeechResult = 'pass' | 'fail' | 'unsupported'`：模拟读/跟读检测结果
- `window.__mockHandwritingResult = 'pass' | 'fail'`：模拟手写检查结果
- `window.__TEST_TIME_SCALE__ = 0.01`：缩放听写间隔时间，加快 E2E
- `window.__DAILY_WORDS__.getState() / getUi()`：只读读取当前状态
