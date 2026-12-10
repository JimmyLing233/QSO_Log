"""MCP（Model Context Protocol）服务端：JSON-RPC 2.0 协议处理与工具定义。

只用标准库。传输层（Streamable HTTP 与旧版 SSE）和工具的具体实现在 server.py 里，
这里只负责：协议握手、工具列表、按密钥权限过滤、把工具结果包装成 MCP 格式。
"""
import json

PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
SERVER_NAME = "qso-log"

INSTRUCTIONS = (
    "这是一个业余无线电通联日志（QSO Log）。时间一律为 UTC；频率单位 MHz；功率单位 W。"
    "查询类工具可以随意调用。新增、修改、删除记录前，请先向用户复述要写入的内容并得到确认；"
    "新增前建议先用 lookup_call 看看是否已经联络过。"
)


def _s(desc, **kw):
    d = {"type": "string", "description": desc}
    d.update(kw)
    return d


def _n(desc, **kw):
    d = {"type": "number", "description": desc}
    d.update(kw)
    return d


QSO_FIELDS = {
    "call": _s("对方呼号，例如 BG1ABC、JA1XYZ/P"),
    "ts": _s("通联开始时间（UTC），格式 YYYY-MM-DD HH:MM；省略时用当前时间"),
    "freq": _n("发射频率（MHz），例如 14.074"),
    "band": _s("波段，例如 20m、2m、70cm；填了频率可省略"),
    "mode": _s("模式，例如 SSB、CW、FM、FT8"),
    "power": _n("我方发射功率（W）"),
    "rst_sent": _s("发出的信号报告，例如 59、599、-10"),
    "rst_rcvd": _s("收到的信号报告"),
    "name": _s("对方姓名"),
    "qth": _s("对方位置（自由文本）"),
    "grid": _s("对方梅登海德网格，例如 OM89"),
    "province": _s("对方省份（中国呼号可省略，会自动推断）"),
    "city": _s("对方城市"),
    "comment": _s("备注"),
    "qso_type": _s("QSO（通联，默认）或 SWL（守听）", enum=["QSO", "SWL"]),
    "via": _s("通联方式：留空为直频，RPT 中继，SAT 卫星，NET 网络", enum=["", "RPT", "SAT", "NET"]),
    "freq_rx": _n("接收频率（MHz），中继或卫星时填写"),
    "rpt_name": _s("中继名称"),
    "ctcss": _s("亚音，例如 88.5"),
    "sat_name": _s("卫星名称"),
    "station_call": _s("我方使用的呼号；省略时用台站主呼号"),
    "operator": _s("操作员呼号（他人操作时填写）"),
    "time_off": _s("结束时间（UTC），HH:MM"),
}

# name, 标题, 说明, 输入参数, 需要的权限（read / write）, 是否会删除数据
TOOLS = [
    ("search_qsos", "搜索通联记录",
     "按呼号、关键字、波段、模式、日期等条件搜索通联记录，结果按时间倒序。",
     {"type": "object", "properties": {
         "q": _s("关键字：呼号、姓名、位置、中继名、备注等"),
         "band": _s("波段，例如 20m；也可以用 cat:HF、cat:VHF、cat:UHF 按大类"),
         "mode": _s("模式，例如 FT8"),
         "from": _s("开始日期（UTC），YYYY-MM-DD"),
         "to": _s("结束日期（UTC），YYYY-MM-DD"),
         "type": _s("qso 只看通联，swl 只看守听", enum=["", "qso", "swl"]),
         "province": _s("对方省份全称，例如 广东省"),
         "qsl": _s("confirmed 已确认，pending 未确认", enum=["", "confirmed", "pending"]),
         "limit": {"type": "integer", "description": "最多返回条数，默认 20，最大 100", "minimum": 1, "maximum": 100}}},
     "read", False),
    ("get_qso", "查看一条记录", "按编号读取一条通联记录的全部字段。",
     {"type": "object", "properties": {"id": {"type": "integer", "description": "记录编号"}}, "required": ["id"]},
     "read", False),
    ("lookup_call", "查询呼号",
     "查询一个呼号：所属国家 / 地区、DXCC、分区、中国呼号的省份推断，以及以前和这个呼号的通联记录（是否首次通联、联络过哪些波段模式）。",
     {"type": "object", "properties": {"call": _s("呼号")}, "required": ["call"]}, "read", False),
    ("log_stats", "日志统计", "总通联数、本月本年、按波段 / 模式 / 国家统计、确认数、最远距离等。",
     {"type": "object", "properties": {}}, "read", False),
    ("award_progress", "奖状进度",
     "中国省份、DXCC、CQ 分区、大洲、网格（含 VUCC）的已通联与已确认数量，并列出还没通联的省份和分区。",
     {"type": "object", "properties": {}}, "read", False),
    ("station_info", "台站信息",
     "我方主呼号、其他呼号、操作证等级、执照核定功率与有效期、操作员、设备、天线、台站配置（不含证件编号）。",
     {"type": "object", "properties": {}}, "read", False),
    ("check_power", "功率合规检查",
     "按操作证等级和电台执照核定功率，检查在某个频率用某个功率是否超限。",
     {"type": "object", "properties": {"freq": _n("频率（MHz）"), "power": _n("功率（W）"),
                                       "operator": _s("操作员呼号或姓名；省略时按本人")},
      "required": ["freq", "power"]}, "read", False),
    ("grid_distance", "网格距离与方位",
     "计算两个梅登海德网格之间的大圆距离（km）和方位角；起点省略时用我方固定台网格。",
     {"type": "object", "properties": {"to": _s("目标网格"), "from": _s("起点网格（可省略）")}, "required": ["to"]},
     "read", False),
    ("solar_conditions", "太阳与传播指数",
     "太阳通量、K 指数、太阳黑子数等（需要在 QSO Log 里开启太阳指数）。",
     {"type": "object", "properties": {}}, "read", False),
    ("find_repeater", "查找中继台",
     "按中继呼号、地区或频率查找中继台的收发频率、频差、亚音和模式。数据来自内置的公开信息、用户导入的列表和常用中继，仅供参考。",
     {"type": "object", "properties": {"q": _s("中继呼号、地区或频率，例如 BR1BJ、深圳、439.46"),
                                       "limit": {"type": "integer", "description": "最多返回条数，默认 10，最大 50", "minimum": 1, "maximum": 50}},
      "required": ["q"]}, "read", False),
    ("export_adif", "导出 ADIF",
     "按条件导出 ADIF 文本（最多 2000 条），可用于导入其他日志软件。",
     {"type": "object", "properties": {"from": _s("开始日期（UTC），YYYY-MM-DD"), "to": _s("结束日期（UTC），YYYY-MM-DD"),
                                       "band": _s("波段"), "mode": _s("模式")}}, "read", False),
    ("add_qso", "新增通联记录",
     "新增一条通联或守听记录。会按呼号自动识别国家 / 省份，检查功率是否合规，并返回以前和这个呼号的通联次数。写入前请先让用户确认内容。",
     {"type": "object", "properties": QSO_FIELDS, "required": ["call"]}, "write", False),
    ("update_qso", "修改通联记录",
     "修改一条记录：只需给出要改的字段，其余保持不变。修改前请先让用户确认。",
     {"type": "object", "properties": dict({"id": {"type": "integer", "description": "记录编号"}}, **QSO_FIELDS),
      "required": ["id"]}, "write", False),
    ("delete_qso", "删除通联记录",
     "删除一条记录，删除后无法从 MCP 撤销（可从备份恢复）。删除前务必让用户确认。",
     {"type": "object", "properties": {"id": {"type": "integer", "description": "记录编号"}}, "required": ["id"]},
     "write", True),
]
TOOL_INDEX = {t[0]: t for t in TOOLS}


