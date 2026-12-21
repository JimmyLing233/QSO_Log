import webauthn as W
import json
import secrets
import sqlite3
import time
from config import AUTH_JSON_MAX, SESSION_DAYS, log
from core.database import connect, get_json_setting, get_setting, set_setting
from core.errors import ApiError
from security.auth import LIMITER, create_session, token_hash
from security.passkeys import passkey_challenge, passkey_public, passkey_take, ua_name
from services.validation import clean_text


class PasskeysAPI:
    # ---- 通行密钥 -------------------------------------------------------------
    def webauthn_user_id(self):
        uid = get_setting("webauthn_user_id")
        if not uid:
            uid = W.b64u(secrets.token_bytes(16))
            set_setting("webauthn_user_id", uid)
        return uid

    def api_get_passkeys(self, route, params):
        try:
            rp, reason = self.webauthn_rp()[0], ""
        except ApiError as e:
            rp, reason = self.req_host()[1], e.message
        with connect() as conn:
            rows = conn.execute("SELECT * FROM passkeys ORDER BY created ASC").fetchall()
        items = [passkey_public(r, rp) for r in rows]
        self.json(200, {"items": items, "rp_id": rp, "unavailable": reason,
                        "admin": (get_json_setting("me", {}) or {}).get("name") or (get_json_setting("me", {}) or {}).get("call") or "管理员",
                        "session_days": SESSION_DAYS})

    def api_post_passkeys(self, route, params):
        rp, origin = self.webauthn_rp()
        sess = token_hash(self.cookie_token())
        if route == "passkeys/options":
            with connect() as conn:
                ids = [r[0] for r in conn.execute("SELECT id FROM passkeys WHERE rp_id=?", (rp,))]
            me = get_json_setting("me", {}) or {}
            label = me.get("call") or "qso-log"
            return self.json(200, {
                "challenge": passkey_challenge("create", sess, self.client_ip()), "rp": {"id": rp, "name": "QSO Log"},
                "user": {"id": self.webauthn_user_id(), "name": label, "displayName": me.get("name") or label},
                "pubKeyCredParams": [{"type": "public-key", "alg": -7}, {"type": "public-key", "alg": -8}, {"type": "public-key", "alg": -257}],
                "authenticatorSelection": {"residentKey": "required", "requireResidentKey": True, "userVerification": "required"},
                "attestation": "none", "timeout": 120000,
                "excludeCredentials": [{"type": "public-key", "id": i} for i in ids]})
        if route != "passkeys":
            raise ApiError(404, "Not found")
        data = self.read_json()
        cred = data.get("credential") if isinstance(data.get("credential"), dict) else {}
        try:
            cd = json.loads(W.b64u_dec((cred.get("response") or {}).get("clientDataJSON", "")))
        except (ValueError, TypeError, RecursionError):
            raise ApiError(400, "通行密钥数据格式不正确") from None
        passkey_take(str(cd.get("challenge", "")), "create", sess)
        try:
            info = W.verify_registration(cred, str(cd.get("challenge", "")), origin, rp)
        except (W.WebAuthnError, ValueError) as e:
            raise ApiError(400, f"添加失败：{e}") from None
        name = clean_text(data.get("name"), 40) or W.KNOWN_AAGUIDS.get(info["aaguid"]) or ua_name(self.headers.get("User-Agent", ""))
        with connect() as conn:
            if conn.execute("SELECT COUNT(*) FROM passkeys").fetchone()[0] >= 50:
                raise ApiError(400, "通行密钥太多了，请先删除不用的")
            try:
                conn.execute("INSERT INTO passkeys(id, rp_id, name, public_key, sign_count, aaguid, backup_eligible, backed_up, created) "
                             "VALUES(?,?,?,?,?,?,?,?,?)", (info["id"], rp, name, json.dumps(info["public_key"]), info["sign_count"],
                                                           info["aaguid"], int(info["backup_eligible"]), int(info["backed_up"]), time.time()))
            except sqlite3.IntegrityError:
                raise ApiError(400, "这把通行密钥已经添加过了") from None
            row = conn.execute("SELECT * FROM passkeys WHERE id=?", (info["id"],)).fetchone()
        log.info("添加通行密钥：%s（%s）", name, rp)
        self.json(201, passkey_public(row, rp))

    def api_put_passkeys(self, route, params):
        parts = route.split("/", 1)
        if len(parts) != 2:
            raise ApiError(404, "Not found")
        name = clean_text(self.read_json().get("name"), 40)
        if not name:
            raise ApiError(400, "名称不能为空")
        with connect() as conn:
            if not conn.execute("UPDATE passkeys SET name=? WHERE id=?", (name, parts[1])).rowcount:
                raise ApiError(404, "通行密钥不存在")
        self.json(200, {"ok": True})

    def api_delete_passkeys(self, route, params):
        parts = route.split("/", 1)
        if len(parts) != 2:
            raise ApiError(404, "Not found")
        with connect() as conn:
            if not conn.execute("DELETE FROM passkeys WHERE id=?", (parts[1],)).rowcount:
                raise ApiError(404, "通行密钥不存在")
        log.info("删除通行密钥 %s…", parts[1][:12])
        self.json(200, {"ok": True})

    def api_post_passkey(self, route, params):
        """登录（公开接口）：passkey-login/options 取挑战值，passkey-login 校验签名并建立会话。"""
        ip = self.client_ip()
        wait = LIMITER.blocked(ip)
        if wait:
            raise ApiError(429, f"尝试次数过多，请 {wait // 60 + 1} 分钟后再试")
        rp, origin = self.webauthn_rp()
        if route == "passkey-login/options":
            self.read_json(AUTH_JSON_MAX)
            return self.json(200, {"challenge": passkey_challenge("get", "", ip), "rpId": rp, "timeout": 120000,
                                   "userVerification": "required", "allowCredentials": []})
        data = self.read_json(AUTH_JSON_MAX)
        cred = data.get("credential") if isinstance(data.get("credential"), dict) else {}
        try:
            cd = json.loads(W.b64u_dec((cred.get("response") or {}).get("clientDataJSON", "")))
        except (ValueError, TypeError, RecursionError):
            raise ApiError(400, "通行密钥数据格式不正确") from None
        passkey_take(str(cd.get("challenge", "")), "get")
        with connect() as conn:
            row = conn.execute("SELECT * FROM passkeys WHERE id=? AND rp_id=?", (str(cred.get("id", ""))[:1400], rp)).fetchone()
        if not row:
            LIMITER.fail(ip)
            raise ApiError(401, "这把通行密钥没有登记，或已经被删除")
        stored = {"public_key": json.loads(row["public_key"]), "sign_count": row["sign_count"]}
        try:
            res = W.verify_assertion(cred, str(cd.get("challenge", "")), origin, rp, stored)
        except (W.WebAuthnError, ValueError) as e:
            LIMITER.fail(ip)
            raise ApiError(401, f"通行密钥校验失败：{e}") from None
        LIMITER.reset(ip)
        with connect() as conn:
            conn.execute("UPDATE passkeys SET sign_count=?, backed_up=?, last_used=? WHERE id=?",
                         (res["sign_count"], int(res["backed_up"]), time.time(), row["id"]))
        token = create_session(self.headers.get("User-Agent", ""))
        log.info("通行密钥登录：%s", row["name"])
        self.json(200, {"ok": True}, {"Set-Cookie": self.session_cookie(token, SESSION_DAYS * 86400)})
