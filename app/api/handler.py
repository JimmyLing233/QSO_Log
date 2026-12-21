import http.server
import ipaddress
import json
import ssl
import urllib.parse
from api.https import HttpsAPI
from api.images import ImagesAPI
from api.mcp import McpAPI
from api.passkeys import PasskeysAPI
from api.print import PrintAPI
from api.public import PublicAPI
from api.qso import QsoAPI
from api.radio import RadioAPI
from api.session import SessionAPI
from api.settings import SettingsAPI
from api.transfer import TransferAPI
from config import (
    COOKIE_NAME,
    COOKIE_SECURE,
    JSON_MAX,
    MAX_BODY,
    SESSION_DAYS,
    TRUST_PROXY,
    ip_trusted_proxy,
    log,
)
from core.errors import ApiError
from core.static import CSP, STATIC_FILES
from security.auth import check_session_ex, host_allowed
from security.tls import LOCAL_HOSTS, TLS, https_cfg


class Handler(
    PasskeysAPI, HttpsAPI, McpAPI, PublicAPI, SessionAPI, SettingsAPI,
    QsoAPI, RadioAPI, ImagesAPI, PrintAPI, TransferAPI,
    http.server.BaseHTTPRequestHandler,
):
    server_version = "QSOLog"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    timeout = 30

    # ---- plumbing --------------------------------------------------------
    def log_message(self, fmt, *args):
        if ("/api/health" in self.path or "/api/live" in self.path) and " 200 " in (fmt % args):
            return  # 健康检查太频繁，不写日志
        log.info("%s %s", self.client_ip(), fmt % args)

    def via_proxy(self):
        """开了 TRUST_PROXY，而且直接连进来的是受信代理（TRUSTED_PROXIES）：这时才读 X-Forwarded-* 头。"""
        return TRUST_PROXY and ip_trusted_proxy(self.client_address[0])

    def client_ip(self):
        if self.via_proxy():
            # 代理通常把来源追加在末尾，最左边的值可能是客户端自己伪造的：从右往左跳过受信代理，取第一个不是代理的地址
            hops = [h.strip() for h in self.headers.get("X-Forwarded-For", "").split(",") if h.strip()][-20:]
            for h in reversed(hops):
                if not ip_trusted_proxy(h):
                    return h[:64]
            if hops:
                return hops[0][:64]
            real = self.headers.get("X-Real-IP", "").strip()
            if real:
                return real[:64]
        return self.client_address[0]

    def send(self, status, body=b"", ctype="application/json; charset=utf-8", headers=None):
        self.send_headers(status, len(body), ctype, headers)
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_headers(self, status, size, ctype, headers):
        self.send_response(status)
        if not getattr(self, "_body_read", True):
            # 处理函数没读请求体：剩下的字节会被当成下一个请求，所以这条连接用完就关
            try:
                pending = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                pending = 1
            if pending:
                self.close_connection = True
                self.send_header("Connection", "close")
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(size))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        headers = dict(headers or {})
        self.send_header("Content-Security-Policy", headers.pop("Content-Security-Policy", CSP))
        self.send_header("Permissions-Policy", "camera=(), microphone=(self), geolocation=(self)")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        # HSTS 只在外部反向代理 / 固定 HTTPS 部署时发送：内置 HTTPS 可以随时关闭，发 HSTS 会让浏览器一年内都无法回到 HTTP
        if COOKIE_SECURE or (self.via_proxy() and self.headers.get("X-Forwarded-Proto", "").lower() == "https"):
            self.send_header("Strict-Transport-Security", "max-age=31536000")
        if getattr(self, "_renew_token", None) and "Set-Cookie" not in headers:
            headers["Set-Cookie"] = self.session_cookie(self._renew_token, SESSION_DAYS * 86400)
            self._renew_token = None
        if ctype.startswith("application/json") and "Cache-Control" not in headers:
            headers["Cache-Control"] = "no-store"
        for k, v in headers.items():
            self.send_header(k, v)
        self.end_headers()

    def json(self, status, obj, headers=None):
        hdrs = {"Cache-Control": "no-store"}
        hdrs.update(headers or {})
        self.send(status, json.dumps(obj, ensure_ascii=False).encode(), headers=hdrs)

    def read_body(self, limit=MAX_BODY):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ApiError(400, "Content-Length 无效")
        if length < 0:
            raise ApiError(400, "Content-Length 无效")
        if length > limit:
            raise ApiError(413, "内容过大（上限 %d MB）" % max(1, limit // (1024 * 1024)) if limit >= 1024 * 1024 else "内容过大")
        self._body_read = True
        return self.rfile.read(length) if length else b""

    def read_json(self, limit=JSON_MAX):
        if "application/json" not in self.headers.get("Content-Type", ""):
            raise ApiError(415, "需要 JSON")
        try:
            data = json.loads(self.read_body(limit) or b"{}")
        except (ValueError, RecursionError):
            raise ApiError(400, "JSON 格式错误")
        if not isinstance(data, dict):
            raise ApiError(400, "JSON 格式错误")
        return data

    def cookie_token(self):
        for part in self.headers.get("Cookie", "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == COOKIE_NAME:
                return v
        return ""

    def is_https(self):
        return (COOKIE_SECURE or isinstance(self.connection, ssl.SSLSocket)
                or (self.via_proxy() and self.headers.get("X-Forwarded-Proto", "").lower() == "https"))

    def req_host(self):
        """浏览器地址栏里的主机（含端口）与不含端口的主机名。"""
        host = (self.headers.get("X-Forwarded-Host") if self.via_proxy() and self.headers.get("X-Forwarded-Host") else self.headers.get("Host", "")).strip()
        name = host[1:].split("]")[0] if host.startswith("[") else host.rsplit(":", 1)[0] if host.count(":") == 1 else host
        return host, name.lower()

    def webauthn_rp(self):
        host, name = self.req_host()
        try:
            ipaddress.ip_address(name)
            raise ApiError(400, "通行密钥需要用主机名访问（例如 xxx.local），不能用 IP 地址")
        except ValueError:
            pass
        if not self.is_https() and name != "localhost":
            raise ApiError(400, "通行密钥需要用 HTTPS 打开（先在下面开启网页 HTTPS）")
        return name, ("https://" if self.is_https() else "http://") + host

    def session_cookie(self, token, max_age):
        flags = f"{COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}"
        return flags + ("; Secure" if self.is_https() else "")

    def check_csrf(self):
        # 自定义请求头会触发 CORS 预检，跨站页面无法伪造；再校验 Origin 与 Host 一致。
        if self.headers.get("X-Requested-With") != "QSOLog":
            raise ApiError(403, "请求被拒绝")
        origin = self.headers.get("Origin")
        if origin:
            host = urllib.parse.urlsplit(origin).netloc
            expected = self.headers.get("X-Forwarded-Host") if self.via_proxy() else None
            if host not in {self.headers.get("Host", ""), expected}:
                raise ApiError(403, "跨站请求被拒绝")

    # ---- dispatch --------------------------------------------------------
    def do_GET(self):
        self.dispatch("GET")

    def do_HEAD(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PUT(self):
        self.dispatch("PUT")

    def do_DELETE(self):
        self.dispatch("DELETE")

    def dispatch(self, method):
        self._body_read = False
        url = urllib.parse.urlsplit(self.path)
        path = url.path
        try:
            params = {k: v[0] for k, v in urllib.parse.parse_qs(url.query, max_num_fields=50).items()}
        except ValueError:
            params = {}
        try:
            # 请求走私的经典条件：两个不一致的 Content-Length，或带 Transfer-Encoding（本程序不支持分块上传）
            cls = {v.strip() for v in (self.headers.get_all("Content-Length") or [])}
            if len(cls) > 1 or self.headers.get("Transfer-Encoding"):
                self._body_read = True
                self.close_connection = True
                raise ApiError(400, "请求头不合法")
            host = self.headers.get("X-Forwarded-Host") if self.via_proxy() and self.headers.get("X-Forwarded-Host") else self.headers.get("Host", "")
            if not host_allowed(host):
                log.warning("拒绝未知主机名的请求：%r（如需通过域名访问，请在 ALLOWED_HOSTS 里添加）", host[:100])
                raise ApiError(421, "不允许通过这个主机名访问。如需用域名访问，请在环境变量 ALLOWED_HOSTS 中添加它。")
            cfg_https = https_cfg()
            if (cfg_https.get("force") and TLS["ctx"] is not None and not self.is_https()
                    and self.req_host()[1] not in LOCAL_HOSTS and not path.startswith("/mcp") and path != "/api/health"):
                # 强制跳转 HTTPS（本机访问不跳，方便救急；MCP 客户端不一定信任本地 CA，也不跳）
                self.close_connection = True
                return self.send(308, b"", "text/plain; charset=utf-8", {"Location": "https://" + self.req_host()[0] + self.path})
            if path == "/mcp" or path.startswith("/mcp/"):
                return self.handle_mcp(method, path, params)
            if not path.startswith("/api/"):
                if method != "GET":
                    raise ApiError(405, "Method not allowed")
                return self.serve_static(path)
            if method != "GET":
                self.check_csrf()
            route = path[len("/api/"):].rstrip("/")
            public = {"state", "login", "setup", "health", "passkey-login", "passkey-login/options"}
            if route not in public:
                ok, renewed = check_session_ex(self.cookie_token())
                if not ok:
                    raise ApiError(401, "请先登录")
                if renewed:
                    self._renew_token = self.cookie_token()
            handler = getattr(self, "api_" + method.lower() + "_" + route.split("/")[0].replace("-login", ""), None)
            if handler is None:
                raise ApiError(404, "Not found")
            return handler(route, params)
        except ApiError as e:
            if method != "GET":
                self.close_connection = True
            self.json(e.status, {"error": e.message})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:  # noqa: BLE001
            log.exception("Unhandled error on %s %s", method, path)
            self.json(500, {"error": "服务器内部错误"})

    def serve_static(self, path):
        name = "index.html" if path in ("/", "/index.html") else path.lstrip("/")
        if name.startswith("static/"):
            name = name[len("static/"):]
        entry = STATIC_FILES.get(name)
        if entry is None:
            if "." in name:
                raise ApiError(404, "Not found")
            entry = STATIC_FILES["index.html"]
        body, ctype, etag, gz = entry
        headers = {"ETag": etag, "Cache-Control": "no-cache"}
        if gz is not None:
            headers["Vary"] = "Accept-Encoding"
            acc = [p.strip().split(";") for p in self.headers.get("Accept-Encoding", "").lower().split(",")]
            if any(p[0].strip() == "gzip" and not any(q.strip() in ("q=0", "q=0.0", "q=0.00", "q=0.000") for q in p[1:]) for p in acc):
                body, etag = gz, etag[:-1] + '-gz"'
                headers.update({"ETag": etag, "Content-Encoding": "gzip"})
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            for k, v in headers.items():
                self.send_header(k, v)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send(200, body, ctype, headers)
