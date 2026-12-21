import csv
import datetime as dt
import io
import json
import os
import re
import secrets
import shutil
from config import APP_VERSION, BACKUP_DIR, BACKUP_KEEP, DATA_DIR
from core.database import connect
from core.errors import ApiError
from core.fields import QSO_COLUMNS
from core.records import now_iso
from services.adif import adif_field, adif_to_qso, parse_adif, qso_to_adif
from services.backup import RESTORE_MAX, build_full_backup, list_backups, make_backup
from services.contest import cabrillo
from services.radio import fill_my_place, home_place
from services.restore import restore_from
from services.stats import build_filter
from services.validation import clean_text


class TransferAPI:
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
