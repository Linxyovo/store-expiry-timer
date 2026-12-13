# AGENTS.md — 门店效期计时器（Store Expiry Timer）

面向 RK3288 单屏机（Android 5.1.1 / API 22）的纯离线 Android 悬浮窗效期计时器，核心界面基于原生悬浮窗 + 内嵌 WebView 实现。

## 构建与发版（严禁本地编译）
- **禁止在本机下载或安装 JDK、Android SDK、Gradle 等编译工具，不做本地编译**；改完代码做静态检查后直接推送到 `main`，由 GitHub Actions（`.github/workflows/build.yml`）云端构建。
- 推送并确认 Actions 构建绿勾后，按全局规则自动下载 `Store-Expiry-Timer-vX.Y.Z-apk` 并发布精简版 GitHub Release（仅含「✨ 更新内容」和「🐛 修复与优化」，附重命名后的 `Store-Expiry-Timer-vX.Y.Z.apk`）。
- 仅修改文档/配置且不发新版本时，不递增 `versionCode`/`versionName`，不重复发布 Release。

## 技术栈与兼容红线（RK3288 / Android 5.1.1）
- **包名与版本**：`applicationId "com.expiry.app"` 不可变更（保证旧版覆盖安装）；`minSdk 21`、`targetSdk 28`、`compileSdk 34`；每次发新版需递增 `versionCode`。
- **签名与音频**：`app/build.gradle` 必须保持 `enableV1Signing true` + `enableV2Signing true`（Android 5.1.1 仅认 V1 签名），以及 `noCompress 'mp3', 'wav', 'ogg'`；完整保留 `app/src/main/assets/audio/` 下 3 条内置铃声（`ring_default.mp3`、`ring_kalimba.wav`、`ring_celesta.wav`），当前开发分支另新增 6 条离线语音 MP3（`jasmine_brew_done.mp3`、`blacktea_brew_done.mp3`、`generic_brew_done.mp3`、`generic_expiry_alert.mp3`、`pearl_prepare.mp3`、`pearl_discard.mp3`）。
- **WebView 纯 ES5 约束**：`app/src/main/assets/index.html` 必须使用纯 ES5 语法与 Flex 布局，**严禁** `let`/`const`/箭头函数/模板字符串/解构/CSS Grid 等现代特性。
- **悬浮窗禁原生 `<select>`**：`FloatingService` 无 `Activity` Window Token，点击原生 `<select>` 会被静默吞掉无法展开。所有下拉/时间选择必须使用纯 HTML 列表或分段选择器。

## 目录与业务约定
- `app/src/main/java/com/expiry/app/`：`MainActivity.java`（入口授权）、`FloatingService.java`（悬浮球、WebView 桥接、音频与音量键锁定、弹窗控制）、`BootReceiver.java`（开机自启）。
- `app/src/main/assets/index.html`：前端单页 UI 与全部计时/分区/设置逻辑；`docs/`：仓库图标与预览图。
- **门店效期铁律**：绝不允许拖到 0 分钟物理过期——标称 > 15 分统一提前 15 分倒数，提前 10 分变橙黄并自动弹面板，最后 5 分触发强制锁屏弹窗（全部确认废弃前禁止收起）。
- **音控与闭店**：提醒默认 100% 音量（可调 50%–100%）、停铃恢复原音量、支持锁定物理音量键；闭店模式每日 18:00 前绝不触发。
- **彻底去品牌化与零联网**：代码、文档、图标、APK 与目录名保持通用中性（「门店效期计时器 / Store Expiry Timer」），严禁出现任何品牌关联词或旧鹿头图标；严禁新增任何联网权限。

## 当前状态与下一步（核对于 2026-12-13）
- **稳定发布版本**：`v1.2.1`（`versionCode 16`，位于 `main` 及 GitHub Latest Release）；已完成全局 UI 文案去冗余、布局紧凑化，并在 `docs/` 补齐 3 张实机预览截图（`preview-expiry.png`、`preview-brew.png`、`preview-closing.png`）同步至 `README.md`。
- **开发中特性（待实机验收）**：`feat/codex-voice-alerts` 分支已集成 DEV-001（茶汤泡制与效期关联修复）、DEV-002（茶汤/珍珠智能语音播报与单通道队列互斥）与 DEV-002-B（通用茶汤与 15 分钟通用物料语音补齐），均处于**待 RK3288 实机验收**状态，未合并 `main`、未发正式 Release。
- **交付与发版纪律**：每次正式提交须同步核对 `README.md` 与 `AGENTS.md` 并输出完整交付报告；正式 Release 须待 RK3288 实机验收通过并获用户明确授权后再执行。

## UI & Copywriting Discipline
- **Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.**
- 禁止在按钮下方、标题下方或卡片内添加说明书式的解释文字、引导废话和无意义的营销 Slogan。
- 优先通过排版层级、间距、对齐、图标和状态色传达功能意图，而不是靠堆砌说明性文字弥补设计含糊。
- **例外边界**：明确要求保留的业务强提醒、告警状态与防呆红线文案（如防过期扫码警示、超时提示）属于功能信息，不得误删。

