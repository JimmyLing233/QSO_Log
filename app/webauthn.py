"""通行密钥（WebAuthn / Passkey）服务端校验：纯 Python，不依赖第三方库。

支持的签名算法：ES256（P-256 ECDSA，绝大多数设备）、RS256（部分 Windows Hello）、EdDSA（Ed25519）。
只接受 attestation = "none"（不校验设备厂商证书，这是个人自托管服务的常见做法）。
"""
import base64
import hashlib
import hmac
import json

import pki
from i18n import Msg

# --------------------------------------------------------------------------- #
#  工具
# --------------------------------------------------------------------------- #


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def b64u_dec(s):
    if not isinstance(s, str) or len(s) > 20000 or not all(c.isalnum() or c in "-_=" for c in s):
        raise ValueError(Msg("base64url 格式不正确"))
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


class WebAuthnError(Exception):
    pass

# --------------------------------------------------------------------------- #
#  CBOR（只需要解码，且只接受定长编码）
# --------------------------------------------------------------------------- #


def cbor_decode(data, i=0, depth=0):
    if depth > 16:
        raise WebAuthnError(Msg("CBOR 嵌套过深"))
    if i >= len(data):
        raise WebAuthnError(Msg("CBOR 数据不完整"))
    ib = data[i]
    major, ai = ib >> 5, ib & 0x1F
    i += 1
    if ai < 24:
        arg = ai
    elif ai in (24, 25, 26, 27):
        n = 1 << (ai - 24)
        if i + n > len(data):
            raise WebAuthnError(Msg("CBOR 数据不完整"))
        arg = int.from_bytes(data[i:i + n], "big")
        i += n
    else:
        raise WebAuthnError(Msg("不支持不定长 CBOR"))
    if major == 0:
        return arg, i
    if major == 1:
        return -1 - arg, i
    if major in (2, 3):
        if i + arg > len(data):
            raise WebAuthnError(Msg("CBOR 数据不完整"))
        v = data[i:i + arg]
        return (v if major == 2 else v.decode("utf-8")), i + arg
    if major == 4:
        if arg > 1000:
            raise WebAuthnError(Msg("CBOR 数组过大"))
        out = []
        for _ in range(arg):
            v, i = cbor_decode(data, i, depth + 1)
            out.append(v)
        return out, i
    if major == 5:
        if arg > 1000:
            raise WebAuthnError(Msg("CBOR 映射过大"))
        out = {}
        for _ in range(arg):
            k, i = cbor_decode(data, i, depth + 1)
            v, i = cbor_decode(data, i, depth + 1)
            out[k] = v
        return out, i
    if major == 6:
        return cbor_decode(data, i, depth + 1)
    if major == 7:
        return {20: False, 21: True, 22: None}.get(arg), i
    raise WebAuthnError(Msg("CBOR 类型不支持"))

# --------------------------------------------------------------------------- #
#  P-256 ECDSA 验签
# --------------------------------------------------------------------------- #
P = 2 ** 256 - 2 ** 224 + 2 ** 192 + 2 ** 96 - 1
A = P - 3
B = 0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B
N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
     0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)


def _on_curve(pt):
    x, y = pt
    return 0 <= x < P and 0 <= y < P and (y * y - (x * x * x + A * x + B)) % P == 0


def _jdouble(p):
    x, y, z = p
    if not y:
        return (0, 1, 0)
    ysq = y * y % P
    s = 4 * x * ysq % P
    m = (3 * x * x + A * pow(z, 4, P)) % P
    nx = (m * m - 2 * s) % P
    ny = (m * (s - nx) - 8 * ysq * ysq) % P
    return (nx, ny, 2 * y * z % P)


def _jadd(p, q):
    if not p[2]:
        return q
    if not q[2]:
        return p
    z1s, z2s = p[2] * p[2] % P, q[2] * q[2] % P
    u1, u2 = p[0] * z2s % P, q[0] * z1s % P
    s1, s2 = p[1] * z2s * q[2] % P, q[1] * z1s * p[2] % P
    if u1 == u2:
        return _jdouble(p) if s1 == s2 else (0, 1, 0)
    h, r = (u2 - u1) % P, (s2 - s1) % P
    h2 = h * h % P
    h3 = h * h2 % P
    u1h2 = u1 * h2 % P
    nx = (r * r - h3 - 2 * u1h2) % P
    ny = (r * (u1h2 - nx) - s1 * h3) % P
    return (nx, ny, h * p[2] * q[2] % P)


def _jmul(pt, k):
    r, base = (0, 1, 0), (pt[0], pt[1], 1)
    while k:
        if k & 1:
            r = _jadd(r, base)
        base = _jdouble(base)
        k >>= 1
    return r


def _der_sig(sig):
    tag, items = pki.parse(sig)
    if tag != 0x30 or len(items) != 2 or any(t != 0x02 for t, _ in items):
        raise WebAuthnError(Msg("ECDSA 签名格式不正确"))
    return int.from_bytes(items[0][1], "big"), int.from_bytes(items[1][1], "big")