def tool_list(scope):
    out = []
    for name, title, desc, schema, need, destructive in TOOLS:
        if need == "write" and scope != "write":
            continue
        out.append({"name": name, "title": title, "description": desc, "inputSchema": schema,
                    "annotations": {"title": title, "readOnlyHint": need == "read", "destructiveHint": destructive,
                                    "idempotentHint": need == "read", "openWorldHint": False}})
    return out


def tool_catalog():
    """给网页“工具列表”用的说明。"""
    return [{"name": t[0], "title": t[1], "description": t[2], "scope": t[4], "destructive": t[5]} for t in TOOLS]


class ToolError(Exception):
    pass


def _error(mid, code, message):
    return {"jsonrpc": "2.0", "id": mid, "error": {"code": code, "message": message}}


def _result(mid, result):
    return {"jsonrpc": "2.0", "id": mid, "result": result}


def handle(msg, scope, call_tool, version):
    """处理一条 JSON-RPC 消息。返回响应对象；通知（没有 id）返回 None。"""
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
        return _error(None, -32600, "Invalid Request")
    method, mid = msg.get("method"), msg.get("id")
    is_note = "id" not in msg
    if not isinstance(method, str):
        return None if is_note else _error(mid, -32600, "Invalid Request")
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
    if is_note:
        return None
    if method == "initialize":
        asked = params.get("protocolVersion")
        ver = asked if asked in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0]
        return _result(mid, {"protocolVersion": ver, "capabilities": {"tools": {"listChanged": False}},
                             "serverInfo": {"name": SERVER_NAME, "title": "QSO Log 通联日志", "version": version},
                             "instructions": INSTRUCTIONS})
    if method == "ping":
        return _result(mid, {})
    if method == "tools/list":
        return _result(mid, {"tools": tool_list(scope)})
    if method in ("resources/list", "resources/templates/list"):
        return _result(mid, {"resources" if method == "resources/list" else "resourceTemplates": []})
    if method == "prompts/list":
        return _result(mid, {"prompts": []})
    if method == "tools/call":
        name, args = params.get("name"), params.get("arguments") or {}
        tool = TOOL_INDEX.get(name)
        if not tool or not isinstance(args, dict):
            return _error(mid, -32602, f"未知工具：{name}")
        if tool[4] == "write" and scope != "write":
            return _result(mid, {"content": [{"type": "text", "text": "这个密钥是只读的，不能修改日志。"}], "isError": True})
        try:
            data = call_tool(name, args)
        except ToolError as e:
            return _result(mid, {"content": [{"type": "text", "text": str(e)}], "isError": True})
        text = json.dumps(data, ensure_ascii=False, indent=1)
        res = {"content": [{"type": "text", "text": text}]}
        if isinstance(data, dict):
            res["structuredContent"] = data
        return _result(mid, res)
    return _error(mid, -32601, f"不支持的方法：{method}")
