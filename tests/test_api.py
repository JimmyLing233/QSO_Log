"""后端接口与安全测试。

自己在临时目录里启动一个服务器（随机端口），测完即删，不碰真实数据。
用法：python3 tests/test_api.py
"""
import hashlib
import http.client
import http.cookiejar
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
B = "127.0.0.1"
H = {"X-Requested-With": "QSOLog", "Content-Type": "application/json"}
PASSWORD = "testpass123"
results = []


def free_port():
    s = socket.socket()
    s.bind((B, 0))
    p = s.getsockname()[1]
    s.close()
    return p


PORT = free_port()
DATA = tempfile.mkdtemp(prefix="qsolog-test-")
env = dict(os.environ, DATA_DIR=DATA, PORT=str(PORT), HOST=B, WSJTX_PORT="0")
env.pop("ADMIN_PASSWORD", None)
# 服务器日志写进临时文件：用管道又不读的话，日志写满管道（Windows 上约 4 KB）服务器就会卡住
ERRLOG = open(os.path.join(DATA, "server-stderr.log"), "w+b")
proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "app", "server.py")], env=env,
                        stdout=subprocess.DEVNULL, stderr=ERRLOG)


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (" | " + str(detail)[:160] if detail and not cond else ""))


def raw(method, path, body=None, headers=None):
    c = http.client.HTTPConnection(B, PORT, timeout=30)
    hd = {"Host": f"{B}:{PORT}"}
    hd.update(headers or {})
    c.request(method, path, body=body, headers=hd)
    r = c.getresponse()
    data = r.read()
    return r.status, dict(r.getheaders()), data


cj = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(cj))


def api(method, path, body=None, headers=None, rawbody=None):
    h = dict(H)
    h.update(headers or {})
    data = rawbody if rawbody is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(f"http://{B}:{PORT}" + path, data=data, method=method, headers=h)
    try:
        with op.open(req) as r:
            return r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


def wait_up():
    for _ in range(10 * int(os.environ.get("QSO_TEST_STARTUP_SECONDS", "10"))):
        try:
            st, _, _ = raw("GET", "/api/state")
            if st == 200:
                return True
        except OSError:
            time.sleep(0.1)
    return False


