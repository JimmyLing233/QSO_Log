# 数据格式说明

QSO Log 提供四种输出：

| 输出 | 在哪里 | 文件 / 内容 | 适合 |
|---|---|---|---|
| **ADIF** | 日志页右上角“ADIF”（按当前筛选）；设置 → 数据 →“导出全部 ADIF” | `qsolog-YYYYMMDD-HHMMSS.adi` | 导入 LoTW、QRZ、ClubLog、Log4OM、WSJT-X 等日志软件 |
| **CSV** | 日志页右上角“CSV”（按当前筛选）；设置 → 数据 →“导出 CSV” | `qsolog-YYYYMMDD-HHMMSS.csv` | Excel、WPS、数据分析 |
| **单条记录 JSON** | 日志页每行末尾的复制按钮；编辑弹窗里的“复制 JSON” | 复制到剪贴板的格式化 JSON | 分享、存档、对接其他程序 |
| **数据库备份** | 设置 → 数据 →“下载数据库备份”；`data/backups/` 每日自动备份 | `qsolog-backup-*.db`（SQLite） | 完整备份与恢复 |

示例文件都在 [`docs/examples/`](examples/) 里：它们是程序实际导出的内容，单条记录 JSON 已用 [`qso-record.schema.json`](qso-record.schema.json) 校验通过。

## 通用约定

- **时间**一律为 **UTC**。记录时间精确到分钟。
- **频率**单位 MHz，**功率**单位 W，**距离**单位 km。
- **编码**：UTF-8。CSV 带 BOM，方便 Excel 直接打开中文。
- **省份**使用全称，如“广东省”“广西壮族自治区”“香港特别行政区”“台湾省”。
- **国家 / 地区**使用中文名；港澳台为“中国香港 / 中国澳门 / 中国台湾”。
- **QSL 状态**：`Y` 是，`N` 否，`R` 已请求，`Q` 排队中，`I` 忽略。
- **网格**为梅登海德网格，2、4、6 或 8 位，如 `OM89`、`OM89aw`。

---

## 一、单条记录 JSON

格式标识：`"format": "qsolog-record@1"`。

### 规则

- **空字段不输出**；如果一个分组里所有字段都为空，整个分组也不输出。
- 数值字段（频率、功率、DXCC 编号、分区、距离）输出为数字，其余为字符串。
- `time_utc` 格式为 `YYYY-MM-DDTHH:MMZ`；`created_at` / `updated_at` 格式为 `YYYY-MM-DDTHH:MM:SSZ`。
- `offset_mhz` 只在中继通联时输出，等于“发射频率 − 接收频率”。
- 正式的结构定义见 [`qso-record.schema.json`](qso-record.schema.json)（JSON Schema 2020-12）。

### 结构

```
{
  format, id, call, type, time_utc, time_off_utc, via,
  radio:    { band, mode, freq_mhz, freq_rx_mhz, offset_mhz, tx_power_w, ctcss_tx, ctcss_rx,
              repeater, satellite, sat_mode, propagation },
  report:   { rst_sent, rst_rcvd, heard_with },
  contact:  { name, country, province, city, district, landmark, qth, grid,
              dxcc, continent, cq_zone, itu_zone, rig, antenna, power_w },
  station:  { callsign, operator, operator_name, license_no, grid,
              province, city, district, landmark, rig, antenna, sota_ref, pota_ref },
  activity: { contest_id, stx, srx, sota_ref, pota_ref, iota },
  qsl:      { sent, rcvd, via, sent_via, ref, lotw_sent, lotw_rcvd, eqsl_sent, eqsl_rcvd },
  distance_km, comment, created_at, updated_at
}
```

### 字段说明

