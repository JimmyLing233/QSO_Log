#!/usr/bin/env python3
"""QSO Log — 轻量、自行部署的业余无线电通联日志。

只用 Python 标准库：无需 pip 安装任何依赖，可在树莓派、NAS、普通电脑上用 Docker 或直接运行。
"""
import collections
import csv
import datetime as dt
import gzip
import hashlib
import hmac
import ipaddress
import http.server
import io
import json
import logging
import os
import re
import glob
import math
import platform
import queue
import secrets
import shutil
import signal
import socket
import sqlite3
import ssl
import sys
import tempfile
import threading
import time
import urllib.parse
import zipfile

import linkage as L
import i18n as I18N
from i18n import T_
import mcp as M
import pki
import webauthn as W
import online as O
import refdata as R
import repeaters as RP
import seal

APP_VERSION = "1.8.2-rc1"
DATA_DIR = os.environ.get("DATA_DIR", "/data")
DB_PATH = os.path.join(DATA_DIR, "qsolog.db")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
IMAGE_DIR = os.path.join(DATA_DIR, "images")
STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "0") == "1"
# 额外允许的访问主机名（逗号分隔）。默认已允许 IP、localhost、单段主机名和 .local/.lan/.home/.internal/.ts.net
ALLOWED_HOSTS = {h.strip().lower() for h in os.environ.get("ALLOWED_HOSTS", "").split(",") if h.strip()}
TRUST_PROXY = os.environ.get("TRUST_PROXY", "0") == "1"
# 只有直接连进来的一方（TCP 对端）在这些网段里时，才相信它转发来的 X-Forwarded-* 头；默认是本机和内网（反向代理通常和本程序在同一台机器或同一个局域网）
TRUSTED_PROXIES = []
for _n in os.environ.get("TRUSTED_PROXIES", "127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7,169.254.0.0/16,100.64.0.0/10").split(","):
    try:
        if _n.strip():
            TRUSTED_PROXIES.append(ipaddress.ip_network(_n.strip(), strict=False))
    except ValueError:
        pass


def ip_trusted_proxy(ip):
    try:
        a = ipaddress.ip_address(str(ip).strip())
    except ValueError:
        return False
    if getattr(a, "ipv4_mapped", None):
        a = a.ipv4_mapped
    return any(a in n for n in TRUSTED_PROXIES)


def uint(value, hi=(1 << 63) - 1):
    """只认 ASCII 数字（不认“²”“٣”之类也算 isdigit 的字符），超出范围返回 None。"""
    v = str(value if value is not None else "").strip()
    if not v or len(v) > 19 or not (v.isascii() and v.isdigit()):
        return None
    n = int(v)
    return n if n <= hi else None
BACKUP_KEEP = max(1, int(os.environ.get("BACKUP_KEEP", "14")))
SESSION_DAYS = 90
MAX_BODY = 32 * 1024 * 1024
JSON_MAX = 2 * 1024 * 1024          # 普通 JSON 接口
AUTH_JSON_MAX = 16 * 1024           # 登录、初始化、改密码（未登录也能访问，限制要更严）
PASSWORD_MAX = 256
MAX_CONNECTIONS = 96                # 同时处理的连接数上限（防止大量连接耗尽线程和内存）
MAX_CONNECTIONS_PER_IP = 32
PBKDF2_ITER = 240_000
COOKIE_NAME = "qsolog_session"
WSJTX_PORT = int(os.environ.get("WSJTX_PORT", "2237"))

log = logging.getLogger("qsolog")
CDB = None  # CountryDB, 在 main() 中初始化


class ApiError(Exception):
    """接口错误。message 是简体原文模板（{name} 占位），vars 是占位的值；
    .message 是填好的简体文字（日志、MCP、测试用），.text(lang) 按请求语言翻译。"""
    def __init__(self, status, message, **vars):
        if isinstance(message, I18N.Msg):   # 其他模块抛出的带模板文字
            vars = dict(message.vars, **vars)
            message = message.tpl
        self.template = message
        self.vars = vars
        self.message = I18N.fill(message, vars)
        super().__init__(self.message)
        self.status = status

    def text(self, lang):
        return I18N.tr(self.template, lang, self.vars)


# --------------------------------------------------------------------------- #
#  字段定义：一张表驱动建表、迁移、校验、ADIF 与 CSV
# --------------------------------------------------------------------------- #
#  (列名, 类型, 参数, ADIF 字段)   ADIF 字段以 "APP:" 开头表示自定义 APP_QSOLOG_ 字段

QSL = {"", "Y", "N", "R", "Q", "I"}
FIELDS = [
    ("call", "call", None, "CALL"),
    ("ts", "ts", None, None),
    ("qso_type", "enum", {"", "SWL"}, None),
    ("via", "enum", {"", "RPT", "SAT", "NET"}, "APP:VIA"),
    ("freq", "freq", None, None),
    ("freq_rx", "freq", None, "FREQ_RX"),
    ("band", "band", None, None),
    ("mode", "mode", None, None),
    ("power", "power", None, "TX_PWR"),
    ("rst_sent", "rst", None, "RST_SENT"),
    ("rst_rcvd", "rst", None, "RST_RCVD"),
    ("rpt_name", "text", 60, "APP:RPT"),
    ("ctcss", "tone", None, "APP:CTCSS"),
    ("ctcss_rx", "tone", None, "APP:CTCSS_RX"),
    ("sat_name", "upper", 30, "SAT_NAME"),
    ("sat_mode", "upper", 10, "SAT_MODE"),
    ("prop_mode", "enum", R.PROP_MODES, "PROP_MODE"),
    ("heard_with", "upper", 30, "APP:HEARD_WITH"),
    ("name", "text", 80, "NAME"),
    ("province", "text", 30, "APP:PROVINCE"),
    ("city", "text", 40, "APP:CITY"),
    ("district", "text", 40, "APP:DISTRICT"),
    ("landmark", "text", 120, "APP:LANDMARK"),
    ("qth", "text", 200, "QTH"),
    ("grid", "grid", None, "GRIDSQUARE"),
    ("country", "text", 60, None),
    ("dxcc", "int", (1, 999), "DXCC"),
    ("cont", "enum", set(R.CONTINENTS) | {""}, "CONT"),
    ("cqz", "int", (1, 40), "CQZ"),
    ("ituz", "int", (1, 90), "ITUZ"),
    ("rx_pwr", "power", None, "RX_PWR"),
    ("rig", "text", 120, "RIG"),
    ("antenna", "text", 120, "APP:ANTENNA"),
    ("station_call", "callopt", None, "STATION_CALLSIGN"),
    ("operator", "callopt", None, "OPERATOR"),
    ("operator_name", "text", 40, "APP:OPERATOR_NAME"),
    ("license_no", "text", 40, "APP:LICENSE"),
    ("my_grid", "grid", None, "MY_GRIDSQUARE"),
    ("my_province", "text", 30, "APP:MY_PROVINCE"),
    ("my_city", "text", 40, "MY_CITY"),
    ("my_district", "text", 40, "APP:MY_DISTRICT"),
    ("my_landmark", "text", 120, "APP:MY_LANDMARK"),
    ("my_qth", "text", 200, None),
    ("my_rig", "text", 120, "MY_RIG"),
    ("my_antenna", "text", 120, "MY_ANTENNA"),
    ("time_off", "time", None, None),
    ("contest_id", "upper", 40, "CONTEST_ID"),
    ("net", "text", 60, "APP:NET"),
    ("stx", "text", 40, "STX_STRING"),
    ("srx", "text", 40, "SRX_STRING"),
    ("sota_ref", "upper", 20, "SOTA_REF"),
    ("pota_ref", "upper", 60, "POTA_REF"),
    ("iota", "upper", 10, "IOTA"),
    ("my_sota_ref", "upper", 20, "MY_SOTA_REF"),
    ("my_pota_ref", "upper", 60, "MY_POTA_REF"),
    ("qsl_sent", "enum", QSL, "QSL_SENT"),
    ("qsl_rcvd", "enum", QSL, "QSL_RCVD"),
    ("qsl_via", "upper", 40, "QSL_VIA"),
    ("qsl_sent_via", "enum", {"", "B", "D", "E", "M"}, "QSL_SENT_VIA"),
    ("qsl_ref", "text", 60, "APP:QSL_REF"),
    ("lotw_sent", "enum", QSL, "LOTW_QSL_SENT"),
    ("lotw_rcvd", "enum", QSL, "LOTW_QSL_RCVD"),
    ("eqsl_sent", "enum", QSL, "EQSL_QSL_SENT"),
    ("eqsl_rcvd", "enum", QSL, "EQSL_QSL_RCVD"),
    ("comment", "text", 1000, "COMMENT"),
]
DERIVED = [("distance", "REAL"), ("auto_country", "TEXT"), ("auto_province", "TEXT"), ("base_call", "TEXT")]
QSO_COLUMNS = [f[0] for f in FIELDS] + [d[0] for d in DERIVED]
REAL_COLUMNS = {"freq", "freq_rx", "distance"}
ADIF_OF = {f[0]: f[3] for f in FIELDS if f[3]}
COL_OF_ADIF = {v: k for k, v in ADIF_OF.items()}
ADIF_HANDLED = {"CALL", "QSO_DATE", "TIME_ON", "QSO_DATE_OFF", "TIME_OFF", "FREQ", "BAND", "MODE",
                "SUBMODE", "COUNTRY", "NOTES", "SWL", "DISTANCE"} | {v for v in ADIF_OF.values()}


def app_tag(adif):
    return "APP_QSOLOG_" + adif[4:] if adif.startswith("APP:") else adif


SCHEMA = """
CREATE TABLE IF NOT EXISTS qso (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    call TEXT NOT NULL,
    ts TEXT NOT NULL,
    extra TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL DEFAULT 'sstv',
    title TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT '',
    call TEXT NOT NULL DEFAULT '',
    freq REAL,
    ts TEXT NOT NULL DEFAULT '',
    qso_id INTEGER,
    note TEXT NOT NULL DEFAULT '',
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    width INTEGER, height INTEGER, size INTEGER,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_images_qso ON images(qso_id);
""" + O.CACHE_SCHEMA + """
CREATE TABLE IF NOT EXISTS passkeys (
    id TEXT PRIMARY KEY,
    rp_id TEXT NOT NULL,
    name TEXT NOT NULL,
    public_key TEXT NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0,
    aaguid TEXT NOT NULL DEFAULT '',
    backup_eligible INTEGER NOT NULL DEFAULT 0,
    backed_up INTEGER NOT NULL DEFAULT 0,
    created REAL NOT NULL,
    last_used REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mcp_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL,
    created REAL NOT NULL,
    expires REAL NOT NULL DEFAULT 0,
    last_used REAL NOT NULL DEFAULT 0,
    last_ip TEXT NOT NULL DEFAULT '',
    uses INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    created REAL NOT NULL,
    expires REAL NOT NULL,
    user_agent TEXT NOT NULL DEFAULT ''
);
"""


def connect():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=15000")
    # 断电保护：WAL 模式下每次提交都同步写入存储，保存成功的记录断电也不会丢
    conn.execute("PRAGMA synchronous=FULL")
    return conn


# --------------------------------------------------------------------------- #
#  断电保护：异常关机检测、启动自检、安全关机、原子写文件、供电与空间监测
# --------------------------------------------------------------------------- #
RUN_MARKER = os.path.join(DATA_DIR, ".qsolog-running")
STARTED_AT = time.time()
POWER = {"unclean": None, "check": None, "clean_exit": None}
LOW_DISK = 300 * 1024 * 1024


