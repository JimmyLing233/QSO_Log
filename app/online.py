"""在线服务：HamQTH 呼号查询，eQSL / LoTW 确认下载。

所有请求都由服务器发出，账号密码只保存在本机数据库里，不会返回给浏览器。
默认全部关闭；不联网时日志功能不受影响。
"""
import datetime as dt
import json
import logging
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from i18n import Msg

log = logging.getLogger("qsolog.online")

USER_AGENT = "QSOLog/{version} (self-hosted logbook)"
HAMQTH_URL = os.environ.get("HAMQTH_URL", "https://www.hamqth.com/xml.php")
EQSL_URL = os.environ.get("EQSL_URL", "https://www.eqsl.cc/qslcard/DownloadInBox.cfm")
LOTW_URL = os.environ.get("LOTW_URL", "https://lotw.arrl.org/lotwuser/lotwreport.adi")
TIMEOUT = 8
CACHE_DAYS = 14
MISS_DAYS = 1
MATCH_MINUTES = 30

SERVICES = {
    "hamqth": {"label": "HamQTH", "fields": ("user", "password"), "flags": ("auto",)},
    "eqsl": {"label": "eQSL", "fields": ("user", "password", "nickname"), "flags": ()},
    "lotw": {"label": "LoTW", "fields": ("user", "password"), "flags": ()},
}
SECRET = {"password"}


class OnlineError(Exception):
    pass


# --------------------------------------------------------------------------- #
#  配置：密码只进不出
# --------------------------------------------------------------------------- #
def clean_config(data, old):
    """合并浏览器提交的配置。密码留空表示不修改，clear_password 为真表示清除。"""
    if not isinstance(data, dict):
        data = {}
    out = {}
    for key, spec in SERVICES.items():
        src = data.get(key) if isinstance(data.get(key), dict) else {}
        prev = old.get(key, {}) if isinstance(old.get(key), dict) else {}
        item = {"enabled": bool(src.get("enabled", prev.get("enabled", False)))}
        for f in spec["fields"]:
            if f in SECRET:
                val = src.get(f)
                if src.get("clear_" + f):
                    item[f] = ""
                elif isinstance(val, str) and val:
                    item[f] = val[:100]
                else:
                    item[f] = prev.get(f, "")
            else:
                val = src.get(f, prev.get(f, ""))
                item[f] = str(val or "").strip()[:60]
        for f in spec["flags"]:
            item[f] = bool(src.get(f, prev.get(f, True)))
        for f in ("last_sync", "last_result"):
            if f in prev:
                item[f] = prev[f]
        if item["enabled"] and not (item.get("user") and item.get("password")):
            raise OnlineError(Msg("启用 {service} 需要填写用户名和密码", service=spec['label']))
        out[key] = item
    return out


def public_config(cfg):
    """返回给浏览器的配置：密码只告诉“已设置”。"""
    out = {}
    for key, spec in SERVICES.items():
        item = dict(cfg.get(key, {}))
        item.setdefault("enabled", False)
        for f in spec["fields"]:
            item.setdefault(f, "")
        for f in spec["flags"]:
            item.setdefault(f, True)
        for f in SECRET:
            if f in item:
                item["has_" + f] = bool(item.pop(f))
        item["label"] = spec["label"]
        out[key] = item
    return out


# --------------------------------------------------------------------------- #
#  HTTP
# --------------------------------------------------------------------------- #
class Client:
    def __init__(self, version):
        self.ua = USER_AGENT.format(version=version)

    def get(self, url, params=None, limit=4 * 1024 * 1024):
        if params:
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={"User-Agent": self.ua, "Accept": "*/*"})
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT if limit < 8 * 1024 * 1024 else 60) as res:
                body = res.read(limit + 1)
                final = res.geturl()
        except urllib.error.HTTPError as e:
            raise OnlineError(Msg("{host} 返回 HTTP {code}", host=urllib.parse.urlsplit(url).netloc, code=e.code)) from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            reason = getattr(e, "reason", e)
            raise OnlineError(Msg("无法连接 {host}：{reason}（服务器需要能访问外网）", host=urllib.parse.urlsplit(url).netloc, reason=reason)) from None
        if len(body) > limit:
            raise OnlineError(Msg("返回的数据过大"))
        return body, final


