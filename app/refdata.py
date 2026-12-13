"""参考数据：波段、模式、国家/地区识别、中国省份推断、功率法规、亚音。"""
import json
import math
import os
import re
import threading

# --------------------------------------------------------------------------- #
#  波段 / 模式
# --------------------------------------------------------------------------- #

BANDS = [  # (ADIF band, low MHz, high MHz)
    ("2190m", 0.1357, 0.1378), ("630m", 0.472, 0.479), ("160m", 1.8, 2.0),
    ("80m", 3.5, 4.0), ("60m", 5.06, 5.45), ("40m", 7.0, 7.3), ("30m", 10.1, 10.15),
    ("20m", 14.0, 14.35), ("17m", 18.068, 18.168), ("15m", 21.0, 21.45),
    ("12m", 24.89, 24.99), ("10m", 28.0, 29.7), ("6m", 50.0, 54.0), ("4m", 70.0, 71.0),
    ("2m", 144.0, 148.0), ("1.25m", 222.0, 225.0), ("70cm", 420.0, 450.0),
    ("33cm", 902.0, 928.0), ("23cm", 1240.0, 1300.0), ("13cm", 2300.0, 2450.0),
    ("9cm", 3300.0, 3500.0), ("6cm", 5650.0, 5925.0), ("3cm", 10000.0, 10500.0),
]
BAND_NAMES = {b[0] for b in BANDS}
BAND_CATS = {  # 波段大类
    "LF": ["2190m", "630m", "160m"],
    "HF": ["80m", "60m", "40m", "30m", "20m", "17m", "15m", "12m", "10m"],
    "VHF": ["6m", "4m", "2m", "1.25m"],
    "UHF": ["70cm", "33cm", "23cm", "13cm"],
    "SHF": ["9cm", "6cm", "3cm"],
}
BAND_LOW = {b[0]: b[1] for b in BANDS}

MODE_TO_ADIF = {
    "USB": ("SSB", "USB"), "LSB": ("SSB", "LSB"),
    "FT4": ("MFSK", "FT4"), "JS8": ("MFSK", "JS8"), "Q65": ("MFSK", "Q65"),
    "FST4": ("MFSK", "FST4"), "PSK31": ("PSK", "PSK31"), "PSK63": ("PSK", "PSK63"),
    "DMR": ("DIGITALVOICE", "DMR"), "C4FM": ("DIGITALVOICE", "C4FM"),
    "FREEDV": ("DIGITALVOICE", "FREEDV"), "M17": ("DIGITALVOICE", "M17"),
    "D-STAR": ("DSTAR", ""),
}
ADIF_SUBMODE_PARENTS = {"MFSK", "PSK", "DIGITALVOICE", "JT65", "JT9", "OLIVIA", "CONTESTI"}

PROP_MODES = {"", "AS", "AUE", "AUR", "BS", "ECH", "EME", "ES", "F2", "FAI", "GWAVE", "INTERNET",
              "ION", "IRL", "LOS", "MS", "RPT", "RS", "SAT", "TEP", "TR"}
VIA_PROP = {"RPT": "RPT", "SAT": "SAT", "NET": "INTERNET"}
PROP_VIA = {v: k for k, v in VIA_PROP.items()}

CTCSS_TONES = [67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5,
               107.2, 110.9, 114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 150.0, 151.4,
               156.7, 159.8, 162.2, 165.5, 167.9, 171.3, 173.8, 177.3, 179.9, 183.5, 186.2, 189.9,
               192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7, 229.1, 233.6, 241.8, 250.3, 254.1]


def band_from_freq(freq):
    if freq is None:
        return ""
    for name, lo, hi in BANDS:
        if lo <= freq <= hi:
            return name
    return ""


# --------------------------------------------------------------------------- #
#  功率法规：《业余无线电台管理办法》（2024 年 3 月 1 日起施行）
# --------------------------------------------------------------------------- #
#  A 类：30–3000MHz，最大发射功率不大于 25W
#  B 类：30MHz 以下最大发射功率小于 15W；30MHz 以上不大于 25W
#        （施行前已取得 B 类证书的：30MHz 以下不大于 100W）
#  C 类：30MHz 以下不大于 1000W；30MHz 以上不大于 25W
#  执照载明的参数优先：如果填写了执照核定功率，取两者中较小的值。

LICENSE_CLASSES = {
    "": None,
    "A": {"label": "A 类", "hf": None, "vhf": 25.0, "hf_strict": False, "max_mhz": 3000.0},
    "B": {"label": "B 类", "hf": 15.0, "vhf": 25.0, "hf_strict": True, "max_mhz": None},
    "B_OLD": {"label": "B 类（2024-03-01 前取得）", "hf": 100.0, "vhf": 25.0, "hf_strict": False, "max_mhz": None},
    "C": {"label": "C 类", "hf": 1000.0, "vhf": 25.0, "hf_strict": False, "max_mhz": None},
}


def power_check(freq, band, power, lic):
    """返回 None（合规或无法判断）或问题描述。lic = {'class','hf_max','vhf_max'}。"""
    cls = LICENSE_CLASSES.get((lic or {}).get("class") or "")
    hf_cap = _num((lic or {}).get("hf_max"))
    vhf_cap = _num((lic or {}).get("vhf_max"))
    minor = bool((lic or {}).get("minor"))
    if cls is None and hf_cap is None and vhf_cap is None and not minor:
        return None
    mhz = freq if freq else BAND_LOW.get(band)
    pw = _num(power)
    if mhz is None:
        return None
    hf = mhz < 30
    # 第八条：未成年人只能使用 30–3000MHz、不大于 25W 的业余无线电台
    if minor:
        if mhz < 30 or mhz > 3000:
            return "未成年人只能在 30–3000MHz 发射"
        if pw is not None and pw > 25:
            return "超出未成年人的功率上限（应不大于 25W）"
    if cls:
        if hf and cls["hf"] is None:
            return f"{cls['label']}操作证不能在 30MHz 以下发射"
        if cls["max_mhz"] and mhz > cls["max_mhz"]:
            return f"{cls['label']}操作证只能在 30–3000MHz 发射"
    if pw is None:
        return None
    limit, strict, src = None, False, ""
    if cls:
        limit, strict, src = (cls["hf"], cls["hf_strict"], cls["label"]) if hf else (cls["vhf"], False, cls["label"])
    cap = hf_cap if hf else vhf_cap
    if cap is not None and (limit is None or cap < limit or (cap == limit and not strict)):
        limit, strict, src = cap, False, "执照核定"
    if limit is None:
        return None
    rng = "30MHz 以下" if hf else "30MHz 以上"
    if (strict and pw >= limit) or (not strict and pw > limit):
        return f"超出 {src} {rng}的功率上限（应{'小于' if strict else '不大于'} {limit:g}W）"
    return None


