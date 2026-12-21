import refdata as R
import config
import datetime as dt
import re
from config import uint
from core.errors import ApiError
from core.fields import FIELDS
from core.records import row_to_qso


# --------------------------------------------------------------------------- #
#  校验
# --------------------------------------------------------------------------- #

CALL_RE = re.compile(r"^[A-Z0-9]{1,8}(/[A-Z0-9]{1,8}){0,2}$")
MODE_RE = re.compile(r"^[A-Z0-9-]{0,16}$")
RST_RE = re.compile(r"^[-+]?[0-9A-Z ]{0,8}$", re.I)
TONE_RE = re.compile(r"^D[0-7]{3}[NI]?$")
CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
LABELS = {"freq": "频率", "freq_rx": "接收频率", "power": "功率", "rx_pwr": "对方功率", "grid": "网格",
          "my_grid": "我的网格", "ctcss": "亚音", "ctcss_rx": "接收亚音", "time_off": "结束时间",
          "station_call": "我的呼号", "operator": "操作员呼号", "rst_sent": "信号报告", "rst_rcvd": "信号报告",
          "dxcc": "DXCC", "cqz": "CQ 分区", "ituz": "ITU 分区"}


def clean_text(value, limit):
    value = CTRL_RE.sub("", str(value if value is not None else "")).strip()
    return value[:limit]


def parse_ts(value):
    value = str(value or "").strip().replace("T", " ").rstrip("Z")
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return dt.datetime.strptime(value, fmt).strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            pass
    raise ApiError(400, "日期时间格式不正确")


def clean_value(col, kind, arg, raw):
    label = LABELS.get(col, col)
    if kind == "text":
        return clean_text(raw, arg)
    if kind == "upper":
        return clean_text(raw, arg).upper()
    if kind == "enum":
        v = clean_text(raw, 12)
        if v.upper() in arg:
            return v.upper()
        return v if v in arg else ""
    if kind == "freq":
        if raw in (None, ""):
            return None
        try:
            f = float(str(raw).replace(",", "."))
        except ValueError:
            raise ApiError(400, f"{label}必须是数字（MHz）")
        if not 0 < f < 300000:
            raise ApiError(400, f"{label}超出范围")
        return round(f, 6)
    if kind == "power":
        v = clean_text(raw, 12).upper().rstrip("W").strip()
        if not v:
            return ""
        try:
            f = float(v)
        except ValueError:
            raise ApiError(400, f"{label}请填写数字（单位 W）")
        if not 0 <= f <= 100000:
            raise ApiError(400, f"{label}超出范围")
        return f"{f:g}"
    if kind == "rst":
        v = clean_text(raw, 8)
        if not RST_RE.match(v):
            raise ApiError(400, f"{label}格式不正确")
        return v
    if kind == "grid":
        g = clean_text(raw, 10)
        if not R.GRID_RE.match(g):
            raise ApiError(400, f"{label}格式不正确（例如 OM89 或 OM89ax）")
        return g[:2].upper() + g[2:4] + g[4:6].lower() + g[6:8]
    if kind == "tone":
        v = clean_text(raw, 8).upper().replace("HZ", "").strip()
        if not v:
            return ""
        if TONE_RE.match(v):
            return v
        try:
            f = float(v)
        except ValueError:
            raise ApiError(400, f"{label}请填写 CTCSS 频率（如 88.5）或 DCS 码（如 D023N）")
        if not 33 <= f <= 300:
            raise ApiError(400, f"{label}超出范围")
        return f"{f:.1f}"
    if kind == "time":
        v = clean_text(raw, 8).replace(":", "")
        if not v:
            return ""
        if not re.fullmatch(r"\d{4}(\d{2})?", v) or int(v[:2]) > 23 or int(v[2:4]) > 59:
            raise ApiError(400, f"{label}格式不正确")
        v = (v + "00")[:6]
        return f"{v[:2]}:{v[2:4]}:{v[4:6]}"
    if kind == "int":
        v = clean_text(raw, 6)
        if not v:
            return ""
        if uint(v) is None or not arg[0] <= int(v) <= arg[1]:
            raise ApiError(400, f"{label}超出范围")
        return str(int(v))
    if kind == "callopt":
        v = clean_text(raw, 30).upper().replace(" ", "")
        if v and not CALL_RE.match(v):
            raise ApiError(400, f"{label}格式不正确")
        return v
    raise ValueError(kind)


def join_place(*parts):
    out = []
    for p in parts:
        if p and p not in out:
            out.append(p)
    return " ".join(out)


