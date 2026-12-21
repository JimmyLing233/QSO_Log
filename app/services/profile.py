import refdata as R
import re
import secrets
from core.errors import ApiError
from services.validation import clean_text, clean_value, join_place


REPEATER_FIELDS = {"name": ("text", 60), "freq_rx": ("freq", None), "freq": ("freq", None),
                   "ctcss": ("tone", None), "ctcss_rx": ("tone", None), "mode": ("upper", 16),
                   "note": ("text", 120)}
CALL_ENTRY_FIELDS = {"call": ("callopt", None), "label": ("text", 40)}
CERT_FIELDS = {"class": ("enum", {"A", "B", "B_OLD", "C"}), "version": ("enum", {"new", "old"}),
               "number": ("text", 40), "date": ("date", None), "authority": ("text", 60), "minor": ("bool", None)}


def clean_date(v, label):
    v = clean_text(v, 10)
    if v and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
        raise ApiError(400, f"{label}格式应为 YYYY-MM-DD")
    return v


STATION_LICENSE_FIELDS = {"number": ("text", 40), "call": ("callopt", None), "kind": ("enum", {"fixed", "area"}),
                          "site": ("text", 120), "freqs": ("text", 120), "hf_max": ("power", None),
                          "vhf_max": ("power", None), "issued": ("date", None), "expires": ("date", None),
                          "authority": ("text", 60), "primary": ("bool", None), "note": ("text", 120)}


def clean_station_license(data):
    data = data if isinstance(data, dict) else {}
    out = {"id": re.sub(r"[^a-z0-9]", "", str(data.get("id", "")))[:16] or secrets.token_hex(4)}
    for k, (kind, arg) in STATION_LICENSE_FIELDS.items():
        if kind == "date":
            out[k] = clean_date(data.get(k), "日期")
        elif kind == "bool":
            out[k] = bool(data.get(k))
        else:
            out[k] = clean_value(k, kind, arg, data.get(k))
    if not out["number"] and not out["call"]:
        raise ApiError(400, "电台执照至少需要执照编号或呼号")
    out["kind"] = out["kind"] or "fixed"
    return out


def clean_cert(data):
    data = data if isinstance(data, dict) else {}
    out = {}
    for k, (kind, arg) in CERT_FIELDS.items():
        v = data.get(k)
        if kind == "date":
            out[k] = clean_date(v, "发证日期")
        elif kind == "bool":
            out[k] = bool(v)
        else:
            out[k] = clean_value(k, kind, arg, v)
    out["class"] = out["class"] if out["class"] in ("A", "B", "B_OLD", "C") else ""
    return out
OPERATOR_FIELDS = {"name": ("text", 30), "call": ("callopt", None), "trainee": ("bool", None), "note": ("text", 120)}
RIG_FIELDS = {"name": ("text", 60), "sn": ("text", 60), "approval": ("text", 60), "note": ("text", 120)}
ANTENNA_FIELDS = {"name": ("text", 60), "note": ("text", 120)}
ADDRESS_FIELDS = {"name": ("text", 30), "home": ("bool", None), "province": ("text", 30), "city": ("text", 40),
                  "district": ("text", 40), "landmark": ("text", 120), "grid": ("grid", None)}
PROFILE_FIELDS = {"name": ("text", 30), "type": ("enum", {"fixed", "mobile", "portable", "field"}),
                  "call": ("callopt", None), "rig": ("id", None), "antenna": ("id", None), "address": ("id", None),
                  "operator": ("id", None), "license": ("id", None)}
POWER_GROUPS = ["SSB", "CW", "AM", "FM", "DIGI"]


def clean_obj(data, spec):
    if not isinstance(data, dict):
        raise ApiError(400, "格式不正确")
    out = {"id": re.sub(r"[^a-z0-9]", "", str(data.get("id", "")))[:16] or secrets.token_hex(4)}
    for k, (kind, arg) in spec.items():
        if kind == "bool":
            out[k] = bool(data.get(k))
        elif kind == "id":
            out[k] = re.sub(r"[^a-z0-9]", "", str(data.get(k) or ""))[:16]
        else:
            out[k] = clean_value(k, kind, arg, data.get(k))
    return out


def clean_list(items, fn, limit, label):
    if not isinstance(items, list) or len(items) > limit:
        raise ApiError(400, f"{label}最多 {limit} 个")
    return [fn(x) for x in items]


def clean_me(data):
    if not isinstance(data, dict):
        raise ApiError(400, "格式不正确")
    me = {"call": clean_value("call", "callopt", None, data.get("call")), "name": clean_text(data.get("name"), 30),
          "license": clean_cert(data.get("license"))}
    me["calls"] = [c for c in clean_list(data.get("calls", []), lambda x: clean_obj(x, CALL_ENTRY_FIELDS), 20, "异地呼号")
                   if c["call"]]
    return me


def clean_operator(data):
    o = clean_obj(data, OPERATOR_FIELDS)
    if not o["name"] and not o["call"]:
        raise ApiError(400, "操作员需要姓名或呼号")
    o["calls"] = [c for c in clean_list(data.get("calls", []), lambda x: clean_obj(x, CALL_ENTRY_FIELDS), 20, "异地呼号")
                  if c["call"]]
    o["license"] = clean_cert(data.get("license"))
    return o


def clean_rig(data):
    r = clean_obj(data, RIG_FIELDS)
    if not r["name"]:
        raise ApiError(400, "请填写设备名称或型号")
    power = data.get("power") if isinstance(data.get("power"), dict) else {}
    r["power"] = {}
    for g in POWER_GROUPS:
        row = power.get(g) if isinstance(power.get(g), dict) else {}
        r["power"][g] = {b: clean_value("power", "power", None, row.get(b)) for b in ("hf", "vhf")}
    return r


def clean_address(data):
    a = clean_obj(data, ADDRESS_FIELDS)
    a["province"] = R.full_province(a["province"])
    a["name"] = a["name"] or join_place(a["city"], a["district"]) or "地址"
    return a


def clean_profile(data):
    p = clean_obj(data, PROFILE_FIELDS)
    p["type"] = p["type"] or "fixed"
    p["name"] = p["name"] or {"fixed": "固定台", "mobile": "车载", "portable": "便携", "field": "野外"}[p["type"]]
    return p


SETTING_LISTS = {
    "operators": (clean_operator, 50, "操作员"),
    "rigs": (clean_rig, 50, "设备"),
    "antennas": (lambda x: clean_obj(x, ANTENNA_FIELDS), 50, "天线"),
    "addresses": (clean_address, 50, "常用地址"),
    "profiles": (clean_profile, 20, "台站配置"),
    "licenses": (clean_station_license, 20, "电台执照"),
}