def _num(v):
    try:
        f = float(str(v).strip())
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


# --------------------------------------------------------------------------- #
#  中国省份（按呼号分区与后缀首字母推断）
# --------------------------------------------------------------------------- #

CN_PROVINCES = ["北京市", "天津市", "河北省", "山西省", "内蒙古自治区", "辽宁省", "吉林省", "黑龙江省", "上海市", "江苏省",
                "浙江省", "安徽省", "福建省", "江西省", "山东省", "河南省", "湖北省", "湖南省", "广东省",
                "广西壮族自治区", "海南省", "重庆市", "四川省", "贵州省", "云南省", "西藏自治区", "陕西省", "甘肃省",
                "青海省", "宁夏回族自治区", "新疆维吾尔自治区", "台湾省", "香港特别行政区", "澳门特别行政区"]
PROV_SHORT = {p: p.replace("特别行政区", "").replace("维吾尔自治区", "").replace("壮族自治区", "")
              .replace("回族自治区", "").replace("自治区", "").rstrip("省市") for p in CN_PROVINCES}
SHORT_TO_FULL = {v: k for k, v in PROV_SHORT.items()}
SHORT_TO_FULL.update({"中国台湾": "台湾省", "中国香港": "香港特别行政区", "中国澳门": "澳门特别行政区", "内蒙": "内蒙古自治区"})
# 港澳台作为中国的地区：国家/地区一栏显示为“中国香港”等，省一级固定
REGION_PROVINCE = {"中国香港": "香港特别行政区", "中国澳门": "澳门特别行政区", "中国台湾": "台湾省",
                   # DXCC 单独计算的实体，省份按我国行政区划
                   "黄岩岛": "海南省", "南沙群岛": "海南省", "东沙群岛": "广东省"}
CHINA_NAMES = {"中国"} | set(REGION_PROVINCE)


def full_province(name):
    name = (name or "").strip()
    return SHORT_TO_FULL.get(name, name)


CN_ZONES = {
    "1": [("A", "Z", "北京市")],
    "2": [("A", "H", "黑龙江省"), ("I", "P", "吉林省"), ("Q", "X", "辽宁省")],
    "3": [("A", "F", "天津市"), ("G", "L", "内蒙古自治区"), ("M", "R", "河北省"), ("S", "X", "山西省")],
    "4": [("A", "H", "上海市"), ("I", "P", "山东省"), ("Q", "X", "江苏省")],
    "5": [("A", "H", "浙江省"), ("I", "P", "江西省"), ("Q", "X", "福建省")],
    "6": [("A", "H", "安徽省"), ("I", "P", "河南省"), ("Q", "X", "湖北省")],
    "7": [("A", "H", "湖南省"), ("I", "P", "广东省"), ("Q", "X", "广西壮族自治区"), ("Y", "Z", "海南省")],
    "8": [("A", "F", "四川省"), ("G", "L", "重庆市"), ("M", "R", "贵州省"), ("S", "X", "云南省")],
    "9": [("A", "F", "陕西省"), ("G", "L", "甘肃省"), ("M", "R", "宁夏回族自治区"), ("S", "X", "青海省")],
    "0": [("A", "F", "新疆维吾尔自治区"), ("G", "L", "西藏自治区")],
}
CN_CALL_RE = re.compile(r"^B[A-LRSTYZ]?([0-9])([A-Z])[A-Z]*$")


CN_AREA_RE = re.compile(r"^B[A-Z]?([0-9])$")   # 我国的分区前缀写法：B3、BY3、BG3


def portable_area(call):
    """异地操作所在的分区：BG7XXX/3、B3/BG7XXX、BY3/BG7XXX、BG7XXX/B3 都返回 "3"；没有返回空。"""
    parts = [p for p in (call or "").upper().split("/") if p]
    if len(parts) < 2:
        return ""
    main = base_call(call)
    for p in parts:
        if p == main:
            continue
        if len(p) == 1 and p.isdigit():
            return p
        m = CN_AREA_RE.match(p)
        if m:
            return m.group(1)
    return ""


def cn_zone_hint(call):
    """中国呼号带 /数字 时，返回 (分区, [该区的省份])；否则 None。"""
    area = portable_area(call)
    m = CN_CALL_RE.match(base_call(call))
    if not area or not m or area == m.group(1):
        return None
    return area, [name for _, _, name in CN_ZONES.get(area, [])]


# 国家授时中心的授时台：呼号落在 BM–BQ（台湾地区）前缀段里，但台在大陆
NTSC_CALLS = {"BPM": "陕西省", "BPL": "陕西省", "BPC": "河南省"}


def cn_province(call):
    if base_call(call) in NTSC_CALLS:
        return NTSC_CALLS[base_call(call)]
    m = CN_CALL_RE.match(base_call(call))
    if not m:
        return ""
    zone, first = m.groups()
    area = portable_area(call)
    if area and area != zone:
        return ""   # 在外地操作：后缀字母对应的是原籍省份，不能代表所在地
    for lo, hi, name in CN_ZONES.get(zone, []):
        if lo <= first <= hi:
            return name
    return ""


# --------------------------------------------------------------------------- #
#  国家 / 地区
# --------------------------------------------------------------------------- #