| 字段 | 类型 | 说明 | 对应 ADIF |
|---|---|---|---|
| `format` | 字符串 | 固定为 `qsolog-record@1` | — |
| `id` | 整数 | 记录编号（本程序数据库内） | — |
| `call` | 字符串 | 对方呼号；守听时为被收听的电台 | `CALL` |
| `type` | `QSO` / `SWL` | 通联 / 守听 | `SWL` |
| `time_utc` | 字符串 | 开始时间 | `QSO_DATE` + `TIME_ON` |
| `time_off_utc` | 字符串 `HH:MM` | 结束时间 | `QSO_DATE_OFF` + `TIME_OFF` |
| `via` | `direct` / `repeater` / `satellite` / `internet` | 直频 / 中继 / 卫星 / 网络 | `APP_QSOLOG_VIA`、`PROP_MODE` |
| `radio.band` | 字符串 | 波段，如 `20m`、`70cm` | `BAND` |
| `radio.mode` | 字符串 | 模式代码，如 `SSB`、`FM`、`FT8` | `MODE` / `SUBMODE` |
| `radio.freq_mhz` | 数字 | 发射频率；中继、卫星时为上行 | `FREQ` |
| `radio.freq_rx_mhz` | 数字 | 接收频率（下行） | `FREQ_RX` |
| `radio.offset_mhz` | 数字 | 频差（发射 − 接收），仅中继 | — |
| `radio.tx_power_w` | 数字 | 我方发射功率 | `TX_PWR` |
| `radio.ctcss_tx` / `ctcss_rx` | 字符串 | 发射 / 接收亚音：CTCSS 如 `88.5`，DCS 如 `D023N` | `APP_QSOLOG_CTCSS` / `_CTCSS_RX` |
| `radio.repeater` | 字符串 | 中继名称 / 呼号，或网络节点 / 房间 | `APP_QSOLOG_RPT` |
| `radio.satellite` / `sat_mode` | 字符串 | 卫星名称 / 卫星模式 | `SAT_NAME` / `SAT_MODE` |
| `radio.propagation` | 字符串 | 传播方式（ADIF 枚举，如 `F2`、`ES`、`RPT`） | `PROP_MODE` |
| `report.rst_sent` | 字符串 | 发出的信号报告；守听时为收听报告 | `RST_SENT` |
| `report.rst_rcvd` | 字符串 | 收到的信号报告 | `RST_RCVD` |
| `report.heard_with` | 字符串 | 守听时对方正在联络的电台 | `APP_QSOLOG_HEARD_WITH` |
| `contact.name` | 字符串 | 对方姓名 | `NAME` |
| `contact.country` | 字符串 | 国家 / 地区（中文） | `COUNTRY`（英文）、`APP_QSOLOG_COUNTRY`（中文） |
| `contact.province` / `city` / `district` / `landmark` | 字符串 | 省 / 市 / 区县 / 地标 | `APP_QSOLOG_PROVINCE` 等 |
| `contact.qth` | 字符串 | 市 + 区县 + 地标；导入的记录保留原 QTH | `QTH` |
| `contact.grid` | 字符串 | 对方网格 | `GRIDSQUARE` |
| `contact.dxcc` | 整数 | DXCC 实体编号（上传 `cty.csv` 后才有） | `DXCC` |
| `contact.continent` | 字符串 | 大洲：`AS` `EU` `NA` `SA` `AF` `OC` `AN` | `CONT` |
| `contact.cq_zone` / `itu_zone` | 整数 | CQ / ITU 分区 | `CQZ` / `ITUZ` |
| `contact.rig` / `antenna` / `power_w` | 字符串 / 字符串 / 数字 | 对方设备、天线、功率 | `RIG` / `APP_QSOLOG_ANTENNA` / `RX_PWR` |
| `station.callsign` | 字符串 | 本次使用的我方呼号 | `STATION_CALLSIGN` |
| `station.operator` / `operator_name` | 字符串 | 操作员呼号 / 姓名 | `OPERATOR` / `APP_QSOLOG_OPERATOR_NAME` |
| `station.license_no` | 字符串 | 所用电台执照编号 | `APP_QSOLOG_LICENSE` |
| `station.grid` | 字符串 | 我方网格 | `MY_GRIDSQUARE` |
| `station.province` / `city` / `district` / `landmark` | 字符串 | 我方位置 | `APP_QSOLOG_MY_PROVINCE`、`MY_CITY` 等 |
| `station.rig` / `antenna` | 字符串 | 我方设备 / 天线 | `MY_RIG` / `MY_ANTENNA` |
| `station.sota_ref` / `pota_ref` | 字符串 | 我方 SOTA / POTA 参考号 | `MY_SOTA_REF` / `MY_POTA_REF` |
| `activity.contest_id` / `stx` / `srx` | 字符串 | 比赛名称、发出 / 收到的交换 | `CONTEST_ID` / `STX_STRING` / `SRX_STRING` |
| `activity.sota_ref` / `pota_ref` / `iota` | 字符串 | 对方的 SOTA / POTA / IOTA | `SOTA_REF` / `POTA_REF` / `IOTA` |
| `qsl.sent` / `rcvd` | QSL 状态 | 纸质 QSL 卡发 / 收 | `QSL_SENT` / `QSL_RCVD` |
| `qsl.via` | 字符串 | QSL 经由（管理员呼号） | `QSL_VIA` |
| `qsl.sent_via` | `B` / `D` / `E` / `M` | 卡片局 / 直邮 / 电子 / 经管理员 | `QSL_SENT_VIA` |
| `qsl.ref` | 字符串 | 单据号：卡片局单号、挂号信 / 快递单号等 | `APP_QSOLOG_QSL_REF` |
| `qsl.lotw_*` / `eqsl_*` | QSL 状态 | LoTW / eQSL 上传与确认 | `LOTW_QSL_*` / `EQSL_QSL_*` |
| `distance_km` | 数字 | 按双方网格中心计算的大圆距离 | `DISTANCE`（取整） |
| `comment` | 字符串 | 备注 | `COMMENT` |
| `created_at` / `updated_at` | 字符串 | 创建 / 最后修改时间 | — |

