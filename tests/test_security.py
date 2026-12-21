"""安全回归测试：反向代理与转发头、首次设置、登录限流、输入健壮性、图片校验、请求走私、公开接口指纹。

每种部署方式各起一个临时服务器（随机端口、临时目录），测完即删。
用法：python3 tests/test_security.py
"""
import http.client
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import gzip
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
B = "127.0.0.1"
results = []


def check(name, cond, detail=""):
    results.append(bool(cond))
    print(("PASS " if cond else "FAIL ") + name + (" | " + str(detail)[:200] if detail and not cond else ""))


class Server:
    def __init__(self, **env):
        s = socket.socket()
        s.bind((B, 0))
        self.port = s.getsockname()[1]
        s.close()
        self.data = tempfile.mkdtemp(prefix="qsolog-sec-")
        e = dict(os.environ, DATA_DIR=self.data, PORT=str(self.port), HOST=B, WSJTX_PORT="0")
        for k in ("ADMIN_PASSWORD", "TRUST_PROXY", "TRUSTED_PROXIES", "ALLOWED_HOSTS"):
            e.pop(k, None)
        e.update(env)
        self.log = open(os.path.join(self.data, "stderr.log"), "w+b")
        self.proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "app", "server.py")], env=e, stdout=subprocess.DEVNULL, stderr=self.log)
        self.cookie = ""
        for _ in range(10 * int(os.environ.get("QSO_TEST_STARTUP_SECONDS", "10"))):
            try:
                if self.req("GET", "/api/health")[0] == 200:
                    break
            except OSError:
                time.sleep(0.1)

    def req(self, method, path, body=None, headers=None, host=None):
        c = http.client.HTTPConnection(B, self.port, timeout=30)
        h = {"Host": host or f"{B}:{self.port}", "X-Requested-With": "QSOLog"}
        if body is not None and not isinstance(body, bytes):
            body = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        if self.cookie:
            h["Cookie"] = self.cookie
        h.update(headers or {})
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        data = r.read()
        sc = r.getheader("Set-Cookie")
        if sc and "qsolog_session=" in sc and "Max-Age=0" not in sc:
            self.cookie = sc.split(";")[0]
        return r.status, data

    def raw(self, text):
        s = socket.create_connection((B, self.port), timeout=10)
        s.sendall(text.encode())
        out = b""
        try:
            while True:
                d = s.recv(65536)
                if not d:
                    break
                out += d
        except socket.timeout:
            pass
        s.close()
        return out

    def code(self):
        try:
            with open(os.path.join(self.data, "setup-code.txt")) as f:
                return f.read().strip()
        except OSError:
            return ""

    def stop(self):
        self.proc.terminate()
        try:
            self.proc.wait(5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self.log.close()
        shutil.rmtree(self.data, ignore_errors=True)


def png(w, h, tail=b""):
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\x00" * (w * 3) for _ in range(max(h, 1)))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"") + tail


def webp_vp8x(w, h):
    body = b"WEBP" + b"VP8X" + struct.pack("<I", 10) + b"\x00\x00\x00\x00" + (w - 1).to_bytes(3, "little") + (h - 1).to_bytes(3, "little")
    return b"RIFF" + struct.pack("<I", len(body)) + body


def main():
    PW = "testpass123"

    # ---- 1. 开了 TRUST_PROXY、本机反向代理（nginx 默认“追加”X-Forwarded-For，最左边的值可以被客户端伪造）
    s = Server(TRUST_PROXY="1")
    try:
        st, body = s.req("GET", "/api/state", headers={"X-Forwarded-For": "10.0.0.9, 8.8.8.8"})
        check("代理后、真实来源是外网：状态里要求首次设置码", st == 200 and json.loads(body).get("setup_code") is True, body[:120])
        st, _ = s.req("POST", "/api/setup", {"password": PW}, {"X-Forwarded-For": "10.0.0.9, 8.8.8.8"})
        check("伪造内网 X-Forwarded-For（追加在真实外网地址前）不能抢先初始化", st == 403, st)
        st, _ = s.req("POST", "/api/setup", {"password": PW}, host="203.0.113.9")
        check("开了 TRUST_PROXY、代理没带转发头（地址栏是公网 IP）：要求设置码", st == 403, st)
        st, _ = s.req("POST", "/api/setup", {"password": PW}, host=f"127.0.0.1:{s.port}")
        check("开了 TRUST_PROXY、代理没带转发头（Nginx 默认把 Host 改成后端地址）：要求设置码", st == 403, st)
        st, _ = s.req("POST", "/api/setup", {"password": PW, "setup_code": "AAAA-BBBB"}, {"X-Forwarded-For": "8.8.8.8"})
        check("首次设置码错误：拒绝", st == 403, st)
        code = s.code()
        check("首次设置码写在数据目录", len(code) == 9 and code[4] == "-", code)
        st, _ = s.req("POST", "/api/setup", {"password": PW, "setup_code": code.lower()}, {"X-Forwarded-For": "8.8.8.8"})
        check("填对首次设置码：从外网也能初始化", st == 200, st)
        check("初始化后设置码文件删除", not os.path.exists(os.path.join(s.data, "setup-code.txt")))
        s.cookie = ""
        # 换着伪造最左边的地址，真实来源不变：照样 5 次锁定
        codes = [s.req("POST", "/api/login", {"password": "wrong-pass"}, {"X-Forwarded-For": f"10.1.1.{i}, 8.8.4.4"})[0] for i in range(7)]
        check("伪造 X-Forwarded-For 绕不过单来源限流", codes[:5] == [401] * 5 and codes[5:] == [429, 429], codes)
        # 多个真实来源凑满全局 30 次后：错过的来源被锁，没错过的来源用正确密码照样能登录
        for k in range(6):
            for _ in range(5):
                s.req("POST", "/api/login", {"password": "wrong-pass"}, {"X-Forwarded-For": f"9.9.9.{k}"})
        st, _ = s.req("POST", "/api/login", {"password": PW}, {"X-Forwarded-For": "7.7.7.7"})
        check("全局失败次数超限后，主人从别处用正确密码仍能登录", st == 200, st)
        s.cookie = ""
        st1, _ = s.req("POST", "/api/login", {"password": "wrong-pass"}, {"X-Forwarded-For": "6.6.6.6"})
        st2, _ = s.req("POST", "/api/login", {"password": PW}, {"X-Forwarded-For": "6.6.6.6"})
        check("全局超限时，刚错过一次的来源被锁定", st1 == 401 and st2 == 429, (st1, st2))
    finally:
        s.stop()

    # ---- 2. 开了 TRUST_PROXY，但直接连进来的不是受信代理：不读转发头
    s = Server(TRUST_PROXY="1", TRUSTED_PROXIES="10.9.9.9/32")
    try:
        st, _ = s.req("POST", "/api/setup", {"password": PW}, {"X-Forwarded-For": "192.168.1.5"})
        check("对端不是受信代理：转发头不作数，要求设置码", st == 403, st)
        st, _ = s.req("POST", "/api/login", {"password": "x" * 8}, {"X-Forwarded-Host": "evil.example.com"})
        check("对端不是受信代理：X-Forwarded-Host 不作数", st == 409, st)
        st, _ = s.req("POST", "/api/setup", {"password": PW})
        check("直接从本机打开：不用设置码", st == 200, st)
    finally:
        s.stop()

    # ---- 3. 没开 TRUST_PROXY：反向代理 / 自己的域名 / 公开接口 / 输入健壮性 / 图片 / 请求走私
    s = Server(ALLOWED_HOSTS="log.example.com")
    try:
        st, _ = s.req("POST", "/api/setup", {"password": PW}, {"X-Forwarded-For": "1.2.3.4"})
        check("前面有代理但没开 TRUST_PROXY：要求设置码", st == 403, st)
        st, _ = s.req("POST", "/api/setup", {"password": PW}, host="log.example.com")
        check("用自己的域名打开：要求设置码", st == 403, st)
        st, _ = s.req("POST", "/api/setup", {"password": PW}, host="203.0.113.9")
        check("地址栏是公网 IP：要求设置码", st == 403, st)
        body = json.dumps({"password": PW})
        r = s.raw(f"POST /api/setup HTTP/1.0\r\nHost: 127.0.0.1:{s.port}\r\nContent-Type: application/json\r\nX-Requested-With: QSOLog\r\nContent-Length: {len(body)}\r\n\r\n{body}")
        check("本机发来的 HTTP/1.0（Nginx 默认转发方式、没带转发头）：要求设置码", b" 403 " in r[:20], r[:40])
        st, body = s.req("GET", "/api/health")
        check("健康检查不暴露版本号", st == 200 and b"version" not in body, body)
        st, body = s.req("GET", "/api/state")
        check("未登录的状态接口不暴露版本号", st == 200 and b"version" not in body, body[:160])
        st, _ = s.req("POST", "/api/setup", {"password": PW})
        check("内网直接打开：照常初始化", st == 200, st)
        st, body = s.req("GET", "/api/state")
        check("登录后状态接口带版本号", b"version" in body, body[:160])
        for path in ("/api/images?qso=%C2%B2", "/api/images?qso=999999999999999999999999", "/api/qso/%C2%B2", "/api/qso/99999999999999999999999"):
            st, _ = s.req("GET", path)
            check(f"异常数字不再 500：{path}", st in (200, 400, 404), st)
        deep = b'{"call":' + b"[" * 100000 + b"]" * 100000 + b"}"
        st, _ = s.req("POST", "/api/qso", deep, {"Content-Type": "application/json"})
        check("嵌套很深的 JSON：400 而不是 500", st == 400, st)
        img = {"Content-Type": "application/octet-stream"}
        st, _ = s.req("POST", "/api/images?kind=sstv", b"RIFF\x00\x01\x00\x00WEBP<html><script>alert(1)</script>" + b"A" * 64, img)
        check("伪装成 WebP 的任意内容：拒绝", st == 400, st)
        st, _ = s.req("POST", "/api/images?kind=sstv", webp_vp8x(20000, 20000), img)
        check("WebP 读出真实尺寸，超大画布：拒绝", st == 400, st)
        st, _ = s.req("POST", "/api/images?kind=sstv", webp_vp8x(320, 240), img)
        check("正常尺寸的 WebP：接受", st == 201, st)
        st, _ = s.req("POST", "/api/images?kind=sstv", png(0, 0), img)
        check("PNG 宽高为 0：拒绝", st == 400, st)
        st, _ = s.req("POST", "/api/images?kind=sstv", png(16, 16, b"<html>trailing</html>"), img)
        check("PNG 结尾后面还有别的数据：拒绝", st == 400, st)
        st, body = s.req("POST", "/api/images?kind=sstv&qso_id=99999999999999999999", png(16, 16), img)
        check("正常 PNG（qso_id 超大时当作不关联）：接受", st == 201 and json.loads(body).get("qso_id") is None, (st, body[:120]))
        r = s.raw(f"POST /api/qso HTTP/1.1\r\nHost: {B}:{s.port}\r\nContent-Type: application/json\r\nX-Requested-With: QSOLog\r\nContent-Length: 2\r\nContent-Length: 30\r\nConnection: close\r\n\r\n{{}}")
        check("两个不一致的 Content-Length：400", r.startswith(b"HTTP/1.0 400") or r.startswith(b"HTTP/1.1 400"), r[:40])
        r = s.raw(f"POST /api/qso HTTP/1.1\r\nHost: {B}:{s.port}\r\nContent-Type: application/json\r\nX-Requested-With: QSOLog\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n0\r\n\r\n")
        check("带 Transfer-Encoding：400", r.startswith(b"HTTP/1.0 400") or r.startswith(b"HTTP/1.1 400"), r[:40])
        st, _ = s.req("GET", "/api/health", host="127.0.0.1:80@evil.com")
        check("Host 端口段不是数字：拒绝", st == 421, st)
        st, _ = s.req("GET", "/api/health", host=f"127.0.0.1:{s.port}")
        check("正常 Host：照常", st == 200, st)
        # 静态文件预压缩：支持 gzip 的浏览器拿压缩版，内容一致；不支持的拿原文；两种 ETag 不同，各自能 304
        c = http.client.HTTPConnection(B, s.port, timeout=30)
        c.request("GET", "/static/app.js", headers={"Host": f"{B}:{s.port}", "Accept-Encoding": "gzip, deflate, br"})
        r = c.getresponse(); gz_body = r.read(); gz_hd = dict(r.getheaders())
        c.request("GET", "/static/app.js", headers={"Host": f"{B}:{s.port}"})
        r = c.getresponse(); plain = r.read(); pl_hd = dict(r.getheaders())
        c.request("GET", "/static/app.js", headers={"Host": f"{B}:{s.port}", "Accept-Encoding": "gzip", "If-None-Match": gz_hd.get("ETag", "")})
        r = c.getresponse(); r.read(); st304 = r.status
        c.close()
        ok = gz_hd.get("Content-Encoding") == "gzip" and gzip.decompress(gz_body) == plain and "Content-Encoding" not in pl_hd and \
            gz_hd.get("ETag") != pl_hd.get("ETag") and "Accept-Encoding" in gz_hd.get("Vary", "") and st304 == 304
        check("静态文件 gzip：内容一致、体积小得多、ETag 区分、304", ok and len(gz_body) < len(plain) * 0.45, (gz_hd.get("Content-Encoding"), len(gz_body), len(plain), st304))
    finally:
        s.stop()

    print("\n%d / %d 通过" % (sum(results), len(results)))
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
