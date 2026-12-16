/* QSO Log CW 语言层：中文拼音报文、日文和文、四位中文电码的辅助识别（不依赖页面）。
 * 放在解码器之后：不改原文行，另出“译文”。每收完一个词，拿解码器给的点划 / 间隔实测长度自己重新断字
 * （和文、报头 ———— 这类码在拉丁码表里没有或会被拆开），再按当前语种转写，并按上下文纠错：
 *   中文：CH（————）后跟 =（—···—）进入拼音，AR / KN / SK 结束（中国无线电协会《CW 发送汉字报文的推荐操作规范》）。
 *         声调数字显示成调号；声学上模棱两可时挑合法的“音节 + 声调”；整句按常用词转成汉字；
 *         括号（—·——·—）里是数字或字母原样；两个斜线之间是示例词（v 代表本字），用来确定是哪个字；
 *         两个斜线连发是斜线本身；·· ·· ·· 是停顿，之后的核对和前面对不上的地方按词典挑更合理的一遍。
 *   日文：DO（—··———）转和文，SN（···—·）转回欧文；按常用词和假名搭配纠错。
 *   四位电码：每组四位数字按大陆标准电码本（或中国港澳台地区通用的繁体电码本，book: 'tw'）转汉字，前后字搭配不通时在声学上相近的组里换。
 *   没有报头但很像中文拼音 / 和文 / 电码时：只出提示，由人决定要不要按它显示（不自动切换）。
 * 词典（cw_py.json、cw_wb.json、cw_ctc.json）由页面按需下载后用 setDict 交进来；没有词典时只做逐字转写。
 * 浏览器里是 window.QSOCWLang；Node 测试直接 require。依赖 dsp.js（码表）、cwgrid.js（网格）、cwpy.js（音节表）。 */
