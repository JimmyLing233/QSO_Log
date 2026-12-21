import refdata as R
import config
from config import uint
from core.database import connect


# --------------------------------------------------------------------------- #
#  奖状进度与地图
# --------------------------------------------------------------------------- #
CONFIRMED_SQL = "(qsl_rcvd='Y' OR lotw_rcvd='Y' OR eqsl_rcvd='Y')"
VUCC_BANDS = {"6m", "4m", "2m", "1.25m", "70cm", "33cm", "23cm", "13cm", "9cm", "6cm", "3cm"}


def awards():
    """中国省份、DXCC、WAZ（CQ 分区）、WAC（大洲）、网格（含 VUCC）的通联与确认进度，以及地图数据。"""
    cache = {}

    def info(call):
        if call not in cache:
            cache[call] = config.CDB.lookup(call) if config.CDB else {}
        return cache[call]

    prov, dxcc, zones, conts, grids, vucc, points = {}, {}, {}, {}, {}, {}, {}
    unplaced = [0]
    with connect() as conn:
        rows = conn.execute(f"SELECT call, ts, band, mode, country, province, dxcc, cont, cqz, grid, "
                            f"{CONFIRMED_SQL} AS ok FROM qso WHERE qso_type <> 'SWL'").fetchall()
        mygrid = conn.execute("SELECT my_grid, COUNT(*) n FROM qso WHERE my_grid<>'' GROUP BY my_grid "
                              "ORDER BY n DESC LIMIT 1").fetchone()

    def mark(table, key, ok, label=None):
        if not key:
            return
        t = table.setdefault(key, {"k": key, "label": label or key, "n": 0, "ok": False})
        t["n"] += 1
        t["ok"] = t["ok"] or bool(ok)

    for r in rows:
        ok = r["ok"]
        if r["province"] in R.CN_PROVINCES:
            mark(prov, r["province"], ok)
        i = info(r["call"])
        country = r["country"] or i.get("country", "")
        key = (r["dxcc"] or str(i.get("dxcc") or "")) if r["country"] == i.get("country") or not r["country"] else ""
        mark(dxcc, f"#{key}" if key else country, ok, country)
        cont = r["cont"] or i.get("cont", "") or R.continent_of(country, r["call"])
        if cont in R.CONTINENTS:
            mark(conts, cont, ok, R.CONTINENTS[cont])
        z = str(r["cqz"] or i.get("cqz") or "")
        if uint(z) is not None and 1 <= int(z) <= 40:
            mark(zones, int(z), ok)
        g = (r["grid"] or "")[:4].upper()
        loc = None
        if len(g) == 4 and R.GRID_RE.match(g):
            mark(grids, g, ok)
            if r["band"] in VUCC_BANDS:
                mark(vucc, g, ok)
            c = R.grid_center(g)
            loc = (g, "grid", g, c)
        elif r["province"] in R.PROVINCE_CAPITALS:
            loc = ("P:" + r["province"], "prov", R.PROV_SHORT[r["province"]], R.PROVINCE_CAPITALS[r["province"]])
        elif country:
            c = R.country_point(country, r["call"])
            if c:
                loc = ("C:" + country + ("AS" if c == (55.03, 82.92) else ""), "country", country, c)
        if loc:
            p = points.setdefault(loc[0], {"g": loc[2], "kind": loc[1], "lat": round(loc[3][0], 2), "lon": round(loc[3][1], 2),
                                           "n": 0, "ok": False, "calls": [], "bands": set(), "last": ""})
            p["n"] += 1
            p["ok"] = p["ok"] or bool(ok)
            if r["call"] not in p["calls"] and len(p["calls"]) < 4:
                p["calls"].append(r["call"])
            if r["band"]:
                p["bands"].add(r["band"])
            p["last"] = max(p["last"], r["ts"])
        else:
            unplaced[0] += 1

    def summary(table, total=None):
        items = sorted(table.values(), key=lambda x: (-x["n"], str(x["k"])))
        return {"worked": len(items), "confirmed": sum(1 for x in items if x["ok"]), "total": total, "items": items}

    for p in points.values():
        p["bands"] = sorted(p["bands"])
    home = R.grid_center(mygrid["my_grid"]) if mygrid else None
    return {
        "provinces": {**summary(prov, len(R.CN_PROVINCES)),
                      "all": [{"k": p, "s": R.PROV_SHORT[p], "n": prov.get(p, {}).get("n", 0),
                               "ok": prov.get(p, {}).get("ok", False)} for p in R.CN_PROVINCES]},
        "dxcc": summary(dxcc, 340),
        "waz": {**summary(zones, 40), "all": [{"k": z, "n": zones.get(z, {}).get("n", 0),
                                                "ok": zones.get(z, {}).get("ok", False)} for z in range(1, 41)]},
        "wac": {**summary(conts, 6), "all": [{"k": c, "label": R.CONTINENTS[c], "n": conts.get(c, {}).get("n", 0),
                                              "ok": conts.get(c, {}).get("ok", False)} for c in ("AS", "EU", "AF", "NA", "SA", "OC")]},
        "grids": summary(grids),
        "vucc": summary(vucc, 100),
        "map": {"points": sorted(points.values(), key=lambda p: -p["n"]),
                "home": {"grid": mygrid["my_grid"], "lat": home[0], "lon": home[1]} if home else None,
                "unplaced": unplaced[0], "total": len(rows)},
        "cty_source": config.CDB.source if config.CDB else "builtin",
    }
