import refdata as R
import repeaters as RP
import config
import csv
import json
import os
import time
from config import APP_VERSION, DATA_DIR
from core.database import connect, get_json_setting, set_setting
from core.errors import ApiError
from core.records import license_settings
from services.profile import (
    POWER_GROUPS,
    REPEATER_FIELDS,
    SETTING_LISTS,
    clean_list,
    clean_me,
    clean_obj,
)
from services.validation import clean_value, recompute_auto


class SettingsAPI:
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
                "cty": config.CDB.status(), "bands": R.BANDS, "provinces": R.CN_PROVINCES,
                "ctcss": R.CTCSS_TONES}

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
            config.CDB.load()
            return self.json(200, {"ok": True, "entities": n, "cty": config.CDB.status()})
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
            raise ApiError(400, str(e)) from None
        if not items:
            raise ApiError(400, "文件里没有认出中继（需要频率列）")
        if len(items) > RP.MAX_IMPORT:
            raise ApiError(400, "一次最多导入 %d 条" % RP.MAX_IMPORT)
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
        config.CDB.load()
        self.json(200, {"ok": True, "cty": config.CDB.status()})

    def api_post_recompute(self, route, params):
        """用当前国家数据重新识别“自动识别”的国家/地区与省份，手动填写的不动。"""
        with connect() as conn:
            changed = recompute_auto(conn)
        self.json(200, {"ok": True, "changed": changed})


def CountryDB_FILES():  # noqa: N802
    return [os.path.join(DATA_DIR, n) for n in R.CountryDB.FILES]
