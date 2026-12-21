import refdata as R
import config
import datetime as dt
import os
import secrets
import shutil
import zipfile
from config import BACKUP_DIR, DATA_DIR, DB_PATH, IMAGE_DIR, log
from core.database import connect, get_setting, set_setting
from core.errors import ApiError
from core.migrations import init_db
from core.system import fsync_dir, fsync_path
from security.tls import WRAP_SETTING
from services.backup import (
    IMAGE_NAME_RE,
    RESTORE_LOCK,
    RESTORE_MAX,
    RESTORE_UNPACKED_MAX,
    check_db_file,
    make_backup,
    retry_locked,
)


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
                        raise ApiError(400, f"备份里的 {name} 异常（疑似压缩炸弹）")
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
            config.CDB.load()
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
