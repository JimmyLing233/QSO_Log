import refdata as R
import config
import datetime as dt
from core.database import connect
from core.records import LicenseResolver
from services.validation import clean_text


# --------------------------------------------------------------------------- #
#  查询与统计
# --------------------------------------------------------------------------- #

SEARCH_COLS = ["call", "name", "qth", "comment", "country", "grid", "province", "city", "district",
               "landmark", "rpt_name", "sat_name", "heard_with", "sota_ref", "pota_ref", "contest_id", "net", "qsl_ref"]


def build_filter(params):
    where, args = [], []
    q = params.get("q", "").strip()
    if q:
        like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append("(" + " OR ".join(f"{c} LIKE ? ESCAPE '\\'" for c in SEARCH_COLS) + ")")
        args += [like] * len(SEARCH_COLS)
    band = params.get("band", "")
    if band.startswith("cat:") and band[4:] in R.BAND_CATS:
        names = R.BAND_CATS[band[4:]]
        where.append("band IN (" + ",".join("?" * len(names)) + ")")
        args += names
        params = dict(params, band="")
    for key, col in (("band", "band"), ("mode", "mode"), ("province", "province")):
        if params.get(key):
            where.append(f"{col} = ?")
            args.append(params[key].upper() if key == "mode" else params[key])
    if params.get("from"):
        where.append("ts >= ?")
        args.append(params["from"][:10] + " 00:00:00")
    if params.get("to"):
        where.append("ts <= ?")
        args.append(params["to"][:10] + " 23:59:59")
    qsl = params.get("qsl")
    if qsl == "pending":
        where.append("qsl_rcvd <> 'Y' AND lotw_rcvd <> 'Y' AND eqsl_rcvd <> 'Y'")
    elif qsl == "confirmed":
        where.append("(qsl_rcvd = 'Y' OR lotw_rcvd = 'Y' OR eqsl_rcvd = 'Y')")
    typ = params.get("type")
    if typ == "qso":
        where.append("qso_type <> 'SWL'")
    elif typ == "swl":
        where.append("qso_type = 'SWL'")
    if params.get("net"):
        where.append("net = ?")
        args.append(clean_text(params["net"], 60))
    via = params.get("via")
    if via == "direct":
        where.append("via = ''")
    elif via in ("RPT", "SAT", "NET"):
        where.append("via = ?")
        args.append(via)
    return ("WHERE " + " AND ".join(where)) if where else "", args


def power_issue(row, lic):
    if row["qso_type"] == "SWL":
        return None
    if callable(lic):
        lic = lic(row)
    return R.power_check(row["freq"], row["band"], row["power"], lic)


def stats():
    lic = LicenseResolver()
    with connect() as conn:
        def one(sql, *a):
            return conn.execute(sql, a).fetchone()[0]
        Q = "qso_type <> 'SWL'"
        now = dt.datetime.now(dt.timezone.utc)
        year, month = now.strftime("%Y"), now.strftime("%Y-%m")
        res = {
            "total": one(f"SELECT COUNT(*) FROM qso WHERE {Q}"),
            "swl": one("SELECT COUNT(*) FROM qso WHERE qso_type='SWL'"),
            "calls": one(f"SELECT COUNT(DISTINCT base_call) FROM qso WHERE {Q}"),
            "countries": one(f"SELECT COUNT(DISTINCT country) FROM qso WHERE {Q} AND country <> ''"),
            "dxcc": one(f"SELECT COUNT(DISTINCT dxcc) FROM qso WHERE {Q} AND dxcc <> ''"),
            "this_year": one(f"SELECT COUNT(*) FROM qso WHERE {Q} AND substr(ts,1,4)=?", year),
            "this_month": one(f"SELECT COUNT(*) FROM qso WHERE {Q} AND substr(ts,1,7)=?", month),
            "confirmed": one(f"SELECT COUNT(*) FROM qso WHERE {Q} AND (qsl_rcvd='Y' OR lotw_rcvd='Y' OR eqsl_rcvd='Y')"),
            "first": one(f"SELECT MIN(ts) FROM qso WHERE {Q}"),
            "last": one(f"SELECT MAX(ts) FROM qso WHERE {Q}"),
            "cty_source": config.CDB.source if config.CDB else "builtin",
        }

        def group(col, order="n DESC", limit=None):
            sql = f"SELECT {col} AS k, COUNT(*) AS n FROM qso WHERE {Q} AND {col}<>'' GROUP BY {col} ORDER BY {order}"
            if limit:
                sql += f" LIMIT {int(limit)}"
            return [dict(r) for r in conn.execute(sql)]
        order = {b[0]: i for i, b in enumerate(R.BANDS)}
        res["bands"] = sorted(group("band"), key=lambda r: order.get(r["k"], 99))
        res["modes"] = group("mode", limit=10)
        res["countries_top"] = group("country", limit=10)
        prov = {r["k"]: r["n"] for r in group("province") if r["k"] in R.CN_PROVINCES}
        res["provinces"] = [{"k": p, "s": R.PROV_SHORT[p], "n": prov.get(p, 0)} for p in R.CN_PROVINCES]
        res["provinces_worked"] = sum(1 for p in R.CN_PROVINCES if prov.get(p))
        via_names = {"": "直频", "RPT": "中继", "SAT": "卫星", "NET": "网络"}
        res["via"] = [{"k": via_names.get(r["k"], r["k"]), "n": r["n"]} for r in conn.execute(
            f"SELECT via AS k, COUNT(*) AS n FROM qso WHERE {Q} GROUP BY via ORDER BY n DESC")]
        y, m = now.year, now.month
        months = []
        for _ in range(12):
            months.append(f"{y:04d}-{m:02d}")
            m -= 1
            if m == 0:
                y, m = y - 1, 12
        months.reverse()
        counts = {r["k"]: r["n"] for r in conn.execute(
            f"SELECT substr(ts,1,7) AS k, COUNT(*) AS n FROM qso WHERE {Q} AND ts >= ? GROUP BY k",
            (months[0] + "-01",))}
        res["months"] = [{"k": k, "n": counts.get(k, 0)} for k in months]
        hours = {r["k"]: r["n"] for r in conn.execute(
            f"SELECT CAST(substr(ts,12,2) AS INTEGER) AS k, COUNT(*) AS n FROM qso WHERE {Q} GROUP BY k")}
        res["hours"] = [{"k": h, "n": hours.get(h, 0)} for h in range(24)]
        res["farthest"] = None
        far = conn.execute(f"SELECT call, distance, country FROM qso WHERE {Q} AND distance IS NOT NULL "
                           "ORDER BY distance DESC LIMIT 1").fetchone()
        if far:
            res["farthest"] = dict(far)
        res["no_my_grid"] = conn.execute(f"SELECT COUNT(*) FROM qso WHERE {Q} AND grid <> '' AND (my_grid = '' OR my_grid IS NULL)").fetchone()[0]
        res["license_set"] = bool(lic.base["class"] or lic.base["hf_max"] or lic.base["vhf_max"] or lic.by_key)
        res["power_issues"] = 0
        if res["license_set"]:
            for r in conn.execute("SELECT qso_type, freq, band, power, operator, operator_name, license_no FROM qso WHERE power <> ''"):
                if power_issue(r, lic):
                    res["power_issues"] += 1
    return res
