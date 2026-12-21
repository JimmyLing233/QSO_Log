import refdata as R
import collections
import re
from config import APP_VERSION
from core.database import connect, get_json_setting
from services.validation import clean_text


# --------------------------------------------------------------------------- #
#  比赛：流水号、比赛内查重、Cabrillo 导出
# --------------------------------------------------------------------------- #
CAB_MODE = {"SSB": "PH", "USB": "PH", "LSB": "PH", "AM": "PH", "FM": "PH", "CW": "CW", "RTTY": "RY"}


def contest_info(contest_id, call=""):
    contest_id = clean_text(contest_id, 40).upper()
    with connect() as conn:
        ids = [dict(r) for r in conn.execute(
            "SELECT contest_id AS id, COUNT(*) AS n, MAX(ts) AS last FROM qso WHERE contest_id<>'' "
            "GROUP BY contest_id ORDER BY last DESC LIMIT 30")]
        out = {"contests": ids, "id": contest_id}
        if contest_id:
            rows = conn.execute("SELECT stx FROM qso WHERE contest_id=?", (contest_id,)).fetchall()
            nums = [int(m.group()) for r in rows for m in [re.search(r"\d+", r["stx"] or "")] if m]
            out["count"] = len(rows)
            out["next_serial"] = (max(nums) + 1) if nums else 1
            if call:
                base = R.base_call(call)
                out["worked"] = [[r["band"], r["mode"]] for r in conn.execute(
                    "SELECT DISTINCT band, mode FROM qso WHERE contest_id=? AND (call=? OR call=?)", (contest_id, call, base))]
    return out


# NCDXF / IARU 国际信标的呼号（与 calc.js 里的时刻表一致）
BEACON_CALLS = ("4U1UN", "VE8AT", "W6WX", "KH6RS", "ZL6B", "VK6RBP", "JA2IGY", "RR9O", "VR2B", "4S7B", "ZS6DN", "5Z4B",
                "4X6TU", "OH2B", "CS3B", "LU4AA", "OA4B", "YV5B")


def beacon_info():
    """各信标在各波段收听到的次数和最近一次（守听记录）。"""
    with connect() as conn:
        rows = conn.execute(
            "SELECT base_call AS call, band, COUNT(*) AS n, MAX(ts) AS last FROM qso WHERE qso_type='SWL' AND base_call IN ("
            + ",".join("?" * len(BEACON_CALLS)) + ") GROUP BY base_call, band", BEACON_CALLS).fetchall()
    return {"heard": [dict(r) for r in rows]}


def net_info(name, since="", call=""):
    """中继点名：最近的点名活动；某个点名本场（since 之后）的报到名单；某个呼号本场是否已报到。"""
    name = clean_text(name, 60)
    since = since if re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}", since or "") else ""
    with connect() as conn:
        nets = [dict(r) for r in conn.execute(
            "SELECT net AS name, COUNT(*) AS n, MAX(ts) AS last FROM qso WHERE net<>'' GROUP BY net ORDER BY last DESC LIMIT 30")]
        out = {"nets": nets, "name": name}
        if name:
            args = [name] + ([since] if since else [])
            rows = conn.execute("SELECT id, call, ts, rst_sent, rst_rcvd, name, city, district, qth, rpt_name FROM qso WHERE net=?"
                                + (" AND ts>=?" if since else "") + " ORDER BY ts ASC, id ASC", args).fetchall()
            out["checkins"] = [dict(r) for r in rows]
            out["count"] = len(rows)
            if call:
                base = R.base_call(call)
                out["dupe"] = any(r["call"] in (call, base) or R.base_call(r["call"]) == base for r in rows)
    return out


def cabrillo(contest_id, rows):
    me = get_json_setting("me", {})
    calls = collections.Counter(r["station_call"] or me.get("call", "") for r in rows)
    mycall = calls.most_common(1)[0][0] if calls else me.get("call", "")
    modes = {CAB_MODE.get(r["mode"], "DG") for r in rows}
    powers = [float(r["power"]) for r in rows if re.fullmatch(r"\d+(\.\d+)?", r["power"] or "")]
    top = max(powers) if powers else None
    grids = collections.Counter(r["my_grid"][:4] for r in rows if r["my_grid"])
    ops = sorted({r["operator"] for r in rows if r["operator"] and r["operator"] != mycall})
    lines = ["START-OF-LOG: 3.0", f"CONTEST: {contest_id}", f"CALLSIGN: {mycall}",
             "CATEGORY-OPERATOR: " + ("MULTI-OP" if ops else "SINGLE-OP"), "CATEGORY-BAND: ALL",
             "CATEGORY-MODE: " + (next(iter(modes)) if len(modes) == 1 else "MIXED").replace("PH", "SSB").replace("RY", "RTTY").replace("DG", "DIGI"),
             "CATEGORY-POWER: " + ("HIGH" if top and top > 100 else "QRP" if top is not None and top <= 5 else "LOW"),
             "CLAIMED-SCORE: ", f"CREATED-BY: QSO Log {APP_VERSION}"]
    if me.get("name"):
        lines.append(f"NAME: {me['name']}")
    if grids:
        lines.append(f"GRID-LOCATOR: {grids.most_common(1)[0][0]}")
    if ops:
        lines.append("OPERATORS: " + " ".join([mycall] + ops))
    for r in rows:
        try:
            khz = str(int(round(float(r["freq"]) * 1000)))
        except (TypeError, ValueError):
            lo = next((b[1] for b in R.BANDS if b[0] == r["band"]), None)
            khz = str(int(lo * 1000)) if lo and lo < 30 else (str(int(lo)) if lo else "")
        mode = CAB_MODE.get(r["mode"], "DG")
        rst_def = "599" if mode in ("CW", "RY") else "59"
        ts = r["ts"]
        sent = (r["rst_sent"] or rst_def).replace(" ", "")
        rcvd = (r["rst_rcvd"] or rst_def).replace(" ", "")
        lines.append(f"QSO: {khz:>5} {mode} {ts[:10]} {ts[11:13]}{ts[14:16]} {(r['station_call'] or mycall):<13} "
                     f"{sent:<3} {(r['stx'] or '').replace(' ', '_'):<6} {r['call']:<13} {rcvd:<3} {(r['srx'] or '').replace(' ', '_'):<6}".rstrip())
    lines.append("END-OF-LOG:")
    return "\r\n".join(lines) + "\r\n"