def fsync_dir(path):
    try:
        fd = os.open(path, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def write_file_atomic(path, data):
    """先写临时文件并落盘，再原子改名：断电时要么是旧文件，要么是完整的新文件。"""
    tmp = f"{path}.tmp-{secrets.token_hex(4)}"
    try:
        with open(tmp, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    fsync_dir(os.path.dirname(path))


def fsync_path(path):
    try:
        with open(path, "rb") as f:
            os.fsync(f.fileno())
    except OSError:
        pass


def startup_check():
    """上次没有正常关机（断电、拔电源、强制结束）时做完整检查，否则做快速检查。"""
    unclean = None
    if os.path.exists(RUN_MARKER):
        try:
            with open(RUN_MARKER, encoding="utf-8") as f:
                unclean = json.load(f).get("started")
        except (OSError, ValueError):
            unclean = 0
        unclean = {"started": unclean, "detected": time.time()}
    kind = "integrity_check" if unclean else "quick_check"
    t0 = time.time()
    try:
        with connect() as conn:
            rows = [r[0] for r in conn.execute(f"PRAGMA {kind}").fetchall()]
        ok = rows == ["ok"]
        detail = "" if ok else "；".join(rows[:3])
    except sqlite3.DatabaseError as e:
        ok, detail = False, str(e)
    POWER["check"] = {"kind": "full" if unclean else "quick", "ok": ok, "detail": detail,
                      "at": time.time(), "ms": int((time.time() - t0) * 1000)}
    if unclean:
        POWER["unclean"] = unclean
        hist = get_json_setting("power_events", []) if ok else []
        hist = ([{"at": unclean["detected"], "started": unclean["started"], "ok": ok}] + hist)[:10]
        if ok:
            set_setting("power_events", json.dumps(hist))
        log.warning("检测到上次没有正常关机（可能是断电），已完成完整性检查：%s", "通过" if ok else "发现问题 " + detail)
    elif not ok:
        log.error("数据库快速检查发现问题：%s", detail)
    if not ok:
        log.error("建议在“设置 → 数据 → 从备份恢复”中选择最近的自动备份恢复；当前数据库不会被自动改动。")
    write_file_atomic(RUN_MARKER, json.dumps({"started": STARTED_AT, "pid": os.getpid()}).encode())


def clean_shutdown():
    """正常关机：把 WAL 写回主数据库并删除运行标记，下次启动就知道是正常关机。"""
    try:
        with connect() as conn:
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    except sqlite3.Error:
        log.exception("关机时写回数据库失败")
    try:
        os.remove(RUN_MARKER)
        fsync_dir(DATA_DIR)
    except OSError:
        pass
    log.info("已安全关闭")


def _read(path, limit=4096):
    try:
        with open(path, "rb") as f:
            return f.read(limit).decode("utf-8", "replace").strip("\x00 \n")
    except OSError:
        return None


def pi_power():
    """读取树莓派的欠压标志（容器里也能读 /sys）。返回 None 表示不是树莓派或读不到。"""
    paths = ["/sys/devices/platform/soc/soc:firmware/get_throttled"] + glob.glob("/sys/devices/platform/*/*/get_throttled") + \
        glob.glob("/sys/devices/platform/*firmware*/get_throttled")
    for p in paths:
        v = _read(p)
        if v:
            try:
                n = int(v, 16) if v.lower().startswith("0x") else int(v, 16)
            except ValueError:
                continue
            return {"source": "throttled", "now": bool(n & 0x1), "since_boot": bool(n & 0x10000),
                    "throttled_now": bool(n & 0x4), "throttled_since_boot": bool(n & 0x40000), "raw": hex(n)}
    for d in glob.glob("/sys/class/hwmon/hwmon*"):
        if _read(os.path.join(d, "name")) == "rpi_volt":
            v = _read(os.path.join(d, "in0_lcrit_alarm"))
            if v is not None:
                return {"source": "hwmon", "now": v == "1", "since_boot": None}
    return None


def system_warnings():
    """需要在页面顶部提示的问题：数据库自检失败、供电不足、空间不足。"""
    out = []
    c = POWER.get("check")
    if c and not c["ok"]:
        out.append({"key": "db", "level": "err", "text": I18N.Msg("数据库自检发现问题（{detail}）。数据没有被改动，建议到“设置 → 数据”从最近的自动备份恢复。", detail=c["detail"][:80])})
    pw = pi_power()
    if pw and (pw["now"] or pw.get("since_boot")):
        out.append({"key": "volt", "level": "warn", "text": I18N.Msg("树莓派正在欠压：电源或数据线供电不足，容易导致 SD 卡损坏、数据丢失。建议换用官方电源（树莓派 4 用 5V 3A，树莓派 5 用 5V 5A）和短而粗的线。") if pw["now"]
                    else I18N.Msg("树莓派开机以来出现过欠压：电源或数据线供电不足，容易导致 SD 卡损坏、数据丢失。建议换用官方电源（树莓派 4 用 5V 3A，树莓派 5 用 5V 5A）和短而粗的线。")})
    try:
        du = shutil.disk_usage(DATA_DIR)
        if du.free < LOW_DISK:
            out.append({"key": "disk", "level": "warn", "text": I18N.Msg("存储空间只剩 {mb} MB，空间耗尽时无法保存记录和备份。请清理磁盘，或删除 data/backups 里的旧文件。", mb=du.free // (1024 * 1024))})
    except OSError:
        pass
    return out


def init_db():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(BACKUP_DIR, exist_ok=True)
    os.makedirs(IMAGE_DIR, exist_ok=True)
    with connect() as conn:
        have = {r["name"] for r in conn.execute("PRAGMA table_info(qso)")}
    upgrading = "call" in have and "auto_country" not in have
    if upgrading:
        name = "qsolog-before-v2-" + dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S") + ".db"
        make_backup(os.path.join(BACKUP_DIR, name))
        log.info("升级数据库前已备份：backups/%s", name)
    with connect() as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript(SCHEMA)
        have = {r["name"] for r in conn.execute("PRAGMA table_info(qso)")}
        for col in QSO_COLUMNS:
            if col not in have:
                typ = "REAL" if col in REAL_COLUMNS else "TEXT NOT NULL DEFAULT ''"
                conn.execute(f"ALTER TABLE qso ADD COLUMN {col} {typ}")
        for idx in ("call", "ts", "country", "province"):
            conn.execute(f"CREATE INDEX IF NOT EXISTS idx_qso_{idx} ON qso({idx})")
        if "client_id" not in have:
            conn.execute("ALTER TABLE qso ADD COLUMN client_id TEXT")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_qso_client ON qso(client_id) WHERE client_id IS NOT NULL")
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version < 3:
            # v3：省份统一为全称（广东 -> 广东省），港澳台纳入省级统计
            for short, full in R.SHORT_TO_FULL.items():
                for col in ("province", "my_province"):
                    conn.execute(f"UPDATE qso SET {col}=? WHERE {col}=?", (full, short))
            if not upgrading:
                n = recompute_auto(conn)
                log.info("数据库已升级到 v3，更新了 %d 条记录的国家/地区与省份", n)
        if version < 4:
            # v4：每条记录保存主呼号（B3/BG7XXX、BG7XXX/QRP 的主呼号都是 BG7XXX），首次 / 重复按主呼号判断
            rows = conn.execute("SELECT id, call FROM qso").fetchall()
            conn.executemany("UPDATE qso SET base_call=? WHERE id=?", [(R.base_call(r["call"]), r["id"]) for r in rows])
        conn.execute("CREATE INDEX IF NOT EXISTS idx_qso_base_call ON qso(base_call)")
        conn.execute("PRAGMA user_version=4")
        if upgrading:
            # v1 的国家/地区都是自动估算的：标记为自动，并补算省份与距离
            conn.execute("UPDATE qso SET auto_country='1'")
            n = recompute_auto(conn, everything=True)
            log.info("数据库已升级到 v2，重新识别了 %d 条记录", n)
    migrate_settings()
    sig = f"{CDB.source}:{getattr(CDB, 'bundled_version', '')}:{CDB.entities}" if CDB else ""
    if sig and get_setting("cty_signature") != sig:
        with connect() as conn:
            n = recompute_auto(conn)
        set_setting("cty_signature", sig)
        if n:
            log.info("国家数据已更新（%s），重新识别了 %d 条记录的国家/地区、分区与省份", sig, n)
    preset = os.environ.get("ADMIN_PASSWORD", "")
    if preset and not get_setting("password_hash"):
        if len(preset) < 8:
            log.warning("ADMIN_PASSWORD 少于 8 位，已忽略")
        else:
            set_setting("password_hash", hash_password(preset))
            log.info("已使用 ADMIN_PASSWORD 初始化登录密码")
    new_setup_code()


# 首次设置码：还没设密码时随机生成，写进日志和数据目录。经过反向代理、用自己的域名或从外网打开初始化页面时必须填它，
# 证明操作的人能看到这台服务器——否则端口一旦暴露，陌生人可能抢先设置密码
SETUP = {"code": ""}


def new_setup_code():
    path = os.path.join(DATA_DIR, "setup-code.txt")
    if get_setting("password_hash"):
        SETUP["code"] = ""
        try:
            os.remove(path)
        except OSError:
            pass
        return
    abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # 去掉容易看错的 0 O 1 I
    code = "-".join("".join(secrets.choice(abc) for _ in range(4)) for _ in range(2))
    SETUP["code"] = code
    try:
        write_file_atomic(path, (code + "\n").encode())
        os.chmod(path, 0o600)
    except OSError:
        pass
    log.warning("尚未设置密码。首次设置码：%s（经反向代理、用域名或从外网初始化时需要填写；也保存在数据目录的 setup-code.txt）", code)


def get_setting(key, default=""):
    with connect() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(key, value):
    with connect() as conn:
        conn.execute("INSERT INTO settings(key,value) VALUES(?,?) "
                     "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def get_json_setting(key, default):
    try:
        return json.loads(get_setting(key, "")) if get_setting(key, "") else default
    except ValueError:
        return default


def migrate_settings():
    """把旧版设置迁移到 v1.3 的结构：全局呼号、操作员、设备、天线、地址、台站配置。"""
    if get_setting("me") and not get_setting("licenses"):
        # v1.4：电台执照改为可登记多份
        hf, vhf = get_setting("license_hf_max"), get_setting("license_vhf_max")
        items = []
        if hf or vhf:
            me = get_json_setting("me", {})
            items.append(clean_station_license({"call": me.get("call", ""), "number": "待补充", "hf_max": hf, "vhf_max": vhf,
                                                "primary": True, "note": "由旧版设置迁移，请补充执照信息"}))
        set_setting("licenses", json.dumps(items, ensure_ascii=False))
    if get_setting("me"):
        return
    _migrate_v13()
    me = get_json_setting("me", {})
    me["license"] = clean_cert({"class": get_setting("license_class")})
    set_setting("me", json.dumps(me, ensure_ascii=False))


def _migrate_v13():
    old = get_json_setting("profiles", [])
    legacy = bool(old) and "my_city" in old[0]
    call = ""
    if legacy:
        call = next((p.get("station_call", "") for p in old if p.get("station_call")), "")
    call = call or get_setting("station_call")
    me = {"call": clean_value("call", "callopt", None, call.split("/")[0] if call else ""), "name": "", "calls": []}
    rigs, ants, addrs, profiles = [], [], [], []
    if legacy:
        for p in old:
            prof = {"name": p.get("name") or "台站", "type": guess_type(p.get("name", "")), "call": "", "rig": "", "antenna": "",
                    "address": "", "operator": ""}
            if p.get("station_call") and p["station_call"] != me["call"]:
                me["calls"].append({"call": p["station_call"], "label": p.get("name", "")})
                prof["call"] = p["station_call"]
            if any(p.get(k) for k in ("my_province", "my_city", "my_district", "my_landmark", "my_grid")):
                a = clean_address({"name": p.get("name", "地址"), "home": not addrs, "province": p.get("my_province"),
                                   "city": p.get("my_city"), "district": p.get("my_district"),
                                   "landmark": p.get("my_landmark"), "grid": p.get("my_grid")})
                addrs.append(a)
                prof["address"] = a["id"]
            if p.get("my_rig"):
                r = clean_rig({"name": p["my_rig"], "power": {g: {"hf": p.get("power", ""), "vhf": ""} for g in POWER_GROUPS}})
                rigs.append(r)
                prof["rig"] = r["id"]
            if p.get("my_antenna"):
                a = clean_obj({"name": p["my_antenna"]}, ANTENNA_FIELDS)
                ants.append(a)
                prof["antenna"] = a["id"]
            profiles.append(clean_profile(prof))
    else:
        qth = get_setting("my_qth")
        if qth or get_setting("my_grid"):
            a = clean_address({"name": "固定台", "home": True, "city": qth, "grid": get_setting("my_grid")})
            addrs.append(a)
        rig = []
        if get_setting("default_power"):
            r = clean_rig({"name": "主电台", "power": {g: {"hf": get_setting("default_power"), "vhf": ""} for g in POWER_GROUPS}})
            rigs.append(r)
            rig = [r["id"]]
        profiles.append(clean_profile({"name": "固定台", "type": "fixed", "address": addrs[0]["id"] if addrs else "",
                                       "rig": rig[0] if rig else ""}))
    for key, val in (("me", me), ("operators", []), ("rigs", rigs), ("antennas", ants), ("addresses", addrs),
                     ("profiles", profiles)):
        set_setting(key, json.dumps(val, ensure_ascii=False))


def guess_type(name):
    if "车" in name:
        return "mobile"
    if "便携" in name or "手台" in name:
        return "portable"
    if "野" in name or "山" in name:
        return "field"
    return "fixed"


def now_iso():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def row_to_qso(row):
    d = dict(row)
    d.pop("extra", None)
    for k in QSO_COLUMNS:
        if d.get(k) is None and k not in REAL_COLUMNS:
            d[k] = ""
    return d


def license_settings():
    me = get_json_setting("me", {})
    return {"class": (me.get("license") or {}).get("class", ""), "hf_max": get_setting("license_hf_max"),
            "vhf_max": get_setting("license_vhf_max")}


class LicenseResolver:
    """确定一条记录适用的限制：操作员的操作证等级（实习或未登记时按本人）、
    是否未成年人，以及记录所用电台执照的核定功率。"""

    def __init__(self):
        me = get_json_setting("me", {})
        cert = me.get("license") or {}
        self.me = {"class": cert.get("class", ""), "minor": bool(cert.get("minor"))}
        self.people = {}
        for o in get_json_setting("operators", []):
            c = o.get("license") or {}
            if not (c.get("class") or c.get("minor")):
                continue
            for key in [o.get("name"), o.get("call")] + [x.get("call") for x in o.get("calls", [])]:
                if key:
                    self.people[key.upper()] = {"class": c.get("class", "") or self.me["class"], "minor": bool(c.get("minor"))}
        self.licenses = get_json_setting("licenses", [])
        primary = next((x for x in self.licenses if x.get("primary")), self.licenses[0] if self.licenses else None)
        self.default_caps = ({"hf_max": primary.get("hf_max", ""), "vhf_max": primary.get("vhf_max", "")} if primary
                             else {"hf_max": get_setting("license_hf_max"), "vhf_max": get_setting("license_vhf_max")})
        self.base = dict(self.me, **self.default_caps)
        self.by_key = self.people

    def __call__(self, row):
        keys = [str(row["operator"] or "").upper(), str(row["operator_name"] or "").upper()]
        person = next((self.people[k] for k in keys if k and k in self.people), self.me)
        caps = self.default_caps
        no = str(row["license_no"] or "") if "license_no" in row.keys() else ""
        if no:
            lic = next((x for x in self.licenses if x.get("number") == no), None)
            if lic:
                caps = {"hf_max": lic.get("hf_max", ""), "vhf_max": lic.get("vhf_max", "")}
        return dict(person, **caps)


# --------------------------------------------------------------------------- #
#  认证
# --------------------------------------------------------------------------- #

def hash_password(pw):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, PBKDF2_ITER)
    return f"pbkdf2_sha256${PBKDF2_ITER}${salt.hex()}${digest.hex()}"


def verify_password(pw, stored):
    try:
        algo, iters, salt, digest = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        calc = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), int(iters))
        return hmac.compare_digest(calc.hex(), digest)
    except (ValueError, AttributeError):
        return False


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(user_agent):
    token = secrets.token_urlsafe(32)
    now = time.time()
    with connect() as conn:
        conn.execute("DELETE FROM sessions WHERE expires < ?", (now,))
        conn.execute("INSERT INTO sessions VALUES(?,?,?,?)",
                     (token_hash(token), now, now + SESSION_DAYS * 86400, user_agent[:200]))
    return token


def check_session_ex(token):
    """返回 (是否有效, 是否刚续期)。每次使用都把有效期顺延到 90 天后，为减少写入每天最多续一次。"""
    if not token:
        return False, False
    now = time.time()
    with connect() as conn:
        row = conn.execute("SELECT expires FROM sessions WHERE token_hash=?", (token_hash(token),)).fetchone()
        if not row or row["expires"] < now:
            return False, False
        if row["expires"] - now < (SESSION_DAYS - 1) * 86400:
            conn.execute("UPDATE sessions SET expires=? WHERE token_hash=?",
                         (now + SESSION_DAYS * 86400, token_hash(token)))
            return True, True
    return True, False


def check_session(token):
    return check_session_ex(token)[0]


LOCAL_SUFFIXES = (".local", ".lan", ".home", ".internal", ".home.arpa", ".ts.net")


def host_allowed(host_header):
    """防 DNS 重绑定：只接受 IP 地址、localhost、单段主机名、局域网常见后缀、Tailscale 域名或 ALLOWED_HOSTS 里的名字。"""
    host = (host_header or "").strip().lower()
    if not host:
        return False
    port = ""
    if host.startswith("["):                      # [IPv6]:port
        host, _, rest = host[1:].partition("]")
        if rest and not rest.startswith(":"):
            return False
        port = rest[1:]
    elif host.count(":") == 1:
        host, port = host.split(":")
    if port and not (port.isascii() and port.isdigit() and len(port) <= 5):
        return False
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    if host == "localhost" or host in ALLOWED_HOSTS:
        return True
    if not re.fullmatch(r"[a-z0-9.-]{1,253}", host):
        return False
    return "." not in host or host.endswith(LOCAL_SUFFIXES)


# 内网、本机、链路本地、Tailscale（100.64/10）。明确列出网段：ipaddress 的 is_private 把文档示例网段（如 203.0.113.0/24）也算作私有
LAN_NETS = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "169.254.0.0/16",
                                              "100.64.0.0/10", "::1/128", "fc00::/7", "fe80::/10")]


def is_private_ip(ip):
    try:
        a = ipaddress.ip_address(str(ip).split("%")[0])
    except ValueError:
        return False
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    return any(a in n for n in LAN_NETS)


class LoginLimiter:
    """同一 IP 10 分钟内失败 5 次即锁定 10 分钟。"""
    WINDOW = 600
    LIMIT = 5

    def __init__(self):
        self.fails = {}
        self.lock = threading.Lock()

    # 所有来源合计 10 分钟内失败 30 次（有人在多处同时猜）：此后每个来源只要错过一次就锁定 10 分钟。
    # 不再一刀切暂停全部登录——那样攻击者不用知道密码，就能让真正的主人一直登不进来
    GLOBAL_LIMIT = 30

    def blocked(self, ip):
        with self.lock:
            now = time.time()
            recent = [t for t in self.fails.get(ip, []) if now - t < self.WINDOW]
            if recent:
                self.fails[ip] = recent
            else:
                self.fails.pop(ip, None)
            if len(recent) >= self.LIMIT:
                return int(self.WINDOW - (now - recent[0])) + 1
            if recent:
                total = sum(1 for v in self.fails.values() for t in v if now - t < self.WINDOW)
                if total >= self.GLOBAL_LIMIT:
                    return int(self.WINDOW - (now - recent[-1])) + 1
            return 0

    def fail(self, ip):
        with self.lock:
            self.fails.setdefault(ip, []).append(time.time())
            if len(self.fails) > 5000:       # 防止大量伪造 IP 撑爆内存
                now = time.time()
                self.fails = {k: v for k, v in self.fails.items() if v and now - v[-1] < self.WINDOW}

    def reset(self, ip):
        with self.lock:
            self.fails.pop(ip, None)


LIMITER = LoginLimiter()


# --------------------------------------------------------------------------- #
#  校验
# --------------------------------------------------------------------------- #

CALL_RE = re.compile(r"^[A-Z0-9]{1,8}(/[A-Z0-9]{1,8}){0,2}$")
MODE_RE = re.compile(r"^[A-Z0-9-]{0,16}$")
RST_RE = re.compile(r"^[-+]?[0-9A-Z ]{0,8}$", re.I)
TONE_RE = re.compile(r"^D[0-7]{3}[NI]?$")
CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
LABELS = {"freq": T_("频率"), "freq_rx": T_("接收频率"), "power": T_("功率"), "rx_pwr": T_("对方功率"), "grid": T_("网格"),
          "my_grid": T_("我的网格"), "ctcss": T_("亚音"), "ctcss_rx": T_("接收亚音"), "time_off": T_("结束时间"),
          "station_call": T_("我的呼号"), "operator": T_("操作员呼号"), "rst_sent": T_("信号报告"), "rst_rcvd": T_("信号报告"),
          "dxcc": "DXCC", "cqz": T_("CQ 分区"), "ituz": T_("ITU 分区")}


def clean_text(value, limit):
    value = CTRL_RE.sub("", str(value if value is not None else "")).strip()
    return value[:limit]


def parse_ts(value):
    value = str(value or "").strip().replace("T", " ").rstrip("Z")
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return dt.datetime.strptime(value, fmt).strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            pass
    raise ApiError(400, "日期时间格式不正确")


def clean_value(col, kind, arg, raw):
    label = LABELS.get(col, col)
    if kind == "text":
        return clean_text(raw, arg)
    if kind == "upper":
        return clean_text(raw, arg).upper()
    if kind == "enum":
        v = clean_text(raw, 12)
        if v.upper() in arg:
            return v.upper()
        return v if v in arg else ""
    if kind == "freq":
        if raw in (None, ""):
            return None
        try:
            f = float(str(raw).replace(",", "."))
        except ValueError:
            raise ApiError(400, "{label}必须是数字（MHz）", label=label)
        if not 0 < f < 300000:
            raise ApiError(400, "{label}超出范围", label=label)
        return round(f, 6)
    if kind == "power":
        v = clean_text(raw, 12).upper().rstrip("W").strip()
        if not v:
            return ""
        try:
            f = float(v)
        except ValueError:
            raise ApiError(400, "{label}请填写数字（单位 W）", label=label)
        if not 0 <= f <= 100000:
            raise ApiError(400, "{label}超出范围", label=label)
        return f"{f:g}"
    if kind == "rst":
        v = clean_text(raw, 8)
        if not RST_RE.match(v):
            raise ApiError(400, "{label}格式不正确", label=label)
        return v
    if kind == "grid":
        g = clean_text(raw, 10)
        if not R.GRID_RE.match(g):
            raise ApiError(400, "{label}格式不正确（例如 OM89 或 OM89ax）", label=label)
        return g[:2].upper() + g[2:4] + g[4:6].lower() + g[6:8]
    if kind == "tone":
        v = clean_text(raw, 8).upper().replace("HZ", "").strip()
        if not v:
            return ""
        if TONE_RE.match(v):
            return v
        try:
            f = float(v)
        except ValueError:
            raise ApiError(400, "{label}请填写 CTCSS 频率（如 88.5）或 DCS 码（如 D023N）", label=label)
        if not 33 <= f <= 300:
            raise ApiError(400, "{label}超出范围", label=label)
        return f"{f:.1f}"
    if kind == "time":
        v = clean_text(raw, 8).replace(":", "")
        if not v:
            return ""
        if not re.fullmatch(r"\d{4}(\d{2})?", v) or int(v[:2]) > 23 or int(v[2:4]) > 59:
            raise ApiError(400, "{label}格式不正确", label=label)
        v = (v + "00")[:6]
        return f"{v[:2]}:{v[2:4]}:{v[4:6]}"
    if kind == "int":
        v = clean_text(raw, 6)
        if not v:
            return ""
        if uint(v) is None or not arg[0] <= int(v) <= arg[1]:
            raise ApiError(400, "{label}超出范围", label=label)
        return str(int(v))
    if kind == "callopt":
        v = clean_text(raw, 30).upper().replace(" ", "")
        if v and not CALL_RE.match(v):
            raise ApiError(400, "{label}格式不正确", label=label)
        return v
    raise ValueError(kind)


def join_place(*parts):
    out = []
    for p in parts:
        if p and p not in out:
            out.append(p)
    return " ".join(out)


def clean_qso(data):
    if not isinstance(data, dict):
        raise ApiError(400, "请求格式不正确")
    out = {}
    call = clean_text(data.get("call"), 30).upper().replace(" ", "")
    if not CALL_RE.match(call):
        raise ApiError(400, "呼号格式不正确")
    out["call"] = call
    out["ts"] = parse_ts(data.get("ts"))
    for col, kind, arg, _ in FIELDS:
        if kind in ("call", "ts", "band", "mode"):
            continue
        out[col] = clean_value(col, kind, arg, data.get(col))

    band = clean_text(data.get("band"), 10).lower()
    if not band:
        band = R.band_from_freq(out["freq"])
    if band and band not in R.BAND_NAMES:
        raise ApiError(400, "未知波段")
    out["band"] = band
    mode = clean_text(data.get("mode"), 16).upper()
    if not MODE_RE.match(mode):
        raise ApiError(400, "模式格式不正确")
    out["mode"] = mode

    # 方式 <-> 传播方式
    if out["via"]:
        out["prop_mode"] = R.VIA_PROP[out["via"]]
    elif out["prop_mode"] in R.PROP_VIA:
        out["via"] = R.PROP_VIA[out["prop_mode"]]
    if out["via"] not in ("RPT", "NET"):
        out["rpt_name"] = ""
    if out["via"] != "RPT":
        out["ctcss"] = out["ctcss_rx"] = ""
    if out["via"] != "SAT":
        out["sat_name"] = out["sat_mode"] = ""
    if out["via"] not in ("RPT", "SAT"):
        out["freq_rx"] = None
    if out["qso_type"] == "SWL":
        out["power"] = ""
    else:
        out["heard_with"] = ""

    # 位置：结构化字段优先拼成 QTH
    if out["city"] or out["district"] or out["landmark"]:
        out["qth"] = join_place(out["city"], out["district"], out["landmark"])
    out["my_province"] = R.full_province(out["my_province"])
    out["my_qth"] = join_place(out["my_province"], out["my_city"], out["my_district"], out["my_landmark"])

    fill_auto(out)
    out["distance"] = R.distance_km(out["my_grid"], out["grid"])
    return out


def recompute_auto(conn, everything=False, only_unknown=False):
    changed = 0
    sql = "SELECT * FROM qso" if everything else (
        "SELECT * FROM qso WHERE country='' OR (call LIKE '%/%' AND (auto_country='1' OR auto_province='1'))") if only_unknown else (
        "SELECT * FROM qso WHERE auto_country='1' OR country='' OR auto_province='1' OR province=''")
    for row in conn.execute(sql).fetchall():
        q = row_to_qso(row)
        cols = ("country", "province", "dxcc", "cqz", "ituz", "cont", "auto_country", "auto_province", "distance", "base_call")
        before = tuple(q[c] for c in cols)
        if q["auto_country"] == "1" or not q["country"]:
            q["country"] = ""
        if q["auto_province"] == "1" or not q["province"]:
            q["province"] = ""
        fill_auto(q)
        q["distance"] = R.distance_km(q["my_grid"], q["grid"])
        after = tuple(q[c] for c in cols)
        if before != after:
            changed += 1
            conn.execute("UPDATE qso SET " + ",".join(f"{c}=?" for c in cols) + " WHERE id=?", after + (q["id"],))
    return changed


def fill_auto(q, force=False):
    """国家/地区、DXCC 信息与中国省份：留空即自动识别（并记录为自动值）。主呼号也在这里算。"""
    q["base_call"] = R.base_call(q.get("call", ""))
    info = CDB.lookup(q["call"]) if CDB else {}
    if force or not q.get("country"):
        q["country"] = info.get("country", "")
        q["auto_country"] = "1"
        for k in ("dxcc", "cont", "cqz", "ituz"):
            q[k] = str(info.get(k) or "")
    else:
        q["country"] = R.normalize_country(q["country"])
        q["auto_country"] = ""
        if q["country"] == info.get("country"):
            for k in ("dxcc", "cont", "cqz", "ituz"):
                q[k] = q.get(k) or str(info.get(k) or "")
    if q["country"] in R.REGION_PROVINCE:
        # 港澳台：省一级固定
        q["province"] = R.REGION_PROVINCE[q["country"]]
        q["auto_province"] = "1"
    elif force or not q.get("province"):
        q["province"] = R.cn_province(q["call"]) if q["country"] == "中国" else ""
        q["auto_province"] = "1" if q["province"] else ""
    else:
        q["province"] = R.full_province(q["province"])
        q["auto_province"] = ""


REPEATER_FIELDS = {"name": ("text", 60), "freq_rx": ("freq", None), "freq": ("freq", None),
                   "ctcss": ("tone", None), "ctcss_rx": ("tone", None), "mode": ("upper", 16),
                   "note": ("text", 120)}
CALL_ENTRY_FIELDS = {"call": ("callopt", None), "label": ("text", 40)}
CERT_FIELDS = {"class": ("enum", {"A", "B", "B_OLD", "C"}), "version": ("enum", {"new", "old"}),
               "number": ("text", 40), "date": ("date", None), "authority": ("text", 60), "minor": ("bool", None)}


def clean_date(v, label):
    v = clean_text(v, 10)
    if v and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
        raise ApiError(400, "{label}格式应为 YYYY-MM-DD", label=label)
    return v


STATION_LICENSE_FIELDS = {"number": ("text", 40), "call": ("callopt", None), "kind": ("enum", {"fixed", "area"}),
                          "site": ("text", 120), "freqs": ("text", 120), "hf_max": ("power", None),
                          "vhf_max": ("power", None), "issued": ("date", None), "expires": ("date", None),
                          "authority": ("text", 60), "primary": ("bool", None), "note": ("text", 120)}


def clean_station_license(data):
    data = data if isinstance(data, dict) else {}
    out = {"id": re.sub(r"[^a-z0-9]", "", str(data.get("id", "")))[:16] or secrets.token_hex(4)}
    for k, (kind, arg) in STATION_LICENSE_FIELDS.items():
        if kind == "date":
            out[k] = clean_date(data.get(k), T_("日期"))
        elif kind == "bool":
            out[k] = bool(data.get(k))
        else:
            out[k] = clean_value(k, kind, arg, data.get(k))
    if not out["number"] and not out["call"]:
        raise ApiError(400, "电台执照至少需要执照编号或呼号")
    out["kind"] = out["kind"] or "fixed"
    return out


def clean_cert(data):
    data = data if isinstance(data, dict) else {}
    out = {}
    for k, (kind, arg) in CERT_FIELDS.items():
        v = data.get(k)
        if kind == "date":
            out[k] = clean_date(v, T_("发证日期"))
        elif kind == "bool":
            out[k] = bool(v)
        else:
            out[k] = clean_value(k, kind, arg, v)
    out["class"] = out["class"] if out["class"] in ("A", "B", "B_OLD", "C") else ""
    return out
OPERATOR_FIELDS = {"name": ("text", 30), "call": ("callopt", None), "trainee": ("bool", None), "note": ("text", 120)}
RIG_FIELDS = {"name": ("text", 60), "sn": ("text", 60), "approval": ("text", 60), "note": ("text", 120)}
ANTENNA_FIELDS = {"name": ("text", 60), "note": ("text", 120)}
ADDRESS_FIELDS = {"name": ("text", 30), "home": ("bool", None), "province": ("text", 30), "city": ("text", 40),
                  "district": ("text", 40), "landmark": ("text", 120), "grid": ("grid", None)}
PROFILE_FIELDS = {"name": ("text", 30), "type": ("enum", {"fixed", "mobile", "portable", "field"}),
                  "call": ("callopt", None), "rig": ("id", None), "antenna": ("id", None), "address": ("id", None),
                  "operator": ("id", None), "license": ("id", None)}
POWER_GROUPS = ["SSB", "CW", "AM", "FM", "DIGI"]


def clean_obj(data, spec):
    if not isinstance(data, dict):
        raise ApiError(400, "格式不正确")
    out = {"id": re.sub(r"[^a-z0-9]", "", str(data.get("id", "")))[:16] or secrets.token_hex(4)}
    for k, (kind, arg) in spec.items():
        if kind == "bool":
            out[k] = bool(data.get(k))
        elif kind == "id":
            out[k] = re.sub(r"[^a-z0-9]", "", str(data.get(k) or ""))[:16]
        else:
            out[k] = clean_value(k, kind, arg, data.get(k))
    return out


def clean_list(items, fn, limit, label):
    if not isinstance(items, list) or len(items) > limit:
        raise ApiError(400, "{label}最多 {limit} 个", label=label, limit=limit)
    return [fn(x) for x in items]


def clean_me(data):
    if not isinstance(data, dict):
        raise ApiError(400, "格式不正确")
    me = {"call": clean_value("call", "callopt", None, data.get("call")), "name": clean_text(data.get("name"), 30),
          "license": clean_cert(data.get("license"))}
    me["calls"] = [c for c in clean_list(data.get("calls", []), lambda x: clean_obj(x, CALL_ENTRY_FIELDS), 20, "异地呼号")
                   if c["call"]]
    return me


def clean_operator(data):
    o = clean_obj(data, OPERATOR_FIELDS)
    if not o["name"] and not o["call"]:
        raise ApiError(400, "操作员需要姓名或呼号")
    o["calls"] = [c for c in clean_list(data.get("calls", []), lambda x: clean_obj(x, CALL_ENTRY_FIELDS), 20, "异地呼号")
                  if c["call"]]
    o["license"] = clean_cert(data.get("license"))
    return o


def clean_rig(data):
    r = clean_obj(data, RIG_FIELDS)
    if not r["name"]:
        raise ApiError(400, "请填写设备名称或型号")
    power = data.get("power") if isinstance(data.get("power"), dict) else {}
    r["power"] = {}
    for g in POWER_GROUPS:
        row = power.get(g) if isinstance(power.get(g), dict) else {}
        r["power"][g] = {b: clean_value("power", "power", None, row.get(b)) for b in ("hf", "vhf")}
    return r


def clean_address(data):
    a = clean_obj(data, ADDRESS_FIELDS)
    a["province"] = R.full_province(a["province"])
    a["name"] = a["name"] or join_place(a["city"], a["district"]) or "地址"
    return a


def clean_profile(data):
    p = clean_obj(data, PROFILE_FIELDS)
    p["type"] = p["type"] or "fixed"
    p["name"] = p["name"] or {"fixed": "固定台", "mobile": "车载", "portable": "便携", "field": "野外"}[p["type"]]
    return p


SETTING_LISTS = {
    "operators": (clean_operator, 50, "操作员"),
    "rigs": (clean_rig, 50, "设备"),
    "antennas": (lambda x: clean_obj(x, ANTENNA_FIELDS), 50, "天线"),
    "addresses": (clean_address, 50, "常用地址"),
    "profiles": (clean_profile, 20, "台站配置"),
    "licenses": (clean_station_license, 20, "电台执照"),
}


# --------------------------------------------------------------------------- #
#  ADIF
# --------------------------------------------------------------------------- #

ADIF_TAG = re.compile(rb"<([A-Za-z0-9_]+)(?::(\d+))?(?::[A-Za-z])?>")


def parse_adif(raw):
    records, current = [], {}
    pos = 0
    if not raw.lstrip().startswith(b"<"):
        eoh = re.search(rb"<eoh>", raw, re.I)
        pos = eoh.end() if eoh else 0
    while True:
        m = ADIF_TAG.search(raw, pos)
        if not m:
            break
        name = m.group(1).decode("ascii").upper()
        if name in ("EOR", "EOH"):
            if name == "EOR" and current:
                records.append(current)
            current = {}
            pos = m.end()
            continue
        length = int(m.group(2) or 0)
        value = raw[m.end(): m.end() + length]
        pos = m.end() + length
        try:
            current[name] = value.decode("utf-8")
        except UnicodeDecodeError:
            current[name] = value.decode("latin-1")
    return records


def adif_to_qso(rec):
    date = rec.get("QSO_DATE", "").strip()
    time_on = (rec.get("TIME_ON", "").strip() + "000000")[:6]
    if not re.fullmatch(r"\d{8}", date) or not re.fullmatch(r"\d{6}", time_on):
        raise ApiError(400, "缺少有效的 QSO_DATE / TIME_ON")
    mode = rec.get("MODE", "").upper().strip()
    sub = rec.get("SUBMODE", "").upper().strip()
    if mode == "DSTAR":
        disp = "D-STAR"
    elif sub and mode in R.ADIF_SUBMODE_PARENTS:
        disp = sub
    else:
        disp = mode
    data = {"call": rec.get("CALL", ""),
            "ts": f"{date[:4]}-{date[4:6]}-{date[6:]} {time_on[:2]}:{time_on[2:4]}:{time_on[4:]}",
            "freq": rec.get("FREQ", "").strip() or None, "band": rec.get("BAND", "").strip().lower(),
            "mode": disp if MODE_RE.match(disp) else "",
            "qso_type": "SWL" if rec.get("SWL", "").upper() == "Y" else "",
            "time_off": rec.get("TIME_OFF", ""),
            "country": rec.get("APP_QSOLOG_COUNTRY") or rec.get("COUNTRY", "")}
    for col, adif in ADIF_OF.items():
        tag = app_tag(adif)
        if tag in rec:
            data[col] = rec[tag]
    if not data.get("comment") and rec.get("NOTES"):
        data["comment"] = rec["NOTES"]
    if data["band"] not in R.BAND_NAMES:
        data["band"] = ""
    # 外部日志里格式不规范的可选字段直接丢弃，不让整条记录失败
    for col, kind, arg, _ in FIELDS:
        if col in data and kind not in ("call", "ts", "band", "mode"):
            try:
                clean_value(col, kind, arg, data[col])
            except ApiError:
                data[col] = ""
    qso = clean_qso(data)
    known = {app_tag(a) for a in ADIF_OF.values()} | ADIF_HANDLED | {"APP_QSOLOG_COUNTRY"}
    extra = {k: v[:500] for k, v in rec.items() if k not in known and re.fullmatch(r"[A-Z0-9_]{1,40}", k)}
    return qso, extra


def adif_field(name, value):
    if value is None or value == "":
        return ""
    value = str(value)
    return f"<{name}:{len(value.encode('utf-8'))}>{value} "


def fmt_freq(f):
    return f"{f:.6f}".rstrip("0").rstrip(".") if f else ""


def qso_to_adif(row):
    q = row_to_qso(row)
    ts = q["ts"]
    mode, sub = R.MODE_TO_ADIF.get(q["mode"], (q["mode"], ""))
    parts = [adif_field("CALL", q["call"]),
             adif_field("QSO_DATE", ts[:10].replace("-", "")),
             adif_field("TIME_ON", ts[11:19].replace(":", "")),
             adif_field("FREQ", fmt_freq(q["freq"])),
             adif_field("BAND", q["band"]),
             adif_field("MODE", mode), adif_field("SUBMODE", sub)]
    if q["time_off"]:
        off = q["time_off"].replace(":", "")
        day = dt.date.fromisoformat(ts[:10])
        if off < ts[11:19].replace(":", ""):
            day += dt.timedelta(days=1)
        parts += [adif_field("QSO_DATE_OFF", day.strftime("%Y%m%d")), adif_field("TIME_OFF", off)]
    if q["qso_type"] == "SWL":
        parts.append(adif_field("SWL", "Y"))
    country = q["country"]
    if country.isascii():
        parts.append(adif_field("COUNTRY", country))
    else:
        parts.append(adif_field("COUNTRY", R.EN_OF_ZH.get(country, "")))
        parts.append(adif_field("APP_QSOLOG_COUNTRY", country))
    if q["distance"]:
        parts.append(adif_field("DISTANCE", f"{q['distance']:.0f}"))
    for col, adif in ADIF_OF.items():
        if col == "call":
            continue
        val = q[col]
        if col == "freq_rx":
            val = fmt_freq(val)
        parts.append(adif_field(app_tag(adif), val))
    try:
        extra = json.loads(row["extra"] or "{}")
    except (ValueError, IndexError, KeyError):
        extra = {}
    for k, v in extra.items():
        parts.append(adif_field(k, v))
    return "".join(p for p in parts if p) + "<EOR>\n"


# --------------------------------------------------------------------------- #
#  查询与统计
# --------------------------------------------------------------------------- #

SEARCH_COLS = ["call", "name", "qth", "comment", "country", "grid", "province", "city", "district",
               "landmark", "rpt_name", "sat_name", "heard_with", "sota_ref", "pota_ref", "contest_id", "net", "qsl_ref"]


def build_filter(params):
    where, args = [], []
    q = params.get("q", "").strip()
    if q:
        like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append("(" + " OR ".join(f"{c} LIKE ? ESCAPE '\\'" for c in SEARCH_COLS) + ")")
        args += [like] * len(SEARCH_COLS)
    band = params.get("band", "")
    if band.startswith("cat:") and band[4:] in R.BAND_CATS:
        names = R.BAND_CATS[band[4:]]
        where.append("band IN (" + ",".join("?" * len(names)) + ")")
        args += names
        params = dict(params, band="")
    for key, col in (("band", "band"), ("mode", "mode"), ("province", "province")):
        if params.get(key):
            where.append(f"{col} = ?")
            args.append(params[key].upper() if key == "mode" else params[key])
    if params.get("from"):
        where.append("ts >= ?")
        args.append(params["from"][:10] + " 00:00:00")
    if params.get("to"):
        where.append("ts <= ?")
        args.append(params["to"][:10] + " 23:59:59")
    qsl = params.get("qsl")
    if qsl == "pending":
        where.append("qsl_rcvd <> 'Y' AND lotw_rcvd <> 'Y' AND eqsl_rcvd <> 'Y'")
    elif qsl == "confirmed":
        where.append("(qsl_rcvd = 'Y' OR lotw_rcvd = 'Y' OR eqsl_rcvd = 'Y')")
    typ = params.get("type")
    if typ == "qso":
        where.append("qso_type <> 'SWL'")
    elif typ == "swl":
        where.append("qso_type = 'SWL'")
    if params.get("net"):
        where.append("net = ?")
        args.append(clean_text(params["net"], 60))
    via = params.get("via")
    if via == "direct":
        where.append("via = ''")
    elif via in ("RPT", "SAT", "NET"):
        where.append("via = ?")
        args.append(via)
    return ("WHERE " + " AND ".join(where)) if where else "", args


# 法规地区：功率合规、操作证等级、合规打印格式只内置了中国大陆的规定；选其他地区时不做这些检查
REG_REGIONS = ("CN", "HK", "MO", "TW", "OTHER")


_REG_CACHE = [0.0, "CN"]


def reg_region():
    # 统计时每条记录都要问一次：读一次数据库后缓存 5 秒（改设置时立即更新）
    now = time.monotonic()
    if now - _REG_CACHE[0] > 5:
        v = get_setting("reg_region", "CN")
        _REG_CACHE[:] = [now, v if v in REG_REGIONS else "CN"]
    return _REG_CACHE[1]


def power_issue(row, lic):
    if row["qso_type"] == "SWL" or reg_region() != "CN":
        return None
    if callable(lic):
        lic = lic(row)
    return R.power_check(row["freq"], row["band"], row["power"], lic)


def stats():
    lic = LicenseResolver()
    with connect() as conn:
        def one(sql, *a):
            return conn.execute(sql, a).fetchone()[0]
        Q = "qso_type <> 'SWL'"
        now = dt.datetime.now(dt.timezone.utc)
        year, month = now.strftime("%Y"), now.strftime("%Y-%m")
        res = {
            "total": one(f"SELECT COUNT(*) FROM qso WHERE {Q}"),
            "swl": one("SELECT COUNT(*) FROM qso WHERE qso_type='SWL'"),
            "calls": one(f"SELECT COUNT(DISTINCT base_call) FROM qso WHERE {Q}"),
            "countries": one(f"SELECT COUNT(DISTINCT country) FROM qso WHERE {Q} AND country <> ''"),
            "dxcc": one(f"SELECT COUNT(DISTINCT dxcc) FROM qso WHERE {Q} AND dxcc <> ''"),
            "this_year": one(f"SELECT COUNT(*) FROM qso WHERE {Q} AND substr(ts,1,4)=?", year),
            "this_month": one(f"SELECT COUNT(*) FROM qso WHERE {Q} AND substr(ts,1,7)=?", month),
            "confirmed": one(f"SELECT COUNT(*) FROM qso WHERE {Q} AND (qsl_rcvd='Y' OR lotw_rcvd='Y' OR eqsl_rcvd='Y')"),
            "first": one(f"SELECT MIN(ts) FROM qso WHERE {Q}"),
            "last": one(f"SELECT MAX(ts) FROM qso WHERE {Q}"),
            "cty_source": CDB.source if CDB else "builtin",
        }

        def group(col, order="n DESC", limit=None):
            sql = f"SELECT {col} AS k, COUNT(*) AS n FROM qso WHERE {Q} AND {col}<>'' GROUP BY {col} ORDER BY {order}"
            if limit:
                sql += f" LIMIT {int(limit)}"
            return [dict(r) for r in conn.execute(sql)]
        order = {b[0]: i for i, b in enumerate(R.BANDS)}
        res["bands"] = sorted(group("band"), key=lambda r: order.get(r["k"], 99))
        res["modes"] = group("mode", limit=10)
        res["countries_top"] = group("country", limit=10)
        prov = {r["k"]: r["n"] for r in group("province") if r["k"] in R.CN_PROVINCES}
        res["provinces"] = [{"k": p, "s": R.PROV_SHORT[p], "n": prov.get(p, 0)} for p in R.CN_PROVINCES]
        res["provinces_worked"] = sum(1 for p in R.CN_PROVINCES if prov.get(p))
        via_names = {"": "直频", "RPT": "中继", "SAT": "卫星", "NET": "网络"}
        res["via"] = [{"k": via_names.get(r["k"], r["k"]), "n": r["n"]} for r in conn.execute(
            f"SELECT via AS k, COUNT(*) AS n FROM qso WHERE {Q} GROUP BY via ORDER BY n DESC")]
        y, m = now.year, now.month
        months = []
        for _ in range(12):
            months.append(f"{y:04d}-{m:02d}")
            m -= 1
            if m == 0:
                y, m = y - 1, 12
        months.reverse()
        counts = {r["k"]: r["n"] for r in conn.execute(
            f"SELECT substr(ts,1,7) AS k, COUNT(*) AS n FROM qso WHERE {Q} AND ts >= ? GROUP BY k",
            (months[0] + "-01",))}
        res["months"] = [{"k": k, "n": counts.get(k, 0)} for k in months]
        hours = {r["k"]: r["n"] for r in conn.execute(
            f"SELECT CAST(substr(ts,12,2) AS INTEGER) AS k, COUNT(*) AS n FROM qso WHERE {Q} GROUP BY k")}
        res["hours"] = [{"k": h, "n": hours.get(h, 0)} for h in range(24)]
        res["farthest"] = None
        far = conn.execute(f"SELECT call, distance, country FROM qso WHERE {Q} AND distance IS NOT NULL "
                           "ORDER BY distance DESC LIMIT 1").fetchone()
        if far:
            res["farthest"] = dict(far)
        res["no_my_grid"] = conn.execute(f"SELECT COUNT(*) FROM qso WHERE {Q} AND grid <> '' AND (my_grid = '' OR my_grid IS NULL)").fetchone()[0]
        res["license_set"] = bool(lic.base["class"] or lic.base["hf_max"] or lic.base["vhf_max"] or lic.by_key)
        res["power_issues"] = 0
        if res["license_set"]:
            for r in conn.execute("SELECT qso_type, freq, band, power, operator, operator_name, license_no FROM qso WHERE power <> ''"):
                if power_issue(r, lic):
                    res["power_issues"] += 1
    return res


# --------------------------------------------------------------------------- #
#  图片库：SSTV、气象卫星云图等，可关联到通联记录
# --------------------------------------------------------------------------- #
IMAGE_KINDS = {"sstv": "SSTV", "fax": "气象传真", "apt": "NOAA APT", "weather": "气象卫星", "other": "其他"}
IMAGE_MAX = 20 * 1024 * 1024


IMAGE_TOTAL_MAX = int(os.environ.get("IMAGE_TOTAL_MB", "4096")) * 1024 * 1024   # 图片库总容量上限
IMAGE_COUNT_MAX = int(os.environ.get("IMAGE_COUNT_MAX", "20000"))


def image_type(data):
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) > 33:
        if data[12:16] != b"IHDR":
            return None
        return "image/png", "png", int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    if data[:3] == b"\xff\xd8\xff":
        w = h = None
        i = 2
        while i + 9 < len(data):      # 找 SOF 段读出宽高
            if data[i] != 0xFF:
                i += 1
                continue
            marker, seg = data[i + 1], int.from_bytes(data[i + 2:i + 4], "big")
            if marker in (0xC0, 0xC1, 0xC2):
                h, w = int.from_bytes(data[i + 5:i + 7], "big"), int.from_bytes(data[i + 7:i + 9], "big")
                break
            i += 2 + seg
        return "image/jpeg", "jpg", w, h
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP" and len(data) >= 30:
        # 读出真实宽高：有损 VP8、无损 VP8L、扩展 VP8X 三种
        fourcc, w, h = data[12:16], None, None
        if fourcc == b"VP8 " and data[23:26] == b"\x9d\x01\x2a":
            w, h = int.from_bytes(data[26:28], "little") & 0x3FFF, int.from_bytes(data[28:30], "little") & 0x3FFF
        elif fourcc == b"VP8L" and data[20] == 0x2F:
            b = int.from_bytes(data[21:25], "little")
            w, h = (b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1
        elif fourcc == b"VP8X":
            w, h = int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1
        if not w or not h or int.from_bytes(data[4:8], "little") + 8 > len(data) + 1:
            return None
        return "image/webp", "webp", w, h
    return None


def clean_image_meta(data, partial=False):
    data = data if isinstance(data, dict) else {}
    out = {}
    if "kind" in data or not partial:
        kind = str(data.get("kind") or "sstv")
        if kind not in IMAGE_KINDS:
            raise ApiError(400, "未知的图片类型")
        out["kind"] = kind
    for k, n in (("title", 80), ("mode", 30), ("note", 500)):
        if k in data or not partial:
            out[k] = clean_text(data.get(k), n)
    if "call" in data or not partial:
        out["call"] = clean_value("call", "callopt", None, data.get("call"))
    if "freq" in data or not partial:
        out["freq"] = clean_value("freq", "freq", None, data.get("freq"))
    if "ts" in data or not partial:
        v = str(data.get("ts") or "").strip()
        out["ts"] = parse_ts(v) if v else ""
    if "qso_id" in data or not partial:
        v = data.get("qso_id")
        out["qso_id"] = uint(v)
    return out


def image_row(r):
    d = dict(r)
    f = d.pop("file", None) or ""
    # 文件名每张图唯一、上传后不再变：带在地址里，浏览器就可以放心长期缓存（删除后同一 id 被复用也不会串图）
    d["url"] = f"/api/images/{d['id']}/file?v={f.rsplit('.', 1)[0]}"
    d["kind_name"] = IMAGE_KINDS.get(d["kind"], d["kind"])
    return d


# --------------------------------------------------------------------------- #
#  奖状进度与地图
# --------------------------------------------------------------------------- #
CONFIRMED_SQL = "(qsl_rcvd='Y' OR lotw_rcvd='Y' OR eqsl_rcvd='Y')"
VUCC_BANDS = {"6m", "4m", "2m", "1.25m", "70cm", "33cm", "23cm", "13cm", "9cm", "6cm", "3cm"}


def awards():
    """中国省份、DXCC、WAZ（CQ 分区）、WAC（大洲）、网格（含 VUCC）的通联与确认进度，以及地图数据。"""
    cache = {}

    def info(call):
        if call not in cache:
            cache[call] = CDB.lookup(call) if CDB else {}
        return cache[call]

    prov, dxcc, zones, conts, grids, vucc, points = {}, {}, {}, {}, {}, {}, {}
    unplaced = [0]
    with connect() as conn:
        rows = conn.execute(f"SELECT call, ts, band, mode, country, province, dxcc, cont, cqz, grid, "
                            f"{CONFIRMED_SQL} AS ok FROM qso WHERE qso_type <> 'SWL'").fetchall()
        mygrid = conn.execute("SELECT my_grid, COUNT(*) n FROM qso WHERE my_grid<>'' GROUP BY my_grid "
                              "ORDER BY n DESC LIMIT 1").fetchone()

    def mark(table, key, ok, label=None):
        if not key:
            return
        t = table.setdefault(key, {"k": key, "label": label or key, "n": 0, "ok": False})
        t["n"] += 1
        t["ok"] = t["ok"] or bool(ok)

    for r in rows:
        ok = r["ok"]
        if r["province"] in R.CN_PROVINCES:
            mark(prov, r["province"], ok)
        i = info(r["call"])
        country = r["country"] or i.get("country", "")
        key = (r["dxcc"] or str(i.get("dxcc") or "")) if r["country"] == i.get("country") or not r["country"] else ""
        mark(dxcc, f"#{key}" if key else country, ok, country)
        cont = r["cont"] or i.get("cont", "") or R.continent_of(country, r["call"])
        if cont in R.CONTINENTS:
            mark(conts, cont, ok, R.CONTINENTS[cont])
        z = str(r["cqz"] or i.get("cqz") or "")
        if uint(z) is not None and 1 <= int(z) <= 40:
            mark(zones, int(z), ok)
        g = (r["grid"] or "")[:4].upper()
        loc = None
        if len(g) == 4 and R.GRID_RE.match(g):
            mark(grids, g, ok)
            if r["band"] in VUCC_BANDS:
                mark(vucc, g, ok)
            c = R.grid_center(g)
            loc = (g, "grid", g, c)
        elif r["province"] in R.PROVINCE_CAPITALS:
            loc = ("P:" + r["province"], "prov", R.PROV_SHORT[r["province"]], R.PROVINCE_CAPITALS[r["province"]])
        elif country:
            c = R.country_point(country, r["call"])
            if c:
                loc = ("C:" + country + ("AS" if c == (55.03, 82.92) else ""), "country", country, c)
        if loc:
            p = points.setdefault(loc[0], {"g": loc[2], "kind": loc[1], "lat": round(loc[3][0], 2), "lon": round(loc[3][1], 2),
                                           "n": 0, "ok": False, "calls": [], "bands": set(), "last": ""})
            p["n"] += 1
            p["ok"] = p["ok"] or bool(ok)
            if r["call"] not in p["calls"] and len(p["calls"]) < 4:
                p["calls"].append(r["call"])
            if r["band"]:
                p["bands"].add(r["band"])
            p["last"] = max(p["last"], r["ts"])
        else:
            unplaced[0] += 1

    def summary(table, total=None):
        items = sorted(table.values(), key=lambda x: (-x["n"], str(x["k"])))
        return {"worked": len(items), "confirmed": sum(1 for x in items if x["ok"]), "total": total, "items": items}

    for p in points.values():
        p["bands"] = sorted(p["bands"])
    home = R.grid_center(mygrid["my_grid"]) if mygrid else None
    return {
        "provinces": {**summary(prov, len(R.CN_PROVINCES)),
                      "all": [{"k": p, "s": R.PROV_SHORT[p], "n": prov.get(p, {}).get("n", 0),
                               "ok": prov.get(p, {}).get("ok", False)} for p in R.CN_PROVINCES]},
        "dxcc": summary(dxcc, 340),
        "waz": {**summary(zones, 40), "all": [{"k": z, "n": zones.get(z, {}).get("n", 0),
                                                "ok": zones.get(z, {}).get("ok", False)} for z in range(1, 41)]},
        "wac": {**summary(conts, 6), "all": [{"k": c, "label": R.CONTINENTS[c], "n": conts.get(c, {}).get("n", 0),
                                              "ok": conts.get(c, {}).get("ok", False)} for c in ("AS", "EU", "AF", "NA", "SA", "OC")]},
        "grids": summary(grids),
        "vucc": summary(vucc, 100),
        "map": {"points": sorted(points.values(), key=lambda p: -p["n"]),
                "home": {"grid": mygrid["my_grid"], "lat": home[0], "lon": home[1]} if home else None,
                "unplaced": unplaced[0], "total": len(rows)},
        "cty_source": CDB.source if CDB else "builtin",
    }


# --------------------------------------------------------------------------- #
#  比赛：流水号、比赛内查重、Cabrillo 导出
# --------------------------------------------------------------------------- #
CAB_MODE = {"SSB": "PH", "USB": "PH", "LSB": "PH", "AM": "PH", "FM": "PH", "CW": "CW", "RTTY": "RY"}


def contest_info(contest_id, call=""):
    contest_id = clean_text(contest_id, 40).upper()
    with connect() as conn:
        ids = [dict(r) for r in conn.execute(
            "SELECT contest_id AS id, COUNT(*) AS n, MAX(ts) AS last FROM qso WHERE contest_id<>'' "
            "GROUP BY contest_id ORDER BY last DESC LIMIT 30")]
        out = {"contests": ids, "id": contest_id}
        if contest_id:
            rows = conn.execute("SELECT stx FROM qso WHERE contest_id=?", (contest_id,)).fetchall()
            nums = [int(m.group()) for r in rows for m in [re.search(r"\d+", r["stx"] or "")] if m]
            out["count"] = len(rows)
            out["next_serial"] = (max(nums) + 1) if nums else 1
            if call:
                base = R.base_call(call)
                out["worked"] = [[r["band"], r["mode"]] for r in conn.execute(
                    "SELECT DISTINCT band, mode FROM qso WHERE contest_id=? AND (call=? OR call=?)", (contest_id, call, base))]
    return out


# NCDXF / IARU 国际信标的呼号（与 calc.js 里的时刻表一致）
BEACON_CALLS = ("4U1UN", "VE8AT", "W6WX", "KH6RS", "ZL6B", "VK6RBP", "JA2IGY", "RR9O", "VR2B", "4S7B", "ZS6DN", "5Z4B",
                "4X6TU", "OH2B", "CS3B", "LU4AA", "OA4B", "YV5B")


def beacon_info():
    """各信标在各波段收听到的次数和最近一次（守听记录）。"""
    with connect() as conn:
        rows = conn.execute(
            "SELECT base_call AS call, band, COUNT(*) AS n, MAX(ts) AS last FROM qso WHERE qso_type='SWL' AND base_call IN ("
            + ",".join("?" * len(BEACON_CALLS)) + ") GROUP BY base_call, band", BEACON_CALLS).fetchall()
    return {"heard": [dict(r) for r in rows]}


def net_info(name, since="", call=""):
    """中继点名：最近的点名活动；某个点名本场（since 之后）的报到名单；某个呼号本场是否已报到。"""
    name = clean_text(name, 60)
    since = since if re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}", since or "") else ""
    with connect() as conn:
        nets = [dict(r) for r in conn.execute(
            "SELECT net AS name, COUNT(*) AS n, MAX(ts) AS last FROM qso WHERE net<>'' GROUP BY net ORDER BY last DESC LIMIT 30")]
        out = {"nets": nets, "name": name}
        if name:
            args = [name] + ([since] if since else [])
            rows = conn.execute("SELECT id, call, ts, rst_sent, rst_rcvd, name, city, district, qth, rpt_name FROM qso WHERE net=?"
                                + (" AND ts>=?" if since else "") + " ORDER BY ts ASC, id ASC", args).fetchall()
            out["checkins"] = [dict(r) for r in rows]
            out["count"] = len(rows)
            if call:
                base = R.base_call(call)
                out["dupe"] = any(r["call"] in (call, base) or R.base_call(r["call"]) == base for r in rows)
    return out


