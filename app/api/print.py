import datetime as dt
import hashlib
from config import APP_VERSION
from core.database import connect, get_json_setting
from core.errors import ApiError
from core.records import row_to_qso
from services.awards import awards
from services.contest import beacon_info, contest_info, net_info
from services.stats import build_filter
from services.validation import clean_text


class PrintAPI:
    # ---- 日志打印：按期间取出记录与台站信息，并给出数据摘要（防篡改核对） ----
    def api_get_print(self, route, params):
        where, args = build_filter({k: params.get(k, "") for k in ("from", "to", "type")})
        with connect() as conn:
            rows = conn.execute(f"SELECT * FROM qso {where} ORDER BY ts ASC, id ASC", args).fetchall()
        if len(rows) > 20000:
            raise ApiError(413, "一次最多打印 20000 条，请缩小时间范围")
        items = [row_to_qso(r) for r in rows]
        digest = hashlib.sha256()
        for q in items:
            line = "|".join(str(q.get(k) or "") for k in ("id", "ts", "call", "freq", "band", "mode", "power",
                                                          "rst_sent", "rst_rcvd", "station_call", "operator"))
            digest.update(line.encode("utf-8") + b"\n")
        me = get_json_setting("me", {})
        lics = get_json_setting("licenses", [])
        used = sorted({q["license_no"] for q in items if q.get("license_no")})
        ops = sorted({q["operator_name"] or q["operator"] for q in items if q.get("operator") or q.get("operator_name")})
        home = next((a for a in get_json_setting("addresses", []) if a.get("home")), None)
        self.json(200, {
            "items": items, "count": len(items), "qsos": sum(1 for q in items if q["qso_type"] != "SWL"),
            "swl": sum(1 for q in items if q["qso_type"] == "SWL"),
            "first": items[0]["ts"] if items else "", "last": items[-1]["ts"] if items else "",
            "digest": digest.hexdigest(), "generated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M"),
            "station": {"call": me.get("call", ""), "name": me.get("name", ""), "cert": me.get("license") or {},
                        "calls": sorted({q["station_call"] for q in items if q.get("station_call")}),
                        "licenses": [l for l in lics if (l.get("number") in used) or (not used and l.get("primary"))],
                        "operators": ops, "home": home},
            "version": APP_VERSION,
        })

    def api_get_awards(self, route, params):
        self.json(200, awards())

    def api_get_beacons(self, route, params):
        self.json(200, beacon_info())

    def api_get_net(self, route, params):
        call = clean_text(params.get("call"), 30).upper()
        self.json(200, net_info(params.get("name", ""), params.get("since", ""), call))

    def api_get_contest(self, route, params):
        call = clean_text(params.get("call"), 30).upper()
        self.json(200, contest_info(params.get("id", ""), call))