def es256_verify(x, y, msg, sig):
    if not _on_curve((x, y)):
        return False
    r, s = _der_sig(sig)
    if not (1 <= r < N and 1 <= s < N):
        return False
    e = int.from_bytes(hashlib.sha256(msg).digest(), "big")
    w = pow(s, -1, N)
    pt = _jadd(_jmul(G, e * w % N), _jmul((x, y), r * w % N))
    if not pt[2]:
        return False
    zi = pow(pt[2], -1, P)
    return (pt[0] * zi * zi % P) % N == r

# --------------------------------------------------------------------------- #
#  Ed25519 验签（RFC 8032）
# --------------------------------------------------------------------------- #
_q = 2 ** 255 - 19
_l = 2 ** 252 + 27742317777372353535851937790883648493
_d = -121665 * pow(121666, -1, _q) % _q
_I = pow(2, (_q - 1) // 4, _q)


def _ed_add(p, q):
    x1, y1, z1, t1 = p
    x2, y2, z2, t2 = q
    a = (y1 - x1) * (y2 - x2) % _q
    b = (y1 + x1) * (y2 + x2) % _q
    c = t1 * 2 * _d * t2 % _q
    dd = z1 * 2 * z2 % _q
    e, f, g, h = b - a, dd - c, dd + c, b + a
    return (e * f % _q, g * h % _q, f * g % _q, e * h % _q)


def _ed_mul(s, p):
    q = (0, 1, 1, 0)
    while s:
        if s & 1:
            q = _ed_add(q, p)
        p = _ed_add(p, p)
        s >>= 1
    return q


def _ed_decode(b):
    if len(b) != 32:
        return None
    y = int.from_bytes(b, "little") & ((1 << 255) - 1)
    sign = b[31] >> 7
    if y >= _q:
        return None
    x2 = (y * y - 1) * pow(_d * y * y + 1, -1, _q) % _q
    x = pow(x2, (_q + 3) // 8, _q)
    if (x * x - x2) % _q:
        x = x * _I % _q
    if (x * x - x2) % _q:
        return None
    if x & 1 != sign:
        x = _q - x
    if x == 0 and sign:
        return None
    return (x, y, 1, x * y % _q)


def _ed_eq(p, q):
    return (p[0] * q[2] - q[0] * p[2]) % _q == 0 and (p[1] * q[2] - q[1] * p[2]) % _q == 0


_EG = _ed_decode(bytes.fromhex("5866666666666666666666666666666666666666666666666666666666666666"))


def ed25519_verify(pub, msg, sig):
    if len(sig) != 64:
        return False
    a, r = _ed_decode(pub), _ed_decode(sig[:32])
    s = int.from_bytes(sig[32:], "little")
    if a is None or r is None or s >= _l:
        return False
    h = int.from_bytes(hashlib.sha512(sig[:32] + pub + msg).digest(), "little") % _l
    return _ed_eq(_ed_mul(s, _EG), _ed_add(r, _ed_mul(h, a)))

# --------------------------------------------------------------------------- #
#  COSE 公钥
# --------------------------------------------------------------------------- #
ALGS = {-7: "ES256", -257: "RS256", -8: "EdDSA"}


def cose_to_stored(cose):
    """把 COSE 公钥转成可以存进 JSON 的形式，并检查参数。"""
    kty, alg = cose.get(1), cose.get(3)
    if kty == 2 and alg == -7 and cose.get(-1) == 1:
        x, y = cose.get(-2), cose.get(-3)
        if not (isinstance(x, bytes) and isinstance(y, bytes) and len(x) == 32 and len(y) == 32):
            raise WebAuthnError(Msg("公钥格式不正确"))
        if not _on_curve((int.from_bytes(x, "big"), int.from_bytes(y, "big"))):
            raise WebAuthnError(Msg("公钥不在 P-256 曲线上"))
        return {"alg": -7, "x": b64u(x), "y": b64u(y)}
    if kty == 3 and alg == -257:
        n, e = cose.get(-1), cose.get(-2)
        if not (isinstance(n, bytes) and isinstance(e, bytes)) or len(n) < 256:
            raise WebAuthnError(Msg("RSA 公钥过短"))
        return {"alg": -257, "n": b64u(n), "e": b64u(e)}
    if kty == 1 and alg == -8 and cose.get(-1) == 6:
        x = cose.get(-2)
        if not isinstance(x, bytes) or len(x) != 32:
            raise WebAuthnError(Msg("公钥格式不正确"))
        return {"alg": -8, "x": b64u(x)}
    raise WebAuthnError(Msg("不支持这种通行密钥的签名算法"))


def verify_sig(stored, msg, sig):
    alg = stored.get("alg")
    if alg == -7:
        return es256_verify(int.from_bytes(b64u_dec(stored["x"]), "big"), int.from_bytes(b64u_dec(stored["y"]), "big"), msg, sig)
    if alg == -257:
        return pki.rsa_verify(int.from_bytes(b64u_dec(stored["n"]), "big"), int.from_bytes(b64u_dec(stored["e"]), "big"), msg, sig)
    if alg == -8:
        return ed25519_verify(b64u_dec(stored["x"]), msg, sig)
    return False

# --------------------------------------------------------------------------- #
#  注册与登录校验
# --------------------------------------------------------------------------- #
FLAG_UP, FLAG_UV, FLAG_BE, FLAG_BS, FLAG_AT = 0x01, 0x04, 0x08, 0x10, 0x40


def _client_data(b64, kind, challenge, origin):
    raw = b64u_dec(b64)
    try:
        cd = json.loads(raw)
    except ValueError:
        raise WebAuthnError(Msg("clientDataJSON 格式不正确")) from None
    if cd.get("type") != kind:
        raise WebAuthnError(Msg("请求类型不对"))
    if not hmac.compare_digest(str(cd.get("challenge", "")), challenge):
        raise WebAuthnError(Msg("挑战值不匹配或已过期，请重试"))
    if cd.get("origin") != origin:
        raise WebAuthnError(Msg("来源不匹配（{origin}）", origin=str(cd.get('origin'))[:80]))
    if cd.get("crossOrigin"):
        raise WebAuthnError(Msg("不接受跨站嵌入的请求"))
    return raw


def _auth_data_head(ad, rp_id):
    if len(ad) < 37:
        raise WebAuthnError(Msg("authenticatorData 过短"))
    if not hmac.compare_digest(ad[:32], hashlib.sha256(rp_id.encode()).digest()):
        raise WebAuthnError(Msg("通行密钥不属于这个地址"))
    flags = ad[32]
    if not flags & FLAG_UP:
        raise WebAuthnError(Msg("没有检测到用户操作"))
    # 通行密钥代替密码登录，必须验证本人（指纹、面容或设备 PIN），只“碰一下”的安全密钥不算
    if not flags & FLAG_UV:
        raise WebAuthnError(Msg("没有验证本人（指纹、面容或设备密码）"))
    return flags, int.from_bytes(ad[33:37], "big")


def verify_registration(resp, challenge, origin, rp_id):
    """返回要保存的凭证信息。resp 是浏览器 PublicKeyCredential 的 JSON 形式。"""
    r = resp.get("response") or {}
    _client_data(r.get("clientDataJSON", ""), "webauthn.create", challenge, origin)
    att, _ = cbor_decode(b64u_dec(r.get("attestationObject", "")))
    if not isinstance(att, dict) or not isinstance(att.get("authData"), bytes):
        raise WebAuthnError(Msg("attestationObject 格式不正确"))
    ad = att["authData"]
    flags, count = _auth_data_head(ad, rp_id)
    if not flags & FLAG_AT or len(ad) < 55:
        raise WebAuthnError(Msg("缺少凭证数据"))
    aaguid = ad[37:53]
    ln = int.from_bytes(ad[53:55], "big")
    cred_id = ad[55:55 + ln]
    if not 16 <= ln <= 1023 or len(cred_id) != ln:
        raise WebAuthnError(Msg("凭证编号不正确"))
    cose, _ = cbor_decode(ad, 55 + ln)
    if not isinstance(cose, dict):
        raise WebAuthnError(Msg("公钥格式不正确"))
    if b64u(cred_id) != resp.get("id"):
        raise WebAuthnError(Msg("凭证编号与响应不一致"))
    return {"id": b64u(cred_id), "public_key": cose_to_stored(cose), "sign_count": count,
            "aaguid": aaguid.hex(), "backup_eligible": bool(flags & FLAG_BE), "backed_up": bool(flags & FLAG_BS),
            "uv": bool(flags & FLAG_UV)}


def verify_assertion(resp, challenge, origin, rp_id, stored):
    """校验登录签名；返回新的签名计数和备份状态。"""
    r = resp.get("response") or {}
    raw_cd = _client_data(r.get("clientDataJSON", ""), "webauthn.get", challenge, origin)
    ad = b64u_dec(r.get("authenticatorData", ""))
    flags, count = _auth_data_head(ad, rp_id)
    sig = b64u_dec(r.get("signature", ""))
    if not verify_sig(stored["public_key"], ad + hashlib.sha256(raw_cd).digest(), sig):
        raise WebAuthnError(Msg("签名校验失败"))
    old = stored.get("sign_count") or 0
    if count and old and count <= old:
        raise WebAuthnError(Msg("签名计数异常，这把通行密钥可能被复制过"))
    return {"sign_count": count, "backed_up": bool(flags & FLAG_BS)}


# 常见通行密钥提供方（AAGUID），用来给新添加的密钥起默认名字
KNOWN_AAGUIDS = {
    "fbfc3007154e4ecc8c0b6e020557d7bd": "iCloud 钥匙串",
    "ea9b8d664d011d213ce4b6b48cb575d4": "Google 密码管理器",
    "08987058cadc4b81b6e130de50dcbe96": "Windows Hello",
    "9ddd1817af5a4672a2b93e3dd95000a9": "Windows Hello",
    "6028b017b1d44c02b4b3afcdafc96bb2": "Windows Hello",
    "bada5566a7aa401fbd9645619a55120d": "1Password",
    "d548826e79b4db40a3d811116f7e8349": "Bitwarden",
    "adce000235bcc60a648b0b25f1f05503": "Chrome（Mac）",
}
