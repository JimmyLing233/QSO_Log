import ipaddress
import logging
import os


APP_VERSION = "1.8.2-rc1"
DATA_DIR = os.environ.get("DATA_DIR", "/data")
DB_PATH = os.path.join(DATA_DIR, "qsolog.db")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
IMAGE_DIR = os.path.join(DATA_DIR, "images")
STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "0") == "1"
# 额外允许的访问主机名（逗号分隔）。默认已允许 IP、localhost、单段主机名和 .local/.lan/.home/.internal/.ts.net
ALLOWED_HOSTS = {h.strip().lower() for h in os.environ.get("ALLOWED_HOSTS", "").split(",") if h.strip()}
TRUST_PROXY = os.environ.get("TRUST_PROXY", "0") == "1"
# 只有直接连进来的一方（TCP 对端）在这些网段里时，才相信它转发来的 X-Forwarded-* 头；默认是本机和内网（反向代理通常和本程序在同一台机器或同一个局域网）
TRUSTED_PROXIES = []
for _n in os.environ.get("TRUSTED_PROXIES", "127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7,169.254.0.0/16,100.64.0.0/10").split(","):
    try:
        if _n.strip():
            TRUSTED_PROXIES.append(ipaddress.ip_network(_n.strip(), strict=False))
    except ValueError:
        pass


def ip_trusted_proxy(ip):
    try:
        a = ipaddress.ip_address(str(ip).strip())
    except ValueError:
        return False
    if getattr(a, "ipv4_mapped", None):
        a = a.ipv4_mapped
    return any(a in n for n in TRUSTED_PROXIES)


def uint(value, hi=(1 << 63) - 1):
    """只认 ASCII 数字（不认“²”“٣”之类也算 isdigit 的字符），超出范围返回 None。"""
    v = str(value if value is not None else "").strip()
    if not v or len(v) > 19 or not (v.isascii() and v.isdigit()):
        return None
    n = int(v)
    return n if n <= hi else None
BACKUP_KEEP = max(1, int(os.environ.get("BACKUP_KEEP", "14")))
SESSION_DAYS = 90
MAX_BODY = 32 * 1024 * 1024
JSON_MAX = 2 * 1024 * 1024          # 普通 JSON 接口
AUTH_JSON_MAX = 16 * 1024           # 登录、初始化、改密码（未登录也能访问，限制要更严）
PASSWORD_MAX = 256
MAX_CONNECTIONS = 96                # 同时处理的连接数上限（防止大量连接耗尽线程和内存）
MAX_CONNECTIONS_PER_IP = 32
PBKDF2_ITER = 240_000
COOKIE_NAME = "qsolog_session"
WSJTX_PORT = int(os.environ.get("WSJTX_PORT", "2237"))

log = logging.getLogger("qsolog")
CDB = None  # CountryDB, 在 main() 中初始化
