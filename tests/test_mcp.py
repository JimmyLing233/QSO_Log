"""MCP 接口测试：密钥管理、Streamable HTTP、旧版 SSE、全部工具、权限与安全。

自己在临时目录里启动服务器，测完即删。用法：python3 tests/test_mcp.py
"""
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
from contextlib import closing
import threading
import time
import urllib.error
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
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
DATA = tempfile.mkdtemp(prefix="qsolog-mcp-")
env = dict(os.environ, DATA_DIR=DATA, PORT=str(PORT), HOST=B, WSJTX_PORT="0", ADMIN_PASSWORD="testpass123")
proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "app", "server.py")], env=env,
                        stdout=subprocess.DEVNULL, stderr=tempfile.TemporaryFile())
cj = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(cj))


def api(method, path, body=None):
    req = urllib.request.Request(f"http://{B}:{PORT}" + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"X-Requested-With": "QSOLog", "Content-Type": "application/json"})
    try:
        with op.open(req) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def mcp(key, payload, headers=None, path="/mcp"):
    c = http.client.HTTPConnection(B, PORT, timeout=20)
    h = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    if key:
        h["Authorization"] = "Bearer " + key
    h.update(headers or {})
    c.request("POST", path, body=json.dumps(payload), headers=h)
    r = c.getresponse()
    body = r.read()
    try:
        return r.status, json.loads(body) if body else None
    except ValueError:
        return r.status, body


_id = [0]


def call(key, method, params=None):
    _id[0] += 1
    st, body = mcp(key, {"jsonrpc": "2.0", "id": _id[0], "method": method, "params": params or {}})
    return st, body


def tool(key, name, args=None):
    st, body = call(key, "tools/call", {"name": name, "arguments": args or {}})
    res = (body or {}).get("result", {})
    data = res.get("structuredContent")
    if data is None and res.get("content"):
        try:
            data = json.loads(res["content"][0]["text"])
        except ValueError:
            data = res["content"][0]["text"]
    return st, res.get("isError", False), data


