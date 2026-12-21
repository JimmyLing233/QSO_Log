#!/usr/bin/env python3
"""QSO Log — 轻量、自行部署的业余无线电通联日志。

只用 Python 标准库：无需 pip 安装任何依赖，可在树莓派、NAS、普通电脑上用 Docker 或直接运行。
"""
import refdata as R
import collections
import config
import http.server
import logging
import os
import signal
import socket
import sqlite3
import ssl
import sys
import threading
from api.handler import Handler
from config import (
    APP_VERSION,
    DATA_DIR,
    DB_PATH,
    HOST,
    MAX_CONNECTIONS,
    MAX_CONNECTIONS_PER_IP,
    PORT,
    log,
)
from core.database import connect
from core.migrations import init_db
from core.static import load_static
from core.system import clean_shutdown, startup_check
from security.tls import TLS, reload_tls, seal_existing_keys
from services.backup import backup_loop
from services.radio import start_linkage
from services.validation import recompute_auto


class Server(http.server.ThreadingHTTPServer):
    """限制同时处理的连接数（总数和单个来源），防止大量连接或慢速连接耗尽线程与内存。"""
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 64

    def __init__(self, *a, **kw):
        self._slots = threading.BoundedSemaphore(MAX_CONNECTIONS)
        self._per_ip = collections.Counter()
        self._ip_lock = threading.Lock()
        super().__init__(*a, **kw)

    def process_request(self, request, client_address):
        ip = client_address[0]
        with self._ip_lock:
            too_many = self._per_ip[ip] >= MAX_CONNECTIONS_PER_IP
            if not too_many:
                self._per_ip[ip] += 1
        if too_many or not self._slots.acquire(blocking=False):
            if not too_many:
                with self._ip_lock:
                    self._per_ip[ip] -= 1
            # 不读取请求，直接回 503 让浏览器稍后重试（请求没有被执行，重试是安全的）
            try:
                request.settimeout(1)
                msg = '{"error": "服务器繁忙，请稍后重试"}'.encode()
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nRetry-After: 1\r\nContent-Type: application/json; charset=utf-8\r\n"
                                b"Content-Length: " + str(len(msg)).encode() + b"\r\nConnection: close\r\n\r\n" + msg)
            except OSError:
                pass
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self._release(ip)
            raise

    def process_request_thread(self, request, client_address):
        try:
            ctx = TLS["ctx"]
            if ctx is not None:
                # 同一端口同时提供 HTTP 和 HTTPS：TLS 握手的第一个字节是 0x16
                try:
                    request.settimeout(Handler.timeout)
                    first = request.recv(1, socket.MSG_PEEK)
                except OSError:
                    first = b""
                if first == b"\x16":
                    try:
                        request = ctx.wrap_socket(request, server_side=True)
                    except (ssl.SSLError, OSError):
                        self.shutdown_request(request)
                        return
            super().process_request_thread(request, client_address)
        finally:
            self._release(client_address[0])

    def _release(self, ip):
        self._slots.release()
        with self._ip_lock:
            self._per_ip[ip] -= 1
            if self._per_ip[ip] <= 0:
                del self._per_ip[ip]


def fix_unrecognized_calls():
    """升级后补识别：以前没能识别国家 / 地区的记录（例如 BR、BK 开头的我国呼号），以及带分区前缀的异地呼号
    （B3/BG7XXX 等）重新识别一次；手动填写的不动。"""
    try:
        with connect() as conn:
            changed = recompute_auto(conn, only_unknown=True)
        if changed:
            log.info("已为 %d 条记录补识别国家 / 地区与省份", changed)
    except sqlite3.Error as e:
        log.warning("补识别国家 / 地区失败：%s", e)


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        config.CDB = R.CountryDB(DATA_DIR)
        init_db()
    except PermissionError:
        log.error("没有写入数据目录 %s 的权限。请在宿主机上执行：sudo chown -R %d:%d data",
                  DATA_DIR, os.getuid(), os.getgid())
        raise SystemExit(1)
    load_static()
    httpd = Server((HOST, PORT), Handler)   # 先占端口，失败就直接退出，不留运行标记
    startup_check()
    seal_existing_keys()
    reload_tls()
    threading.Thread(target=backup_loop, daemon=True, name="backup").start()
    threading.Thread(target=fix_unrecognized_calls, daemon=True, name="recognize").start()
    start_linkage()
    log.info("QSO Log %s 已启动：http%s://%s:%d  数据目录：%s  国家数据：%s",
             APP_VERSION, "(s)" if TLS["ctx"] else "", HOST, PORT, DATA_DIR, config.CDB.source)
    # docker stop / 关机时会发 SIGTERM：停止接收请求，写回数据库后退出
    def on_term(signum, frame):
        log.info("收到关机信号，正在安全关闭…")
        threading.Thread(target=httpd.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, on_term)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        clean_shutdown()


def reset_password():
    """忘记密码时在服务器上运行：清除密码、所有登录和通行密钥，记录不受影响。"""
    if not os.path.exists(DB_PATH):
        print("找不到数据库：" + DB_PATH)
        return 1
    with connect() as conn:
        conn.execute("DELETE FROM settings WHERE key='password_hash'")
        conn.execute("DELETE FROM sessions")
        if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='passkeys'").fetchone():
            conn.execute("DELETE FROM passkeys")
    print("已清除密码、所有登录状态和通行密钥。刷新网页即可重新设置密码；通联记录不受影响。")
    return 0


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "reset-password":
        sys.exit(reset_password())
    main()