def cabrillo(contest_id, rows):
    me = get_json_setting("me", {})
    calls = collections.Counter(r["station_call"] or me.get("call", "") for r in rows)
    mycall = calls.most_common(1)[0][0] if calls else me.get("call", "")
    modes = {CAB_MODE.get(r["mode"], "DG") for r in rows}
    powers = [float(r["power"]) for r in rows if re.fullmatch(r"\d+(\.\d+)?", r["power"] or "")]
    top = max(powers) if powers else None
    grids = collections.Counter(r["my_grid"][:4] for r in rows if r["my_grid"])
    ops = sorted({r["operator"] for r in rows if r["operator"] and r["operator"] != mycall})
    lines = ["START-OF-LOG: 3.0", f"CONTEST: {contest_id}", f"CALLSIGN: {mycall}",
             "CATEGORY-OPERATOR: " + ("MULTI-OP" if ops else "SINGLE-OP"), "CATEGORY-BAND: ALL",
             "CATEGORY-MODE: " + (next(iter(modes)) if len(modes) == 1 else "MIXED").replace("PH", "SSB").replace("RY", "RTTY").replace("DG", "DIGI"),
             "CATEGORY-POWER: " + ("HIGH" if top and top > 100 else "QRP" if top is not None and top <= 5 else "LOW"),
             "CLAIMED-SCORE: ", f"CREATED-BY: QSO Log {APP_VERSION}"]
    if me.get("name"):
        lines.append(f"NAME: {me['name']}")
    if grids:
        lines.append(f"GRID-LOCATOR: {grids.most_common(1)[0][0]}")
    if ops:
        lines.append("OPERATORS: " + " ".join([mycall] + ops))
    for r in rows:
        try:
            khz = str(int(round(float(r["freq"]) * 1000)))
        except (TypeError, ValueError):
            lo = next((b[1] for b in R.BANDS if b[0] == r["band"]), None)
            khz = str(int(lo * 1000)) if lo and lo < 30 else (str(int(lo)) if lo else "")
        mode = CAB_MODE.get(r["mode"], "DG")
        rst_def = "599" if mode in ("CW", "RY") else "59"
        ts = r["ts"]
        sent = (r["rst_sent"] or rst_def).replace(" ", "")
        rcvd = (r["rst_rcvd"] or rst_def).replace(" ", "")
        lines.append(f"QSO: {khz:>5} {mode} {ts[:10]} {ts[11:13]}{ts[14:16]} {(r['station_call'] or mycall):<13} "
                     f"{sent:<3} {(r['stx'] or '').replace(' ', '_'):<6} {r['call']:<13} {rcvd:<3} {(r['srx'] or '').replace(' ', '_'):<6}".rstrip())
    lines.append("END-OF-LOG:")
    return "\r\n".join(lines) + "\r\n"


