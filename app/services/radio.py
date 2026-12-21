import linkage as L
import refdata as R
import json
import re
from config import WSJTX_PORT, log
from core.database import connect, get_json_setting
from core.errors import ApiError
from core.fields import QSO_COLUMNS
from core.records import now_iso
from services.adif import adif_to_qso, parse_adif
from services.validation import join_place


# --------------------------------------------------------------------------- #
#  电台联动：WSJT-X / JTDX 自动记录、CAT 读取频率
# --------------------------------------------------------------------------- #
WSJTX_DEFAULT = {"enabled": False, "profile": "", "allow": "", "skip_dupes": True}
CAT_DEFAULT = {"enabled": False, "type": "rigctld", "host": "host.docker.internal", "port": 4532}


def wsjtx_config():
    return {**WSJTX_DEFAULT, **get_json_setting("wsjtx", {})}


def cat_config():
    return {**CAT_DEFAULT, **get_json_setting("cat", {})}


def clean_wsjtx(data, old):
    data = data if isinstance(data, dict) else {}
    out = dict(old)
    if "enabled" in data:
        out["enabled"] = bool(data["enabled"])
    if "skip_dupes" in data:
        out["skip_dupes"] = bool(data["skip_dupes"])
    if "profile" in data:
        out["profile"] = re.sub(r"[^a-z0-9]", "", str(data["profile"] or ""))[:16]
    if "allow" in data:
        ips = [x.strip() for x in str(data["allow"] or "").replace("，", ",").split(",") if x.strip()]
        for ip in ips:
            if not re.fullmatch(r"[0-9a-fA-F:.]{2,45}", ip):
                raise ApiError(400, f"来源地址格式不正确：{ip}")
        out["allow"] = ", ".join(ips[:10])
    return out


def clean_cat(data, old):
    data = data if isinstance(data, dict) else {}
    out = dict(old)
    if "enabled" in data:
        out["enabled"] = bool(data["enabled"])
    if "type" in data:
        if data["type"] not in ("rigctld", "flrig"):
            raise ApiError(400, "未知的电台联动方式")
        out["type"] = data["type"]
    if "host" in data:
        host = str(data["host"] or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9.\-:]{1,100}", host):
            raise ApiError(400, "主机地址格式不正确")
        out["host"] = host
    if "port" in data:
        try:
            port = int(data["port"])
        except (TypeError, ValueError):
            raise ApiError(400, "端口格式不正确") from None
        if not 1 <= port <= 65535:
            raise ApiError(400, "端口应在 1–65535 之间")
        out["port"] = port
    return out


def _by_id(items, item_id):
    return next((x for x in items if x.get("id") == item_id), None) if item_id else None


def mode_power_group(mode):
    if mode in ("SSB", "USB", "LSB", "FREEDV"):
        return "SSB"
    if mode in ("CW", "AM"):
        return mode
    if mode in ("FM", "DMR", "C4FM", "D-STAR", "M17"):
        return "FM"
    return "DIGI" if mode else ""


def profile_defaults(profile_id, mode="", freq=None):
    """按台站配置得到“我方”字段，和网页上选择台站配置的效果一致。"""
    me = get_json_setting("me", {})
    profiles = get_json_setting("profiles", [])
    p = _by_id(profiles, profile_id) or (profiles[0] if profiles else {})
    rigs, ants = get_json_setting("rigs", []), get_json_setting("antennas", [])
    addrs, ops = get_json_setting("addresses", []), get_json_setting("operators", [])
    lics = get_json_setting("licenses", [])
    rig, ant, op = _by_id(rigs, p.get("rig")), _by_id(ants, p.get("antenna")), _by_id(ops, p.get("operator"))
    addr = _by_id(addrs, p.get("address"))
    if not addr and (p.get("type") or "fixed") == "fixed":
        addr = next((a for a in addrs if a.get("home")), None)
    lic = _by_id(lics, p.get("license")) or next((x for x in lics if x.get("primary")), None)
    out = {"station_call": p.get("call") or me.get("call", ""),
           "operator": (op or {}).get("call", ""), "operator_name": ((op or {}).get("name") or (op or {}).get("call", "")),
           "license_no": ((lic or {}).get("number") or (lic or {}).get("call", "")),
           "my_rig": (rig or {}).get("name", ""), "my_antenna": (ant or {}).get("name", "")}
    if addr:
        out.update({"my_province": addr.get("province", ""), "my_city": addr.get("city", ""),
                    "my_district": addr.get("district", ""), "my_landmark": addr.get("landmark", ""),
                    "my_grid": addr.get("grid", "")})
    group = mode_power_group(mode)
    if rig and group:
        col = "vhf" if freq and freq >= 30 else "hf"
        out["power"] = ((rig.get("power") or {}).get(group) or {}).get(col, "")
    return out