BUILTIN_PREFIX_TABLE = """
B BA-BL BR-BZ=中国
BM-BQ BU-BX=中国台湾
VR2=中国香港
XX9=中国澳门
JA-JS 7J-7N 8J-8N=日本
HL DS DT 6K-6N D7-D9=韩国
P5=朝鲜
JT-JV=蒙古
R UA-UI=俄罗斯
K N W AA-AK=美国
KH6 KH7 AH6 NH6 WH6=夏威夷
KL7 AL7 NL7 WL7=阿拉斯加
KP4 NP4 WP4 KP3=波多黎各
KH2 AH2 NH2 WH2=关岛
VE VA-VG VO VY CY CZ XJ-XO=加拿大
XE XF 4A-4C 6D-6J=墨西哥
G M 2E=英格兰
GM MM 2M=苏格兰
GW MW 2W=威尔士
GI MI 2I=北爱尔兰
GD MD 2D=马恩岛
GJ MJ 2J=泽西岛
GU MU 2U=根西岛
EI EJ=爱尔兰
F TM=法国
DA-DR=德国
I=意大利
EA-EH AM-AO=西班牙
EA8 EB8 EC8 ED8 EE8 EF8 EG8 EH8 AN8 AO8=加那利群岛
CT CQ CR CS=葡萄牙
PA-PI=荷兰
ON-OT=比利时
LX=卢森堡
HB=瑞士
HB0=列支敦士登
OE=奥地利
OK OL=捷克
OM=斯洛伐克
SP SN SO SQ SR 3Z HF=波兰
HA HG=匈牙利
YO-YR=罗马尼亚
LZ=保加利亚
SV-SZ J4=希腊
TA-TC YM=土耳其
UR-UZ EM-EO=乌克兰
EU-EW=白俄罗斯
YL=拉脱维亚
LY=立陶宛
ES=爱沙尼亚
OH OF OG OI=芬兰
SA-SM 7S 8S=瑞典
LA-LN=挪威
OZ OU-OW 5P 5Q=丹麦
TF=冰岛
9A=克罗地亚
S5=斯洛文尼亚
YU YT=塞尔维亚
E7=波黑
Z3=北马其顿
4O=黑山
ZA=阿尔巴尼亚
ER=摩尔多瓦
4X 4Z=以色列
A6=阿联酋
A7=卡塔尔
A9=巴林
A4=阿曼
HZ 7Z 8Z=沙特阿拉伯
9K=科威特
YI=伊拉克
EP EQ=伊朗
OD=黎巴嫩
JY=约旦
YK=叙利亚
4L=格鲁吉亚
EK=亚美尼亚
4J 4K=阿塞拜疆
UN-UQ=哈萨克斯坦
EX=吉尔吉斯斯坦
EY=塔吉克斯坦
EZ=土库曼斯坦
UK=乌兹别克斯坦
VU AT-AW 8T-8Y=印度
AP 6P-6S=巴基斯坦
S2 S3=孟加拉国
4S=斯里兰卡
9N=尼泊尔
A5=不丹
XZ=缅甸
HS E2=泰国
XV 3W=越南
XW=老挝
XU=柬埔寨
9M 9W=马来西亚
9V=新加坡
YB-YH 7A-7I 8A-8I PK-PO=印尼
DU-DZ 4D-4I=菲律宾
V8=文莱
VK AX=澳大利亚
ZL ZM=新西兰
P2=巴布亚新几内亚
3D2=斐济
FK=新喀里多尼亚
KH0=北马里亚纳群岛
LU AY AZ L2-L9 LO-LW=阿根廷
PY PP-PX ZV-ZZ=巴西
CE CA-CD XQ XR 3G=智利
OA-OC 4T=秘鲁
HK HJ 5J 5K=哥伦比亚
YV-YY 4M=委内瑞拉
HC HD=厄瓜多尔
CP=玻利维亚
CX CV CW=乌拉圭
ZP=巴拉圭
TI TE=哥斯达黎加
HP HO 3E 3F H3 H8 H9=巴拿马
CO CM CL T4=古巴
HI=多米尼加
6Y=牙买加
ZS-ZU=南非
SU=埃及
CN 5C-5G=摩洛哥
7X=阿尔及利亚
3V=突尼斯
5A=利比亚
5N=尼日利亚
9G=加纳
5Z=肯尼亚
5H=坦桑尼亚
5X=乌干达
ET=埃塞俄比亚
9J=赞比亚
Z2=津巴布韦
A2=博茨瓦纳
V5=纳米比亚
C9=莫桑比克
5R=马达加斯加
3B8=毛里求斯
6W=塞内加尔
TU=科特迪瓦
TJ=喀麦隆
TR=加蓬
9Q=刚果（金）
TN=刚果（布）
D2=安哥拉
ST=苏丹
"""

