/* QSO Log 界面多语言（不依赖框架，浏览器和 Node 测试都能用；浏览器里是 window.QSOI18n，并提供全局 _()）。
 *
 * 源语言是简体中文：代码里写 _('简体原文')，翻译文件是“简体原文 → 译文”。找不到译文时沿回退链找，最后才显示简体原文
 * （开发时记在 QSOI18n.missing 里，测试保证三套资源齐全，正常不会走到这一步）。
 *
 * 界面语言（locale）：
 *   zh-Hans-CN 简体中文（源语言，没有翻译文件）
 *   zh-Hant-TW 繁体中文（中国台湾）——全量
 *   zh-Hant-HK 繁体中文（中国香港）——只写和 zh-Hant-TW 不同的条目，其余回退到 zh-Hant-TW
 *   en         英语——全量；en-GB 只写拼写差异（colour、licence…），其余回退到 en。菜单里只有一个 English，按浏览器地区选拼写
 *   ja         日语——全量
 * 浏览器语言 → 界面语言：zh-HK、zh-MO → zh-Hant-HK；zh-TW、泛用 zh-Hant → zh-Hant-TW；其他 zh → 简体；
 *   ja → 日语；en-GB / en-AU / en-NZ / en-IE / en-IN / en-ZA → en-GB；其他 en → en；都不是时用 en。
 *
 * 翻译文件：/static/i18n-<locale>.json（扁平放在 static 根下；用到哪个才下载，Service Worker 运行时缓存）。
 *   值可以是字符串，也可以是复数形式 { "one": "1 QSO", "other": "{n} QSOs" }（按 vars.n 选）。
 *   占位符写作 {name}，由 vars 提供；译文里占位符的名字、个数必须和原文一致（tests/test_i18n.js 检查）。 */
