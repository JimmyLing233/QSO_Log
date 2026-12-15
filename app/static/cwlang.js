/* QSO Log CW 语言层：中文拼音报文、日文和文、四位中文电码的辅助识别（不依赖页面）。
 * 放在解码器之后：不改原文行，另出一行“译文”。每收完一个词，拿解码器给的点划 / 间隔实测长度自己重新断字
 * （和文、报头 ———— 这类码在拉丁码表里没有或会被拆开），再按当前语种转写。
 *   中文：CH（————）后跟 =（—···—）进入拼音，AR / KN / SK 结束（中国无线电协会《CW 发送汉字报文的推荐操作规范》）；
 *         音节后的数字 1–4 是声调，显示成调号；括号（—·——·—）里是数字或字母原样；两个斜线之间是示例词（v 代表本字）；
 *         两个斜线连发是斜线本身；·· ·· ·· 是停顿。
 *   日文：DO（—··———）转和文，SN（···—·）转回欧文。
 *   四位电码：手动选“电码”后，每组四位数字按大陆标准电码本转汉字（数据要先载入）。
 * 浏览器里是 window.QSOCWLang；Node 测试直接 require。依赖 dsp.js（码表）、cwgrid.js（网格）、cwpy.js（拼音音节表）。 */
(function (root) {
  'use strict';
  var req = typeof require === 'function' ? require : null;
  var G = root.QSOGrid || (req ? (req('./cwgrid.js'), root.QSOGrid) : null);
  if (!root.QSOPinyinTable && req) req('./cwpy.js');
  var D = root.QSODSP || {}, MORSE = D.MORSE || {}, WABUN = D.WABUN || {};
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ---- 码表
  // 拉丁（欧文）：报头 CH / DO / SN 也收进来，和普通字符比要多付一点代价（间隔清楚时照样认得出，模棱两可时不乱认）
  var LAT = {}, LAT_RARE = { '<CH>': 1, '<DO>': 1, '<SN>': 1.5, '"': 1, '!': 1, '&': 1, '@': 1, "'": 1, ':': 1, '<BK>': 0.3, '<HH>': 1 };
  Object.keys(MORSE).forEach(function (k) { if (!LAT[MORSE[k]]) LAT[MORSE[k]] = k; });
  LAT['...-.-'] = '<SK>'; LAT['-.--.'] = '<KN>'; LAT['-...-.-'] = '<BK>'; LAT['.-.-.'] = '<AR>'; LAT['-...-'] = '='; LAT['........'] = '<HH>';
  LAT['----'] = '<CH>'; LAT['-..---'] = '<DO>'; LAT['...-.'] = '<SN>';
  // 和文：假名 + 数字（与欧文同码）+ SN
  var WB = {};
  Object.keys(WABUN).forEach(function (k) { WB[WABUN[k]] = k; });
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
  // 小写字母开头、只含字母数字的词里出现数字：只允许在音节末尾当声调
  function pinyinHtml(list) {
    return list.map(function (x) { var m = toneMark(x.s, x.t); return x.ok ? esc(m) : '<span class="cw-l-bad" title="这个音节没有第 ' + x.t + ' 声">' + esc(m) + '</span>'; }).join('');
  }
  // 拼音报文里夹着的通联用语（核对时的 R PSE RPT 之类）：原样显示，不当拼音错
  var HAMW = (root.QSOCWFix && root.QSOCWFix.HAM) || {};
  var LIT = { R: 1, RR: 1, PSE: 1, RPT: 1, QSL: 1, K: 1, KN: 1, OK: 1, TU: 1, AGN: 1, HW: 1, NR: 1, QRS: 1, QSB: 1, QRM: 1, UR: 1, RST: 1, HR: 1, NW: 1, DE: 1, CFM: 1, OP: 1, '?': 1 };

  // 和文：浊点 / 半浊点并到前一个假名上
  function kanaJoin(s) {
    return s.replace(/([カキクケコサシスセソタチツテトハヒフヘホウ])゛/g, function (m, c) { return c === 'ウ' ? 'ヴ' : String.fromCharCode(c.charCodeAt(0) + 1); })
      .replace(/([ハヒフヘホ])゜/g, function (m, c) { return String.fromCharCode(c.charCodeAt(0) + 2); });
  }

  // ---- 语言层
  // mode：'auto'（按报头切换）、'en'（只看英文，不出译文）、'py' 拼音、'wb' 和文、'ctc' 四位电码
  function Lang(opts) {
    opts = opts || {};
    this.mode = opts.mode || 'auto';
    this.ctc = opts.ctc || null;
    this.beam = opts.beam || 200;
    this.clear();
  }
  Lang.prototype.clear = function () {
    this.items = [];
    this.st = { cur: 'en', pend: 0, pendDo: 0, paren: false, note: false };
  };
  Lang.prototype.setMode = function (m) { this.mode = m; this.clear(); };
  Lang.prototype.setCtc = function (t) { this.ctc = t; };
  // 解码器改写了 P 之后的文字：这一段的译文作废（状态退回到那时）
  Lang.prototype.cut = function (P) {
    while (this.items.length && this.items[this.items.length - 1].end > P) this.st = this.items.pop().before;
  };
  // 原文太长、前面被截掉 n 字
  Lang.prototype.shift = function (n) {
    this.items.forEach(function (it) { it.end -= n; });
    while (this.items.length && this.items[0].end < 0) this.items.shift();
    if (this.items.length > 600) this.items = this.items.slice(-400);
  };
  function copy(st) { return { cur: st.cur, pend: st.pend, pendDo: st.pendDo, paren: st.paren, note: st.note }; }
  // 按某张码表，取这一词声学代价最小的读法
  Lang.prototype.best = function (pk, ab) {
    if (!G || !pk.ev || !pk.ev.length || !pk.p) return null;
    var r = G.lattice(pk.ev, { cut: pk.p.cut, t1: pk.p.t1, t2: pk.p.t2 }, AB[ab], this.beam), bt = null, bc = Infinity;
    Object.keys(r).forEach(function (t) { if (r[t] < bc) { bc = r[t]; bt = t; } });
    return bt == null ? null : { text: bt, cost: bc };
  };
  // 一个词收完；end 是这个词在原文里的结束位置
  Lang.prototype.onWord = function (pk, end) {
    var st = this.st, before = copy(st), mode = this.mode, parts = [];
    if (mode === 'en') return;
    var cur = mode === 'auto' ? st.cur : mode;
    if (cur === 'wb') {
      var w = this.best(pk, 'wb');
      parts = this.wabun(w ? w.text : '', pk.raw);
    } else {
      var l = this.best(pk, 'lat'), text = l ? l.text : String(pk.raw || '').replace(/\+/g, '<AR>');
      // 刚收到 DO（ホレ）：这个词按和文读声学上明显更顺，就是和文开始了
      if (mode === 'auto' && st.pendDo > 0) {
        st.pendDo--;
        var wb = this.best(pk, 'wb');
        if (wb && l && wb.cost < l.cost - 1.5) { st.cur = 'wb'; st.pendDo = 0; parts = [{ k: 'tag', t: '和文' }].concat(this.wabun(wb.text, pk.raw)); this.push(parts, end, before, 'wb'); return; }
      }
      if (cur === 'en') parts = this.header(text);
      else if (cur === 'py') parts = this.pinyin(text);
      else if (cur === 'ctc') parts = this.telegraph(text);
    }
    this.push(parts, end, before, cur);
  };
  Lang.prototype.push = function (parts, end, before, cur) {
    this.items.push({ end: end, before: before, parts: parts, cur: cur });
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
        parts.push({ k: 'tag', t: '拼音' });
        var rest = tok.slice(1) + (i + 1 < all.length ? ' ' + all.slice(i + 1).join(' ') : '');
        if (rest.trim()) parts = parts.concat(self.pinyin(rest.trim()));
        all.length = 0;   // 余下的已经按拼音处理
        return;
      }
      if (tok === '<DO>') { st.cur = 'wb'; parts.push({ k: 'tag', t: '和文' }); all.length = 0; return; }
      if (tok === 'DO') st.pendDo = 1;
    });
    return parts;
  };
  // 拼音状态：逐个记号转写
  Lang.prototype.pinyin = function (text) {
    var st = this.st, parts = [];
    // 斜线、括号单独成记号；两个斜线连在一起是斜线本身
    // 规范里左右括号都发 —·——·—；照 ITU 发了左括号 —·——·（与 KN 同码）、后面紧跟内容的，也当左括号
    var toks = text.replace(/<KN>(?=[^\s])/g, '(').replace(/\/\//g, ' \u0001 ').replace(/([\/)(])/g, ' $1 ').split(/\s+/).filter(Boolean);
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
      if (tok === '/') { parts.push({ k: 'note', t: st.note ? '〕' : '〔例：' }); st.note = !st.note; continue; }
      if (st.paren) { parts.push({ k: 'lit', t: tok }); continue; }
      if (st.note && tok === 'V') { parts.push({ k: 'note', t: '～' }); continue; }
      var sp = /[A-Z]/.test(tok) ? splitPinyin(tok) : null;
      if (sp) { parts.push({ k: st.note ? 'note' : 'py', html: pinyinHtml(sp), t: sp.map(function (x) { return toneMark(x.s, x.t); }).join('') }); continue; }
      var bare = tok.replace(/[?.,]+$/, '');
      if (LIT[bare] || HAMW[bare] || /^[0-9?.,]+$/.test(tok)) { parts.push({ k: 'lit', t: tok }); continue; }
      parts.push({ k: 'bad', t: tok.toLowerCase() });
    }
    return parts;
  };
  // 和文
  Lang.prototype.wabun = function (text, raw) {
    var st = this.st, parts = [];
    if (!text) return [{ k: 'bad', t: String(raw || '').toLowerCase() || '?' }];
    text.split(' ').forEach(function (tok) {
      if (!tok) return;
      if (tok === '<SN>') { parts.push({ k: 'end', t: 'SN' }); if (this.mode === 'auto') st.cur = 'en'; return; }
      if (tok === '<DO>') return;
      // 和文结束也常写成“ラタ”两个字
      if (tok === 'ラタ' && this.mode === 'auto') { parts.push({ k: 'end', t: 'ラタ' }); st.cur = 'en'; return; }
      parts.push({ k: 'wb', t: kanaJoin(tok.replace(/<SN>/g, '')) });
      if (tok.indexOf('<SN>') >= 0 && this.mode === 'auto') st.cur = 'en';
    }, this);
    return parts;
  };
  // 四位电码
  Lang.prototype.telegraph = function (text) {
    var self = this;
    return text.split(' ').filter(Boolean).map(function (tok) {
      if (/^[0-9]{4}$/.test(tok)) {
        var ch = self.ctc && self.ctc[tok];
        return ch ? { k: 'ctc', t: ch, title: tok } : { k: 'bad', t: tok, title: self.ctc ? '电码本里没有 ' + tok : '电码表还没载入' };
      }
      return { k: 'lit', t: tok };
    });
  };
  // ---- 输出
  Lang.prototype.has = function () { return this.items.some(function (it) { return it.parts.length; }); };
  function joinParts(items, html) {
    var out = [], prevWord = false;
    items.forEach(function (it) {
      it.parts.forEach(function (p) {
        var s;
        if (!html) s = p.k === 'tag' ? '【' + p.t + '】' : p.k === 'end' ? '【' + p.t + '】' : p.t;
        else if (p.k === 'tag' || p.k === 'end') s = '<span class="cw-l-tag">' + esc(p.t) + '</span>';
        else if (p.k === 'py') s = p.html;
        else if (p.k === 'note') s = '<span class="cw-l-note">' + (p.html || esc(p.t)) + '</span>';
        else if (p.k === 'bad') s = '<span class="cw-l-bad"' + (p.title ? ' title="' + esc(p.title) + '"' : ' title="不是合法拼音"') + '>' + esc(p.t) + '</span>';
        else if (p.k === 'ctc') s = '<span class="cw-l-ctc" title="' + esc(p.title) + '">' + esc(p.t) + '</span>';
        else if (p.k === 'pause') s = '<span class="cw-l-pause" title="停顿">' + esc(p.t) + '</span>';
        else s = esc(p.t);
        // 和文、汉字之间不加空格；其他按词隔开
        var tight = p.k === 'wb' || p.k === 'ctc';
        out.push((out.length && !(tight && prevWord) ? ' ' : '') + s);
        prevWord = tight;
      });
    });
    return out.join('');
  }
  Lang.prototype.html = function () { return joinParts(this.items, true); };
  Lang.prototype.text = function () { return joinParts(this.items, false); };
  Lang.prototype.state = function () { return this.mode === 'auto' ? this.st.cur : this.mode; };

  var api = { Lang: Lang, splitPinyin: splitPinyin, toneMark: toneMark, kanaJoin: kanaJoin, PY: PY, LAT: LAT, WB: WB };
  root.QSOCWLang = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
