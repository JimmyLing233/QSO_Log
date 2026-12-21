import mcp as M
import refdata as R
import repeaters as RP
import collections
import datetime as dt
import json
from api.handler import Handler
from config import log
from core.database import get_json_setting
from core.errors import ApiError
from core.records import LicenseResolver
from services.mcp_keys import grid_bearing, home_grid, qso_brief, qso_full
from services.validation import clean_text


class InternalHandler(Handler):
    """在进程内调用现有接口：MCP 工具和网页走同一套校验与业务逻辑。"""

    def __init__(self, body=None):   # noqa: D107 — 不经过 socket
        self._body = body or {}
        self._out = None
        self.headers = {"User-Agent": "MCP", "Content-Type": "application/json"}
        self.command = "GET"
        self.client_address = ("mcp", 0)

    def json(self, status, obj, headers=None):
        self._out = obj

    def send(self, status, body=b"", ctype="", headers=None):
        self._out = body

    def read_json(self, limit=None):
        return dict(self._body)

    def read_body(self, limit=None):
        return json.dumps(self._body).encode()

    def cookie_token(self):
        return ""

    def client_ip(self):
        return "mcp"


def internal(method, route, params=None, body=None):
    h = InternalHandler(body)
    fn = getattr(h, f"api_{method}_{route.split('/')[0]}")
    try:
        fn(route, {k: str(v) for k, v in (params or {}).items() if v not in (None, "")})
    except ApiError as e:
        raise M.ToolError(e.message) from None
    return h._out


def _need_int(args, key):
    try:
        return int(args.get(key))
    except (TypeError, ValueError):
        raise M.ToolError(f"{key} 需要是整数") from None


