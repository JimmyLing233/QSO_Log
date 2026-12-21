import config
import os
import platform
import re
import shutil
import sqlite3
import time
from config import (
    ALLOWED_HOSTS,
    APP_VERSION,
    BACKUP_KEEP,
    DATA_DIR,
    DB_PATH,
    MAX_BODY,
    SESSION_DAYS,
    TRUST_PROXY,
    WSJTX_PORT,
)
from core.database import connect, get_json_setting, get_setting
from core.errors import ApiError
from core.system import LOW_DISK, POWER, STARTED_AT, _read, pi_power, system_warnings
from security.auth import check_session
from services.backup import list_backups


class PublicAPI:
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
               "server_time": time.time(), "warnings": system_warnings() if authed else []}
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
                   "schema": schema, "schema_latest": 3, "cty": config.CDB.source if config.CDB else "", **counts},
            "memory": {"rss": rss, "limit": limit, "host_total": meminfo("MemTotal"), "host_available": meminfo("MemAvailable")},
            "power": {"journal": journal, "synchronous": {0: "OFF", 1: "NORMAL", 2: "FULL", 3: "EXTRA"}.get(sync, str(sync)),
                      "check": POWER["check"], "unclean": POWER["unclean"], "events": events[:5],
                      "supply": pi_power(), "disk": disk, "low_disk": LOW_DISK},
            "security": {"https": self.is_https(), "cookie_days": SESSION_DAYS, "login_limit": "同一来源 10 分钟内错 5 次锁定",
                         "allowed_hosts": sorted(ALLOWED_HOSTS), "trust_proxy": TRUST_PROXY, "max_upload": MAX_BODY,
                         "wsjtx": WSJTX_PORT},
            "backup": {"latest": backups[0] if backups else None, "count": len(backups), "keep": BACKUP_KEEP},
            "warnings": system_warnings(),
        })
