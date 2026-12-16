# AGENTS.md — 门店效期计时器（Store Expiry Timer）

面向 RK3288 单屏机（Android 5.1.1 / API 22）的纯离线 Android 悬浮窗效期计时器，核心界面基于原生悬浮窗 + 内嵌 WebView 实现。

## 构建与发版（严禁本地编译）
- **禁止在本机下载或安装 JDK、Android SDK、Gradle 等编译工具，不做本地编译**；改完代码做静态检查后直接推送到 `main`，由 GitHub Actions（`.github/workflows/build.yml`）云端构建。
- 推送并确认 Actions 构建绿勾后，按全局规则自动下载 `Store-Expiry-Timer-vX.Y.Z-apk` 并发布精简版 GitHub Release（仅含「✨ 更新内容」和「🐛 修复与优化」，附重命名后的 `Store-Expiry-Timer-vX.Y.Z.apk`）。
- 仅修改文档/配置且不发新版本时，不递增 `versionCode`/`versionName`，不重复发布 Release。

## 技术栈与兼容红线（RK3288 / Android 5.1.1）
- **包名与版本**：`applicationId "com.expiry.app"` 不可变更（保证旧版覆盖安装）；`minSdk 21`、`targetSdk 28`、`compileSdk 34`；每次发新版需递增 `versionCode`。
- **签名与音频**：`app/build.gradle` 必须保持 `enableV1Signing true` + `enableV2Signing true`（Android 5.1.1 仅认 V1 签名），并通过 GitHub Secrets（`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`）注入固定 PKCS12 签名证书（严禁私钥入库）；保持 `noCompress 'mp3', 'wav', 'ogg'`，完整保留 `app/src/main/assets/audio/` 下 3 条内置铃声与 8 条离线语音 MP3（共 11 个音频文件）。
- **WebView 纯 ES5 约束**：`app/src/main/assets/index.html` 必须使用纯 ES5 语法与 Flex 布局，**严禁** `let`/`const`/箭头函数/模板字符串/解构/CSS Grid 等现代特性。
- **悬浮窗禁原生 `<select>`**：`FloatingService` 无 `Activity` Window Token，点击原生 `<select>` 会被静默吞掉无法展开。所有下拉/时间选择必须使用纯 HTML 列表或分段选择器。

## 目录与业务约定
- `app/src/main/java/com/expiry/app/`：`MainActivity.java`（入口授权）、`FloatingService.java`（悬浮球、WebView 桥接、音频与音量键锁定、弹窗控制）、`BootReceiver.java`（开机自启）。
- `app/src/main/assets/index.html`：前端单页 UI 与全部计时/分区/设置逻辑；`docs/`：仓库图标与预览图。
- **门店效期铁律**：绝不允许拖到 0 分钟物理过期——标称 > 15 分统一提前 15 分倒数，提前 10 分变橙黄并自动弹面板，最后 5 分触发强制锁屏弹窗（全部确认废弃前禁止收起）。
- **音控与闭店**：提醒默认 100% 音量（可调 50%–100%）、停铃恢复原音量、支持锁定物理音量键；闭店模式每日 18:00 前绝不触发。
- **彻底去品牌化与零联网**：代码、文档、图标、APK 与目录名保持通用中性（「门店效期计时器 / Store Expiry Timer」），严禁出现任何品牌关联词或旧鹿头图标；严禁新增任何联网权限。

## 当前状态与下一步（核对于 2026-12-16）
- **现役正式版本**：`v1.4.0`（`versionCode 19`，已合并 `main` 并发布 GitHub Latest Release），在 `v1.3.1` 基础上合入 DEV-003（铃声/语音独立音量调节、试听与音量交接守护）、DEV-004（短保管理独立标签与角标、三栏日期选择、四位月日校验键盘、30 天历史与 5 秒撤销）与 DEV-005（闭店前 60 分钟短保提醒、闭店逐项核查拦截与 2 条短保专属语音），并同步更新 `README.md` 与 `docs/` 6 张 `v1.4.0` 预览图。
- **下一步**：跟踪 RK3288 门店实机覆盖升级（从 `v1.3.0` / `v1.3.1` 直接覆盖安装）及短保管理、独立音量与离线语音实际表现反馈；按授权清理已合并的历史开发 Worktree/分支。
- **交付与发版纪律**：每次正式提交须同步核对 `README.md` 与 `AGENTS.md` 并输出完整交付报告；正式 Release 须经用户明确授权；每次正式版本发布凡涉及 UI 变化、新增功能入口或截图可见版本号变化，必须同步检查并更新 `README.md` 界面预览图，确保仓库首页展示与实际发行版本一致。

## UI & Copywriting Discipline
- **Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.**
- 禁止在按钮下方、标题下方或卡片内添加说明书式的解释文字、引导废话和无意义的营销 Slogan。
- 优先通过排版层级、间距、对齐、图标和状态色传达功能意图，而不是靠堆砌说明性文字弥补设计含糊。
- **例外边界**：明确要求保留的业务强提醒、告警状态与防呆红线文案（如防过期扫码警示、超时提示）属于功能信息，不得误删。

