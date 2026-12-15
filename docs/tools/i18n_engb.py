#!/usr/bin/env python3
"""由 docs/i18n/en.json（美式拼写）生成 en-GB 差异层 docs/i18n/en-GB.json。

只改界面上看得到的文字：HTML 标签外的文本，以及标签里 title / aria-label /
placeholder / alt 的值；class、data-*、URL 等不动。只收录与 en 不同的条目。
docs/i18n/en-GB.manual.json 里的条目最后覆盖（人工修正用）。

用法：python3 docs/tools/i18n_engb.py
"""
import json
import os
import re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'i18n')

# 美式 → 英式（按词干，保留大小写）
STEMS = [
    ('license', 'licence', True),       # 名词；动词 licensed / licensing 不改
    ('color', 'colour', False),
    ('center', 'centre', False),
    ('gray', 'grey', False),
    ('favorite', 'favourite', False),
    ('aluminum', 'aluminium', False),
    ('analyzer', 'analyser', False),
    ('canceled', 'cancelled', False),
    ('canceling', 'cancelling', False),
    ('meters', 'metres', False),
    ('centimeters', 'centimetres', False),
    ('kilometers', 'kilometres', False),
    ('organization', 'organisation', False),
    ('organized', 'organised', False),
    ('recognize', 'recognise', False),
    ('recognized', 'recognised', False),
    ('recognizes', 'recognises', False),
    ('recognizable', 'recognisable', False),
    ('normalize', 'normalise', False),
    ('normalizes', 'normalises', False),
    ('authorize', 'authorise', False),
    ('authorized', 'authorised', False),
    ('authorizes', 'authorises', False),
    ('authorization', 'authorisation', False),
    ('customize', 'customise', False),
    ('summarize', 'summarise', False),
    ('minimize', 'minimise', False),
    ('maximize', 'maximise', False),
    ('optimize', 'optimise', False),
    ('prioritize', 'prioritise', False),
    ('dialog', 'dialogue', False),
    ('program', 'programme', False),
]
# 不改的整词（专有名词、搜索关键词、计量器具）
KEEP = re.compile(r'grayline|greyline|S-meter|SWR meter|meter\b|programs?\b', re.I)


def case_like(src, word):
    if src.isupper():
        return word.upper()
    if src[:1].isupper():
        return word[:1].upper() + word[1:]
    return word


# 原样保留的专有名称与协议字段
PROTECT = ['Authorization', 'Prediction Center', 'grayline', 'greyline', 'gray-', 'S-meter', 'SWR meter']


def convert_text(s):
    keep = {}
    for i, w in enumerate(PROTECT):
        if w in s:
            tok = '\x00%d\x00' % i
            keep[tok] = w
            s = s.replace(w, tok)
    out = s
    for us, gb, noun_only in STEMS:
        if us in ('program',):
            continue  # program 在计算机语境里英式也写 program
        pat = re.compile(r'\b' + us + r'(s?)\b', re.I)

        def rep(m):
            # 保护白名单
            ctx = out[max(0, m.start() - 4):m.end() + 6]
            if KEEP.search(ctx) and us in ('gray', 'meters'):
                return m.group(0)
            return case_like(m.group(0), gb) + m.group(1)
        out = pat.sub(rep, out)
    for tok, w in keep.items():
        out = out.replace(tok, w)
    return out


ATTR = re.compile(r'\b(title|aria-label|placeholder|alt)="([^"]*)"')


def convert(s):
    parts = re.split(r'(<[^>]*>)', s)
    res = []
    for p in parts:
        if p.startswith('<') and p.endswith('>'):
            res.append(ATTR.sub(lambda m: m.group(1) + '="' + convert_text(m.group(2)) + '"', p))
        else:
            # 未闭合的标签片段（字符串在标签中间断开）：只改属性值
            if '="' in p or p.endswith('="') or re.search(r'\bclass=|data-', p):
                res.append(ATTR.sub(lambda m: m.group(1) + '="' + convert_text(m.group(2)) + '"', p))
            else:
                res.append(convert_text(p))
    return ''.join(res)


def main():
    en = json.load(open(os.path.join(ROOT, 'en.json'), encoding='utf-8'))
    gb = {}
    for k, v in en.items():
        if isinstance(v, dict):
            nv = {f: convert(x) for f, x in v.items()}
        else:
            nv = convert(v)
        if nv != v:
            gb[k] = nv
    man = os.path.join(ROOT, 'en-GB.manual.json')
    if os.path.exists(man):
        gb.update(json.load(open(man, encoding='utf-8')))
    json.dump(dict(sorted(gb.items())), open(os.path.join(ROOT, 'en-GB.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print('en-GB 差异', len(gb), '条')


if __name__ == '__main__':
    main()
