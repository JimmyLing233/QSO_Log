"""服务器端的界面语言：接口错误等由服务器生成的文字，按请求的界面语言翻译。

和网页共用翻译文件 app/static/i18n-<locale>.json（键是简体原文，值是译文），回退链与
app/static/i18n.js 一致。语言由请求头 X-QSO-Lang 给出（网页每个请求都带），没有或不认识时
用简体原文。只用标准库。
"""
import json
import os
import re
import threading

SOURCE = 'zh-Hans-CN'
CHAIN = {'zh-Hant-HK': ['zh-Hant-HK', 'zh-Hant-TW'], 'zh-Hant-TW': ['zh-Hant-TW'],
         'en-GB': ['en-GB', 'en'], 'en': ['en'], 'ja': ['ja']}
STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static')
CJK = re.compile(r'[一-鿿]')

_cache = {}
_lock = threading.Lock()


def _catalog(loc):
    path = os.path.join(STATIC, 'i18n-%s.json' % loc)
    try:
        mtime = os.path.getmtime(path)
    except OSError:
        return {}
    with _lock:
        hit = _cache.get(loc)
        if hit and hit[0] == mtime:
            return hit[1]
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except (OSError, ValueError):
        data = {}
    with _lock:
        _cache[loc] = (mtime, data)
    return data


def norm(lang):
    """请求头里的语言 → 认识的界面语言；不认识返回简体。"""
    lang = (lang or '').strip()
    return lang if lang in CHAIN else SOURCE


def lookup(src, lang):
    """简体原文 → 当前语言的译文；没有译文返回 None。"""
    for loc in CHAIN.get(norm(lang), []):
        v = _catalog(loc).get(src)
        if isinstance(v, dict):
            v = v.get('other')
        if isinstance(v, str):
            return v
    return None


def fill(tpl, vars):
    if not vars:
        return tpl
    return re.sub(r'\{(\w+)\}', lambda m: str(vars[m.group(1)]) if m.group(1) in vars and vars[m.group(1)] is not None else m.group(0), tpl)


class Msg(str):
    """带模板的文字：值是填好的简体文字（照常当字符串用、写日志），另记着模板和占位的值，
    到了要回给网页时由 tr() 按请求语言重新翻译。各模块抛给用户看的异常把文字包成 Msg 再抛出。"""
    def __new__(cls, tpl, **vars):
        s = str.__new__(cls, fill(tpl, vars))
        s.tpl, s.vars = tpl, vars
        return s


def msg_of(e):
    """异常 → 它带的 Msg（没有时退回 str(e)）。"""
    a = e.args[0] if getattr(e, 'args', None) else None
    return a if isinstance(a, Msg) else str(e)


def tr(src, lang, vars=None):
    """翻译并填入占位。src 可以是 Msg；占位的值是简体原文（例如字段名“频率”）、Msg 或带 Msg 的异常时也一并翻译。"""
    if isinstance(src, Msg):
        vars = dict(src.vars, **(vars or {}))
        src = src.tpl
    lang = norm(lang)

    def val(v):
        if isinstance(v, BaseException):
            v = msg_of(v)
        if isinstance(v, Msg):
            return tr(v, lang)
        if lang != SOURCE and isinstance(v, str) and CJK.search(v):
            return lookup(v, lang) or v
        return v
    vars = {k: val(v) for k, v in (vars or {}).items()}
    out = src if lang == SOURCE else (lookup(src, lang) or src)
    return fill(out, vars)


def T_(s):
    """标记：这段简体文字要进翻译表（docs/tools/i18n_extract.js 收集），由网页按 _() 显示。"""
    return s
