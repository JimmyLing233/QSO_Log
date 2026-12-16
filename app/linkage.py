"""电台联动：WSJT-X / JTDX 的 UDP 自动记录，以及通过 rigctld / flrig 读取电台频率和模式。

两者都默认关闭。WSJT-X 只接收数据，不会向它发送控制命令；CAT 只读取频率和模式，不会改动电台。
"""
import collections
import ipaddress
import logging
import socket
import struct
import threading
import time
import xmlrpc.client
from i18n import Msg

log = logging.getLogger("qsolog.linkage")

WSJTX_MAGIC = 0xADBCCBDA
MSG_HEARTBEAT, MSG_STATUS, MSG_QSO_LOGGED, MSG_CLOSE, MSG_LOGGED_ADIF = 0, 1, 5, 6, 12
MAX_DATAGRAM = 64 * 1024


# --------------------------------------------------------------------------- #
#  WSJT-X UDP 消息（Qt QDataStream，大端）
# --------------------------------------------------------------------------- #
class _Reader:
    def __init__(self, data):
        self.d, self.i = data, 0

    def u32(self):
        v = struct.unpack_from(">I", self.d, self.i)[0]
        self.i += 4
        return v

    def u64(self):
        v = struct.unpack_from(">Q", self.d, self.i)[0]
        self.i += 8
        return v

    def utf8(self):
        n = self.u32()
        if n == 0xFFFFFFFF:
            return ""
        if n > len(self.d) - self.i:
            raise ValueError("truncated")
        v = self.d[self.i:self.i + n].decode("utf-8", errors="replace")
        self.i += n
        return v


def parse_wsjtx(data):
    """返回 (类型, 字段字典)；无法识别时返回 (None, None)。纯文本 ADIF 记为 LOGGED_ADIF。"""
    if len(data) >= 12 and struct.unpack_from(">I", data, 0)[0] == WSJTX_MAGIC:
        r = _Reader(data)
        r.u32()
        schema = r.u32()
        kind = r.u32()
        ident = r.utf8()
        if kind == MSG_HEARTBEAT:
            r.u32()
            return kind, {"id": ident, "schema": schema, "version": r.utf8() if r.i < len(data) else ""}
        if kind == MSG_STATUS:
            freq = r.u64()
            mode = r.utf8()
            dx = r.utf8()
            return kind, {"id": ident, "freq_hz": freq, "mode": mode, "dx_call": dx}
        if kind == MSG_LOGGED_ADIF:
            return kind, {"id": ident, "adif": r.utf8()}
        return kind, {"id": ident}
    text = data[:MAX_DATAGRAM].decode("utf-8", errors="replace")
    if "<eor>" in text.lower() and "<call:" in text.lower():
        return MSG_LOGGED_ADIF, {"id": "ADIF", "adif": text}
    return None, None


class WsjtxListener:
    """监听 UDP 端口，收到“已记录 ADIF”消息时交给 on_adif 写入日志。"""

    def __init__(self, port, on_adif, get_config):
        self.port = port
        self.on_adif = on_adif
        self.get_config = get_config
        self.sock = None
        self.thread = None
        self.lock = threading.Lock()
        self.error = ""
        self.heartbeat = None   # {"id", "version", "at", "addr"}
        self.status = None      # {"id", "freq_hz", "mode", "dx_call", "at"}
        self.events = collections.deque(maxlen=50)
        self.seq = 0
        self.packets = 0

    def ensure_started(self):
        with self.lock:
            if self.thread and self.thread.is_alive():
                return
            try:
                s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind(("0.0.0.0", self.port))
            except OSError as e:
                self.error = Msg("无法监听 UDP {port}：{error}", port=self.port, error=e)
                log.warning(self.error)
                return
            self.error = ""
            self.sock = s
            self.thread = threading.Thread(target=self._loop, daemon=True, name="wsjtx")
            self.thread.start()
            log.info("WSJT-X 自动记录：正在监听 UDP %d", self.port)

    def _allowed(self, ip, cfg):
        allow = [a.strip() for a in (cfg.get("allow") or "").replace("，", ",").split(",") if a.strip()]
        if allow:
            return ip in allow
        try:   # 没有指定来源时，只接受局域网、本机和 Tailscale（100.64.0.0/10）地址
            a = ipaddress.ip_address(ip)
            return a.is_private or a.is_loopback or a.is_link_local or a in ipaddress.ip_network("100.64.0.0/10")
        except ValueError:
            return False

    def _loop(self):
        while True:
            try:
                data, addr = self.sock.recvfrom(MAX_DATAGRAM)
            except OSError:
                time.sleep(1)
                continue
            cfg = self.get_config()
            if not cfg.get("enabled") or not self._allowed(addr[0], cfg):
                continue
            self.packets += 1
            try:
                kind, msg = parse_wsjtx(data)
            except (ValueError, struct.error):
                continue
            now = time.time()
            if kind == MSG_HEARTBEAT:
                self.heartbeat = {"id": msg["id"], "version": msg.get("version", ""), "at": now, "addr": addr[0]}
            elif kind == MSG_STATUS:
                self.status = dict(msg, at=now)
                self.heartbeat = self.heartbeat or {"id": msg["id"], "version": "", "at": now, "addr": addr[0]}
                self.heartbeat["at"] = now
            elif kind == MSG_CLOSE:
                self.status = None
            elif kind == MSG_LOGGED_ADIF:
                try:
                    results = self.on_adif(msg["adif"], msg["id"])
                except Exception as e:  # noqa: BLE001
                    log.exception("WSJT-X 记录失败")
                    results = [{"status": "error", "call": "", "message": str(e)[:200]}]
                for r in results:
                    self.seq += 1
                    self.events.appendleft(dict(r, seq=self.seq, at=now, source=msg["id"]))

    def snapshot(self, since=0):
        now = time.time()
        hb = self.heartbeat
        return {
            "listening": bool(self.thread and self.thread.is_alive()), "port": self.port, "error": self.error,
            "packets": self.packets,
            "client": dict(hb, ago=round(now - hb["at"])) if hb else None,
            "seq": self.seq,
            "events": [e for e in self.events if e["seq"] > since][:20],
        }

    def rig_state(self, max_age=15):
        s = self.status
        if s and time.time() - s["at"] <= max_age and s.get("freq_hz"):
            return {"freq": s["freq_hz"] / 1e6, "mode": s.get("mode", ""), "source": s.get("id") or "WSJT-X", "at": s["at"]}
        return None


