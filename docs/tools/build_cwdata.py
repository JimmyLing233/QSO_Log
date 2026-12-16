#!/usr/bin/env python3
"""生成 CW 辅助识别（中文拼音报文、日文和文、四位中文电码）用的数据。打包时运行一次，运行时不联网。

用法：
  python3 docs/tools/build_cwdata.py Unihan.zip [pinyin.txt jieba_dict.txt]

  Unihan.zip      https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip（Unicode License v3）
  pinyin.txt      https://github.com/mozillazg/phrase-pinyin-data 的 pinyin.txt（MIT；不要用合并了 CC-CEDICT 的 large_pinyin.txt）
  jieba_dict.txt  https://github.com/fxsjy/jieba 的 jieba/dict.txt（MIT），只用词和词频

输出（都放在 app/static/ 根下，服务器自动提供、自动压缩）：
  cw_ctc.json  四位中文电码（大陆标准电码本，kMainlandTelegraph）→ 汉字
  cw_ctct.json 四位中文电码（中国港澳台地区通用的繁体电码本，kTaiwanTelegraph）→ 繁体字；
               另附 _s：繁体字 → 简体字（按前后字搭配挑字时查简体词典用）
  cw_hant.json 拼音报文转出的汉字改用繁体显示时的对照：c 单字（简 → 繁），w 词（字字对照不对的词）。
               只做字形转换（OpenCC s2t，臺 → 台），不换用词；需要 pip install opencc，没有时跳过
  cwpy.js      汉语拼音音节表：每个音节可用的声调（页面一打开就有，几 KB）
  cw_py.json   拼音 → 汉字：常用单字（按音节和声调）与常用词（按无调音节）及词频等级，进入拼音时才下载
  cw_wb.json   和文：业余无线电常用的日文词（片假名）与例句，用来按上下文纠错，进入和文时才下载

音节表只收常用字的读音，罕见读音不算，拼错的音节更容易被发现。
"""
import json
import math
import os
import re
import sys
import unicodedata
import zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
STATIC = os.path.join(ROOT, 'app', 'static')
NOTICE = ('Unicode Unihan Database (Unihan_OtherMappings.txt, Unihan_Readings.txt). '
          'Copyright (c) 1991-2026 Unicode, Inc. Distributed under the Unicode License v3: '
          'https://www.unicode.org/license.txt')
NOTICE_PY = (NOTICE + ' -- Phrase readings: phrase-pinyin-data (pinyin.txt), Copyright (c) 2017 mozillazg, MIT License. '
             '-- Word frequencies: jieba (dict.txt), Copyright (c) 2013 Sun Junyi, MIT License. '
             'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated '
             'documentation files, to deal in the Software without restriction, subject to the above copyright notices '
             'and this permission notice being included in all copies or substantial portions of the Software. '
             'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.')
TONE = {'̄': 1, '́': 2, '̌': 3, '̀': 4}
WORDS_MAX = 36000          # 常用词条数（按 jieba 词频取前这么多）
CHARS_PER_SYL = 40         # 每个“音节 + 声调”最多列多少个字

# ---- 中文业余无线电常用词：通用词频表里没有或很靠后，按常用词（等级 8）补进拼音词典。本项目自编，MIT
ZH_HAM = '''通联 联络 呼号 电台 天线 信号 业余 无线电 业余无线电 卡片 卡片局 偶极 八木 垂直 短波 超短波 中继 中继台 衰落 传播 抄收 发报 收报 报文 电码
拼音 汉字 功率 便携 守听 频率 波段 频段 驻波 馈线 电键 手键 自动键 收信机 发信机 收发信机 信号报告 通联卡 确认 慢发 快发 重复 再见 七三 八八
你好 谢谢 再联络 下次 位置 名字 天气 气温 晴朗 多云 下雨 刮风 设备 操作 操作员 执照 考试 爱好者 协会 竞赛 比赛 活动 远征 岛屿 山顶 野外'''