### 模板：完整字段

所有字段都列出来的模板（[`examples/record-full.json`](examples/record-full.json)）。自己生成记录时，不需要的字段直接删掉：

```json
{
  "format": "qsolog-record@1",
  "id": 1024,
  "call": "BD7JXY/P",
  "type": "QSO",
  "time_utc": "2026-12-05T08:30Z",
  "time_off_utc": "08:42",
  "via": "repeater",
  "radio": {
    "band": "70cm",
    "mode": "FM",
    "freq_mhz": 434.46,
    "freq_rx_mhz": 439.46,
    "offset_mhz": -5,
    "tx_power_w": 5,
    "ctcss_tx": "88.5",
    "ctcss_rx": "88.5",
    "repeater": "BR7XX 深圳 439.460",
    "propagation": "RPT"
  },
  "report": {
    "rst_sent": "59",
    "rst_rcvd": "57"
  },
  "contact": {
    "name": "陈",
    "country": "中国",
    "province": "广东省",
    "city": "深圳市",
    "district": "南山区",
    "landmark": "深圳湾公园",
    "qth": "深圳市 南山区 深圳湾公园",
    "grid": "OL72bm",
    "dxcc": 318,
    "continent": "AS",
    "cq_zone": 24,
    "itu_zone": 44,
    "rig": "FT-65",
    "antenna": "拉杆天线",
    "power_w": 5
  },
  "station": {
    "callsign": "BG1ABC",
    "operator": "BA1XYZ",
    "operator_name": "老王",
    "license_no": "BJ-0000001",
    "grid": "OM89aw",
    "province": "北京市",
    "district": "海淀区",
    "landmark": "香山公园",
    "rig": "IC-705",
    "antenna": "拉杆天线",
    "sota_ref": "BY/BJ-001",
    "pota_ref": "CN-0001"
  },
  "activity": {
    "contest_id": "CQ-WW-SSB",
    "stx": "59 24",
    "srx": "59 24",
    "sota_ref": "BY/GD-001",
    "pota_ref": "CN-0002",
    "iota": "AS-007"
  },
  "qsl": {
    "sent": "Y",
    "rcvd": "R",
    "via": "BG1ABC",
    "sent_via": "B",
    "ref": "SF1234567890",
    "lotw_sent": "Y",
    "lotw_rcvd": "N",
    "eqsl_sent": "Y",
    "eqsl_rcvd": "N"
  },
  "distance_km": 1945.1,
  "comment": "示例记录",
  "created_at": "2026-12-05T08:43:10Z",
  "updated_at": "2026-12-05T08:43:10Z"
}
```