(function (root) {
  'use strict';
  var SOURCE = 'zh-Hans-CN';
  var LOCALES = [
    { id: 'zh-Hans-CN', name: '简体中文', lang: 'zh-Hans-CN' },
    { id: 'zh-Hant-TW', name: '繁體中文（中國台灣）', lang: 'zh-Hant-TW' },
    { id: 'zh-Hant-HK', name: '繁體中文（中國香港）', lang: 'zh-Hant-HK' },
    { id: 'en', name: 'English', lang: 'en' },
    { id: 'en-GB', name: 'English', lang: 'en-GB', menu: false },   // 不单列在菜单里：选 English 时按浏览器地区用英式或美式拼写
    { id: 'ja', name: '日本語', lang: 'ja' }
  ];
  var CHAIN = { 'zh-Hant-HK': ['zh-Hant-HK', 'zh-Hant-TW'], 'zh-Hant-TW': ['zh-Hant-TW'], 'en-GB': ['en-GB', 'en'], en: ['en'], ja: ['ja'] };
  // 地名显示表（i18n-places-<x>.json，由 docs/tools/i18n_places.py 生成）：记录里存简体地名，显示时换写法
  var PLACES = { 'zh-Hant-TW': 'zh-Hant', 'zh-Hant-HK': 'zh-Hant', en: 'en', 'en-GB': 'en', ja: 'ja' };

  // qps：测试用的伪语言，不在菜单里。每条经过 _() 的文字都套上 ⟦ ⟧，页面上没套住的中文就是漏翻的
  function known(id) { return id === 'qps' || LOCALES.some(function (l) { return l.id === id; }); }
  // 浏览器给的语言列表 → 界面语言
  function detect(langs) {
    langs = langs || [];
    for (var i = 0; i < langs.length; i++) {
      var l = String(langs[i] || '').toLowerCase();
      if (!l) continue;
      if (/^zh-(hant-)?(hk|mo)\b/.test(l)) return 'zh-Hant-HK';
      if (/^zh-(hant-)?tw\b/.test(l) || /^zh-hant\b/.test(l)) return 'zh-Hant-TW';
      if (/^zh\b/.test(l)) return SOURCE;
      if (/^ja\b/.test(l)) return 'ja';
      if (/^en-(gb|au|nz|ie|in|za)\b/.test(l)) return 'en-GB';
      if (/^en\b/.test(l)) return 'en';
    }
    return 'en';
  }

  var state = { locale: SOURCE, cats: [], missing: {}, places: {} };

  function pick(v, vars) {
    if (v == null || typeof v === 'string') return v;
    var n = vars && typeof vars.n === 'number' ? vars.n : null, form = 'other';
    if (n !== null) {
      try { form = new Intl.PluralRules(state.locale).select(n); } catch (e) { form = n === 1 ? 'one' : 'other'; }
    }
    return v[form] != null ? v[form] : v.other;
  }
  function fill(s, vars) {
    if (!vars) return s;
    return String(s).replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? String(vars[k]) : m; });
  }
  // 伪语言：带 HTML 的整段，每段标签之间的文字、每个 title / placeholder / aria-label 各自套上 ⟦ ⟧
  function pseudo(s) {
    s = String(s);
    var CJK = /[\u4e00-\u9fff]/;
    if (!/[<>]|="/.test(s)) return '⟦' + s + '⟧';
    return s.replace(/(^|>)([^<]+)(?=<|$)/g, function (m, a, b) {
      if (!CJK.test(b) || /="/.test(b)) return m;
      return a + b.replace(/^(\s*)([\s\S]*?)(\s*)$/, '$1⟦$2⟧$3');
    }).replace(/\b(title|placeholder|aria-label|alt)="([^"]*)"/g, function (m, k, v) { return CJK.test(v) ? k + '="⟦' + v + '⟧"' : m; });
  }
  // 翻译：src 为简体原文
  function t(src, vars) {
    if (state.locale === 'qps') return pseudo(fill(src, vars));
    var out = null;
    for (var i = 0; i < state.cats.length && out == null; i++) out = pick(state.cats[i][src], vars);
    if (out == null) {
      out = src;
      if (state.locale !== SOURCE && src && /[一-鿿]/.test(src)) state.missing[src] = (state.missing[src] || 0) + 1;
    }
    return fill(out, vars);
  }
  function has(src) { return state.locale === 'qps' || state.cats.some(function (c) { return c[src] != null; }); }

  function chainOf(id) { return CHAIN[id] || []; }
  // 设定界面语言；cats 为回退链上各层的翻译表（从具体到一般）。浏览器里用 load()
  function use(id, cats, places) {
    state.locale = known(id) ? id : SOURCE;
    state.cats = cats || [];
    state.missing = {};
    state.places = places || {};
    state.unplaces = null;
  }
  // 地名：整名查表；“北京市 海淀区”这类用空格分开的按段查；查不到原样返回
  // 反查：当前语言的地名 → 简体原名（不分大小写）。ok(原名) 可以限定范围（例如只认国家名）；
  // 同一个译名对应几个原名时取第一个符合的；查不到返回 null
  function unplace(text, ok) {
    var m = state.places, t = String(text == null ? '' : text).trim().toLowerCase();
    if (!t) return null;
    if (!state.unplaces) {
      state.unplaces = {};
      Object.keys(m).forEach(function (k) { if (k.charAt(0) !== '_') { var v = String(m[k]).toLowerCase(); (state.unplaces[v] = state.unplaces[v] || []).push(k); } });
    }
    var list = Object.prototype.hasOwnProperty.call(state.unplaces, t) ? state.unplaces[t] : [];
    for (var i = 0; i < list.length; i++) if (!ok || ok(list[i])) return list[i];
    return null;
  }
  function hasPlaces() { for (var k in state.places) if (k.charAt(0) !== '_') return true; return false; }
  function place(name) {
    if (name == null || name === '') return name == null ? '' : name;
    var s = String(name), m = state.places;
    if (m[s] != null) return m[s];
    if (s.indexOf(' ') < 0) return s;
    return s.split(' ').map(function (x) { return m[x] != null ? m[x] : x; }).join(' ');
  }
  function load(id, fetcher) {
    id = known(id) ? id : SOURCE;
    var ids = chainOf(id);
    fetcher = fetcher || function (x) {
      return fetch('/static/i18n-' + x + '.json', { credentials: 'same-origin' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    };
    var pl = PLACES[id] ? fetcher('places-' + PLACES[id]).catch(function () { return {}; }) : Promise.resolve({});
    return Promise.all(ids.map(function (x) { return fetcher(x).catch(function () { return {}; }); }).concat([pl])).then(function (cats) {
      var places = cats.pop();
      use(id, cats, places);
      return id;
    });
  }

  // ---- 页面：静态 HTML 里的文字（index.html）开机时整体翻一遍；带 data-no-i18n 的子树、用户内容不动
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'data-tip'];
  function applyI18n(rootEl) {
    if (state.locale === SOURCE || !rootEl) return;
    var doc = rootEl.ownerDocument || rootEl;
    var walker = doc.createTreeWalker(rootEl, 4 /* NodeFilter.SHOW_TEXT */, null, false), n, list = [];
    while ((n = walker.nextNode())) list.push(n);
    list.forEach(function (tn) {
      var p = tn.parentNode;
      if (!p || p.closest && p.closest('script, style, textarea, [data-no-i18n]')) return;
      var raw = tn.nodeValue, key = raw.replace(/\s+/g, ' ').trim();
      if (!key || !/[一-鿿]/.test(key) || !has(key)) return;
      var lead = raw.match(/^\s*/)[0], tail = raw.match(/\s*$/)[0];
      tn.nodeValue = lead + t(key) + tail;
    });
    var els = rootEl.querySelectorAll ? rootEl.querySelectorAll('[' + ATTRS.join('],[') + ']') : [];
    Array.prototype.forEach.call(els, function (el) {
      if (el.closest && el.closest('[data-no-i18n]')) return;
      ATTRS.forEach(function (a) { var v = el.getAttribute(a); if (v && /[一-鿿]/.test(v) && has(v.trim())) el.setAttribute(a, t(v.trim())); });
    });
  }
  // <html lang> 与 data-locale（字体、标点按语言切换用）
  function applyRoot(doc) {
    var el = doc.documentElement, info = LOCALES.filter(function (l) { return l.id === state.locale; })[0] || { id: state.locale, lang: 'zh-Hans-CN' };
    el.setAttribute('lang', info.lang);
    el.setAttribute('data-locale', info.id);
    var title = doc.querySelector('title');
    if (title && has(title.textContent.trim())) title.textContent = t(title.textContent.trim());
    var desc = doc.querySelector('meta[name="description"]');
    if (desc && has(desc.getAttribute('content'))) desc.setAttribute('content', t(desc.getAttribute('content')));
  }

  // 保存的选择：'auto'（跟随浏览器）或某个界面语言
  function chosen() {
    try { var v = JSON.parse(localStorage.getItem('qsolog.locale') || 'null'); return v && (v === 'auto' || known(v)) ? v : 'auto'; } catch (e) { return 'auto'; }
  }
  function resolve(choice, langs) {
    if (choice === 'en' || choice === 'en-GB') return detect(langs) === 'en-GB' ? 'en-GB' : 'en';   // English 一个选项，拼写跟浏览器地区
    return choice && choice !== 'auto' && known(choice) ? choice : detect(langs);
  }
  // 开机：定下界面语言、下载翻译表、翻译静态页面；之后才画界面（不会先闪一下中文）
  function boot() {
    var nav = typeof navigator !== 'undefined' ? (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]) : [];
    var id = resolve(chosen(), nav);
    return load(id).then(function () {
      if (typeof document !== 'undefined') { applyRoot(document); applyI18n(document.body); }
      return id;
    }, function () { return SOURCE; });
  }

  var api = { SOURCE: SOURCE, LOCALES: LOCALES, detect: detect, resolve: resolve, chainOf: chainOf, t: t, has: has, place: place, unplace: unplace, hasPlaces: hasPlaces, use: use, load: load, boot: boot,
    applyI18n: applyI18n, applyRoot: applyRoot, chosen: chosen,
    locale: function () { return state.locale; }, missing: function () { return state.missing; } };
  // 浏览器里一加载就开始：定语言、下翻译表、翻静态页面（defer 脚本执行时页面已经解析完）；app.js 等它好了再运行
  if (typeof document !== 'undefined' && typeof fetch === 'function' && typeof Promise === 'function') api.ready = boot();
  root.QSOI18n = api;
  if (!root._) root._ = t;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
