"""中继台目录：内置的公开数据 + 用户导入的列表（CHIRP CSV 或带表头的普通 CSV）。

条目格式（与 data/repeaters_cn.json 相同，频率按“我方”视角）：
  call 呼号 · place 地区 · province 省份 · freq_rx 我方接收（中继下行） · freq 我方发射（中继上行）
  offset 频差（发射 − 接收） · band · modes 模式列表 · ctcss 发射亚音（88.5 / D073N） · note · status · source · date
"""
import csv
import io
import json
import os
import re
from i18n import Msg

BUILTIN_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "repeaters_cn.json")
MAX_IMPORT = 5000
_BUILTIN = None

MODE_ALIASES = {
    "FM": "FM", "NFM": "FM", "WFM": "FM", "模拟": "FM", "调频": "FM", "ANALOG": "FM",
    "DMR": "DMR", "C4FM": "C4FM", "YSF": "C4FM", "FUSION": "C4FM", "DV": "D-STAR", "D-STAR": "D-STAR", "DSTAR": "D-STAR",
    "M17": "M17", "AM": "AM", "DN": "C4FM",
}
CTCSS = [67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2, 110.9, 114.8, 118.8,
         123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 150.0, 151.4, 156.7, 159.8, 162.2, 165.5, 167.9, 171.3, 173.8, 177.3,
         179.9, 183.5, 186.2, 189.9, 192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7, 229.1, 233.6, 241.8, 250.3, 254.1]


def builtin():
    global _BUILTIN
    if _BUILTIN is None:
        try:
            with open(BUILTIN_PATH, encoding="utf-8") as f:
                d = json.load(f)
            for it in d["items"]:
                it["origin"] = "builtin"
            _BUILTIN = d
        except (OSError, ValueError, KeyError):
            _BUILTIN = {"items": [], "sources": [], "about": "", "upstream": ""}
    return _BUILTIN


def band_of(mhz):
    for lo, hi, name in ((28.0, 29.7, "10m"), (50.0, 54.0, "6m"), (144.0, 148.0, "2m"), (220.0, 225.0, "1.25m"),
                         (420.0, 450.0, "70cm"), (1240.0, 1300.0, "23cm")):
        if lo <= mhz <= hi:
            return name
    return ""


def fmt_mhz(v):
    s = "%.4f" % v
    return s[:-1] if s.endswith("0") else s


def _num(s):
    s = str(s or "").strip().replace("，", ".").replace(",", ".")
    m = re.match(r"^[+-]?\d+(?:\.\d+)?", s)
    return float(m.group(0)) if m else None


def norm_tone(s):
    """88.5 / 88.5Hz / CTCSS 88.5 / D073N / DCS 073 / 073 → 统一写法；认不出返回空。"""
    s = str(s or "").strip().upper().replace("HZ", "").replace("：", ":")
    if not s or s in ("0", "OFF", "NONE", "无", "-", "—"):
        return ""
    m = re.search(r"D(?:CS)?\s*:?\s*(\d{3})\s*([NI])?", s)
    if m:
        return "D%s%s" % (m.group(1), m.group(2) or "N")
    v = _num(re.sub(r"^[A-Z: ]+", "", s))
    if v is None:
        return ""
    for t in CTCSS:
        if abs(t - v) < 0.05:
            return "%.1f" % t
    return ""


def norm_modes(s):
    out = []
    for part in re.split(r"[/、,，+\s]+", str(s or "").upper()):
        m = MODE_ALIASES.get(part)
        if m and m not in out:
            out.append(m)
    return out or ["FM"]


def make_item(call, place, rx, tx, tone, modes, note="", source="import"):
    if rx is None or not (1 <= rx <= 10000):
        return None
    if tx is None or not (1 <= tx <= 10000):
        tx = rx
    call = re.sub(r"\s+", " ", str(call or "")).strip()[:40]
    if not call:
        call = fmt_mhz(rx)
    return {"call": call, "place": re.sub(r"\s+", " ", str(place or "")).strip()[:60], "province": "",
            "freq_rx": fmt_mhz(rx), "freq": fmt_mhz(tx), "offset": "%+.3f" % (tx - rx), "band": band_of(rx),
            "modes": modes, "ctcss": tone, "note": str(note or "").strip()[:120], "status": "", "source": source,
            "date": "", "origin": "import"}