# --------------------------------------------------------------------------- #
#  CAT：rigctld（Hamlib 网络协议）与 flrig（XML-RPC）
# --------------------------------------------------------------------------- #
class _TimeoutTransport(xmlrpc.client.Transport):
    def __init__(self, timeout):
        super().__init__()
        self.timeout = timeout

    def make_connection(self, host):
        conn = super().make_connection(host)
        conn.timeout = self.timeout
        return conn


def internal_address(host, port):
    """解析主机名，只允许内网、本机、链路本地和 Tailscale 地址；返回解析出的 IP（连接时直接用它，避免 DNS 重绑定）。"""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        raise OSError(Msg("无法解析主机 {host}", host=host)) from None
    ips = [i[4][0] for i in infos]
    for ip in ips:
        a = ipaddress.ip_address(ip.split("%")[0])
        if not (a.is_private or a.is_loopback or a.is_link_local or a in ipaddress.ip_network("100.64.0.0/10")):
            raise OSError(Msg("电台联动只能连接内网或本机地址"))
    return ips[0]


def safe_error(e):
    """给用户看的错误信息：只说明原因，不回显对方返回的原始数据。"""
    if isinstance(e, socket.timeout):
        return Msg("连接超时")
    if isinstance(e, ConnectionRefusedError):
        return Msg("连接被拒绝（端口没有程序在监听）")
    if isinstance(e, OSError) and e.args and isinstance(e.args[0], Msg):
        return e.args[0]
    if isinstance(e, OSError) and e.args and isinstance(e.args[0], str):
        return e.args[0][:120]
    if isinstance(e, OSError) and e.strerror:
        return e.strerror
    return Msg("连接失败")


def read_rigctld(host, port, timeout=2.0):
    with socket.create_connection((host, port), timeout=timeout) as s:
        s.settimeout(timeout)
        s.sendall(b"f\nm\n")
        buf = b""
        deadline = time.time() + timeout
        while buf.count(b"\n") < 3 and time.time() < deadline:
            chunk = s.recv(1024)
            if not chunk:
                break
            buf += chunk
    lines = [ln.strip() for ln in buf.decode("ascii", errors="replace").splitlines()]
    if not lines or lines[0].startswith("RPRT"):
        raise OSError(Msg("rigctld 返回错误：{error}", error=lines[0] if lines else Msg("无数据")))
    freq = float(lines[0])
    mode = lines[1] if len(lines) > 1 and not lines[1].startswith("RPRT") else ""
    return freq / 1e6, mode


def read_flrig(host, port, timeout=2.0):
    h = f"[{host}]" if ":" in host else host
    proxy = xmlrpc.client.ServerProxy(f"http://{h}:{port}/RPC2", transport=_TimeoutTransport(timeout))
    freq = float(proxy.rig.get_vfo())
    mode = str(proxy.rig.get_mode())
    return freq / 1e6, mode


class RigPoller:
    """后台每秒读取一次电台频率和模式。读取失败不影响其他功能。"""

    def __init__(self, get_config):
        self.get_config = get_config
        self.state = None
        self.error = ""
        self.thread = None
        self.lock = threading.Lock()

    def ensure_started(self):
        with self.lock:
            if self.thread and self.thread.is_alive():
                return
            self.thread = threading.Thread(target=self._loop, daemon=True, name="cat")
            self.thread.start()

    def read_once(self, cfg):
        fn = read_flrig if cfg.get("type") == "flrig" else read_rigctld
        host = internal_address(cfg.get("host") or "host.docker.internal", int(cfg.get("port") or 0))
        try:
            return fn(host, int(cfg.get("port") or 0))
        except ValueError:
            raise OSError(Msg("返回的数据格式不对，请确认这个端口运行的是 rigctld / flrig")) from None
        except xmlrpc.client.Error:
            raise OSError(Msg("flrig 返回了错误")) from None

    def _loop(self):
        fails = 0
        while True:
            cfg = self.get_config()
            if not cfg.get("enabled"):
                self.state, self.error = None, ""
                time.sleep(2)
                continue
            try:
                freq, mode = self.read_once(cfg)
                self.state = {"freq": round(freq, 6), "mode": mode, "source": cfg.get("type") or "rigctld", "at": time.time()}
                self.error, fails = "", 0
                time.sleep(1)
            except (OSError, ValueError, xmlrpc.client.Error) as e:
                fails += 1
                self.error = safe_error(e)
                time.sleep(min(10, 1 + fails))

    def rig_state(self, max_age=6):
        s = self.state
        return s if s and time.time() - s["at"] <= max_age else None