def _strip_ns(root):
    for el in root.iter():
        if isinstance(el.tag, str) and "}" in el.tag:
            el.tag = el.tag.split("}", 1)[1]
    return root


# --------------------------------------------------------------------------- #
#  HamQTH（免费，需要 HamQTH 账号）
#  登录：xml.php?u=用户名&p=密码 -> session_id（约 1 小时有效）
#  查询：xml.php?id=session_id&callsign=呼号&prg=程序名
# --------------------------------------------------------------------------- #
HAMQTH_KEYS = {
    "callsign": "call", "nick": "nick", "adr_name": "full_name", "qth": "qth", "adr_city": "city",
    "country": "country", "adif": "dxcc", "itu": "ituz", "cq": "cqz", "grid": "grid",
    "continent": "cont", "latitude": "lat", "longitude": "lon", "lotw": "lotw", "eqsl": "eqsl",
    "qsl": "qsl_bureau", "qsldirect": "qsl_direct", "qsl_via": "qsl_via", "iota": "iota",
    "utc_offset": "utc_offset", "web": "web",
}


class HamQTH:
    def __init__(self, client):
        self.client = client
        self.lock = threading.Lock()
        self.session = None  # (user, id, expires)

    def _xml(self, params):
        body, _ = self.client.get(HAMQTH_URL, params, limit=512 * 1024)
        try:
            head = body[:4096].lower()
            if b"<!doctype" in head or b"<!entity" in head:
                raise OnlineError(Msg("返回的数据格式异常"))
            return _strip_ns(ET.fromstring(body))
        except ET.ParseError:
            raise OnlineError(Msg("HamQTH 返回的内容无法解析")) from None

    def login(self, cfg, force=False):
        with self.lock:
            s = self.session
            if not force and s and s[0] == cfg["user"] and s[2] > time.time():
                return s[1]
            root = self._xml({"u": cfg["user"], "p": cfg["password"]})
            sid = root.findtext("session/session_id")
            if not sid:
                err = root.findtext("session/error") or "未知错误"
                self.session = None
                raise OnlineError(Msg("HamQTH 登录失败：{err}", err=err))
            self.session = (cfg["user"], sid, time.time() + 50 * 60)
            return sid

    def lookup(self, cfg, call, app_name):
        for attempt in (0, 1):
            sid = self.login(cfg, force=attempt == 1)
            root = self._xml({"id": sid, "callsign": call, "prg": app_name})
            search = root.find("search")
            if search is not None:
                out = {}
                for tag, key in HAMQTH_KEYS.items():
                    val = (search.findtext(tag) or "").strip()
                    if val:
                        out[key] = val[:200]
                return out
            err = (root.findtext("session/error") or "").strip()
            if "not found" in err.lower():
                return None
            if "session" in err.lower() and attempt == 0:
                continue
            raise OnlineError(Msg("HamQTH：{error}", error=err or Msg("未知错误")))
        return None


def normalize_hamqth(d):
    """把 HamQTH 的字段整理成日志里能直接用的值。"""
    out = {"source": "HamQTH"}
    name = d.get("full_name") or d.get("nick") or ""
    out["name"] = name
    out["nick"] = d.get("nick", "")
    grid = d.get("grid", "")
    if re.fullmatch(r"[A-Ra-r]{2}(\d{2}([A-Xa-x]{2})?)?", grid):
        out["grid"] = grid[:2].upper() + grid[2:4] + grid[4:6].lower()
    out["qth"] = d.get("qth") or d.get("city") or ""
    out["city"] = d.get("city") or d.get("qth") or ""
    out["country_en"] = d.get("country", "")
    for k in ("dxcc", "cqz", "ituz"):
        if d.get(k, "").isdigit() and int(d[k]) > 0:
            out[k] = int(d[k])
    out["cont"] = d.get("cont", "")[:2].upper()
    out["qsl_via"] = d.get("qsl_via", "").upper()[:40]
    out["lotw"] = d.get("lotw", "").upper() == "Y"
    out["eqsl"] = d.get("eqsl", "").upper() == "Y"
    out["qsl_bureau"] = d.get("qsl_bureau", "").upper() == "Y"
    out["qsl_direct"] = d.get("qsl_direct", "").upper() == "Y"
    out["iota"] = d.get("iota", "").upper()
    return {k: v for k, v in out.items() if v not in ("", None)}