# ---- 和文：业余无线电通联里常见的日文（片假名，小写假名按和文电码的习惯写成大写）。本项目自编，MIT
WB_WORDS = '''
コチラ コチラハ ソチラ ソチラノ ワタシ ボク ナマエ デス マス デシタ マシタ ハ ノ ガ ヲ ニ ヘ ト モ デ カラ マデ ヨリ ネ ヨ
オハヨウ コンニチハ コンバンハ ハジメマシテ ヨロシク ヨロシクオネガイシマス オネガイシマス アリガトウ アリガトウゴザイマス ドウモ
サヨウナラ マタ マタネ ゴキゲンヨウ オヤスミ オツカレサマ ゴクロウサマ オメデトウ スミマセン ハイ イイエ ソウデス ワカリマシタ
シグナル リポート レポート ヨク ヨミマス ヨメマス キコエマス ハツキリ ヨワイ ツヨイ ノイズ フエージング コンデイシヨン
リグ アンテナ ダイポール ヤギ バーチカル ループ タワー デンリヨク ワツト ジユシン ソウシン シユウハスウ バンド
テンキ ハレ クモリ アメ ユキ カゼ サムイ アツイ アタタカイ スズシイ キオン ド
ジタク イドウ ポータブル ヤマ ウミ カワ シ ク マチ ムラ ケン フ ト ドウ
ゲンキ タノシイ ウレシイ ハジメテ ヒサシブリ コンテスト ナンバー カード ビユーロー ダイレクト オクリマス オクリマシタ クダサイ
モウイチド リピート ドウゾ オワリ ラタ ホレ ジカン キヨウ アシタ キノウ イマ ゴゴ ゴゼン ヨル アサ ヒル
ナニ ドコ ダレ イクツ サイ シゴト カイシヤ ガツコウ ガクセイ ムセン アマチユア ハム キヨク カイキヨク シケン メンキヨ
クラブ ナカマ トモダチ カゾク ツマ オツト コドモ ムスコ ムスメ キヨウワ キオツケテ ゴアンゼン
ホツカイドウ アオモリ イワテ ミヤギ アキタ ヤマガタ フクシマ イバラキ トチギ グンマ サイタマ チバ トウキヨウ カナガワ
ニイガタ トヤマ イシカワ フクイ ヤマナシ ナガノ ギフ シズオカ アイチ ミエ シガ キヨウト オオサカ ヒヨウゴ ナラ ワカヤマ
トツトリ シマネ オカヤマ ヒロシマ ヤマグチ トクシマ カガワ エヒメ コウチ フクオカ サガ ナガサキ クマモト オオイタ
ミヤザキ カゴシマ オキナワ ヨコハマ ナゴヤ サツポロ センダイ コウベ
サトウ スズキ タカハシ タナカ ワタナベ イトウ ヤマモト ナカムラ コバヤシ カトウ ヨシダ ヤマダ ササキ マツモト イノウエ
キムラ ハヤシ シミズ ヤマザキ モリ アベ イケダ ハシモト ヤマシタ ナカジマ マエダ フジタ オガワ ゴトウ オカダ ハセガワ
ムラカミ コンドウ イシイ サイトウ サカモト エンドウ アオキ フジイ ニシムラ フクダ オオタ ミウラ フジワラ オカモト マツダ
タロウ ジロウ ヒロシ タカシ アキラ マコト ケンジ ユウジ ヨウコ ケイコ ハナコ
'''
WB_SENT = '''
コチラハ ヤマダ デス
ナマエハ サトウ デス
ヨロシク オネガイシマス
アリガトウ ゴザイマス
シグナルハ ヨク キコエマス
リポートハ ゴーゴーキユウ デス
QTHハ トウキヨウ デス
テンキハ ハレ デス キオンハ ニジユウ ド デス
リグハ ワツト デス アンテナハ ダイポール デス
カードハ ビユーロー デ オクリマス
マタ ヨロシク サヨウナラ
コンバンハ ハジメマシテ
オハヨウ ゴザイマス
ヒサシブリ デス オゲンキ デスカ
モウイチド オネガイシマス
ソチラノ ナマエハ ナン デスカ
キヨウハ サムイ デス
アメ デス カゼガ ツヨイ デス
ジタクカラ デス
ヤマノ ウエカラ ポータブル デス
コンテストノ ナンバーハ ゴーゴーキユウ デス
ゴアンゼンニ マタネ
オツカレサマ デシタ
ドウモ アリガトウ ゴザイマシタ
'''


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
    d = unicodedata.normalize('NFD', reading.strip())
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


def is_han(s):
    return all('一' <= c <= '鿿' for c in s)


