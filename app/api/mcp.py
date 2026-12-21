import mcp as M
import json
import queue
import secrets
import time
import urllib.parse
from config import APP_VERSION, JSON_MAX, log
from core.database import connect
from core.errors import ApiError
from security.auth import LIMITER, token_hash
from services.mcp_keys import (
    MCP_EXPIRY_DAYS,
    MCP_KEY_PREFIX,
    MCP_MAX_KEYS,
    MCP_SSE,
    MCP_SSE_LOCK,
    MCP_SSE_MAX,
    mcp_auth,
    mcp_key_alive,
    mcp_key_public,
)
from services.validation import clean_text


class McpAPI:
    # ---- MCP 传输层 ---------------------------------------------------------
    def handle_mcp(self, method, path, params):
        # 防 DNS 重绑定：浏览器发来的请求带 Origin，必须与本站一致
        origin = self.headers.get("Origin")
        if origin:
            host = urllib.parse.urlsplit(origin).netloc
            expected = self.headers.get("X-Forwarded-Host") if self.via_proxy() else None
            if host not in {self.headers.get("Host", ""), expected}:
                raise ApiError(403, "跨站请求被拒绝")
        ip = self.client_ip()
        limit_key = "mcp:" + ip
        wait = LIMITER.blocked(limit_key)
        if wait:
            raise ApiError(429, f"密钥错误次数过多，请 {wait // 60 + 1} 分钟后再试")
        auth = self.headers.get("Authorization", "")
        token = auth[7:].strip() if auth[:7].lower() == "bearer " else ""
        key = mcp_auth(token, ip)
        if not key:
            if token:
                LIMITER.fail(limit_key)
            self.close_connection = True
            return self.send(401, json.dumps({"error": "MCP 密钥无效、已过期或已吊销"}, ensure_ascii=False).encode(),
                             headers={"WWW-Authenticate": 'Bearer realm="qso-log"'})
        LIMITER.reset(limit_key)
        if path == "/mcp":
            if method != "POST":
                return self.send(405, b'{"error": "Method not allowed"}', headers={"Allow": "POST"})
            replies = self.mcp_process(key)
            if replies is None:
                return self.send(202, b"")
            return self.json(200, replies)
        if path == "/mcp/sse" and method == "GET":
            return self.mcp_sse(key)
        if path == "/mcp/messages" and method == "POST":
            sid = params.get("sessionId", "")
            with MCP_SSE_LOCK:
                sess = MCP_SSE.get(sid)
            if not sess or sess["key"] != key["id"]:
                raise ApiError(404, "SSE 会话不存在或已结束")
            replies = self.mcp_process(key)
            for r in (replies if isinstance(replies, list) else [replies] if replies else []):
                try:
                    sess["q"].put_nowait(r)
                except queue.Full:
                    pass
            return self.send(202, b"Accepted", "text/plain; charset=utf-8")
        raise ApiError(404, "Not found")

    def mcp_process(self, key):
        """读取并处理一条或一批 JSON-RPC 消息；全是通知时返回 None。"""
        try:
            body = json.loads(self.read_body(JSON_MAX) or b"null")
        except (ValueError, RecursionError):
            return {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        from api.mcp_tools import mcp_call_tool
        call = lambda name, args: mcp_call_tool(name, args, key)  # noqa: E731
        if isinstance(body, list):
            if not body or len(body) > 50:
                return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
            out = [r for r in (M.handle(m, key["scope"], call, APP_VERSION) for m in body) if r is not None]
            return out or None
        return M.handle(body, key["scope"], call, APP_VERSION)

    def mcp_sse(self, key):
        with MCP_SSE_LOCK:
            if len(MCP_SSE) >= MCP_SSE_MAX:
                raise ApiError(503, "SSE 连接过多，请稍后再试")
            sid = secrets.token_hex(16)
            q = queue.Queue(maxsize=200)
            MCP_SSE[sid] = {"q": q, "key": key["id"]}
        self.close_connection = True
        try:
            self.send_response(200)
            for k, v in (("Content-Type", "text/event-stream; charset=utf-8"), ("Cache-Control", "no-store"),
                         ("X-Accel-Buffering", "no"), ("X-Content-Type-Options", "nosniff"), ("Connection", "close")):
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(f"event: endpoint\ndata: /mcp/messages?sessionId={sid}\n\n".encode())
            self.wfile.flush()
            idle = 0
            while True:
                try:
                    msg = q.get(timeout=15)
                    self.wfile.write(("event: message\ndata: " + json.dumps(msg, ensure_ascii=False) + "\n\n").encode())
                except queue.Empty:
                    idle += 1
                    if not mcp_key_alive(key["id"]):
                        break
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except OSError:
            pass
        finally:
            with MCP_SSE_LOCK:
                MCP_SSE.pop(sid, None)

    # ---- MCP 密钥管理（网页） -------------------------------------------------
    def api_get_mcp(self, route, params):
        with connect() as conn:
            rows = conn.execute("SELECT * FROM mcp_keys ORDER BY id DESC").fetchall()
        self.json(200, {"keys": [mcp_key_public(r) for r in rows], "tools": M.tool_catalog(),
                        "max_keys": MCP_MAX_KEYS, "expiry_days": list(MCP_EXPIRY_DAYS)})

    def api_post_mcp(self, route, params):
        if route != "mcp/keys":
            raise ApiError(404, "Not found")
        data = self.read_json()
        name = clean_text(data.get("name"), 40) or "MCP 密钥"
        scope = data.get("scope")
        if scope not in ("read", "write"):
            raise ApiError(400, "权限只能是只读或读写")
        try:
            days = int(data.get("days", 90))
        except (TypeError, ValueError):
            raise ApiError(400, "有效期格式不正确") from None
        if days not in MCP_EXPIRY_DAYS:
            raise ApiError(400, "有效期只能是 30 天、90 天、1 年或永不过期")
        token = MCP_KEY_PREFIX + secrets.token_urlsafe(32)
        now = time.time()
        with connect() as conn:
            if conn.execute("SELECT COUNT(*) FROM mcp_keys").fetchone()[0] >= MCP_MAX_KEYS:
                raise ApiError(400, f"最多 {MCP_MAX_KEYS} 个密钥，请先吊销不用的")
            cur = conn.execute("INSERT INTO mcp_keys(name, prefix, key_hash, scope, created, expires) VALUES(?,?,?,?,?,?)",
                               (name, token[:len(MCP_KEY_PREFIX) + 6], token_hash(token), scope, now, now + days * 86400 if days else 0))
            row = conn.execute("SELECT * FROM mcp_keys WHERE id=?", (cur.lastrowid,)).fetchone()
        log.info("新建 MCP 密钥：%s（%s）", name, "读写" if scope == "write" else "只读")
        self.json(201, dict(mcp_key_public(row), key=token))

    def api_delete_mcp(self, route, params):
        parts = route.split("/")
        if len(parts) != 3 or parts[1] != "keys":
            raise ApiError(404, "Not found")
        with connect() as conn:
            row = conn.execute("SELECT name FROM mcp_keys WHERE id=?", (self.int_id(parts[2]),)).fetchone()
            if not row:
                raise ApiError(404, "密钥不存在")
            conn.execute("DELETE FROM mcp_keys WHERE id=?", (self.int_id(parts[2]),))
        log.info("吊销 MCP 密钥：%s", row["name"])
        self.json(200, {"ok": True})
