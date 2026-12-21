import refdata as R
import config
import datetime as dt
import json
import os
from config import BACKUP_DIR, DATA_DIR, IMAGE_DIR, log
from core.database import SCHEMA, connect, get_json_setting, get_setting, set_setting
from core.fields import QSO_COLUMNS, REAL_COLUMNS
from security.auth import hash_password
from security.setup import new_setup_code
from services.backup import make_backup
from services.profile import (
    ANTENNA_FIELDS,
    POWER_GROUPS,
    clean_address,
    clean_cert,
    clean_obj,
    clean_profile,
    clean_rig,
    clean_station_license,
)
from services.validation import clean_value, recompute_auto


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
    sig = f"{config.CDB.source}:{getattr(config.CDB, 'bundled_version', '')}:{config.CDB.entities}" if config.CDB else ""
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
