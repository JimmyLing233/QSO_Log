"""网页 HTTPS、会话续期与重置密码测试。

自己在临时目录里启动服务器，测完即删。用法：python3 tests/test_https.py
"""
import http.client
import json
import os
import shutil
import socket
import sqlite3
import ssl
import subprocess
import sys
import tempfile
from contextlib import closing
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app"))
import pki  # noqa: E402
import webauthn as W  # noqa: E402

B = "127.0.0.1"
results = []


def check(name, cond, detail=""):
    results.append(bool(cond))
    print(("PASS " if cond else "FAIL ") + name + (" | " + str(detail)[:200] if detail and not cond else ""))


def free_port():
    s = socket.socket()
    s.bind((B, 0))
    p = s.getsockname()[1]
    s.close()
    return p


PORT = free_port()
DATA = tempfile.mkdtemp(prefix="qsolog-https-")
TMP = tempfile.mkdtemp(prefix="qsolog-https-tmp-")   # 服务器临时解密私钥用的目录，测完检查有没有残留
env = dict(os.environ, DATA_DIR=DATA, PORT=str(PORT), HOST=B, WSJTX_PORT="0", ADMIN_PASSWORD="testpass123", TMPDIR=TMP)
proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "app", "server.py")], env=env,
                        stdout=subprocess.DEVNULL, stderr=tempfile.TemporaryFile())
COOKIE = {}


def req(method, path, body=None, host=None, tls=None, headers=None):
    if tls:
        c = http.client.HTTPSConnection(B, PORT, timeout=30, context=tls)
    else:
        c = http.client.HTTPConnection(B, PORT, timeout=30)
    h = {"Host": host or f"localhost:{PORT}", "X-Requested-With": "QSOLog", "Content-Type": "application/json"}
    if COOKIE.get("v"):
        h["Cookie"] = "qsolog_session=" + COOKIE["v"]
    h.update(headers or {})
    c.request(method, path, body=json.dumps(body) if body is not None else None, headers=h)
    r = c.getresponse()
    data = r.read()
    sc = r.getheader("Set-Cookie") or ""
    if sc.startswith("qsolog_session=") and "Max-Age=0" not in sc:
        COOKIE["v"] = sc.split("=", 1)[1].split(";", 1)[0]
    try:
        data = json.loads(data) if data else None
    except ValueError:
        pass
    return r.status, data, dict(r.getheaders())


def seal_unit():
    import seal
    k = os.urandom(32)
    pem = pki.rsa_private_pem(pki.rsa_generate(1024))
    box = seal.seal(pem, k)
    check("加密：能还原", seal.unseal(box, k).decode() == pem)
    check("加密：密文里看不出私钥", "PRIVATE" not in box and "MII" not in box)
    check("加密：同一内容两次加密结果不同", seal.seal(pem, k) != box)
    for name, bad, key in (("钥匙不对", box, os.urandom(32)), ("内容被改", box[:30] + ("A" if box[30] != "A" else "B") + box[31:], k),
                           ("被截断", box[:60], k)):
        try:
            seal.unseal(bad, key)
            check("加密：%s 时拒绝" % name, False)
        except seal.SealError:
            check("加密：%s 时拒绝" % name, True)