def mcp_call_tool(name, args, key):
    who = f"MCP（{key['name']}）"
    if name == "search_qsos":
        try:
            limit = min(max(int(args.get("limit") or 20), 1), 100)
        except (TypeError, ValueError):
            limit = 20
        p = {k: args.get(k) for k in ("q", "band", "mode", "from", "to", "type", "province", "qsl")}
        p["limit"] = limit
        r = internal("get", "qso", p)
        return {"total": r["total"], "shown": len(r["items"]), "items": [qso_brief(q) for q in r["items"]]}
    if name == "get_qso":
        return qso_full(internal("get", f"qso/{_need_int(args, 'id')}"))
    if name == "lookup_call":
        r = internal("get", "lookup", {"call": args.get("call"), "mygrid": home_grid()})
        r["recent"] = [qso_brief(q) for q in r.get("recent", [])]
        r["first_contact"] = r.get("count", 0) == 0
        r.pop("latest", None)
        return {k: v for k, v in r.items() if v not in (None, "", [])}
    if name == "log_stats":
        r = internal("get", "stats")
        for k in ("months", "hours", "license_set"):
            r.pop(k, None)
        r["provinces"] = [p for p in r.get("provinces", []) if p.get("n")]
        return r
    if name == "award_progress":
        a = internal("get", "awards")
        def miss(items, key):
            return [x.get(key) for x in items if not x.get("n")]
        out = {}
        if "provinces" in a:
            p = a["provinces"]
            out["china_provinces"] = {"worked": p.get("worked"), "confirmed": p.get("confirmed"), "total": 34,
                                      "not_worked": miss(p.get("all", []), "s")}
        for k, label, key, total in (("waz", "cq_zones", "k", 40), ("wac", "continents", "label", 6)):
            if k in a:
                out[label] = {"worked": a[k].get("worked"), "confirmed": a[k].get("confirmed"), "total": total,
                              "not_worked": miss(a[k].get("all", []), key)}
        if "dxcc" in a:
            out["dxcc"] = {"worked": a["dxcc"].get("worked"), "confirmed": a["dxcc"].get("confirmed"), "award_needs_confirmed": 100}
        if "grids" in a:
            out["grids"] = {"worked": a["grids"].get("worked"), "confirmed": a["grids"].get("confirmed")}
        if "vucc" in a:
            out["vucc"] = {"worked": a["vucc"].get("worked"), "confirmed": a["vucc"].get("confirmed"), "award_needs_confirmed": 100}
        return out
    if name == "station_info":
        st = internal("get", "settings")
        me, cert = st.get("me") or {}, (st.get("me") or {}).get("license") or {}
        classes = st.get("license_classes") or {}
        return {
            "call": me.get("call"), "name": me.get("name"),
            "other_calls": [c.get("call") for c in me.get("calls", []) if c.get("call")],
            "certificate_class": classes.get(cert.get("class"), cert.get("class") or "未设置"),
            "minor": bool(cert.get("minor")),
            "station_licenses": [{"call": l.get("call"), "type": l.get("kind"), "hf_max_w": l.get("hf_max"),
                                  "vhf_max_w": l.get("vhf_max"), "expires": l.get("expires"), "primary": bool(l.get("primary"))}
                                 for l in st.get("licenses", [])],
            "operators": [{"name": o.get("name"), "call": o.get("call"), "trainee": bool(o.get("trainee")),
                           "class": classes.get((o.get("license") or {}).get("class"), "")} for o in st.get("operators", [])],
            "rigs": [r.get("name") for r in st.get("rigs", [])],
            "antennas": [a.get("name") for a in st.get("antennas", [])],
            "profiles": [p.get("name") for p in st.get("profiles", [])],
            "home_grid": home_grid(),
        }
    if name == "check_power":
        try:
            freq, power = float(args.get("freq")), float(args.get("power"))
        except (TypeError, ValueError):
            raise M.ToolError("频率和功率需要是数字") from None
        band = R.band_from_freq(freq)
        op = clean_text(args.get("operator"), 40)
        row = collections.defaultdict(str, {"freq": freq, "band": band, "power": power, "qso_type": "QSO",
                                            "operator": op, "operator_name": op})
        lic = LicenseResolver()(row)
        issue = R.power_check(freq, band, power, lic)
        return {"freq": freq, "band": band or "不在业余波段内", "power": power, "ok": issue is None, "issue": issue,
                "limits_used": {k: v for k, v in (lic or {}).items() if v not in (None, "")}}
    if name == "grid_distance":
        to = clean_text(args.get("to"), 10)
        frm = clean_text(args.get("from"), 10) or home_grid()
        if not frm:
            raise M.ToolError("没有起点网格：请提供 from，或在 QSO Log 的常用地址里给固定台填写网格")
        km = R.distance_km(frm, to)
        if km is None:
            raise M.ToolError("网格格式不正确")
        return {"from": frm, "to": to, "distance_km": round(km), "bearing_deg": grid_bearing(frm, to)}
    if name == "solar_conditions":
        r = internal("get", "solar")
        if not r.get("enabled"):
            raise M.ToolError("QSO Log 里还没有开启太阳指数（工具 → 太阳指数 → 开启）")
        return r.get("data") or {"error": r.get("error", "暂时没有数据")}
    if name == "find_repeater":
        try:
            limit = min(max(int(args.get("limit") or 10), 1), 50)
        except (TypeError, ValueError):
            limit = 10
        d = internal("get", "repeaters")
        mine = [RP.make_item(r.get("name"), r.get("note"), RP._num(r.get("freq_rx")), RP._num(r.get("freq")),
                             RP.norm_tone(r.get("ctcss")), [r.get("mode") or "FM"], source="mine")
                for r in get_json_setting("repeaters", [])]
        pool = [dict(it, origin="常用中继") for it in mine if it] + \
               [dict(it, origin="导入的列表") for it in d["imported"]["items"]] + \
               [dict(it, origin="内置目录（公开信息）") for it in d["builtin"]["items"]]
        hits = RP.search(pool, clean_text(args.get("q"), 40), limit)
        keep = ("call", "place", "freq_rx", "freq", "offset", "ctcss", "modes", "note", "status", "date", "origin")
        return {"count": len(hits), "note": "freq_rx 为我方接收（中继下行），freq 为我方发射（中继上行）；以当地最新公示和实际参数为准。",
                "items": [{k: h[k] for k in keep if h.get(k)} for h in hits]}
    if name == "export_adif":
        p = {k: args.get(k) for k in ("from", "to", "band", "mode")}
        p["format"] = "adi"
        body = internal("get", "export", p)
        text = body.decode("utf-8", "replace") if isinstance(body, bytes) else str(body)
        n = text.upper().count("<EOR>")
        if n > 2000:
            raise M.ToolError(f"符合条件的有 {n} 条，超过 2000 条，请缩小日期范围")
        return {"count": n, "adif": text}
    if name == "add_qso":
        data = {k: v for k, v in args.items() if k in M.QSO_FIELDS and v not in (None, "")}
        data.setdefault("ts", dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M"))
        if not data.get("station_call"):
            data["station_call"] = (get_json_setting("me", {}) or {}).get("call", "")
        before = internal("get", "lookup", {"call": data.get("call")}).get("count", 0)
        q = internal("post", "qso", body=data)
        log.info("%s 新增通联 #%s %s", who, q.get("id"), q.get("call"))
        return {"saved": qso_brief(q), "previous_qsos_with_this_call": before, "first_contact": before == 0,
                "power_issue": q.get("power_issue")}
    if name == "update_qso":
        qid = _need_int(args, "id")
        cur = internal("get", f"qso/{qid}")
        changes = {k: v for k, v in args.items() if k in M.QSO_FIELDS}
        if not changes:
            raise M.ToolError("没有要修改的字段")
        q = internal("put", f"qso/{qid}", body=dict(cur, **changes))
        log.info("%s 修改通联 #%s（%s）", who, qid, "、".join(changes))
        return {"updated": qso_brief(q), "changed_fields": sorted(changes)}
    if name == "delete_qso":
        qid = _need_int(args, "id")
        cur = internal("get", f"qso/{qid}")
        internal("delete", f"qso/{qid}")
        log.info("%s 删除通联 #%s %s", who, qid, cur.get("call"))
        return {"deleted": qso_brief(cur)}
    raise M.ToolError(f"未知工具：{name}")
