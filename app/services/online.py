import online as O
import refdata as R
import datetime as dt
import json
import threading
from config import APP_VERSION, log
from core.database import connect, get_json_setting, set_setting
from core.errors import ApiError
from services.adif import parse_adif


# --------------------------------------------------------------------------- #
#  在线服务（HamQTH / eQSL / LoTW），默认关闭
# --------------------------------------------------------------------------- #
ONLINE_CLIENT = O.Client(APP_VERSION)
HAMQTH = O.HamQTH(ONLINE_CLIENT)
SYNC_LOCK = threading.Lock()
SOLAR_FAIL = {"at": 0, "error": ""}   # 最近一次获取失败的时间与原因
SOLAR_LOCK = threading.Lock()


def online_config():
    return get_json_setting("online", {})


def mode_family(mode):
    return R.MODE_TO_ADIF.get(mode, (mode, ""))[0]


def callbook_lookup(call, refresh=False):
    cfg = online_config().get("hamqth", {})
    if not cfg.get("enabled"):
        raise ApiError(400, "未启用 HamQTH 查询")
    with connect() as conn:
        data, fresh = O.cache_get(conn, call, "hamqth")
    if data is not None and fresh and not refresh:
        return data, True
    try:
        raw = HAMQTH.lookup(cfg, call, "QSOLog")
    except O.OnlineError as e:
        if data is not None:  # 联网失败时用旧缓存
            return data, True
        raise ApiError(502, str(e)) from None
    if raw is None and "/" in call:
        try:
            raw = HAMQTH.lookup(cfg, R.base_call(call), "QSOLog")
        except O.OnlineError:
            raw = None
    result = O.normalize_hamqth(raw) if raw else {}
    if result.get("country_en"):
        result["country"] = R.normalize_country(result["country_en"]) or ""
    with connect() as conn:
        O.cache_put(conn, call, "hamqth", result)
    return result, False


def online_sync(service):
    cfg_all = online_config()
    cfg = cfg_all.get(service, {})
    if not cfg.get("enabled"):
        raise ApiError(400, f"未启用 {O.SERVICES[service]['label']}")
    if not SYNC_LOCK.acquire(blocking=False):
        raise ApiError(409, "另一个同步正在进行，请稍候")
    try:
        since = None
        if cfg.get("last_sync"):
            try:
                since = dt.datetime.strptime(cfg["last_sync"], "%Y-%m-%dT%H:%M:%SZ") - dt.timedelta(days=2)
            except ValueError:
                since = None
        started = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        fetch = O.eqsl_download if service == "eqsl" else O.lotw_download
        try:
            body = fetch(ONLINE_CLIENT, cfg, since)
        except O.OnlineError as e:
            raise ApiError(502, str(e)) from None
        records = parse_adif(body) if body else []
        with connect() as conn:
            result = O.match_confirmations(conn, records, service, R.band_from_freq, mode_family)
        result["since"] = since.strftime("%Y-%m-%d") if since else ""
        result["at"] = started
        cfg_all = online_config()
        item = cfg_all.setdefault(service, {})
        item["last_sync"] = started
        item["last_result"] = {k: result[k] for k in ("total", "matched", "updated", "already")}
        item["last_result"]["unmatched"] = result.get("unmatched_count", 0)
        set_setting("online", json.dumps(cfg_all, ensure_ascii=False))
        log.info("%s 同步：下载 %d 条确认，新确认 %d 条，未匹配 %d 条", service, result["total"],
                 result["updated"], result.get("unmatched_count", 0))
        return result
    finally:
        SYNC_LOCK.release()
