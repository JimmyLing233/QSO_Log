import datetime as dt
from core.database import get_json_setting, get_setting
from core.fields import QSO_COLUMNS, REAL_COLUMNS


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
