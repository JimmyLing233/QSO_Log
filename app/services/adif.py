import refdata as R
import datetime as dt
import json
import re
from core.errors import ApiError
from core.fields import ADIF_HANDLED, ADIF_OF, FIELDS, app_tag
from core.records import row_to_qso
from services.validation import MODE_RE, clean_qso, clean_value


# --------------------------------------------------------------------------- #
#  ADIF
# --------------------------------------------------------------------------- #

ADIF_TAG = re.compile(rb"<([A-Za-z0-9_]+)(?::(\d+))?(?::[A-Za-z])?>")


def parse_adif(raw):
    records, current = [], {}
    pos = 0
    if not raw.lstrip().startswith(b"<"):
        eoh = re.search(rb"<eoh>", raw, re.I)
        pos = eoh.end() if eoh else 0
    while True:
        m = ADIF_TAG.search(raw, pos)
        if not m:
            break
        name = m.group(1).decode("ascii").upper()
        if name in ("EOR", "EOH"):
            if name == "EOR" and current:
                records.append(current)
            current = {}
            pos = m.end()
            continue
        length = int(m.group(2) or 0)
        value = raw[m.end(): m.end() + length]
        pos = m.end() + length
        try:
            current[name] = value.decode("utf-8")
        except UnicodeDecodeError:
            current[name] = value.decode("latin-1")
    return records


def adif_to_qso(rec):
    date = rec.get("QSO_DATE", "").strip()
    time_on = (rec.get("TIME_ON", "").strip() + "000000")[:6]
    if not re.fullmatch(r"\d{8}", date) or not re.fullmatch(r"\d{6}", time_on):
        raise ApiError(400, "缺少有效的 QSO_DATE / TIME_ON")
    mode = rec.get("MODE", "").upper().strip()
    sub = rec.get("SUBMODE", "").upper().strip()
    if mode == "DSTAR":
        disp = "D-STAR"
    elif sub and mode in R.ADIF_SUBMODE_PARENTS:
        disp = sub
    else:
        disp = mode
    data = {"call": rec.get("CALL", ""),
            "ts": f"{date[:4]}-{date[4:6]}-{date[6:]} {time_on[:2]}:{time_on[2:4]}:{time_on[4:]}",
            "freq": rec.get("FREQ", "").strip() or None, "band": rec.get("BAND", "").strip().lower(),
            "mode": disp if MODE_RE.match(disp) else "",
            "qso_type": "SWL" if rec.get("SWL", "").upper() == "Y" else "",
            "time_off": rec.get("TIME_OFF", ""),
            "country": rec.get("APP_QSOLOG_COUNTRY") or rec.get("COUNTRY", "")}
    for col, adif in ADIF_OF.items():
        tag = app_tag(adif)
        if tag in rec:
            data[col] = rec[tag]
    if not data.get("comment") and rec.get("NOTES"):
        data["comment"] = rec["NOTES"]
    if data["band"] not in R.BAND_NAMES:
        data["band"] = ""
    # 外部日志里格式不规范的可选字段直接丢弃，不让整条记录失败
    for col, kind, arg, _ in FIELDS:
        if col in data and kind not in ("call", "ts", "band", "mode"):
            try:
                clean_value(col, kind, arg, data[col])
            except ApiError:
                data[col] = ""
    qso = clean_qso(data)
    known = {app_tag(a) for a in ADIF_OF.values()} | ADIF_HANDLED | {"APP_QSOLOG_COUNTRY"}
    extra = {k: v[:500] for k, v in rec.items() if k not in known and re.fullmatch(r"[A-Z0-9_]{1,40}", k)}
    return qso, extra


def adif_field(name, value):
    if value is None or value == "":
        return ""
    value = str(value)
    return f"<{name}:{len(value.encode('utf-8'))}>{value} "


def fmt_freq(f):
    return f"{f:.6f}".rstrip("0").rstrip(".") if f else ""


def qso_to_adif(row):
    q = row_to_qso(row)
    ts = q["ts"]
    mode, sub = R.MODE_TO_ADIF.get(q["mode"], (q["mode"], ""))
    parts = [adif_field("CALL", q["call"]),
             adif_field("QSO_DATE", ts[:10].replace("-", "")),
             adif_field("TIME_ON", ts[11:19].replace(":", "")),
             adif_field("FREQ", fmt_freq(q["freq"])),
             adif_field("BAND", q["band"]),
             adif_field("MODE", mode), adif_field("SUBMODE", sub)]
    if q["time_off"]:
        off = q["time_off"].replace(":", "")
        day = dt.date.fromisoformat(ts[:10])
        if off < ts[11:19].replace(":", ""):
            day += dt.timedelta(days=1)
        parts += [adif_field("QSO_DATE_OFF", day.strftime("%Y%m%d")), adif_field("TIME_OFF", off)]
    if q["qso_type"] == "SWL":
        parts.append(adif_field("SWL", "Y"))
    country = q["country"]
    if country.isascii():
        parts.append(adif_field("COUNTRY", country))
    else:
        parts.append(adif_field("COUNTRY", R.EN_OF_ZH.get(country, "")))
        parts.append(adif_field("APP_QSOLOG_COUNTRY", country))
    if q["distance"]:
        parts.append(adif_field("DISTANCE", f"{q['distance']:.0f}"))
    for col, adif in ADIF_OF.items():
        if col == "call":
            continue
        val = q[col]
        if col == "freq_rx":
            val = fmt_freq(val)
        parts.append(adif_field(app_tag(adif), val))
    try:
        extra = json.loads(row["extra"] or "{}")
    except (ValueError, IndexError, KeyError):
        extra = {}
    for k, v in extra.items():
        parts.append(adif_field(k, v))
    return "".join(p for p in parts if p) + "<EOR>\n"