def clean_qso(data):
    if not isinstance(data, dict):
        raise ApiError(400, "请求格式不正确")
    out = {}
    call = clean_text(data.get("call"), 30).upper().replace(" ", "")
    if not CALL_RE.match(call):
        raise ApiError(400, "呼号格式不正确")
    out["call"] = call
    out["ts"] = parse_ts(data.get("ts"))
    for col, kind, arg, _ in FIELDS:
        if kind in ("call", "ts", "band", "mode"):
            continue
        out[col] = clean_value(col, kind, arg, data.get(col))

    band = clean_text(data.get("band"), 10).lower()
    if not band:
        band = R.band_from_freq(out["freq"])
    if band and band not in R.BAND_NAMES:
        raise ApiError(400, "未知波段")
    out["band"] = band
    mode = clean_text(data.get("mode"), 16).upper()
    if not MODE_RE.match(mode):
        raise ApiError(400, "模式格式不正确")
    out["mode"] = mode

    # 方式 <-> 传播方式
    if out["via"]:
        out["prop_mode"] = R.VIA_PROP[out["via"]]
    elif out["prop_mode"] in R.PROP_VIA:
        out["via"] = R.PROP_VIA[out["prop_mode"]]
    if out["via"] not in ("RPT", "NET"):
        out["rpt_name"] = ""
    if out["via"] != "RPT":
        out["ctcss"] = out["ctcss_rx"] = ""
    if out["via"] != "SAT":
        out["sat_name"] = out["sat_mode"] = ""
    if out["via"] not in ("RPT", "SAT"):
        out["freq_rx"] = None
    if out["qso_type"] == "SWL":
        out["power"] = ""
    else:
        out["heard_with"] = ""

    # 位置：结构化字段优先拼成 QTH
    if out["city"] or out["district"] or out["landmark"]:
        out["qth"] = join_place(out["city"], out["district"], out["landmark"])
    out["my_province"] = R.full_province(out["my_province"])
    out["my_qth"] = join_place(out["my_province"], out["my_city"], out["my_district"], out["my_landmark"])

    fill_auto(out)
    out["distance"] = R.distance_km(out["my_grid"], out["grid"])
    return out


def recompute_auto(conn, everything=False, only_unknown=False):
    changed = 0
    sql = "SELECT * FROM qso" if everything else (
        "SELECT * FROM qso WHERE country='' OR (call LIKE '%/%' AND (auto_country='1' OR auto_province='1'))") if only_unknown else (
        "SELECT * FROM qso WHERE auto_country='1' OR country='' OR auto_province='1' OR province=''")
    for row in conn.execute(sql).fetchall():
        q = row_to_qso(row)
        cols = ("country", "province", "dxcc", "cqz", "ituz", "cont", "auto_country", "auto_province", "distance", "base_call")
        before = tuple(q[c] for c in cols)
        if q["auto_country"] == "1" or not q["country"]:
            q["country"] = ""
        if q["auto_province"] == "1" or not q["province"]:
            q["province"] = ""
        fill_auto(q)
        q["distance"] = R.distance_km(q["my_grid"], q["grid"])
        after = tuple(q[c] for c in cols)
        if before != after:
            changed += 1
            conn.execute("UPDATE qso SET " + ",".join(f"{c}=?" for c in cols) + " WHERE id=?", after + (q["id"],))
    return changed


def fill_auto(q, force=False):
    """国家/地区、DXCC 信息与中国省份：留空即自动识别（并记录为自动值）。主呼号也在这里算。"""
    q["base_call"] = R.base_call(q.get("call", ""))
    info = config.CDB.lookup(q["call"]) if config.CDB else {}
    if force or not q.get("country"):
        q["country"] = info.get("country", "")
        q["auto_country"] = "1"
        for k in ("dxcc", "cont", "cqz", "ituz"):
            q[k] = str(info.get(k) or "")
    else:
        q["country"] = R.normalize_country(q["country"])
        q["auto_country"] = ""
        if q["country"] == info.get("country"):
            for k in ("dxcc", "cont", "cqz", "ituz"):
                q[k] = q.get(k) or str(info.get(k) or "")
    if q["country"] in R.REGION_PROVINCE:
        # 港澳台：省一级固定
        q["province"] = R.REGION_PROVINCE[q["country"]]
        q["auto_province"] = "1"
    elif force or not q.get("province"):
        q["province"] = R.cn_province(q["call"]) if q["country"] == "中国" else ""
        q["auto_province"] = "1" if q["province"] else ""
    else:
        q["province"] = R.full_province(q["province"])
        q["auto_province"] = ""
