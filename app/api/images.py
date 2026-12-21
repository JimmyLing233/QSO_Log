import datetime as dt
import os
import secrets
from config import IMAGE_DIR, uint
from core.database import connect
from core.errors import ApiError
from core.records import now_iso
from core.system import write_file_atomic
from services.images import (
    IMAGE_COUNT_MAX,
    IMAGE_KINDS,
    IMAGE_MAX,
    IMAGE_TOTAL_MAX,
    clean_image_meta,
    image_row,
    image_type,
)


class ImagesAPI:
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
            raise ApiError(507, "图片库已满（最多 %d 张、%d MB），请先删除一些图片" % (IMAGE_COUNT_MAX, IMAGE_TOTAL_MAX // (1024 * 1024)))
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
