#!/usr/bin/env python3
"""从 Unicode Unihan 数据库生成 CW 辅助识别用的数据（打包时运行一次，运行时不联网）。

用法：python3 docs/tools/build_cwdata.py Unihan.zip
  Unihan.zip 从 https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip 下载。

输出：
  app/static/cw_ctc.json   四位中文电码（大陆标准电码本，kMainlandTelegraph）→ 汉字，进“电码”模式时才下载
  app/static/cwpy.js       汉语拼音音节表：每个音节可用的声调（1–4 声，0 为轻声），cwlang.js 用来校验拼音

音节表只收常用字的读音（有大陆电码或 kHanyuPinlu 词频的字），罕见读音不算，这样拼错的音节更容易被发现。
数据许可：Unicode License v3（见输出文件里的说明）。
"""
import json
import os
import re
import sys
import unicodedata
import zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
NOTICE = ('Unicode Unihan Database (Unihan_OtherMappings.txt, Unihan_Readings.txt). '
          'Copyright (c) 1991-2026 Unicode, Inc. Distributed under the Unicode License v3: '
          'https://www.unicode.org/license.txt')

TONE = {'̄': 1, '́': 2, '̌': 3, '̀': 4}


def read(z, name):
    out = {}
    with z.open(name) as f:
        for line in f.read().decode('utf-8').splitlines():
            if not line or line.startswith('#'):
                continue
            cp, field, val = line.split('\t', 2)
            out.setdefault(field, {})[chr(int(cp[2:], 16))] = val
    return out


def syl(reading):
    """'lǜ' -> ('lv', 4)；无调号为轻声 0"""
    d = unicodedata.normalize('NFD', reading)
    tone = 0
    base = ''
    for ch in d:
        if ch in TONE:
            tone = TONE[ch]
        elif ch == '̈':          # ü 的两点
            base += ':'
        else:
            base += ch
    base = base.replace('u:', 'v').lower()
    return (base, tone) if re.fullmatch(r'[a-z]+', base) else (None, None)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    z = zipfile.ZipFile(sys.argv[1])
    other = read(z, 'Unihan_OtherMappings.txt')
    rd = read(z, 'Unihan_Readings.txt')
    tele = other.get('kMainlandTelegraph', {})
    ctc = {}
    for ch, code in tele.items():
        for c in code.split():
            ctc.setdefault(c, ch)
    common = set(tele) | set(rd.get('kHanyuPinlu', {}))
    tones = {}
    for ch in common:
        reads = rd.get('kMandarin', {}).get(ch, '').split()
        reads += [re.sub(r'\(.*', '', r) for r in rd.get('kHanyuPinlu', {}).get(ch, '').split()]
        for r in reads:
            s, t = syl(r)
            if s and s != 'r':   # 儿化的“r”不是独立音节
                tones.setdefault(s, set()).add(t)
    ctc_out = {'_notice': NOTICE}
    ctc_out.update(dict(sorted(ctc.items())))
    with open(os.path.join(ROOT, 'app', 'static', 'cw_ctc.json'), 'w', encoding='utf-8') as f:
        json.dump(ctc_out, f, ensure_ascii=False, separators=(',', ':'))
    # 音节 + 声调位图（bit0 轻声，bit1–4 一至四声），按音节排序，紧凑写法：音节后跟一个数字
    table = ' '.join(s + str(sum(1 << t for t in sorted(ts))) for s, ts in sorted(tones.items()))
    js = ('/* 汉语拼音音节表（由 docs/tools/build_cwdata.py 从 Unicode Unihan 生成，请勿手改）。\n'
          ' * 每项“音节 + 数字”，数字是可用声调的位图：1 轻声、2 一声、4 二声、8 三声、16 四声。\n'
          ' * ' + NOTICE + ' */\n'
          '(function (root) { root.QSOPinyinTable = ' + json.dumps(table) + '; })'
          "(typeof window !== 'undefined' ? window : globalThis);\n")
    with open(os.path.join(ROOT, 'app', 'static', 'cwpy.js'), 'w', encoding='utf-8') as f:
        f.write(js)
    print('电码', len(ctc), '字；音节', len(tones), '个；音节+声调', sum(len(v - {0}) for v in tones.values()), '个')


if __name__ == '__main__':
    main()
