<p align="center">
  <img src="app/static/icon.svg" width="96" height="96" alt="QSO Log">
</p>

<h1 align="center">QSO Log · 通联日志</h1>

<p align="center">
  <b>为业余无线电爱好者打造的自托管通联日志</b><br>
  一台树莓派，一条命令，电脑、手机、平板随时记录
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3b82f6" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/version-1.8.2--rc1-e0763c" alt="Version 1.8.2-rc1">
  <img src="https://img.shields.io/badge/python-3.9%2B-3776ab?logo=python&logoColor=white" alt="Python 3.9+">
  <img src="https://img.shields.io/badge/docker-ready-2496ed?logo=docker&logoColor=white" alt="Docker">
  <img src="https://img.shields.io/badge/Raspberry%20Pi-arm64%20%7C%20armv7-c51a4a?logo=raspberrypi&logoColor=white" alt="Raspberry Pi">
  <img src="https://img.shields.io/badge/dependencies-0-22c55e" alt="Zero dependencies">
</p>

<p align="center">
  <a href="#-快速开始">快速开始</a> ·
  <a href="#-功能亮点">功能亮点</a> ·
  <a href="docs/GUIDE.md">使用手册</a> ·
  <a href="SECURITY.md">安全</a> ·
  <a href="CHANGELOG.md">更新记录</a>
</p>

<p align="center">
  <img src="docs/images/log.png" alt="记录通联" width="100%">
</p>

---

## 为什么是 QSO Log

- **你的日志，你的服务器**：部署在自己的树莓派、NAS、旧电脑或云主机上，数据保存在你自己的设备里。程序不收集、不上报任何使用数据。
- **零依赖，轻到极致**：后端只用 Python 标准库，前端是原生 JavaScript，没有任何第三方运行库。Docker 镜像约 76 MB，空闲内存约 40 MB。
- **为国内爱好者设计**：按《业余无线电台管理办法》检查功率与操作证等级，内置全国省市区县、中国呼号分区推断省份，打印的纸质日志版式参照管理办法第三十六条。
- **与世界互通**：ADIF 导入导出，可与 LoTW、QRZ、Club Log、Log4OM、WSJT-X 等交换数据；内置 AD1C 国家数据，识别 340 个 DXCC 实体。

## 📸 界面一览

<table>
  <tr>
    <td width="50%"><img src="docs/images/stats.png" alt="统计与通联地图"><p align="center"><sub>统计 · 离线通联地图与奖状进度</sub></p></td>
    <td width="50%"><img src="docs/images/book.png" alt="日志"><p align="center"><sub>日志 · 多条件筛选、编辑、导出</sub></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/tools.png" alt="工具"><p align="center"><sub>工具 · 网格、天线、链路预算、SSTV 解码……</sub></p></td>
    <td width="50%"><img src="docs/images/https.png" alt="账号与安全"><p align="center"><sub>账号与安全 · 通行密钥、网页 HTTPS</sub></p></td>
  </tr>
</table>

<table>
  <tr>
    <td width="25%"><img src="docs/images/mobile-log.png" alt="手机记录"><p align="center"><sub>手机专用呼号键盘</sub></p></td>
    <td width="25%"><img src="docs/images/mobile-book.png" alt="手机日志"><p align="center"><sub>手机紧凑日志</sub></p></td>
    <td width="50%"><img src="docs/images/stats-dark.png" alt="深色模式"><p align="center"><sub>深色模式</sub></p></td>
  </tr>
</table>

## ✨ 功能亮点

<table>
<tr>
<td width="50%" valign="top">

### 📝 快速记录
- 大号呼号框，UTC 时间实时跟随，输入频率自动识别波段
- 输入呼号即显示历史通联、首次通联与重复提示
- 直频 / 中继 / 卫星 / 网络；中继收发频率、频差、亚音联动
- **中继自动匹配**：输入中继呼号、地区或频率，自动填入频率与亚音
- 手机专用呼号键盘，不经过输入法；呼号读法（字母解释法）点一下就念
- 断网也能记，恢复后自动补传、不重复
- 日志多选：批量改 QSL / LoTW / eQSL 状态、导出所选 ADIF

</td>
<td width="50%" valign="top">

### 🪪 台站与合规
- 多呼号、多操作员、多份电台执照、设备、天线、台站配置一键切换
- 按操作证等级（A / B / C、未成年人）与执照核定功率实时检查
- 执照到期、旧版证书换发提醒
- 日志打印 / 导出 PDF：台站信息、页码、签名栏、统计页与数据摘要

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🌏 识别、统计与奖状
- AD1C 国家数据：DXCC、CQ / ITU 分区、大洲
- 中国呼号按分区推断省份，全国 34 个省级行政区
- 离线通联地图；省份、DXCC、CQ 分区、大洲、网格（含 VUCC）进度
- 比赛模式：流水号、比赛内查重、导出 Cabrillo

</td>
<td width="50%" valign="top">