# --------------------------------------------------------------------------- #
#  备份
# --------------------------------------------------------------------------- #

def make_backup(dest):
    """在线备份数据库。备份文件里不保留登录会话，别人拿到备份也无法借此登录。"""
    src = connect()
    try:
        dst = sqlite3.connect(dest)
        with dst:
            src.backup(dst)
        with dst:
            dst.execute("DELETE FROM sessions")
            dst.execute("DELETE FROM settings WHERE key=?", (WRAP_SETTING,))   # 私钥的解密钥匙不进备份
            if dst.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mcp_keys'").fetchone():
                dst.execute("DELETE FROM mcp_keys")
        dst.close()
    finally:
        src.close()


# --------------------------------------------------------------------------- #
#  完整备份（zip：数据库 + 图片 + 上传的 cty 文件）与恢复
# --------------------------------------------------------------------------- #
RESTORE_MAX = 2 * 1024 * 1024 * 1024          # 上传的备份文件上限 2 GB
RESTORE_UNPACKED_MAX = 4 * 1024 * 1024 * 1024  # 解压后合计上限 4 GB（防压缩炸弹）
IMAGE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,80}\.(png|jpg|webp)$")
RESTORE_LOCK = threading.Lock()


def build_full_backup(dest_zip):
    """把数据库（一致性快照）、图片和上传的 cty 文件打包成 zip。"""
    tmpdb = dest_zip + ".db"
    make_backup(tmpdb)
    try:
        images = sorted(n for n in os.listdir(IMAGE_DIR) if IMAGE_NAME_RE.match(n)) if os.path.isdir(IMAGE_DIR) else []
        with zipfile.ZipFile(dest_zip, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("manifest.json", json.dumps({"app": "QSOLog", "version": APP_VERSION, "created": now_iso(),
                                                    "images": len(images)}, ensure_ascii=False))
            z.write(tmpdb, "qsolog.db")
            for name in R.CountryDB.FILES:
                path = os.path.join(DATA_DIR, name)
                if os.path.exists(path):
                    z.write(path, name)
            for name in images:   # 图片本身已经压缩，按存储方式放入
                z.write(os.path.join(IMAGE_DIR, name), "images/" + name, compress_type=zipfile.ZIP_STORED)
    finally:
        if os.path.exists(tmpdb):
            retry_locked(os.remove, tmpdb)


def check_db_file(path):
    """恢复前检查：必须是完整的 SQLite 数据库，并且是 QSO Log 的数据库。"""
    try:
        conn = sqlite3.connect(f"file:{urllib.parse.quote(path)}?mode=ro", uri=True)
        try:
            if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ApiError(400, "备份里的数据库已损坏")
            tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {"qso", "settings"} <= tables:
                raise ApiError(400, "这不是 QSO Log 的数据库备份")
            n = conn.execute("SELECT COUNT(*) FROM qso").fetchone()[0]
        finally:
            conn.close()
    except sqlite3.DatabaseError:
        raise ApiError(400, "这不是有效的数据库文件") from None
    return n


def retry_locked(fn, *args):
    """Windows 上文件被别的连接短暂占用时，替换 / 删除会报 PermissionError：稍等再试几次（Linux 不会出现）。"""
    for i in range(30):
        try:
            return fn(*args)
        except PermissionError:
            if i == 29:
                raise
            import gc
            gc.collect()   # 让已经用完、还没回收的数据库连接尽快关掉
            time.sleep(0.1)


def restore_from(upload_path):
    """从上传的 .zip（完整备份）或 .db（数据库备份）恢复。恢复前自动把当前数据另存到 backups/。"""
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
    work = os.path.join(DATA_DIR, f".restore-{secrets.token_hex(4)}")
    os.makedirs(work)
    try:
        with open(upload_path, "rb") as f:
            head = f.read(16)
        images_dir, cty_files = None, {}
        if head.startswith(b"SQLite format 3\x00"):
            db_path = upload_path
        elif head.startswith(b"PK"):
            try:
                z = zipfile.ZipFile(upload_path)
            except zipfile.BadZipFile:
                raise ApiError(400, "备份文件已损坏") from None
            with z:
                infos = z.infolist()
                if len(infos) > 50000:
                    raise ApiError(400, "备份文件里的文件太多")
                if sum(i.file_size for i in infos) > RESTORE_UNPACKED_MAX:
                    raise ApiError(400, "备份文件解压后过大")
                names = {i.filename for i in infos}
                if "qsolog.db" not in names:
                    raise ApiError(400, "这不是 QSO Log 的完整备份（缺少数据库）")
                images_dir = os.path.join(work, "images")
                os.makedirs(images_dir)
                for info in infos:
                    name = info.filename
                    if info.is_dir() or name == "manifest.json":
                        continue
                    # 只接受预期的文件名，杜绝 ../ 路径穿越和覆盖任意文件
                    if name == "qsolog.db":
                        target = os.path.join(work, "qsolog.db")
                    elif name in R.CountryDB.FILES:
                        target = os.path.join(work, name)
                        cty_files[name] = target
                    elif name.startswith("images/") and IMAGE_NAME_RE.match(name[7:]):
                        target = os.path.join(images_dir, name[7:])
                    else:
                        continue
                    if info.file_size > RESTORE_MAX or (info.compress_size and info.file_size / max(1, info.compress_size) > 200):
                        raise ApiError(400, "备份里的 {name} 异常（疑似压缩炸弹）", name=name)
                    with z.open(info) as src, open(target, "wb") as dst:
                        shutil.copyfileobj(src, dst, 1024 * 1024)
            db_path = os.path.join(work, "qsolog.db")
        else:
            raise ApiError(400, "请上传 QSO Log 的完整备份（.zip）或数据库备份（.db）")
        count = check_db_file(db_path)

        with RESTORE_LOCK:
            # 1. 当前数据另存一份
            make_backup(os.path.join(BACKUP_DIR, f"qsolog-before-restore-{stamp}.db"))
            # 2. 替换数据库：先把当前 WAL 写回主文件，再原子替换，最后删掉旧的 WAL / SHM
            conn = connect()   # 用完立即关掉：Windows 上数据库文件开着时不能被替换
            try:
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            finally:
                conn.close()
            keep_wrap = get_setting(WRAP_SETTING)   # 证书私钥还在本机，恢复数据库后要能继续解开
            staged = DB_PATH + ".restore"
            shutil.copyfile(db_path, staged)
            fsync_path(staged)
            retry_locked(os.replace, staged, DB_PATH)
            fsync_dir(DATA_DIR)
            for ext in ("-wal", "-shm"):
                try:
                    os.remove(DB_PATH + ext)
                except OSError:
                    pass
            # 3. 图片：完整备份时整体替换，旧图片移到 backups/ 里保留
            if images_dir is not None:
                if os.path.isdir(IMAGE_DIR) and os.listdir(IMAGE_DIR):
                    shutil.move(IMAGE_DIR, os.path.join(BACKUP_DIR, f"images-before-restore-{stamp}"))
                elif os.path.isdir(IMAGE_DIR):
                    os.rmdir(IMAGE_DIR)
                shutil.move(images_dir, IMAGE_DIR)
                for name in R.CountryDB.FILES:
                    path = os.path.join(DATA_DIR, name)
                    if os.path.exists(path):
                        os.remove(path)
                for name, path in cty_files.items():
                    shutil.copyfile(path, os.path.join(DATA_DIR, name))
            # 4. 旧版本的备份也能恢复：按当前版本升级数据库结构
            CDB.load()
            init_db()
            with connect() as conn:   # 恢复的数据库里如果带着别处的登录会话或 MCP 密钥，一律作废
                conn.execute("DELETE FROM sessions")
                conn.execute("DELETE FROM mcp_keys")
            if keep_wrap:
                set_setting(WRAP_SETTING, keep_wrap)
        log.info("已从备份恢复：%d 条记录%s", count, "，含图片" if images_dir is not None else "")
        return {"ok": True, "qsos": count, "images": images_dir is not None, "saved_as": f"qsolog-before-restore-{stamp}.db"}
    finally:
        shutil.rmtree(work, ignore_errors=True)


SNAPSHOT_KEEP = 10


def prune_backups():
    """每天的自动备份（qsolog-YYYYMMDD.db）保留 BACKUP_KEEP 份；升级、恢复、批量删除前的快照（qsolog-before-*）按时间另外保留最近 10 份。"""
    items = list_backups()
    daily = [b for b in items if re.fullmatch(r"qsolog-\d{8}\.db", b["name"])]
    snaps = sorted((b for b in items if b["name"].startswith("qsolog-before-")),
                   key=lambda b: os.path.getmtime(os.path.join(BACKUP_DIR, b["name"])), reverse=True)
    for old in daily[BACKUP_KEEP:] + snaps[SNAPSHOT_KEEP:]:
        try:
            os.remove(os.path.join(BACKUP_DIR, old["name"]))
        except OSError:
            pass


def list_backups():
    try:
        names = sorted((n for n in os.listdir(BACKUP_DIR) if n.endswith(".db")), reverse=True)
    except FileNotFoundError:
        return []
    out = []
    for n in names:
        st = os.stat(os.path.join(BACKUP_DIR, n))
        out.append({"name": n, "size": st.st_size,
                    "time": dt.datetime.fromtimestamp(st.st_mtime, dt.timezone.utc).strftime("%Y-%m-%d %H:%M")})
    return out


def backup_loop():
    while True:
        try:
            name = "qsolog-" + dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d") + ".db"
            path = os.path.join(BACKUP_DIR, name)
            if (POWER.get("check") or {}).get("ok") is False:
                # 数据库自检没通过时不做自动备份，也不轮换旧备份，避免好的备份被坏数据挤掉
                log.warning("数据库自检未通过，暂停自动备份，旧备份全部保留")
                time.sleep(3600)
                continue
            if not os.path.exists(path):
                tmp = path + ".tmp"
                if shutil.disk_usage(BACKUP_DIR).free < LOW_DISK // 3:
                    log.warning("存储空间不足，跳过今天的自动备份")
                    time.sleep(3600)
                    continue
                make_backup(tmp)
                fsync_path(tmp)
                os.replace(tmp, path)
                fsync_dir(BACKUP_DIR)
                log.info("自动备份完成：%s", name)
            prune_backups()
        except Exception:  # noqa: BLE001 — 备份失败不应影响主服务
            log.exception("自动备份失败")
        time.sleep(3600)


# --------------------------------------------------------------------------- #
#  HTTP
# --------------------------------------------------------------------------- #

STATIC_TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
                ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
                ".png": "image/png", ".webmanifest": "application/manifest+json",
                ".json": "application/json; charset=utf-8"}
STATIC_FILES = {}


def load_static():
    for name in os.listdir(STATIC_DIR):
        ext = os.path.splitext(name)[1]
        if ext in STATIC_TYPES:
            with open(os.path.join(STATIC_DIR, name), "rb") as f:
                body = f.read()
            # 文本文件在内存里预先压缩一份：首次打开要下载 1 MB 多，经公网 / Tailscale 等慢速链路时能省约 70%
            gz = None
            if ext in (".js", ".css", ".html", ".json", ".svg", ".webmanifest") and len(body) > 1024:
                gz = gzip.compress(body, 9, mtime=0)
                if len(gz) >= len(body) * 0.9:
                    gz = None
            STATIC_FILES[name] = (body, STATIC_TYPES[ext], '"' + hashlib.sha1(body).hexdigest()[:16] + '"', gz)


