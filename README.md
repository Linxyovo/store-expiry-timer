<p align="center">
  <img src="docs/logo.png" alt="门店效期计时器 Logo" width="110" />
</p>

<h1 align="center">门店效期计时器（Store Expiry Timer）</h1>

<p align="center">
  适配 RK3288 安卓单屏机（Android 5.1.1）的餐饮/咖啡/茶饮门店纯离线悬浮窗计时器，覆盖效期倒计时、茶汤预制、短保物料管理、离线智能语音与独立音量控制及闭店核查。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-v1.5.0-0F766E?style=flat-square" alt="Version" />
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
- **常驻可拖动**：悬浮球置顶不缩边，支持 `70%`–`150%` 缩放，单击展开或收起面板，后台持续计时。
- **四级状态直显**：空闲深青 `效期`、泡茶深青 `MM:SS`、临期橙黄 `临期`；紧急状态红光闪烁跳动并显示 `处理!` / `剩5分!` / `泡好!`。

### 2. 分区效期倒计时与三级强制提醒
- **白底液体倒计时**在卡片上分别标明到期时间和响铃时间。到点项置顶，其余按茶汤、固体与小料分区，区内按到期时间排序。每秒原位刷新，保留按钮位置与触控状态。
- **24h 时刻 / 时长双录入**：纯 HTML 双栏列表点选（规避悬浮窗原生 `<select>` 失效）与按时长录入，支持跨日换算。
- **15 / 10 / 5 分钟三级红线**：标称 > 15 分统一提前 15 分倒数；提前 10 分变橙黄并自动弹面板；距原始到期 ≤ 5 分触发强制锁屏，全部确认废弃前禁止收起。
- **响铃联动与防误删**：响铃自动切至对应标签页，停铃同步完成任务；删除需二次确认并保留 5 秒撤销。

### 3. 茶汤预制、联动取消与防误触
- **泡制同步效期**：内置 `茉莉（8 分 / 同步 4h）`、`红茶（12 分 / 同步 4h）` 及自定义茶汤，开泡即写入「茶汤类」效期列表。
- **取消联删与撤销**：泡制中取消任务时同步移除关联茶汤效期，支持 5 秒撤销同时恢复；确认「已捞出」后保留效期继续倒计时。
- **超时正计时与手势校验**：泡制归零后自动转为红色超时正计时（如 `已超时 +01:25`）；泡制快捷按钮采用显式触摸手势校验，防止自动弹窗或切页时的异常误触。

### 4. 短保物料管理、分类分区与闭店核查
- **短保三分类**按开封物料、预包装商品和风味糖浆分区。预包装商品录入生产日期，其余录入开封日期，到期日期均手动选择。今日到期及逾期项标红置顶。
- **风味糖浆**在到期前 7 天静默预告一次，错过时在剩余 1–6 天内补发一次。之后保持灰标，到期当天跳红并纳入短保语音提醒和闭店核查。
- **四位日期校验**：处理「已用完」「已废弃」、录入纠错删除、修改日期及分类修正时，均需通过内置数字键盘输入当天四位月日（跨午夜旧码自动失效）；无分类旧记录兼容按开封物料读取，转为预包装商品须重录真实生产日期。
- **近 30 天历史与撤销**：支持按全部 / 已用完 / 已废弃筛选查看 30 天处理记录，操作后提供 5 秒撤销。
- **提前 1 小时提醒与闭店拦截**：闭店前 60 分钟主动语音提醒当日及逾期短保物料；进入闭店模式后，所有今日到期与逾期短保未逐项确认前禁止完成闭店清空，未来到期物料跨日保留。

### 5. 离线智能语音、独立音量与快捷配置
- **8 条离线语音播报**：茶汤泡好支持茉莉、红茶专属语音与自定义茶汤通用语音；珍珠到期前 15 分钟自动识别是否存在下一有效批次（分别提醒预制或废弃）；其余物料到期前 15 分钟播报通用效期语音；短保支持今日到期与已到期专属语音。
- **单通道排队与铃声协调**：多任务并发按茶汤优先、效期随后、短保兜底顺序依次播报；语音期间暂停循环铃声、结束后自动恢复，最终通牒与闭店模式保持最高优先级。
- **铃声 / 语音独立音量与锁键**：内置 3 段循环铃声（清脆木琴、温暖拇指琴、清透风铃琴）；铃声音量与语音音量均支持 `50%`–`100%`（步长 `5%`）独立调节、试听与重置，结束后自动恢复设备原音量；支持锁定物理音量键防误静音。
- **免打包预设与开机保活**：设置页支持增删改效期/茶汤快捷按钮及恢复默认；结合开机广播、前台服务与原生心跳保活，闭店模式每日 `18:00` 前绝不触发。