### 📡 电台与信号
- WSJT-X / JTDX 通过 UDP 自动记录
- rigctld（Hamlib）/ flrig 读取电台频率和模式
- SSTV（28 种模式）、短波气象传真（WEFAX）、NOAA APT 解码，实时收听或解码录音
- SSTV 发图：像画图软件一样拖动、缩放呼号和图片（也可全键盘操作），叠加 FSK ID、模拟手台信道自检、倒计时按 PTT，发完自动存图并提示记通联，与第三方 SSTV 软件双向互通
- CW 电报：电码表、Koch 法抄收练习、CW 解码（实时或录音），可选**智能校正**按通联习惯纠正听错的词；**中文拼音报文、日文和文、四位中文电码**另出译文并转成汉字 / 假名，按上下文纠错
- 发报练习：手键 / 双桨（Iambic A、B），灯泡与侧音、点划节奏图、电码提示与易错字专练；支持键盘、USB 电键转接器、MIDI，以及把 3.5 mm 电键的侧音接进麦克风
- APRS 数据包解码：逐字段解释位置、路径、Mic-E、气象、遥测、消息
- 工具箱：网格与方位、天线尺寸（7 种常见天线，带示意图与修剪计算）、驻波与馈线损耗（18 种电缆）、链路预算、日月与灰线、太阳指数、亚音、Q 简语（分组、可搜索，每个工具有独立地址）

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🤖 AI 助手（MCP）
- 让 Claude、Cursor、Codex 等用中文查询日志、统计、奖状进度，或帮你记录
- 14 个工具，密钥分只读 / 读写，可设有效期、随时吊销
- 支持 Streamable HTTP 与旧版 SSE

</td>
<td width="50%" valign="top">

### 🔐 安全与可靠
- 网页 HTTPS：与 HTTP 同端口，一键生成带名称约束的本地 CA，私钥加密保存
- 通行密钥（指纹 / 面容）登录，登录保持 90 天自动续期
- 防 CSRF、DNS 重绑定、XSS、路径穿越、登录限流
- 断电保护、每日自动备份、一键完整备份与恢复

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 📻 守听、信标与点名
- **国际信标**：NCDXF / IARU 18 个短波信标实时轮播表，一键记为守听
- 国家授时中心 BPM / BPL / BPC、信标呼号自动锁定为守听，补全频率、位置和设备
- BR 开头的中继台呼号自动识别，一键改为“通过这个中继”
- **中继点名**：主控连续登记报到、重复报到提示、复制名单；也可作为报到方记录

</td>
<td width="50%" valign="top">

### ♿ 无障碍与外观
- 读屏友好：页面结构、实时播报、换页焦点；单选组和标签页可用方向键
- **色盲友好**模式：蓝 / 琥珀 / 品红配色，图表加花纹、提示加图标，三种色盲模拟测试
- **增强对比度**：跟随系统“增强对比度”自动加深文字和边框，也可手动开启
- 浅色 / 深色、字号放大、减少动效、Windows 高对比度
- **多语言界面**：简体中文、繁体中文（中国台湾 / 中国香港）、英文（按浏览器地区用美式或英式拼写）、日文；地名、服务器提示一并翻译

</td>
</tr>
</table>