MY_PLACE_KEYS = ("my_grid", "my_province", "my_city", "my_district", "my_landmark")


def home_place():
    """默认台站配置的我方位置（网格与台址），没有则返回空字典。"""
    d = profile_defaults(None)
    return {k: d.get(k, "") for k in MY_PLACE_KEYS} if d.get("my_grid") else {}


def fill_my_place(q, home):
    """记录没有我方网格时，用本台位置补上（已有的我方位置字段不动），返回是否改动。"""
    if not home or q.get("my_grid"):
        return False
    had_place = any(q.get(k) for k in MY_PLACE_KEYS[1:])
    q["my_grid"] = home["my_grid"]
    if not had_place:
        for k in MY_PLACE_KEYS[1:]:
            q[k] = home.get(k, "")
        q["my_qth"] = join_place(q["my_province"], q["my_city"], q["my_district"], q["my_landmark"])
    q["distance"] = R.distance_km(q["my_grid"], q.get("grid", ""))
    return True


def wsjtx_log_adif(text, source):
    cfg = wsjtx_config()
    results = []
    now = now_iso()
    cols = QSO_COLUMNS + ["extra", "created_at", "updated_at"]
    sql = f"INSERT INTO qso({','.join(cols)}) VALUES({','.join('?' * len(cols))})"
    for rec in parse_adif(text.encode("utf-8")):
        try:
            qso, extra = adif_to_qso(rec)
        except ApiError as e:
            results.append({"status": "error", "call": rec.get("CALL", ""), "message": e.message})
            continue
        for k, v in profile_defaults(cfg.get("profile"), qso["mode"], qso["freq"]).items():
            if v and not qso.get(k):
                qso[k] = v
        qso["my_province"] = R.full_province(qso["my_province"])
        qso["my_qth"] = join_place(qso["my_province"], qso["my_city"], qso["my_district"], qso["my_landmark"])
        qso["distance"] = R.distance_km(qso["my_grid"], qso["grid"])
        extra["APP_QSOLOG_SOURCE"] = source[:40]
        with connect() as conn:
            if cfg.get("skip_dupes", True) and conn.execute(
                    "SELECT 1 FROM qso WHERE call=? AND substr(ts,1,16)=? AND band=? AND mode=? LIMIT 1",
                    (qso["call"], qso["ts"][:16], qso["band"], qso["mode"])).fetchone():
                results.append({"status": "duplicate", "call": qso["call"], "band": qso["band"], "mode": qso["mode"]})
                continue
            cur = conn.execute(sql, [qso[c] for c in QSO_COLUMNS] + [json.dumps(extra, ensure_ascii=False), now, now])
        log.info("%s 自动记录：%s %s %s", source, qso["call"], qso["band"], qso["mode"])
        results.append({"status": "added", "id": cur.lastrowid, "call": qso["call"], "band": qso["band"], "mode": qso["mode"],
                        "ts": qso["ts"]})
    return results


WSJTX = L.WsjtxListener(WSJTX_PORT, wsjtx_log_adif, wsjtx_config)
CAT = L.RigPoller(cat_config)


def start_linkage():
    if wsjtx_config().get("enabled"):
        WSJTX.ensure_started()
    if cat_config().get("enabled"):
        CAT.ensure_started()


def rig_state():
    return CAT.rig_state() or WSJTX.rig_state()


def linkage_payload():
    return {"wsjtx": wsjtx_config(), "cat": cat_config(), "wsjtx_status": WSJTX.snapshot(),
            "cat_status": {"state": CAT.rig_state(), "error": CAT.error if cat_config().get("enabled") else ""},
            "rig": rig_state()}
