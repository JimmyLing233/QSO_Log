/* QSO Log CW 解码页的文字拼装（不依赖页面）：解码器的原文 + 智能校正后的词 → 显示、复制、提取呼号用的文字。
 * 浏览器里是 window.QSOCWView，tests/test_cwview.js 直接用它和解码器、校正器走一遍完整流程。 */
(function (root) {
  'use strict';
  function escHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // fixer：QSOCWFix.Fixer 实例（没有时只显示原文）；lang：QSOCWLang.Lang 实例（中文拼音 / 和文 / 电码的译文行，可选）
  function View(fixer, lang) {
    this.fixer = fixer || null;
    this.lang = lang || null;
    this.clear();
  }
  View.prototype.clear = function () {
    this.text = '';                // 解码器的原文
    this.words = [];               // 已收完、交给校正的词：{ out, raw, changed, pre, nl, end }
    this.base = '';                // 整段重来（没有改写范围）时，之前的原文
    this.at = 0;                   // text 里已经交给校正的位置；之后的部分按原文显示
    if (this.lang) this.lang.clear();
  };
  View.prototype.onChar = function (c) {
    this.text += c;
    if (this.text.length > 4000) {   // 太长：只留最后 3000 字
      var cut = this.text.length - 3000;
      this.text = this.text.slice(cut); this.at = Math.max(0, this.at - cut); this.base = '';
      this.words = this.words.slice(-400); this.words.forEach(function (w) { w.end -= cut; });
      if (this.lang) this.lang.shift(cut);
    }
  };
  // 解码器改写了末尾的一段（摸清这一段的速度和间隔规律后重断开头、换人另起一行、去掉噪声冒出的字）：
  // rw.cut 是末尾被替换的字数、rw.text 是新内容；这一段之前已经校正好的词保留，这一段里的词先按原文显示
  View.prototype.onRewrite = function (t, rw) {
    if (!rw) {
      if (this.text.length <= t.length + 50) { var c0 = t.lastIndexOf(' ') + 1; if (this.lang) this.lang.remap(0, this.text.length, t.length); this.text = t; this.base = t.slice(0, c0).trim(); this.words = []; this.at = c0; }
      return;
    }
    var P = Math.max(0, this.text.length - rw.cut);
    // 语言层（拼音 / 和文 / 电码）按点划长短自己断字，不受这里重断的影响：只是重断时保留它的译文，
    // 改写把这一段删空了（去掉的是噪声冒出的字）才跟着作废
    if (this.lang) { if (/\S/.test(rw.text)) { this.lang.remap(P, this.text.length, P + rw.text.length); this.lang.reseg(P, rw.p, rw.text); } else this.lang.cut(P); }
    this.text = this.text.slice(0, P) + rw.text;
    while (this.words.length && this.words[this.words.length - 1].end > P) this.words.pop();
    if (this.words.length) this.at = this.words[this.words.length - 1].end;
    else if (this.at > P) { this.at = P; this.base = this.base ? this.text.slice(0, P).trim() : ''; }
  };
  // 一个词收完：交给智能校正（开关关着也照样算，打开时立即可用）
  View.prototype.onWord = function (pk) {
    if (this.lang) this.lang.onWord(pk, this.text.length);
    if (!this.fixer) return;
    var r = this.fixer.word(pk), pre = '';
    for (var k = 0; k < (r.mergePrev || 0) && this.words.length; k++) { var pw = this.words.pop(); if (pw.pre) pre = pw.pre + (pre ? ' ' + pre : ''); }
    // 解码器重断开头后，被改写那一段还没交给校正的词留在 at 之后：原样挂在这个词前面，不能丢
    var tail = this.text.slice(this.at).replace(/\s+$/, ''), gap = tail.slice(0, tail.search(/\S+$/));
    r.nl = this.words.length > 0 && /^\s*\n/.test(gap || this.text.slice(this.at));   // 前面是换行（换了人）
    gap = gap.replace(/^\s+|[ \t]+$/g, '').replace(/\s+$/, '');
    if (gap) pre = pre ? pre + ' ' + gap : gap;
    if (pre) r.pre = pre;
    r.end = this.text.length;
    this.words.push(r); this.at = this.text.length;
  };
  // 校正后的文字（复制、提取呼号用）
  View.prototype.fixedText = function () {
    return (this.base + ' ' + this.words.map(function (w, i) { return (i && w.nl ? '\n' : ' ') + (w.pre ? w.pre + ' ' : '') + w.out; }).join('') + ' ' + this.text.slice(this.at))
      .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
  };
  // 校正后的 HTML：改过的词加底色，点一下看原文
  View.prototype.fixedHtml = function () {
    return escHtml(this.base) + (this.base ? ' ' : '') + this.words.map(function (w, i) {
      return (i ? (w.nl ? '\n' : ' ') : '') + (w.pre ? escHtml(w.pre) + ' ' : '') +
        (w.changed ? '<mark class="cw-fix" tabindex="0" title="原文：' + escHtml(w.raw) + '" data-raw="' + escHtml(w.raw) + '" data-out="' + escHtml(w.out) + '">' + escHtml(w.out) + '</mark>' : escHtml(w.out));
    }).join('') + ' ' + escHtml(this.text.slice(this.at));
  };
  View.prototype.shown = function (fixOn) { return fixOn ? this.fixedText() : this.text; };
  // “DE”后面的呼号（最多 4 个，后出现的在后）
  View.prototype.calls = function (fixOn) {
    var calls = [], re = /\bDE\s+([A-Z0-9]{1,3}[0-9][A-Z0-9]*[A-Z](?:\/[A-Z0-9]+)?)/g, m, src = this.shown(fixOn);
    while ((m = re.exec(src))) if (calls.indexOf(m[1]) < 0) calls.push(m[1]);
    return calls.slice(-4);
  };

  var api = { View: View };
  root.QSOCWView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