---

## 界面预览

> 以下为 `v1.5.0` 前端实际界面渲染预览（模拟数据，非 RK3288 实机拍摄）。

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/preview-expiry.png" alt="效期倒计时" width="230" /><br />
      <sub>效期倒计时</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/preview-brew.png" alt="茶汤预制" width="230" /><br />
      <sub>茶汤预制</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/preview-short.png" alt="短保三分类" width="230" /><br />
      <sub>短保三分类</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="docs/preview-short-add.png" alt="新增风味糖浆" width="230" /><br />
      <sub>新增风味糖浆</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/preview-volume.png" alt="独立音量设置" width="230" /><br />
      <sub>独立音量设置</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/preview-closing.png" alt="闭店短保核查" width="230" /><br />
      <sub>闭店短保核查</sub>
    </td>
  </tr>
</table>

---

## 环境要求

| 项目 | 规格 |
| :--- | :--- |
| **当前正式版本** | `v1.5.0`（`versionCode 21`，包名 `com.expiry.app`） |
| **系统兼容** | Android 5.0+（`minSdk 21` / `targetSdk 28`），重点适配 Android 5.1.1（API 22） |
| **适配硬件** | RK3288 单屏 POS 机（兼容常规 Android 手机） |
| **签名与前端** | `v1.3.0+` 固定证书 V1 + V2 双签名；WebView 纯 ES5 + Flex 布局 |
| **系统权限** | 零联网权限：仅申请 `SYSTEM_ALERT_WINDOW`、`FOREGROUND_SERVICE`、`RECEIVE_BOOT_COMPLETED`、`WAKE_LOCK`、`MODIFY_AUDIO_SETTINGS` |

---

## 下载与安装

### 获取安装包
- **Releases（推荐）**：前往 [Releases](https://github.com/Linxyovo/store-expiry-timer/releases) 下载 [Store-Expiry-Timer-v1.5.0.apk](https://github.com/Linxyovo/store-expiry-timer/releases/download/v1.5.0/Store-Expiry-Timer-v1.5.0.apk)。
- **Actions 产物**：前往 [Actions](https://github.com/Linxyovo/store-expiry-timer/actions) 打开最新绿勾 `Build Android APK`，下载 `Store-Expiry-Timer-v1.5.0-apk` 并解压。

### 安装到 RK3288 单屏机
> Android 5.1.1 浏览器缺少现代 HTTPS 证书，建议通过离线或局域网方式传输：

1. **U 盘拷贝（推荐）**：拷入 U 盘插入设备 USB 口，通过系统「文件管理」点击安装。
2. **局域网 HTTP**：同 Wi-Fi 下开启本地 `http://` 共享，在设备浏览器下载后从文件管理器安装。
3. **启动与升级**：`v1.3.0` 及之后版本均使用同一固定签名证书，满足升级条件时可直接覆盖安装并保留数据。若从 `v1.2.1` 及更早版本升级，请先在非营业时段记录现有快捷按钮与设置后再卸载升级；Android 5.1.1 安装后即弹悬浮球，Android 6.0+ 需授予「显示在其他应用上层」权限。

---

## 常见问题

- **提示「解析包时出现问题」**：请安装 `v1.0.0+`（V1+V2 双签名、`minSdk 21`），避免旧版 `minSdk 23` 测试包。
- **浏览器下载列表点不开 APK**：Android 5.1.1 浏览器兼容问题，改从系统「文件管理」打开 `Download` 目录安装。
- **响铃无声或音量偏小**：检查设备非静音状态；设置中确认铃声音量与语音音量（`50%`–`100%`）并开启「锁定物理音量键」。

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