(function (root) {
  'use strict';
  // 界面文字：_('简体原文', { 占位符 })，见 i18n.js
  var _ = function (s, v) { var I = root.QSOI18n; return I ? I.t(s, v) : (v ? String(s).replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; }) : s); };
  var req = typeof require === 'function' ? require : null;
  var G = root.QSOGrid || (req ? (req('./cwgrid.js'), root.QSOGrid) : null);
  if (!root.QSOPinyinTable && req) req('./cwpy.js');
  var D = root.QSODSP || {}, MORSE = D.MORSE || {}, WABUN = D.WABUN || {};
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function keys(o) { return Object.keys(o); }

  // ---- 码表
  // 拉丁（欧文）：报头 CH / DO / SN 也收进来，和普通字符比要多付一点代价（间隔清楚时照样认得出，模棱两可时不乱认）
  var LAT = {}, LAT_RARE = { '<CH>': 1, '<DO>': 1, '<SN>': 1.5, '"': 1, '!': 1, '&': 1, '@': 1, "'": 1, ':': 1, '<BK>': 0.3, '<HH>': 1 };
  keys(MORSE).forEach(function (k) { if (!LAT[MORSE[k]]) LAT[MORSE[k]] = k; });
  LAT['...-.-'] = '<SK>'; LAT['-.--.'] = '<KN>'; LAT['-...-.-'] = '<BK>'; LAT['.-.-.'] = '<AR>'; LAT['-...-'] = '='; LAT['........'] = '<HH>';
  LAT['----'] = '<CH>'; LAT['-..---'] = '<DO>'; LAT['...-.'] = '<SN>';
  // 和文：假名 + 数字（与欧文同码）+ SN
  var WB = {};
  keys(WABUN).forEach(function (k) { WB[WABUN[k]] = k; });
  '0123456789'.split('').forEach(function (d) { if (MORSE[d] && !WB[MORSE[d]]) WB[MORSE[d]] = d; });
  WB['...-.'] = '<SN>'; WB['-..---'] = '<DO>';
  var AB = { lat: { rev: LAT, rare: LAT_RARE, maxLen: 8 }, wb: { rev: WB, rare: { '<SN>': 0.5, '<DO>': 1, 'ヰ': 1, 'ヱ': 1 }, maxLen: 8 } };

  // ---- 拼音音节表：音节 → 可用声调位图（1 轻声、2 一声 … 16 四声）
  var PY = {};
  String(root.QSOPinyinTable || '').split(' ').forEach(function (it) { var m = /^([a-z]+)(\d+)$/.exec(it); if (m) PY[m[1]] = +m[2]; });
  var PY_MAX = 6;
  var MARK = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', v: 'ǖǘǚǜ' };
  // 带调号的写法：a、e 优先；ou 标在 o 上；否则标在最后一个元音上。v 显示为 ü
  function toneMark(s, t) {
    var at = -1;
    if (t >= 1 && t <= 4) {
      if (s.indexOf('a') >= 0) at = s.indexOf('a');
      else if (s.indexOf('e') >= 0) at = s.indexOf('e');
      else if (s.indexOf('ou') >= 0) at = s.indexOf('o');
      else for (var i = s.length - 1; i >= 0; i--) if ('iouv'.indexOf(s.charAt(i)) >= 0) { at = i; break; }
    }
    var out = '';
    for (var k = 0; k < s.length; k++) {
      var c = s.charAt(k);
      out += k === at ? MARK[c].charAt(t - 1) : c === 'v' ? 'ü' : c;
    }
    return out;
  }
  // 一个词切成“音节 + 声调”：最少音节数；声调写了但这个音节没有这个声调，标为可疑。切不开返回 null
  function splitPinyin(w) {
    w = w.toLowerCase().replace(/u:/g, 'v').replace(/ü/g, 'v');
    if (!/^[a-z][a-z0-5']*$/.test(w)) return null;
    var n = w.length, best = new Array(n + 1), i, j;
    best[0] = { c: 0, list: [] };
    for (i = 0; i < n; i++) {
      if (!best[i]) continue;
      if (w.charAt(i) === "'") { if (!best[i + 1] || best[i + 1].c > best[i].c) best[i + 1] = best[i]; continue; }
      for (j = i + 1; j <= Math.min(n, i + PY_MAX); j++) {
        var s = w.slice(i, j);
        if (!/^[a-z]+$/.test(s) || !PY[s]) continue;
        var e = j, t = 0;
        if (e < n && /[0-5]/.test(w.charAt(e))) { t = +w.charAt(e) % 5; e++; }
        var ok = t === 0 || (PY[s] & (1 << t)) !== 0, c = best[i].c + 1 + (ok ? 0 : 0.5);
        if (!best[e] || best[e].c > c) best[e] = { c: c, list: best[i].list.concat([{ s: s, t: t, ok: ok, tone: e > j }]) };
      }
    }
    return best[n] ? best[n].list : null;
  }
  function sylHtml(x) {
    var m = esc(toneMark(x.s, x.t));
    if (!x.ok) return _('<span class="cw-l-bad" title="这个音节没有第 ') + x.t + _(' 声">') + m + '</span>';
    if (x.diff) return '<span class="cw-l-diff" title="' + esc(x.diff) + '">' + m + '</span>';
    return m;
  }
  // 拼音报文里夹着的通联用语（核对时的 R PSE RPT 之类）：原样显示，不当拼音错
  var HAMW = (root.QSOCWFix && root.QSOCWFix.HAM) || {}, ENW = (root.QSOCWFix && root.QSOCWFix.EN) || {}, PLACEW = (root.QSOCWFix && root.QSOCWFix.PLACE) || {};
  var CALL_RE = (root.QSOCWFix && root.QSOCWFix.CALL_RE) || /^[A-Z0-9]{1,3}[0-9][A-Z]{1,4}$/;
  var LIT = { R: 1, RR: 1, PSE: 1, RPT: 1, QSL: 1, K: 1, KN: 1, OK: 1, TU: 1, AGN: 1, HW: 1, NR: 1, QRS: 1, QSB: 1, QRM: 1, UR: 1, RST: 1, HR: 1, NW: 1, DE: 1, CFM: 1, OP: 1, '?': 1 };
  function litTok(tok) { var b = tok.replace(/[?.,]+$/, ''); return !!(LIT[b] || HAMW[b] || /^[0-9?.,]+$/.test(tok)); }

  // 和文：浊点 / 半浊点并到前一个假名上
  function kanaJoin(s) {
    return s.replace(/([カキクケコサシスセソタチツテトハヒフヘホウ])゛/g, function (m, c) { return c === 'ウ' ? 'ヴ' : String.fromCharCode(c.charCodeAt(0) + 1); })
      .replace(/([ハヒフヘホ])゜/g, function (m, c) { return String.fromCharCode(c.charCodeAt(0) + 2); });
  }

  // ---- 词典
  // 拼音：c[音节] = "龙2拢3…"（字 + 声调，常用在前）；w["long dan zi"] = "龙胆紫2339,…"（词 + 各字声调 + 词频等级 0–9）
  function PyDict(raw) {
    this.c = raw.c || {}; this.w = raw.w || {}; this.cc = {}; this.wc = {}; this.pairs = null;
  }
  PyDict.prototype.chars = function (s) {
    var r = this.cc[s];
    if (!r) {
      r = []; var str = this.c[s] || '';
      for (var i = 0; i + 1 < str.length; i += 2) r.push({ ch: str.charAt(i), t: +str.charAt(i + 1), rank: r.length });
      this.cc[s] = r;
    }
    return r;
  };
  PyDict.prototype.words = function (key) {
    var r = this.wc[key];
    if (!r) {
      r = (this.w[key] || '').split(',').filter(Boolean).map(function (e) {
        var n = (e.length - 1) / 2;   // 词长 n、n 个声调、1 位等级
        return { w: e.slice(0, n), t: e.slice(n, 2 * n).split('').map(Number), lv: +e.charAt(e.length - 1) };
      });
      this.wc[key] = r;
    }
    return r;
  };
  // 相邻两字的搭配（四位电码按上下文挑字用）：词里出现过的相邻字对 → 最高词频等级
  PyDict.prototype.pair = function (a, b) {
    if (!this.pairs) {
      var P = this.pairs = {}, W = this.w;
      keys(W).forEach(function (k) {
        W[k].split(',').forEach(function (e) {
          var n = (e.length - 1) / 2, w = e.slice(0, n), lv = +e.charAt(e.length - 1);
          for (var i = 0; i + 1 < n; i++) { var p = w.substr(i, 2); if (!(P[p] >= lv)) P[p] = lv; }
        });
      });
    }
    var v = this.pairs[a + b];
    return v == null ? -1 : v;
  };
  // 一串“音节 + 声调”转汉字：按常用词切分（词频高、词长的优先），切不成词的按单字常用度；
  // 声调对不上的词照样可选但要多付代价（发报人可能按变调写，或者写错）。force[i] 为示例词确定了的字
  PyDict.prototype.convert = function (sy, force) {
    var n = sy.length, best = new Array(n + 1), self = this, i, j;
    best[0] = { c: 0, out: [] };
    // 发报人写明了声调却对不上：基本排除（一、不 有变调，宽容些）
    // 字典里没标声调（0）的是轻声字（吗、呢、啦、吧……）：发报人明写了 1–4 声，就不能把它当“哪个声调都行”
    function toneCost(given, have, s) {
      if (!(given > 0) || given === have) return 0;
      if (have > 0) return s === 'yi' || s === 'bu' ? 0.5 : 5;
      return given === 5 ? 0 : 4;   // 5 也是有人用来写轻声的
    }
    for (i = 0; i < n; i++) {
      if (!best[i]) continue;
      // 单字
      var cs = this.chars(sy[i].s), pick = null, alts = [];
      if (force && force[i]) pick = { ch: force[i], c: 0 };
      cs.forEach(function (x) {
        var c = 5 + Math.min(x.rank, 40) * 0.15 + toneCost(sy[i].t, x.t, sy[i].s);
        if (!pick || c < pick.c) pick = { ch: x.ch, c: c };
        if (alts.length < 8 && alts.indexOf(x.ch) < 0 && (!sy[i].t || x.t === sy[i].t || !x.t)) alts.push(x.ch);
      });
      if (!pick) pick = { ch: '□', c: 9 };
      var c1 = best[i].c + pick.c;
      if (!best[i + 1] || best[i + 1].c > c1) best[i + 1] = { c: c1, out: best[i].out.concat([{ w: pick.ch, sy: [sy[i]], alts: alts }]) };
      // 词
      for (j = i + 2; j <= Math.min(n, i + 4); j++) {
        var key = sy.slice(i, j).map(function (x) { return x.s; }).join(' ');
        var ws = this.words(key);
        for (var k = 0; k < ws.length; k++) {
          // 词的代价约为各字之和减去词频的加成：常用词（等级 6 以上）明显比拆开的单字顺，冷僻词不占便宜
          var e = ws[k], c = 5 * e.w.length + 2 - e.lv * 1.1;
          for (var q = 0; q < e.t.length; q++) c += toneCost(sy[i + q].t, e.t[q], sy[i + q].s);
          if (force) for (q = i; q < j; q++) if (force[q] && e.w.charAt(q - i) !== force[q]) c += 8;
          var cw = best[i].c + c;
          if (!best[j] || best[j].c > cw) best[j] = { c: cw, out: best[i].out.concat([{ w: e.w, sy: sy.slice(i, j), alts: ws.slice(0, 6).map(function (x) { return x.w; }) }]) };
        }
      }
    }
    return best[n] || { c: Infinity, out: [] };
  };
  // 示例词：“v xi2”说明本字（音节 sy）和“xi2”组成一个词，找出词典里这样的词，取本字最可能的字
  PyDict.prototype.byExample = function (main, note) {
    var at = -1, parts = [];
    note.forEach(function (x, i) { if (x.v) at = i; parts.push(x.v ? main : x); });
    if (at < 0 || parts.length < 2 || parts.length > 4) return null;
    var key = parts.map(function (x) { return x.s; }).join(' '), best = null;
    this.words(key).forEach(function (e) {
      var c = -e.lv;
      for (var q = 0; q < parts.length; q++) if (parts[q].t > 0 && e.t[q] > 0 && parts[q].t !== e.t[q]) c += 3;
      if (!best || c < best.c) best = { c: c, ch: e.w.charAt(at), w: e.w };
    });
    return best;
  };

  // 发报用：汉字转拼音报文（按常用词定多音字读音；轻声不写数字；数字、字母放进括号 —·——·—；句号等断句处用 =）
  PyDict.prototype.reverse = function () {
    if (this.rw) return;
    var rw = this.rw = {}, rc = this.rc = {}, self = this;
    keys(this.w).forEach(function (k) {
      var ss = k.split(' ');
      self.words(k).forEach(function (e) { if (!rw[e.w] || rw[e.w].lv < e.lv) rw[e.w] = { sy: ss.map(function (s, i) { return { s: s, t: e.t[i] }; }), lv: e.lv }; });
    });
    keys(this.c).forEach(function (s) { self.chars(s).forEach(function (x) { if (!rc[x.ch] || rc[x.ch].rank > x.rank) rc[x.ch] = { s: s, t: x.t, rank: x.rank }; }); });
  };
  // 繁体输入先换成简体再查拼音（cw_hant.json 的对照倒过来用：先按词，再逐字）
  function toSimp(text, H) {
    if (!H || !text) return text;
    if (!H.rev) {
      H.rev = { c: {}, w: {} };
      Object.keys(H.c).forEach(function (k) { if (!H.rev.c[H.c[k]]) H.rev.c[H.c[k]] = k; });
      Object.keys(H.w).forEach(function (k) { H.rev.w[H.w[k]] = k; });
    }
    var R = H.rev, out = '', i = 0, s = String(text);
    while (i < s.length) {
      var hit = null;
      for (var n = Math.min(4, s.length - i); n >= 2 && !hit; n--) if (R.w[s.substr(i, n)]) hit = s.substr(i, n);
      if (hit) { out += R.w[hit]; i += hit.length; } else { out += R.c[s.charAt(i)] || s.charAt(i); i++; }
    }
    return out;
  }
  PyDict.prototype.toPinyin = function (text) {
    this.reverse();
    var out = [], i = 0, rw = this.rw, rc = this.rc, buf = '';
    function flushLit() { if (buf) { out.push(')' + buf.toUpperCase() + ')'); buf = ''; } }
    var segs = String(text).split(/([\u4e00-\u9fff]+)/);
    segs.forEach(function (seg) {
      if (!/^[\u4e00-\u9fff]+$/.test(seg)) {
        seg.split(/([，。！？；、,.!?;\s]+)/).forEach(function (p) {
          if (!p) return;
          if (/^[。！？；.!?;]/.test(p)) { flushLit(); out.push('='); return; }
          if (/^[，、,\s]+$/.test(p)) { flushLit(); return; }
          buf += p.replace(/[^A-Za-z0-9\/]/g, '');
        });
        return;
      }
      flushLit();
      // 汉字：按词典切词（常用词优先），逐个音节写成“拼音 + 声调”
      var n = seg.length, best = [{ c: 0, sy: [] }];
      for (i = 0; i < n; i++) {
        if (!best[i]) continue;
        var ch = rc[seg.charAt(i)], c1 = best[i].c + (ch ? 5 + Math.min(ch.rank, 40) * 0.15 : 9);
        if (!best[i + 1] || best[i + 1].c > c1) best[i + 1] = { c: c1, sy: best[i].sy.concat([ch ? { s: ch.s, t: ch.t } : null]) };
        for (var j = i + 2; j <= Math.min(n, i + 4); j++) {
          var w = rw[seg.slice(i, j)];
          if (!w) continue;
          var cw = best[i].c + 5 * (j - i) + 2 - w.lv * 1.1;
          if (!best[j] || best[j].c > cw) best[j] = { c: cw, sy: best[i].sy.concat(w.sy) };
        }
      }
      best[n].sy.forEach(function (x) { out.push(x ? (x.s + (x.t ? x.t : '')).toUpperCase() : '?'); });
    });
    flushLit();
    while (out.length && out[out.length - 1] === '=') out.pop();
    return '<CH> = ' + out.join(' ').replace(/\s+/g, ' ').trim() + ' <AR>';
  };

  // 和文：常用词 + 例句 → 假名二元搭配
  function WbDict(raw) {
    var W = this.words = {}, uni = this.uni = {}, bi = this.bi = {}, n = 0;
    (raw.w || []).forEach(function (w) { W[w] = 1; });
    (raw.w || []).concat(raw.s || []).forEach(function (s) {
      String(s).split(/\s+/).forEach(function (w) {
        var p = '^';
        for (var i = 0; i <= w.length; i++) {
          var c = i < w.length ? w.charAt(i) : '$';
          uni[c] = (uni[c] || 0) + 1; bi[p + c] = (bi[p + c] || 0) + 1; n++; p = c;
        }
      });
    });
    this.n = n; this.V = keys(WABUN).length + 12;
  }
  // 一个假名词的“不顺”程度：−ln P（加一平滑的二元模型），减去均匀分布的基线；能切成常用词时再减
  WbDict.prototype.cost = function (w) {
    var c = 0, p = '^', self = this;
    for (var i = 0; i <= w.length; i++) {
      var ch = i < w.length ? w.charAt(i) : '$';
      c += -Math.log(((this.bi[p + ch] || 0) + 0.2) / ((this.uni[p] || 0) + 0.2 * this.V)) - Math.log(this.V) * 0.8;
      p = ch;
    }
    // 能完整切成常用词
    var ok = [true];
    for (i = 0; i < w.length; i++) if (ok[i]) for (var j = i + 1; j <= Math.min(w.length, i + 12); j++) if (self.words[w.slice(i, j)]) ok[j] = true;
    return c - (ok[w.length] ? 2 + w.length * 0.3 : 0);
  };

  // 纠错的几个权重（测评时可调）：换读法要比声学最好的读法顺出这么多才换
  var TUNE = { pyMargin: 0.8, wbW: 0.35, wbMargin: 1.5, ctcBase: 1.5, ctcLv: 0.35, ctcMargin: 0 };

  // ---- 语言层
  // mode：'auto'（按报头切换，没有报头但很像时出提示）、'en'（只看英文，不出译文）、'py' 拼音、'wb' 和文、'ctc' 四位电码
  function Lang(opts) {
    opts = opts || {};
    this.mode = opts.mode || 'auto';
    this.beam = opts.beam || 200;
    this.dict = { py: null, wb: null, ctc: null, ctct: null, hant: null };
    if (opts.ctc) this.dict.ctc = opts.ctc;
    if (opts.ctct) this.dict.ctct = opts.ctct;
    // book：四位电码用哪本电码本，'cn' 大陆标准电码本，'tw' 中国港澳台地区通用的繁体电码本
    // script：拼音转出的汉字用 'hans' 简体还是 'hant' 繁体（只换字形）
    this.book = opts.book === 'tw' ? 'tw' : 'cn';
    this.script = opts.script === 'hant' ? 'hant' : 'hans';
    this.fix = opts.fix !== false;     // 按上下文纠错（测评时关掉对比）
    this.clear();
  }
  Lang.prototype.clear = function () {
    this.items = [];
    this.st = { cur: 'en', pend: 0, pendDo: 0, paren: false, note: false };
    this.hint = null; this.quiet = {}; this.ev = [];
  };
  Lang.prototype.setMode = function (m) { this.mode = m; this.clear(); };
  Lang.prototype.setBook = function (b) { this.book = b === 'tw' ? 'tw' : 'cn'; this.redo(0); };
  Lang.prototype.setScript = function (s) { this.script = s === 'hant' ? 'hant' : 'hans'; };
  // 当前电码本；简体字（按搭配挑字时查词典用）
  Lang.prototype.ctcTable = function () { return this.book === 'tw' ? this.dict.ctct : this.dict.ctc; };
  Lang.prototype.ctcSimp = function (ch) { var m = this.book === 'tw' && this.dict.ctct && this.dict.ctct._s; return (m && m[ch]) || ch; };
  // 拼音转出的汉字改用繁体：先按词，再逐字
  Lang.prototype.toHant = function (w) {
    var H = this.dict.hant; if (this.script !== 'hant' || !H || !w) return w;
    if (H.w[w]) return H.w[w];
    var out = '', i = 0;
    while (i < w.length) {
      var hit = null;
      for (var n = Math.min(4, w.length - i); n >= 2 && !hit; n--) if (H.w[w.substr(i, n)]) hit = w.substr(i, n);
      if (hit) { out += H.w[hit]; i += hit.length; } else { out += H.c[w[i]] || w[i]; i++; }
    }
    return out;
  };
  // kind：'py' | 'wb' | 'ctc' | 'ctct' | 'hant'；raw 为对应 JSON
  Lang.prototype.setDict = function (kind, raw) {
    this.dict[kind] = !raw ? null : kind === 'py' ? new PyDict(raw) : kind === 'wb' ? new WbDict(raw) : raw;
    this.redo(Math.max(0, this.items.length - 200));
  };
  Lang.prototype.setCtc = function (t) { this.setDict('ctc', t); };
  // 当前状态还缺哪些词典（页面据此下载）
  Lang.prototype.needs = function () {
    var cur = this.state(), out = [];
    if ((cur === 'py' || cur === 'ctc' || (this.hint && this.hint.kind === 'py')) && !this.dict.py) out.push('py');
    if ((cur === 'wb' || (this.hint && this.hint.kind === 'wb')) && !this.dict.wb) out.push('wb');
    var book = this.book === 'tw' ? 'ctct' : 'ctc';
    if ((cur === 'ctc' || (this.hint && this.hint.kind === 'ctc')) && !this.dict[book]) out.push(book);
    if (this.script === 'hant' && (cur === 'py' || cur === 'ctc') && !this.dict.hant) out.push('hant');
    return out;
  };
  // 解码器改写了 P 之后的文字：这一段的译文作废（状态退回到那时）
  Lang.prototype.cut = function (P) {
    while (this.items.length && this.items[this.items.length - 1].end > P) this.st = this.items.pop().before;
    if (this.hint && this.hint.at >= this.items.length) this.hint = null;
  };
  // 解码器改写了 P 之后的文字，但只是重新断字（摸清速度后重断开头、换人另起一行）：
  // 这一段的译文本来就是按点划长短自己重新断出来的，不受原文怎么断的影响，保留；只把位置按新长度挪一下
  Lang.prototype.remap = function (P, oldEnd, newEnd) {
    var k = oldEnd > P ? (newEnd - P) / (oldEnd - P) : 1;
    this.items.forEach(function (it) { if (it.end > P) it.end = Math.max(P, Math.min(newEnd, P + Math.round((it.end - P) * k))); });
  };
  // 解码器重断了 P 之后的文字（开头几个词收到时速度、间隔规律还没摸清，字间隔可能被当成词间隔、词间隔也可能漏掉，
  // 例如 Farnsworth 发报的 NI3 HAO3 先收成 N、I3HAO3）：把这一段各词的点划首尾相接（中间补上当时量到的间隔），
  // 按解码器现在的分界重新分词，再逐词重算译文。text 是改写后的原文（只用来给新词配上原文写法）
  Lang.prototype.reseg = function (P, p, text) {
    if (!p) return;
    for (var i = 0; i < this.items.length; i++) if (this.items[i].end > P) break;
    if (i >= this.items.length) return;
    var its = this.items.slice(i), ev = [], ok = true;
    its.forEach(function (it, k) {
      var pk = it.pk; if (!pk || !pk.ev || !pk.ev.length) { ok = false; return; }
      if (k) ev.push({ m: 0, len: pk.gapBefore || p.t2 * 1.5 });
      ev = ev.concat(pk.ev);
    });
    if (!ok) return;
    var words = [], cur = [], gap = its[0].pk.gapBefore || 0, gb = gap, t2 = p.t2;
    ev.forEach(function (e) {
      if (!e.m && e.len > t2) { if (cur.length) { words.push({ ev: cur, gb: gb }); cur = []; } gb = e.len; }
      else if (e.m || cur.length) cur.push(e);
    });
    if (cur.length) words.push({ ev: cur, gb: gb });
    while (words.length && !words[words.length - 1].ev[words[words.length - 1].ev.length - 1].m) words[words.length - 1].ev.pop();
    var toks = String(text || '').split(/\s+/).filter(Boolean), last = its[its.length - 1].end, from = this.items[i - 1] ? this.items[i - 1].end : P;
    var dur = function (w) { return w.ev.reduce(function (a, e) { return a + e.len; }, 0) + w.gb; }, tot = words.reduce(function (a, w) { return a + dur(w); }, 0) || 1, run = 0;
    var pp = Object.assign({}, its[0].pk.p || {}, { cut: p.cut, t1: p.t1, t2: p.t2 });
    this.items.length = i; this.st = copy(its[0].before);
    var self = this, keepHint = this.hint;
    words.forEach(function (w, k) {
      run += dur(w);
      var raw = toks.length === words.length ? toks[k] : '';
      self.onWord({ raw: raw, ev: w.ev, gapBefore: w.gb, p: pp }, k === words.length - 1 ? last : Math.max(from, Math.min(last, Math.round(from + (last - from) * run / tot))), true);
    });
    if (keepHint && !this.hint) this.hint = keepHint;
  };
  // 原文太长、前面被截掉 n 字
  Lang.prototype.shift = function (n) {
    this.items.forEach(function (it) { it.end -= n; });
    var drop = 0;
    while (drop < this.items.length && this.items[drop].end < 0) drop++;
    if (this.items.length - drop > 600) drop = this.items.length - 400;
    if (drop) { this.items = this.items.slice(drop); if (this.hint) { this.hint.at -= drop; if (this.hint.at < 0) this.hint = null; } }
  };
  function copy(st) { return { cur: st.cur, pend: st.pend, pendDo: st.pendDo, paren: st.paren, note: st.note }; }
  // 从第 i 个词起按现在的状态和词典重算
  Lang.prototype.redo = function (i) {
    if (i >= this.items.length) return;
    var saved = this.items.slice(i);
    this.items.length = i; this.st = copy(saved[0].before);
    var keepHint = this.hint;
    for (var k = 0; k < saved.length; k++) this.onWord(saved[k].pk, saved[k].end, true);
    if (keepHint && !this.hint && !((this.quiet[keepHint.kind] || -1) >= this.items.length - 1) && !(keepHint.kind === 'ctc' && (this.ctcTable ? this.ctcTable() : this.dict.ctc) && this.dict.py)) this.hint = keepHint;
  };
  // 这一词在某张码表下的读法：按声学代价排序的前若干个
  Lang.prototype.cands = function (pk, ab, n) {
    if (!G || !pk.ev || !pk.ev.length || !pk.p) return [];
    var r = G.lattice(pk.ev, { cut: pk.p.cut, t1: pk.p.t1, t2: pk.p.t2 }, AB[ab], this.beam);
    return keys(r).map(function (t) { return { text: t, cost: r[t] }; }).sort(function (a, b) { return a.cost - b.cost; }).slice(0, n || 1);
  };
  // 一个词收完；end 是这个词在原文里的结束位置
  Lang.prototype.onWord = function (pk, end, again) {
    if (this.mode === 'en') return;
    var st = this.st, before = copy(st), mode = this.mode, parts = [], ev = null;
    var cur = mode === 'auto' ? st.cur : mode;
    if (cur === 'wb') parts = this.wabunWord(pk);
    else {
      var lc = this.cands(pk, 'lat', cur === 'en' ? 1 : 30), l = lc[0], text = l ? l.text : String(pk.raw || '').replace(/\+/g, '<AR>');
      // 刚收到 DO（ホレ）：这个词按和文读声学上明显更顺，就是和文开始了
      if (mode === 'auto' && st.pendDo > 0) {
        st.pendDo--;
        var wb = this.cands(pk, 'wb', 1)[0];
        if (wb && l && wb.cost < l.cost - 1.5) { st.cur = 'wb'; st.pendDo = 0; this.push([{ k: 'tag', t: _('和文') }].concat(this.wabunWord(pk)), end, before, 'wb', pk); return; }
      }
      if (cur === 'en') { parts = this.header(text); if (mode === 'auto' && st.cur === 'en' && !parts.length) ev = this.evidence(pk, l, text); }
      else if (cur === 'py') parts = this.pinyinWord(lc, text);
      else if (cur === 'ctc') parts = this.telegraphWord(lc, text);
    }
    this.push(parts, end, before, cur, pk);
    if (ev) this.judge(ev);
    else if (cur !== 'en') this.hint = null;
  };
  Lang.prototype.push = function (parts, end, before, cur, pk) {
    this.items.push({ end: end, before: before, parts: parts, cur: cur, pk: pk });
  };
  // 英文状态：只找报头
  Lang.prototype.header = function (text) {
    var st = this.st, parts = [], self = this;
    if (st.pend > 0) st.pend--;
    text.split(' ').forEach(function (tok, i, all) {
      if (!tok) return;
      if (tok === '<CH>' || tok === 'CH') { st.pend = 2; return; }
      if (st.pend > 0 && (tok === '=' || tok.charAt(0) === '=')) {
        st.cur = 'py'; st.pend = 0; st.paren = false; st.note = false;
        parts.push({ k: 'tag', t: _('拼音') });
        var rest = tok.slice(1) + (i + 1 < all.length ? ' ' + all.slice(i + 1).join(' ') : '');
        if (rest.trim()) parts = parts.concat(self.pinyin(rest.trim()));
        all.length = 0;   // 余下的已经按拼音处理
        return;
      }
      if (tok === '<DO>') { st.cur = 'wb'; parts.push({ k: 'tag', t: _('和文') }); all.length = 0; return; }
      if (tok === 'DO') st.pendDo = 1;
    });
    if (parts.length) this.hint = null;
    return parts;
  };

  // ---- 中文拼音
  function pyTokens(text) {
    // 斜线、括号单独成记号；两个斜线连在一起是斜线本身。
    // 规范里左右括号都发 —·——·—；照 ITU 发了左括号 —·——·（与 KN 同码）、后面紧跟内容的，也当左括号
    return text.replace(/<KN>(?=[^\s])/g, '(').replace(/\/\//g, ' \u0001 ').replace(/([\/)(])/g, ' $1 ').split(/\s+/).filter(Boolean);
  }
  // 一种读法当拼音有多“不像”：合法音节、声调对得上的最顺；括号里、通联用语不算；切不开的代价大
  function pyCost(text, st) {
    var c = 0, paren = st.paren;
    pyTokens(text).forEach(function (tok) {
      if (tok === ')' || tok === '(') { paren = !paren; return; }
      if (paren || tok === '/' || tok === '=' || tok === '\u0001' || /^</.test(tok) || /^I{3,}$/.test(tok)) return;
      if (tok === 'V') return;
      var sp = /[A-Z]/.test(tok) ? splitPinyin(tok) : null;
      if (sp) { sp.forEach(function (x) { c += (x.ok ? 0 : 1.2) + 0.15; }); return; }
      if (/^[0-9?.,]+$/.test(tok)) { c += 2.5; return; }   // 括号外的数字在拼音报文里少见
      if (litTok(tok)) { c += 0.6; return; }
      c += 3.5 + 0.4 * tok.length;
    });
    return c;
  }
  Lang.prototype.pinyinWord = function (lc, text) {
    if (!this.fix || lc.length < 2) return this.pinyin(text);
    var st = this.st, best = null;
    lc.forEach(function (c) { var s = c.cost + pyCost(c.text, st); if (!best || s < best.s) best = { s: s, text: c.text }; });
    var b0 = lc[0].cost + pyCost(lc[0].text, st);
    // 换读法要有把握：比声学上最好的读法顺得多才换
    if (best.text !== lc[0].text && best.s < b0 - TUNE.pyMargin) {
      var parts = this.pinyin(best.text);
      parts.forEach(function (p) { if (p.k === 'py') p.was = lc[0].text; });
      return parts;
    }
    return this.pinyin(text);
  };
  Lang.prototype.pinyin = function (text) {
    var st = this.st, parts = [], toks = pyTokens(text);
    for (var i = 0; i < toks.length; i++) {
      var tok = toks[i];
      if (tok === '<AR>' || tok === '<KN>' || tok === '<SK>' || tok === '+') {
        parts.push({ k: 'end', t: tok === '<KN>' ? 'KN' : tok === '<SK>' ? 'SK' : 'AR' });
        if (this.mode === 'auto') { st.cur = 'en'; st.pend = 0; }
        st.paren = false; st.note = false;
        continue;
      }
      if (tok === '=') { parts.push({ k: 'sep', t: '｜' }); continue; }
      if (tok === '<CH>' || tok === 'CH') continue;
      if (/^I{3,}$/.test(tok)) { parts.push({ k: 'pause', t: '‖' }); continue; }
      if (tok === '\u0001') { parts.push({ k: 'lit', t: '/' }); continue; }
      if (tok === ')' || tok === '(') { parts.push({ k: 'lit', t: st.paren ? '）' : '（' }); st.paren = !st.paren; continue; }
      if (tok === '/') { parts.push({ k: st.note ? 'noteEnd' : 'noteBegin', t: st.note ? '〕' : _('〔例：') }); st.note = !st.note; continue; }
      if (st.paren) { parts.push({ k: 'lit', t: tok }); continue; }
      if (st.note && tok === 'V') { parts.push({ k: 'note', t: '～', v: true }); continue; }
      var sp = /[A-Z]/.test(tok) ? splitPinyin(tok) : null;
      if (sp) { parts.push({ k: st.note ? 'note' : 'py', sy: sp, t: sp.map(function (x) { return toneMark(x.s, x.t); }).join('') }); continue; }
      if (litTok(tok)) { parts.push({ k: 'lit', t: tok }); continue; }
      parts.push({ k: 'bad', t: tok.toLowerCase() });
    }
    return parts;
  };

  // ---- 和文
  Lang.prototype.wabunWord = function (pk) {
    var wc = this.cands(pk, 'wb', this.fix && this.dict.wb ? 30 : 1);
    if (!wc.length) return [{ k: 'bad', t: String(pk.raw || '').toLowerCase() || '?' }];
    var pick = wc[0], was = null, W = this.dict.wb;
    if (W && this.fix && wc.length > 1) {
      var sc = function (c) { return c.cost + TUNE.wbW * c.text.split(' ').reduce(function (a, t) { return a + (/^[^<0-9]/.test(t) ? W.cost(kanaJoin(t)) : 0); }, 0); };
      var b0 = sc(wc[0]), best = wc[0], bs = b0;
      wc.forEach(function (c) { var s = sc(c); if (s < bs) { bs = s; best = c; } });
      if (best !== wc[0] && bs < b0 - TUNE.wbMargin) { pick = best; was = kanaJoin(wc[0].text); }
    }
    return this.wabun(pick.text, was);
  };
  Lang.prototype.wabun = function (text, was) {
    var st = this.st, parts = [];
    text.split(' ').forEach(function (tok) {
      if (!tok) return;
      if (tok === '<SN>') { parts.push({ k: 'end', t: 'SN' }); if (this.mode === 'auto') st.cur = 'en'; return; }
      if (tok === '<DO>') return;
      // 和文结束也常写成“ラタ”两个字
      if (tok === 'ラタ' && this.mode === 'auto') { parts.push({ k: 'end', t: 'ラタ' }); st.cur = 'en'; return; }
      parts.push({ k: 'wb', t: kanaJoin(tok.replace(/<SN>/g, '')), was: was });
      if (tok.indexOf('<SN>') >= 0 && this.mode === 'auto') st.cur = 'en';
    }, this);
    return parts;
  };

  // ---- 四位电码：每组保留声学上可能的几种读法（电码本里有的），显示时按前后字搭配挑
  Lang.prototype.telegraphWord = function (lc, text) {
    var T = this.ctcTable(), st = this.st, parts = [], any = false;
    var alt = [];
    lc.forEach(function (c) { if (/^[0-9]{4}$/.test(c.text) && (!T || T[c.text])) alt.push({ code: c.text, ch: T ? T[c.text] : '', cost: c.cost }); });
    text.split(' ').filter(Boolean).forEach(function (tok) {
      if (/^[0-9]{4}$/.test(tok)) {
        any = true;
        var ch = T && T[tok];
        var cands = alt.length ? alt.slice(0, 6) : [];
        if (ch && !cands.some(function (a) { return a.code === tok; })) cands.unshift({ code: tok, ch: ch, cost: lc[0] ? lc[0].cost : 0 });
        parts.push(ch || cands.length ? { k: 'ctc', code: tok, t: ch || cands[0].ch, cands: cands } : { k: 'bad', t: tok, title: T ? _('电码本里没有 {0}', [tok]) : _('电码表还没载入') });
        return;
      }
      if (tok === '<AR>' || tok === '<SK>' || tok === '+') { parts.push({ k: 'end', t: tok === '<SK>' ? 'SK' : 'AR' }); if (this.mode === 'auto') st.cur = 'en'; return; }
      parts.push({ k: 'lit', t: tok });
    }, this);
    // 自动模式（由提示切进来的）：一个词里没有四位数字组了，回到英文
    if (this.mode === 'auto' && !any) st.cur = 'en';
    return parts;
  };

  // ---- 没有报头时的疑似提示：只在“自动”下、当前是英文时看最近的词
  var WB_COMMON = /デス|マス|コチラ|ナマエ|アリガトウ|ヨロシク|シグナル|リポート|テンキ|サヨウナラ|コンニチハ|コンバンハ|オハヨウ|ゴザイ|オネガイ|キコエ|ドウゾ|マタ/;
  var PY_ONLY = /(ZH|CH|SH|X|Q)[A-Z]*|ANG$|ONG$|IAN$|IAO$|UAN$|UI$|ING$/;
  Lang.prototype.evidence = function (pk, l, text) {
    var e = { py: 0, pyTone: 0, wb: 0, ctc: 0, en: 0, at: this.items.length, nums: [] };   // 这个词将放在 items 的这个位置
    text.split(' ').forEach(function (tok) {
      if (!tok || /^</.test(tok)) return;
      var bare = tok.replace(/[?.,]+$/, '');
      if (/^[0-9]{4}$/.test(bare)) { e.ctc++; e.nums.push(bare); return; }
      if (HAMW[bare] || ENW[bare] || PLACEW[bare] || LIT[bare] || CALL_RE.test(bare)) { e.en++; return; }
      var sp = /^[A-Z]/.test(bare) ? splitPinyin(bare) : null;
      if (!sp) return;
      // A1、E2、O4 这种单个元音带数字的：网格、编号、型号里常见，不算拼音的证据
      if (/^[AEIOUV][1-5]$/.test(bare)) return;
      var toned = sp.filter(function (x) { return x.tone; }).length;
      if (toned && toned === sp.length && sp.every(function (x) { return x.ok; })) { e.py += 1; e.pyTone++; return; }
      if (!toned && /^[A-Z]+$/.test(bare) && (sp.length >= 2 || PY_ONLY.test(bare))) e.py += sp.length >= 2 ? 0.5 : 0.3;
    });
    // 和文：按和文码表读，声学上明显比按欧文读顺（欧文里没有的码、或要拆得很碎）
    // 或者按欧文读出来不成词（不是英文、缩语、呼号、数字），按和文读出来带常见的日文词
    if (l && !e.en && !e.ctc) {
      var wb = this.cands(pk, 'wb', 1)[0], oov = !e.py && /[A-Z]/.test(text);
      if (wb && /[ア-ン]/.test(wb.text) && (wb.cost < l.cost - 2.5 || (oov && (wb.cost < l.cost - 0.5 || WB_COMMON.test(kanaJoin(wb.text)))))) e.wb = 1;
    }
    return e;
  };
  Lang.prototype.judge = function (e) {
    var ev = this.ev; ev.push(e); if (ev.length > 10) ev.shift();
    var last = ev.slice(-8), py = 0, tone = 0, en = 0, wb = 0, run = 0;
    last.forEach(function (x) { py += x.py; tone += x.pyTone; en += x.en; });
    ev.slice(-6).forEach(function (x) { wb += x.wb; });
    var nums = [];
    for (var i = ev.length - 1; i >= 0 && ev[i].ctc > 0 && !ev[i].en && !ev[i].py; i--) { run += ev[i].ctc; nums = (ev[i].nums || []).concat(nums); }
    if (run >= 4 && !this.ctcLike(nums)) { run = 0; if (this.hint && this.hint.kind === 'ctc') this.hint = null; }
    var kind = null, from = null;
    if ((tone >= 3 || (tone >= 2 && py >= 4)) && py - en >= 3) kind = 'py';
    else if (wb >= 3) kind = 'wb';
    else if (run >= 4) kind = 'ctc';
    if (!kind) { if (this.hint && this.items.length - 1 - this.hint.seen > 12) this.hint = null; return; }
    if ((this.quiet[kind] || -1) >= this.items.length - 1) return;   // 刚说过“不是”
    // 从第一个有证据的词起
    for (i = 0; i < last.length; i++) { var x = last[i]; if (kind === 'py' ? x.py > 0 : kind === 'wb' ? x.wb > 0 : x.ctc > 0) { from = x.at; break; } }
    if (!this.hint || this.hint.kind !== kind) this.hint = { kind: kind, at: from == null ? this.items.length - 1 : from, seen: this.items.length - 1 };
    else this.hint.seen = this.items.length - 1;
  };
  // 一串四位数字像不像电码：比赛序号、气压、温度这类逐个加减一个固定数的不是；
  // 电码表、词典都在时，再按电码本转成汉字，相邻的字要至少有一处能组成常用词（日期、时间、随机数字转出来是一堆不相干的字）
  Lang.prototype.ctcLike = function (nums) {
    if (nums.length < 4) return true;
    var v = nums.map(Number), d = v[1] - v[0], ar = Math.abs(d) <= 20;
    for (var i = 2; i < v.length && ar; i++) if (v[i] - v[i - 1] !== d) ar = false;
    if (ar) return false;
    var T = this.ctcTable ? this.ctcTable() : this.dict.ctc, P = this.dict.py, self = this;
    if (!T || !P || !P.pair) return true;
    var ch = nums.map(function (n) { return T[n] ? (self.ctcSimp ? self.ctcSimp(T[n]) : T[n]) : null; }), pairs = 0, bad = 0;
    for (i = 0; i < ch.length; i++) if (!ch[i]) bad++;
    for (i = 1; i < ch.length; i++) if (ch[i] && ch[i - 1] && P.pair(ch[i - 1], ch[i]) >= 0) pairs++;
    return bad * 3 <= ch.length && pairs >= Math.max(1, Math.floor((ch.length - 1) / 4));
  };
  // 采纳提示：从疑似开始的那个词起按这个语种重算（之后照常按报头 / 结束符切回英文）
  Lang.prototype.acceptHint = function () {
    var h = this.hint; if (!h) return;
    this.hint = null; this.ev = [];
    var i = Math.max(0, Math.min(h.at, this.items.length - 1)), saved = this.items.slice(i);
    if (!saved.length) return;
    this.items.length = i; this.st = copy(saved[0].before); this.st.cur = h.kind; this.st.paren = false; this.st.note = false;
    var tag = { py: _('拼音'), wb: _('和文'), ctc: _('电码') }[h.kind];
    for (var k = 0; k < saved.length; k++) {
      this.onWord(saved[k].pk, saved[k].end, true);
      if (k === 0 && this.items.length) this.items[this.items.length - 1].parts.unshift({ k: 'tag', t: _('{0}（无报头）', [tag]) });
    }
  };
  Lang.prototype.dismissHint = function () { if (this.hint) this.quiet[this.hint.kind] = this.items.length - 1 + 40; this.hint = null; };

  // ---- 输出
  Lang.prototype.has = function () { return this.items.some(function (it) { return it.parts.length; }); };
  // 拼音连成句子（遇到非拼音的东西断开），按词典转汉字；示例词确定本字；停顿之后的核对与前一遍对照
  Lang.prototype.runs = function () {
    var runs = [], cur = null, lastSyl = null, note = null, pauseSeen = false;
    function close() { if (cur && cur.sy.length) runs.push(cur); cur = null; }
    this.items.forEach(function (it) {
      it.parts.forEach(function (p) {
        if (p.k === 'py') {
          if (!cur) cur = { sy: [], force: {}, afterPause: pauseSeen };
          p.sy.forEach(function (x) { cur.sy.push(x); lastSyl = { run: cur, i: cur.sy.length - 1 }; });
          return;
        }
        if (p.k === 'noteBegin') { note = { list: [], main: lastSyl }; return; }
        if (p.k === 'note') { if (note) (p.v ? [{ v: true }] : p.sy || []).forEach(function (x) { note.list.push(x); }); return; }
        if (p.k === 'noteEnd') { if (note && note.main) (note.main.run.notes || (note.main.run.notes = [])).push({ i: note.main.i, list: note.list }); note = null; return; }
        if (p.k === 'pause') pauseSeen = true;
        if (p.k === 'end' || p.k === 'tag') pauseSeen = false;
        close();
      });
    });
    close();
    return runs;
  };
  Lang.prototype.hanzi = function () {
    var P = this.dict.py, self = this; if (!P) return null;
    var runs = this.runs(), out = [];
    // 示例词
    runs.forEach(function (r) {
      (r.notes || []).forEach(function (n) {
        var b = P.byExample(r.sy[n.i], n.list);
        if (b && b.ch) { r.force[n.i] = b.ch; r.sy[n.i].ex = b.w; }
      });
    });
    // 核对：停顿之后的一遍和之前同样长、大部分音节相同的那一遍对照，不一样的地方取整句更顺的
    runs.forEach(function (r, ri) {
      if (!r.afterPause || r.sy.length < 2) return;
      for (var k = ri - 1; k >= 0; k--) {
        var q = runs[k]; if (q.sy.length !== r.sy.length || q.afterPause) continue;
        var diff = [], same = 0;
        for (var i = 0; i < r.sy.length; i++) { if (q.sy[i].s === r.sy[i].s) same++; else diff.push(i); }
        if (!diff.length || same < r.sy.length * 0.6) { if (!diff.length) r.dup = q; continue; }
        var a = P.convert(q.sy, q.force).c, b = P.convert(r.sy, r.force).c, win = a <= b ? q : r, lose = win === q ? r : q;
        diff.forEach(function (i) { lose.sy[i].diff = _('两遍不一致，按 {0} 理解', [toneMark(win.sy[i].s, win.sy[i].t)]); });
        lose.use = win; r.dup = q;
        break;
      }
    });
    runs.forEach(function (r) {
      var src = r.use || r, cv = P.convert(src.sy, src.force);
      out.push(cv.out.map(function (seg) { return { w: self.toHant(seg.w), alts: seg.alts.map(function (a) { return self.toHant(a); }) }; }));
    });
    return out;
  };
  // 四位电码：连续的几组一起按前后字搭配挑（只在声学上相近、电码本里有的读法之间换）
  Lang.prototype.ctcPick = function () {
    var P = this.dict.py, groups = [], cur = [], self = this;
    this.items.forEach(function (it) { it.parts.forEach(function (p) { if (p.k === 'ctc') cur.push(p); else { if (cur.length) groups.push(cur); cur = []; } }); });
    if (cur.length) groups.push(cur);
    groups.forEach(function (g) {
      g.forEach(function (p) { p.pick = p.t; });
      if (!P || !this.fix || g.length < 2) return;
      // 维特比：声学代价 − 搭配
      var V = [g[0].cands.map(function (c) { return { c: c.cost, path: [c] }; })];
      for (var i = 1; i < g.length; i++) {
        V.push(g[i].cands.map(function (c) {
          var best = null;
          V[i - 1].forEach(function (v) {
            var pr = P.pair(self.ctcSimp(v.path[v.path.length - 1].ch), self.ctcSimp(c.ch)), s = v.c + c.cost - (pr >= 0 ? TUNE.ctcBase + pr * TUNE.ctcLv : 0);
            if (!best || s < best.c) best = { c: s, path: v.path.concat([c]) };
          });
          return best;
        }));
      }
      var last = V[V.length - 1].slice().sort(function (a, b) { return a.c - b.c; })[0];
      if (!last) return;
      // 与“逐组取声学最好、同样算搭配”的那条比：要顺出 ctcMargin 才换
      var base = 0, prev = null;
      g.forEach(function (p) { var c0 = p.cands.filter(function (c) { return c.code === p.code; })[0] || p.cands[0]; base += c0.cost; if (prev) { var pr = P.pair(self.ctcSimp(prev), self.ctcSimp(c0.ch)); base -= pr >= 0 ? TUNE.ctcBase + pr * TUNE.ctcLv : 0; } prev = c0.ch; });
      if (last.c > base - TUNE.ctcMargin) return;
      last.path.forEach(function (c, i) { if (c && c.code !== g[i].code) { g[i].pick = c.ch; g[i].was = g[i].code + '（' + g[i].t + '）'; g[i].pcode = c.code; } });
    }, this);
  };
  function joinParts(self, html) {
    var out = [], prevTight = false;
    self.ctcPick();
    self.items.forEach(function (it) {
      it.parts.forEach(function (p) {
        var s;
        if (!html) s = p.k === 'tag' || p.k === 'end' ? '【' + p.t + '】' : p.k === 'ctc' ? p.pick || p.t : p.t;
        else if (p.k === 'tag' || p.k === 'end') s = '<span class="cw-l-tag">' + esc(p.t) + '</span>';
        else if (p.k === 'py') s = p.was ? _('<span class="cw-l-fix" title="原读法：') + esc(p.was) + '">' + p.sy.map(sylHtml).join('') + '</span>' : p.sy.map(sylHtml).join('');
        else if (p.k === 'note' || p.k === 'noteBegin' || p.k === 'noteEnd') s = '<span class="cw-l-note">' + (p.sy ? p.sy.map(sylHtml).join('') : esc(p.t)) + '</span>';
        else if (p.k === 'bad') s = '<span class="cw-l-bad" title="' + esc(p.title || _('不是合法拼音')) + '">' + esc(p.t) + '</span>';
        else if (p.k === 'ctc') s = '<span class="cw-l-ctc' + (p.was ? ' cw-l-fix' : '') + '" title="' + esc((p.pcode || p.code) + (p.was ? _('，按上下文改过，原读法 {0}', [p.was]) : '')) + '">' + esc(p.pick || p.t) + '</span>';
        else if (p.k === 'wb' && p.was) s = _('<span class="cw-l-fix" title="原读法：') + esc(p.was) + '">' + esc(p.t) + '</span>';
        else if (p.k === 'pause') s = _('<span class="cw-l-pause" title="停顿">') + esc(p.t) + '</span>';
        else s = esc(p.t);
        // 和文、汉字之间不加空格；其他按词隔开
        var tight = p.k === 'wb' || p.k === 'ctc';
        out.push((out.length && !(tight && prevTight) ? ' ' : '') + s);
        prevTight = tight;
      });
    });
    var line = out.join(''), hz = self.hanzi();
    if (hz && hz.length) {
      var h = hz.map(function (run) {
        return run.map(function (seg) {
          if (!html) return seg.w;
          var alt = seg.alts.filter(function (a) { return a !== seg.w; }).slice(0, 5);
          return '<span' + (alt.length ? _(' title="也可能是：{0}"', [esc(alt.join('、'))]) : '') + '>' + esc(seg.w) + '</span>';
        }).join('');
      }).join(html ? ' ｜ ' : ' | ');
      line += html ? _('<div class="cw-l-hz"><span class="cw-l-tag">汉字</span> ') + h + '</div>' : '\n' + h;
    }
    return line;
  }
  Lang.prototype.html = function () { return joinParts(this, true); };
  Lang.prototype.text = function () { return joinParts(this, false); };
  Lang.prototype.state = function () { return this.mode === 'auto' ? this.st.cur : this.mode; };

  var api = { TUNE: TUNE, Lang: Lang, toSimp: toSimp, splitPinyin: splitPinyin, toneMark: toneMark, kanaJoin: kanaJoin, PyDict: PyDict, WbDict: WbDict, PY: PY, LAT: LAT, WB: WB, pyCost: pyCost };
  root.QSOCWLang = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