# --------------------------------------------------------------------------- #
#  eQSL：DownloadInBox.cfm 生成一个 .adi 文件，页面里给出下载链接
# --------------------------------------------------------------------------- #
def eqsl_download(client, cfg, since=None):
    params = {"UserName": cfg["user"], "Password": cfg["password"]}
    if cfg.get("nickname"):
        params["QTHNickname"] = cfg["nickname"]
    if since:
        params["RcvdSince"] = since.strftime("%Y%m%d%H%M")
    body, final = client.get(EQSL_URL, params, limit=1024 * 1024)
    text = body.decode("utf-8", errors="replace")
    if re.search(r"<eoh>", text, re.I):  # 直接返回了 ADIF
        return body
    m = re.search(r'href\s*=\s*["\']?([^"\'\s>]+\.adi)', text, re.I)
    if not m:
        if re.search(r"no log entries|no qsls", text, re.I):
            return b""
        err = re.search(r"Error:\s*([^<\r\n]{1,160})", text, re.I)
        msg = err.group(1).strip() if err else "页面里没有找到 ADIF 下载链接"
        if re.search(r"password|username", msg, re.I):
            msg = "用户名或密码错误（" + msg + "）"
        raise OnlineError("eQSL：" + msg)
    url = urllib.parse.urljoin(final, m.group(1))
    if urllib.parse.urlsplit(url).netloc != urllib.parse.urlsplit(final).netloc:
        raise OnlineError(Msg("eQSL 返回了其他站点的下载链接，已拒绝"))
    data, _ = client.get(url, limit=64 * 1024 * 1024)
    return data


# --------------------------------------------------------------------------- #
#  LoTW：lotwreport.adi 直接返回 ADIF；密码错误时返回 HTML 页面
# --------------------------------------------------------------------------- #
def lotw_download(client, cfg, since=None):
    params = {"login": cfg["user"], "password": cfg["password"], "qso_query": "1", "qso_qsl": "yes",
              "qso_qsldetail": "yes"}
    params["qso_qslsince"] = since.strftime("%Y-%m-%d") if since else "1900-01-01"
    body, _ = client.get(LOTW_URL, params, limit=64 * 1024 * 1024)
    if not re.search(rb"<eoh>", body, re.I):
        text = body[:4000].decode("utf-8", errors="replace")
        if re.search(r"password|username|log ?in", text, re.I):
            raise OnlineError(Msg("LoTW：用户名或密码错误"))
        raise OnlineError(Msg("LoTW 返回的不是 ADIF 文件"))
    return body


# --------------------------------------------------------------------------- #
#  确认匹配：呼号 + 时间（±30 分钟）+ 波段，模式只作为优先条件
# --------------------------------------------------------------------------- #
def _rec_time(rec):
    date = rec.get("QSO_DATE", "").strip()
    t = (rec.get("TIME_ON", "").strip() + "0000")[:4]
    try:
        return dt.datetime.strptime(date + t, "%Y%m%d%H%M")
    except ValueError:
        return None


