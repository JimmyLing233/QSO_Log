import refdata as R
import config
import datetime as dt
import os
import re
import secrets
import sqlite3
from config import APP_VERSION, BACKUP_DIR, uint
from core.database import connect
from core.errors import ApiError
from core.fields import QSL, QSO_COLUMNS
from core.records import LicenseResolver, now_iso, row_to_qso
from services.adif import adif_field, qso_to_adif
from services.backup import make_backup, prune_backups
from services.radio import MY_PLACE_KEYS, fill_my_place, home_place
from services.stats import build_filter, power_issue
from services.validation import clean_qso, clean_text


class QsoAPI:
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
                    raise ApiError(400, f"不能批量修改 {k}")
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
                raise ApiError(500, f"删除前备份失败，没有删除：{e}") from None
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
        info = config.CDB.lookup(call)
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
            "cqz": info.get("cqz", ""), "ituz": info.get("ituz", ""), "cty_source": config.CDB.source,
            "count": len(qsos), "swl_count": len(items) - len(qsos),
            "worked": sorted({(r["band"], r["mode"]) for r in qsos}),
            "recent": items[:6], "latest": latest,
            "distance": R.distance_km(mygrid, target_grid) if mygrid and target_grid else None,
        })