# cty.dat / cty.csv 中的英文实体名 -> 中文
EN_ZH = {
    "China": "中国", "Taiwan": "中国台湾", "Hong Kong": "中国香港", "Macao": "中国澳门", "Japan": "日本",
    "Republic of Korea": "韩国", "DPR of Korea": "朝鲜", "Mongolia": "蒙古", "European Russia": "俄罗斯（欧洲）",
    "Asiatic Russia": "俄罗斯（亚洲）", "Kaliningrad": "加里宁格勒", "United States": "美国", "Hawaii": "夏威夷",
    "Alaska": "阿拉斯加", "Puerto Rico": "波多黎各", "Guam": "关岛", "Canada": "加拿大", "Mexico": "墨西哥",
    "England": "英格兰", "Scotland": "苏格兰", "Wales": "威尔士", "Northern Ireland": "北爱尔兰",
    "Isle of Man": "马恩岛", "Jersey": "泽西岛", "Guernsey": "根西岛", "Ireland": "爱尔兰", "France": "法国",
    "Fed. Rep. of Germany": "德国", "Germany": "德国", "Italy": "意大利", "Sardinia": "撒丁岛", "Sicily": "西西里",
    "Spain": "西班牙", "Balearic Islands": "巴利阿里群岛", "Canary Islands": "加那利群岛", "Portugal": "葡萄牙",
    "Azores": "亚速尔群岛", "Madeira Islands": "马德拉群岛", "Netherlands": "荷兰", "Belgium": "比利时",
    "Luxembourg": "卢森堡", "Switzerland": "瑞士", "Liechtenstein": "列支敦士登", "Austria": "奥地利",
    "Czech Republic": "捷克", "Slovak Republic": "斯洛伐克", "Poland": "波兰", "Hungary": "匈牙利",
    "Romania": "罗马尼亚", "Bulgaria": "保加利亚", "Greece": "希腊", "Crete": "克里特岛",
    "Asiatic Turkey": "土耳其（亚洲）", "European Turkey": "土耳其（欧洲）", "Ukraine": "乌克兰",
    "Belarus": "白俄罗斯", "Latvia": "拉脱维亚", "Lithuania": "立陶宛", "Estonia": "爱沙尼亚", "Finland": "芬兰",
    "Aland Islands": "奥兰群岛", "Sweden": "瑞典", "Norway": "挪威", "Svalbard": "斯瓦尔巴", "Denmark": "丹麦",
    "Faroe Islands": "法罗群岛", "Greenland": "格陵兰", "Iceland": "冰岛", "Croatia": "克罗地亚",
    "Slovenia": "斯洛文尼亚", "Serbia": "塞尔维亚", "Bosnia-Herzegovina": "波黑", "North Macedonia": "北马其顿",
    "Montenegro": "黑山", "Albania": "阿尔巴尼亚", "Moldova": "摩尔多瓦", "Malta": "马耳他", "Cyprus": "塞浦路斯",
    "Israel": "以色列", "United Arab Emirates": "阿联酋", "Qatar": "卡塔尔", "Bahrain": "巴林", "Oman": "阿曼",
    "Saudi Arabia": "沙特阿拉伯", "Kuwait": "科威特", "Iraq": "伊拉克", "Iran": "伊朗", "Lebanon": "黎巴嫩",
    "Jordan": "约旦", "Syria": "叙利亚", "Georgia": "格鲁吉亚", "Armenia": "亚美尼亚", "Azerbaijan": "阿塞拜疆",
    "Kazakhstan": "哈萨克斯坦", "Kyrgyzstan": "吉尔吉斯斯坦", "Tajikistan": "塔吉克斯坦",
    "Turkmenistan": "土库曼斯坦", "Uzbekistan": "乌兹别克斯坦", "Afghanistan": "阿富汗", "India": "印度",
    "Pakistan": "巴基斯坦", "Bangladesh": "孟加拉国", "Sri Lanka": "斯里兰卡", "Nepal": "尼泊尔", "Bhutan": "不丹",
    "Maldives": "马尔代夫", "Myanmar": "缅甸", "Thailand": "泰国", "Vietnam": "越南", "Laos": "老挝",
    "Cambodia": "柬埔寨", "West Malaysia": "西马来西亚", "East Malaysia": "东马来西亚", "Singapore": "新加坡",
    "Indonesia": "印尼", "Philippines": "菲律宾", "Brunei Darussalam": "文莱", "Timor - Leste": "东帝汶",
    "Australia": "澳大利亚", "New Zealand": "新西兰", "Papua New Guinea": "巴布亚新几内亚", "Fiji": "斐济",
    "New Caledonia": "新喀里多尼亚", "Mariana Islands": "北马里亚纳群岛", "Argentina": "阿根廷", "Brazil": "巴西",
    "Chile": "智利", "Peru": "秘鲁", "Colombia": "哥伦比亚", "Venezuela": "委内瑞拉", "Ecuador": "厄瓜多尔",
    "Galapagos Islands": "加拉帕戈斯群岛", "Bolivia": "玻利维亚", "Uruguay": "乌拉圭", "Paraguay": "巴拉圭",
    "Costa Rica": "哥斯达黎加", "Panama": "巴拿马", "Cuba": "古巴", "Dominican Republic": "多米尼加",
    "Jamaica": "牙买加", "South Africa": "南非", "Egypt": "埃及", "Morocco": "摩洛哥", "Algeria": "阿尔及利亚",
    "Tunisia": "突尼斯", "Libya": "利比亚", "Nigeria": "尼日利亚", "Ghana": "加纳", "Kenya": "肯尼亚",
    "Tanzania": "坦桑尼亚", "Uganda": "乌干达", "Ethiopia": "埃塞俄比亚", "Zambia": "赞比亚",
    "Zimbabwe": "津巴布韦", "Botswana": "博茨瓦纳", "Namibia": "纳米比亚", "Mozambique": "莫桑比克",
    "Madagascar": "马达加斯加", "Mauritius": "毛里求斯", "Senegal": "塞内加尔", "Cote d'Ivoire": "科特迪瓦",
    "Cameroon": "喀麦隆", "Gabon": "加蓬", "Dem. Rep. of the Congo": "刚果（金）",
    "Republic of the Congo": "刚果（布）", "Angola": "安哥拉", "Sudan": "苏丹", "Antarctica": "南极洲",
}
# 其余 DXCC 实体的中文名（国家 / 地区名能在 countries.json 中找到的不在此列）
EN_ZH.update({
    "Sov Mil Order of Malta": "马耳他骑士团", "Spratly Islands": "南沙群岛", "Agalega & St. Brandon": "阿加莱加与圣布兰登",
    "Rodriguez Island": "罗德里格斯岛", "Annobon Island": "安诺本岛", "Conway Reef": "康威礁", "Rotuma Island": "罗图马岛",
    "Kingdom of Eswatini": "斯威士兰", "Bouvet": "布韦岛", "Peter 1 Island": "彼得一世岛", "ITU HQ": "国际电联总部",
    "United Nations HQ": "联合国总部", "Trinidad & Tobago": "特立尼达和多巴哥", "Scarborough Reef": "黄岩岛",
    "Pratas Island": "东沙群岛", "The Gambia": "冈比亚", "San Felix & San Ambrosio": "圣费利克斯和圣安布罗西奥",
    "Easter Island": "复活节岛", "Juan Fernandez Islands": "胡安·费尔南德斯群岛", "Sable Island": "塞布尔岛",
    "St. Paul Island": "圣保罗岛（加拿大）", "Palestine": "巴勒斯坦", "North Cook Islands": "北库克群岛",
    "South Cook Islands": "南库克群岛", "Ceuta & Melilla": "休达和梅利利亚", "St. Barthelemy": "圣巴泰勒米",
    "Chesterfield Islands": "切斯特菲尔德群岛", "Austral Islands": "南方群岛", "Clipperton Island": "克利珀顿岛",
    "Marquesas Islands": "马克萨斯群岛", "St. Pierre & Miquelon": "圣皮埃尔和密克隆", "Reunion Island": "留尼汪",
    "St. Martin": "法属圣马丁", "Glorioso Islands": "格洛里厄斯群岛", "Juan de Nova & Europa": "新胡安岛和欧罗巴岛",
    "Tromelin Island": "特罗姆兰岛", "Crozet Island": "克罗泽群岛", "Kerguelen Islands": "凯尔盖朗群岛",
    "Amsterdam & St. Paul Is.": "阿姆斯特丹岛和圣保罗岛", "Wallis & Futuna Islands": "瓦利斯和富图纳",
    "Temotu Province": "泰莫图省", "San Andres & Providencia": "圣安德烈斯和普罗维登西亚", "Malpelo Island": "马尔佩洛岛",
    "Vatican City": "梵蒂冈", "St. Lucia": "圣卢西亚", "St. Vincent": "圣文森特和格林纳丁斯", "Minami Torishima": "南鸟岛",
    "Ogasawara": "小笠原群岛", "Jan Mayen": "扬马延岛", "Guantanamo Bay": "关塔那摩湾", "Baker & Howland Islands": "贝克岛和豪兰岛",
    "Johnston Island": "约翰斯顿岛", "Midway Island": "中途岛", "Palmyra & Jarvis Islands": "巴尔米拉和贾维斯岛",
    "Kure Island": "库雷岛", "Swains Island": "斯温斯岛", "Wake Island": "威克岛", "Navassa Island": "纳瓦萨岛",
    "US Virgin Islands": "美属维尔京群岛", "Desecheo Island": "德塞切奥岛", "Market Reef": "马基特礁", "Curacao": "库拉索",
    "Bonaire": "博奈尔", "Saba & St. Eustatius": "萨巴和圣尤斯特歇斯", "Sint Maarten": "荷属圣马丁",
    "Fernando de Noronha": "费尔南多-迪诺罗尼亚", "St. Peter & St. Paul": "圣彼得和圣保罗岩",
    "Trindade & Martim Vaz": "特林达德和马丁瓦斯", "Franz Josef Land": "法兰士约瑟夫地群岛",
    "Sao Tome & Principe": "圣多美和普林西比", "Mount Athos": "阿索斯山", "Dodecanese": "多德卡尼斯群岛",
    "Western Kiribati": "西基里巴斯", "Central Kiribati": "中基里巴斯", "Eastern Kiribati": "东基里巴斯", "Banaba Island": "巴纳巴岛",
    "Cocos Island": "科科斯岛（哥斯达黎加）", "Corsica": "科西嘉岛", "Antigua & Barbuda": "安提瓜和巴布达",
    "St. Kitts & Nevis": "圣基茨和尼维斯", "Micronesia": "密克罗尼西亚", "Heard Island": "赫德岛", "Macquarie Island": "麦夸里岛",
    "Lord Howe Island": "豪勋爵岛", "Mellish Reef": "梅利什礁", "Willis Island": "威利斯岛", "British Virgin Islands": "英属维尔京群岛",
    "Turks & Caicos Islands": "特克斯和凯科斯群岛", "Pitcairn Island": "皮特凯恩岛", "Ducie Island": "迪西岛",
    "Falkland Islands": "马尔维纳斯群岛（福克兰）", "South Georgia Island": "南乔治亚岛", "South Shetland Islands": "南设得兰群岛",
    "South Orkney Islands": "南奥克尼群岛", "South Sandwich Islands": "南桑威奇群岛", "Chagos Islands": "查戈斯群岛",
    "Andaman & Nicobar Is.": "安达曼和尼科巴群岛", "Lakshadweep Islands": "拉克沙群岛", "Revillagigedo": "雷维利亚希赫多群岛",
    "Aves Island": "阿维斯岛", "Republic of Kosovo": "科索沃", "Republic of South Sudan": "南苏丹",
    "UK Base Areas on Cyprus": "英属塞浦路斯基地区", "St. Helena": "圣赫勒拿", "Ascension Island": "阿森松岛",
    "Tristan da Cunha & Gough Islands": "特里斯坦-达库尼亚", "Tokelau Islands": "托克劳", "Chatham Islands": "查塔姆群岛",
    "Kermadec Islands": "克马德克群岛", "N.Z. Subantarctic Is.": "新西兰亚南极群岛", "Pr. Edward & Marion Is.": "爱德华王子群岛",
})
ZH_BY_EN_LOWER = {k.lower(): v for k, v in EN_ZH.items()}
EN_OF_ZH = {}
for _en, _zh in EN_ZH.items():
    EN_OF_ZH.setdefault(_zh, _en)