def match_confirmations(conn, records, service, band_from_freq, mode_family):
    """把下载到的确认写回本地记录。只把 *_rcvd 改为 Y（顺带把空的 *_sent 设为 Y），不改其他字段。"""
    rcvd_col, sent_col = f"{service}_rcvd", f"{service}_sent"
    result = {"total": 0, "matched": 0, "updated": 0, "already": 0, "unmatched": []}
    now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    for rec in records:
        if service == "lotw" and rec.get("QSL_RCVD", "Y").upper() != "Y":
            continue
        result["total"] += 1
        call = rec.get("CALL", "").upper().strip()
        when = _rec_time(rec)
        band = rec.get("BAND", "").lower().strip()
        if not band:
            try:
                band = band_from_freq(float(rec.get("FREQ", "") or 0)) or ""
            except ValueError:
                band = ""
        mode = (rec.get("SUBMODE") or rec.get("MODE") or "").upper().strip()
        label = f"{call} {when:%Y-%m-%d %H:%M} {band} {mode}".strip() if when else call
        if not call or not when:
            _unmatched(result, label, "缺少呼号或时间")
            continue
        lo = (when - dt.timedelta(minutes=MATCH_MINUTES)).strftime("%Y-%m-%d %H:%M:%S")
        hi = (when + dt.timedelta(minutes=MATCH_MINUTES)).strftime("%Y-%m-%d %H:%M:%S")
        rows = conn.execute(
            f"SELECT id, ts, band, mode, station_call, {rcvd_col}, {sent_col} FROM qso "
            "WHERE call=? AND ts BETWEEN ? AND ? AND qso_type<>'SWL'", (call, lo, hi)).fetchall()
        own = rec.get("STATION_CALLSIGN", "").upper().strip()
        cands = [r for r in rows if (not band or not r["band"] or r["band"] == band)
                 and (not own or not r["station_call"] or r["station_call"] == own)]
        if not cands:
            _unmatched(result, label, "本地没有对应记录")
            continue

        def score(r):
            t = dt.datetime.strptime(r["ts"][:16], "%Y-%m-%d %H:%M")
            same_mode = 0 if not mode or r["mode"] == mode or mode_family(r["mode"]) == mode_family(mode) else 1
            return (same_mode, abs((t - when).total_seconds()))
        best = min(cands, key=score)
        result["matched"] += 1
        if best[rcvd_col] == "Y":
            result["already"] += 1
            continue
        conn.execute(f"UPDATE qso SET {rcvd_col}='Y', {sent_col}=CASE WHEN {sent_col} IN ('', 'N', 'R', 'Q') "
                     f"THEN 'Y' ELSE {sent_col} END, updated_at=? WHERE id=?", (now, best["id"]))
        result["updated"] += 1
    return result


def _unmatched(result, label, why):
    if len(result["unmatched"]) < 100:
        result["unmatched"].append(f"{label}：{why}")
    result.setdefault("unmatched_count", 0)
    result["unmatched_count"] += 1


# --------------------------------------------------------------------------- #
#  呼号查询缓存
# --------------------------------------------------------------------------- #
CACHE_SCHEMA = """
CREATE TABLE IF NOT EXISTS callbook_cache (
  call TEXT NOT NULL, source TEXT NOT NULL, data TEXT NOT NULL, fetched_at REAL NOT NULL,
  PRIMARY KEY (call, source)
);
"""


def cache_get(conn, call, source):
    row = conn.execute("SELECT data, fetched_at FROM callbook_cache WHERE call=? AND source=?", (call, source)).fetchone()
    if not row:
        return None, False
    data = json.loads(row["data"])
    ttl = (CACHE_DAYS if data else MISS_DAYS) * 86400
    return data, time.time() - row["fetched_at"] < ttl


def cache_put(conn, call, source, data):
    conn.execute("INSERT INTO callbook_cache(call, source, data, fetched_at) VALUES(?,?,?,?) "
                 "ON CONFLICT(call, source) DO UPDATE SET data=excluded.data, fetched_at=excluded.fetched_at",
                 (call, source, json.dumps(data, ensure_ascii=False), time.time()))


# --------------------------------------------------------------------------- #
#  太阳与地磁指数：NOAA SWPC 公开数据（美国政府公共领域），由服务器取回并缓存 30 分钟
# --------------------------------------------------------------------------- #
SWPC = os.environ.get("SWPC_URL", "https://services.swpc.noaa.gov")
SOLAR_TTL = 30 * 60