> 模板中的呼号、执照编号和参考号都是示例，不对应真实电台。

### 模板：最简直频通联

[`examples/record-minimal.json`](examples/record-minimal.json)：

```json
{
  "format": "qsolog-record@1",
  "id": 7,
  "call": "JA1XYZ",
  "type": "QSO",
  "time_utc": "2026-12-05T10:11Z",
  "via": "direct",
  "radio": { "band": "20m", "mode": "FT8", "freq_mhz": 14.074, "tx_power_w": 10 },
  "report": { "rst_sent": "-10", "rst_rcvd": "-12" },
  "contact": { "country": "日本", "grid": "PM95" },
  "station": { "callsign": "BG1ABC" },
  "created_at": "2026-12-05T10:12:03Z",
  "updated_at": "2026-12-05T10:12:03Z"
}
```

### 模板：守听（SWL）

[`examples/record-swl.json`](examples/record-swl.json)。守听记录没有发射功率；`rst_sent` 是收听报告，`heard_with` 是对方正在联络的电台：

```json
{
  "format": "qsolog-record@1",
  "id": 8,
  "call": "JA1XYZ",
  "type": "SWL",
  "time_utc": "2026-12-05T11:00Z",
  "via": "direct",
  "radio": { "band": "40m", "mode": "SSB", "freq_mhz": 7.05 },
  "report": { "rst_sent": "57", "heard_with": "BG1ABC" },
  "contact": { "country": "日本" },
  "station": { "callsign": "BG1ABC" },
  "created_at": "2026-12-05T11:01:20Z",
  "updated_at": "2026-12-05T11:01:20Z"
}
```

### 校验

用 Python 的 `jsonschema`：

```bash
pip install jsonschema
```

```bash
python3 -c "import json,jsonschema; jsonschema.validate(json.load(open('record.json')), json.load(open('docs/qso-record.schema.json'))); print('OK')"
```

用 Node.js 的 `ajv-cli`：

```bash
npx ajv-cli validate --spec=draft2020 -s docs/qso-record.schema.json -d record.json
```

---

## 二、ADIF

导出为 ADIF 3.1.4 的 `.adi` 文本格式，UTF-8 编码。示例见 [`examples/export.adi`](examples/export.adi)。

### 文件头

```
QSO Log ADIF export
<ADIF_VER:5>3.1.4
<PROGRAMID:6>QSOLog
<PROGRAMVERSION:5>1.4.0
<CREATED_TIMESTAMP:15>20261205 160640
<EOH>
```

### 示例记录

一条中继通联（实际为一行，这里按字段折行）：

```
<CALL:6>BD7JXY <QSO_DATE:8>20261205 <TIME_ON:6>083000 <FREQ:6>434.46 <BAND:4>70cm
<MODE:2>FM <QSO_DATE_OFF:8>20261205 <TIME_OFF:6>084200 <COUNTRY:5>China
<APP_QSOLOG_COUNTRY:6>中国 <DISTANCE:4>1945 <APP_QSOLOG_VIA:3>RPT <FREQ_RX:6>439.46
<TX_PWR:1>5 <RST_SENT:2>59 <RST_RCVD:2>57 <APP_QSOLOG_RPT:20>BR1AA 北京 439.460
<APP_QSOLOG_CTCSS:4>88.5 <PROP_MODE:3>RPT <NAME:3>陈 <APP_QSOLOG_PROVINCE:9>广东省
<APP_QSOLOG_CITY:9>深圳市 <APP_QSOLOG_DISTRICT:9>南山区 <APP_QSOLOG_LANDMARK:15>深圳湾公园
<QTH:35>深圳市 南山区 深圳湾公园 <GRIDSQUARE:6>OL72bm <RX_PWR:1>5 <RIG:5>FT-65
<APP_QSOLOG_ANTENNA:12>拉杆天线 <STATION_CALLSIGN:6>BG1ABC <APP_QSOLOG_LICENSE:17>示例 BJ-0000001
<MY_GRIDSQUARE:6>OM89aw <APP_QSOLOG_MY_PROVINCE:9>北京市 <APP_QSOLOG_MY_DISTRICT:9>海淀区
<APP_QSOLOG_MY_LANDMARK:12>香山公园 <MY_RIG:6>IC-705 <MY_ANTENNA:12>拉杆天线 <QSL_SENT:1>Y
<QSL_RCVD:1>R <QSL_SENT_VIA:1>B <LOTW_QSL_SENT:1>Y <COMMENT:12>示例记录 <EOR>
```