CSP = ("default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
       "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; "
       "form-action 'self'; frame-ancestors 'none'; manifest-src 'self'")


# --------------------------------------------------------------------------- #
#  在线服务（HamQTH / eQSL / LoTW），默认关闭
# --------------------------------------------------------------------------- #
ONLINE_CLIENT = O.Client(APP_VERSION)
HAMQTH = O.HamQTH(ONLINE_CLIENT)
SYNC_LOCK = threading.Lock()
SOLAR_FAIL = {"at": 0, "error": ""}   # 最近一次获取失败的时间与原因
SOLAR_LOCK = threading.Lock()


def online_config():
    return get_json_setting("online", {})


def mode_family(mode):
    return R.MODE_TO_ADIF.get(mode, (mode, ""))[0]


def callbook_lookup(call, refresh=False):
    cfg = online_config().get("hamqth", {})
    if not cfg.get("enabled"):
        raise ApiError(400, "未启用 HamQTH 查询")
    with connect() as conn:
        data, fresh = O.cache_get(conn, call, "hamqth")
    if data is not None and fresh and not refresh:
        return data, True
    try:
        raw = HAMQTH.lookup(cfg, call, "QSOLog")
    except O.OnlineError as e:
        if data is not None:  # 联网失败时用旧缓存
            return data, True
        raise ApiError(502, I18N.msg_of(e)) from None
    if raw is None and "/" in call:
        try:
            raw = HAMQTH.lookup(cfg, R.base_call(call), "QSOLog")
        except O.OnlineError:
            raw = None
    result = O.normalize_hamqth(raw) if raw else {}
    if result.get("country_en"):
        result["country"] = R.normalize_country(result["country_en"]) or ""
    with connect() as conn:
        O.cache_put(conn, call, "hamqth", result)
    return result, False


def online_sync(service):
    cfg_all = online_config()
    cfg = cfg_all.get(service, {})
    if not cfg.get("enabled"):
        raise ApiError(400, "未启用 {service}", service=O.SERVICES[service]['label'])
    if not SYNC_LOCK.acquire(blocking=False):
        raise ApiError(409, "另一个同步正在进行，请稍候")
    try:
        since = None
        if cfg.get("last_sync"):
            try:
                since = dt.datetime.strptime(cfg["last_sync"], "%Y-%m-%dT%H:%M:%SZ") - dt.timedelta(days=2)
            except ValueError:
                since = None
        started = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        fetch = O.eqsl_download if service == "eqsl" else O.lotw_download
        try:
            body = fetch(ONLINE_CLIENT, cfg, since)
        except O.OnlineError as e:
            raise ApiError(502, I18N.msg_of(e)) from None
        records = parse_adif(body) if body else []
        with connect() as conn:
            result = O.match_confirmations(conn, records, service, R.band_from_freq, mode_family)
        result["since"] = since.strftime("%Y-%m-%d") if since else ""
        result["at"] = started
        cfg_all = online_config()
        item = cfg_all.setdefault(service, {})
        item["last_sync"] = started
        item["last_result"] = {k: result[k] for k in ("total", "matched", "updated", "already")}
        item["last_result"]["unmatched"] = result.get("unmatched_count", 0)
        set_setting("online", json.dumps(cfg_all, ensure_ascii=False))
        log.info("%s 同步：下载 %d 条确认，新确认 %d 条，未匹配 %d 条", service, result["total"],
                 result["updated"], result.get("unmatched_count", 0))
        return result
    finally:
        SYNC_LOCK.release()


# --------------------------------------------------------------------------- #
#  电台联动：WSJT-X / JTDX 自动记录、CAT 读取频率
# --------------------------------------------------------------------------- #
WSJTX_DEFAULT = {"enabled": False, "profile": "", "allow": "", "skip_dupes": True}
CAT_DEFAULT = {"enabled": False, "type": "rigctld", "host": "host.docker.internal", "port": 4532}


def wsjtx_config():
    return {**WSJTX_DEFAULT, **get_json_setting("wsjtx", {})}


def cat_config():
    return {**CAT_DEFAULT, **get_json_setting("cat", {})}


def clean_wsjtx(data, old):
    data = data if isinstance(data, dict) else {}
    out = dict(old)
    if "enabled" in data:
        out["enabled"] = bool(data["enabled"])
    if "skip_dupes" in data:
        out["skip_dupes"] = bool(data["skip_dupes"])
    if "profile" in data:
        out["profile"] = re.sub(r"[^a-z0-9]", "", str(data["profile"] or ""))[:16]
    if "allow" in data:
        ips = [x.strip() for x in str(data["allow"] or "").replace("，", ",").split(",") if x.strip()]
        for ip in ips:
            if not re.fullmatch(r"[0-9a-fA-F:.]{2,45}", ip):
                raise ApiError(400, "来源地址格式不正确：{ip}", ip=ip)
        out["allow"] = ", ".join(ips[:10])
    return out


def clean_cat(data, old):
    data = data if isinstance(data, dict) else {}
    out = dict(old)
    if "enabled" in data:
        out["enabled"] = bool(data["enabled"])
    if "type" in data:
        if data["type"] not in ("rigctld", "flrig"):
            raise ApiError(400, "未知的电台联动方式")
        out["type"] = data["type"]
    if "host" in data:
        host = str(data["host"] or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9.\-:]{1,100}", host):
            raise ApiError(400, "主机地址格式不正确")
        out["host"] = host
    if "port" in data:
        try:
            port = int(data["port"])
        except (TypeError, ValueError):
            raise ApiError(400, "端口格式不正确") from None
        if not 1 <= port <= 65535:
            raise ApiError(400, "端口应在 1–65535 之间")
        out["port"] = port
    return out


def _by_id(items, item_id):
    return next((x for x in items if x.get("id") == item_id), None) if item_id else None


def mode_power_group(mode):
    if mode in ("SSB", "USB", "LSB", "FREEDV"):
        return "SSB"
    if mode in ("CW", "AM"):
        return mode
    if mode in ("FM", "DMR", "C4FM", "D-STAR", "M17"):
        return "FM"
    return "DIGI" if mode else ""


def profile_defaults(profile_id, mode="", freq=None):
    """按台站配置得到“我方”字段，和网页上选择台站配置的效果一致。"""
    me = get_json_setting("me", {})
    profiles = get_json_setting("profiles", [])
    p = _by_id(profiles, profile_id) or (profiles[0] if profiles else {})
    rigs, ants = get_json_setting("rigs", []), get_json_setting("antennas", [])
    addrs, ops = get_json_setting("addresses", []), get_json_setting("operators", [])
    lics = get_json_setting("licenses", [])
    rig, ant, op = _by_id(rigs, p.get("rig")), _by_id(ants, p.get("antenna")), _by_id(ops, p.get("operator"))
    addr = _by_id(addrs, p.get("address"))
    if not addr and (p.get("type") or "fixed") == "fixed":
        addr = next((a for a in addrs if a.get("home")), None)
    lic = _by_id(lics, p.get("license")) or next((x for x in lics if x.get("primary")), None)
    out = {"station_call": p.get("call") or me.get("call", ""),
           "operator": (op or {}).get("call", ""), "operator_name": ((op or {}).get("name") or (op or {}).get("call", "")),
           "license_no": ((lic or {}).get("number") or (lic or {}).get("call", "")),
           "my_rig": (rig or {}).get("name", ""), "my_antenna": (ant or {}).get("name", "")}
    if addr:
        out.update({"my_province": addr.get("province", ""), "my_city": addr.get("city", ""),
                    "my_district": addr.get("district", ""), "my_landmark": addr.get("landmark", ""),
                    "my_grid": addr.get("grid", "")})
    group = mode_power_group(mode)
    if rig and group:
        col = "vhf" if freq and freq >= 30 else "hf"
        out["power"] = ((rig.get("power") or {}).get(group) or {}).get(col, "")
    return out


MY_PLACE_KEYS = ("my_grid", "my_province", "my_city", "my_district", "my_landmark")


def home_place():
    """默认台站配置的我方位置（网格与台址），没有则返回空字典。"""
    d = profile_defaults(None)
    return {k: d.get(k, "") for k in MY_PLACE_KEYS} if d.get("my_grid") else {}


def fill_my_place(q, home):
    """记录没有我方网格时，用本台位置补上（已有的我方位置字段不动），返回是否改动。"""
    if not home or q.get("my_grid"):
        return False
    had_place = any(q.get(k) for k in MY_PLACE_KEYS[1:])
    q["my_grid"] = home["my_grid"]
    if not had_place:
        for k in MY_PLACE_KEYS[1:]:
            q[k] = home.get(k, "")
        q["my_qth"] = join_place(q["my_province"], q["my_city"], q["my_district"], q["my_landmark"])
    q["distance"] = R.distance_km(q["my_grid"], q.get("grid", ""))
    return True


def wsjtx_log_adif(text, source):
    cfg = wsjtx_config()
    results = []
    now = now_iso()
    cols = QSO_COLUMNS + ["extra", "created_at", "updated_at"]
    sql = f"INSERT INTO qso({','.join(cols)}) VALUES({','.join('?' * len(cols))})"
    for rec in parse_adif(text.encode("utf-8")):
        try:
            qso, extra = adif_to_qso(rec)
        except ApiError as e:
            results.append({"status": "error", "call": rec.get("CALL", ""), "message": e.message})
            continue
        for k, v in profile_defaults(cfg.get("profile"), qso["mode"], qso["freq"]).items():
            if v and not qso.get(k):
                qso[k] = v
        qso["my_province"] = R.full_province(qso["my_province"])
        qso["my_qth"] = join_place(qso["my_province"], qso["my_city"], qso["my_district"], qso["my_landmark"])
        qso["distance"] = R.distance_km(qso["my_grid"], qso["grid"])
        extra["APP_QSOLOG_SOURCE"] = source[:40]
        with connect() as conn:
            if cfg.get("skip_dupes", True) and conn.execute(
                    "SELECT 1 FROM qso WHERE call=? AND substr(ts,1,16)=? AND band=? AND mode=? LIMIT 1",
                    (qso["call"], qso["ts"][:16], qso["band"], qso["mode"])).fetchone():
                results.append({"status": "duplicate", "call": qso["call"], "band": qso["band"], "mode": qso["mode"]})
                continue
            cur = conn.execute(sql, [qso[c] for c in QSO_COLUMNS] + [json.dumps(extra, ensure_ascii=False), now, now])
        log.info("%s 自动记录：%s %s %s", source, qso["call"], qso["band"], qso["mode"])
        results.append({"status": "added", "id": cur.lastrowid, "call": qso["call"], "band": qso["band"], "mode": qso["mode"],
                        "ts": qso["ts"]})
    return results


WSJTX = L.WsjtxListener(WSJTX_PORT, wsjtx_log_adif, wsjtx_config)
CAT = L.RigPoller(cat_config)


def start_linkage():
    if wsjtx_config().get("enabled"):
        WSJTX.ensure_started()
    if cat_config().get("enabled"):
        CAT.ensure_started()


def rig_state():
    return CAT.rig_state() or WSJTX.rig_state()


def linkage_payload(lang=None):
    snap = WSJTX.snapshot()
    if snap.get("error"):
        snap["error"] = I18N.tr(snap["error"], lang)
    return {"wsjtx": wsjtx_config(), "cat": cat_config(), "wsjtx_status": snap,
            "cat_status": {"state": CAT.rig_state(), "error": I18N.tr(CAT.error, lang) if CAT.error and cat_config().get("enabled") else ""},
            "rig": rig_state()}


# --------------------------------------------------------------------------- #
#  MCP：密钥与工具
# --------------------------------------------------------------------------- #
MCP_KEY_PREFIX = "qsolog_"
MCP_MAX_KEYS = 20
MCP_EXPIRY_DAYS = (30, 90, 365, 0)
MCP_SSE = {}                    # 旧版 SSE 会话：id -> {"q": 队列, "key": 密钥编号}
MCP_SSE_LOCK = threading.Lock()
MCP_SSE_MAX = 8


def mcp_key_status(row, now=None):
    now = now or time.time()
    return "expired" if row["expires"] and row["expires"] < now else "active"


def mcp_auth(token, ip):
    """校验 Bearer 密钥，返回密钥记录（dict）或 None。"""
    if not token or not token.startswith(MCP_KEY_PREFIX) or len(token) > 120:
        return None
    with connect() as conn:
        row = conn.execute("SELECT * FROM mcp_keys WHERE key_hash=?", (token_hash(token),)).fetchone()
        if not row or mcp_key_status(row) != "active":
            return None
        conn.execute("UPDATE mcp_keys SET last_used=?, last_ip=?, uses=uses+1 WHERE id=?", (time.time(), ip[:60], row["id"]))
    return dict(row)


def mcp_key_alive(key_id):
    with connect() as conn:
        row = conn.execute("SELECT * FROM mcp_keys WHERE id=?", (key_id,)).fetchone()
    return bool(row) and mcp_key_status(row) == "active"


def mcp_key_public(row):
    return {"id": row["id"], "name": row["name"], "prefix": row["prefix"], "scope": row["scope"],
            "created": row["created"], "expires": row["expires"], "last_used": row["last_used"],
            "last_ip": row["last_ip"], "uses": row["uses"], "status": mcp_key_status(row)}


def home_grid():
    home = next((a for a in get_json_setting("addresses", []) if a.get("home")), None)
    return (home or {}).get("grid") or get_setting("my_grid") or ""


def grid_bearing(g1, g2):
    a, b = R.grid_center(g1), R.grid_center(g2)
    if not a or not b:
        return None
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    y = math.sin(lo2 - lo1) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(lo2 - lo1)
    return round((math.degrees(math.atan2(y, x)) + 360) % 360)


QSO_BRIEF = ("id", "ts", "call", "freq", "band", "mode", "power", "rst_sent", "rst_rcvd", "name", "country", "province",
             "city", "grid", "qso_type", "via", "rpt_name", "sat_name", "station_call", "operator", "comment", "distance")


def qso_brief(q):
    out = {k: q.get(k) for k in QSO_BRIEF if q.get(k) not in (None, "", 0)}
    conf = [n for n, k in (("纸卡", "qsl_rcvd"), ("LoTW", "lotw_rcvd"), ("eQSL", "eqsl_rcvd")) if q.get(k) == "Y"]
    if conf:
        out["confirmed_by"] = conf
    if q.get("power_issue"):
        out["power_issue"] = q["power_issue"]
    return out


def qso_full(q):
    return {k: v for k, v in q.items() if v not in (None, "") and not k.startswith("auto_")}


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
            raise ValueError(I18N.Msg("{name} 无法解密（{error}），请重新生成或粘贴证书", name=name, error=e)) from None
    if "PRIVATE KEY-----" in text:
        write_key(name, text)
        log.info("已把明文私钥 %s 改为加密保存", name)
        return text
    raise ValueError(I18N.Msg("{name} 不是私钥文件", name=name))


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
            ctx, err = None, I18N.Msg("证书加载失败：{error}", error=I18N.msg_of(e))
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


