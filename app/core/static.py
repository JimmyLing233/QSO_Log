import gzip
import hashlib
import os
from config import STATIC_DIR


# --------------------------------------------------------------------------- #
#  HTTP
# --------------------------------------------------------------------------- #

STATIC_TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
                ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
                ".png": "image/png", ".webmanifest": "application/manifest+json",
                ".json": "application/json; charset=utf-8"}
STATIC_FILES = {}


def load_static():
    for name in os.listdir(STATIC_DIR):
        ext = os.path.splitext(name)[1]
        if ext in STATIC_TYPES:
            with open(os.path.join(STATIC_DIR, name), "rb") as f:
                body = f.read()
            # 文本文件在内存里预先压缩一份：首次打开要下载 1 MB 多，经公网 / Tailscale 等慢速链路时能省约 70%
            gz = None
            if ext in (".js", ".css", ".html", ".json", ".svg", ".webmanifest") and len(body) > 1024:
                gz = gzip.compress(body, 9, mtime=0)
                if len(gz) >= len(body) * 0.9:
                    gz = None
            STATIC_FILES[name] = (body, STATIC_TYPES[ext], '"' + hashlib.sha1(body).hexdigest()[:16] + '"', gz)


CSP = ("default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
       "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; "
       "form-action 'self'; frame-ancestors 'none'; manifest-src 'self'")
