import os
from config import uint
from core.errors import ApiError
from services.validation import clean_text, clean_value, parse_ts


# --------------------------------------------------------------------------- #
#  图片库：SSTV、气象卫星云图等，可关联到通联记录
# --------------------------------------------------------------------------- #
IMAGE_KINDS = {"sstv": "SSTV", "fax": "气象传真", "apt": "NOAA APT", "weather": "气象卫星", "other": "其他"}
IMAGE_MAX = 20 * 1024 * 1024


IMAGE_TOTAL_MAX = int(os.environ.get("IMAGE_TOTAL_MB", "4096")) * 1024 * 1024   # 图片库总容量上限
IMAGE_COUNT_MAX = int(os.environ.get("IMAGE_COUNT_MAX", "20000"))


def image_type(data):
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) > 33:
        if data[12:16] != b"IHDR":
            return None
        return "image/png", "png", int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    if data[:3] == b"\xff\xd8\xff":
        w = h = None
        i = 2
        while i + 9 < len(data):      # 找 SOF 段读出宽高
            if data[i] != 0xFF:
                i += 1
                continue
            marker, seg = data[i + 1], int.from_bytes(data[i + 2:i + 4], "big")
            if marker in (0xC0, 0xC1, 0xC2):
                h, w = int.from_bytes(data[i + 5:i + 7], "big"), int.from_bytes(data[i + 7:i + 9], "big")
                break
            i += 2 + seg
        return "image/jpeg", "jpg", w, h
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP" and len(data) >= 30:
        # 读出真实宽高：有损 VP8、无损 VP8L、扩展 VP8X 三种
        fourcc, w, h = data[12:16], None, None
        if fourcc == b"VP8 " and data[23:26] == b"\x9d\x01\x2a":
            w, h = int.from_bytes(data[26:28], "little") & 0x3FFF, int.from_bytes(data[28:30], "little") & 0x3FFF
        elif fourcc == b"VP8L" and data[20] == 0x2F:
            b = int.from_bytes(data[21:25], "little")
            w, h = (b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1
        elif fourcc == b"VP8X":
            w, h = int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1
        if not w or not h or int.from_bytes(data[4:8], "little") + 8 > len(data) + 1:
            return None
        return "image/webp", "webp", w, h
    return None


def clean_image_meta(data, partial=False):
    data = data if isinstance(data, dict) else {}
    out = {}
    if "kind" in data or not partial:
        kind = str(data.get("kind") or "sstv")
        if kind not in IMAGE_KINDS:
            raise ApiError(400, "未知的图片类型")
        out["kind"] = kind
    for k, n in (("title", 80), ("mode", 30), ("note", 500)):
        if k in data or not partial:
            out[k] = clean_text(data.get(k), n)
    if "call" in data or not partial:
        out["call"] = clean_value("call", "callopt", None, data.get("call"))
    if "freq" in data or not partial:
        out["freq"] = clean_value("freq", "freq", None, data.get("freq"))
    if "ts" in data or not partial:
        v = str(data.get("ts") or "").strip()
        out["ts"] = parse_ts(v) if v else ""
    if "qso_id" in data or not partial:
        v = data.get("qso_id")
        out["qso_id"] = uint(v)
    return out


def image_row(r):
    d = dict(r)
    f = d.pop("file", None) or ""
    # 文件名每张图唯一、上传后不再变：带在地址里，浏览器就可以放心长期缓存（删除后同一 id 被复用也不会串图）
    d["url"] = f"/api/images/{d['id']}/file?v={f.rsplit('.', 1)[0]}"
    d["kind_name"] = IMAGE_KINDS.get(d["kind"], d["kind"])
    return d