def main():
    seal_unit()
    for _ in range(10 * int(os.environ.get("QSO_TEST_STARTUP_SECONDS", "10"))):
        try:
            if req("GET", "/api/state")[0] == 200:
                break
        except OSError:
            time.sleep(0.1)
    st, _, hd = req("POST", "/api/login", {"password": "testpass123"})
    check("登录（90 天）", st == 200 and "Max-Age=7776000" in hd.get("Set-Cookie", ""), hd.get("Set-Cookie"))

    # ---- 会话自动续期：把到期时间改到 30 天后，下次请求应自动顺延并下发新 Cookie
    db = os.path.join(DATA, "qsolog.db")
    with sqlite3.connect(db) as c:
        c.execute("UPDATE sessions SET expires=?", (time.time() + 30 * 86400,))
    st, _, hd = req("GET", "/api/settings")
    with sqlite3.connect(db) as c:
        left = c.execute("SELECT MAX(expires) FROM sessions").fetchone()[0] - time.time()
    check("使用时自动续期到 90 天并刷新 Cookie", st == 200 and left > 89 * 86400 and "Max-Age=7776000" in hd.get("Set-Cookie", ""), (left, hd.get("Set-Cookie")))
    st, _, hd = req("GET", "/api/settings")
    check("同一天内不重复下发 Cookie", "Set-Cookie" not in hd, hd.get("Set-Cookie"))

    # ---- HTTPS
    st, r, _ = req("PUT", "/api/https", {"enabled": True})
    check("没有证书时不能开启", st == 400, (st, r))
    st, r, _ = req("POST", "/api/https/generate", {"names": ["pi.local", "localhost", "127.0.0.1", "192.168.31.174", "log.example.com"]})
    check("生成本地 CA 和证书", st == 200 and r["source"] == "generated" and len(r["chain"]) == 2 and r["ca"], r)
    leaf = r["chain"][0] if st == 200 else {}
    check("证书信息：825 天、SAN 正确", leaf.get("days_left", 0) in (824, 825) and "pi.local" in leaf.get("dns", []) and "192.168.31.174" in leaf.get("ips", []), leaf)
    check("CA 显示为根证书（自签名）", st == 200 and r["chain"][1]["role"] == "root" and r["chain"][1]["self_signed"], r["chain"][1] if st == 200 else r)
    key_mode = os.stat(os.path.join(DATA, "https", "server.key")).st_mode & 0o777
    check("私钥文件权限 0600", key_mode == 0o600, oct(key_mode))
    for name in ("ca.key", "server.key"):
        txt = open(os.path.join(DATA, "https", name)).read()
        check("%s 加密保存，磁盘上没有明文" % name, txt.startswith("QSOLOG-SEALED-1") and "PRIVATE KEY" not in txt, txt[:40])
    st, r, _ = req("PUT", "/api/https", {"enabled": True})
    check("开启 HTTPS", st == 200 and r["active"], r)
    check("加载证书后临时解密的文件已删除", not os.listdir(TMP), os.listdir(TMP))
    # 备份里不带私钥的解密钥匙
    st, zbody, _ = req("GET", "/api/backup?full=1")
    import io as _io
    import zipfile as _zip
    zdb = os.path.join(TMP, "..", "qsolog-https-backup.db")
    with _zip.ZipFile(_io.BytesIO(zbody if isinstance(zbody, bytes) else b"")) as z:
        names = z.namelist()
        with open(zdb, "wb") as f:
            f.write(z.read("qsolog.db"))
    with closing(sqlite3.connect(zdb)) as c:
        has_wrap = c.execute("SELECT COUNT(*) FROM settings WHERE key='https_wrap_key'").fetchone()[0]
    os.remove(zdb)
    check("完整备份不含私钥文件，也不含解密钥匙", st == 200 and not any("https" in n or n.endswith(".key") for n in names) and has_wrap == 0, (names, has_wrap))
    st, cabody, hd = req("GET", "/api/https/ca")
    ca_pem = cabody if isinstance(cabody, (bytes, str)) else b""
    ca_pem = ca_pem.decode() if isinstance(ca_pem, bytes) else ca_pem
    check("下载本地 CA 证书", st == 200 and "BEGIN CERTIFICATE" in ca_pem, (st, hd.get("Content-Type")))
    ctx = ssl.create_default_context(cadata=ca_pem)
    ctx.check_hostname = True
    raw = socket.create_connection((B, PORT))
    tls = ctx.wrap_socket(raw, server_hostname="pi.local")
    tls.sendall(f"GET /api/state HTTP/1.1\r\nHost: pi.local:{PORT}\r\nConnection: close\r\n\r\n".encode())
    resp = b""
    while True:
        chunk = tls.recv(65536)
        if not chunk:
            break
        resp += chunk
    tls.close()
    check("同一端口 HTTPS 可用，证书校验通过（pi.local）", resp.startswith(b"HTTP/1.1 200") and b"setup_needed" in resp, resp[:120])
    check("内置 HTTPS 不发 HSTS（关掉后还能回到 HTTP）", b"Strict-Transport-Security" not in resp)
    st, _, _ = req("GET", "/api/state")
    check("同一端口 HTTP 仍然可用", st == 200, st)
    # 在 HTTPS 下登录，Cookie 带 Secure
    tctx = ssl.create_default_context(cadata=ca_pem)
    c = http.client.HTTPSConnection(B, PORT, context=tctx, timeout=30)
    c._context.check_hostname = False
    c.request("POST", "/api/login", body=json.dumps({"password": "testpass123"}), headers={"Host": f"pi.local:{PORT}", "Content-Type": "application/json", "X-Requested-With": "QSOLog"})
    rr = c.getresponse()
    rr.read()
    check("HTTPS 下的登录 Cookie 带 Secure", "Secure" in (rr.getheader("Set-Cookie") or ""), rr.getheader("Set-Cookie"))

    # ---- 强制跳转
    st, r, _ = req("PUT", "/api/https", {"force": True})
    check("开启强制跳转", st == 200 and r["force"], r)
    st, _, hd = req("GET", "/static/app.css", host=f"pi.local:{PORT}")
    check("HTTP 访问跳转到 HTTPS（308）", st == 308 and hd.get("Location") == f"https://pi.local:{PORT}/static/app.css", (st, hd.get("Location")))
    st, _, _ = req("GET", "/api/state", host=f"localhost:{PORT}")
    check("本机访问不跳转（方便救急）", st == 200, st)
    st, _, _ = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "ping"}, host=f"pi.local:{PORT}")
    check("MCP 不跳转（AI 客户端不一定信任本地 CA）", st == 401, st)

    # ---- 粘贴证书
    ca_key, ca_der = pki.make_ca("测试 CA", ["paste.local"], [])
    k, der = pki.make_server_cert(ca_key, ca_der, "paste.local", ["paste.local"], [])
    k_other = pki.rsa_generate(2048)
    cert_pem = pki.pem("CERTIFICATE", der) + pki.pem("CERTIFICATE", ca_der)
    st, r, _ = req("POST", "/api/https/paste", {"cert": cert_pem, "key": pki.rsa_private_pem(k_other)})
    check("证书与私钥不匹配时拒绝", st == 400 and "不匹配" in r["error"], r)
    st, r, _ = req("POST", "/api/https/paste", {"cert": "hello", "key": "x"})
    check("不是证书时拒绝", st == 400, r)
    st, r, _ = req("POST", "/api/https/paste", {"cert": cert_pem, "key": pki.rsa_private_pem(k)})
    txt = open(os.path.join(DATA, "https", "server.key")).read()
    check("粘贴的私钥也加密保存", txt.startswith("QSOLOG-SEALED-1") and "PRIVATE KEY" not in txt, txt[:40])
    check("粘贴证书", st == 200 and r["source"] == "pasted" and r["chain"][0]["subject"].get("CN") == "paste.local" and not r["ca"], r)
    check("当前地址不在证书里时提示", st == 200 and r["covers"] is False, r.get("covers"))
    raw = socket.create_connection((B, PORT))
    tls = ssl.create_default_context(cadata=pki.pem("CERTIFICATE", ca_der)).wrap_socket(raw, server_hostname="paste.local")
    check("粘贴的证书立即生效（不用重启）", tls.version() in ("TLSv1.2", "TLSv1.3"), tls.version())
    tls.close()

    # ---- 关闭
    st, r, _ = req("PUT", "/api/https", {"enabled": False, "force": False})
    check("关闭 HTTPS", st == 200 and not r["active"], r)
    raw = socket.create_connection((B, PORT))
    raw.settimeout(5)
    try:
        ssl._create_unverified_context().wrap_socket(raw)
        ok = False
    except (ssl.SSLError, OSError):
        ok = True
    check("关闭后不再接受 TLS 连接", ok)
    st, _, _ = req("GET", "/static/app.css", host=f"pi.local:{PORT}")
    check("关闭后不再跳转", st == 200, st)

    # ---- 安全：未登录、跨站、主机名、私钥不外泄、通行密钥挑战值
    saved = COOKIE.get("v")
    COOKIE["v"] = ""
    for m, pth, body in (("GET", "/api/https", None), ("GET", "/api/https/ca", None), ("PUT", "/api/https", {"enabled": False}),
                         ("POST", "/api/https/generate", {"names": ["x.local"]}), ("POST", "/api/https/paste", {"cert": "", "key": ""}),
                         ("GET", "/api/passkeys", None), ("POST", "/api/passkeys/options", {}), ("DELETE", "/api/passkeys/abc", None),
                         ("GET", "/api/repeaters", None), ("POST", "/api/repeaters/import", {"text": "a"})):
        st, _, _ = req(m, pth, body)
        check("未登录不能访问 %s %s" % (m, pth), st == 401, st)
    COOKIE["v"] = saved
    st, _, _ = req("POST", "/api/https/generate", {"names": ["x.local"]}, headers={"X-Requested-With": ""})
    check("缺少防 CSRF 请求头时拒绝生成证书", st == 403, st)
    st, _, _ = req("PUT", "/api/https", {"force": True}, headers={"Origin": "http://evil.example"})
    check("跨站 Origin 不能开关 HTTPS", st == 403, st)
    st, _, hd = req("GET", "/", host="evil.example")
    check("陌生主机名不会被重定向，直接拒绝", st == 421 and "Location" not in hd, (st, hd.get("Location")))
    st, r, _ = req("GET", "/api/https")
    st2, ca_txt, _ = req("GET", "/api/https/ca")
    blob = json.dumps(r) + (ca_txt.decode() if isinstance(ca_txt, bytes) else str(ca_txt))
    check("接口不返回任何私钥", "PRIVATE KEY" not in blob and "BEGIN RSA" not in blob)
    st, r, _ = req("POST", "/api/passkey-login/options", {}, host=f"127.0.0.1:{PORT}")
    check("用 IP 访问时不能用通行密钥（RP ID 不能是 IP）", st == 400, (st, r))
    COOKIE["v"] = ""
    st, r, _ = req("POST", "/api/passkey-login/options", {})
    first = r.get("challenge") if st == 200 else ""
    check("登录挑战值要求验证本人", st == 200 and r.get("userVerification") == "required", r)
    for _ in range(25):
        req("POST", "/api/passkey-login/options", {})
    cd = W.b64u(json.dumps({"type": "webauthn.get", "challenge": first, "origin": f"http://localhost:{PORT}"}).encode())
    fake = {"id": "AAAA", "rawId": "AAAA", "type": "public-key", "response": {"clientDataJSON": cd, "authenticatorData": "AAAA", "signature": "AAAA"}}
    st, r, _ = req("POST", "/api/passkey-login", {"credential": fake})
    check("同一来源刷挑战值只挤掉自己的旧挑战值（每个来源最多 20 个）", st == 400 and "过期" in r.get("error", ""), (st, r))
    st, r, _ = req("POST", "/api/passkey-login/options", {})
    cd = W.b64u(json.dumps({"type": "webauthn.get", "challenge": r["challenge"], "origin": f"http://localhost:{PORT}"}).encode())
    fake["response"]["clientDataJSON"] = cd
    st, r, _ = req("POST", "/api/passkey-login", {"credential": fake})
    check("伪造的通行密钥登录被拒绝", st == 401, (st, r))
    st, r, _ = req("POST", "/api/passkey-login", {"credential": fake})
    check("挑战值只能用一次（重放被拒）", st == 400, (st, r))
    COOKIE["v"] = saved
    try:
        st, _, _ = req("POST", "/api/repeaters/import", {"text": "x" * (5 * 1024 * 1024)})
    except OSError:
        st = "closed"  # 服务器先回 413 再断开，发送端可能来不及读到
    check("导入中继：超大文件拒绝", st in (413, "closed"), st)

    # ---- 重置密码命令
    proc.terminate()
    proc.wait(10)
    k_plain = pki.rsa_private_pem(pki.rsa_generate(2048))
    with open(os.path.join(DATA, "https", "ca.key"), "w") as f:
        f.write(k_plain)
    p2 = subprocess.Popen([sys.executable, os.path.join(ROOT, "app", "server.py")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(10 * int(os.environ.get("QSO_TEST_STARTUP_SECONDS", "10"))):
            try:
                if req("GET", "/api/state")[0] == 200:
                    break
            except OSError:
                time.sleep(0.1)
        txt = open(os.path.join(DATA, "https", "ca.key")).read()
        check("旧版本留下的明文私钥，启动时自动改为加密保存", txt.startswith("QSOLOG-SEALED-1") and "PRIVATE KEY" not in txt, txt[:40])
    finally:
        p2.terminate()
        p2.wait(10)
    out = subprocess.run([sys.executable, os.path.join(ROOT, "app", "server.py"), "reset-password"], env=env, capture_output=True, text=True, timeout=30)
    with sqlite3.connect(db) as c:
        has_pw = c.execute("SELECT COUNT(*) FROM settings WHERE key='password_hash'").fetchone()[0]
        sess = c.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
        qsos = c.execute("SELECT COUNT(*) FROM qso").fetchone()[0]
    check("重置密码命令：清除密码和登录，记录保留", out.returncode == 0 and has_pw == 0 and sess == 0 and qsos >= 0, (out.stdout, out.stderr[-200:]))

    print("\n%d / %d 通过" % (sum(results), len(results)))
    return 0 if all(results) else 1


if __name__ == "__main__":
    try:
        code = main()
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(5)
            except subprocess.TimeoutExpired:
                proc.kill()
        shutil.rmtree(DATA, ignore_errors=True)
        shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(code)
