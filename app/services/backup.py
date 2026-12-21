from contextlib import closing
import refdata as R
import datetime as dt
import json
import os
import re
import shutil
import sqlite3
import threading
import time
import urllib.parse
import zipfile
from config import APP_VERSION, BACKUP_DIR, BACKUP_KEEP, DATA_DIR, IMAGE_DIR, log
from core.database import connect
from core.errors import ApiError
from core.records import now_iso
from core.system import LOW_DISK, POWER, fsync_dir, fsync_path
from security.tls import WRAP_SETTING


# --------------------------------------------------------------------------- #
#  备份
# --------------------------------------------------------------------------- #

def make_backup(dest):
    """在线备份数据库。备份文件里不保留登录会话，别人拿到备份也无法借此登录。"""
    # Release both handles even if copying or sanitizing the snapshot fails.
    with closing(connect()) as src, closing(sqlite3.connect(dest)) as dst:
        with dst:
            src.backup(dst)
        with dst:
            dst.execute("DELETE FROM sessions")
            dst.execute("DELETE FROM settings WHERE key=?", (WRAP_SETTING,))   # 私钥的解密钥匙不进备份
            if dst.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mcp_keys'").fetchone():
                dst.execute("DELETE FROM mcp_keys")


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
