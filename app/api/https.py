import datetime as dt
import json
import os
import pki
import re
import ssl
from config import log
from core.database import set_setting
from core.errors import ApiError
from security.tls import (
    HTTPS_DIR,
    TLS,
    ca_permits,
    cert_chain_info,
    https_cfg,
    https_path,
    plain_key_file,
    read_key,
    reload_tls,
    write_key,
)


class HttpsAPI:
    # ---- 网页 HTTPS ------------------------------------------------------------
    def https_payload(self):
        cfg = https_cfg()
        host, name = self.req_host()
        chain = cert_chain_info()
        names = list(dict.fromkeys(([name] if name else []) + (chain[0]["dns"] + chain[0]["ips"] if chain else []) + ["localhost", "127.0.0.1"]))
        covers = bool(chain) and pki.cert_covers({"dns": chain[0]["dns"], "ips": chain[0]["ips"]}, name)
        return {"enabled": bool(cfg.get("enabled")), "force": bool(cfg.get("force")), "source": cfg.get("source", ""),
                "active": TLS["ctx"] is not None, "error": TLS["error"], "is_https": self.is_https(),
                "host": host, "hostname": name, "covers": covers, "chain": chain, "suggested": names,
                "ca": os.path.exists(https_path("ca.crt")) and cfg.get("source") == "generated"}

    def api_get_https(self, route, params):
        if route == "https/ca":
            try:
                with open(https_path("ca.crt"), "rb") as f:
                    body = f.read()
            except OSError:
                raise ApiError(404, "还没有生成本地 CA") from None
            return self.send(200, body, "application/x-x509-ca-cert", {
                "Content-Disposition": 'attachment; filename="QSO-Log-CA.crt"', "Cache-Control": "no-store"})
        self.json(200, self.https_payload())

    def api_put_https(self, route, params):
        data = self.read_json()
        cfg = https_cfg()
        if "enabled" in data:
            if data["enabled"] and not os.path.exists(https_path("server.crt")):
                raise ApiError(400, "请先生成或粘贴证书")
            cfg["enabled"] = bool(data["enabled"])
        if "force" in data:
            cfg["force"] = bool(data["force"])
        set_setting("https", json.dumps(cfg))
        reload_tls()
        if cfg.get("enabled") and TLS["ctx"] is None:
            raise ApiError(400, TLS["error"] or "证书无法加载")
        log.info("网页 HTTPS：%s，强制跳转：%s", "开启" if cfg.get("enabled") else "关闭", "开" if cfg.get("force") else "关")
        self.json(200, self.https_payload())

    def api_post_https(self, route, params):
        data = self.read_json()
        cfg = https_cfg()
        if route == "https/generate":
            raw = data.get("names")
            names = [str(x) for x in raw][:40] if isinstance(raw, list) else re.split(r"[\s,，、]+", str(raw or ""))
            try:
                dns, ips = pki.split_names(names)
            except ValueError as e:
                raise ApiError(400, str(e)) from None
            if not dns and not ips:
                raise ApiError(400, "请至少填写一个地址")
            all_names = [*dns, *[str(i) for i in ips]]
            new_ca = bool(data.get("new_ca")) or not ca_permits(all_names)
            if not new_ca:
                try:
                    ca_key = pki.rsa_private_from_pem(read_key("ca.key"))
                except (OSError, ValueError):
                    new_ca = True   # CA 私钥丢了或解不开：换一个新的 CA
            if new_ca:
                ca_key, ca_der = pki.make_ca("QSO Log 本地 CA", dns, ips)
                write_key("ca.key", pki.rsa_private_pem(ca_key))
                with open(https_path("ca.crt"), "w") as f:
                    f.write(pki.pem("CERTIFICATE", ca_der))
                set_setting("https_ca_names", json.dumps(pki.permitted_dns(dns) + [str(i) for i in ips]))
            else:
                with open(https_path("ca.crt")) as f:
                    ca_der = pki.pem_blocks(f.read())[0]
            key, der = pki.make_server_cert(ca_key, ca_der, dns[0] if dns else str(ips[0]), dns, ips)
            write_key("server.key", pki.rsa_private_pem(key))
            with open(https_path("server.crt"), "w") as f:
                f.write(pki.pem("CERTIFICATE", der) + pki.pem("CERTIFICATE", ca_der))
            cfg["source"] = "generated"
            log.info("生成网站证书（%s）%s", "、".join(all_names), "，并新建本地 CA" if new_ca else "")
        elif route == "https/paste":
            cert, key = str(data.get("cert") or ""), str(data.get("key") or "")
            ders = pki.pem_blocks(cert)
            if not ders:
                raise ApiError(400, "没有找到证书（应以 -----BEGIN CERTIFICATE----- 开头）")
            if "PRIVATE KEY-----" not in key:
                raise ApiError(400, "没有找到私钥（应以 -----BEGIN … PRIVATE KEY----- 开头）")
            if "ENCRYPTED" in key:
                raise ApiError(400, "私钥带密码保护，请先去掉密码再粘贴")
            try:
                leaf = pki.parse_cert(ders[0])
            except (ValueError, IndexError):
                raise ApiError(400, "证书格式无法识别") from None
            if leaf["not_after"] < dt.datetime.now(dt.timezone.utc):
                raise ApiError(400, "证书已经过期")
            os.makedirs(HTTPS_DIR, exist_ok=True)
            tmp_c = https_path("check.crt")
            key = key.strip() + "\n"
            try:
                with open(tmp_c, "w") as f:
                    f.write("".join(pki.pem("CERTIFICATE", d) for d in ders))
                with plain_key_file(key) as kp:
                    try:
                        ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER).load_cert_chain(tmp_c, kp)
                    except ssl.SSLError:
                        raise ApiError(400, "证书和私钥不匹配，或格式不受支持") from None
                write_key("server.key", key)
                os.replace(tmp_c, https_path("server.crt"))
            finally:
                if os.path.exists(tmp_c):
                    os.remove(tmp_c)
            cfg["source"] = "pasted"
            log.info("使用粘贴的证书：%s", leaf["subject"].get("CN", ""))
        else:
            raise ApiError(404, "Not found")
        set_setting("https", json.dumps(cfg))
        reload_tls()
        self.json(200, self.https_payload())
