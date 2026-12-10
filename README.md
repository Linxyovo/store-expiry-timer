<p align="center">
  <img src="docs/logo.png" alt="门店效期计时器 Logo" width="110" />
</p>

<h1 align="center">门店效期计时器（Store Expiry Timer）</h1>

<p align="center">
  面向 RK3288 单屏机（Android 5.1.1）的纯离线悬浮窗工具，提供茶汤/固体分区效期倒计时、15/10/5 分钟三级强制提醒、100% 音量锁键响铃、茶汤预制联动与闭店模式。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-v1.2.1-0F766E?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/Android-5.1.1%2B%20(API%2021)-3DDC84?style=flat-square&logo=android&logoColor=white" alt="Android 5.1.1+" />
  <img src="https://img.shields.io/badge/Target-RK3288%20POS-475569?style=flat-square" alt="RK3288 POS" />
  <img src="https://img.shields.io/badge/License-MIT-0EA5E9?style=flat-square" alt="License" />
</p>

<p align="center">
  <a href="#核心功能">核心功能</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#环境要求">环境要求</a> ·
  <a href="#下载与安装">下载与安装</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="#更新日志">更新日志</a> ·
  <a href="#免责声明">免责声明</a>
</p>

---

## 核心功能

### 1. 常驻悬浮球与分级直显
- **常驻可拖动**：悬浮球置顶不缩边，支持 `70%`–`150%` 缩放，单击展开/收起面板，后台持续计时。
- **四级状态直显**：空闲茶绿 `效期`、泡茶亮蓝 `MM:SS`、临期橙黄 `临期`；紧急状态红光闪烁跳动并显示 `处理!` / `剩5分!` / `泡好!`。

### 2. 分区效期倒计时与三级强制提醒
- **分区与排序**：到点项置顶至「需立即处理」，其余分「茶汤类（茶绿）」与「固体 / 小料类（石青）」按到期升序排列。
- **液位卡片与原位刷新**：青瓷浅色主题配合卡片液位与底部进度线，1Hz 原位刷新不重绘按钮，防止触屏丢点。
- **24h 时刻 / 时长双录入**：支持 `00`–`23` / `00`–`59` 双栏列表点选（规避悬浮窗原生 `<select>` 失效）与按时长录入，支持跨日换算。
- **15 / 10 / 5 分钟三级红线**：标称 > 15 分统一提前 15 分倒数；提前 10 分变橙黄并自动弹面板；距原始到期 ≤ 5 分触发强制锁屏，全部确认废弃前禁止收起。
- **响铃联动与防误删**：响铃自动切至对应标签页，停铃同步完成任务；删除需二次确认并保留 5 秒撤销。

### 3. 茶汤预制与超时正计时
- **泡制同步效期**：内置 `茉莉（8 分 / 同步 4h）`、`红茶（12 分 / 同步 4h）` 及自定义茶汤，开泡即写入「茶汤类」效期列表。
- **超时正计时**：泡制归零后自动转为红色超时正计时（如 `已超时 +01:25`），确认「已捞出」后停铃。

### 4. 100% 音量循环响铃与锁键防误触
- **3 段内置铃声**：清脆木琴（默认）、温暖拇指琴、清透风铃琴，支持试听与持久化切换，未确认前循环重播。
- **音量拉起与锁键**：提醒音量默认 `100%`（可调 `50%`–`100%`），停铃恢复原音量；开启「锁定音量键」可拦截物理键防误静音。

### 5. 快捷按钮、开机自启与闭店模式
- **免打包编辑预设**：设置页支持增删改效期/茶汤快捷按钮及分类归属，支持恢复默认。
- **开机自启与保活**：结合开机广播、前台服务与唤醒锁，重启自动拉起且防休眠断计时。
- **闭店模式（可选）**：每日 `18:00` 前绝不触发；到达设定闭店时间后停止全部计时与响铃，经二次确认或重启恢复。

---

## 界面预览

<p align="center">
  <img src="docs/preview-expiry.png" alt="效期倒计时主界面" width="240" />
  <img src="docs/preview-brew.png" alt="茶汤预制界面" width="240" />
  <img src="docs/preview-closing.png" alt="闭店专属界面" width="240" />
</p>

---

## 环境要求

| 项目 | 规格 |
| :--- | :--- |
| **当前最新版本** | `v1.2.1`（`versionCode 16`，包名 `com.expiry.app`） |
| **系统兼容** | Android 5.0+（`minSdk 21` / `targetSdk 28`），重点适配 Android 5.1.1（API 22） |
| **适配硬件** | RK3288 单屏 POS 机（兼容常规 Android 手机） |
| **签名与前端** | V1 + V2 双签名；WebView 纯 ES5 + Flex 布局 |
| **系统权限** | 零联网权限：仅申请 `SYSTEM_ALERT_WINDOW`、`FOREGROUND_SERVICE`、`RECEIVE_BOOT_COMPLETED`、`WAKE_LOCK`、`MODIFY_AUDIO_SETTINGS` |

---

## 下载与安装

### 获取安装包
- **Releases（推荐）**：前往 [Releases](https://github.com/Linxyovo/store-expiry-timer/releases) 下载 `Store-Expiry-Timer-v1.2.1.apk`。
- **Actions 产物**：前往 [Actions](https://github.com/Linxyovo/store-expiry-timer/actions) 打开最新绿勾 `Build Android APK`，下载底部 **Artifacts** 解压。

### 安装到 RK3288 单屏机
> Android 5.1.1 浏览器缺少现代 HTTPS 证书，建议通过离线或局域网方式传输：

1. **U 盘拷贝（推荐）**：拷入 U 盘插入设备 USB 口，通过系统「文件管理」点击安装。
2. **局域网 HTTP**：同 Wi-Fi 下开启本地 `http://` 共享，在设备浏览器下载后从文件管理器安装。
3. **启动与升级**：`v1.2.1` 沿用包名 `com.expiry.app`，支持旧版直接覆盖安装；Android 5.1.1 安装后即弹悬浮球，Android 6.0+ 需授予「显示在其他应用上层」权限。

---

## 常见问题

- **提示「解析包时出现问题」**：请安装 `v1.0.0+`（V1+V2 双签名、`minSdk 21`），避免旧版 `minSdk 23` 测试包。
- **浏览器下载列表点不开 APK**：Android 5.1.1 浏览器兼容问题，改从系统「文件管理」打开 `Download` 目录安装。
- **响铃无声或音量偏小**：检查设备非静音状态；设置中确认提醒音量（`50%`–`100%`）并开启「锁定物理音量键」。

---

## 更新日志

完整版本记录与安装包见 [Releases](https://github.com/Linxyovo/store-expiry-timer/releases)。

## 免责声明

1. **独立开源**：本项目为个人独立开发的通用计时工具，与任何商业品牌、餐饮企业或硬件厂商无隶属、合作或授权关系。
2. **纯离线运行**：不申请联网权限、不进行任何网络通信，不读取第三方系统数据，不收集或上传任何信息。
3. **责任自负**：仅供学习研究及通用计时使用；安装前请自行确认符合当地法规及设备管理规范，使用后果由使用者自行承担。
4. **权利通知**：如认为仓库内容涉及侵权，请通过 GitHub Issue 联系，核实后第一时间处理。

## 开源协议

基于 [MIT License](LICENSE) 开源。