# 普通 CSV 的表头别名（小写比较）
HEADERS = {
    "call": ("呼号", "中继呼号", "call", "callsign", "name", "名称", "中继", "中继名称"),
    "place": ("地区", "位置", "所在地", "区域", "台站所属区域", "城市", "地址", "location", "city", "qth", "place"),
    "rx": ("下行", "下行频率", "下行频率（mhz）", "下行中心频率（mhz）", "接收", "接收频率", "rx", "output", "downlink", "freq_rx"),
    "tx": ("上行", "上行频率", "上行频率（mhz）", "上行中心频率（mhz）", "发射", "发射频率", "tx", "input", "uplink", "freq"),
    "offset": ("频差", "offset", "差频"),
    "tone": ("亚音", "亚音频", "亚音频（hz）", "亚音（hz）", "ctcss", "tone", "dcs", "亚音/数字亚音"),
    "mode": ("模式", "调制方式", "制式", "mode"),
    "note": ("备注", "说明", "comment", "note", "notes"),
}


def _find(header, key):
    names = HEADERS[key]
    for i, h in enumerate(header):
        if h.strip().lower().replace(" ", "") in names:
            return i
    return -1


def parse_csv(text):
    """返回 (items, kind)。支持 CHIRP 导出的 CSV，以及带中文或英文表头的普通 CSV。"""
    text = text.lstrip("﻿")
    rows = list(csv.reader(io.StringIO(text)))
    rows = [r for r in rows if any(c.strip() for c in r)]
    if not rows:
        raise ValueError(Msg("文件是空的"))
    header = rows[0]
    low = [h.strip().lower() for h in header]
    items = []
    if "frequency" in low and "duplex" in low:  # CHIRP
        ix = {k: (low.index(k) if k in low else -1) for k in
              ("name", "frequency", "duplex", "offset", "tone", "rtonefreq", "ctonefreq", "dtcscode", "dtcspolarity", "mode", "comment", "location")}
        g = lambda r, k: r[ix[k]].strip() if ix[k] >= 0 and ix[k] < len(r) else ""
        for r in rows[1:]:
            rx = _num(g(r, "frequency"))
            if rx is None:
                continue
            dup, off = g(r, "duplex"), _num(g(r, "offset")) or 0.0
            tx = rx + off if dup == "+" else rx - off if dup == "-" else off if dup == "split" and off > 1 else rx
            if dup == "off":
                continue
            tmode, tone = g(r, "tone"), ""
            if tmode == "Tone":
                tone = norm_tone(g(r, "rtonefreq"))
            elif tmode == "TSQL":
                tone = norm_tone(g(r, "ctonefreq"))
            elif tmode == "DTCS":
                tone = norm_tone("D" + g(r, "dtcscode").zfill(3) + ("I" if g(r, "dtcspolarity")[:1] == "R" else "N"))
            it = make_item(g(r, "name"), "", rx, tx, tone, norm_modes(g(r, "mode")), g(r, "comment"))
            if it:
                items.append(it)
        return items, "CHIRP"
    ix = {k: _find(header, k) for k in HEADERS}
    if ix["rx"] < 0:
        raise ValueError(Msg("认不出表头：需要“下行 / 接收频率 / rx”这样的一列（或直接导入 CHIRP 导出的 CSV）"))
    g = lambda r, k: r[ix[k]].strip() if 0 <= ix[k] < len(r) else ""
    for r in rows[1:]:
        rx = _num(g(r, "rx"))
        tx = _num(g(r, "tx"))
        if tx is None and rx is not None and _num(g(r, "offset")) is not None:
            tx = rx + _num(g(r, "offset"))
        it = make_item(g(r, "call"), g(r, "place"), rx, tx, norm_tone(g(r, "tone")), norm_modes(g(r, "mode")), g(r, "note"))
        if it:
            items.append(it)
    return items, "CSV"


def search(items, q, limit=20):
    """按呼号、地区、频率模糊查找；呼号开头相同的排前面。"""
    q = str(q or "").strip().upper()
    if not q:
        return items[:limit]
    hits = []
    for it in items:
        call, place = it["call"].upper(), it.get("place", "")
        if call == q:
            sc = 0
        elif call.startswith(q):
            sc = 1
        elif q in call or q in place or it["freq_rx"].startswith(q) or it["freq"].startswith(q):
            sc = 2
        else:
            continue
        hits.append((sc, it))
    hits.sort(key=lambda x: x[0])
    return [h[1] for h in hits[:limit]]
