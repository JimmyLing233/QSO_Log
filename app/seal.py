"""把私钥加密后再存盘（只用 Python 标准库）。

构造：HMAC-SHA256 作伪随机函数，计数器模式生成密钥流做异或加密，再用另一把 HMAC-SHA256 对整个密文做认证
（先加密后认证）。每次加密用新的随机盐和随机数，加密和认证用的子密钥都由主密钥和盐派生，互相独立。

文件格式（文本，方便查看但看不出内容）：
    QSOLOG-SEALED-1
    base64(盐 16 字节 | 随机数 16 字节 | 密文 | 认证码 32 字节)
"""
import base64
import hashlib
import hmac
import secrets

MAGIC = "QSOLOG-SEALED-1"


class SealError(ValueError):
    pass


def _keys(key, salt):
    return hmac.new(key, b"enc" + salt, hashlib.sha256).digest(), hmac.new(key, b"mac" + salt, hashlib.sha256).digest()


def _stream(k, nonce, n):
    out = bytearray()
    i = 0
    while len(out) < n:
        out += hmac.new(k, nonce + i.to_bytes(8, "big"), hashlib.sha256).digest()
        i += 1
    return bytes(out[:n])


def seal(data, key):
    if isinstance(data, str):
        data = data.encode()
    salt, nonce = secrets.token_bytes(16), secrets.token_bytes(16)
    ek, mk = _keys(key, salt)
    ct = bytes(a ^ b for a, b in zip(data, _stream(ek, nonce, len(data))))
    tag = hmac.new(mk, MAGIC.encode() + salt + nonce + ct, hashlib.sha256).digest()
    body = base64.b64encode(salt + nonce + ct + tag).decode()
    return MAGIC + "\n" + "\n".join(body[i:i + 76] for i in range(0, len(body), 76)) + "\n"


def is_sealed(text):
    return isinstance(text, str) and text.startswith(MAGIC)


def unseal(text, key):
    if not is_sealed(text):
        raise SealError("不是加密格式")
    try:
        raw = base64.b64decode("".join(text[len(MAGIC):].split()), validate=True)
    except ValueError:
        raise SealError("加密文件已损坏") from None
    if len(raw) < 64:
        raise SealError("加密文件已损坏")
    salt, nonce, ct, tag = raw[:16], raw[16:32], raw[32:-32], raw[-32:]
    ek, mk = _keys(key, salt)
    if not hmac.compare_digest(tag, hmac.new(mk, MAGIC.encode() + salt + nonce + ct, hashlib.sha256).digest()):
        raise SealError("解密失败：密钥不对，或文件被改动过")
    return bytes(a ^ b for a, b in zip(ct, _stream(ek, nonce, len(ct))))
