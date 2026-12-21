import refdata as R
import math
import threading
import time
from core.database import connect, get_json_setting, get_setting
from security.auth import token_hash


# --------------------------------------------------------------------------- #
#  MCP：密钥与工具
# --------------------------------------------------------------------------- #
MCP_KEY_PREFIX = "qsolog_"
MCP_MAX_KEYS = 20
MCP_EXPIRY_DAYS = (30, 90, 365, 0)
MCP_SSE = {}                    # 旧版 SSE 会话：id -> {"q": 队列, "key": 密钥编号}
MCP_SSE_LOCK = threading.Lock()
MCP_SSE_MAX = 8


def mcp_key_status(row, now=None):
    now = now or time.time()
    return "expired" if row["expires"] and row["expires"] < now else "active"


def mcp_auth(token, ip):
    """校验 Bearer 密钥，返回密钥记录（dict）或 None。"""
    if not token or not token.startswith(MCP_KEY_PREFIX) or len(token) > 120:
        return None
    with connect() as conn:
        row = conn.execute("SELECT * FROM mcp_keys WHERE key_hash=?", (token_hash(token),)).fetchone()
        if not row or mcp_key_status(row) != "active":
            return None
        conn.execute("UPDATE mcp_keys SET last_used=?, last_ip=?, uses=uses+1 WHERE id=?", (time.time(), ip[:60], row["id"]))
    return dict(row)


def mcp_key_alive(key_id):
    with connect() as conn:
        row = conn.execute("SELECT * FROM mcp_keys WHERE id=?", (key_id,)).fetchone()
    return bool(row) and mcp_key_status(row) == "active"


def mcp_key_public(row):
    return {"id": row["id"], "name": row["name"], "prefix": row["prefix"], "scope": row["scope"],
            "created": row["created"], "expires": row["expires"], "last_used": row["last_used"],
            "last_ip": row["last_ip"], "uses": row["uses"], "status": mcp_key_status(row)}


def home_grid():
    home = next((a for a in get_json_setting("addresses", []) if a.get("home")), None)
    return (home or {}).get("grid") or get_setting("my_grid") or ""


def grid_bearing(g1, g2):
    a, b = R.grid_center(g1), R.grid_center(g2)
    if not a or not b:
        return None
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    y = math.sin(lo2 - lo1) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(lo2 - lo1)
    return round((math.degrees(math.atan2(y, x)) + 360) % 360)


QSO_BRIEF = ("id", "ts", "call", "freq", "band", "mode", "power", "rst_sent", "rst_rcvd", "name", "country", "province",
             "city", "grid", "qso_type", "via", "rpt_name", "sat_name", "station_call", "operator", "comment", "distance")


def qso_brief(q):
    out = {k: q.get(k) for k in QSO_BRIEF if q.get(k) not in (None, "", 0)}
    conf = [n for n, k in (("纸卡", "qsl_rcvd"), ("LoTW", "lotw_rcvd"), ("eQSL", "eqsl_rcvd")) if q.get(k) == "Y"]
    if conf:
        out["confirmed_by"] = conf
    if q.get("power_issue"):
        out["power_issue"] = q["power_issue"]
    return out


def qso_full(q):
    return {k: v for k, v in q.items() if v not in (None, "") and not k.startswith("auto_")}
