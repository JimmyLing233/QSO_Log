#!/usr/bin/env python3
"""生成地名显示表 app/static/i18n-places-<locale>.json（zh-Hant、en、ja）。

记录里保存的始终是简体中文地名（与 regions.json、countries.json 一致），
界面显示时按当前语言查这张表换成对应写法；查不到就原样显示。

- 繁体：只做字形转换（OpenCC s2t，臺→台），不换用词，地名沿用大陆写法。
- 英文：国家用 ICU 的英文名；省级用官方英文名；市、区县用拼音加类别词。
- 日文：国家用 ICU 的日文名；省市区县转成日本新字体。
- 中国香港、中国澳门、中国台湾在所有语言里都带“中国”。

依赖（仅生成时）：pip install opencc pypinyin；node（带完整 ICU）。
用法：python3 docs/tools/i18n_places.py
"""
import json
import os
import re
import subprocess

import opencc
from pypinyin import lazy_pinyin, Style

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
STATIC = os.path.join(ROOT, 'app', 'static')

S2T = opencc.OpenCC('s2t')
T2JP = opencc.OpenCC('t2jp')


# OpenCC 按词转换，个别地名要手工定
HANT_FIX = {'云城区': '雲城區'}


def hant(s):
    return HANT_FIX.get(s) or S2T.convert(s).replace('臺', '台')


def jp(s):
    return T2JP.convert(S2T.convert(s)).replace('臺', '台')


# 中国港澳台：各语言固定写法
FIXED = {
    'zh-Hant': {'中国香港': '中國香港', '中国澳门': '中國澳門', '中国台湾': '中國台灣'},
    'en': {'中国香港': 'Hong Kong, China', '中国澳门': 'Macao, China', '中国台湾': 'Taiwan, China'},
    'ja': {'中国香港': '中国香港', '中国澳门': '中国マカオ', '中国台湾': '中国台湾'},
}

# 没有 ISO 代码的 DXCC 地区
EXTRA = {
    '阿拉斯加': ('Alaska', 'アラスカ'), '奥兰群岛': ('Åland Islands', 'オーランド諸島'),
    '巴利阿里群岛': ('Balearic Islands', 'バレアレス諸島'), '北爱尔兰': ('Northern Ireland', '北アイルランド'),
    '东马来西亚': ('East Malaysia', '東マレーシア'), '俄罗斯（欧洲）': ('European Russia', 'ロシア（ヨーロッパ）'),
    '俄罗斯（亚洲）': ('Asiatic Russia', 'ロシア（アジア）'), '根西岛': ('Guernsey', 'ガーンジー'),
    '加拉帕戈斯群岛': ('Galápagos Islands', 'ガラパゴス諸島'), '加里宁格勒': ('Kaliningrad', 'カリーニングラード'),
    '加那利群岛': ('Canary Islands', 'カナリア諸島'), '克里特岛': ('Crete', 'クレタ島'),
    '马德拉群岛': ('Madeira', 'マデイラ諸島'), '撒丁岛': ('Sardinia', 'サルデーニャ島'),
    '斯瓦尔巴': ('Svalbard', 'スバールバル'), '苏格兰': ('Scotland', 'スコットランド'),
    '土耳其（欧洲）': ('European Turkey', 'トルコ（ヨーロッパ）'), '土耳其（亚洲）': ('Asiatic Turkey', 'トルコ（アジア）'),
    '威尔士': ('Wales', 'ウェールズ'), '夏威夷': ('Hawaii', 'ハワイ'),
    '西马来西亚': ('West Malaysia', '西マレーシア'), '西西里': ('Sicily', 'シチリア島'),
    '亚速尔群岛': ('Azores', 'アゾレス諸島'), '英格兰': ('England', 'イングランド'), '泽西岛': ('Jersey', 'ジャージー'),
}

# 大洲
CONT = {'非洲': ('Africa', 'アフリカ', '非洲'), '南极洲': ('Antarctica', '南極大陸', '南極洲'), '亚洲': ('Asia', 'アジア', '亞洲'),
        '欧洲': ('Europe', 'ヨーロッパ', '歐洲'), '北美洲': ('North America', '北アメリカ', '北美洲'),
        '大洋洲': ('Oceania', 'オセアニア', '大洋洲'), '南美洲': ('South America', '南アメリカ', '南美洲')}