### 导出规则

- 每个字段的长度按 **UTF-8 字节数**计算（例如“陈”是 3 字节）。导入时同样按字节读取。
- 空字段不输出。
- `COUNTRY` 输出英文名（能识别时）；中文名另存在 `APP_QSOLOG_COUNTRY`。
- 有结束时间时输出 `QSO_DATE_OFF` 和 `TIME_OFF`；结束时间早于开始时间时，按跨零点处理，结束日期加一天。
- `DISTANCE` 取整到 km。
- 导入时保留的未知字段，导出时原样写回。

### 字段对照

**标准 ADIF 字段**

| 程序字段 | ADIF 字段 | 说明 |
|---|---|---|
| 对方呼号 | `CALL` | |
| 日期、时间 | `QSO_DATE`、`TIME_ON` | `YYYYMMDD`、`HHMMSS`（UTC） |
| 结束时间 | `QSO_DATE_OFF`、`TIME_OFF` | |
| 频率 / 接收频率 | `FREQ` / `FREQ_RX` | MHz |
| 波段 | `BAND` | |
| 模式 | `MODE`、`SUBMODE` | 见下方模式映射 |
| 功率 / 对方功率 | `TX_PWR` / `RX_PWR` | W |
| 信号报告 | `RST_SENT`、`RST_RCVD` | |
| 卫星 | `SAT_NAME`、`SAT_MODE` | |
| 传播方式 | `PROP_MODE` | 中继 `RPT`、卫星 `SAT`、网络 `INTERNET` |
| 守听 | `SWL` | 守听记录为 `Y` |
| 姓名 / QTH / 网格 | `NAME` / `QTH` / `GRIDSQUARE` | |
| 国家 / 地区 | `COUNTRY` | 英文名 |
| DXCC / 大洲 / 分区 | `DXCC` / `CONT` / `CQZ` / `ITUZ` | |
| 对方设备 | `RIG` | |
| 我方呼号 / 操作员 | `STATION_CALLSIGN` / `OPERATOR` | |
| 我方网格 / 城市 / 设备 / 天线 | `MY_GRIDSQUARE` / `MY_CITY` / `MY_RIG` / `MY_ANTENNA` | |
| 比赛 | `CONTEST_ID`、`STX_STRING`、`SRX_STRING` | |
| 参考号 | `SOTA_REF`、`POTA_REF`、`IOTA`、`MY_SOTA_REF`、`MY_POTA_REF` | |
| QSL | `QSL_SENT`、`QSL_RCVD`、`QSL_VIA`、`QSL_SENT_VIA` | |
| LoTW / eQSL | `LOTW_QSL_SENT`、`LOTW_QSL_RCVD`、`EQSL_QSL_SENT`、`EQSL_QSL_RCVD` | |
| 距离 | `DISTANCE` | km |
| 备注 | `COMMENT` | 导入时 `COMMENT` 为空则读 `NOTES` |

**自定义字段（`APP_QSOLOG_`）**

ADIF 没有对应标准字段的信息用这些字段保存。其他日志软件会忽略它们，导回 QSO Log 时完整恢复：

