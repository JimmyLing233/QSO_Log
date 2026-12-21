import hmac
import ipaddress
import json
import time
from config import AUTH_JSON_MAX, PASSWORD_MAX, SESSION_DAYS
from core.database import connect, get_json_setting, get_setting, set_setting
from core.errors import ApiError
from security.auth import (
    LIMITER,
    LOCAL_SUFFIXES,
    create_session,
    hash_password,
    is_private_ip,
    token_hash,
    verify_password,
)
from security.setup import SETUP, new_setup_code
from services.validation import clean_value


class SessionAPI:
    def setup_needs_code(self):
        """首次设置要不要填设置码：确定是从内网直接打开的不用；经过来路不明的代理、用自己的域名、来自外网的都要。"""
        fwd = any(self.headers.get(h) for h in ("X-Forwarded-For", "Forwarded", "X-Real-IP", "X-Forwarded-Host"))
        if fwd and not self.via_proxy():
            return True          # 前面有代理，但没开 TRUST_PROXY 或代理不在受信网段：看不出真实来源
        if self.via_proxy() and not fwd:
            return True          # 声明了在代理后面，代理却没带转发头（Nginx 默认就不带）：同样看不出真实来源
        try:
            pa = ipaddress.ip_address(self.client_address[0].split("%")[0])
            pa = pa.ipv4_mapped or pa if pa.version == 6 else pa
            local_peer = pa.is_loopback
        except ValueError:
            local_peer = False
        if local_peer and self.request_version == "HTTP/1.0":
            return True          # 本机发来的 HTTP/1.0：浏览器都用 HTTP/1.1，这是 Nginx 等代理默认的转发方式
        name = self.req_host()[1]
        try:
            ipaddress.ip_address(name)
            custom = not is_private_ip(name)   # 地址栏里是公网 IP：从外网直接打开的
        except ValueError:
            custom = name != "localhost" and "." in name and not name.endswith(LOCAL_SUFFIXES)   # 自己的域名
        if custom:
            return True          # 用自己的域名或公网 IP 访问，多半是放到了公网
        return not is_private_ip(self.client_ip())

    def api_post_setup(self, route, params):
        if get_setting("password_hash"):
            raise ApiError(409, "已完成初始化")
        ip = self.client_ip()
        wait = LIMITER.blocked("setup:" + ip)
        if wait:
            raise ApiError(429, f"尝试次数过多，请 {wait // 60 + 1} 分钟后再试")
        data = self.read_json(AUTH_JSON_MAX)
        # 不能确定是从内网直接打开的：要填首次设置码（在服务器日志和数据目录的 setup-code.txt 里）
        if self.setup_needs_code():
            code = str(data.get("setup_code", "")).strip().upper().replace(" ", "")
            if not SETUP["code"] or not hmac.compare_digest(code.encode(), SETUP["code"].encode()):
                if code:
                    LIMITER.fail("setup:" + ip)
                raise ApiError(403, "请填写首次设置码：在服务器日志里（docker compose logs），也保存在数据目录的 setup-code.txt；也可以用环境变量 ADMIN_PASSWORD 直接设定密码")
        pw = str(data.get("password", ""))
        if len(pw) < 8:
            raise ApiError(400, "密码至少 8 位")
        if len(pw) > PASSWORD_MAX:
            raise ApiError(400, "密码最多 %d 位" % PASSWORD_MAX)
        call = clean_value("station_call", "callopt", None, data.get("station_call"))
        set_setting("password_hash", hash_password(pw))
        new_setup_code()
        if call:
            me = get_json_setting("me", {"call": "", "name": "", "calls": []})
            me["call"] = call
            set_setting("me", json.dumps(me, ensure_ascii=False))
        token = create_session(self.headers.get("User-Agent", ""))
        self.json(200, {"ok": True}, {"Set-Cookie": self.session_cookie(token, SESSION_DAYS * 86400)})

    def api_post_login(self, route, params):
        ip = self.client_ip()
        wait = LIMITER.blocked(ip)
        if wait:
            raise ApiError(429, f"尝试次数过多，请 {wait // 60 + 1} 分钟后再试")
        data = self.read_json(AUTH_JSON_MAX)
        stored = get_setting("password_hash")
        if not stored:
            raise ApiError(409, "尚未初始化")
        pw = str(data.get("password", ""))
        if len(pw) > PASSWORD_MAX or not verify_password(pw, stored):
            LIMITER.fail(ip)
            time.sleep(0.5)
            raise ApiError(401, "密码错误")
        LIMITER.reset(ip)
        token = create_session(self.headers.get("User-Agent", ""))
        self.json(200, {"ok": True}, {"Set-Cookie": self.session_cookie(token, SESSION_DAYS * 86400)})

    # ---- session ---------------------------------------------------------
    def api_post_logout(self, route, params):
        with connect() as conn:
            if params.get("all"):
                conn.execute("DELETE FROM sessions")
            else:
                conn.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash(self.cookie_token()),))
        self.json(200, {"ok": True}, {"Set-Cookie": self.session_cookie("", 0)})

    def api_post_password(self, route, params):
        # 改密码同样限流：防止有人拿着别人没退出的设备暴力猜原密码
        key = "pw:" + self.client_ip()
        wait = LIMITER.blocked(key)
        if wait:
            raise ApiError(429, f"尝试次数过多，请 {wait // 60 + 1} 分钟后再试")
        data = self.read_json(AUTH_JSON_MAX)
        old = str(data.get("old", ""))
        if len(old) > PASSWORD_MAX or not verify_password(old, get_setting("password_hash")):
            LIMITER.fail(key)
            time.sleep(0.5)
            raise ApiError(400, "当前密码不正确")
        LIMITER.reset(key)
        new = str(data.get("new", ""))
        if len(new) < 8:
            raise ApiError(400, "新密码至少 8 位")
        if len(new) > PASSWORD_MAX:
            raise ApiError(400, "新密码最多 %d 位" % PASSWORD_MAX)
        set_setting("password_hash", hash_password(new))
        keep = token_hash(self.cookie_token())
        with connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash<>?", (keep,))
        self.json(200, {"ok": True})
