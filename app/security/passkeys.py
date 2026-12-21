import webauthn as W
import secrets
import threading
import time
from core.errors import ApiError


def ua_name(ua):
    ua = ua or ""
    plat = next((n for k, n in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"),
                                ("Mac OS X", "Mac"), ("CrOS", "ChromeOS"), ("Linux", "Linux")) if k in ua), "")
    br = next((n for k, n in (("Edg/", "Edge"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"), ("Safari/", "Safari")) if k in ua), "")
    return " · ".join(x for x in (plat, br) if x) or "通行密钥"


PASSKEY_CHALLENGES = {}       # 挑战值 -> (用途, 过期时间, 会话)
PASSKEY_LOCK = threading.Lock()


PASSKEY_MAX = {"get": 500, "create": 50}   # 登录（公开）和添加（需登录）分开存，互不挤占
PASSKEY_PER_IP = 20


def passkey_challenge(kind, session="", ip=""):
    ch = W.b64u(secrets.token_bytes(32))
    now = time.time()
    with PASSKEY_LOCK:
        for k in [k for k, v in PASSKEY_CHALLENGES.items() if v[1] < now]:
            PASSKEY_CHALLENGES.pop(k, None)
        same = [k for k, v in PASSKEY_CHALLENGES.items() if v[0] == kind]
        mine = [k for k in same if PASSKEY_CHALLENGES[k][3] == ip]
        # 满了只淘汰最早的，不清空：刷接口的人挤不掉别人正在进行的登录
        for k in (mine[:len(mine) - PASSKEY_PER_IP + 1] if len(mine) >= PASSKEY_PER_IP else []) + \
                (same[:len(same) - PASSKEY_MAX[kind] + 1] if len(same) >= PASSKEY_MAX[kind] else []):
            PASSKEY_CHALLENGES.pop(k, None)
        PASSKEY_CHALLENGES[ch] = (kind, now + 300, session, ip)
    return ch


def passkey_take(ch, kind, session=""):
    """取出并作废挑战值（只能用一次）。"""
    with PASSKEY_LOCK:
        v = PASSKEY_CHALLENGES.pop(ch, None)
    if not v or v[0] != kind or v[1] < time.time() or v[2] != session:
        raise ApiError(400, "操作已过期，请重试")


def passkey_public(row, rp):
    return {"id": row["id"], "name": row["name"], "rp_id": row["rp_id"], "current": row["rp_id"] == rp,
            "synced": bool(row["backed_up"]), "backup_eligible": bool(row["backup_eligible"]),
            "created": row["created"], "last_used": row["last_used"]}
