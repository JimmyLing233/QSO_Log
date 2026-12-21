import glob
import json
import os
import secrets
import shutil
import sqlite3
import time
from config import DATA_DIR, log
from core.database import connect, get_json_setting, set_setting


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
        out.append({"key": "db", "level": "err", "text": "数据库自检发现问题（" + c["detail"][:80] + "）。数据没有被改动，建议到“设置 → 数据”从最近的自动备份恢复。"})
    pw = pi_power()
    if pw and (pw["now"] or pw.get("since_boot")):
        out.append({"key": "volt", "level": "warn", "text": ("树莓派正在欠压" if pw["now"] else "树莓派开机以来出现过欠压") +
                    "：电源或数据线供电不足，容易导致 SD 卡损坏、数据丢失。建议换用官方电源（树莓派 4 用 5V 3A，树莓派 5 用 5V 5A）和短而粗的线。"})
    try:
        du = shutil.disk_usage(DATA_DIR)
        if du.free < LOW_DISK:
            out.append({"key": "disk", "level": "warn", "text": f"存储空间只剩 {du.free // (1024 * 1024)} MB，空间耗尽时无法保存记录和备份。请清理磁盘，或删除 data/backups 里的旧文件。"})
    except OSError:
        pass
    return out