# 省级行政区：英文官方写法，日文个别修正
PROV_EN = {
    '北京市': 'Beijing', '天津市': 'Tianjin', '河北省': 'Hebei', '山西省': 'Shanxi', '内蒙古自治区': 'Inner Mongolia',
    '辽宁省': 'Liaoning', '吉林省': 'Jilin', '黑龙江省': 'Heilongjiang', '上海市': 'Shanghai', '江苏省': 'Jiangsu',
    '浙江省': 'Zhejiang', '安徽省': 'Anhui', '福建省': 'Fujian', '江西省': 'Jiangxi', '山东省': 'Shandong',
    '河南省': 'Henan', '湖北省': 'Hubei', '湖南省': 'Hunan', '广东省': 'Guangdong', '广西壮族自治区': 'Guangxi',
    '海南省': 'Hainan', '重庆市': 'Chongqing', '四川省': 'Sichuan', '贵州省': 'Guizhou', '云南省': 'Yunnan',
    '西藏自治区': 'Xizang', '陕西省': 'Shaanxi', '甘肃省': 'Gansu', '青海省': 'Qinghai', '宁夏回族自治区': 'Ningxia',
    '新疆维吾尔自治区': 'Xinjiang', '台湾省': 'Taiwan', '香港特别行政区': 'Hong Kong', '澳门特别行政区': 'Macao',
}
PROV_EN_FULL = {
    '内蒙古自治区': 'Inner Mongolia Autonomous Region', '广西壮族自治区': 'Guangxi Zhuang Autonomous Region',
    '西藏自治区': 'Xizang Autonomous Region', '宁夏回族自治区': 'Ningxia Hui Autonomous Region',
    '新疆维吾尔自治区': 'Xinjiang Uygur Autonomous Region', '台湾省': 'Taiwan Province',
    '香港特别行政区': 'Hong Kong SAR', '澳门特别行政区': 'Macao SAR',
}
PROV_JA = {
    '内蒙古自治区': '内モンゴル自治区', '广西壮族自治区': '広西チワン族自治区', '宁夏回族自治区': '寧夏回族自治区',
    '新疆维吾尔自治区': '新疆ウイグル自治区', '香港特别行政区': '香港特別行政区', '澳门特别行政区': 'マカオ特別行政区',
    '内蒙古': '内モンゴル', '澳门': 'マカオ', '广西': '広西',
}

# 市、区县名的英文：去掉类别后缀，拼音连写，再加英文类别词
SUFFIX = [
    ('特别行政区', ' SAR'), ('自治州', ' Autonomous Prefecture'), ('自治县', ' Autonomous County'), ('自治旗', ' Autonomous Banner'),
    ('林区', ' Forestry District'), ('新区', ' New Area'), ('地区', ' Prefecture'), ('盟', ' League'),
    ('市', ''), ('区', ' District'), ('县', ' County'), ('旗', ' Banner'),
]
# 拼音容易读错的地名用字
PY_FIX = {'重庆': 'Chongqing', '长沙': 'Changsha', '长春': 'Changchun', '厦门': 'Xiamen', '蚌埠': 'Bengbu',
          '六安': 'Lu’an', '丽水': 'Lishui', '丽江': 'Lijiang', '乐山': 'Leshan', '番禺': 'Panyu', '朝阳': 'Chaoyang',
          '大连': 'Dalian', '长治': 'Changzhi', '长寿': 'Changshou', '长宁': 'Changning', '长安': 'Chang’an',
          '曲阜': 'Qufu', '莘县': 'Shen', '单县': 'Shan', '洪洞': 'Hongtong', '铅山': 'Yanshan', '汤阴': 'Tangyin',
          '东阿': 'Dong’e', '阿城': 'Acheng', '番禺区': 'Panyu'}