| ADIF 字段 | 内容 |
|---|---|
| `APP_QSOLOG_VIA` | 通联方式：空（直频）/ `RPT` / `SAT` / `NET` |
| `APP_QSOLOG_RPT` | 中继名称 / 呼号，或网络节点 |
| `APP_QSOLOG_CTCSS` / `APP_QSOLOG_CTCSS_RX` | 发射 / 接收亚音 |
| `APP_QSOLOG_HEARD_WITH` | 守听时对方正在联络的电台 |
| `APP_QSOLOG_COUNTRY` | 国家 / 地区中文名 |
| `APP_QSOLOG_PROVINCE` / `_CITY` / `_DISTRICT` / `_LANDMARK` | 对方省、市、区县、地标 |
| `APP_QSOLOG_MY_PROVINCE` / `_MY_DISTRICT` / `_MY_LANDMARK` | 我方省、区县、地标（市用标准字段 `MY_CITY`） |
| `APP_QSOLOG_ANTENNA` | 对方天线 |
| `APP_QSOLOG_OPERATOR_NAME` | 操作员姓名 |
| `APP_QSOLOG_LICENSE` | 所用电台执照编号 |
| `APP_QSOLOG_QSL_REF` | QSL 单据号（卡片局单号、挂号信 / 快递单号等） |

### 模式映射

程序里统一用一个“模式”字段，导出时按 ADIF 规范拆成 `MODE` / `SUBMODE`：

| 程序中的模式 | `MODE` | `SUBMODE` |
|---|---|---|
| USB / LSB | `SSB` | `USB` / `LSB` |
| FT4、JS8、Q65、FST4 | `MFSK` | 同名 |
| PSK31、PSK63 | `PSK` | 同名 |
| DMR、C4FM、FREEDV、M17 | `DIGITALVOICE` | 同名 |
| D-STAR | `DSTAR` | — |
| 其他（SSB、CW、FM、AM、FT8、RTTY、SSTV 等） | 同名 | — |

导入时反过来处理：`MODE` 为 `MFSK`、`PSK`、`DIGITALVOICE`、`JT65`、`JT9`、`OLIVIA`、`CONTESTI` 且有 `SUBMODE` 时，取 `SUBMODE`；`DSTAR` 转为 `D-STAR`。

### 导入规则

- 必须有 `CALL`、`QSO_DATE`、`TIME_ON`，缺少的记录跳过并在结果里列出原因。
- **重复判定**：同呼号、同一分钟、同波段、同模式视为重复，默认跳过（可在导入时取消勾选）。
- `SWL:Y` 导入为守听记录；`PROP_MODE` 为 `RPT` / `SAT` / `INTERNET` 时自动识别为中继 / 卫星 / 网络。
- `COUNTRY` 为英文名时自动转为中文名；也可以是 ISO 代码。
- 格式不合规的可选字段（例如网格写错）会被丢弃，记录其余部分照常导入。
- 无法识别的 ADIF 字段原样保存，导出时写回。

---

## 三、CSV

UTF-8（带 BOM）、逗号分隔，第一行为列名。示例见 [`examples/export.csv`](examples/export.csv)。

### 列