def build_unihan(z):
    other = read(z, 'Unihan_OtherMappings.txt')
    rd = read(z, 'Unihan_Readings.txt')
    var = read(z, 'Unihan_Variants.txt')
    # 繁体字（有不同于自身的简体对应字）不进拼音候选：收报出简体
    trad = {ch for ch, v in var.get('kSimplifiedVariant', {}).items() if any(chr(int(x[2:], 16)) != ch for x in v.split())}
    tele = other.get('kMainlandTelegraph', {})
    ctc = {}
    for ch, code in tele.items():
        for c in code.split():
            ctc.setdefault(c, ch)
    # 港澳台通用的繁体电码本：同一个码有几个字时取繁体本字（没有简体对应的那个）
    ctct = {}
    for ch, code in sorted(other.get('kTaiwanTelegraph', {}).items(), key=lambda x: (x[0] in trad) is False):
        for c in code.split():
            ctct.setdefault(c, ch)
    simp = {}
    for ch in set(ctct.values()):
        v = var.get('kSimplifiedVariant', {}).get(ch)
        if v:
            sc = chr(int(v.split()[0][2:], 16))
            if sc != ch:
                simp[ch] = sc
    common = set(tele) | set(rd.get('kHanyuPinlu', {}))
    tones = {}
    reads = {}       # 字 -> [(音节, 声调, 词频)]，词频高的在前
    for ch in common:
        r = []
        for item in rd.get('kHanyuPinlu', {}).get(ch, '').split():
            m = re.match(r'(.+)\((\d+)\)', item)
            if m:
                s, t = syl(m.group(1))
                if s:
                    r.append((s, t, int(m.group(2))))
        for item in rd.get('kMandarin', {}).get(ch, '').split():
            s, t = syl(item)
            if s and not any(x[0] == s and x[1] == t for x in r):
                r.append((s, t, 0))
        r = [x for x in r if x[0] != 'r']   # 儿化的“r”不是独立音节
        r.sort(key=lambda x: -x[2])
        if r and ch not in trad:
            reads[ch] = r
        for s, t, _ in r:
            tones.setdefault(s, set()).add(t)
    return ctc, tones, reads, ctct, simp


def write_py_table(tones):
    table = ' '.join(s + str(sum(1 << t for t in sorted(ts))) for s, ts in sorted(tones.items()))
    js = ('/* 汉语拼音音节表（由 docs/tools/build_cwdata.py 从 Unicode Unihan 生成，请勿手改）。\n'
          ' * 每项“音节 + 数字”，数字是可用声调的位图：1 轻声、2 一声、4 二声、8 三声、16 四声。\n'
          ' * ' + NOTICE + ' */\n'
          '(function (root) { root.QSOPinyinTable = ' + json.dumps(table) + '; })'
          "(typeof window !== 'undefined' ? window : globalThis);\n")
    with open(os.path.join(STATIC, 'cwpy.js'), 'w', encoding='utf-8') as f:
        f.write(js)


