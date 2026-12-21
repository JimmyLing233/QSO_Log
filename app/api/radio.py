import linkage as L
import online as O
import datetime as dt
import json
import time
from core.database import get_json_setting, set_setting
from core.errors import ApiError
from services.adif import parse_adif
from services.online import (
    HAMQTH,
    ONLINE_CLIENT,
    SOLAR_FAIL,
    SOLAR_LOCK,
    callbook_lookup,
    online_config,
    online_sync,
)
from services.radio import (
    CAT,
    WSJTX,
    cat_config,
    clean_cat,
    clean_wsjtx,
    linkage_payload,
    rig_state,
    start_linkage,
    wsjtx_config,
)
from services.stats import stats
from services.validation import CALL_RE, clean_text


class RadioAPI:
    # ---- 在线服务 ----------------------------------------------------------
    def api_get_online(self, route, params):
        self.json(200, O.public_config(online_config()))

    def api_put_online(self, route, params):
        try:
            cfg = O.clean_config(self.read_json(), online_config())
        except O.OnlineError as e:
            raise ApiError(400, str(e)) from None
        set_setting("online", json.dumps(cfg, ensure_ascii=False))
        self.json(200, O.public_config(cfg))

    def api_post_online(self, route, params):
        parts = route.split("/")
        if len(parts) != 3 or parts[2] not in O.SERVICES or parts[1] not in ("test", "sync"):
            raise ApiError(404, "Not found")
        action, service = parts[1], parts[2]
        if action == "sync":
            if service == "hamqth":
                raise ApiError(400, "HamQTH 只用于呼号查询")
            return self.json(200, online_sync(service))
        cfg = online_config().get(service, {})
        if not (cfg.get("user") and cfg.get("password")):
            raise ApiError(400, "请先保存用户名和密码")
        try:
            if service == "hamqth":
                HAMQTH.login(cfg, force=True)
                msg = "HamQTH 登录成功"
            elif service == "eqsl":
                body = O.eqsl_download(ONLINE_CLIENT, cfg, dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=1))
                msg = f"eQSL 连接成功（最近一天 {len(parse_adif(body)) if body else 0} 张确认）"
            else:
                body = O.lotw_download(ONLINE_CLIENT, cfg, dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=1))
                msg = f"LoTW 连接成功（最近一天 {len(parse_adif(body))} 条确认）"
        except O.OnlineError as e:
            raise ApiError(502, str(e)) from None
        self.json(200, {"ok": True, "message": msg})

    # ---- 电台联动 ----------------------------------------------------------
    def api_get_linkage(self, route, params):
        self.json(200, linkage_payload())

    def api_put_linkage(self, route, params):
        data = self.read_json()
        if "wsjtx" in data:
            set_setting("wsjtx", json.dumps(clean_wsjtx(data["wsjtx"], wsjtx_config()), ensure_ascii=False))
        if "cat" in data:
            set_setting("cat", json.dumps(clean_cat(data["cat"], cat_config()), ensure_ascii=False))
        start_linkage()
        self.json(200, linkage_payload())

    def api_post_linkage(self, route, params):
        if route != "linkage/test/cat":
            raise ApiError(404, "Not found")
        cfg = clean_cat(self.read_json() if int(self.headers.get("Content-Length") or 0) else {}, cat_config())
        try:
            freq, mode = CAT.read_once(cfg)
        except (OSError, ValueError, L.xmlrpc.client.Error) as e:
            raise ApiError(502, f"连接 {cfg['type']}（{cfg['host']}:{cfg['port']}）失败：{L.safe_error(e)}") from None
        self.json(200, {"ok": True, "freq": round(freq, 6), "mode": mode})

    def api_get_live(self, route, params):
        """记录页轮询：新的自动记录与电台当前频率。"""
        try:
            since = int(params.get("since", "0") or 0)
        except ValueError:
            since = 0
        snap = WSJTX.snapshot(since)
        self.json(200, {"seq": snap["seq"], "events": snap["events"], "rig": rig_state(),
                        "wsjtx": wsjtx_config()["enabled"], "cat": cat_config()["enabled"]})

    # ---- 太阳与地磁指数 ----------------------------------------------------
    def api_get_solar(self, route, params):
        cfg = get_json_setting("solar", {"enabled": False})
        cache = get_json_setting("solar_cache", None)
        if not cfg.get("enabled"):
            return self.json(200, {"enabled": False, "data": cache})
        fresh = cache and time.time() - cache.get("fetched_at", 0) < O.SOLAR_TTL
        refresh = params.get("refresh") == "1"
        # 断网时：失败后 5 分钟内不再自动重试，直接给上次的数据，免得每次打开都要等超时
        if not fresh and not refresh and time.time() - SOLAR_FAIL["at"] < 300:
            return self.json(200, {"enabled": True, "data": cache, "error": SOLAR_FAIL["error"], "offline": True})
        if not fresh or refresh and time.time() - (cache or {}).get("fetched_at", 0) > 60:
            with SOLAR_LOCK:
                try:
                    cache = O.fetch_solar(ONLINE_CLIENT)
                    set_setting("solar_cache", json.dumps(cache, ensure_ascii=False))
                    SOLAR_FAIL.update(at=0, error="")
                except O.OnlineError as e:
                    SOLAR_FAIL.update(at=time.time(), error=str(e))
                    return self.json(200, {"enabled": True, "data": cache, "error": str(e), "offline": True})
        self.json(200, {"enabled": True, "data": cache})

    def api_put_solar(self, route, params):
        data = self.read_json()
        set_setting("solar", json.dumps({"enabled": bool(data.get("enabled"))}))
        self.json(200, {"ok": True})

    def api_get_callbook(self, route, params):
        call = clean_text(params.get("call"), 30).upper().replace(" ", "")
        if not CALL_RE.match(call):
            raise ApiError(400, "呼号格式不正确")
        data, cached = callbook_lookup(call, params.get("refresh") == "1")
        self.json(200, {"call": call, "found": bool(data), "cached": cached, "data": data})

    def api_get_stats(self, route, params):
        self.json(200, stats())
