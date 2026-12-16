"""证书工具：纯 Python 实现，不依赖第三方库。

- RSA 密钥生成与 PKCS#1 v1.5 / SHA-256 签名
- 生成本地 CA（带名称约束，只能给内网地址和指定域名签发）与网站证书（825 天，iPhone 也认）
- 解析 X.509 证书（显示用）

生成的证书由 OpenSSL（Python ssl 模块）实际加载和校验，测试见 tests/test_https.py。
"""
import base64
import datetime as dt
import hashlib
import hmac
import ipaddress
import re
import secrets
from i18n import Msg

# --------------------------------------------------------------------------- #
#  DER 编码
# --------------------------------------------------------------------------- #


def _len(n):
    if n < 0x80:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def tlv(tag, content):
    return bytes([tag]) + _len(len(content)) + content


def der_int(n):
    if n == 0:
        return tlv(0x02, b"\x00")
    return tlv(0x02, n.to_bytes((n.bit_length() + 8) // 8, "big"))


def der_oid(oid):
    parts = [int(x) for x in oid.split(".")]
    out = bytes([parts[0] * 40 + parts[1]])
    for p in parts[2:]:
        enc = [p & 0x7F]
        p >>= 7
        while p:
            enc.insert(0, 0x80 | (p & 0x7F))
            p >>= 7
        out += bytes(enc)
    return tlv(0x06, out)


def seq(*items):
    return tlv(0x30, b"".join(items))


def der_set(*items):
    return tlv(0x31, b"".join(items))


def bitstr(b, unused=0):
    return tlv(0x03, bytes([unused]) + b)


def octet(b):
    return tlv(0x04, b)


NULL = b"\x05\x00"
TRUE = b"\x01\x01\xff"


def utf8(s):
    return tlv(0x0C, s.encode("utf-8"))


def der_time(t):
    if t.year < 2050:
        return tlv(0x17, t.strftime("%y%m%d%H%M%SZ").encode())
    return tlv(0x18, t.strftime("%Y%m%d%H%M%SZ").encode())


OID_SHA256_RSA = "1.2.840.113549.1.1.11"
OID_RSA = "1.2.840.113549.1.1.1"
OID_CN, OID_O = "2.5.4.3", "2.5.4.10"
DIGESTINFO_SHA256 = bytes.fromhex("3031300d060960864801650304020105000420")

# --------------------------------------------------------------------------- #
#  RSA
# --------------------------------------------------------------------------- #
_SMALL_PRIMES = [p for p in range(3, 2000, 2) if all(p % q for q in range(3, int(p ** 0.5) + 1, 2))]


def _probable_prime(n, rounds=40):
    if n < 2:
        return False
    for p in _SMALL_PRIMES:
        if n % p == 0:
            return n == p
    d, r = n - 1, 0
    while d % 2 == 0:
        d //= 2
        r += 1
    for _ in range(rounds):
        a = secrets.randbelow(n - 3) + 2
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(r - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _gen_prime(bits, e):
    while True:
        c = secrets.randbits(bits) | (3 << (bits - 2)) | 1   # 最高两位置 1，保证 n 正好 bits*2 位
        if c % e == 1:
            continue
        if _probable_prime(c):
            return c


def rsa_generate(bits=2048, e=65537):
    while True:
        p, q = _gen_prime(bits // 2, e), _gen_prime(bits // 2, e)
        if p == q:
            continue
        n = p * q
        if n.bit_length() != bits:
            continue
        lam = (p - 1) * (q - 1) // _gcd(p - 1, q - 1)
        d = pow(e, -1, lam)
        return {"n": n, "e": e, "d": d, "p": p, "q": q,
                "dp": d % (p - 1), "dq": d % (q - 1), "qi": pow(q, -1, p)}


def _gcd(a, b):
    while b:
        a, b = b, a % b
    return a


def rsa_sign(key, msg):
    k = (key["n"].bit_length() + 7) // 8
    t = DIGESTINFO_SHA256 + hashlib.sha256(msg).digest()
    em = b"\x00\x01" + b"\xff" * (k - len(t) - 3) + b"\x00" + t
    m = int.from_bytes(em, "big")
    # 中国剩余定理加速
    m1, m2 = pow(m, key["dp"], key["p"]), pow(m, key["dq"], key["q"])
    h = (key["qi"] * (m1 - m2)) % key["p"]
    s = m2 + h * key["q"]
    if pow(s, key["e"], key["n"]) != m:     # 防御故障注入：签完自检
        raise ValueError(Msg("RSA 签名自检失败"))
    return s.to_bytes(k, "big")


def rsa_verify(n, e, msg, sig):
    k = (n.bit_length() + 7) // 8
    if len(sig) != k:
        return False
    s = int.from_bytes(sig, "big")
    if s >= n:
        return False
    em = pow(s, e, n).to_bytes(k, "big")
    t = DIGESTINFO_SHA256 + hashlib.sha256(msg).digest()
    if k < len(t) + 11:
        return False
    expected = b"\x00\x01" + b"\xff" * (k - len(t) - 3) + b"\x00" + t
    return hmac.compare_digest(em, expected)


def rsa_public_der(key):
    return seq(der_int(key["n"]), der_int(key["e"]))


def rsa_private_pem(key):
    body = seq(der_int(0), der_int(key["n"]), der_int(key["e"]), der_int(key["d"]), der_int(key["p"]),
               der_int(key["q"]), der_int(key["dp"]), der_int(key["dq"]), der_int(key["qi"]))
    return pem("RSA PRIVATE KEY", body)


def rsa_private_from_pem(text):
    der = pem_blocks(text, "RSA PRIVATE KEY")
    if not der:
        raise ValueError(Msg("不是 RSA 私钥"))
    vals = [v for t, v in parse(der[0])[1]]
    n, e, d, p, q, dp, dq, qi = (int.from_bytes(v, "big") for v in vals[1:9])
    return {"n": n, "e": e, "d": d, "p": p, "q": q, "dp": dp, "dq": dq, "qi": qi}


def pem(label, der):
    b = base64.b64encode(der).decode()
    return f"-----BEGIN {label}-----\n" + "\n".join(b[i:i + 64] for i in range(0, len(b), 64)) + f"\n-----END {label}-----\n"


def pem_blocks(text, label="CERTIFICATE"):
    out = []
    for m in re.finditer(rf"-----BEGIN {label}-----([A-Za-z0-9+/=\s]+?)-----END {label}-----", text):
        out.append(base64.b64decode("".join(m.group(1).split())))
    return out

# --------------------------------------------------------------------------- #
#  证书生成
# --------------------------------------------------------------------------- #


def _name(cn, org=None):
    rdn = []
    if org:
        rdn.append(der_set(seq(der_oid(OID_O), utf8(org))))
    rdn.append(der_set(seq(der_oid(OID_CN), utf8(cn))))
    return seq(*rdn)


def _ext(oid, value, critical=False):
    return seq(der_oid(oid), TRUE if critical else b"", octet(value))


def _keyid(pub_der):
    return hashlib.sha1(pub_der).digest()


def _spki(key):
    return seq(seq(der_oid(OID_RSA), NULL), bitstr(rsa_public_der(key)))


def _sign_cert(tbs, issuer_key):
    sig = rsa_sign(issuer_key, tbs)
    return seq(tbs, seq(der_oid(OID_SHA256_RSA), NULL), bitstr(sig))


LOCAL_DNS_SUFFIXES = ("local", "lan", "home.arpa", "internal", "home")
PRIVATE_NETS = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
                "fc00::/7", "fe80::/10", "::1/128")


def split_names(names):
    """把用户输入的地址分成 DNS 名和 IP，并校验格式。"""
    dns, ips = [], []
    for raw in names:
        s = raw.strip().strip("[]").lower().rstrip(".")
        if not s:
            continue
        try:
            ip = ipaddress.ip_address(s)
            if str(ip) not in [str(x) for x in ips]:
                ips.append(ip)
            continue
        except ValueError:
            pass
        if not re.fullmatch(r"(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*", s):
            raise ValueError(Msg("地址格式不正确：{value}", value=raw.strip()[:60]))
        if s not in dns:
            dns.append(s)
    return dns, ips


def permitted_dns(dns):
    """CA 名称约束里允许的 DNS 名：内网常见后缀、Tailscale 网络域，以及用户填写的其他名字。"""
    names = set(LOCAL_DNS_SUFFIXES)
    for d in dns:
        if d.endswith(".ts.net"):
            names.add(".".join(d.split(".")[-3:]) if d.count(".") >= 2 else d)
        elif "." not in d or not d.endswith(tuple("." + s for s in LOCAL_DNS_SUFFIXES)):
            names.add(d)
    return sorted(names)


def _permitted(dns, ips):
    """CA 的名称约束：内网常见后缀 + 私有网段 + 用户填写的名字和公网 IP。"""
    names = permitted_dns(dns)
    subtrees = [seq(tlv(0x82, n.encode())) for n in sorted(names)]
    nets = [ipaddress.ip_network(n) for n in PRIVATE_NETS]
    for ip in ips:
        if not any(ip in n for n in nets if n.version == ip.version):
            nets.append(ipaddress.ip_network(f"{ip}/{ip.max_prefixlen}"))
    for n in nets:
        subtrees.append(seq(tlv(0x87, n.network_address.packed + n.netmask.packed)))
    return seq(tlv(0xA0, b"".join(subtrees)))


def make_ca(cn, dns, ips, days=3650, org="QSO Log"):
    key = rsa_generate(2048)
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0) - dt.timedelta(minutes=5)
    name = _name(cn, org)
    pub = rsa_public_der(key)
    exts = seq(
        _ext("2.5.29.19", seq(TRUE, der_int(0)), True),                 # CA:TRUE, pathlen:0
        _ext("2.5.29.15", bitstr(b"\x06", 1), True),                    # keyCertSign, cRLSign
        _ext("2.5.29.14", octet(_keyid(pub))),
        _ext("2.5.29.30", _permitted(dns, ips), True),                  # 名称约束
    )
    tbs = seq(tlv(0xA0, der_int(2)), der_int(secrets.randbits(127) | 1), seq(der_oid(OID_SHA256_RSA), NULL), name,
              seq(der_time(now), der_time(now + dt.timedelta(days=days))), name, _spki(key), tlv(0xA3, exts))
    return key, _sign_cert(tbs, key)


def make_server_cert(ca_key, ca_der, cn, dns, ips, days=825):
    ca = parse_cert(ca_der)
    key = rsa_generate(2048)
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0) - dt.timedelta(minutes=5)
    pub = rsa_public_der(key)
    san = b"".join([tlv(0x82, d.encode()) for d in dns] + [tlv(0x87, ip.packed) for ip in ips])
    exts = seq(
        _ext("2.5.29.19", seq(), True),                                 # CA:FALSE
        _ext("2.5.29.15", bitstr(b"\xa0", 5), True),                    # digitalSignature, keyEncipherment
        _ext("2.5.29.37", seq(der_oid("1.3.6.1.5.5.7.3.1"))),           # serverAuth
        _ext("2.5.29.17", seq(san)),
        _ext("2.5.29.14", octet(_keyid(pub))),
        _ext("2.5.29.35", seq(tlv(0x80, _keyid(rsa_public_der(ca_key))))),
    )
    tbs = seq(tlv(0xA0, der_int(2)), der_int(secrets.randbits(127) | 1), seq(der_oid(OID_SHA256_RSA), NULL),
              ca["subject_der"], seq(der_time(now), der_time(now + dt.timedelta(days=days))), _name(cn), _spki(key),
              tlv(0xA3, exts))
    return key, _sign_cert(tbs, ca_key)

# --------------------------------------------------------------------------- #
#  DER 解析（显示证书信息用）
# --------------------------------------------------------------------------- #


def _read(der, i):
    tag = der[i]
    ln = der[i + 1]
    i += 2
    if ln & 0x80:
        n = ln & 0x7F
        if n == 0 or n > 4:
            raise ValueError(Msg("DER 长度不支持"))
        ln = int.from_bytes(der[i:i + n], "big")
        i += n
    if i + ln > len(der):
        raise ValueError(Msg("DER 数据不完整"))
    return tag, der[i:i + ln], i + ln


def parse(der):
    """解析一个 TLV；构造类型返回 (tag, [(tag, value) ...])。"""
    tag, val, _ = _read(der, 0)
    if tag & 0x20:
        items, i = [], 0
        while i < len(val):
            t, v, i = _read(val, i)
            items.append((t, v))
        return tag, items
    return tag, val


def _children(val):
    items, i = [], 0
    while i < len(val):
        t, v, j = _read(val, i)
        items.append((t, v, val[i:j]))
        i = j
    return items


def _oid_str(b):
    first = b[0]
    parts, n = [first // 40, first % 40], 0
    for c in b[1:]:
        n = (n << 7) | (c & 0x7F)
        if not c & 0x80:
            parts.append(n)
            n = 0
    return ".".join(map(str, parts))


def _parse_name(val):
    out = {}
    for _, rdn, _ in _children(val):
        for _, atv, _ in _children(rdn):
            kids = _children(atv)
            if len(kids) >= 2:
                key = {"2.5.4.3": "CN", "2.5.4.10": "O", "2.5.4.11": "OU", "2.5.4.6": "C"}.get(_oid_str(kids[0][1]))
                if key:
                    out[key] = kids[1][1].decode("utf-8", "replace")
    return out


def _parse_time(tag, val):
    s = val.decode()
    fmt = "%y%m%d%H%M%SZ" if tag == 0x17 else "%Y%m%d%H%M%SZ"
    return dt.datetime.strptime(s, fmt).replace(tzinfo=dt.timezone.utc)


def parse_cert(der):
    top = _children(_read(der, 0)[1])
    tbs_raw = top[0][2]
    f = _children(top[0][1])
    i = 1 if f[0][0] == 0xA0 else 0
    serial, issuer, validity, subject = f[i], f[i + 2], f[i + 3], f[i + 4]
    vt = _children(validity[1])
    info = {"serial": int.from_bytes(serial[1], "big"), "issuer": _parse_name(issuer[1]), "subject": _parse_name(subject[1]),
            "subject_der": subject[2], "issuer_der": issuer[2],
            "not_before": _parse_time(vt[0][0], vt[0][1]), "not_after": _parse_time(vt[1][0], vt[1][1]),
            "dns": [], "ips": [], "is_ca": False, "fingerprint": hashlib.sha256(der).hexdigest().upper(), "tbs": tbs_raw}
    for t, v, _ in f[i + 6:]:
        if t != 0xA3:
            continue
        for _, ext, _ in _children(_children(v)[0][1]):
            parts = _children(ext)
            oid = _oid_str(parts[0][1])
            value = parts[-1][1]
            if oid == "2.5.29.17":
                for gt, gv, _ in _children(_children(value)[0][1]):
                    if gt == 0x82:
                        info["dns"].append(gv.decode("ascii", "replace"))
                    elif gt == 0x87 and len(gv) in (4, 16):
                        info["ips"].append(str(ipaddress.ip_address(gv)))
            elif oid == "2.5.29.19":
                bc = _children(_children(value)[0][1])
                info["is_ca"] = bool(bc) and bc[0][0] == 0x01 and bc[0][1] != b"\x00"
    info["self_signed"] = info["subject_der"] == info["issuer_der"]
    return info


def cert_covers(info, host):
    """证书的 SAN 是否包含这个主机名 / IP（支持 *.example.com 通配）。"""
    host = (host or "").strip("[]").lower()
    try:
        ip = ipaddress.ip_address(host)
        return any(ipaddress.ip_address(x) == ip for x in info["ips"])
    except ValueError:
        pass
    for d in info["dns"]:
        d = d.lower()
        if d == host or (d.startswith("*.") and host.count(".") == d.count(".") and host.endswith(d[1:])):
            return True
    return False