def py_word(s):
    if s in PY_FIX:
        return PY_FIX[s]
    syl = lazy_pinyin(s, style=Style.NORMAL, errors='ignore')
    out = ''
    for i, x in enumerate(syl):
        if i and x[:1] in 'aeo':
            out += '’'
        out += x
    return out[:1].upper() + out[1:]


# 名称里带的民族名（自治州、自治县）只保留地名部分
ETHNIC = re.compile(r'(各族|蒙古族|藏族|回族|维吾尔族|苗族|彝族|壮族|布依族|朝鲜族|满族|侗族|瑶族|白族|土家族|哈尼族|哈萨克族|傣族|黎族|傈僳族|佤族|畲族|高山族|拉祜族|水族|东乡族|纳西族|景颇族|柯尔克孜族|土族|达斡尔族|仫佬族|羌族|布朗族|撒拉族|毛南族|仡佬族|锡伯族|阿昌族|普米族|塔吉克族|怒族|乌孜别克族|俄罗斯族|鄂温克族|德昂族|保安族|裕固族|京族|塔塔尔族|独龙族|鄂伦春族|赫哲族|门巴族|珞巴族|基诺族)+$')


def place_en(name):
    for zh, en in SUFFIX:
        if name.endswith(zh) and len(name) > len(zh):
            base = name[:-len(zh)]
            if zh in ('自治州', '自治县', '自治旗'):
                base = ETHNIC.sub('', base) or base
            if len(base) == 1:  # “X县”“X区”一字地名：拼音保留全名
                return py_word(base) + en
            return py_word(base) + en
    return py_word(name)


def intl_names():
    countries = json.load(open(os.path.join(STATIC, 'countries.json'), encoding='utf-8'))
    codes = sorted({c['a2'] for c in countries if c.get('a2')})
    js = ("const c=%s;const o={};for(const l of ['en','ja']){const d=new Intl.DisplayNames([l],{type:'region'});"
          "o[l]={};for(const x of c){try{o[l][x]=d.of(x)}catch(e){}}}console.log(JSON.stringify(o))") % json.dumps(codes)
    return countries, json.loads(subprocess.check_output(['node', '-e', js]))


def main():
    countries, intl = intl_names()
    regions = json.load(open(os.path.join(STATIC, 'regions.json'), encoding='utf-8'))
    out = {'zh-Hant': {}, 'en': {}, 'ja': {}}

    for c in countries:
        n = c['n']
        out['zh-Hant'][n] = hant(n)
        if c.get('a2'):
            out['en'][n] = intl['en'].get(c['a2']) or c.get('en') or n
            out['ja'][n] = intl['ja'].get(c['a2']) or n
        elif n in EXTRA:
            out['en'][n], out['ja'][n] = EXTRA[n]
    for n, (e, j, h) in CONT.items():
        out['en'][n], out['ja'][n], out['zh-Hant'][n] = e, j, h
    for loc in out:
        out[loc].update(FIXED[loc])

    for prov, cities in regions.items():
        short = re.sub(r'(壮族|回族|维吾尔)?(自治区|特别行政区|省|市)$', '', prov)
        en_short = PROV_EN.get(prov, py_word(short))
        for name, en_name, ja_name in ((prov, PROV_EN_FULL.get(prov, en_short), PROV_JA.get(prov, jp(prov))),
                                       (short, en_short, PROV_JA.get(short, jp(short)))):
            out['zh-Hant'].setdefault(name, hant(name))
            out['en'].setdefault(name, en_name)
            out['ja'].setdefault(name, ja_name)
        for city, dists in cities.items():
            names = ([city] if city else []) + list(dists)
            for nm in names:
                out['zh-Hant'].setdefault(nm, hant(nm))
                out['en'].setdefault(nm, place_en(nm))
                out['ja'].setdefault(nm, jp(nm))

    for loc, m in out.items():
        m = {k: v for k, v in m.items() if v and v != k}
        m['_note'] = '由 docs/tools/i18n_places.py 生成，勿手改'
        path = os.path.join(STATIC, 'i18n-places-%s.json' % loc)
        json.dump(dict(sorted(m.items())), open(path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        print(loc, len(m), os.path.getsize(path) // 1024, 'KB')


if __name__ == '__main__':
    main()