| 列名 | 说明 | 格式 / 取值 |
|---|---|---|
| `id` | 记录编号 | 整数 |
| `call` | 对方呼号 | |
| `ts` | 开始时间（UTC） | `YYYY-MM-DD HH:MM:SS` |
| `qso_type` | 类型 | 空 = 通联，`SWL` = 守听 |
| `via` | 方式 | 空 = 直频，`RPT` / `SAT` / `NET` |
| `freq` / `freq_rx` | 发射 / 接收频率 | MHz |
| `band` / `mode` | 波段 / 模式 | |
| `power` | 发射功率 | W |
| `rst_sent` / `rst_rcvd` | 信号报告 | |
| `rpt_name` | 中继名称 / 网络节点 | |
| `ctcss` / `ctcss_rx` | 发射 / 接收亚音 | |
| `sat_name` / `sat_mode` | 卫星 / 卫星模式 | |
| `prop_mode` | 传播方式 | ADIF 枚举 |
| `heard_with` | 守听时对方正在联络的电台 | |
| `name` | 对方姓名 | |
| `province` / `city` / `district` / `landmark` | 对方省、市、区县、地标 | |
| `qth` | 对方 QTH | |
| `grid` | 对方网格 | |
| `country` | 国家 / 地区（中文） | |
| `dxcc` / `cont` / `cqz` / `ituz` | DXCC 编号、大洲、CQ / ITU 分区 | |
| `rx_pwr` / `rig` / `antenna` | 对方功率、设备、天线 | |
| `station_call` | 我方使用的呼号 | |
| `operator` / `operator_name` | 操作员呼号 / 姓名 | |
| `license_no` | 电台执照编号 | |
| `my_grid` / `my_province` / `my_city` / `my_district` / `my_landmark` | 我方位置 | |
| `my_qth` | 我方位置合并文本 | |
| `my_rig` / `my_antenna` | 我方设备 / 天线 | |
| `time_off` | 结束时间（UTC） | `HH:MM:SS` |
| `contest_id` / `stx` / `srx` | 比赛与交换 | |
| `sota_ref` / `pota_ref` / `iota` | 对方参考号 | |
| `my_sota_ref` / `my_pota_ref` | 我方参考号 | |
| `qsl_sent` / `qsl_rcvd` / `qsl_via` / `qsl_sent_via` / `qsl_ref` | QSL 与单据号 | |
| `lotw_sent` / `lotw_rcvd` / `eqsl_sent` / `eqsl_rcvd` | LoTW / eQSL | |
| `comment` | 备注 | |
| `distance` | 距离 | km，保留一位小数 |

### 说明

- 为防止表格软件把内容当作公式执行，以 `=`、`+`、`@`、制表符开头，或以 `-` 开头但不是数字的值，会在前面加一个单引号 `'`。信号报告 `-10` 这类数字不受影响。
- CSV 只用于查看和分析，不能导回本程序；需要往返请用 ADIF。

---

## 四、按条件导出（命令行）

导出接口需要登录。下面的例子先登录保存 Cookie，再按条件导出。`服务器IP`、端口和密码请换成你的：

```bash
curl -c cookie.txt -H 'X-Requested-With: QSOLog' -H 'Content-Type: application/json' -d '{"password":"你的密码"}' http://服务器IP:9001/api/login
```

```bash
curl -b cookie.txt -o 2026.adi 'http://服务器IP:9001/api/export?format=adi&from=2026-01-01&to=2026-12-31'
```

```bash
curl -b cookie.txt -o vhf-repeater.csv 'http://服务器IP:9001/api/export?format=csv&band=cat:VHF&via=RPT'
```

可用的筛选参数：

| 参数 | 取值 |
|---|---|
| `format` | `adi`（默认）或 `csv` |
| `q` | 关键字：呼号、姓名、位置、中继、备注等 |
| `band` | 波段，如 `20m`；或大类 `cat:LF`、`cat:HF`、`cat:VHF`、`cat:UHF`、`cat:SHF` |
| `mode` | 模式代码，如 `FM` |
| `type` | `qso` 仅通联，`swl` 仅守听 |
| `via` | `direct`、`RPT`、`SAT`、`NET` |
| `province` | 省级行政区全称，如 `广东省` |
| `qsl` | `confirmed` 已确认（含 LoTW / eQSL），`pending` 未确认 |
| `from` / `to` | 起止日期 `YYYY-MM-DD`（UTC） |

---

## 五、数据库备份

备份文件是标准 SQLite 3 数据库，可以用 [DB Browser for SQLite](https://sqlitebrowser.org/) 或 `sqlite3` 命令行打开：

| 表 | 内容 |
|---|---|
| `qso` | 通联记录：列与 CSV 相同，另有 `extra`（导入时保留的未知 ADIF 字段，JSON）、`created_at`、`updated_at`、`auto_country` / `auto_province`（是否为自动识别） |
| `settings` | 设置：键值对，值多为 JSON（我的呼号、操作员、设备、天线、地址、台站配置、电台执照、常用中继等）；其中 `password_hash` 为登录密码的哈希 |
| `sessions` | 登录会话（只保存令牌哈希） |

恢复方法见 README 的“数据与备份”一节。
