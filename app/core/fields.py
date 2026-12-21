import refdata as R


# --------------------------------------------------------------------------- #
#  字段定义：一张表驱动建表、迁移、校验、ADIF 与 CSV
# --------------------------------------------------------------------------- #
#  (列名, 类型, 参数, ADIF 字段)   ADIF 字段以 "APP:" 开头表示自定义 APP_QSOLOG_ 字段

QSL = {"", "Y", "N", "R", "Q", "I"}
FIELDS = [
    ("call", "call", None, "CALL"),
    ("ts", "ts", None, None),
    ("qso_type", "enum", {"", "SWL"}, None),
    ("via", "enum", {"", "RPT", "SAT", "NET"}, "APP:VIA"),
    ("freq", "freq", None, None),
    ("freq_rx", "freq", None, "FREQ_RX"),
    ("band", "band", None, None),
    ("mode", "mode", None, None),
    ("power", "power", None, "TX_PWR"),
    ("rst_sent", "rst", None, "RST_SENT"),
    ("rst_rcvd", "rst", None, "RST_RCVD"),
    ("rpt_name", "text", 60, "APP:RPT"),
    ("ctcss", "tone", None, "APP:CTCSS"),
    ("ctcss_rx", "tone", None, "APP:CTCSS_RX"),
    ("sat_name", "upper", 30, "SAT_NAME"),
    ("sat_mode", "upper", 10, "SAT_MODE"),
    ("prop_mode", "enum", R.PROP_MODES, "PROP_MODE"),
    ("heard_with", "upper", 30, "APP:HEARD_WITH"),
    ("name", "text", 80, "NAME"),
    ("province", "text", 30, "APP:PROVINCE"),
    ("city", "text", 40, "APP:CITY"),
    ("district", "text", 40, "APP:DISTRICT"),
    ("landmark", "text", 120, "APP:LANDMARK"),
    ("qth", "text", 200, "QTH"),
    ("grid", "grid", None, "GRIDSQUARE"),
    ("country", "text", 60, None),
    ("dxcc", "int", (1, 999), "DXCC"),
    ("cont", "enum", set(R.CONTINENTS) | {""}, "CONT"),
    ("cqz", "int", (1, 40), "CQZ"),
    ("ituz", "int", (1, 90), "ITUZ"),
    ("rx_pwr", "power", None, "RX_PWR"),
    ("rig", "text", 120, "RIG"),
    ("antenna", "text", 120, "APP:ANTENNA"),
    ("station_call", "callopt", None, "STATION_CALLSIGN"),
    ("operator", "callopt", None, "OPERATOR"),
    ("operator_name", "text", 40, "APP:OPERATOR_NAME"),
    ("license_no", "text", 40, "APP:LICENSE"),
    ("my_grid", "grid", None, "MY_GRIDSQUARE"),
    ("my_province", "text", 30, "APP:MY_PROVINCE"),
    ("my_city", "text", 40, "MY_CITY"),
    ("my_district", "text", 40, "APP:MY_DISTRICT"),
    ("my_landmark", "text", 120, "APP:MY_LANDMARK"),
    ("my_qth", "text", 200, None),
    ("my_rig", "text", 120, "MY_RIG"),
    ("my_antenna", "text", 120, "MY_ANTENNA"),
    ("time_off", "time", None, None),
    ("contest_id", "upper", 40, "CONTEST_ID"),
    ("net", "text", 60, "APP:NET"),
    ("stx", "text", 40, "STX_STRING"),
    ("srx", "text", 40, "SRX_STRING"),
    ("sota_ref", "upper", 20, "SOTA_REF"),
    ("pota_ref", "upper", 60, "POTA_REF"),
    ("iota", "upper", 10, "IOTA"),
    ("my_sota_ref", "upper", 20, "MY_SOTA_REF"),
    ("my_pota_ref", "upper", 60, "MY_POTA_REF"),
    ("qsl_sent", "enum", QSL, "QSL_SENT"),
    ("qsl_rcvd", "enum", QSL, "QSL_RCVD"),
    ("qsl_via", "upper", 40, "QSL_VIA"),
    ("qsl_sent_via", "enum", {"", "B", "D", "E", "M"}, "QSL_SENT_VIA"),
    ("qsl_ref", "text", 60, "APP:QSL_REF"),
    ("lotw_sent", "enum", QSL, "LOTW_QSL_SENT"),
    ("lotw_rcvd", "enum", QSL, "LOTW_QSL_RCVD"),
    ("eqsl_sent", "enum", QSL, "EQSL_QSL_SENT"),
    ("eqsl_rcvd", "enum", QSL, "EQSL_QSL_RCVD"),
    ("comment", "text", 1000, "COMMENT"),
]
DERIVED = [("distance", "REAL"), ("auto_country", "TEXT"), ("auto_province", "TEXT"), ("base_call", "TEXT")]
QSO_COLUMNS = [f[0] for f in FIELDS] + [d[0] for d in DERIVED]
REAL_COLUMNS = {"freq", "freq_rx", "distance"}
ADIF_OF = {f[0]: f[3] for f in FIELDS if f[3]}
COL_OF_ADIF = {v: k for k, v in ADIF_OF.items()}
ADIF_HANDLED = {"CALL", "QSO_DATE", "TIME_ON", "QSO_DATE_OFF", "TIME_OFF", "FREQ", "BAND", "MODE",
                "SUBMODE", "COUNTRY", "NOTES", "SWL", "DISTANCE"} | {v for v in ADIF_OF.values()}


def app_tag(adif):
    return "APP_QSOLOG_" + adif[4:] if adif.startswith("APP:") else adif
