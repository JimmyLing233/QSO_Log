import hashlib
import hmac
import ipaddress
import re
import secrets
import threading
import time
from config import ALLOWED_HOSTS, PBKDF2_ITER, SESSION_DAYS
from core.database import connect


# --------------------------------------------------------------------------- #
#  认证
# --------------------------------------------------------------------------- #

def hash_password(pw):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, PBKDF2_ITER)
    return f"pbkdf2_sha256${PBKDF2_ITER}${salt.hex()}${digest.hex()}"


def verify_password(pw, stored):
    try:
        algo, iters, salt, digest = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        calc = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), int(iters))
        return hmac.compare_digest(calc.hex(), digest)
    except (ValueError, AttributeError):
        return False


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(user_agent):
    token = secrets.token_urlsafe(32)
    now = time.time()
    with connect() as conn:
        conn.execute("DELETE FROM sessions WHERE expires < ?", (now,))
        conn.execute("INSERT INTO sessions VALUES(?,?,?,?)",
                     (token_hash(token), now, now + SESSION_DAYS * 86400, user_agent[:200]))
    return token


def check_session_ex(token):
    """返回 (是否有效, 是否刚续期)。每次使用都把有效期顺延到 90 天后，为减少写入每天最多续一次。"""
    if not token:
        return False, False
    now = time.time()
    with connect() as conn:
        row = conn.execute("SELECT expires FROM sessions WHERE token_hash=?", (token_hash(token),)).fetchone()
        if not row or row["expires"] < now:
            return False, False
        if row["expires"] - now < (SESSION_DAYS - 1) * 86400:
            conn.execute("UPDATE sessions SET expires=? WHERE token_hash=?",
                         (now + SESSION_DAYS * 86400, token_hash(token)))
            return True, True
    return True, False


def check_session(token):
    return check_session_ex(token)[0]


LOCAL_SUFFIXES = (".local", ".lan", ".home", ".internal", ".home.arpa", ".ts.net")


def host_allowed(host_header):
    """防 DNS 重绑定：只接受 IP 地址、localhost、单段主机名、局域网常见后缀、Tailscale 域名或 ALLOWED_HOSTS 里的名字。"""
    host = (host_header or "").strip().lower()
    if not host:
        return False
    port = ""
    if host.startswith("["):                      # [IPv6]:port
        host, _, rest = host[1:].partition("]")
        if rest and not rest.startswith(":"):
            return False
        port = rest[1:]
    elif host.count(":") == 1:
        host, port = host.split(":")
    if port and not (port.isascii() and port.isdigit() and len(port) <= 5):
        return False
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    if host == "localhost" or host in ALLOWED_HOSTS:
        return True
    if not re.fullmatch(r"[a-z0-9.-]{1,253}", host):
        return False
    return "." not in host or host.endswith(LOCAL_SUFFIXES)


# 内网、本机、链路本地、Tailscale（100.64/10）。明确列出网段：ipaddress 的 is_private 把文档示例网段（如 203.0.113.0/24）也算作私有
LAN_NETS = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "169.254.0.0/16",
                                              "100.64.0.0/10", "::1/128", "fc00::/7", "fe80::/10")]


def is_private_ip(ip):
    try:
        a = ipaddress.ip_address(str(ip).split("%")[0])
    except ValueError:
        return False
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    return any(a in n for n in LAN_NETS)


class LoginLimiter:
    """同一 IP 10 分钟内失败 5 次即锁定 10 分钟。"""
    WINDOW = 600
    LIMIT = 5

    def __init__(self):
        self.fails = {}
        self.lock = threading.Lock()

    # 所有来源合计 10 分钟内失败 30 次（有人在多处同时猜）：此后每个来源只要错过一次就锁定 10 分钟。
    # 不再一刀切暂停全部登录——那样攻击者不用知道密码，就能让真正的主人一直登不进来
    GLOBAL_LIMIT = 30

    def blocked(self, ip):
        with self.lock:
            now = time.time()
            recent = [t for t in self.fails.get(ip, []) if now - t < self.WINDOW]
            if recent:
                self.fails[ip] = recent
            else:
                self.fails.pop(ip, None)
            if len(recent) >= self.LIMIT:
                return int(self.WINDOW - (now - recent[0])) + 1
            if recent:
                total = sum(1 for v in self.fails.values() for t in v if now - t < self.WINDOW)
                if total >= self.GLOBAL_LIMIT:
                    return int(self.WINDOW - (now - recent[-1])) + 1
            return 0

    def fail(self, ip):
        with self.lock:
            self.fails.setdefault(ip, []).append(time.time())
            if len(self.fails) > 5000:       # 防止大量伪造 IP 撑爆内存
                now = time.time()
                self.fails = {k: v for k, v in self.fails.items() if v and now - v[-1] < self.WINDOW}

    def reset(self, ip):
        with self.lock:
            self.fails.pop(ip, None)


LIMITER = LoginLimiter()
