import datetime as dt
import ipaddress
import os
import pki
import seal
import secrets
import shutil
import ssl
import tempfile
import threading
from config import DATA_DIR, log
from core.database import get_json_setting, get_setting, set_setting
from core.system import fsync_dir


# --------------------------------------------------------------------------- #
#  网页 HTTPS：同一端口同时提供 HTTP 和 HTTPS，证书放在 data/https/
# --------------------------------------------------------------------------- #
HTTPS_DIR = os.path.join(DATA_DIR, "https")
TLS = {"ctx": None, "error": "", "lock": threading.Lock()}
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def https_path(name):
    return os.path.join(HTTPS_DIR, name)


def https_cfg():
    return get_json_setting("https", {"enabled": False, "force": False, "source": ""})


def write_private(path, text):
    """私钥只给自己读写（0600），原子写入。"""
    os.makedirs(HTTPS_DIR, exist_ok=True)
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
    fsync_dir(HTTPS_DIR)


# ---- 私钥加密存盘：钥匙放在数据库里，与私钥文件分开；备份里不带钥匙，也不带私钥文件
WRAP_SETTING = "https_wrap_key"


def wrap_key():
    v = get_setting(WRAP_SETTING)
    if not v:
        v = secrets.token_hex(32)
        set_setting(WRAP_SETTING, v)
    return bytes.fromhex(v)


def write_key(name, pem_text):
    write_private(https_path(name), seal.seal(pem_text, wrap_key()))


def read_key(name):
    """读出私钥明文（只在内存里）。旧版本留下的明文私钥会顺便加密改写。"""
    with open(https_path(name), encoding="ascii") as f:
        text = f.read()
    if seal.is_sealed(text):
        try:
            return seal.unseal(text, wrap_key()).decode("ascii")
        except (seal.SealError, UnicodeDecodeError) as e:
            raise ValueError(f"{name} 无法解密（{e}），请重新生成或粘贴证书") from None
    if "PRIVATE KEY-----" in text:
        write_key(name, text)
        log.info("已把明文私钥 %s 改为加密保存", name)
        return text
    raise ValueError(f"{name} 不是私钥文件")


class plain_key_file:
    """ssl 只能从文件读私钥：临时解密到内存盘（容器里的 /tmp）里的 0600 文件，加载完立即覆盖并删除。"""
    def __init__(self, pem_text):
        self.text = pem_text
        self.dir = self.path = None

    def __enter__(self):
        self.dir = tempfile.mkdtemp(prefix="qsolog-k-")
        self.path = os.path.join(self.dir, "k.pem")
        fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(self.text)
        return self.path

    def __exit__(self, *exc):
        try:
            size = os.path.getsize(self.path)
            with open(self.path, "r+b") as f:
                f.write(b"\0" * size)
            os.remove(self.path)
        except OSError:
            pass
        shutil.rmtree(self.dir, ignore_errors=True)


def seal_existing_keys():
    for name in ("ca.key", "server.key"):
        if os.path.exists(https_path(name)):
            try:
                read_key(name)
            except (OSError, ValueError) as e:
                log.warning("HTTPS 私钥：%s", e)


def reload_tls():
    cfg = https_cfg()
    ctx, err = None, ""
    if cfg.get("enabled"):
        try:
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.minimum_version = ssl.TLSVersion.TLSv1_2
            with plain_key_file(read_key("server.key")) as kp:
                ctx.load_cert_chain(https_path("server.crt"), kp)
        except (OSError, ssl.SSLError, ValueError) as e:
            ctx, err = None, f"证书加载失败：{e}"
            log.error("HTTPS %s", err)
    with TLS["lock"]:
        TLS["ctx"], TLS["error"] = ctx, err


def cert_chain_info():
    try:
        with open(https_path("server.crt"), encoding="ascii") as f:
            ders = pki.pem_blocks(f.read())
    except OSError:
        return []
    out, now = [], dt.datetime.now(dt.timezone.utc)
    for i, der in enumerate(ders[:5]):
        try:
            c = pki.parse_cert(der)
        except (ValueError, IndexError):
            continue
        out.append({"role": "leaf" if i == 0 else ("root" if c["self_signed"] else "intermediate"),
                    "subject": c["subject"], "issuer": c["issuer"], "self_signed": c["self_signed"],
                    "not_before": c["not_before"].strftime("%Y-%m-%d"), "not_after": c["not_after"].strftime("%Y-%m-%d"),
                    "days_left": (c["not_after"] - now).days, "dns": c["dns"], "ips": c["ips"],
                    "fingerprint": ":".join(c["fingerprint"][j:j + 2] for j in range(0, len(c["fingerprint"]), 2))})
    return out


def ca_permits(names):
    """现有本地 CA 的名称约束是否允许这些地址（不允许时需要重新生成 CA）。"""
    allowed = get_json_setting("https_ca_names", None)
    if allowed is None or not os.path.exists(https_path("ca.key")):
        return False
    dns, ips = pki.split_names(names)
    for d in dns:
        ok = d in allowed or any(d == s or d.endswith("." + s) for s in pki.LOCAL_DNS_SUFFIXES + tuple(allowed))
        if not ok:
            return False
    nets = [ipaddress.ip_network(n) for n in pki.PRIVATE_NETS]
    for ip in ips:
        if not any(ip in n for n in nets if n.version == ip.version) and str(ip) not in allowed:
            return False
    return True