def ua_name(ua):
    ua = ua or ""
    plat = next((n for k, n in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"),
                                ("Mac OS X", "Mac"), ("CrOS", "ChromeOS"), ("Linux", "Linux")) if k in ua), "")
    br = next((n for k, n in (("Edg/", "Edge"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"), ("Safari/", "Safari")) if k in ua), "")
    return " · ".join(x for x in (plat, br) if x) or "通行密钥"


PASSKEY_CHALLENGES = {}       # 挑战值 -> (用途, 过期时间, 会话)
PASSKEY_LOCK = threading.Lock()


PASSKEY_MAX = {"get": 500, "create": 50}   # 登录（公开）和添加（需登录）分开存，互不挤占
PASSKEY_PER_IP = 20


def passkey_challenge(kind, session="", ip=""):
    ch = W.b64u(secrets.token_bytes(32))
    now = time.time()
    with PASSKEY_LOCK:
        for k in [k for k, v in PASSKEY_CHALLENGES.items() if v[1] < now]:
            PASSKEY_CHALLENGES.pop(k, None)
        same = [k for k, v in PASSKEY_CHALLENGES.items() if v[0] == kind]
        mine = [k for k in same if PASSKEY_CHALLENGES[k][3] == ip]
        # 满了只淘汰最早的，不清空：刷接口的人挤不掉别人正在进行的登录
        for k in (mine[:len(mine) - PASSKEY_PER_IP + 1] if len(mine) >= PASSKEY_PER_IP else []) + \
                (same[:len(same) - PASSKEY_MAX[kind] + 1] if len(same) >= PASSKEY_MAX[kind] else []):
            PASSKEY_CHALLENGES.pop(k, None)
        PASSKEY_CHALLENGES[ch] = (kind, now + 300, session, ip)
    return ch


def passkey_take(ch, kind, session=""):
    """取出并作废挑战值（只能用一次）。"""
    with PASSKEY_LOCK:
        v = PASSKEY_CHALLENGES.pop(ch, None)
    if not v or v[0] != kind or v[1] < time.time() or v[2] != session:
        raise ApiError(400, "操作已过期，请重试")


def passkey_public(row, rp):
    return {"id": row["id"], "name": row["name"], "rp_id": row["rp_id"], "current": row["rp_id"] == rp,
            "synced": bool(row["backed_up"]), "backup_eligible": bool(row["backup_eligible"]),
            "created": row["created"], "last_used": row["last_used"]}


class Handler(http.server.BaseHTTPRequestHandler):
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
        self.send_header("Content-Length", str(len(body)))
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
        if self.command != "HEAD":
            self.wfile.write(body)

    def tr(self, text):
        """服务器生成、要给网页看的文字按请求语言翻译（Msg 或简体原文；空值原样）。"""
        return I18N.tr(text, self.headers.get("X-QSO-Lang")) if text else text

    def tr_list(self, items, key):
        return [dict(x, **{key: self.tr(x[key])}) for x in items]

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
            raise ApiError(413, "内容过大（上限 {mb} MB）", mb=max(1, limit // (1024 * 1024))) if limit >= 1024 * 1024 else ApiError(413, "内容过大")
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
            self.json(e.status, {"error": e.text(self.headers.get("X-QSO-Lang"))})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:  # noqa: BLE001
            log.exception("Unhandled error on %s %s", method, path)
            self.json(500, {"error": self.tr(I18N.Msg("服务器内部错误"))})

    # ---- 通行密钥 -------------------------------------------------------------
    def webauthn_user_id(self):
        uid = get_setting("webauthn_user_id")
        if not uid:
            uid = W.b64u(secrets.token_bytes(16))
            set_setting("webauthn_user_id", uid)
        return uid

    def api_get_passkeys(self, route, params):
        try:
            rp, reason = self.webauthn_rp()[0], ""
        except ApiError as e:
            rp, reason = self.req_host()[1], e.text(self.headers.get("X-QSO-Lang"))
        with connect() as conn:
            rows = conn.execute("SELECT * FROM passkeys ORDER BY created ASC").fetchall()
        items = [passkey_public(r, rp) for r in rows]
        self.json(200, {"items": items, "rp_id": rp, "unavailable": reason,
                        "admin": (get_json_setting("me", {}) or {}).get("name") or (get_json_setting("me", {}) or {}).get("call") or T_("管理员"),
                        "session_days": SESSION_DAYS})

    def api_post_passkeys(self, route, params):
        rp, origin = self.webauthn_rp()
        sess = token_hash(self.cookie_token())
        if route == "passkeys/options":
            with connect() as conn:
                ids = [r[0] for r in conn.execute("SELECT id FROM passkeys WHERE rp_id=?", (rp,))]
            me = get_json_setting("me", {}) or {}
            label = me.get("call") or "qso-log"
            return self.json(200, {
                "challenge": passkey_challenge("create", sess, self.client_ip()), "rp": {"id": rp, "name": "QSO Log"},
                "user": {"id": self.webauthn_user_id(), "name": label, "displayName": me.get("name") or label},
                "pubKeyCredParams": [{"type": "public-key", "alg": -7}, {"type": "public-key", "alg": -8}, {"type": "public-key", "alg": -257}],
                "authenticatorSelection": {"residentKey": "required", "requireResidentKey": True, "userVerification": "required"},
                "attestation": "none", "timeout": 120000,
                "excludeCredentials": [{"type": "public-key", "id": i} for i in ids]})
        if route != "passkeys":
            raise ApiError(404, "Not found")
        data = self.read_json()
        cred = data.get("credential") if isinstance(data.get("credential"), dict) else {}
        try:
            cd = json.loads(W.b64u_dec((cred.get("response") or {}).get("clientDataJSON", "")))
        except (ValueError, TypeError, RecursionError):
            raise ApiError(400, "通行密钥数据格式不正确") from None
        passkey_take(str(cd.get("challenge", "")), "create", sess)
        try:
            info = W.verify_registration(cred, str(cd.get("challenge", "")), origin, rp)
        except (W.WebAuthnError, ValueError) as e:
            raise ApiError(400, "添加失败：{e}", e=e) from None
        name = clean_text(data.get("name"), 40) or W.KNOWN_AAGUIDS.get(info["aaguid"]) or ua_name(self.headers.get("User-Agent", ""))
        with connect() as conn:
            if conn.execute("SELECT COUNT(*) FROM passkeys").fetchone()[0] >= 50:
                raise ApiError(400, "通行密钥太多了，请先删除不用的")
            try:
                conn.execute("INSERT INTO passkeys(id, rp_id, name, public_key, sign_count, aaguid, backup_eligible, backed_up, created) "
                             "VALUES(?,?,?,?,?,?,?,?,?)", (info["id"], rp, name, json.dumps(info["public_key"]), info["sign_count"],
                                                           info["aaguid"], int(info["backup_eligible"]), int(info["backed_up"]), time.time()))
            except sqlite3.IntegrityError:
                raise ApiError(400, "这把通行密钥已经添加过了") from None
            row = conn.execute("SELECT * FROM passkeys WHERE id=?", (info["id"],)).fetchone()
        log.info("添加通行密钥：%s（%s）", name, rp)
        self.json(201, passkey_public(row, rp))

    def api_put_passkeys(self, route, params):
        parts = route.split("/", 1)
        if len(parts) != 2:
            raise ApiError(404, "Not found")
        name = clean_text(self.read_json().get("name"), 40)
        if not name:
            raise ApiError(400, "名称不能为空")
        with connect() as conn:
            if not conn.execute("UPDATE passkeys SET name=? WHERE id=?", (name, parts[1])).rowcount:
                raise ApiError(404, "通行密钥不存在")
        self.json(200, {"ok": True})

    def api_delete_passkeys(self, route, params):
        parts = route.split("/", 1)
        if len(parts) != 2:
            raise ApiError(404, "Not found")
        with connect() as conn:
            if not conn.execute("DELETE FROM passkeys WHERE id=?", (parts[1],)).rowcount:
                raise ApiError(404, "通行密钥不存在")
        log.info("删除通行密钥 %s…", parts[1][:12])
        self.json(200, {"ok": True})

    def api_post_passkey(self, route, params):
        """登录（公开接口）：passkey-login/options 取挑战值，passkey-login 校验签名并建立会话。"""
        ip = self.client_ip()
        wait = LIMITER.blocked(ip)
        if wait:
            raise ApiError(429, "尝试次数过多，请 {minutes} 分钟后再试", minutes=wait // 60 + 1)
        rp, origin = self.webauthn_rp()
        if route == "passkey-login/options":
            self.read_json(AUTH_JSON_MAX)
            return self.json(200, {"challenge": passkey_challenge("get", "", ip), "rpId": rp, "timeout": 120000,
                                   "userVerification": "required", "allowCredentials": []})
        data = self.read_json(AUTH_JSON_MAX)
        cred = data.get("credential") if isinstance(data.get("credential"), dict) else {}
        try:
            cd = json.loads(W.b64u_dec((cred.get("response") or {}).get("clientDataJSON", "")))
        except (ValueError, TypeError, RecursionError):
            raise ApiError(400, "通行密钥数据格式不正确") from None
        passkey_take(str(cd.get("challenge", "")), "get")
        with connect() as conn:
            row = conn.execute("SELECT * FROM passkeys WHERE id=? AND rp_id=?", (str(cred.get("id", ""))[:1400], rp)).fetchone()
        if not row:
            LIMITER.fail(ip)
            raise ApiError(401, "这把通行密钥没有登记，或已经被删除")
        stored = {"public_key": json.loads(row["public_key"]), "sign_count": row["sign_count"]}
        try:
            res = W.verify_assertion(cred, str(cd.get("challenge", "")), origin, rp, stored)
        except (W.WebAuthnError, ValueError) as e:
            LIMITER.fail(ip)
            raise ApiError(401, "通行密钥校验失败：{e}", e=e) from None
        LIMITER.reset(ip)
        with connect() as conn:
            conn.execute("UPDATE passkeys SET sign_count=?, backed_up=?, last_used=? WHERE id=?",
                         (res["sign_count"], int(res["backed_up"]), time.time(), row["id"]))
        token = create_session(self.headers.get("User-Agent", ""))
        log.info("通行密钥登录：%s", row["name"])
        self.json(200, {"ok": True}, {"Set-Cookie": self.session_cookie(token, SESSION_DAYS * 86400)})

    # ---- 网页 HTTPS ------------------------------------------------------------
    def https_payload(self):
        cfg = https_cfg()
        host, name = self.req_host()
        chain = cert_chain_info()
        names = list(dict.fromkeys(([name] if name else []) + (chain[0]["dns"] + chain[0]["ips"] if chain else []) + ["localhost", "127.0.0.1"]))
        covers = bool(chain) and pki.cert_covers({"dns": chain[0]["dns"], "ips": chain[0]["ips"]}, name)
        return {"enabled": bool(cfg.get("enabled")), "force": bool(cfg.get("force")), "source": cfg.get("source", ""),
                "active": TLS["ctx"] is not None, "error": self.tr(TLS["error"]), "is_https": self.is_https(),
                "host": host, "hostname": name, "covers": covers, "chain": chain, "suggested": names,
                "ca": os.path.exists(https_path("ca.crt")) and cfg.get("source") == "generated"}

    def api_get_https(self, route, params):
        if route == "https/ca":
            try:
                with open(https_path("ca.crt"), "rb") as f:
                    body = f.read()
            except OSError:
                raise ApiError(404, "还没有生成本地 CA") from None
            return self.send(200, body, "application/x-x509-ca-cert", {
                "Content-Disposition": 'attachment; filename="QSO-Log-CA.crt"', "Cache-Control": "no-store"})
        self.json(200, self.https_payload())

    def api_put_https(self, route, params):
        data = self.read_json()
        cfg = https_cfg()
        if "enabled" in data:
            if data["enabled"] and not os.path.exists(https_path("server.crt")):
                raise ApiError(400, "请先生成或粘贴证书")
            cfg["enabled"] = bool(data["enabled"])
        if "force" in data:
            cfg["force"] = bool(data["force"])
        set_setting("https", json.dumps(cfg))
        reload_tls()
        if cfg.get("enabled") and TLS["ctx"] is None:
            raise ApiError(400, TLS["error"] or I18N.Msg("证书无法加载"))
        log.info("网页 HTTPS：%s，强制跳转：%s", "开启" if cfg.get("enabled") else "关闭", "开" if cfg.get("force") else "关")
        self.json(200, self.https_payload())

    def api_post_https(self, route, params):
        data = self.read_json()
        cfg = https_cfg()
        if route == "https/generate":
            raw = data.get("names")
            names = [str(x) for x in raw][:40] if isinstance(raw, list) else re.split(r"[\s,，、]+", str(raw or ""))
            try:
                dns, ips = pki.split_names(names)
            except ValueError as e:
                raise ApiError(400, I18N.msg_of(e)) from None
            if not dns and not ips:
                raise ApiError(400, "请至少填写一个地址")
            all_names = [*dns, *[str(i) for i in ips]]
            new_ca = bool(data.get("new_ca")) or not ca_permits(all_names)
            if not new_ca:
                try:
                    ca_key = pki.rsa_private_from_pem(read_key("ca.key"))
                except (OSError, ValueError):
                    new_ca = True   # CA 私钥丢了或解不开：换一个新的 CA
            if new_ca:
                ca_key, ca_der = pki.make_ca("QSO Log 本地 CA", dns, ips)
                write_key("ca.key", pki.rsa_private_pem(ca_key))
                with open(https_path("ca.crt"), "w") as f:
                    f.write(pki.pem("CERTIFICATE", ca_der))
                set_setting("https_ca_names", json.dumps(pki.permitted_dns(dns) + [str(i) for i in ips]))
            else:
                with open(https_path("ca.crt")) as f:
                    ca_der = pki.pem_blocks(f.read())[0]
            key, der = pki.make_server_cert(ca_key, ca_der, dns[0] if dns else str(ips[0]), dns, ips)
            write_key("server.key", pki.rsa_private_pem(key))
            with open(https_path("server.crt"), "w") as f:
                f.write(pki.pem("CERTIFICATE", der) + pki.pem("CERTIFICATE", ca_der))
            cfg["source"] = "generated"
            log.info("生成网站证书（%s）%s", "、".join(all_names), "，并新建本地 CA" if new_ca else "")
        elif route == "https/paste":
            cert, key = str(data.get("cert") or ""), str(data.get("key") or "")
            ders = pki.pem_blocks(cert)
            if not ders:
                raise ApiError(400, "没有找到证书（应以 -----BEGIN CERTIFICATE----- 开头）")
            if "PRIVATE KEY-----" not in key:
                raise ApiError(400, "没有找到私钥（应以 -----BEGIN … PRIVATE KEY----- 开头）")
            if "ENCRYPTED" in key:
                raise ApiError(400, "私钥带密码保护，请先去掉密码再粘贴")
            try:
                leaf = pki.parse_cert(ders[0])
            except (ValueError, IndexError):
                raise ApiError(400, "证书格式无法识别") from None
            if leaf["not_after"] < dt.datetime.now(dt.timezone.utc):
                raise ApiError(400, "证书已经过期")
            os.makedirs(HTTPS_DIR, exist_ok=True)
            tmp_c = https_path("check.crt")
            key = key.strip() + "\n"
            try:
                with open(tmp_c, "w") as f:
                    f.write("".join(pki.pem("CERTIFICATE", d) for d in ders))
                with plain_key_file(key) as kp:
                    try:
                        ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER).load_cert_chain(tmp_c, kp)
                    except ssl.SSLError:
                        raise ApiError(400, "证书和私钥不匹配，或格式不受支持") from None
                write_key("server.key", key)
                os.replace(tmp_c, https_path("server.crt"))
            finally:
                if os.path.exists(tmp_c):
                    os.remove(tmp_c)
            cfg["source"] = "pasted"
            log.info("使用粘贴的证书：%s", leaf["subject"].get("CN", ""))
        else:
            raise ApiError(404, "Not found")
        set_setting("https", json.dumps(cfg))
        reload_tls()
        self.json(200, self.https_payload())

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
            raise ApiError(429, "密钥错误次数过多，请 {minutes} 分钟后再试", minutes=wait // 60 + 1)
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
                raise ApiError(400, "最多 {n} 个密钥，请先吊销不用的", n=MCP_MAX_KEYS)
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

    # ---- public ----------------------------------------------------------
    def api_get_health(self, route, params):
        with connect() as conn:
            conn.execute("SELECT 1").fetchone()
        self.json(200, {"ok": True})

    def api_get_state(self, route, params):
        authed = check_session(self.cookie_token())
        try:
            rp = self.webauthn_rp()[0]
            with connect() as conn:
                pk = conn.execute("SELECT COUNT(*) FROM passkeys WHERE rp_id=?", (rp,)).fetchone()[0]
        except ApiError:
            pk = 0
        setup = not get_setting("password_hash")
        out = {"setup_needed": setup, "passkey_login": pk > 0, "authenticated": authed,
               "server_time": time.time(), "warnings": self.tr_list(system_warnings(), "text") if authed else []}
        if setup:
            out["setup_code"] = self.setup_needs_code()
        if authed:
            out["version"] = APP_VERSION
        self.json(200, out)

    # ---- 关于：运行状态、数据量、断电保护、安全 ----
    def api_get_about(self, route, params):
        def meminfo(key):
            v = _read("/proc/meminfo", 8192) or ""
            m = re.search(rf"^{key}:\s+(\d+) kB", v, re.M)
            return int(m.group(1)) * 1024 if m else None
        status = _read("/proc/self/status", 8192) or ""
        m = re.search(r"^VmRSS:\s+(\d+) kB", status, re.M)
        rss = int(m.group(1)) * 1024 if m else None
        limit = None
        for p in ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"):
            v = _read(p)
            if v and v.isdigit() and int(v) < (1 << 50):
                limit = int(v)
                break
        cpuinfo = _read("/proc/cpuinfo", 65536) or ""
        mm = re.search(r"^Model\s*:\s*(.+)$", cpuinfo, re.M)
        model = mm.group(1).strip() if mm else (_read("/sys/firmware/devicetree/base/model") or "")
        osr = _read("/etc/os-release") or ""
        mo = re.search(r'^PRETTY_NAME="?([^"\n]+)', osr, re.M)
        temp = _read("/sys/class/thermal/thermal_zone0/temp")
        size = lambda p: os.path.getsize(p) if os.path.exists(p) else 0  # noqa: E731
        with connect() as conn:
            q = lambda sql, *a: conn.execute(sql, a).fetchone()[0]  # noqa: E731
            counts = {"qsos": q("SELECT COUNT(*) FROM qso WHERE qso_type<>'SWL'"), "swl": q("SELECT COUNT(*) FROM qso WHERE qso_type='SWL'"),
                      "calls": q("SELECT COUNT(DISTINCT base_call) FROM qso"), "images": q("SELECT COUNT(*) FROM images"),
                      "image_bytes": q("SELECT COALESCE(SUM(size),0) FROM images"),
                      "sessions": q("SELECT COUNT(*) FROM sessions WHERE expires>?", time.time())}
            schema = q("PRAGMA user_version")
            journal = q("PRAGMA journal_mode")
            sync = q("PRAGMA synchronous")
        backups = list_backups()
        try:
            du = shutil.disk_usage(DATA_DIR)
            disk = {"free": du.free, "total": du.total}
        except OSError:
            disk = None
        events = get_json_setting("power_events", [])
        self.json(200, {
            "version": APP_VERSION, "started": STARTED_AT, "now": time.time(),
            "runtime": {"python": platform.python_version(), "arch": platform.machine(), "cpus": os.cpu_count(),
                        "model": model, "os": mo.group(1) if mo else platform.system(), "docker": os.path.exists("/.dockerenv"),
                        "temp": round(int(temp) / 1000, 1) if temp and temp.lstrip("-").isdigit() else None},
            "db": {"size": size(DB_PATH), "wal": size(DB_PATH + "-wal"), "sqlite": sqlite3.sqlite_version,
                   "schema": schema, "schema_latest": 3, "cty": CDB.source if CDB else "", **counts},
            "memory": {"rss": rss, "limit": limit, "host_total": meminfo("MemTotal"), "host_available": meminfo("MemAvailable")},
            "power": {"journal": journal, "synchronous": {0: "OFF", 1: "NORMAL", 2: "FULL", 3: "EXTRA"}.get(sync, str(sync)),
                      "check": POWER["check"], "unclean": POWER["unclean"], "events": events[:5],
                      "supply": pi_power(), "disk": disk, "low_disk": LOW_DISK},
            "security": {"https": self.is_https(), "cookie_days": SESSION_DAYS, "login_limit": T_("同一来源 10 分钟内错 5 次锁定"),
                         "allowed_hosts": sorted(ALLOWED_HOSTS), "trust_proxy": TRUST_PROXY, "max_upload": MAX_BODY,
                         "wsjtx": WSJTX_PORT},
            "backup": {"latest": backups[0] if backups else None, "count": len(backups), "keep": BACKUP_KEEP},
            "warnings": self.tr_list(system_warnings(), "text"),
        })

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
            raise ApiError(429, "尝试次数过多，请 {minutes} 分钟后再试", minutes=wait // 60 + 1)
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
            raise ApiError(400, "密码最多 {n} 位", n=PASSWORD_MAX)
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
            raise ApiError(429, "尝试次数过多，请 {minutes} 分钟后再试", minutes=wait // 60 + 1)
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
            raise ApiError(429, "尝试次数过多，请 {minutes} 分钟后再试", minutes=wait // 60 + 1)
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
            raise ApiError(400, "新密码最多 {n} 位", n=PASSWORD_MAX)
        set_setting("password_hash", hash_password(new))
        keep = token_hash(self.cookie_token())
        with connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash<>?", (keep,))
        self.json(200, {"ok": True})

    # ---- settings --------------------------------------------------------
    def settings_payload(self):
        return {"version": APP_VERSION, "license": license_settings(),
                "license_classes": {k: v["label"] for k, v in R.LICENSE_CLASSES.items() if v},
                "me": get_json_setting("me", {"call": "", "name": "", "calls": []}),
                "operators": get_json_setting("operators", []), "rigs": get_json_setting("rigs", []),
                "antennas": get_json_setting("antennas", []), "addresses": get_json_setting("addresses", []),
                "profiles": get_json_setting("profiles", []), "repeaters": get_json_setting("repeaters", []),
                "licenses": get_json_setting("licenses", []),
                "power_groups": POWER_GROUPS,
                "cty": CDB.status(), "bands": R.BANDS, "provinces": R.CN_PROVINCES,
                "ctcss": R.CTCSS_TONES, "reg_region": reg_region()}

    def api_get_settings(self, route, params):
        self.json(200, self.settings_payload())

    def api_put_settings(self, route, params):
        data = self.read_json()
        if "license" in data:
            lic = data["license"] if isinstance(data["license"], dict) else {}
            set_setting("license_hf_max", clean_value("license_hf_max", "power", None, lic.get("hf_max")))
            set_setting("license_vhf_max", clean_value("license_vhf_max", "power", None, lic.get("vhf_max")))
        if "me" in data:
            set_setting("me", json.dumps(clean_me(data["me"]), ensure_ascii=False))
        if "reg_region" in data:
            if data["reg_region"] not in REG_REGIONS:
                raise ApiError(400, "法规地区不正确")
            set_setting("reg_region", data["reg_region"])
            _REG_CACHE[:] = [time.monotonic(), data["reg_region"]]
        for key, (fn, limit, label) in SETTING_LISTS.items():
            if key in data:
                items = clean_list(data[key], fn, limit, label)
                if key == "profiles" and not items:
                    raise ApiError(400, "至少保留一个台站配置")
                if key == "addresses" and sum(1 for a in items if a["home"]) > 1:
                    raise ApiError(400, "只能有一个固定台地址")
                if key == "licenses" and sum(1 for a in items if a["primary"]) > 1:
                    raise ApiError(400, "只能有一份主执照")
                set_setting(key, json.dumps(items, ensure_ascii=False))
        if "repeaters" in data:
            items = data["repeaters"]
            if not isinstance(items, list) or len(items) > 200:
                raise ApiError(400, "常用中继最多 200 个")
            reps = [clean_obj(r, REPEATER_FIELDS) for r in items]
            for r in reps:
                if not r["name"] or not r["freq_rx"]:
                    raise ApiError(400, "常用中继需要名称和接收频率")
            set_setting("repeaters", json.dumps(reps, ensure_ascii=False))
        self.json(200, self.settings_payload())

    def api_post_cty(self, route, params):
        body = self.read_body()
        if len(body) > 8 * 1024 * 1024 or b"\x00" in body[:65536]:
            raise ApiError(400, "这不是 cty.dat / cty.csv 文本文件")
        raw = body.decode("utf-8", errors="replace")
        for name, is_csv in (("cty.dat", False), ("cty.csv", True)):
            try:
                _, _, n = R.parse_cty(raw, csv_format=is_csv)
            except ValueError:
                continue
            for other in CountryDB_FILES():
                if os.path.exists(other):
                    os.remove(other)
            with open(os.path.join(DATA_DIR, name), "w", encoding="utf-8") as f:
                f.write(raw)
            CDB.load()
            return self.json(200, {"ok": True, "entities": n, "cty": CDB.status()})
        raise ApiError(400, "无法识别该文件，请上传 AD1C Country Files 的 cty.dat 或 cty.csv")

    # ---- 中继目录：内置公开数据 + 自己导入的列表
    def repeater_payload(self):
        b = RP.builtin()
        imp = get_json_setting("repeater_dir", {}) or {}
        return {"builtin": {"items": b["items"], "sources": b.get("sources", []), "about": b.get("about", ""),
                            "upstream": b.get("upstream", "")},
                "imported": {"items": imp.get("items", []), "name": imp.get("name", ""), "kind": imp.get("kind", ""),
                             "updated": imp.get("updated", 0)}}

    def api_get_repeaters(self, route, params):
        self.json(200, self.repeater_payload())

    def api_post_repeaters(self, route, params):
        if route != "repeaters/import":
            raise ApiError(404, "接口不存在")
        data = self.read_json(limit=4 * 1024 * 1024)
        text = data.get("text")
        if not isinstance(text, str) or not text.strip():
            raise ApiError(400, "没有收到文件内容")
        try:
            items, kind = RP.parse_csv(text)
        except (ValueError, csv.Error) as e:
            raise ApiError(400, I18N.msg_of(e)) from None
        if not items:
            raise ApiError(400, "文件里没有认出中继（需要频率列）")
        if len(items) > RP.MAX_IMPORT:
            raise ApiError(400, "一次最多导入 {n} 条", n=RP.MAX_IMPORT)
        name = str(data.get("name") or "")[:80]
        set_setting("repeater_dir", json.dumps({"items": items, "name": name, "kind": kind, "updated": time.time()}, ensure_ascii=False))
        out = self.repeater_payload()
        out["added"] = len(items)
        self.json(200, out)

    def api_delete_repeaters(self, route, params):
        if route != "repeaters/import":
            raise ApiError(404, "接口不存在")
        with connect() as conn:
            conn.execute("DELETE FROM settings WHERE key='repeater_dir'")
        self.json(200, self.repeater_payload())

    def api_delete_cty(self, route, params):
        for path in CountryDB_FILES():
            if os.path.exists(path):
                os.remove(path)
        CDB.load()
        self.json(200, {"ok": True, "cty": CDB.status()})

    def api_post_recompute(self, route, params):
        """用当前国家数据重新识别“自动识别”的国家/地区与省份，手动填写的不动。"""
        with connect() as conn:
            changed = recompute_auto(conn)
        self.json(200, {"ok": True, "changed": changed})

    # ---- QSO -------------------------------------------------------------
    @staticmethod
    def int_id(value):
        if uint(value) is None:
            raise ApiError(404, "记录不存在")
        return int(value)

    def api_get_qso(self, route, params):
        parts = route.split("/")
        lic = LicenseResolver()
        with connect() as conn:
            if len(parts) == 2:
                row = conn.execute("SELECT * FROM qso WHERE id=?", (self.int_id(parts[1]),)).fetchone()
                if not row:
                    raise ApiError(404, "记录不存在")
                q = row_to_qso(row)
                q["power_issue"] = power_issue(row, lic)
                return self.json(200, q)
            where, args = build_filter(params)
            try:
                limit = min(max(int(params.get("limit", "50") or 50), 1), 500)
                offset = min(max(int(params.get("offset", "0") or 0), 0), 10_000_000)
            except ValueError:
                raise ApiError(400, "分页参数不正确") from None
            if params.get("ids_only") == "1":   # 批量操作“选择全部筛选结果”用
                rows = conn.execute(f"SELECT * FROM qso {where} ORDER BY ts DESC, id DESC LIMIT 5001", args).fetchall()
                if params.get("issue") == "power":
                    rows = [r for r in rows if power_issue(r, lic)]
                return self.json(200, {"ids": [r["id"] for r in rows[:5000]], "more": len(rows) > 5000})
            if params.get("issue") == "power":
                rows = [r for r in conn.execute(f"SELECT * FROM qso {where} ORDER BY ts DESC, id DESC", args)
                        if power_issue(r, lic)]
                total, rows = len(rows), rows[offset:offset + limit]
            else:
                total = conn.execute(f"SELECT COUNT(*) FROM qso {where}", args).fetchone()[0]
                rows = conn.execute(f"SELECT * FROM qso {where} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?",
                                    args + [limit, offset]).fetchall()
        items = []
        for r in rows:
            q = row_to_qso(r)
            q["power_issue"] = power_issue(r, lic)
            items.append(q)
        self.json(200, {"total": total, "items": items})

    def write_qso(self, qso, qid=None):
        now = now_iso()
        with connect() as conn:
            if qid is None:
                cols = QSO_COLUMNS + ["created_at", "updated_at"]
                cur = conn.execute(f"INSERT INTO qso({','.join(cols)}) VALUES({','.join('?' * len(cols))})",
                                   [qso[c] for c in QSO_COLUMNS] + [now, now])
                qid = cur.lastrowid
            else:
                sets = ",".join(f"{c}=?" for c in QSO_COLUMNS)
                cur = conn.execute(f"UPDATE qso SET {sets}, updated_at=? WHERE id=?",
                                   [qso[c] for c in QSO_COLUMNS] + [now, qid])
                if cur.rowcount == 0:
                    raise ApiError(404, "记录不存在")
            row = conn.execute("SELECT * FROM qso WHERE id=?", (qid,)).fetchone()
        q = row_to_qso(row)
        q["power_issue"] = power_issue(row, LicenseResolver())
        return q

    def api_post_qso(self, route, params):
        data = self.read_json()
        cid = str(data.get("client_id") or "") if isinstance(data, dict) else ""
        if cid and not re.fullmatch(r"[A-Za-z0-9-]{8,64}", cid):
            raise ApiError(400, "client_id 格式不正确")
        qso = clean_qso(data)
        if cid:
            with connect() as conn:
                row = conn.execute("SELECT * FROM qso WHERE client_id=?", (cid,)).fetchone()
            if row:   # 已经保存过（例如断网前服务器已收到，只是没收到回复）：直接返回原记录
                q = row_to_qso(row)
                q["power_issue"] = power_issue(row, LicenseResolver())
                q["duplicate_submit"] = True
                return self.json(200, q)
        q = self.write_qso(qso)
        if cid:
            try:
                with connect() as conn:
                    conn.execute("UPDATE qso SET client_id=? WHERE id=?", (cid, q["id"]))
            except sqlite3.IntegrityError:
                pass
        self.json(201, q)

    def api_put_qso(self, route, params):
        parts = route.split("/")
        if len(parts) != 2:
            raise ApiError(404, "Not found")
        qid = self.int_id(parts[1])
        self.json(200, self.write_qso(clean_qso(self.read_json()), qid))

    def api_delete_qso(self, route, params):
        parts = route.split("/")
        if len(parts) != 2:
            raise ApiError(404, "Not found")
        with connect() as conn:
            cur = conn.execute("DELETE FROM qso WHERE id=?", (self.int_id(parts[1]),))
            conn.execute("UPDATE images SET qso_id=NULL WHERE qso_id=?", (self.int_id(parts[1]),))
        if cur.rowcount == 0:
            raise ApiError(404, "记录不存在")
        self.json(200, {"ok": True})

    BATCH_FIELDS = {"qsl_sent": QSL, "qsl_rcvd": QSL, "lotw_sent": QSL, "lotw_rcvd": QSL,
                    "eqsl_sent": QSL, "eqsl_rcvd": QSL, "qsl_sent_via": {"", "B", "D", "E", "M"}}

    def api_post_qsobatch(self, route, params):
        """批量操作：ids 为记录编号列表；action 为 set（改 QSL 状态）、fill_my（补我方网格）、export（导出 ADIF）或 delete。"""
        data = self.read_json()
        if not isinstance(data, dict):
            raise ApiError(400, "请求格式不正确")
        ids = data.get("ids")
        if not isinstance(ids, list) or not ids or len(ids) > 5000 or \
                not all(isinstance(i, int) and not isinstance(i, bool) and 0 < i < 2 ** 53 for i in ids):
            raise ApiError(400, "请选择要操作的记录（一次最多 5000 条）")
        ids = sorted(set(ids))
        action = data.get("action")
        if action not in ("set", "fill_my", "export", "delete"):
            raise ApiError(400, "未知的批量操作")
        vals, home = {}, {}
        if action == "set":
            vals = data.get("set")
            if not isinstance(vals, dict) or not vals:
                raise ApiError(400, "没有要修改的内容")
            for k, v in vals.items():
                if k not in self.BATCH_FIELDS or not isinstance(v, str) or v not in self.BATCH_FIELDS[k]:
                    raise ApiError(400, "不能批量修改 {k}", k=k)
        if action == "fill_my":
            home = home_place()
            if not home:
                raise ApiError(400, "请先在“设置 → 台站配置”的常用地址里填写本台网格")
        if action == "delete":
            # 批量删除前先备份一次数据库，误删可以从“设置 → 备份”找回
            name = f"qsolog-before-batch-delete-{dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}.db"
            try:
                make_backup(os.path.join(BACKUP_DIR, name))
            except (OSError, sqlite3.Error) as e:
                raise ApiError(500, "删除前备份失败，没有删除：{e}", e=e) from None
            prune_backups()
        # 每批最多 500 个编号，不受 SQLite 单条语句参数个数的限制
        chunks = [ids[i:i + 500] for i in range(0, len(ids), 500)]
        changed, rows_out, now = 0, [], now_iso()
        place_cols = MY_PLACE_KEYS + ("my_qth", "distance")
        with connect() as conn:
            for chunk in chunks:
                marks = ",".join("?" * len(chunk))
                if action == "set":
                    keys = sorted(vals)
                    cur = conn.execute(f"UPDATE qso SET {','.join(f'{k}=?' for k in keys)}, updated_at=? WHERE id IN ({marks})",
                                       [vals[k] for k in keys] + [now] + chunk)
                    changed += cur.rowcount
                elif action == "fill_my":
                    for row in conn.execute(f"SELECT * FROM qso WHERE id IN ({marks})", chunk).fetchall():
                        q = row_to_qso(row)
                        if fill_my_place(q, home):
                            conn.execute(f"UPDATE qso SET {','.join(f'{c}=?' for c in place_cols)}, updated_at=? WHERE id=?",
                                         [q[c] for c in place_cols] + [now, q["id"]])
                            changed += 1
                elif action == "export":
                    rows_out += conn.execute(f"SELECT * FROM qso WHERE id IN ({marks})", chunk).fetchall()
                else:
                    cur = conn.execute(f"DELETE FROM qso WHERE id IN ({marks})", chunk)
                    conn.execute(f"UPDATE images SET qso_id=NULL WHERE qso_id IN ({marks})", chunk)
                    changed += cur.rowcount
        if action == "export":   # 导出所选记录为 ADIF（例如只把这一批交给 TQSL 上传 LoTW）
            rows_out.sort(key=lambda r: (r["ts"], r["id"]))
            stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
            created = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d %H%M%S")
            head = (f"QSO Log ADIF export\n{adif_field('ADIF_VER', '3.1.4')}\n"
                    f"{adif_field('PROGRAMID', 'QSOLog')}\n{adif_field('PROGRAMVERSION', APP_VERSION)}\n"
                    f"{adif_field('CREATED_TIMESTAMP', created)}\n<EOH>\n\n")
            body = (head + "".join(qso_to_adif(r) for r in rows_out)).encode("utf-8")
            return self.send(200, body, "application/octet-stream", {
                "Content-Disposition": f'attachment; filename="qsolog-selected-{stamp}.adi"', "Cache-Control": "no-store"})
        self.json(200, {"ok": True, "changed": changed})

    def api_post_fillmy(self, route, params):
        """为所有缺少我方网格的记录补上本台位置（导入的旧日志常见），用于计算距离。"""
        home = home_place()
        if not home:
            raise ApiError(400, "请先在“设置 → 台站配置”的常用地址里填写本台网格")
        changed = 0
        with connect() as conn:
            for row in conn.execute("SELECT * FROM qso WHERE my_grid='' OR my_grid IS NULL").fetchall():
                q = row_to_qso(row)
                if fill_my_place(q, home):
                    cols = MY_PLACE_KEYS + ("my_qth", "distance")
                    conn.execute(f"UPDATE qso SET {','.join(f'{c}=?' for c in cols)}, updated_at=? WHERE id=?",
                                 [q[c] for c in cols] + [now_iso(), q["id"]])
                    changed += 1
        self.json(200, {"ok": True, "changed": changed, "grid": home["my_grid"]})

    def api_get_lookup(self, route, params):
        call = clean_text(params.get("call"), 30).upper()
        if not call:
            raise ApiError(400, "缺少呼号")
        base = R.base_call(call)
        with connect() as conn:
            # 首次 / 重复 / 历史都按主呼号：BG7XXX、BG7XXX/P、B3/BG7XXX、BG7XXX/QRP 是同一个电台
            rows = conn.execute("SELECT * FROM qso WHERE base_call=? ORDER BY ts DESC LIMIT 300", (base,)).fetchall()
        items = [row_to_qso(r) for r in rows]
        qsos = [r for r in items if r["qso_type"] != "SWL"]
        latest = {}
        for key in ("name", "rig", "antenna"):
            latest[key] = next((r[key] for r in items if r[key]), "")
        # 位置只沿用同一写法的记录：BG7XXX/3 在外地时的网格、省市，不能带到他在家时的记录里
        for key in ("grid", "province", "city", "district"):
            latest[key] = next((r[key] for r in items if r[key] and r["call"] == call), "")
        info = CDB.lookup(call)
        country = info.get("country", "")
        dxcc_count = 0
        if info.get("dxcc"):   # 同一 DXCC 实体通联过几次（稀有实体提示用）
            with connect() as conn:
                dxcc_count = conn.execute("SELECT COUNT(*) FROM qso WHERE qso_type<>'SWL' AND (CAST(dxcc AS TEXT)=? OR (COALESCE(dxcc,'')='' AND country=?))",
                                          (str(info["dxcc"]), country)).fetchone()[0]
        province = R.REGION_PROVINCE.get(country) or (R.cn_province(call) if country == "中国" else "")
        hint = R.cn_zone_hint(call) if country == "中国" else None
        mygrid = clean_text(params.get("mygrid"), 10)
        target_grid = latest["grid"]
        self.json(200, {
            "call": call, "country": country, "province": province, "parts": R.call_parts(call),
            "variants": sorted({r["call"] for r in items} - {call}),
            "zone_hint": {"area": hint[0], "provinces": [R.PROV_SHORT.get(p, p) for p in hint[1]]} if hint else None,
            "mobile": "MM" if call.endswith("/MM") else "AM" if call.endswith("/AM") else "",
            "dxcc": info.get("dxcc", ""), "dxcc_count": dxcc_count, "cont": info.get("cont", ""),
            "cont_name": R.CONTINENTS.get(info.get("cont", ""), ""),
            "cqz": info.get("cqz", ""), "ituz": info.get("ituz", ""), "cty_source": CDB.source,
            "count": len(qsos), "swl_count": len(items) - len(qsos),
            "worked": sorted({(r["band"], r["mode"]) for r in qsos}),
            "recent": items[:6], "latest": latest,
            "distance": R.distance_km(mygrid, target_grid) if mygrid and target_grid else None,
        })

    # ---- 在线服务 ----------------------------------------------------------
    def api_get_online(self, route, params):
        self.json(200, O.public_config(online_config()))

    def api_put_online(self, route, params):
        try:
            cfg = O.clean_config(self.read_json(), online_config())
        except O.OnlineError as e:
            raise ApiError(400, I18N.msg_of(e)) from None
        set_setting("online", json.dumps(cfg, ensure_ascii=False))
        self.json(200, O.public_config(cfg))

    def api_post_online(self, route, params):
        parts = route.split("/")
        if len(parts) != 3 or parts[2] not in O.SERVICES or parts[1] not in ("test", "sync"):
            raise ApiError(404, "Not found")
        action, service = parts[1], parts[2]
        if action == "sync":
            if service == "hamqth":
                raise ApiError(400, "HamQTH 只用于呼号查询")
            return self.json(200, online_sync(service))
        cfg = online_config().get(service, {})
        if not (cfg.get("user") and cfg.get("password")):
            raise ApiError(400, "请先保存用户名和密码")
        try:
            if service == "hamqth":
                HAMQTH.login(cfg, force=True)
                msg = I18N.Msg("HamQTH 登录成功")
            elif service == "eqsl":
                body = O.eqsl_download(ONLINE_CLIENT, cfg, dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=1))
                msg = I18N.Msg("eQSL 连接成功（最近一天 {n} 张确认）", n=len(parse_adif(body)) if body else 0)
            else:
                body = O.lotw_download(ONLINE_CLIENT, cfg, dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=1))
                msg = I18N.Msg("LoTW 连接成功（最近一天 {n} 条确认）", n=len(parse_adif(body)))
        except O.OnlineError as e:
            raise ApiError(502, I18N.msg_of(e)) from None
        self.json(200, {"ok": True, "message": self.tr(msg)})

    # ---- 电台联动 ----------------------------------------------------------
    def api_get_linkage(self, route, params):
        self.json(200, linkage_payload(self.headers.get("X-QSO-Lang")))

    def api_put_linkage(self, route, params):
        data = self.read_json()
        if "wsjtx" in data:
            set_setting("wsjtx", json.dumps(clean_wsjtx(data["wsjtx"], wsjtx_config()), ensure_ascii=False))
        if "cat" in data:
            set_setting("cat", json.dumps(clean_cat(data["cat"], cat_config()), ensure_ascii=False))
        start_linkage()
        self.json(200, linkage_payload(self.headers.get("X-QSO-Lang")))

    def api_post_linkage(self, route, params):
        if route != "linkage/test/cat":
            raise ApiError(404, "Not found")
        cfg = clean_cat(self.read_json() if int(self.headers.get("Content-Length") or 0) else {}, cat_config())
        try:
            freq, mode = CAT.read_once(cfg)
        except (OSError, ValueError, L.xmlrpc.client.Error) as e:
            raise ApiError(502, "连接 {kind}（{host}:{port}）失败：{error}", kind=cfg['type'], host=cfg['host'], port=cfg['port'], error=L.safe_error(e)) from None
        self.json(200, {"ok": True, "freq": round(freq, 6), "mode": mode})

    def api_get_live(self, route, params):
        """记录页轮询：新的自动记录与电台当前频率。"""
        try:
            since = int(params.get("since", "0") or 0)
        except ValueError:
            since = 0
        snap = WSJTX.snapshot(since)
        self.json(200, {"seq": snap["seq"], "events": snap["events"], "rig": rig_state(),
                        "wsjtx": wsjtx_config()["enabled"], "cat": cat_config()["enabled"]})

    # ---- 太阳与地磁指数 ----------------------------------------------------
    def api_get_solar(self, route, params):
        cfg = get_json_setting("solar", {"enabled": False})
        cache = get_json_setting("solar_cache", None)
        if not cfg.get("enabled"):
            return self.json(200, {"enabled": False, "data": cache})
        fresh = cache and time.time() - cache.get("fetched_at", 0) < O.SOLAR_TTL
        refresh = params.get("refresh") == "1"
        # 断网时：失败后 5 分钟内不再自动重试，直接给上次的数据，免得每次打开都要等超时
        if not fresh and not refresh and time.time() - SOLAR_FAIL["at"] < 300:
            return self.json(200, {"enabled": True, "data": cache, "error": self.tr(SOLAR_FAIL["error"]), "offline": True})
        if not fresh or refresh and time.time() - (cache or {}).get("fetched_at", 0) > 60:
            with SOLAR_LOCK:
                try:
                    cache = O.fetch_solar(ONLINE_CLIENT)
                    set_setting("solar_cache", json.dumps(cache, ensure_ascii=False))
                    SOLAR_FAIL.update(at=0, error="")
                except O.OnlineError as e:
                    SOLAR_FAIL.update(at=time.time(), error=I18N.msg_of(e))
                    return self.json(200, {"enabled": True, "data": cache, "error": self.tr(I18N.msg_of(e)), "offline": True})
        self.json(200, {"enabled": True, "data": cache})

    def api_put_solar(self, route, params):
        data = self.read_json()
        set_setting("solar", json.dumps({"enabled": bool(data.get("enabled"))}))
        self.json(200, {"ok": True})

    def api_get_callbook(self, route, params):
        call = clean_text(params.get("call"), 30).upper().replace(" ", "")
        if not CALL_RE.match(call):
            raise ApiError(400, "呼号格式不正确")
        data, cached = callbook_lookup(call, params.get("refresh") == "1")
        self.json(200, {"call": call, "found": bool(data), "cached": cached, "data": data})

    def api_get_stats(self, route, params):
        self.json(200, stats())

    # ---- 图片库 ------------------------------------------------------------
    def api_get_images(self, route, params):
        parts = route.split("/")
        with connect() as conn:
            if len(parts) >= 2:
                row = conn.execute("SELECT * FROM images WHERE id=?", (self.int_id(parts[1]),)).fetchone()
                if not row:
                    raise ApiError(404, "图片不存在")
                if len(parts) == 3 and parts[2] == "file":
                    path = os.path.join(IMAGE_DIR, os.path.basename(row["file"]))
                    try:
                        with open(path, "rb") as f:
                            body = f.read()
                    except OSError:
                        raise ApiError(404, "图片文件不存在") from None
                    disp = "attachment" if params.get("download") == "1" else "inline"
                    name = f"qsolog-{row['kind']}-{row['id']}.{row['file'].rsplit('.', 1)[-1]}"
                    if row["mime"] not in ("image/png", "image/jpeg", "image/webp"):
                        raise ApiError(415, "不支持的图片类型")
                    same = params.get("v") == row["file"].rsplit(".", 1)[0]
                    cache = "private, max-age=31536000, immutable" if same and disp == "inline" else "private, no-cache"
                    return self.send(200, body, row["mime"], {"Cache-Control": cache,
                                                              "Content-Disposition": f'{disp}; filename="{name}"',
                                                              "Content-Security-Policy": "default-src 'none'; sandbox"})
                return self.json(200, image_row(row))
            where, args = [], []
            if params.get("kind") in IMAGE_KINDS:
                where.append("kind=?"); args.append(params["kind"])
            if uint(params.get("qso")) is not None:
                where.append("qso_id=?"); args.append(int(params["qso"]))
            sql = "SELECT * FROM images" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY COALESCE(NULLIF(ts,''), created_at) DESC, id DESC LIMIT 500"
            rows = [image_row(r) for r in conn.execute(sql, args)]
            calls = {}
            ids = [r["qso_id"] for r in rows if r["qso_id"]]
            if ids:
                for q in conn.execute(f"SELECT id, call, ts, band, mode FROM qso WHERE id IN ({','.join('?' * len(ids))})", ids):
                    calls[q["id"]] = dict(q)
            for r in rows:
                r["qso"] = calls.get(r["qso_id"])
        self.json(200, {"items": rows, "kinds": IMAGE_KINDS})

    def api_post_images(self, route, params):
        body = self.read_body()
        if not body:
            raise ApiError(400, "没有图片数据")
        if len(body) > IMAGE_MAX:
            raise ApiError(413, "图片过大（上限 20 MB）")
        info = image_type(body)
        if not info:
            raise ApiError(400, "只支持 PNG、JPEG 或 WebP 图片")
        mime, ext, w, h = info
        if not w or not h:
            raise ApiError(400, "读不出图片尺寸，文件可能已损坏")
        if w > 12000 or h > 12000 or w * h > 60_000_000:
            raise ApiError(400, "图片尺寸过大（单边不超过 12000 像素，总像素不超过 6000 万）")
        # PNG 必须以 IEND 块结尾（长度 0 + "IEND" + 校验）；JPEG 末尾要有结束标记
        if (mime == "image/png" and body[-12:-4] != b"\x00\x00\x00\x00IEND") or (mime == "image/jpeg" and b"\xff\xd9" not in body[-16:]):
            raise ApiError(400, "图片文件不完整或已损坏")
        with connect() as conn:
            n, total = conn.execute("SELECT COUNT(*), COALESCE(SUM(size),0) FROM images").fetchone()
        if n >= IMAGE_COUNT_MAX or total + len(body) > IMAGE_TOTAL_MAX:
            raise ApiError(507, "图片库已满（最多 {n} 张、{mb} MB），请先删除一些图片", n=IMAGE_COUNT_MAX, mb=IMAGE_TOTAL_MAX // (1024 * 1024))
        meta = clean_image_meta(params)
        name = f"{dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(4)}.{ext}"
        os.makedirs(IMAGE_DIR, exist_ok=True)
        write_file_atomic(os.path.join(IMAGE_DIR, name), body)
        cols = ["kind", "title", "mode", "call", "freq", "ts", "qso_id", "note", "file", "mime", "width", "height", "size", "created_at"]
        vals = [meta[k] for k in cols[:8]] + [name, mime, w, h, len(body), now_iso()]
        with connect() as conn:
            cur = conn.execute(f"INSERT INTO images({','.join(cols)}) VALUES({','.join('?' * len(cols))})", vals)
            row = conn.execute("SELECT * FROM images WHERE id=?", (cur.lastrowid,)).fetchone()
        self.json(201, image_row(row))

    def api_put_images(self, route, params):
        parts = route.split("/")
        if len(parts) != 2:
            raise ApiError(404, "Not found")
        meta = clean_image_meta(self.read_json(), partial=True)
        if not meta:
            raise ApiError(400, "没有要修改的内容")
        with connect() as conn:
            cur = conn.execute(f"UPDATE images SET {', '.join(k + '=?' for k in meta)} WHERE id=?", list(meta.values()) + [self.int_id(parts[1])])
            if cur.rowcount == 0:
                raise ApiError(404, "图片不存在")
            row = conn.execute("SELECT * FROM images WHERE id=?", (self.int_id(parts[1]),)).fetchone()
        self.json(200, image_row(row))

    def api_delete_images(self, route, params):
        parts = route.split("/")
        if len(parts) != 2:
            raise ApiError(404, "Not found")
        with connect() as conn:
            row = conn.execute("SELECT file FROM images WHERE id=?", (self.int_id(parts[1]),)).fetchone()
            if not row:
                raise ApiError(404, "图片不存在")
            conn.execute("DELETE FROM images WHERE id=?", (self.int_id(parts[1]),))
        try:
            os.remove(os.path.join(IMAGE_DIR, os.path.basename(row["file"])))
        except OSError:
            pass
        self.json(200, {"ok": True})

    # ---- 日志打印：按期间取出记录与台站信息，并给出数据摘要（防篡改核对） ----
    def api_get_print(self, route, params):
        where, args = build_filter({k: params.get(k, "") for k in ("from", "to", "type")})
        with connect() as conn:
            rows = conn.execute(f"SELECT * FROM qso {where} ORDER BY ts ASC, id ASC", args).fetchall()
        if len(rows) > 20000:
            raise ApiError(413, "一次最多打印 20000 条，请缩小时间范围")
        items = [row_to_qso(r) for r in rows]
        digest = hashlib.sha256()
        for q in items:
            line = "|".join(str(q.get(k) or "") for k in ("id", "ts", "call", "freq", "band", "mode", "power",
                                                          "rst_sent", "rst_rcvd", "station_call", "operator"))
            digest.update(line.encode("utf-8") + b"\n")
        me = get_json_setting("me", {})
        lics = get_json_setting("licenses", [])
        used = sorted({q["license_no"] for q in items if q.get("license_no")})
        ops = sorted({q["operator_name"] or q["operator"] for q in items if q.get("operator") or q.get("operator_name")})
        home = next((a for a in get_json_setting("addresses", []) if a.get("home")), None)
        self.json(200, {
            "items": items, "count": len(items), "qsos": sum(1 for q in items if q["qso_type"] != "SWL"),
            "swl": sum(1 for q in items if q["qso_type"] == "SWL"),
            "first": items[0]["ts"] if items else "", "last": items[-1]["ts"] if items else "",
            "digest": digest.hexdigest(), "generated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M"),
            "station": {"call": me.get("call", ""), "name": me.get("name", ""), "cert": me.get("license") or {},
                        "calls": sorted({q["station_call"] for q in items if q.get("station_call")}),
                        "licenses": [l for l in lics if (l.get("number") in used) or (not used and l.get("primary"))],
                        "operators": ops, "home": home},
            "version": APP_VERSION,
        })

    def api_get_awards(self, route, params):
        self.json(200, awards())

    def api_get_beacons(self, route, params):
        self.json(200, beacon_info())

    def api_get_net(self, route, params):
        call = clean_text(params.get("call"), 30).upper()
        self.json(200, net_info(params.get("name", ""), params.get("since", ""), call))

    def api_get_contest(self, route, params):
        call = clean_text(params.get("call"), 30).upper()
        self.json(200, contest_info(params.get("id", ""), call))

    # ---- import / export -------------------------------------------------
    def api_get_export(self, route, params):
        fmt = params.get("format", "adi")
        where, args = build_filter(params)
        with connect() as conn:
            rows = conn.execute(f"SELECT * FROM qso {where} ORDER BY ts ASC, id ASC", args).fetchall()
        stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
        if fmt == "cabrillo":
            cid = clean_text(params.get("contest"), 40).upper()
            if not cid:
                raise ApiError(400, "请指定比赛")
            with connect() as conn:
                rows = conn.execute("SELECT * FROM qso WHERE contest_id=? AND qso_type<>'SWL' ORDER BY ts ASC, id ASC",
                                    (cid,)).fetchall()
            if not rows:
                raise ApiError(404, "这个比赛没有记录")
            body = cabrillo(cid, rows).encode("utf-8")
            safe = re.sub(r"[^A-Za-z0-9_-]", "_", cid)
            return self.send(200, body, "text/plain; charset=utf-8", {
                "Content-Disposition": f'attachment; filename="{safe}-{stamp}.log"', "Cache-Control": "no-store"})
        if fmt == "csv":
            buf = io.StringIO()
            buf.write("﻿")
            w = csv.writer(buf)
            cols = ["id"] + [c for c in QSO_COLUMNS if not c.startswith("auto_") and c != "base_call"]
            w.writerow(cols)
            for r in rows:
                w.writerow([self.csv_safe(r[c]) for c in cols])
            body, ctype, ext = buf.getvalue().encode("utf-8"), "text/csv; charset=utf-8", "csv"
        else:
            created = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d %H%M%S")
            head = (f"QSO Log ADIF export\n{adif_field('ADIF_VER', '3.1.4')}\n"
                    f"{adif_field('PROGRAMID', 'QSOLog')}\n{adif_field('PROGRAMVERSION', APP_VERSION)}\n"
                    f"{adif_field('CREATED_TIMESTAMP', created)}\n<EOH>\n\n")
            body = (head + "".join(qso_to_adif(r) for r in rows)).encode("utf-8")
            ctype, ext = "application/octet-stream", "adi"
        self.send(200, body, ctype, {
            "Content-Disposition": f'attachment; filename="qsolog-{stamp}.{ext}"',
            "Cache-Control": "no-store"})

    @staticmethod
    def csv_safe(value):
        if value is None:
            return ""
        value = str(value)
        if value[:1] in ("=", "+", "@", "\t", "\r") or (value[:1] == "-" and not re.fullmatch(r"-[0-9.]+", value)):
            return "'" + value
        return value

    def api_post_import(self, route, params):
        raw = self.read_body()
        if not raw:
            raise ApiError(400, "文件为空")
        records = parse_adif(raw)
        if len(records) > 200_000:
            raise ApiError(413, "一次最多导入 200000 条记录，请分批导入")
        if not records:
            raise ApiError(400, "没有找到 ADIF 记录，请确认文件格式（.adi / .adif）")
        skip_dupes = params.get("skip_dupes", "1") == "1"
        home = home_place() if params.get("fill_my", "0") == "1" else {}
        added = dupes = filled = 0
        errors = []
        now = now_iso()
        cols = QSO_COLUMNS + ["extra", "created_at", "updated_at"]
        sql = f"INSERT INTO qso({','.join(cols)}) VALUES({','.join('?' * len(cols))})"
        with connect() as conn:
            for i, rec in enumerate(records, 1):
                try:
                    qso, extra = adif_to_qso(rec)
                except ApiError as e:
                    if len(errors) < 20:
                        errors.append(f"第 {i} 条（{rec.get('CALL', '?')}）：{e.message}")
                    continue
                if skip_dupes and conn.execute(
                        "SELECT 1 FROM qso WHERE call=? AND substr(ts,1,16)=? AND band=? AND mode=? LIMIT 1",
                        (qso["call"], qso["ts"][:16], qso["band"], qso["mode"])).fetchone():
                    dupes += 1
                    continue
                if fill_my_place(qso, home):
                    filled += 1
                conn.execute(sql, [qso[c] for c in QSO_COLUMNS] +
                             [json.dumps(extra, ensure_ascii=False), now, now])
                added += 1
        self.json(200, {"total": len(records), "added": added, "duplicates": dupes, "filled_my": filled,
                        "failed": len(records) - added - dupes, "errors": errors})

    def send_file(self, path, ctype, headers):
        size = os.path.getsize(path)
        self.send_response(200)
        for k, v in {"Content-Type": ctype, "Content-Length": str(size), "X-Content-Type-Options": "nosniff",
                     "Content-Security-Policy": "default-src 'none'; sandbox", "Referrer-Policy": "no-referrer", **headers}.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(path, "rb") as f:
            shutil.copyfileobj(f, self.wfile, 1024 * 1024)

    def api_post_restore(self, route, params):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ApiError(400, "Content-Length 无效") from None
        if length <= 0:
            raise ApiError(400, "没有收到备份文件")
        if length > RESTORE_MAX:
            raise ApiError(413, "备份文件过大（上限 2 GB）")
        tmp = os.path.join(DATA_DIR, f".upload-{secrets.token_hex(6)}")
        try:
            left = length
            with open(tmp, "wb") as f:
                while left > 0:
                    chunk = self.rfile.read(min(left, 1024 * 1024))
                    if not chunk:
                        raise ApiError(400, "上传中断")
                    f.write(chunk)
                    left -= len(chunk)
            result = restore_from(tmp)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        self.json(200, result)

    def api_get_backup(self, route, params):
        parts = route.split("/")
        if len(parts) == 2 and parts[1] == "list":
            return self.json(200, {"items": list_backups(), "keep": BACKUP_KEEP})
        if params.get("full") == "1":
            stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
            tmp = os.path.join(BACKUP_DIR, f".download-{secrets.token_hex(6)}.zip")
            try:
                build_full_backup(tmp)
                return self.send_file(tmp, "application/zip", {
                    "Content-Disposition": f'attachment; filename="qsolog-full-{stamp}.zip"', "Cache-Control": "no-store"})
            finally:
                if os.path.exists(tmp):
                    os.remove(tmp)
        tmp = os.path.join(BACKUP_DIR, f".download-{secrets.token_hex(6)}.db")
        try:
            make_backup(tmp)
            with open(tmp, "rb") as f:
                body = f.read()
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
        self.send(200, body, "application/vnd.sqlite3", {
            "Content-Disposition": f'attachment; filename="qsolog-backup-{stamp}.db"',
            "Cache-Control": "no-store"})


class InternalHandler(Handler):
    """在进程内调用现有接口：MCP 工具和网页走同一套校验与业务逻辑。"""

    def __init__(self, body=None):   # noqa: D107 — 不经过 socket
        self._body = body or {}
        self._out = None
        self.headers = {"User-Agent": "MCP", "Content-Type": "application/json"}
        self.command = "GET"
        self.client_address = ("mcp", 0)

    def json(self, status, obj, headers=None):
        self._out = obj

    def send(self, status, body=b"", ctype="", headers=None):
        self._out = body

    def read_json(self, limit=None):
        return dict(self._body)

    def read_body(self, limit=None):
        return json.dumps(self._body).encode()

    def cookie_token(self):
        return ""

    def client_ip(self):
        return "mcp"


def internal(method, route, params=None, body=None):
    h = InternalHandler(body)
    fn = getattr(h, f"api_{method}_{route.split('/')[0]}")
    try:
        fn(route, {k: str(v) for k, v in (params or {}).items() if v not in (None, "")})
    except ApiError as e:
        raise M.ToolError(e.message) from None
    return h._out


def _need_int(args, key):
    try:
        return int(args.get(key))
    except (TypeError, ValueError):
        raise M.ToolError(f"{key} 需要是整数") from None


def mcp_call_tool(name, args, key):
    who = f"MCP（{key['name']}）"
    if name == "search_qsos":
        try:
            limit = min(max(int(args.get("limit") or 20), 1), 100)
        except (TypeError, ValueError):
            limit = 20
        p = {k: args.get(k) for k in ("q", "band", "mode", "from", "to", "type", "province", "qsl")}
        p["limit"] = limit
        r = internal("get", "qso", p)
        return {"total": r["total"], "shown": len(r["items"]), "items": [qso_brief(q) for q in r["items"]]}
    if name == "get_qso":
        return qso_full(internal("get", f"qso/{_need_int(args, 'id')}"))
    if name == "lookup_call":
        r = internal("get", "lookup", {"call": args.get("call"), "mygrid": home_grid()})
        r["recent"] = [qso_brief(q) for q in r.get("recent", [])]
        r["first_contact"] = r.get("count", 0) == 0
        r.pop("latest", None)
        return {k: v for k, v in r.items() if v not in (None, "", [])}
    if name == "log_stats":
        r = internal("get", "stats")
        for k in ("months", "hours", "license_set"):
            r.pop(k, None)
        r["provinces"] = [p for p in r.get("provinces", []) if p.get("n")]
        return r
    if name == "award_progress":
        a = internal("get", "awards")
        def miss(items, key):
            return [x.get(key) for x in items if not x.get("n")]
        out = {}
        if "provinces" in a:
            p = a["provinces"]
            out["china_provinces"] = {"worked": p.get("worked"), "confirmed": p.get("confirmed"), "total": 34,
                                      "not_worked": miss(p.get("all", []), "s")}
        for k, label, key, total in (("waz", "cq_zones", "k", 40), ("wac", "continents", "label", 6)):
            if k in a:
                out[label] = {"worked": a[k].get("worked"), "confirmed": a[k].get("confirmed"), "total": total,
                              "not_worked": miss(a[k].get("all", []), key)}
        if "dxcc" in a:
            out["dxcc"] = {"worked": a["dxcc"].get("worked"), "confirmed": a["dxcc"].get("confirmed"), "award_needs_confirmed": 100}
        if "grids" in a:
            out["grids"] = {"worked": a["grids"].get("worked"), "confirmed": a["grids"].get("confirmed")}
        if "vucc" in a:
            out["vucc"] = {"worked": a["vucc"].get("worked"), "confirmed": a["vucc"].get("confirmed"), "award_needs_confirmed": 100}
        return out
    if name == "station_info":
        st = internal("get", "settings")
        me, cert = st.get("me") or {}, (st.get("me") or {}).get("license") or {}
        classes = st.get("license_classes") or {}
        return {
            "call": me.get("call"), "name": me.get("name"),
            "other_calls": [c.get("call") for c in me.get("calls", []) if c.get("call")],
            "certificate_class": classes.get(cert.get("class"), cert.get("class") or "未设置"),
            "minor": bool(cert.get("minor")),
            "station_licenses": [{"call": l.get("call"), "type": l.get("kind"), "hf_max_w": l.get("hf_max"),
                                  "vhf_max_w": l.get("vhf_max"), "expires": l.get("expires"), "primary": bool(l.get("primary"))}
                                 for l in st.get("licenses", [])],
            "operators": [{"name": o.get("name"), "call": o.get("call"), "trainee": bool(o.get("trainee")),
                           "class": classes.get((o.get("license") or {}).get("class"), "")} for o in st.get("operators", [])],
            "rigs": [r.get("name") for r in st.get("rigs", [])],
            "antennas": [a.get("name") for a in st.get("antennas", [])],
            "profiles": [p.get("name") for p in st.get("profiles", [])],
            "home_grid": home_grid(),
        }
    if name == "check_power":
        try:
            freq, power = float(args.get("freq")), float(args.get("power"))
        except (TypeError, ValueError):
            raise M.ToolError("频率和功率需要是数字") from None
        band = R.band_from_freq(freq)
        op = clean_text(args.get("operator"), 40)
        row = collections.defaultdict(str, {"freq": freq, "band": band, "power": power, "qso_type": "QSO",
                                            "operator": op, "operator_name": op})
        lic = LicenseResolver()(row)
        if reg_region() != "CN":
            return {"freq": freq, "band": band or "不在业余波段内", "power": power, "ok": True, "issue": None,
                    "note": "当前法规地区没有内置功率规定，未做检查"}
        issue = R.power_check(freq, band, power, lic)
        return {"freq": freq, "band": band or "不在业余波段内", "power": power, "ok": issue is None, "issue": issue,
                "limits_used": {k: v for k, v in (lic or {}).items() if v not in (None, "")}}
    if name == "grid_distance":
        to = clean_text(args.get("to"), 10)
        frm = clean_text(args.get("from"), 10) or home_grid()
        if not frm:
            raise M.ToolError("没有起点网格：请提供 from，或在 QSO Log 的常用地址里给固定台填写网格")
        km = R.distance_km(frm, to)
        if km is None:
            raise M.ToolError("网格格式不正确")
        return {"from": frm, "to": to, "distance_km": round(km), "bearing_deg": grid_bearing(frm, to)}
    if name == "solar_conditions":
        r = internal("get", "solar")
        if not r.get("enabled"):
            raise M.ToolError("QSO Log 里还没有开启太阳指数（工具 → 太阳指数 → 开启）")
        return r.get("data") or {"error": r.get("error", "暂时没有数据")}
    if name == "find_repeater":
        try:
            limit = min(max(int(args.get("limit") or 10), 1), 50)
        except (TypeError, ValueError):
            limit = 10
        d = internal("get", "repeaters")
        mine = [RP.make_item(r.get("name"), r.get("note"), RP._num(r.get("freq_rx")), RP._num(r.get("freq")),
                             RP.norm_tone(r.get("ctcss")), [r.get("mode") or "FM"], source="mine")
                for r in get_json_setting("repeaters", [])]
        pool = [dict(it, origin="常用中继") for it in mine if it] + \
               [dict(it, origin="导入的列表") for it in d["imported"]["items"]] + \
               [dict(it, origin="内置目录（公开信息）") for it in d["builtin"]["items"]]
        hits = RP.search(pool, clean_text(args.get("q"), 40), limit)
        keep = ("call", "place", "freq_rx", "freq", "offset", "ctcss", "modes", "note", "status", "date", "origin")
        return {"count": len(hits), "note": "freq_rx 为我方接收（中继下行），freq 为我方发射（中继上行）；以当地最新公示和实际参数为准。",
                "items": [{k: h[k] for k in keep if h.get(k)} for h in hits]}
    if name == "export_adif":
        p = {k: args.get(k) for k in ("from", "to", "band", "mode")}
        p["format"] = "adi"
        body = internal("get", "export", p)
        text = body.decode("utf-8", "replace") if isinstance(body, bytes) else str(body)
        n = text.upper().count("<EOR>")
        if n > 2000:
            raise M.ToolError(f"符合条件的有 {n} 条，超过 2000 条，请缩小日期范围")
        return {"count": n, "adif": text}
    if name == "add_qso":
        data = {k: v for k, v in args.items() if k in M.QSO_FIELDS and v not in (None, "")}
        data.setdefault("ts", dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M"))
        if not data.get("station_call"):
            data["station_call"] = (get_json_setting("me", {}) or {}).get("call", "")
        before = internal("get", "lookup", {"call": data.get("call")}).get("count", 0)
        q = internal("post", "qso", body=data)
        log.info("%s 新增通联 #%s %s", who, q.get("id"), q.get("call"))
        return {"saved": qso_brief(q), "previous_qsos_with_this_call": before, "first_contact": before == 0,
                "power_issue": q.get("power_issue")}
    if name == "update_qso":
        qid = _need_int(args, "id")
        cur = internal("get", f"qso/{qid}")
        changes = {k: v for k, v in args.items() if k in M.QSO_FIELDS}
        if not changes:
            raise M.ToolError("没有要修改的字段")
        q = internal("put", f"qso/{qid}", body=dict(cur, **changes))
        log.info("%s 修改通联 #%s（%s）", who, qid, "、".join(changes))
        return {"updated": qso_brief(q), "changed_fields": sorted(changes)}
    if name == "delete_qso":
        qid = _need_int(args, "id")
        cur = internal("get", f"qso/{qid}")
        internal("delete", f"qso/{qid}")
        log.info("%s 删除通联 #%s %s", who, qid, cur.get("call"))
        return {"deleted": qso_brief(cur)}
    raise M.ToolError(f"未知工具：{name}")


def CountryDB_FILES():  # noqa: N802
    return [os.path.join(DATA_DIR, n) for n in R.CountryDB.FILES]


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
    global CDB
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        CDB = R.CountryDB(DATA_DIR)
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
             APP_VERSION, "(s)" if TLS["ctx"] else "", HOST, PORT, DATA_DIR, CDB.source)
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
