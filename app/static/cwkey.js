// 发报练习的核心逻辑（与界面无关，可在 Node 里测试）：
//  KeyDecoder：按电键按下 / 松开的时刻，自适应地分出点、划、字间隔、词间隔，译成文字，并给出节奏评估
//  Iambic：双桨自动键（Iambic A / B），根据两个桨的按放产生精确的点划时序
// 时间单位都是毫秒（调用方用 performance.now() 之类的单调时钟）。
(function (root) {
  'use strict';
  // 界面文字：_('简体原文', { 占位符 })，见 i18n.js
  var _ = function (s, v) { var I = root.QSOI18n; return I ? I.t(s, v) : (v ? String(s).replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; }) : s); };
  var D = root.QSODSP || {};
  var REV = {};
  Object.keys(D.MORSE || {}).forEach(function (k) { if (!REV[D.MORSE[k]]) REV[D.MORSE[k]] = k; });
  REV['...-.-'] = '<SK>'; REV['-.--.'] = '<KN>'; REV['-...-.-'] = '<BK>'; REV['.-.-.'] = '<AR>'; REV['........'] = '<HH>';

  // 一维 k-means（对数尺度），init 为初始中心；返回各群中心（空群保留初值）
  function kmeans(vals, init) {
    var c = init.map(Math.log), x = vals.map(function (v) { return Math.log(Math.max(1, v)); });
    for (var it = 0; it < 12; it++) {
      var sum = c.map(function () { return 0; }), n = c.map(function () { return 0; });
      x.forEach(function (v) { var b = 0; for (var i = 1; i < c.length; i++) if (Math.abs(v - c[i]) < Math.abs(v - c[b])) b = i; sum[b] += v; n[b]++; });
      c = c.map(function (v, i) { return n[i] ? sum[i] / n[i] : v; });
    }
    return { c: c.map(Math.exp), n: x.reduce(function (acc, v) { var b = 0; for (var i = 1; i < c.length; i++) if (Math.abs(v - c[i]) < Math.abs(v - c[b])) b = i; acc[b]++; return acc; }, c.map(function () { return 0; })) };
  }
  function mean(a) { return a.length ? a.reduce(function (s, v) { return s + v; }, 0) / a.length : 0; }
  function cv(a) { if (a.length < 3) return 0; var m = mean(a), v = mean(a.map(function (x) { return (x - m) * (x - m); })); return m ? Math.sqrt(v) / m : 0; }

  // ---------------------------------------------------------------- 手键译码与节奏评估
  function KeyDecoder(opts) {
    opts = opts || {};
    this.cb = opts;
    this.reset(opts.wpm || 18, opts.fixed);
  }
  // fixed：点长已知（双桨自动键产生的点划长度是准确的，只需要判断间隔）
  KeyDecoder.prototype.reset = function (wpm, fixed) {
    var u = 1200 / wpm;
    this.dot = u; this.dash = 3 * u; this.fixed = !!fixed;
    this.isDown = false; this.t0 = 0; this.lastUp = null; this.code = ''; this.state = 'idle';
    this.elems = []; this.gaps = []; this.text = '';
  };
  KeyDecoder.prototype.unit = function () { return (this.dot + this.dash / 3) / 2; };
  KeyDecoder.prototype.down = function (t) {
    if (this.isDown) return;
    this.tick(t);
    if (this.lastUp != null) {
      var g = t - this.lastUp, u = this.unit();
      this.gaps.push({ len: g, kind: g < 2 * u ? 'i' : g < 5 * u ? 'c' : 'w', u: u });
      if (this.gaps.length > 60) this.gaps.shift();
    }
    this.isDown = true; this.t0 = t;
  };
  KeyDecoder.prototype.up = function (t) {
    if (!this.isDown) return;
    this.isDown = false;
    var len = t - this.t0;
    if (len < 8) return;                                        // 触点抖动
    if (!this.fixed) {
      // 自适应：最近十几个点划分成两群（对数尺度）——分得开就直接用这两群的中心当点长、划长，
      // 所以起始速度设得离谱也能很快跟上；分不开（全是点或全是划）就看它更接近哪一类
      var rec = (this.rec = this.rec || []); rec.push(len); if (rec.length > 14) rec.shift();
      if (rec.length >= 4) {
        var km = kmeans(rec, [Math.min.apply(null, rec), Math.max.apply(null, rec)]);
        if (km.c[1] / km.c[0] >= 1.9 && km.n[0] && km.n[1]) { this.dot = this.dot * 0.3 + km.c[0] * 0.7; this.dash = this.dash * 0.3 + km.c[1] * 0.7; }
      }
    }
    var cut = Math.sqrt(this.dot * this.dash), sym = len < cut ? '.' : '-';
    if (!this.fixed) {
      if (sym === '.') this.dot += (len - this.dot) * 0.25; else this.dash += (len - this.dash) * 0.25;
      if (this.dash < this.dot * 1.8) this.dash = this.dot * 1.8;   // 防止两类混成一类
    }
    var e = { t0: this.t0, len: len, sym: sym, ideal: sym === '.' ? this.unit() : 3 * this.unit() };
    this.elems.push(e); if (this.elems.length > 200) this.elems.shift();
    this.code += sym; this.lastUp = t; this.state = 'char';
    if (this.cb.onElem) this.cb.onElem(e);
  };
  // 没有按键时定期调用：间隔超过字间隔就结束一个字，超过词间隔再加空格
  KeyDecoder.prototype.tick = function (t) {
    if (this.isDown || this.lastUp == null) return;
    var g = t - this.lastUp, u = this.unit();
    if (this.state === 'char' && g >= 2 * u) {
      var ch = REV[this.code] || '*';
      this.text += ch; this.code = ''; this.state = 'space';
      if (this.cb.onChar) this.cb.onChar(ch);
    }
    if (this.state === 'space' && g >= 5 * u) {
      this.text += ' '; this.state = 'idle';
      if (this.cb.onChar) this.cb.onChar(' ');
    }
  };
  // 节奏评估：最近的点、划、间隔与标准（1 : 3，点划间 1，字间 3，词间 7）比较，给出最需要改的一条建议
  KeyDecoder.prototype.stats = function () {
    var E = this.elems.slice(-60), dots = E.filter(function (e) { return e.sym === '.'; }).map(function (e) { return e.len; }),
      dashes = E.filter(function (e) { return e.sym === '-'; }).map(function (e) { return e.len; });
    if (dots.length < 3 || dashes.length < 3) return { ready: false, advice: _('再多发几个字（点和划都要有），就能评估节奏。') };
    var d = mean(dots), h = mean(dashes), u = (d + h / 3) / 2;
    // 间隔：先按译码时的分界（< 2 个单位算点划间）分；如果译出的字里无效码多、而“点划间”的间隔又明显分成长短两群，
    // 长的那群其实是被压短的字间隔（字粘在一起了）——光看间隔长度分不出“字间隔太紧”和“点划间停太久”，要结合译码结果
    var G = this.gaps.slice(-60), ig = G.filter(function (g) { return g.kind === 'i'; }).map(function (g) { return g.len; }),
      cg = G.filter(function (g) { return g.kind === 'c'; }).map(function (g) { return g.len; });
    var recent = this.text.replace(/\s+/g, '').slice(-30), bad = recent.length ? (recent.match(/\*/g) || []).length / recent.length : 0;
    if (bad >= 0.15 && ig.length >= 6) {
      var k2 = kmeans(ig, [Math.min.apply(null, ig), Math.max.apply(null, ig)]);
      if (k2.c[1] / k2.c[0] >= 1.5 && k2.n[0] && k2.n[1]) {
        var lim = Math.sqrt(k2.c[0] * k2.c[1]);
        cg = cg.concat(ig.filter(function (v) { return v >= lim; })); ig = ig.filter(function (v) { return v < lim; });
      }
    }
    var r = { ready: true, wpm: 1200 / u, dotMs: d, dashMs: h, ratio: h / d, intra: ig.length ? mean(ig) / d : null, charGap: cg.length ? mean(cg) / u : null,
      steady: 1 - Math.min(1, (cv(dots) + cv(dashes)) / 2), tips: [] };
    if (r.ratio < 2.5) r.tips.push([_('划偏短（只有点的 {0} 倍），把划拉长一些，标准是 3 倍', [r.ratio.toFixed(1)]), 3 - r.ratio]);
    if (r.ratio > 3.6) r.tips.push([_('划偏长（点的 {0} 倍），收短一些，标准是 3 倍', [r.ratio.toFixed(1)]), r.ratio - 3]);
    if (r.intra != null && r.intra < 0.65) r.tips.push([_('点划之间太紧（{0} 个点长），松开要干脆、停够一个点长', [r.intra.toFixed(1)]), (1 - r.intra) * 2]);
    if (r.intra != null && r.intra > 1.6) r.tips.push([_('点划之间停得太久（{0} 个点长），一个字里的点划要连贯，否则会被听成两个字', [r.intra.toFixed(1)]), r.intra - 1]);
    if (r.charGap != null && r.charGap < 2.4) r.tips.push([_('字与字之间太紧（{0} 个点长），容易粘成一个字，标准是 3', [r.charGap.toFixed(1)]), (3 - r.charGap)]);
    if (r.charGap != null && r.charGap > 4.5) r.tips.push([_('字间隔偏长（{0} 个点长），标准是 3', [r.charGap.toFixed(1)]), (r.charGap - 3) / 2]);
    if (r.steady < 0.75) r.tips.push([_('点划长短不太稳定，先放慢一点，跟着灯光和声音找节奏'), (0.75 - r.steady) * 4]);
    r.tips.sort(function (a, b) { return b[1] - a[1]; });
    r.advice = r.tips.length ? r.tips[0][0] : _('节奏很好：点划比、间隔都接近标准，可以试着提速。');
    return r;
  };

  // ---------------------------------------------------------------- 双桨自动键
  // mode：'B'（挤压后松开，还会补发一个相反的点划）或 'A'（松开就停）
  function Iambic(opts) {
    this.opts = opts || {};
    this.mode = this.opts.mode || 'B';
    this.setWpm(this.opts.wpm || 20);
    this.dit = false; this.dah = false;       // 桨的当前状态
    this.ditMem = false; this.dahMem = false; // 发当前点划期间按过对面的桨
    this.state = 'idle'; this.until = 0; this.last = '';
  }
  Iambic.prototype.setWpm = function (w) { this.u = 1200 / w; };
  Iambic.prototype.paddle = function (which, pressed, t) {
    if (which === 'dit') this.dit = pressed; else this.dah = pressed;
    if (pressed && this.state === 'elem') { if (which === 'dit' && this.last === '-') this.ditMem = true; if (which === 'dah' && this.last === '.') this.dahMem = true; }
    if (pressed && this.state === 'idle') { this.until = t; this.state = 'gap'; this.last = ''; }
    this.update(t);
  };
  Iambic.prototype.next = function () {
    var A = this.mode === 'A', dm = this.ditMem && (!A || this.dit), hm = this.dahMem && (!A || this.dah);
    if (this.last === '.') return (this.dah || hm) ? '-' : (this.dit ? '.' : '');
    if (this.last === '-') return (this.dit || dm) ? '.' : (this.dah ? '-' : '');
    return this.dit ? '.' : this.dah ? '-' : '';
  };
  // 推进到时刻 t：可能连续产生几个点划（调用方隔几毫秒调一次）
  Iambic.prototype.update = function (t) {
    var guard = 0;
    while (this.state !== 'idle' && t >= this.until && guard++ < 50) {
      if (this.state === 'elem') {
        if (this.opts.onKey) this.opts.onKey(false, this.until);
        this.state = 'gap'; this.until += this.u;               // 点划之间停一个点长
      } else {
        var s = this.next();
        if (!s) { this.state = 'idle'; this.last = ''; break; }
        // 开始一个点划时对面的桨已经按着：记住，松开后 Iambic B 还会补发一个（A 不补）
        this.ditMem = s === '-' && this.dit; this.dahMem = s === '.' && this.dah;
        if (this.opts.onKey) this.opts.onKey(true, this.until);
        this.last = s; this.state = 'elem'; this.until += s === '.' ? this.u : 3 * this.u;
      }
    }
  };

  root.QSOCWKey = { KeyDecoder: KeyDecoder, Iambic: Iambic, REV: REV };
})(typeof window !== 'undefined' ? window : globalThis);