def build_py(reads, tones, phrase_path, jieba_path):
    # 词频：jieba
    freq = {}
    with open(jieba_path, encoding='utf-8') as f:
        for line in f:
            p = line.split()
            if len(p) >= 2 and is_han(p[0]):
                freq[p[0]] = int(p[1])
    # 多音词的正确读音：phrase-pinyin-data（只收按单字默认读音会读错的词）
    phrase = {}
    with open(phrase_path, encoding='utf-8') as f:
        for line in f:
            line = line.split('#', 1)[0].strip()
            if ':' not in line:
                continue
            w, py = line.split(':', 1)
            w = w.strip()
            sy = [syl(x) for x in py.split()]
            if is_han(w) and len(sy) == len(w) and all(s for s, _ in sy):
                phrase.setdefault(w, sy)
    # 单字：按“音节 + 声调”列出，按该读音的词频（kHanyuPinlu）或字频排序
    chars = {}
    for ch, r in reads.items():
        cf = freq.get(ch, 0)
        for i, (s, t, n) in enumerate(r):
            score = n * 50 if n else cf * (1.0 if i == 0 else 0.05)
            chars.setdefault(s, []).append((score, ch, t))
    c_out = {}
    for s, lst in chars.items():
        lst.sort(key=lambda x: -x[0])
        seen = set()
        out = []
        for score, ch, t in lst:
            if (ch, t) in seen or score <= 0 and len(out) >= 8:
                continue
            seen.add((ch, t))
            out.append(ch + str(t))
            if len(out) >= CHARS_PER_SYL * 2:
                break
        c_out[s] = ''.join(out)
    # 词：jieba 前 WORDS_MAX 个 2–4 字词，读音按多音词表，否则逐字取最常用读音
    words = sorted((w for w in freq if 2 <= len(w) <= 4), key=lambda w: -freq[w])
    w_out = {}
    n = 0
    for w in words:
        if n >= WORDS_MAX:
            break
        sy = phrase.get(w) or [reads[c][0][:2] if c in reads else (None, None) for c in w]
        if not all(s for s, _ in sy):
            continue
        key = ' '.join(s for s, _ in sy)
        lvl = max(0, min(9, int(round(math.log10(max(1, freq[w])) * 2))))   # 词频等级 0–9（半个数量级一级）
        w_out.setdefault(key, []).append(w + ''.join(str(t) for _, t in sy) + str(lvl))
        n += 1
    for w in ZH_HAM.split():
        sy = phrase.get(w) or [reads[c][0][:2] if c in reads else (None, None) for c in w]
        if not all(s for s, _ in sy) or len(w) > 4:
            continue
        key = ' '.join(s for s, _ in sy)
        ent = w + ''.join(str(t) for _, t in sy) + '8'
        lst = [e for e in w_out.get(key, []) if not e.startswith(w)]
        w_out[key] = [ent] + lst
    out = {'_notice': NOTICE_PY, 'c': c_out, 'w': {k: ','.join(v) for k, v in w_out.items()}}
    with open(os.path.join(STATIC, 'cw_py.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    return n


def build_wb():
    words = WB_WORDS.split()
    sent = [s.strip() for s in WB_SENT.strip().splitlines() if s.strip()]
    out = {'_notice': 'QSO Log, MIT License. Japanese amateur-radio vocabulary written for this project.',
           'w': sorted(set(words)), 's': sent}
    with open(os.path.join(STATIC, 'cw_wb.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    return len(out['w'])


def main():
    if len(sys.argv) not in (2, 4):
        sys.exit(__doc__)
    z = zipfile.ZipFile(sys.argv[1])
    ctc, tones, reads, ctct, simp = build_unihan(z)
    ctc_out = {'_notice': NOTICE}
    ctc_out.update(dict(sorted(ctc.items())))
    with open(os.path.join(STATIC, 'cw_ctc.json'), 'w', encoding='utf-8') as f:
        json.dump(ctc_out, f, ensure_ascii=False, separators=(',', ':'))
    ctct_out = {'_notice': NOTICE.replace('Unihan_Readings.txt', 'Unihan_Variants.txt'), '_s': dict(sorted(simp.items()))}
    ctct_out.update(dict(sorted(ctct.items())))
    with open(os.path.join(STATIC, 'cw_ctct.json'), 'w', encoding='utf-8') as f:
        json.dump(ctct_out, f, ensure_ascii=False, separators=(',', ':'))
    print('繁体电码', len(ctct), '字')
    write_py_table(tones)
    print('电码', len(ctc), '字；音节', len(tones), '个；音节+声调', sum(len(v - {0}) for v in tones.values()), '个')
    if len(sys.argv) == 4:
        n = build_py(reads, tones, sys.argv[2], sys.argv[3])
        print('拼音词', n, '条')
    print('和文词', build_wb(), '个')
    n = build_hant()
    if n:
        print('繁体对照', n[0], '字，', n[1], '词')


def build_hant():
    """拼音报文转出的汉字改用繁体显示时的对照表（只换字形）。"""
    try:
        import opencc
    except ImportError:
        print('没有安装 opencc，跳过 cw_hant.json')
        return None
    path = os.path.join(STATIC, 'cw_py.json')
    if not os.path.exists(path):
        return None
    py = json.load(open(path, encoding='utf-8'))
    cv = opencc.OpenCC('s2t')
    t = lambda x: cv.convert(x).replace('臺', '台')  # noqa: E731
    chars = set(re.sub(r'[0-9]', '', ''.join(py['c'].values())))
    words = set()
    for v in py['w'].values():
        words.update(re.findall(r'[\u4e00-\u9fff]{2,}', v))
    cmap = {c: t(c) for c in sorted(chars) if t(c) != c}
    wmap = {}
    for w in sorted(words):
        tw = t(w)
        if tw != ''.join(cmap.get(c, c) for c in w):
            wmap[w] = tw
    out = {'_notice': 'Traditional forms by OpenCC (s2t), Copyright (c) 2010-2026 OpenCC contributors, Apache License 2.0.', 'c': cmap, 'w': wmap}
    with open(os.path.join(STATIC, 'cw_hant.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    return len(cmap), len(wmap)


if __name__ == '__main__':
    main()