def main():
    for _ in range(100):
        try:
            if urllib.request.urlopen(f"http://{B}:{PORT}/api/state").status == 200:
                break
        except OSError:
            time.sleep(0.1)
    st, _ = api("POST", "/api/login", {"password": "testpass123"})
    check("登录", st == 200, st)
    api("PUT", "/api/settings", {"me": {"call": "BG1TST", "name": "测试", "calls": [], "license": {"class": "B", "number": "B-SECRET-123", "version": "new"}},
                                 "addresses": [{"name": "家", "home": True, "grid": "OM89", "province": "北京市"}]})

    # ---- 密钥管理
    st, r = api("POST", "/api/mcp/keys", {"name": "只读测试", "scope": "read", "days": 30})
    check("生成只读密钥", st == 201 and r["key"].startswith("qsolog_") and r["scope"] == "read", r)
    rkey = r["key"]
    st, r = api("POST", "/api/mcp/keys", {"name": "读写测试", "scope": "write", "days": 0})
    wkey, wid = r["key"], r["id"]
    check("生成读写密钥（永不过期）", st == 201 and r["expires"] == 0, r)
    st, r = api("POST", "/api/mcp/keys", {"name": "x", "scope": "admin", "days": 30})
    check("非法权限被拒", st == 400, st)
    st, r = api("GET", "/api/mcp")
    check("列表不返回密钥原文", st == 200 and len(r["keys"]) == 2 and all("key" not in k for k in r["keys"]) and len(r["tools"]) == 14, r)
    c = http.client.HTTPConnection(B, PORT)
    c.request("GET", "/api/mcp")
    check("密钥管理需要登录", c.getresponse().status == 401)

    # ---- 认证
    st, _ = call(None, "initialize")
    check("没有密钥被拒（401）", st == 401, st)
    st, _ = call("qsolog_wrong", "initialize")
    check("错误密钥被拒（401）", st == 401, st)
    st, _ = mcp(rkey, {"jsonrpc": "2.0", "id": 1, "method": "ping"}, headers={"Origin": "http://evil.example"})
    check("跨站 Origin 被拒", st == 403, st)

    # ---- 握手
    st, r = call(rkey, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
    res = (r or {}).get("result", {})
    check("initialize", st == 200 and res.get("protocolVersion") == "2025-06-18" and "tools" in res.get("capabilities", {}), r)
    st, r = call(rkey, "initialize", {"protocolVersion": "2099-01-01"})
    check("不认识的协议版本时回最新版本", r["result"]["protocolVersion"] == "2025-06-18", r)
    st, body = mcp(rkey, {"jsonrpc": "2.0", "method": "notifications/initialized"})
    check("通知返回 202", st == 202, st)
    st, r = call(rkey, "tools/list")
    names = [t["name"] for t in r["result"]["tools"]]
    check("只读密钥只看到查询工具", "add_qso" not in names and "search_qsos" in names and "find_repeater" in names and len(names) == 11, names)
    st, r = call(wkey, "tools/list")
    check("读写密钥看到全部 14 个工具", len(r["result"]["tools"]) == 14, len(r["result"]["tools"]))
    st, r = mcp(rkey, [{"jsonrpc": "2.0", "id": 91, "method": "ping"}, {"jsonrpc": "2.0", "id": 92, "method": "tools/list"}])
    check("批量请求", st == 200 and isinstance(r, list) and len(r) == 2, r)
    st, r = call(rkey, "no/such")
    check("未知方法返回 -32601", r["error"]["code"] == -32601, r)
    c = http.client.HTTPConnection(B, PORT)
    c.request("POST", "/mcp", body=b"{bad json", headers={"Authorization": "Bearer " + rkey, "Content-Type": "application/json"})
    rr = c.getresponse()
    check("JSON 解析错误返回 -32700", json.loads(rr.read())["error"]["code"] == -32700)
    c = http.client.HTTPConnection(B, PORT)
    c.request("GET", "/mcp", headers={"Authorization": "Bearer " + rkey})
    check("GET /mcp 返回 405", c.getresponse().status == 405)

    # ---- 写入（读写密钥）
    st, err, d = tool(rkey, "add_qso", {"call": "JA1MCP", "freq": 14.074, "mode": "FT8"})
    check("只读密钥不能新增", err, d)
    st, err, d = tool(wkey, "add_qso", {"call": "JA1MCP", "ts": "2026-11-20 03:04", "freq": 14.074, "mode": "FT8", "power": 50,
                                         "rst_sent": "-10", "rst_rcvd": "-12", "comment": "MCP 测试"})
    check("新增通联", not err and d["saved"]["call"] == "JA1MCP" and d["saved"]["band"] == "20m" and d["first_contact"], d)
    qid = d["saved"]["id"] if not err else 0
    st, err, d = tool(wkey, "add_qso", {"call": "BG7MCP", "freq": 145.5, "mode": "FM", "power": 5})
    check("中国呼号自动识别省份", not err and d["saved"].get("province") == "广东省", d)
    st, err, d = tool(wkey, "add_qso", {"call": "not a call!"})
    check("非法呼号被拒（与网页同样的校验）", err, d)
    st, err, d = tool(wkey, "add_qso", {"call": "JA1MCP", "freq": 7.074, "mode": "FT8"})
    check("再次联络时提示以前的次数", not err and d["previous_qsos_with_this_call"] == 1 and not d["first_contact"], d)
    st, err, d = tool(wkey, "update_qso", {"id": qid, "comment": "已改"})
    check("修改记录只改给出的字段", not err and d["updated"].get("comment") == "已改" and d["updated"]["call"] == "JA1MCP", d)

    # ---- 查询
    st, err, d = tool(rkey, "search_qsos", {"q": "JA1MCP"})
    check("搜索", not err and d["total"] == 2, d)
    st, err, d = tool(rkey, "get_qso", {"id": qid})
    check("查看一条", not err and d["call"] == "JA1MCP" and d["comment"] == "已改", d)
    st, err, d = tool(rkey, "get_qso", {"id": 999999})
    check("不存在的记录返回错误", err, d)
    st, err, d = tool(rkey, "lookup_call", {"call": "JA1MCP"})
    check("查询呼号", not err and d["country"] == "日本" and d["count"] == 2, d)
    st, err, d = tool(rkey, "log_stats")
    check("统计", not err and d["total"] >= 3, d)
    st, err, d = tool(rkey, "award_progress")
    check("奖状进度", not err and d["china_provinces"]["worked"] >= 1 and "北京" in d["china_provinces"]["not_worked"], d)
    st, err, d = tool(rkey, "station_info")
    txt = json.dumps(d, ensure_ascii=False)
    check("台站信息（不含证件编号）", not err and d["call"] == "BG1TST" and "B-SECRET-123" not in txt, d)
    st, err, d = tool(rkey, "check_power", {"freq": 14.2, "power": 50})
    check("功率合规检查：B 类短波 50W 超限", not err and d["ok"] is False and d["issue"], d)
    st, err, d = tool(rkey, "check_power", {"freq": 14.2, "power": 10})
    check("功率合规检查：10W 合规", not err and d["ok"] is True, d)
    st, err, d = tool(rkey, "grid_distance", {"to": "PM95"})
    check("网格距离与方位", not err and 1900 < d["distance_km"] < 2100 and 60 < d["bearing_deg"] < 110, d)
    st, err, d = tool(rkey, "find_repeater", {"q": "BR1BJ"})
    check("查找中继台（内置目录）", not err and d["count"] >= 1 and d["items"][0]["call"] == "BR1BJ" and d["items"][0]["freq_rx"], d)
    st, err, d = tool(rkey, "solar_conditions")
    check("太阳指数未开启时说明原因", err and "开启" in str(d), d)
    st, err, d = tool(rkey, "export_adif", {"from": "2026-11-01", "to": "2026-11-30"})
    check("导出 ADIF", not err and d["count"] >= 1 and "<CALL:6>JA1MCP" in d["adif"], d)

    # ---- 删除
    st, err, d = tool(rkey, "delete_qso", {"id": qid})
    check("只读密钥不能删除", err, d)
    st, err, d = tool(wkey, "delete_qso", {"id": qid})
    check("删除记录", not err and d["deleted"]["id"] == qid, d)

    # ---- 旧版 SSE
    events = []
    sock = socket.create_connection((B, PORT), timeout=10)
    sock.sendall(f"GET /mcp/sse HTTP/1.1\r\nHost: {B}:{PORT}\r\nAuthorization: Bearer {rkey}\r\nAccept: text/event-stream\r\n\r\n".encode())
    buf = b""
    deadline = time.time() + 5
    while b"endpoint" not in buf and time.time() < deadline:
        buf += sock.recv(4096)
    ep = buf.split(b"data: ", 1)[1].split(b"\n", 1)[0].decode().strip() if b"data: " in buf else ""
    check("SSE 返回消息地址", ep.startswith("/mcp/messages?sessionId="), buf[:200])
    st, _ = mcp(rkey, {"jsonrpc": "2.0", "id": 7, "method": "tools/list"}, path=ep)
    check("SSE 消息接口返回 202", st == 202, st)
    deadline = time.time() + 5
    while b'"id": 7' not in buf and time.time() < deadline:
        buf += sock.recv(65536)
    check("SSE 通道收到回复", b"event: message" in buf and b'"id": 7' in buf and b"search_qsos" in buf, buf[-200:])
    st, _ = mcp(wkey, {"jsonrpc": "2.0", "id": 8, "method": "ping"}, path=ep)
    check("别的密钥不能借用 SSE 会话", st == 404, st)
    sock.close()

    # ---- 吊销、备份
    st, _ = api("DELETE", f"/api/mcp/keys/{wid}")
    check("吊销密钥", st == 200, st)
    st, _ = call(wkey, "ping")
    check("吊销后立即失效", st == 401, st)
    req = urllib.request.Request(f"http://{B}:{PORT}/api/backup?full=1", headers={"X-Requested-With": "QSOLog"})
    zbytes = op.open(req).read()
    import sqlite3
    tmp = os.path.join(DATA, "chk.db")
    with zipfile.ZipFile(io.BytesIO(zbytes)) as z, open(tmp, "wb") as f:
        f.write(z.read("qsolog.db"))
    with closing(sqlite3.connect(tmp)) as snapshot:
        n = snapshot.execute("SELECT COUNT(*) FROM mcp_keys").fetchone()[0]
    check("备份里不含 MCP 密钥", n == 0, n)
    # 连续用错密钥会被限流
    blocked = False
    for i in range(8):
        st, _ = call("qsolog_guess%d" % i, "ping")
        if st == 429:
            blocked = True
            break
    check("连续用错密钥会被限流", blocked)

    print("\n%d / %d 通过" % (sum(results), len(results)))
    return 0 if all(results) else 1


if __name__ == "__main__":
    try:
        code = main()
    finally:
        proc.terminate()
        try:
            proc.wait(5)
        except subprocess.TimeoutExpired:
            proc.kill()
        shutil.rmtree(DATA, ignore_errors=True)
    sys.exit(code)