def _rows(data):
    """SWPC 的 JSON 有两种写法：对象数组，或首行为表头的二维数组。统一成字典列表。"""
    if isinstance(data, list) and data and isinstance(data[0], list):
        head = [str(h) for h in data[0]]
        return [dict(zip(head, r)) for r in data[1:] if isinstance(r, list)]
    return [r for r in (data or []) if isinstance(r, dict)] if isinstance(data, list) else []


def _num(v):
    try:
        f = float(v)
        return f if f == f else None
    except (TypeError, ValueError):
        return None


def _pick(row, *keys):
    for k in keys:
        if k in row and _num(row[k]) is not None:
            return _num(row[k])
    return None


def xray_class(flux):
    if flux is None or flux <= 0:
        return ""
    for letter, base in (("X", 1e-4), ("M", 1e-5), ("C", 1e-6), ("B", 1e-7), ("A", 1e-8)):
        if flux >= base:
            return f"{letter}{flux / base:.1f}"
    return "A0.0"


def fetch_solar(client):
    out, errors = {"source": "NOAA SWPC", "fetched_at": time.time()}, []
    down = []   # 连不上时其余几项不再逐个等待超时

    def get(path):
        if down:
            raise OnlineError(down[0])
        try:
            body, _ = client.get(SWPC + path, limit=8 * 1024 * 1024)
        except OnlineError as e:
            if "无法连接" in str(e):
                down.append(str(e))
            raise
        return json.loads(body)

    try:
        rows = [r for r in _rows(get("/json/f107_cm_flux.json")) if _pick(r, "flux") is not None]
        rows.sort(key=lambda r: str(r.get("time_tag", "")))
        if rows:
            out["sfi"] = round(_pick(rows[-1], "flux"))
            out["sfi_time"] = str(rows[-1].get("time_tag", ""))[:16]
    except (OnlineError, ValueError) as e:
        errors.append(f"F10.7：{e}")
    try:
        rows = _rows(get("/products/noaa-planetary-k-index.json"))
        kp = [(str(r.get("time_tag", "")), _pick(r, "Kp", "kp", "kp_index", "estimated_kp"), _pick(r, "a_running", "ap"))
              for r in rows]
        kp = [x for x in kp if x[1] is not None]
        kp.sort()
        if kp:
            out["kp"] = round(kp[-1][1], 2)
            out["kp_time"] = kp[-1][0][:16]
            out["kp_recent"] = [{"t": t[:16], "kp": round(k, 2)} for t, k, _ in kp[-16:]]
            if kp[-1][2] is not None:
                out["a"] = round(kp[-1][2])
    except (OnlineError, ValueError) as e:
        errors.append(f"Kp：{e}")
    try:
        rows = _rows(get("/json/goes/primary/xrays-6-hour.json"))
        rows = [r for r in rows if str(r.get("energy", "")).startswith("0.1-0.8") and _pick(r, "flux") is not None]
        rows.sort(key=lambda r: str(r.get("time_tag", "")))
        if rows:
            out["xray"] = xray_class(_pick(rows[-1], "flux"))
            out["xray_time"] = str(rows[-1].get("time_tag", ""))[:16]
    except (OnlineError, ValueError) as e:
        errors.append(f"X 射线：{e}")
    try:
        rows = _rows(get("/json/solar-cycle/observed-solar-cycle-indices.json"))
        rows = [r for r in rows if _pick(r, "ssn") is not None]
        rows.sort(key=lambda r: str(r.get("time-tag", r.get("time_tag", ""))))
        if rows:
            out["ssn"] = round(_pick(rows[-1], "ssn"))
            out["ssn_month"] = str(rows[-1].get("time-tag", rows[-1].get("time_tag", "")))[:7]
    except (OnlineError, ValueError) as e:
        errors.append(f"太阳黑子数：{e}")
    out["errors"] = errors
    if not any(k in out for k in ("sfi", "kp", "xray", "ssn")):
        raise OnlineError(Msg("没有取到任何数据：{errors}", errors="；".join(errors)))
    return out