EN_OF_ZH.update({"俄罗斯": "Russia", "德国": "Germany", "马来西亚": "Malaysia", "土耳其": "Turkey"})
CONTINENTS = {"AF": "非洲", "AN": "南极洲", "AS": "亚洲", "EU": "欧洲", "NA": "北美洲", "OC": "大洋洲", "SA": "南美洲"}
PORTABLE_SUFFIXES = {"P", "M", "MM", "AM", "QRP", "A", "LH", "R", "B"}


# 斜杠后附加部分的含义
SUFFIX_NOTES = {"P": "便携", "M": "车载移动", "MM": "海上移动", "AM": "航空移动", "QRP": "小功率", "A": "在第二地址",
                "LH": "灯塔活动", "R": "中继 / 漫游", "B": "信标"}
_FULL_CALL = re.compile(r"[A-Z0-9]*[A-Z][A-Z0-9]*[0-9][A-Z0-9]*[A-Z]|[0-9][A-Z0-9]*[0-9][A-Z0-9]*[A-Z]")


def base_call(call):
    """主呼号：斜杠前后的前缀（VE4、B3、VR2）和后缀（P、QRP、MM、数字）都是附加的。
    取“像完整呼号”的那一段（含数字、以字母结尾）；有几段时取数字后字母多的，再取长的。"""
    parts = [p for p in (call or "").upper().strip().split("/") if p]
    if len(parts) <= 1:
        return parts[0] if parts else ""
    cands = [p for p in parts if p not in PORTABLE_SUFFIXES and len(p) >= 3 and _FULL_CALL.fullmatch(p)]
    if not cands:
        return max(parts, key=len)
    return max(cands, key=lambda p: (len(re.split(r"[0-9]", p)[-1]), len(p)))