def main():
    global proc
    if not wait_up():
        ERRLOG.seek(0)
        print("服务器没有启动：", ERRLOG.read().decode(errors="replace")[-2000:])
        return 1
    st, body, _ = api("POST", "/api/setup", {"password": PASSWORD, "station_call": "BG1TST"})
    check("首次初始化", st == 200, (st, body[:120]))

    # ---- 基本读写
    st, body, _ = api("POST", "/api/qso", {"call": "JA1ABC", "ts": "2026-11-02 03:04", "freq": "14.074", "mode": "FT8", "power": "50", "rst_sent": "-10", "rst_rcvd": "-12"})
    check("新增通联", st == 201 and json.loads(body)["band"] == "20m", (st, body[:160]))
    qid = json.loads(body)["id"] if st == 201 else 0
    st, body, _ = api("GET", f"/api/qso/{qid}")
    rec = json.loads(body) if st == 200 else {}
    st, body, _ = api("PUT", f"/api/qso/{qid}", dict(rec, comment="改一下"))
    check("修改通联", st == 200 and json.loads(body)["comment"] == "改一下", (st, body[:160]))
    st, body, _ = api("POST", "/api/qso", {"call": "BV2XYZ", "ts": "2026-11-05 08:00", "freq": "7.05", "mode": "SSB", "qso_type": "SWL", "heard_with": "BG1TST", "rst_sent": "57"})
    check("新增守听", st == 201, (st, body[:160]))
    st, body, _ = api("GET", "/api/state")
    check("时钟：返回服务器时间", st == 200 and abs(json.loads(body).get("server_time", 0) - time.time()) < 5, body[:120])

    # ---- 日志打印
    st, body, _ = api("GET", "/api/print?from=2026-11-01&to=2026-11-30")
    d = json.loads(body) if st == 200 else {}
    check("打印：取出期间内记录", st == 200 and d["count"] == 2 and d["qsos"] == 1 and d["swl"] == 1, (st, body[:160]))
    check("打印：按时间升序", st == 200 and [q["call"] for q in d["items"]] == ["JA1ABC", "BV2XYZ"], d.get("items"))
    check("打印：台站呼号", st == 200 and d["station"]["call"] == "BG1TST", d.get("station"))
    if st == 200:
        h = hashlib.sha256()
        for q in d["items"]:
            h.update(("|".join(str(q.get(k) or "") for k in ("id", "ts", "call", "freq", "band", "mode", "power", "rst_sent", "rst_rcvd", "station_call", "operator")) + "\n").encode())
        check("打印：数据摘要可复算", h.hexdigest() == d["digest"], d["digest"])
        st2, body2, _ = api("GET", "/api/print?from=2026-11-01&to=2026-11-30")
        check("打印：同一期间摘要不变", json.loads(body2)["digest"] == d["digest"])
        api("PUT", f"/api/qso/{qid}", dict(rec, comment="改一下", power="100"))
        st3, body3, _ = api("GET", "/api/print?from=2026-11-01&to=2026-11-30")
        check("打印：改动记录后摘要变化", json.loads(body3)["digest"] != d["digest"])
    st, body, _ = api("GET", "/api/print?from=2026-11-01&to=2026-11-30&type=qso")
    check("打印：只要通联", st == 200 and json.loads(body)["count"] == 1, body[:120])
    st, _, _ = raw("GET", "/api/print")
    check("打印：未登录被拒", st == 401, st)

    # ---- 关于与断电保护
    st, body, _ = api("GET", "/api/about")
    a = json.loads(body) if st == 200 else {}
    check("关于：返回运行状态", st == 200 and a["version"] and a["db"]["qsos"] == 1 and a["db"]["swl"] == 1, body[:160])
    check("断电保护：WAL + 每次提交落盘", a.get("power", {}).get("journal") == "wal" and a["power"]["synchronous"] == "FULL", a.get("power"))
    check("断电保护：启动自检通过，首次启动不算异常关机", a["power"]["check"]["ok"] and a["power"]["unclean"] is None, a.get("power"))
    check("运行标记已写入", os.path.exists(os.path.join(DATA, ".qsolog-running")))
    st, body, _ = api("GET", "/api/state")
    check("状态里带系统提示列表", isinstance(json.loads(body).get("warnings"), list), body[:120])
    st, _, _ = raw("GET", "/api/about")
    check("关于：未登录被拒", st == 401, st)

    # ---- 未登录访问
    for path in ["/api/qso", "/api/settings", "/api/backup", "/api/backup?full=1", "/api/images", "/api/images/1/file", "/api/online", "/api/linkage", "/api/export?format=adi", "/api/qso/1", "/api/health/../qso", "/api/state/x"]:
        st, _, _ = raw("GET", path)
        check(f"未登录 GET {path} 被拒", st in (401, 404), st)
    st, _, _ = raw("POST", "/api/qso", json.dumps({"call": "BG1ABC"}), {"Content-Type": "application/json", "X-Requested-With": "QSOLog"})
    check("未登录 POST /api/qso 被拒", st == 401, st)
    st, _, _ = raw("POST", "/api/setup", json.dumps({"password": "hackhack123"}), {"Content-Type": "application/json", "X-Requested-With": "QSOLog"})
    check("已初始化后不能再 setup 改密码", st == 409, st)

    # ---- CSRF
    st, _, _ = raw("POST", "/api/login", json.dumps({"password": "x"}), {"Content-Type": "application/json"})
    check("缺少自定义请求头的 POST 被拒", st == 403, st)
    st, _, _ = raw("POST", "/api/login", json.dumps({"password": "x"}), {"Content-Type": "application/json", "X-Requested-With": "QSOLog", "Origin": "http://evil.example"})
    check("跨站 Origin 被拒", st == 403, st)

    # ---- DNS 重绑定 / 未知主机名
    st, _, body = raw("GET", "/api/state", headers={"Host": "attacker.example.com:9001"})
    check("未知域名 Host 被拒（防 DNS 重绑定）", st == 421, (st, body[:80]))
    for host in ["192.168.1.50:9001", "raspberrypi:9001", "pi.local", "pi.tail1234.ts.net", "[::1]:9001", "localhost"]:
        st, _, _ = raw("GET", "/api/state", headers={"Host": host})
        check(f"允许的 Host {host}", st == 200, st)

    for path in ("/config.py", "/core/database.py", "/services/backup.py",
                 "/security/auth.py", "/api/handler.py", "/static/security/tls.py"):
        status, _, body = raw("GET", path)
        check(f"不公开后端模块 {path}", status in (401, 403, 404) and b"import " not in body, status)

    # ---- 静态文件路径穿越
    for p in ["/../server.py", "/static/../server.py", "/%2e%2e/server.py", "/static/..%2fserver.py", "/data/qsolog.db"]:
        st, _, body = raw("GET", p)
        check(f"路径穿越 {p}", b"def " not in body and b"SQLite" not in body, (st, body[:60]))

    # ---- 登录
    st, _, _ = api("POST", "/api/login", {"password": PASSWORD})
    check("登录", st == 200, st)

    # ---- 响应头
    st, body, hd = api("GET", "/api/settings")
    check("API 响应 no-store", hd.get("Cache-Control") == "no-store", hd.get("Cache-Control"))
    check("CSP 存在", "default-src 'self'" in hd.get("Content-Security-Policy", ""))
    check("禁止被嵌入", hd.get("X-Frame-Options") == "DENY")

    # ---- SQL 注入尝试（应被当作普通字符串，不出错、不泄露）
    for q in ["' OR 1=1 --", "\" OR \"\"=\"", "%' UNION SELECT * FROM settings --", "x'); DROP TABLE qso; --"]:
        st, body, _ = api("GET", "/api/qso?q=" + urllib.parse.quote(q))
        check(f"搜索注入 {q[:20]}", st == 200 and json.loads(body)["total"] == 0, (st, body[:80]))
    st, body, _ = api("GET", "/api/qso?limit=abc")
    check("非法分页参数 400", st == 400, st)
    st, body, _ = api("GET", "/api/qso?band=" + urllib.parse.quote("20m' OR '1'='1"))
    check("筛选注入无结果", st == 200 and json.loads(body)["total"] == 0, body[:80])
    st, body, _ = api("POST", "/api/qso", {"call": "BG1ABC'; DROP TABLE qso;--", "ts": "2026-12-01 10:00"})
    check("恶意呼号被拒", st == 400, st)
    st, body, _ = api("POST", "/api/qso", {"call": "BG1XSS", "ts": "2026-12-01 10:00", "name": "<img src=x onerror=alert(1)>", "comment": "<script>alert(1)</script>"})
    check("HTML 内容按文本保存", st == 201 and json.loads(body)["name"].startswith("<img"), st)

    # ---- 图片上传
    st, body, _ = api("POST", "/api/images?kind=sstv", rawbody=b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", headers={"Content-Type": "application/octet-stream"})
    check("拒绝 SVG", st == 400, st)
    st, body, _ = api("POST", "/api/images?kind=sstv", rawbody=b"<html><script>alert(1)</script></html>", headers={"Content-Type": "application/octet-stream"})
    check("拒绝 HTML 伪装", st == 400, st)
    png_head = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + (100).to_bytes(4, "big") + (100).to_bytes(4, "big") + b"\x08\x06\x00\x00\x00"
    st, body, _ = api("POST", "/api/images?kind=sstv", rawbody=png_head + b"<script>alert(1)</script>", headers={"Content-Type": "application/octet-stream"})
    check("拒绝不完整 PNG（多语言文件）", st == 400, st)
    st, body, _ = api("POST", "/api/images?kind=../../etc", rawbody=png_head + b"IEND\xaeB`\x82", headers={"Content-Type": "application/octet-stream"})
    check("非法 kind 被拒", st == 400, st)
    st, body, _ = api("POST", "/api/images?kind=sstv&title=" + urllib.parse.quote("<b>x</b>"), rawbody=png_head + b"\x00" * 20 + b"IEND\xaeB`\x82", headers={"Content-Type": "application/octet-stream"})
    check("合法 PNG 上传", st == 201, (st, body[:100]))
    if st == 201:
        iid = json.loads(body)["id"]
        st, body, hd = api("GET", f"/api/images/{iid}/file")
        check("图片返回严格 CSP + nosniff", "sandbox" in hd.get("Content-Security-Policy", "") and hd.get("X-Content-Type-Options") == "nosniff", hd)
        url = json.loads(api("GET", f"/api/images/{iid}")[1])["url"]
        check("没带版本号的图片地址不长期缓存", "no-cache" in hd.get("Cache-Control", "") and "immutable" not in hd.get("Cache-Control", ""), hd.get("Cache-Control"))
        st, body2, hd2 = api("GET", url)
        check("带版本号的图片地址可长期缓存（私有）", st == 200 and "?v=" in url and "immutable" in hd2.get("Cache-Control", "") and "private" in hd2.get("Cache-Control", ""), (url, hd2.get("Cache-Control")))
        st, _, hd3 = api("GET", url + "&download=1")
        check("下载不走长期缓存", st == 200 and "attachment" in hd3.get("Content-Disposition", "") and "immutable" not in hd3.get("Cache-Control", ""), hd3)
        api("DELETE", f"/api/images/{iid}")
    st, body, _ = api("GET", "/api/images/../../settings/file")
    check("图片路径穿越", st in (404,), st)

    # ---- cty 上传二进制
    st, body, _ = api("POST", "/api/cty", rawbody=b"\x00\x01\x02" * 100, headers={"Content-Type": "application/octet-stream"})
    check("cty 拒绝二进制", st == 400, st)

    # ---- 离线补传去重
    data = {"call": "JA1OFF", "ts": "2026-12-02 03:04", "band": "20m", "mode": "FT8", "client_id": "abcdef0123456789abcdef0123456789"}
    s1, b1, _ = api("POST", "/api/qso", data)
    s2, b2, _ = api("POST", "/api/qso", data)
    check("client_id 重复提交只保存一条", s1 == 201 and s2 == 200 and json.loads(b1)["id"] == json.loads(b2)["id"], (s1, s2))
    st, body, _ = api("POST", "/api/qso", dict(data, client_id="bad id!"))
    check("client_id 格式校验", st == 400, st)

    st, dbbytes, hd = api("GET", "/api/backup")
    check("数据库下载内容与长度", st == 200 and dbbytes.startswith(b"SQLite format 3\x00")
          and int(hd["Content-Length"]) == len(dbbytes))
    check("数据库下载安全响应头", hd.get("Content-Type") == "application/vnd.sqlite3"
          and hd.get("Cache-Control") == "no-store" and hd.get("X-Frame-Options") == "DENY"
          and hd.get("Content-Disposition", "").startswith('attachment; filename="qsolog-backup-'))
    # ---- 完整备份与恢复
    st, zbytes, hd = api("GET", "/api/backup?full=1")
    check("完整备份下载", st == 200 and zbytes[:2] == b"PK", (st, hd.get("Content-Type")))
    # The client can receive the last byte before the server closes the file.
    deadline = time.monotonic() + 3
    while True:
        pending = [n for n in os.listdir(os.path.join(DATA, "backups")) if n.startswith(".download-")]
        if not pending or time.monotonic() >= deadline:
            break
        time.sleep(.02)
    check("数据库和完整备份的下载快照已清理", not pending, pending)
    names = zipfile.ZipFile(io.BytesIO(zbytes)).namelist() if st == 200 else []
    check("备份内容", "qsolog.db" in names and "manifest.json" in names, names[:5])
    # 恶意 zip：路径穿越 + 不认识的文件
    evil = io.BytesIO()
    with zipfile.ZipFile(evil, "w") as z:
        z.writestr("qsolog.db", zipfile.ZipFile(io.BytesIO(zbytes)).read("qsolog.db"))
        z.writestr("../../../tmp/pwned.txt", "pwned")
        z.writestr("images/../../evil.png", "x")
        z.writestr("app/server.py", "print('pwned')")
    st, body, _ = api("POST", "/api/restore", rawbody=evil.getvalue(), headers={"Content-Type": "application/octet-stream"})
    data_dir = DATA
    check("恶意 zip：只恢复白名单文件", st == 200 and not os.path.exists("/tmp/pwned.txt") and (not data_dir or not os.path.exists(os.path.join(data_dir, "evil.png"))), (st, body[:120]))
    st, _, _ = api("GET", "/api/qso?limit=1")
    check("恢复后旧会话全部作废（需要重新登录）", st == 401, st)
    api("POST", "/api/login", {"password": PASSWORD})
    # 压缩炸弹
    bomb = io.BytesIO()
    with zipfile.ZipFile(bomb, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("qsolog.db", b"\x00" * (60 * 1024 * 1024))
    st, body, _ = api("POST", "/api/restore", rawbody=bomb.getvalue(), headers={"Content-Type": "application/octet-stream"})
    check("压缩炸弹被拒", st == 400, (st, body[:120]))
    # 不是数据库
    junk = io.BytesIO()
    with zipfile.ZipFile(junk, "w") as z:
        z.writestr("qsolog.db", b"not a database at all")
    st, body, _ = api("POST", "/api/restore", rawbody=junk.getvalue(), headers={"Content-Type": "application/octet-stream"})
    check("假数据库被拒", st == 400, (st, body[:120]))
    st, body, _ = api("POST", "/api/restore", rawbody=b"hello", headers={"Content-Type": "application/octet-stream"})
    check("非备份文件被拒", st == 400, st)
    # 正常恢复
    st, body, _ = api("POST", "/api/restore", rawbody=zbytes, headers={"Content-Type": "application/octet-stream"})
    check("正常恢复", st == 200 and json.loads(body)["ok"], (st, body[:160]))
    st, _, _ = api("POST", "/api/login", {"password": PASSWORD})
    check("恢复后可以用备份里的密码重新登录", st == 200, st)
    # 备份文件里不带登录会话
    import sqlite3 as _sq
    tmpdb = os.path.join(DATA, "chk.db")
    with zipfile.ZipFile(io.BytesIO(zbytes)) as z, open(tmpdb, "wb") as f:
        f.write(z.read("qsolog.db"))
    from contextlib import closing
    with closing(_sq.connect(tmpdb)) as snapshot:
        n = snapshot.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
    check("备份文件里没有登录会话", n == 0, n)
    os.remove(tmpdb)

    # ---- 本轮加固
    st, _, _ = raw("POST", "/api/login", b"{}", {"Content-Type": "application/json", "X-Requested-With": "QSOLog", "Content-Length": "-1"})
    check("负数 Content-Length 被拒", st == 400, st)
    st, _, _ = raw("POST", "/api/login", json.dumps({"password": "x" * 40000}), {"Content-Type": "application/json", "X-Requested-With": "QSOLog"})
    check("未登录接口拒绝大请求体", st == 413, st)
    st, _, _ = api("PUT", "/api/settings", rawbody=b"[1,2,3]")
    check("JSON 必须是对象", st == 400, st)
    st, body, _ = api("POST", "/api/linkage/test/cat", {"type": "rigctld", "host": "8.8.8.8", "port": 4532})
    check("电台联动不能连接公网地址", st == 502 and "内网" in json.loads(body)["error"], body[:160])
    import socket as _so
    srv = _so.socket(); srv.bind(("127.0.0.1", 0)); srv.listen(1); port = srv.getsockname()[1]
    def banner():
        c, _ = srv.accept(); c.sendall(b"SSH-2.0-OpenSSH_9.6 secret-banner\r\n"); c.close()
    import threading as _th
    _th.Thread(target=banner, daemon=True).start()
    st, body, _ = api("POST", "/api/linkage/test/cat", {"type": "rigctld", "host": "127.0.0.1", "port": port})
    check("电台联动出错时不回显对方返回的数据", st == 502 and b"secret-banner" not in body and b"OpenSSH" not in body, body[:200])
    srv.close()
    # 改密码猜原密码也会被限流
    got = 0
    for i in range(7):
        st, _, _ = api("POST", "/api/password", {"old": "wrong-%d" % i, "new": "whatever123"})
        if st == 429:
            got = i
            break
    check("改密码时猜原密码会被限流", got and got <= 6, got)
    # 同一来源的连接数有上限
    socks, refused = [], 0
    for _ in range(50):
        s2 = _so.create_connection((B, PORT), timeout=2)
        socks.append(s2)
    time.sleep(0.3)
    for s2 in socks:
        try:
            s2.settimeout(0.2)
            if s2.recv(64).startswith(b"HTTP/1.1 503"):
                refused += 1
        except (_so.timeout, OSError):
            pass
    for s2 in socks:
        s2.close()
    check("同一来源连接数超限时回 503（可重试）", refused >= 10, refused)
    time.sleep(0.5)

    # ---- 登录限流（全局）
    c = http.cookiejar.CookieJar()
    # ---- 主呼号：首次 / 重复 / 历史按主呼号判断
    for c in ("BG7BAS/QRP", "B3/BG7BAS"):
        st, _, _ = api("POST", "/api/qso", {"call": c, "ts": "2025-03-01 01:00" if "QRP" in c else "2025-03-01 02:00", "freq": "14.060", "mode": "CW"})
    st, body, _ = api("GET", "/api/lookup?call=BG7BAS")
    d = json.loads(body) if st == 200 else {}
    check("主呼号：不带附加的呼号也查到两条", d.get("count") == 2 and set(d.get("variants", [])) == {"BG7BAS/QRP", "B3/BG7BAS"}, body[:200])
    st, body, _ = api("GET", "/api/lookup?call=VR2/BG7BAS/P")
    d = json.loads(body) if st == 200 else {}
    check("主呼号：前后都带附加也算同一电台", d.get("count") == 2 and d.get("parts", {}).get("base") == "BG7BAS" and d.get("country") == "中国香港", body[:200])
    check("主呼号：外地的位置不带到别的写法", not d.get("latest", {}).get("province"))
    st, body, _ = api("GET", "/api/qso?q=BG7BAS")
    ids = [x["id"] for x in json.loads(body)["items"]]
    api("POST", "/api/qsobatch", {"ids": ids, "action": "delete"})

    # ---- 太阳与传播：连不上外网时快速返回，并在 5 分钟内不再反复尝试
    st, _, _ = api("PUT", "/api/solar", {"enabled": True})
    t0 = time.time()
    st, body, _ = api("GET", "/api/solar")
    d = json.loads(body) if st == 200 else {}
    check("太阳数据：取不到时返回原因", st == 200 and d.get("enabled") and d.get("error") and d.get("offline"), body[:160])
    t1 = time.time()
    st, body, _ = api("GET", "/api/solar")
    d = json.loads(body) if st == 200 else {}
    check("太阳数据：失败后短时间内不再重试", st == 200 and d.get("offline") and time.time() - t1 < 1.0, f"{time.time() - t1:.2f}s")
    api("PUT", "/api/solar", {"enabled": False})

    # ---- 批量操作与补我方网格
    adi = ("<EOH>\n<CALL:6>DL1BAT<QSO_DATE:8>20240601<TIME_ON:4>1205<BAND:3>20m<FREQ:6>14.074<MODE:3>FT8<GRIDSQUARE:4>JO62<EOR>\n"
           "<CALL:6>VK2BAT<QSO_DATE:8>20240715<TIME_ON:4>0930<BAND:3>15m<FREQ:6>21.025<MODE:2>CW<GRIDSQUARE:4>QF56<EOR>\n").encode()
    st, body, _ = api("POST", "/api/import?skip_dupes=1&fill_my=1", rawbody=adi, headers={"Content-Type": "application/octet-stream"})
    d = json.loads(body) if st == 200 else {}
    check("导入：没有本台网格时不补", st == 200 and d.get("added") == 2 and d.get("filled_my") == 0, body[:160])
    st, body, _ = api("POST", "/api/fillmy", {})
    check("补我方网格：没设本台网格时提示", st == 400 and "网格" in json.loads(body)["error"], body[:120])
    st, body, _ = api("GET", "/api/settings")
    cur = json.loads(body)
    st, _, _ = api("PUT", "/api/settings", {"addresses": [{"id": "h1", "name": "家", "home": True, "province": "北京市", "district": "海淀区", "grid": "OM89ev"}],
                                           "profiles": [dict((cur.get("profiles") or [{}])[0], id=((cur.get("profiles") or [{}])[0].get("id") or "p1"), type="fixed", address="h1")]})
    check("设置本台网格", st == 200)
    st, body, _ = api("GET", "/api/stats")
    check("统计：缺少我方网格的数量", st == 200 and json.loads(body).get("no_my_grid", 0) >= 2, body[:80])
    st, body, _ = api("POST", "/api/fillmy", {})
    d = json.loads(body) if st == 200 else {}
    check("补我方网格：补上并算出距离", st == 200 and d.get("changed", 0) >= 2 and d.get("grid") == "OM89ev", body[:120])
    st, body, _ = api("GET", "/api/qso?q=DL1BAT")
    q = json.loads(body)["items"][0]
    check("补我方网格：网格、台址与距离", q["my_grid"] == "OM89ev" and q["my_province"] == "北京市" and q["distance"] and 7000 < q["distance"] < 8000, q)
    st, body, _ = api("POST", "/api/import?skip_dupes=0&fill_my=1", rawbody=adi.replace(b"DL1BAT", b"DL2BAT").replace(b"VK2BAT", b"VK3BAT"),
                      headers={"Content-Type": "application/octet-stream"})
    check("导入：用本台网格补上", st == 200 and json.loads(body).get("filled_my") == 2, body[:160])
    st, body, _ = api("GET", "/api/qso?q=BAT&ids_only=1")
    ids = json.loads(body).get("ids", []) if st == 200 else []
    check("按筛选取出全部编号", len(ids) == 4, body[:120])
    st, body, _ = api("POST", "/api/qsobatch", {"ids": ids, "action": "set", "set": {"qsl_sent": "Y", "lotw_sent": "Y"}})
    check("批量修改 QSL 与 LoTW 状态", st == 200 and json.loads(body)["changed"] == 4, body[:80])
    st, body, _ = api("GET", "/api/qso?q=BAT")
    check("批量修改已生效", all(x["qsl_sent"] == "Y" and x["lotw_sent"] == "Y" for x in json.loads(body)["items"]))
    for bad, why in (({"ids": ids, "action": "set", "set": {"call": "X"}}, "不能改呼号"),
                     ({"ids": ids, "action": "set", "set": {"qsl_sent": "Z"}}, "非法值"),
                     ({"ids": ["1"], "action": "set", "set": {"qsl_sent": "Y"}}, "编号不是整数"),
                     ({"ids": [], "action": "delete"}, "没选记录"),
                     ({"ids": ids, "action": "drop"}, "未知操作")):
        st, _, _ = api("POST", "/api/qsobatch", bad)
        check("批量操作拒绝：" + why, st == 400, st)
    st, body, hd = api("POST", "/api/qsobatch", {"ids": ids[:2], "action": "export"})
    check("导出所选为 ADIF", st == 200 and body.count(b"<EOR>") == 2 and "selected" in hd.get("Content-Disposition", ""), body[:80])
    for bad, why in (({"ids": [2 ** 63], "action": "set", "set": {"qsl_sent": "Y"}}, "超大编号"),
                     ({"ids": [True], "action": "delete"}, "布尔值当编号"),
                     ({"ids": list(range(1, 5002)), "action": "set", "set": {"qsl_sent": "Y"}}, "超过 5000 条"),
                     ({"ids": ids, "action": "set", "set": {"qsl_sent": ["Y"]}}, "值不是字符串"),
                     ({"ids": ids, "action": "set", "set": {"qsl_sent=1,call": "Y"}}, "字段名注入")):
        st, _, _ = api("POST", "/api/qsobatch", bad)
        check("批量操作拒绝：" + why, st == 400, st)
    st, body, _ = api("POST", "/api/qsobatch", {"ids": list(range(1, 1300)), "action": "set", "set": {"eqsl_sent": "N"}})
    check("批量修改：超过 500 个编号分批处理", st == 200, body[:80])
    before = set(os.listdir(os.path.join(DATA, "backups"))) if os.path.isdir(os.path.join(DATA, "backups")) else set()
    st, body, _ = api("POST", "/api/qsobatch", {"ids": ids, "action": "delete"})
    check("批量删除", st == 200 and json.loads(body)["changed"] == 4, body[:80])
    after = set(os.listdir(os.path.join(DATA, "backups")))
    check("批量删除前自动备份", any(n.startswith("qsolog-before-batch-delete-") for n in after - before), sorted(after - before))
    st, body, _ = api("GET", "/api/qso?q=BAT")
    check("批量删除后查不到", json.loads(body)["total"] == 0)

    # ---- 国际信标守听、中继点名
    st1, body, _ = api("POST", "/api/qso", {"call": "JA2IGY", "ts": "2026-11-06 10:00", "freq": "14.100", "mode": "CW", "qso_type": "SWL", "rst_sent": "559", "comment": "NCDXF/IARU 信标"})
    st2, _, _ = api("POST", "/api/qso", {"call": "4X6TU/B", "ts": "2026-11-06 10:01", "freq": "28.200", "mode": "CW", "qso_type": "SWL", "rst_sent": "339"})
    api("POST", "/api/qso", {"call": "VR2B", "ts": "2026-11-06 10:02", "freq": "21.150", "mode": "CW", "rst_sent": "599", "rst_rcvd": "599"})   # 不是守听：不算
    st, body, _ = api("GET", "/api/beacons")
    h = {(x["call"], x["band"]) for x in json.loads(body).get("heard", [])} if st == 200 else set()
    check("信标：守听记录按信标与波段汇总（带 /B 也认得）", st == 200 and st1 == 201 and st2 == 201 and h == {("JA2IGY", "20m"), ("4X6TU", "10m")}, body[:200])
    net = "测试周三晚点名"
    for c, t in (("BA1NET", "2026-11-07 12:00"), ("BG1NET", "2026-11-07 12:03"), ("BD1NET", "2026-11-07 12:05")):
        api("POST", "/api/qso", {"call": c, "ts": t, "freq": "430.460", "freq_rx": "439.460", "mode": "FM", "via": "RPT", "rpt_name": "BR1XX 测试", "net": net, "rst_sent": "59", "rst_rcvd": "59"})
    api("POST", "/api/qso", {"call": "BA1NET", "ts": "2026-10-31 12:00", "freq": "430.460", "freq_rx": "439.460", "mode": "FM", "via": "RPT", "rpt_name": "BR1XX 测试", "net": net, "rst_sent": "59", "rst_rcvd": "59"})
    q = urllib.parse.quote(net)
    st, body, _ = api("GET", f"/api/net?name={q}&since=2026-11-07+00:00:00&call=BG1NET")
    d = json.loads(body) if st == 200 else {}
    check("点名：本场名单按时间排序、只算本场、能查出已报到", st == 200 and [x["call"] for x in d.get("checkins", [])] == ["BA1NET", "BG1NET", "BD1NET"] and d.get("dupe") is True, body[:200])
    st, body, _ = api("GET", f"/api/net?name={q}&since=2026-11-07+00:00:00&call=BH1NEW")
    check("点名：没报到过的不算重复；列出参加过的点名", st == 200 and json.loads(body).get("dupe") is False and any(x["name"] == net and x["n"] == 4 for x in json.loads(body)["nets"]), body[:200])
    st, body, _ = api("GET", f"/api/qso?net={q}")
    check("点名：日志可按点名名称筛选", st == 200 and json.loads(body).get("total", len(json.loads(body)["items"])) == 4, body[:120])
    st, body, _ = api("GET", f"/api/export?format=adi&net={q}")
    check("点名：导出 ADIF 带点名名称", st == 200 and b"APP_QSOLOG_NET" in body and net.encode() in body, body[:200])
    st, body, _ = api("GET", "/api/net?name=x&since=1%27%20OR%201=1")
    check("点名：非法的时间参数被忽略，不出错", st == 200, body[:120])

    # ---- 中继目录
    st, body, _ = api("GET", "/api/repeaters")
    d = json.loads(body) if st == 200 else {}
    check("中继目录：内置数据", st == 200 and len(d["builtin"]["items"]) >= 30 and not d["imported"]["items"], body[:120])
    csv_text = "呼号,下行,上行,亚音\nBR9ABC,439.5,434.5,88.5\n"
    st, body, _ = api("POST", "/api/repeaters/import", {"text": csv_text, "name": "测试"})
    d = json.loads(body) if st == 200 else {}
    check("中继目录：导入 CSV", st == 200 and d.get("added") == 1 and d["imported"]["items"][0]["freq"] == "434.500", body[:200])
    st, body, _ = api("POST", "/api/repeaters/import", {"text": "x,y\n1,2\n"})
    check("中继目录：认不出的文件返回说明", st == 400 and "表头" in json.loads(body)["error"], body[:120])
    st, body, _ = api("POST", "/api/repeaters/import", {"text": "<script>alert(1)</script>"})
    check("中继目录：非 CSV 拒绝", st == 400, body[:120])
    st, body, _ = api("DELETE", "/api/repeaters/import")
    check("中继目录：清空导入", st == 200 and not json.loads(body)["imported"]["items"], body[:120])
    fails = 0
    for i in range(8):
        st, _, _ = raw("POST", "/api/login", json.dumps({"password": "wrong-%d" % i}), {"Content-Type": "application/json", "X-Requested-With": "QSOLog"})
        if st == 429:
            fails = i
            break
    check("同一 IP 连续输错被锁定", fails and fails <= 6, fails)
    # ---- 模拟断电：强制结束进程，重启后应检测到异常关机并做完整检查
    proc.kill()
    proc.wait()
    check("强制结束后运行标记仍在", os.path.exists(os.path.join(DATA, ".qsolog-running")))
    # Windows terminate() is a hard kill. Use an isolated Ctrl+C simulation
    # for the restarted process only. POSIX still receives an external SIGTERM.
    windows = os.name == "nt"
    entry = os.path.join(ROOT, "tests", "windows_interrupt.py") if windows else os.path.join(ROOT, "app", "server.py")
    proc = subprocess.Popen([sys.executable, entry], env=env,
                            stdin=subprocess.PIPE if windows else None,
                            stdout=subprocess.DEVNULL, stderr=ERRLOG)
    if wait_up():
        api("POST", "/api/login", {"password": PASSWORD})
        st, body, _ = api("GET", "/api/about")
        p = json.loads(body).get("power", {}) if st == 200 else {}
        check("断电后重启：检测到异常关机", p.get("unclean") is not None, (st, body[:160]))
        check("断电后重启：完整检查通过", (p.get("check") or {}).get("kind") == "full" and p["check"]["ok"], p.get("check"))
        st, body, _ = api("GET", "/api/qso?limit=500")
        check("断电后重启：记录都在", st == 200 and json.loads(body)["total"] >= 2, body[:120])
        marker = os.path.join(DATA, ".qsolog-running")
        running = proc.poll() is None and os.path.isfile(marker)
        if windows:
            proc.stdin.write(b"Q")
            proc.stdin.close()
        else:
            proc.terminate()
        code = proc.wait(10)
        check("正常关机后删除运行标记", running and code == 0 and not os.path.exists(marker),
              {"running": running, "exit": code, "marker": os.path.exists(marker)})
    else:
        check("断电后重启", False, "服务器没有重新启动")

    print("\n%d / %d 通过" % (sum(1 for _, ok in results if ok), len(results)))
    return 0 if all(ok for _, ok in results) else 1


if __name__ == "__main__":
    try:
        code = main()
    finally:
        proc.terminate()
        try:
            proc.wait(5)
        except subprocess.TimeoutExpired:
            proc.kill()
        ERRLOG.close()
        shutil.rmtree(DATA, ignore_errors=True)
    sys.exit(code)