> 完整功能清单见 [使用手册 · 功能一览](docs/GUIDE.md#功能一览)。

## 🚀 快速开始

需要一台装好 Docker 的 Linux 设备（树莓派 64 位 / 32 位系统、x86_64 服务器、能运行 `docker compose` 的 NAS 都可以）。还没装 Docker 的，先看 [使用手册 · 部署](docs/GUIDE.md#部署)。

```bash
git clone https://github.com/JimmyLing233/QSO_Log.git ~/qso-log
```

```bash
cd ~/qso-log && mkdir -p data
```

```bash
docker compose up -d --build
```

然后用同一网络里任意设备的浏览器打开 `http://服务器IP:9001`，设置自己的呼号和登录密码即可开始记录。

> 💡 不想用 Docker？只要有 Python 3.9+ 就能直接运行：`DATA_DIR=./data PORT=9001 python3 app/server.py`。详见 [不用 Docker 直接运行](docs/GUIDE.md#不用-docker-直接运行)。

## 📖 文档

| 文档 | 内容 |
| --- | --- |
| [使用手册](docs/GUIDE.md) | 部署、日常使用、功率与执照、电台联动、图像解码、HTTPS 与通行密钥、MCP、备份、常见问题、配置项 |
| [升级指南](UPGRADE.md) | 备份、升级、检查与回退的完整步骤 |
| [更新记录](CHANGELOG.md) | 各版本的变化 |
| [安全说明](SECURITY.md) | 内置的安全保护、部署建议与漏洞报告方式 |
| [数据格式](docs/FORMATS.md) | ADIF / CSV / JSON 导出格式与字段说明 |
| [测试说明](tests/README.md) | 自动化测试的内容与运行方法 |

## 🧱 技术架构

```
浏览器（电脑 / 手机 / 平板）
   │  原生 JavaScript · 自绘控件 · 离线队列 · Service Worker
   │
   ▼  HTTP / HTTPS（同一端口）
QSO Log 服务器 ── Python 标准库（ThreadingHTTPServer）
   ├─ SQLite（WAL，每次保存立即落盘）
   ├─ 纯 Python 实现：X.509 / RSA 证书签发、WebAuthn 通行密钥校验、私钥加密
   ├─ WSJT-X / JTDX UDP 监听 · rigctld / flrig 读取（可选）
   ├─ HamQTH / eQSL / LoTW / NOAA SWPC（可选，默认关闭）
   └─ MCP 服务（Streamable HTTP · SSE）◀── AI 助手
```

- **运行环境**：Docker（x86_64、arm64、armv7），或任何装有 Python 3.9+ 的系统。
- **容器加固**：非 root 用户、只读根文件系统、去掉全部 Linux capabilities、限制进程数。
- **离线可用**：国家数据、区划数据、地图都已打包在程序里，除可选的在线服务外运行时不需要联网。

## 🧪 测试

项目带有 700 多项自动化测试，覆盖接口与安全、MCP、HTTPS 与证书、通行密钥、中继目录、图像与 CW 解码器回归、CW 智能校正与电键译码、计算工具数值、APRS 解析、浏览器冒烟测试（含读屏与键盘检查）和前端 XSS 扫描。每个测试都在临时目录里启动自己的服务器，不会碰到真实数据。

```bash
sh tests/run.sh          # 全部（浏览器测试需要 Node.js 和 Playwright）
```

```bash
sh tests/run.sh quick    # 只跑不需要浏览器的部分
```

## 🗺️ 路线图

- [ ] 自动备份另存到 U 盘、NAS 或 WebDAV
- [ ] 上传日志到 Club Log、QRZ Logbook
- [ ] 从网址定期更新中继目录
- [ ] 英文界面

欢迎在 [Issues](https://github.com/JimmyLing233/QSO_Log/issues) 里提出你的想法。

## 🤝 参与贡献

欢迎提交 Issue 和 Pull Request：

1. Fork 本仓库并新建分支。
2. 修改后运行 `sh tests/run.sh`，确保测试全部通过；新功能请附上测试。
3. 提交 Pull Request，说明改动内容和原因。

项目坚持**零第三方运行依赖**：后端只用 Python 标准库，前端不引入框架和构建工具。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告，不要发公开 Issue。

## 🙏 致谢

QSO Log 用到了这些开放数据与项目，感谢它们的作者：

- [AD1C Country Files](https://www.country-files.com/)（Jim Reisert AD1C）与 [@ham2k/lib-country-files](https://github.com/ham2k/ham-js-libs)：DXCC 与分区数据
- [china-division](https://github.com/modood/Administrative-divisions-of-China)：省、市、区县区划
- [Natural Earth](https://www.naturalearthdata.com/) 与 [world-atlas](https://github.com/topojson/world-atlas)：离线地图
- [i18n-iso-countries](https://github.com/michaelwittig/node-i18n-iso-countries)、[pypinyin](https://github.com/mozillazg/python-pinyin)：国家中文名与拼音检索
- [cn-repeater-index](https://github.com/Tbe1998/cn-repeater-index)（BG5FSN）：内置中继目录
- [Unicode Unihan](https://www.unicode.org/charts/unihan.html)、[phrase-pinyin-data](https://github.com/mozillazg/phrase-pinyin-data)、[jieba](https://github.com/fxsjy/jieba)：CW 解码的四位中文电码表、拼音音节表与拼音转汉字词典
- [OpenCC](https://github.com/BYVoid/OpenCC)、pypinyin、Unicode CLDR（浏览器内置）：繁体界面的字形转换、英文地名拼音、各语言的国家名（只在生成翻译文件时使用）
- WSJT-X、JTDX、Hamlib、flrig：电台联动所用的公开协议

完整的许可与声明见 [使用手册 · 数据来源](docs/GUIDE.md#数据来源)，以及程序里的“设置 → 系统 → 开源许可与声明”。

## 📄 许可证

QSO Log 以 [MIT 许可证](LICENSE) 开源，Copyright (c) 2026 Akari。

以下文件不在 MIT 许可范围内：`app/static/logo-crac.png`（著作权归 CRAC）、`app/data/cty_builtin.json`（AD1C Country Files，按其官网条款）、`app/data/repeaters_cn.json`（cn-repeater-index，MIT，版权归原作者，见 `repeaters_cn.LICENSE`）、`app/static/cw_ctc.json` 与 `app/static/cwpy.js`（由 Unicode Unihan 数据库生成，Unicode License v3）、`app/static/cw_py.json`（由 Unicode Unihan、phrase-pinyin-data（MIT）与 jieba 词频（MIT）生成；各自的版权与许可声明见文件内）。

<p align="center"><sub>73 de QSO Log</sub></p>