def call_parts(call):
    """拆开呼号：主呼号、操作地前缀、所在分区、后缀及其含义。"""
    call = (call or "").upper().strip()
    parts = [p for p in call.split("/") if p]
    base = base_call(call)
    out = {"base": base, "prefix": "", "area": "", "suffixes": [], "notes": []}
    for p in parts:
        if p == base:
            continue
        if p in SUFFIX_NOTES:
            out["suffixes"].append(p)
            out["notes"].append("/" + p + " " + SUFFIX_NOTES[p])
        elif len(p) == 1 and p.isdigit():
            out["area"] = p
            out["notes"].append("/" + p + " 在 " + p + " 区操作")
        elif not out["prefix"]:
            out["prefix"] = p
            m = CN_AREA_RE.match(p)
            if m:
                out["area"] = m.group(1)
                out["notes"].append(p + " 在 " + m.group(1) + " 区操作")
            else:
                out["notes"].append(p + " 在当地操作")
        else:
            out["suffixes"].append(p)
            out["notes"].append("/" + p)
    return out


def prefix_target(call):
    call = (call or "").upper().strip()
    parts = [p for p in call.split("/") if p]
    if len(parts) > 1:
        main = base_call(call)
        others = [p for p in parts if p != main and p not in PORTABLE_SUFFIXES and not p.isdigit()]
        if others:
            return others[0]
        # 呼号/数字：按惯例把呼号里的分区数字换成斜杠后的数字（BG7XXX/3 按 BG3 识别 CQ / ITU 分区）
        digit = next((p for p in parts if p != main and len(p) == 1 and p.isdigit()), "")
        if digit:
            m = re.match(r"^([A-Z0-9]*?[A-Z])([0-9])", main)
            if m:
                return m.group(1) + digit + main[m.end():]
        return main
    return call


_COUNTRIES = None


def countries():
    global _COUNTRIES
    if _COUNTRIES is None:
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "countries.json")
        try:
            with open(path, encoding="utf-8") as f:
                _COUNTRIES = json.load(f)
        except (OSError, ValueError):
            _COUNTRIES = []
    return _COUNTRIES


def normalize_country(value):
    """英文名 / ISO 代码 / 全拼 -> 中文名；其余原样返回。"""
    v = zh_country(value)
    key = v.strip().lower().replace(" ", "")
    if not key or not key.isascii():
        return v
    for c in countries():
        if key in (c["a2"].lower(), c["a3"].lower(), c["py"]) or key == c["en"].lower().replace(" ", ""):
            return c["n"]
    return v


_ZH_BY_ISO_EN = None


def zh_country(name):
    global _ZH_BY_ISO_EN
    if not name:
        return ""
    key = name.strip().lower()
    if key in ZH_BY_EN_LOWER:
        return ZH_BY_EN_LOWER[key]
    if _ZH_BY_ISO_EN is None:
        _ZH_BY_ISO_EN = {c["en"].lower(): c["n"] for c in countries() if c.get("en")}
    return _ZH_BY_ISO_EN.get(key, name.strip())


def _builtin_prefixes():
    table = {}
    for line in BUILTIN_PREFIX_TABLE.strip().splitlines():
        tokens, name = line.split("=", 1)
        for tok in tokens.split():
            if "-" in tok:
                a, b = tok.split("-")
                for code in range(ord(a[-1]), ord(b[-1]) + 1):
                    table[a[:-1] + chr(code)] = {"country": name}
            else:
                table[tok] = {"country": name}
    return table


BUILTIN_CTY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "cty_builtin.json")


def _builtin_cty():
    """内置的 AD1C Country Files（紧凑 JSON）。返回 (prefixes, exact, entity_count, version)；文件缺失时返回 None。"""
    try:
        with open(BUILTIN_CTY, encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        return None
    ents = {k: {"country": e[0], "dxcc": str(e[1]), "cont": e[2], "cqz": str(e[3]), "ituz": str(e[4])}
            for k, e in d["entities"].items()}

    def conv(m):
        info = dict(ents[m[0]])
        if len(m) > 1 and m[1]:
            info["cqz"] = str(m[1])
        if len(m) > 2 and m[2]:
            info["ituz"] = str(m[2])
        if len(m) > 3 and m[3]:
            info["cont"] = m[3]
        return info
    prefixes = {k: conv(m) for k, m in d["prefix"].items() if m[0] in ents}
    exact = {k: conv(m) for k, m in d["exact"].items() if m[0] in ents}
    return prefixes, exact, len(ents), d.get("version", "")


class CountryDB:
    """内置 AD1C Country Files（找不到时退回内置简表），可上传更新的 cty.dat / cty.csv 覆盖。"""

    FILES = ("cty.csv", "cty.dat")

    def __init__(self, data_dir):
        self.data_dir = data_dir
        self.lock = threading.Lock()
        self.load()

    def load(self):
        prefixes, exact, source, entities = _builtin_prefixes(), {}, "builtin", 0
        bundled = _builtin_cty()
        if bundled:
            prefixes, exact, entities, version = bundled
            source = "bundled"
            self.bundled_version = version
        for name in self.FILES:
            path = os.path.join(self.data_dir, name)
            if os.path.exists(path):
                try:
                    with open(path, encoding="utf-8", errors="replace") as f:
                        text = f.read()
                    p, e, n = parse_cty(text, csv_format=name.endswith(".csv"))
                    if n:
                        prefixes, exact, source, entities = p, e, name, n
                        break
                except (OSError, ValueError):
                    pass
        with self.lock:
            self.prefixes, self.exact, self.source, self.entities = prefixes, exact, source, entities
            self.maxlen = max((len(k) for k in prefixes), default=1)

    def status(self):
        info = {"source": self.source, "entities": self.entities, "prefixes": len(self.prefixes),
                "bundled_version": getattr(self, "bundled_version", "")}
        if self.source not in ("builtin", "bundled"):
            path = os.path.join(self.data_dir, self.source)
            info["updated"] = os.path.getmtime(path)
        return info

    def lookup(self, call):
        call = (call or "").upper().strip()
        if not call or re.search(r"/(MM|AM)$", call):
            return {}
        if base_call(call) in NTSC_CALLS:   # 国家授时中心 BPM / BPL / BPC：按大陆（BY）处理
            out = self.lookup("BY1AA")
            return out
        with self.lock:
            hit = self.exact.get(call) or self.exact.get(base_call(call))
            if not hit:
                target = prefix_target(call)
                for n in range(min(self.maxlen, len(target)), 0, -1):
                    hit = self.prefixes.get(target[:n])
                    if hit:
                        break
        if not hit:
            # 我国 ITU 呼号段 B 开头（台湾地区 BM–BQ、BU–BX 除外）里，Country Files 没有收录 BB、BC、BE、BF、BK、BR（中继台常用）、BS 等；
            # 按同一分区的 BY 呼号处理，分区、CQ / ITU 分区与 BY 一致
            t = prefix_target(call)
            if re.match(r"^B[BCEFKRS][0-9]", t) and t != "BS7H":
                return self.lookup(call.replace(t, "BY" + t[2:], 1))
            return {}
        out = dict(hit)
        out["country"] = zh_country(out.get("country", ""))
        return out


CTY_OVERRIDE = re.compile(r"\((\d+)\)|\[(\d+)\]|\{([A-Z]{2})\}|<[^>]*>|~[^~]*~")


def parse_cty(text, csv_format=False):
    """解析 cty.dat 或 cty.csv，返回 (prefixes, exact, entity_count)。"""
    prefixes, exact, count = {}, {}, 0

    def add(token, base):
        token = token.strip()
        if not token:
            return
        is_exact = token.startswith("=")
        token = token.lstrip("=")
        m = re.match(r"^([A-Z0-9/]+)(.*)$", token)
        if not m:
            return
        key, rest = m.groups()
        info = dict(base)
        for cq, itu, cont in [(a, b, c) for a, b, c in CTY_OVERRIDE.findall(rest)]:
            if cq:
                info["cqz"] = cq
            if itu:
                info["ituz"] = itu
            if cont:
                info["cont"] = cont
        (exact if is_exact else prefixes)[key] = info

    if csv_format:
        for line in text.splitlines():
            parts = line.split(",", 9)
            if len(parts) < 10:
                continue
            base = {"country": parts[1].strip(), "dxcc": parts[2].strip(), "cont": parts[3].strip(),
                    "cqz": parts[4].strip(), "ituz": parts[5].strip()}
            count += 1
            for tok in parts[9].replace(";", " ").split():
                add(tok, base)
    else:
        for chunk in text.split(";"):
            fields = chunk.split(":")
            if len(fields) < 9:
                continue
            name, cq, itu, cont = (f.strip() for f in fields[:4])
            if not name or not cq.isdigit():
                continue
            base = {"country": name, "cqz": cq, "ituz": itu.strip(), "cont": cont, "dxcc": ""}
            count += 1
            for tok in ":".join(fields[8:]).replace("\n", " ").split(","):
                add(tok, base)
    if count < 50:
        raise ValueError("not a cty file")
    return prefixes, exact, count


# --------------------------------------------------------------------------- #
#  网格 -> 距离 / 方位
# --------------------------------------------------------------------------- #

GRID_RE = re.compile(r"^([A-R]{2}([0-9]{2}([A-X]{2}([0-9]{2})?)?)?)?$", re.I)


def grid_center(grid):
    g = (grid or "").strip().upper()
    if len(g) < 4 or not GRID_RE.match(g):
        return None
    lon = (ord(g[0]) - 65) * 20 - 180
    lat = (ord(g[1]) - 65) * 10 - 90
    lon += int(g[2]) * 2
    lat += int(g[3])
    w, h = 2.0, 1.0
    if len(g) >= 6:
        lon += (ord(g[4]) - 65) * (2 / 24)
        lat += (ord(g[5]) - 65) * (1 / 24)
        w, h = 2 / 24, 1 / 24
        if len(g) >= 8:
            lon += int(g[6]) * (w / 10)
            lat += int(g[7]) * (h / 10)
            w, h = w / 10, h / 10
    return lat + h / 2, lon + w / 2


def distance_km(g1, g2):
    a, b = grid_center(g1), grid_center(g2)
    if not a or not b:
        return None
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    d = 2 * math.asin(math.sqrt(math.sin((la2 - la1) / 2) ** 2 +
                                math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2))
    return round(6371.0 * d, 1)


# 国家 / 地区 -> 大洲（ISO 3166 代码），没有 cty.dat 时用于估算 WAC。按 DXCC 习惯：塞浦路斯、土耳其、外高加索算亚洲
_CONT_CODES = {
    "AF": "DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU YT MA "
          "MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW BV",
    "AS": "AF AM AZ BH BD BT BN KH CN CY GE HK IN ID IR IQ IL JP JO KZ KW KG LA LB MO MY MV MN MM NP KP OM PK PS PH QA SA "
          "SG KR LK SY TW TJ TH TL TR TM AE UZ VN YE IO",
    "EU": "AX AL AD AT BY BE BA BG HR CZ DK EE FO FI FR DE GI GR GG HU IS IE IM IT JE XK LV LI LT LU MT MD MC ME NL MK NO "
          "PL PT RO RU SM RS SK SI ES SJ SE CH UA GB VA",
    "NA": "AI AG AW BS BB BZ BM BQ VG CA KY CR CU CW DM DO SV GL GD GP GT HT HN JM MQ MX MS NI PA PR BL KN LC MF PM VC SX "
          "TT TC US VI UM",
    "SA": "AR BO BR CL CO EC FK GF GY PY PE SR UY VE GS",
    "OC": "AS AU CK FJ PF GU KI MH FM NR NC NZ NU NF MP PW PG PN WS SB TK TO TV VU WF",
    "AN": "AQ TF HM",
}
CONT_BY_A2 = {code: cont for cont, codes in _CONT_CODES.items() for code in codes.split()}
_CONT_BY_NAME = None


def continent_of(country, call=""):
    """按国家 / 地区估算大洲；俄罗斯亚洲部分（R8/R9/R0、UA9/UA0 等）算亚洲。"""
    global _CONT_BY_NAME
    if _CONT_BY_NAME is None:
        _CONT_BY_NAME = {c["n"]: CONT_BY_A2.get(c["a2"], "") for c in countries()}
        _CONT_BY_NAME.update({"中国香港": "AS", "中国澳门": "AS", "中国台湾": "AS", "香港": "AS", "澳门": "AS", "台湾": "AS",
                              "科科斯（基林）群岛": "OC", "圣诞岛": "OC", "阿拉斯加": "NA", "夏威夷": "OC",
                              "东马来西亚": "OC", "西马来西亚": "AS", "俄罗斯（欧洲）": "EU", "俄罗斯（亚洲）": "AS",
                              "土耳其（欧洲）": "EU", "土耳其（亚洲）": "AS", "加拉帕戈斯群岛": "SA", "加那利群岛": "AF",
                              "马德拉群岛": "AF", "亚速尔群岛": "EU", "奥兰群岛": "EU", "巴利阿里群岛": "EU",
                              "北爱尔兰": "EU", "根西岛": "EU", "加里宁格勒": "EU", "克里特岛": "EU", "撒丁岛": "EU",
                              "斯瓦尔巴": "EU", "苏格兰": "EU", "威尔士": "EU", "西西里": "EU", "英格兰": "EU", "泽西岛": "EU"})
    cont = _CONT_BY_NAME.get(normalize_country(country) or "", "")
    if cont == "EU" and re.match(r"^(R[A-Z]?|U[A-I])[089]", (call or "").upper()) and normalize_country(country) == "俄罗斯":
        return "AS"
    return cont


# 省会（首府）坐标：中国电台没有网格时，地图上放在省会位置（估算）
PROVINCE_CAPITALS = {
    "北京市": (39.90, 116.40), "天津市": (39.13, 117.20), "河北省": (38.04, 114.51), "山西省": (37.87, 112.55),
    "内蒙古自治区": (40.84, 111.75), "辽宁省": (41.80, 123.43), "吉林省": (43.82, 125.32), "黑龙江省": (45.80, 126.53),
    "上海市": (31.23, 121.47), "江苏省": (32.06, 118.80), "浙江省": (30.27, 120.15), "安徽省": (31.82, 117.23),
    "福建省": (26.07, 119.30), "江西省": (28.68, 115.86), "山东省": (36.65, 117.12), "河南省": (34.75, 113.62),
    "湖北省": (30.59, 114.31), "湖南省": (28.23, 112.94), "广东省": (23.13, 113.26), "广西壮族自治区": (22.82, 108.37),
    "海南省": (20.04, 110.32), "重庆市": (29.56, 106.55), "四川省": (30.57, 104.07), "贵州省": (26.65, 106.63),
    "云南省": (25.04, 102.71), "西藏自治区": (29.65, 91.13), "陕西省": (34.34, 108.94), "甘肃省": (36.06, 103.83),
    "青海省": (36.62, 101.78), "宁夏回族自治区": (38.49, 106.23), "新疆维吾尔自治区": (43.83, 87.62),
    "香港特别行政区": (22.32, 114.17), "澳门特别行政区": (22.20, 113.55), "台湾省": (25.03, 121.56),
}
_CENTROIDS = None
_A2_BY_NAME = None


def country_point(country, call=""):
    """国家 / 地区的大致中心（用于地图估算），找不到返回 None。"""
    global _CENTROIDS, _A2_BY_NAME
    if _CENTROIDS is None:
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "world.json")
        try:
            with open(path, encoding="utf-8") as f:
                _CENTROIDS = json.load(f).get("centroids", {})
        except (OSError, ValueError):
            _CENTROIDS = {}
        _A2_BY_NAME = {c["n"]: c["a2"] for c in countries() if c.get("a2")}
        _A2_BY_NAME.update({"中国香港": "HK", "中国澳门": "MO", "中国台湾": "TW", "阿拉斯加": "US", "夏威夷": "US",
                            "俄罗斯（欧洲）": "RU", "俄罗斯（亚洲）": "RU", "英格兰": "GB", "苏格兰": "GB", "威尔士": "GB",
                            "北爱尔兰": "GB", "东马来西亚": "MY", "西马来西亚": "MY"})
    name = normalize_country(country) or ""
    if name == "阿拉斯加":
        return (64.2, -149.5)
    if name == "夏威夷":
        return (20.8, -156.3)
    if name in ("俄罗斯", "俄罗斯（亚洲）") and continent_of("俄罗斯", call) == "AS" or name == "俄罗斯（亚洲）":
        return (55.03, 82.92)
    c = _CENTROIDS.get(_A2_BY_NAME.get(name, ""))
    return tuple(c) if c else None
