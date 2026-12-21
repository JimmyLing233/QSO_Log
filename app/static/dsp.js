/* QSO Log 信号解码：SSTV（慢扫描电视）与 NOAA APT 气象卫星云图。
 * 纯 JavaScript，在浏览器本地运行；不依赖任何外部库。 */
(function (root) {
  'use strict';

  // ================================================================== 通用 DSP
  // 加窗 sinc 低通 FIR（Blackman 窗）
  function lowpass(cutoff, fs, taps) {
    var h = new Float32Array(taps), m = (taps - 1) / 2, fc = cutoff / fs, sum = 0;
    for (var i = 0; i < taps; i++) {
      var x = i - m;
      var s = x === 0 ? 2 * Math.PI * fc : Math.sin(2 * Math.PI * fc * x) / x;
      var w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (taps - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (taps - 1));
      h[i] = s * w; sum += h[i];
    }
    for (i = 0; i < taps; i++) h[i] /= sum;
    return h;
  }

  // 正交下变频 + 低通，流式处理。返回复基带 (I, Q)
  function Mixer(fs, center, cutoff, taps) {
    this.fs = fs; this.w = 2 * Math.PI * center / fs; this.ph = 0;
    this.h = lowpass(cutoff, fs, taps);
    this.bi = new Float32Array(taps); this.bq = new Float32Array(taps); this.pos = 0;
  }
  Mixer.prototype.process = function (x, outI, outQ) {
    var h = this.h, n = h.length, bi = this.bi, bq = this.bq, pos = this.pos, ph = this.ph, w = this.w;
    for (var k = 0; k < x.length; k++) {
      bi[pos] = x[k] * Math.cos(ph); bq[pos] = -x[k] * Math.sin(ph);
      ph += w; if (ph > 6.283185307179586) ph -= 6.283185307179586;
      var si = 0, sq = 0, j = pos;
      for (var t = 0; t < n; t++) { si += h[t] * bi[j]; sq += h[t] * bq[j]; j = j === 0 ? n - 1 : j - 1; }
      outI[k] = si; outQ[k] = sq;
      pos = pos + 1 === n ? 0 : pos + 1;
    }
    this.pos = pos; this.ph = ph;
  };

  // 调频解调：输出每个采样点的瞬时频率（Hz）
  function FreqDemod(fs, center, cutoff) {
    this.fs = fs; this.center = center || 1900;
    this.mix = new Mixer(fs, this.center, cutoff || 850, Math.max(31, Math.round(fs / 12000 * 41) | 1));
    this.pi = 0; this.pq = 0;
  }
  // 反射（回声）逆滤波：ẑ[n] = z[n] − c·ẑ[n−d]，在 1900 Hz 基带上做（c 为复数，已含载波相位）
  FreqDemod.prototype.setEcho = function (e) {
    this.eq = e ? { d: e.d, cr: e.cr, ci: e.ci, br: new Float64Array(e.d), bi: new Float64Array(e.d), pos: 0 } : null;
  };
  FreqDemod.prototype.process = function (x) {
    var n = x.length, I = new Float32Array(n), Q = new Float32Array(n), out = new Float32Array(n), PR = new Float32Array(n), PI = new Float32Array(n);
    this.mix.process(x, I, Q);
    var E = this.eq;
    if (E) {
      for (var j = 0; j < n; j++) {
        var qr = E.br[E.pos], qi = E.bi[E.pos], zr = I[j] - (E.cr * qr - E.ci * qi), zi = Q[j] - (E.cr * qi + E.ci * qr);
        I[j] = zr; Q[j] = zi; E.br[E.pos] = zr; E.bi[E.pos] = zi; E.pos = E.pos + 1 === E.d ? 0 : E.pos + 1;
      }
    }
    var k = this.fs / (2 * Math.PI), pi = this.pi, pq = this.pq, c = this.center;
    for (var i = 0; i < n; i++) {
      var re = I[i] * pi + Q[i] * pq, im = Q[i] * pi - I[i] * pq;
      var f = c + k * Math.atan2(im, re);
      out[i] = f < c - 1100 ? c - 1100 : f > c + 800 ? c + 800 : f;   // 限幅：噪声尖峰不至于拉偏像素平均值（中心 1900 时为 800–2700 Hz）
      PR[i] = re; PI[i] = im;
      pi = I[i]; pq = Q[i];
    }
    this.pi = pi; this.pq = pq; this.lastRe = PR; this.lastIm = PI;
    return out;
  };

  // 盲估计一个强反射（扬声器对麦克风时的桌面 / 地面 / 墙面反射）：调频信号的幅度本应恒定，
  // 反射让幅度随频率跳变起伏；在基带里找使幅度最平的 ẑ[n] = z[n] − c·ẑ[n−d]（d ≤ 3 ms，|c| < 0.85）。
  // 返回 { d, cr, ci, gain }，gain 为幅度起伏减少的比例
  var echoBuf = { r: null, i: null };
  function echoScore(zr, zi, d, cr, ci, step) {
    var n = zr.length, s = 0, s2 = 0, c = 0;
    if (!echoBuf.r || echoBuf.r.length < n) { echoBuf.r = new Float64Array(n); echoBuf.i = new Float64Array(n); }
    var yr = echoBuf.r, yi = echoBuf.i;
    for (var i = 0; i < n; i++) {
      var a = zr[i], b = zi[i];
      if (d > 0 && i >= d) { var pr = yr[i - d], pi = yi[i - d]; a -= cr * pr - ci * pi; b -= cr * pi + ci * pr; }
      yr[i] = a; yi[i] = b;
      if (i >= 200 && i % step === 0) { var e = Math.sqrt(a * a + b * b); s += e; s2 += e * e; c++; }
    }
    var m = s / c; return Math.sqrt(Math.max(0, s2 / c - m * m)) / (m || 1);
  }
  function estimateEcho(x, fs) {
    var n = x.length, mx = new Mixer(fs, 1900, 1250, Math.max(31, Math.round(fs / 12000 * 41) | 1)), I = new Float32Array(n), Q = new Float32Array(n);
    mx.process(x, I, Q);
    var zr = Float64Array.from(I), zi = Float64Array.from(Q);
    // 粗搜：基带降到约 4 kHz（±1250 Hz 的带宽够用），延时步长 0.25 ms
    var D = Math.max(1, Math.round(fs / 4000)), m4 = Math.floor(n / D), r4 = new Float64Array(m4), i4 = new Float64Array(m4);
    for (var q = 0; q < m4; q++) { r4[q] = zr[q * D]; i4[q] = zi[q * D]; }
    var maxD = Math.round(3 * fs / 1000 / D), base4 = echoScore(r4, i4, 0, 0, 0, 1), best = { s: base4, d: 0, m: 0, p: 0 }, d, k, m;
    for (d = 1; d <= maxD; d++) for (m = 0.2; m < 0.7; m += 0.2) for (k = 0; k < 12; k++) {
      var p = k * Math.PI / 6, sc = echoScore(r4, i4, d, m * Math.cos(p), m * Math.sin(p), 1);
      if (sc < best.s) best = { s: sc, d: d, m: m, p: p };
    }
    var base = echoScore(zr, zi, 0, 0, 0, 2);
    if (!best.d) return { d: 0, cr: 0, ci: 0, mag: 0, gain: 0, ms: 0, zr: zr, zi: zi, base: echoScore(zr, zi, 0, 0, 0, 2) };
    // 细调：回到原采样率；延时 d·D 附近，相位要按载波换算（基带里延时 τ 对应相位转 2π·1900·τ 的整数倍差不多不变，直接在附近搜）
    var b0 = { d: best.d * D, m: best.m, p: best.p }; best = { s: Infinity, d: 0, m: 0, p: 0 };
    for (d = Math.max(1, b0.d - D + 1); d <= b0.d + D - 1; d++) for (m = b0.m - 0.1; m <= b0.m + 0.101; m += 0.05) for (k = -3; k <= 3; k++) {
      if (m <= 0.05 || m > 0.85) continue;
      // 延时每差一个采样，载波相位差 2π·1900/fs
      var p2 = b0.p - 2 * Math.PI * 1900 * (d - b0.d) / fs + k * Math.PI / 12, sc2 = echoScore(zr, zi, d, m * Math.cos(p2), m * Math.sin(p2), 3);
      if (sc2 < best.s) best = { s: sc2, d: d, m: m, p: p2 };
    }
    return { d: best.d, cr: best.m * Math.cos(best.p), ci: best.m * Math.sin(best.p), mag: best.m, gain: base > 0 ? 1 - best.s / base : 0, ms: best.d * 1000 / fs, zr: zr, zi: zi, base: base };
  }

  // 可增长的浮点缓冲区，支持前缀和以 O(1) 求区间平均。
  // 位置一律用“从开始收听算起的第几个采样”（n 为总数）；实时收听时可以丢掉用不到的开头（trim），
  // 只在内存里保留 base 以后的部分，长时间挂机内存也不会一直涨。
  // kind：'both'（默认，原值和前缀和都存）、'sum'（只存前缀和，原值由相邻两项相减得到，省内存）、'data'（只存原值，用于原始声音）
  function Series(base, kind) {
    this.base = base || 0; this.kind = kind || 'both'; this.n = this.base;
    this.data = this.kind !== 'sum' ? new Float32Array(1 << 16) : null;
    this.sum = this.kind !== 'data' ? new Float64Array((1 << 16) + 1) : null;
  }
  Series.prototype.cap = function () { return this.data ? this.data.length : this.sum.length - 1; };
  Series.prototype.resize = function (cap) {
    var len = this.n - this.base;
    if (this.data) { var d = new Float32Array(cap); d.set(this.data.subarray(0, len)); this.data = d; }
    if (this.sum) { var s = new Float64Array(cap + 1); s.set(this.sum.subarray(0, len + 1)); this.sum = s; }
  };
  Series.prototype.push = function (arr) {
    var len = this.n - this.base, m = arr.length;
    if (len + m > this.cap()) { var cap = this.cap(); while (cap < len + m) cap *= 2; this.resize(cap); }
    if (this.data) this.data.set(arr, len);
    if (this.sum) { var s = this.sum, acc = s[len]; for (var i = 0; i < m; i++) { acc += arr[i]; s[len + i + 1] = acc; } }
    this.n = this.base + len + m;
  };
  // 第 i 个值（绝对位置）
  Series.prototype.at = function (i) { var k = i - this.base; return this.data ? this.data[k] : this.sum[k + 1] - this.sum[k]; };
  // [a, b) 的原始数据（a、b 为绝对位置；只存前缀和时临时还原）
  Series.prototype.slice = function (a, b) {
    a = Math.max(this.base, Math.round(a)); b = Math.max(a, Math.min(this.n, Math.round(b)));
    if (this.data) return this.data.subarray(a - this.base, b - this.base);
    var out = new Float32Array(b - a), s = this.sum, o = a - this.base;
    for (var i = 0; i < out.length; i++) out[i] = s[o + i + 1] - s[o + i];
    return out;
  };
  // 截到 to 为止的副本（同样的 base 和存法），用于从某处起重新解调
  Series.prototype.head = function (to) {
    var r = new Series(this.base, this.kind), len = Math.max(0, Math.min(this.n, Math.round(to)) - this.base);
    if (len > r.cap()) { var cap = r.cap(); while (cap < len) cap *= 2; r.resize(cap); }
    if (this.data) r.data.set(this.data.subarray(0, len));
    if (this.sum) r.sum.set(this.sum.subarray(0, len + 1));
    r.n = this.base + len;
    return r;
  };
  // 丢掉 from 之前的数据；留下的部分远小于已分配的空间时顺便缩小
  Series.prototype.trim = function (from) {
    from = Math.min(this.n, Math.floor(from)); var k = from - this.base;
    if (k <= 0) return;
    var len = this.n - from;
    if (this.data) this.data.copyWithin(0, k, k + len);
    if (this.sum) { var s = this.sum, s0 = s[k]; for (var i = 0; i <= len; i++) s[i] = s[i + k] - s0; }
    this.base = from;
    var cap = this.cap(); if (cap > 4 * len && cap > (1 << 18)) { while (cap > 2 * len && cap > (1 << 16)) cap >>= 1; this.resize(cap); }
  };
  // [a, b) 区间平均（a、b 可以是小数，按采样点覆盖比例加权）
  Series.prototype.mean = function (a, b) {
    var o = this.base;
    a -= o; b -= o;
    if (a < 0) a = 0;
    var len = this.n - o;
    if (b > len) b = len;
    if (b - a <= 0) return NaN;
    var ia = Math.floor(a), ib = Math.floor(b), s = this.sum, d = this.data;
    if (!s) { var t = 0; for (var q = ia; q < Math.ceil(b); q++) t += d[q]; return t / Math.max(1, Math.ceil(b) - ia); }
    var va = s[ia + 1] - s[ia];
    if (ia === ib) return va;
    var total = (s[ib] - s[ia + 1]) + va * (ia + 1 - a) + (ib < len ? (s[ib + 1] - s[ib]) * (b - ib) : 0);
    return total / (b - a);
  };

  // ================================================================== SSTV 模式表（时长单位：毫秒）
  // 结构：segs 为一行内的各段 [类型, 时长]；类型 sync/porch/sep/G/B/R/Y/Y0/Y1/RY/BY/C
  // 时序依据：JL Barber N7CXI《Proposal for SSTV Mode Specifications》（2000）、Dave Jones KB4YZ《SSTV modes - line timing》（1999），
  // 以及 MMSSTV 公布的 MP 系列参数；键为 VIS 码，MMSSTV 扩展模式为 16 位扩展 VIS（低字节 0x23 在前）。
  function mode(o) { o.line = o.segs.reduce(function (s, x) { return s + x[1]; }, 0); return o; }
  var MODES = {
    8: mode({ name: 'Robot 36', w: 320, h: 240, color: 'r36', segs: [['sync', 9], ['porch', 3], ['Y', 88], ['sep', 4.5], ['porch', 1.5], ['C', 44]] }),
    12: mode({ name: 'Robot 72', w: 320, h: 240, color: 'yuv', segs: [['sync', 9], ['porch', 3], ['Y', 138], ['sep', 4.5], ['porch', 1.5], ['RY', 69], ['sep', 4.5], ['porch', 1.5], ['BY', 69]] }),
    44: mode({ name: 'Martin M1', w: 320, h: 256, color: 'rgb', segs: [['sync', 4.862], ['porch', 0.572], ['G', 146.432], ['sep', 0.572], ['B', 146.432], ['sep', 0.572], ['R', 146.432], ['sep', 0.572]] }),
    40: mode({ name: 'Martin M2', w: 320, h: 256, color: 'rgb', segs: [['sync', 4.862], ['porch', 0.572], ['G', 73.216], ['sep', 0.572], ['B', 73.216], ['sep', 0.572], ['R', 73.216], ['sep', 0.572]] }),
    60: mode({ name: 'Scottie S1', w: 320, h: 256, color: 'rgb', scottie: true, segs: [['sep', 1.5], ['G', 138.24], ['sep', 1.5], ['B', 138.24], ['sync', 9], ['porch', 1.5], ['R', 138.24]] }),
    56: mode({ name: 'Scottie S2', w: 320, h: 256, color: 'rgb', scottie: true, segs: [['sep', 1.5], ['G', 88.064], ['sep', 1.5], ['B', 88.064], ['sync', 9], ['porch', 1.5], ['R', 88.064]] }),
    76: mode({ name: 'Scottie DX', w: 320, h: 256, color: 'rgb', scottie: true, segs: [['sep', 1.5], ['G', 345.6], ['sep', 1.5], ['B', 345.6], ['sync', 9], ['porch', 1.5], ['R', 345.6]] }),
    93: mode({ name: 'PD 50', w: 320, h: 256, color: 'pd', segs: [['sync', 20], ['porch', 2.08], ['Y0', 91.52], ['RY', 91.52], ['BY', 91.52], ['Y1', 91.52]] }),
    99: mode({ name: 'PD 90', w: 320, h: 256, color: 'pd', segs: [['sync', 20], ['porch', 2.08], ['Y0', 170.24], ['RY', 170.24], ['BY', 170.24], ['Y1', 170.24]] }),
    95: mode({ name: 'PD 120', w: 640, h: 496, color: 'pd', segs: [['sync', 20], ['porch', 2.08], ['Y0', 121.6], ['RY', 121.6], ['BY', 121.6], ['Y1', 121.6]] }),
    98: mode({ name: 'PD 160', w: 512, h: 400, color: 'pd', segs: [['sync', 20], ['porch', 2.08], ['Y0', 195.584], ['RY', 195.584], ['BY', 195.584], ['Y1', 195.584]] }),
    96: mode({ name: 'PD 180', w: 640, h: 496, color: 'pd', segs: [['sync', 20], ['porch', 2.08], ['Y0', 183.04], ['RY', 183.04], ['BY', 183.04], ['Y1', 183.04]] }),
    97: mode({ name: 'PD 240', w: 640, h: 496, color: 'pd', segs: [['sync', 20], ['porch', 2.08], ['Y0', 244.48], ['RY', 244.48], ['BY', 244.48], ['Y1', 244.48]] }),
    94: mode({ name: 'PD 290', w: 800, h: 616, color: 'pd', segs: [['sync', 20], ['porch', 2.08], ['Y0', 228.8], ['RY', 228.8], ['BY', 228.8], ['Y1', 228.8]] }),
    // Robot 24 彩色：Robot 72 的 2/3 缩放（160×120）
    4: mode({ name: 'Robot 24', w: 160, h: 120, color: 'yuv', segs: [['sync', 6], ['porch', 2], ['Y', 92], ['sep', 3], ['porch', 1], ['RY', 46], ['sep', 3], ['porch', 1], ['BY', 46]] }),
    // Robot 黑白：同步脉冲后只有亮度
    2: mode({ name: 'B/W 8', w: 160, h: 120, color: 'bw', segs: [['sync', 7], ['Y', 59.9]] }),
    6: mode({ name: 'B/W 12', w: 160, h: 120, color: 'bw', segs: [['sync', 7], ['Y', 93]] }),
    10: mode({ name: 'B/W 24', w: 320, h: 240, color: 'bw', segs: [['sync', 7], ['Y', 93]] }),
    // Wraase SC-2：R、G、B 依次，无分隔段
    59: mode({ name: 'Wraase SC2-60', w: 320, h: 256, color: 'rgb', segs: [['sync', 5.5225], ['porch', 0.5], ['R', 78.127], ['G', 78.127], ['B', 78.127]] }),
    63: mode({ name: 'Wraase SC2-120', w: 320, h: 256, color: 'rgb', segs: [['sync', 5.5225], ['porch', 0.5], ['R', 156.4925], ['G', 156.4925], ['B', 156.4925]] }),
    55: mode({ name: 'Wraase SC2-180', w: 320, h: 256, color: 'rgb', segs: [['sync', 5.5225], ['porch', 0.5], ['R', 235.05], ['G', 235.05], ['B', 235.05]] }),
    // Pasokon：R、G、B 之后各有一段分隔
    113: mode({ name: 'Pasokon P3', w: 640, h: 496, color: 'rgb', segs: [['sync', 5.208], ['porch', 1.042], ['R', 133.333], ['sep', 1.042], ['G', 133.333], ['sep', 1.042], ['B', 133.333], ['sep', 1.042]] }),
    114: mode({ name: 'Pasokon P5', w: 640, h: 496, color: 'rgb', segs: [['sync', 7.813], ['porch', 1.563], ['R', 200], ['sep', 1.563], ['G', 200], ['sep', 1.563], ['B', 200], ['sep', 1.563]] }),
    115: mode({ name: 'Pasokon P7', w: 640, h: 496, color: 'rgb', segs: [['sync', 10.417], ['porch', 2.083], ['R', 266.667], ['sep', 2.083], ['G', 266.667], ['sep', 2.083], ['B', 266.667], ['sep', 2.083]] }),
    // MMSSTV MP 系列：与 PD 相同的两行一组结构，扩展 VIS
    0x2523: mode({ name: 'MMSSTV MP73', w: 320, h: 256, color: 'pd', segs: [['sync', 9], ['porch', 1], ['Y0', 140], ['RY', 140], ['BY', 140], ['Y1', 140]] }),
    0x2923: mode({ name: 'MMSSTV MP115', w: 320, h: 256, color: 'pd', segs: [['sync', 9], ['porch', 1], ['Y0', 223], ['RY', 223], ['BY', 223], ['Y1', 223]] }),
    0x2A23: mode({ name: 'MMSSTV MP140', w: 320, h: 256, color: 'pd', segs: [['sync', 9], ['porch', 1], ['Y0', 270], ['RY', 270], ['BY', 270], ['Y1', 270]] }),
    0x2C23: mode({ name: 'MMSSTV MP175', w: 320, h: 256, color: 'pd', segs: [['sync', 9], ['porch', 1], ['Y0', 340], ['RY', 340], ['BY', 340], ['Y1', 340]] })
  };
  // 界面里按系列分组排列
  var FAMILY = [['Robot', /^(Robot|B\/W)/], ['Martin', /^Martin/], ['Scottie', /^Scottie/], ['PD', /^PD/], ['Wraase', /^Wraase/], ['Pasokon', /^Pasokon/], ['MMSSTV', /^MMSSTV/]];
  Object.keys(MODES).forEach(function (k) {
    var m = MODES[k], t = 0;
    m.vis = +k;
    m.family = (FAMILY.filter(function (f) { return f[1].test(m.name); })[0] || ['其他'])[0];
    m.rows = m.color === 'pd' ? m.h / 2 : m.h;            // 每“行”信号对应的图像行数：PD 一行含两行图像
    m.at = {};
    m.segs.forEach(function (s) { if (!(s[0] in m.at)) m.at[s[0]] = t; t += s[1]; });
    m.syncAt = m.at.sync; m.syncLen = m.segs.filter(function (s) { return s[0] === 'sync'; })[0][1];
  });
  // Robot 36 中两段色差：偶数行 R-Y、奇数行 B-Y；分隔段 1500 Hz 为偶数行、2300 Hz 为奇数行

  function clamp8(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
  function lum(f) { return clamp8((f - 1500) * 0.31875); }   // 1500–2300 Hz -> 0–255

  // ================================================================== 干扰单音消除（流式）
  // 图像类信号（SSTV、传真、APT）常被一个稳定的载波干扰（别人调谐、电源啸叫、本机串扰）。
  // 区分办法：干扰载波在几秒里相位是连续的，长时间 FFT 里集中在一两个频点；图像信号是调频的，
  // 每行都在变，频谱是散开的。每秒用最近约 2 秒做一次 FFT 找这样的尖峰，连续两次都在同一处才确认，
  // 然后用一个慢速自适应的相干抵消器（时间常数约 0.2 秒）把它减掉——快速扫过的图像音调几乎不受影响。
  function fftMag(re, im) {   // 原地基 2 FFT
    var n = re.length, i, j, k, len;
    for (i = 1, j = 0; i < n; i++) { var bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (len = 2; len <= n; len <<= 1) {
      var ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        var cr = 1, ci = 0;
        for (k = 0; k < len / 2; k++) {
          var a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          var nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }
  // SSTV / 传真自己的参考频率（同步 1200、黑 1500、中心 1900、白 2300 Hz）：大片纯色时这些音调也会很“稳”，不能当干扰
  var IMG_REF = [[1185, 1215], [1485, 1515], [1885, 1915], [2285, 2315]];
  function ToneCanceller(fs, opts) {
    opts = opts || {};
    this.fs = fs; this.protect = opts.protect || [];        // 不处理的频段（APT 自己的 2400 Hz 载波）
    this.lo = opts.lo || 250; this.hi = Math.min(opts.hi || 3000, fs * 0.45);
    var n = 1; while (n * 2 <= fs * 2) n *= 2; this.N = n;  // 约 1.4–2 秒
    this.buf = new Float32Array(n); this.pos = 0; this.filled = 0; this.since = 0;
    this.tones = []; this.cand = []; this.mu = 1 / (0.2 * fs); this.pair = !!opts.pair; this.offset = null; this.refCheck = !!opts.refCheck;
  }
  ToneCanceller.prototype.detect = function () {
    var N = this.N, re = new Float64Array(N), im = new Float64Array(N), fs = this.fs, i;
    for (i = 0; i < N; i++) { var w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); re[i] = this.buf[(this.pos + i) % N] * w; }
    fftMag(re, im);
    var df = fs / N, k0 = Math.ceil(this.lo / df), k1 = Math.floor(this.hi / df), P = new Float64Array(k1 + 3);
    for (i = Math.max(1, k0 - 2); i <= k1 + 2 && i < N / 2; i++) P[i] = re[i] * re[i] + im[i] * im[i];
    var pmax = 0; for (i = k0; i <= k1; i++) if (P[i] > pmax) pmax = P[i];
    var found = [], strong = [], weak = null, span = Math.round(40 / df), near = Math.max(2, Math.round(1.5 / df)), side = Math.round(12 / df);
    for (i = k0 + 1; i < k1; i++) {
      if (!(P[i] > P[i - 1] && P[i] >= P[i + 1])) continue;
      var f = i * df; if (!this.refCheck && this.protect.some(function (b) { return f >= b[0] && f <= b[1]; })) continue;   // SSTV：参考频点不再一律放过，下面逐个判断是不是图像自己的音调
      // 背景：±40 Hz 内的中位数；尖峰要高出 20 dB，而且能量集中在 ±1.5 Hz 内（图像音调是散开的）
      var loc = []; for (var k = Math.max(1, i - span); k <= Math.min(k1 + 2, i + span); k++) loc.push(P[k]);
      loc.sort(function (a, b) { return a - b; });
      var weakPk = P[i] < loc[loc.length >> 1] * 100;
      if (P[i] < loc[loc.length >> 1] * 16 || P[i] < pmax * 1e-5) continue;   // 背景几乎为零时（数字静音），窗函数的小旁瓣不算；高出背景不到 12 dB 的不算
      var inner = 0, outer = 0;
      for (k = i - side; k <= i + side; k++) { if (k < 1 || k >= P.length) continue; if (Math.abs(k - i) <= near) inner += P[k]; else outer += P[k]; }
      if (inner < (weakPk ? 0.92 : 0.85) * (inner + outer)) continue;   // 弱的要更集中（更像纯单音）
      var d = 0.5 * (P[i - 1] - P[i + 1]) / (P[i - 1] - 2 * P[i] + P[i + 1] || 1e-30);   // 抛物线插值求精确频率
      found.push((i + d) * df); if (P[i] > loc[loc.length >> 1] * 3000) strong.push(found[found.length - 1]);   // 高出约 35 dB 的尖峰：两次就确认
      if (weakPk) (weak || (weak = [])).push(found[found.length - 1]);
    }
    // 干扰载波一直都在、强度稳定；图像自己的黑 / 白音调（哪怕大片纯色、调谐偏了）每行都会断一下（同步、别的颜色）。
    // 按 20 ms 一段看这个频率的强度，掉到中位数一半以下的段超过 2.5% 就不是干扰
    var buf = this.buf, pos = this.pos, B = Math.round(fs * 0.02), nb = Math.floor(N / B), self0 = this, coh = [];
    var cen0 = this.offset || 0, refAt = function (f) { return self0.refCheck && IMG_REF.some(function (b) { return f >= b[0] + cen0 - 5 && f <= b[1] + cen0 + 5; }); };
    found = found.filter(function (f) {
      var ref = refAt(f);
      if (!ref && (!self0.pair || (Math.abs(f - 1500) > 150 && Math.abs(f - 2300) > 150))) return true;   // 只在可能是（调偏了的）黑 / 白音调或参考频点的地方才查
      if (self0.tones.some(function (t) { return Math.abs(t.f - f) < 1.5; })) { coh.push(f); return true; }   // 已经确认、一直在的干扰不再查（图像的黑白不会在同一频率上纹丝不动地持续好几秒）
      var m = [], zr = [], zi = [], w = 2 * Math.PI * f / fs, c0 = Math.cos(w), s0 = Math.sin(w);
      for (var b = 0; b < nb; b++) {
        var re = 0, im = 0, c = 1, sn = 0;
        for (var k = 0; k < B; k++) { var v = buf[(pos + b * B + k) % N]; re += v * c; im += v * sn; var nc = c * c0 - sn * s0; sn = c * s0 + sn * c0; c = nc; }
        m.push(Math.sqrt(re * re + im * im)); zr.push(re); zi.push(im);
      }
      var med = m.slice().sort(function (p, q) { return p - q; })[nb >> 1], drops = m.filter(function (v) { return v < med * 0.5; }).length;
      if (self0.refCheck && self0.isCarrier(f, m, zr, zi, B, drops)) { coh.push(f); return true; }
      return !ref && drops <= nb * 0.025;
    });
    // 一次找到很多条（一串等间隔的谱线）：那是周期性调制的信号本身（传真的起始 / 相位信号等），不是干扰，这一轮不算
    if (found.length > 4) return;
    // 两条正好相差 800 Hz：是图像自己的黑（1500）和白（2300），只是调谐有偏差，不是干扰
    // （SSTV 里已判定为真载波的除外：它只是恰好落在黑 / 白频点上）
    if (this.pair) found = found.filter(function (f) { return coh.indexOf(f) >= 0 || !found.some(function (g) { return Math.abs(Math.abs(g - f) - 800) < 4; }); });
    if (this.pair && !this.refCheck) { var cen = this.offset; if (cen != null) found = found.filter(function (f) { return !IMG_REF.some(function (b) { return f >= b[0] + cen - 5 && f <= b[1] + cen + 5; }); }); }
    // 连续三次都在同一处（±1 Hz）才确认；已确认的单音持续在就保留，消失两次就去掉
    var self = this, keep = [], cand = [];
    // 已确认的干扰：图像正好盖住、检测偶尔漏掉时不急着放弃（抵消量跟着干扰的实际幅度走，干扰真没了也就不抵消了），连续 8 次没找到才去掉
    // SSTV：图像正好大片落在这个频率上（RGB 模式的黑 / 白）时尖峰检测会散掉、找不到；已确认的载波再按相位连贯核一次，连贯就算还在
    this.tones.forEach(function (t) { var hit = found.some(function (f) { return Math.abs(f - t.f) < 1.5; }) || (self.refCheck && self.coherence(t.f) >= 0.85); t.miss = hit ? 0 : t.miss + 1; if (t.miss < 8) keep.push(t); });
    found.forEach(function (f) {
      if (keep.some(function (t) { return Math.abs(f - t.f) < 1.5; })) return;
      var prev = self.cand.filter(function (c) { return Math.abs(c.f - f) < 1; })[0], n = prev ? prev.n + 1 : 1, isWeak = weak && weak.indexOf(f) >= 0;
      if ((isWeak ? n >= 5 : n >= 3) || (n >= 2 && strong.indexOf(f) >= 0)) keep.push({ f: f, ar: 0, ai: 0, ph: 0, miss: 0 }); else cand.push({ f: f, n: n, miss: 0 });
    });
    // 候选这一轮没出现（图像正好把它盖住了一下）：保留一轮，不从头数
    this.cand.forEach(function (c) { if (c.miss < 1 && !found.some(function (f) { return Math.abs(c.f - f) < 1; })) cand.push({ f: c.f, n: c.n, miss: c.miss + 1 }); });
    this.tones = keep.slice(0, 4); this.cand = cand;
  };
  // 最近一段（约 1.4–2 秒）里这个频率的相位连贯度：20 ms 一段投影，按 ±0.6 Hz 细找对得最齐的频率，
  // 各段复振幅相干相加的模 / 各段模之和。稳定的载波接近 1，图像回到这个频率时相位是乱的
  ToneCanceller.prototype.coherence = function (f) {
    var fs = this.fs, N = this.N, buf = this.buf, pos = this.pos, B = Math.round(fs * 0.02), nb = Math.floor(N / B), zr = [], zi = [], tot = 0, best = 0, b, k;
    var w = 2 * Math.PI * f / fs, c0 = Math.cos(w), s0 = Math.sin(w);
    for (b = 0; b < nb; b++) {
      var re = 0, im = 0, c = 1, sn = 0;
      for (k = 0; k < B; k++) { var v = buf[(pos + b * B + k) % N]; re += v * c; im += v * sn; var nc = c * c0 - sn * s0; sn = c * s0 + sn * c0; c = nc; }
      zr.push(re); zi.push(im); tot += Math.sqrt(re * re + im * im);
    }
    for (var dd = -0.6; dd <= 0.6001; dd += 0.05) {
      var sr = 0, si = 0, wb = 2 * Math.PI * (f + dd) / fs * B, wd = 2 * Math.PI * dd / fs;
      for (b = 0; b < nb; b++) { var a = wb * b + wd * B / 2, ca = Math.cos(a), sa = Math.sin(a); sr += zr[b] * ca - zi[b] * sa; si += zr[b] * sa + zi[b] * ca; }
      var cv = Math.sqrt(sr * sr + si * si) / (tot || 1); if (cv > best) best = cv;
    }
    return best;
  };
  // SSTV：落在图像音调范围里（黑 / 白 / 灰 / 同步频点附近）的稳定单音，是干扰载波还是图像自己大片纯色的音调？
  // 1) 相位要一直连贯：真载波是一台稳定的振荡器，整段 1.4–2 秒相位都接得上；普通图像回到这个频率时相位是乱的。
  // 2) 大片纯色时每行的相位跳变是固定的，也会显得连贯——再看同步脉冲：图像在发同步（比它低 300–1100 Hz 的一串短脉冲）
  //    的那几毫秒里，图像自己的音调一定停了；载波不会停。找得到同步而这个频率在同步时跟着消失，就是图像
  ToneCanceller.prototype.isCarrier = function (f, m, zr, zi, B, drops) {
    var nb = m.length, fs = this.fs, tot = 0, best = 0, b;
    if (drops > nb * 0.15) return false;
    for (b = 0; b < nb; b++) tot += m[b];
    for (var dd = -0.6; dd <= 0.6001; dd += 0.05) {   // 频率估计有零点几 Hz 的误差：在附近细找相位最对得齐的频率
      var sr = 0, si = 0, wb = 2 * Math.PI * (f + dd) / fs * B, wd = 2 * Math.PI * dd / fs;
      for (b = 0; b < nb; b++) {
        var a = wb * b + wd * B / 2, ca = Math.cos(a), sa = Math.sin(a);   // 每段的相位从段首起算：补回段首在整段里的相位
        sr += zr[b] * ca - zi[b] * sa; si += zr[b] * sa + zi[b] * ca;
      }
      var cv = Math.sqrt(sr * sr + si * si) / (tot || 1); if (cv > best) best = cv;
    }
    if (best < 0.85) return false;
    // 4 ms 一段、每 1 ms 滑动，量这个频率和候选同步频率的幅度
    var N = this.N, buf = this.buf, pos = this.pos, L = Math.round(fs * 0.004), H = Math.round(fs * 0.001), nh = Math.floor((N - L) / H);
    var env = function (fr) {
      var w = 2 * Math.PI * fr / fs, cw = new Float64Array(L), sw = new Float64Array(L), out = new Float32Array(nh), j, k;
      for (k = 0; k < L; k++) { cw[k] = Math.cos(w * k); sw[k] = Math.sin(w * k); }
      for (j = 0; j < nh; j++) { var re = 0, im = 0; for (k = 0; k < L; k++) { var v = buf[(pos + j * H + k) % N]; re += v * cw[k]; im += v * sw[k]; } out[j] = Math.sqrt(re * re + im * im); }
      return out;
    };
    var pw = new Float32Array(nh), j, k;
    for (j = 0; j < nh; j++) { var p = 0; for (k = 0; k < L; k++) { var v = buf[(pos + j * H + k) % N]; p += v * v; } pw[j] = p; }
    var ef = env(f), efs = Array.prototype.slice.call(ef).sort(function (x, y) { return x - y; }), efMed = efs[nh >> 1] || 1e-12;
    for (var sfq = Math.max(this.lo, f - 1150); sfq <= f - 250; sfq += 25) {
      var es = env(sfq), at = [], pulses = 0, prev = -9;
      for (j = 0; j < nh; j++) {
        // 这 4 ms 几乎全是这个低音（同步）：幅度² ≈ 功率 × L / 2
        if (es[j] * es[j] > 0.3 * pw[j] * L / 2 && pw[j] > 0) { at.push(j); if (j - prev > 3) pulses++; prev = j; }
      }
      if (at.length < 3 || at.length > nh * 0.25) continue;   // 没有同步，或者不是短脉冲（长线模式 1.4 秒里可能只有一个同步）
      var during = at.map(function (j) { return ef[j]; }).sort(function (x, y) { return x - y; })[at.length >> 1];
      if (during < 0.4 * efMed) return false;   // 同步时这个频率也跟着没了：是图像自己的音调
    }
    return true;
  };
  // 保留已确认的单音，从头再来（整段文件的第二遍）
  ToneCanceller.prototype.restart = function () {
    this.tones.forEach(function (t) { t.ar = 0; t.ai = 0; t.ph = 0; t.miss = 0; });
    this.buf.fill(0); this.pos = 0; this.filled = 0; this.since = 0; this.cand = [];
    return this;
  };
  ToneCanceller.prototype.process = function (x) {
    var out = new Float32Array(x.length), N = this.N, fs = this.fs, mu = this.mu;
    for (var i = 0; i < x.length; i++) {
      var v = x[i];
      this.buf[this.pos] = v; this.pos = (this.pos + 1) % N; if (this.filled < N) this.filled++;
      for (var t = 0; t < this.tones.length; t++) {
        var tn = this.tones[t], c = Math.cos(tn.ph), s = Math.sin(tn.ph);
        var est = tn.ar * c - tn.ai * s;      // 当前估计的干扰
        var err = v - est;
        tn.ar += mu * 2 * err * c; tn.ai -= mu * 2 * err * s;   // 复振幅慢慢跟随（LMS）
        v = err;
        tn.ph += 2 * Math.PI * tn.f / fs; if (tn.ph > 6.283185307179586) tn.ph -= 6.283185307179586;
      }
      out[i] = v;
      if (++this.since >= fs && this.filled >= N) { this.since = 0; this.detect(); }
    }
    return out;
  };

  // ================================================================== 数字 SSTV（HamDRM，EasyPal / QSSTV 用的）识别
  // 不解码，只认出来提示用户换软件。特征：一块 1.4–2.5 kHz 宽、两侧边缘很陡的“平顶”宽带信号（OFDM，几十个子载波同时发），
  // 任何时刻都是宽带的（模拟 SSTV 每个时刻只有一个音）、强度稳定（语音、音乐忽强忽弱），平顶上有几条一直在的导频细线。
  // 每秒看最近 2 秒，连续 3 次符合才算
  function DigitalSstvDetector(fs) {
    this.fs = fs; this.N = 1024; this.buf = new Float32Array(Math.round(fs * 2)); this.pos = 0; this.filled = 0; this.since = 0;
    this.hits = 0; this.on = false; this.off = 0; this.last = null;
    this.win = new Float32Array(this.N); for (var i = 0; i < this.N; i++) this.win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (this.N - 1));
  }
  // 返回 true：刚确认是数字 SSTV（一段信号只报一次）
  DigitalSstvDetector.prototype.push = function (x) {
    var B = this.buf, L = B.length, fired = false;
    for (var i = 0; i < x.length; i++) {
      B[this.pos] = x[i]; this.pos = (this.pos + 1) % L; if (this.filled < L) this.filled++;
      if (++this.since >= this.fs && this.filled >= L) { this.since = 0; if (this.check()) fired = true; }
    }
    return fired;
  };
  DigitalSstvDetector.prototype.check = function () {
    var N = this.N, fs = this.fs, B = this.buf, L = B.length, df = fs / N, half = N / 2, i, k;
    var psd = new Float64Array(half), frames = 0, conc = [], pw = [];
    var k0 = Math.round(400 / df), k1 = Math.round(2700 / df), wk = Math.max(1, Math.round(60 / df));
    for (var st = 0; st + N <= L; st += N / 2) {
      var re = new Float64Array(N), im = new Float64Array(N);
      for (i = 0; i < N; i++) re[i] = B[(this.pos + st + i) % L] * this.win[i];
      fftMag(re, im);
      var tot = 0, best = 0, run = 0;
      for (k = 1; k < half; k++) { var p = re[k] * re[k] + im[k] * im[k]; psd[k] += p; if (k >= k0 && k <= k1) tot += p; }
      for (k = k0; k <= k1; k++) { var pk = re[k] * re[k] + im[k] * im[k]; run += pk; if (k - k0 >= 2 * wk) { var po = re[k - 2 * wk] * re[k - 2 * wk] + im[k - 2 * wk] * im[k - 2 * wk]; run -= po; } if (run > best) best = run; }
      conc.push(tot > 0 ? best / tot : 1); pw.push(tot); frames++;
    }
    var db = new Float64Array(half); for (k = 1; k < half; k++) db[k] = 10 * Math.log10(psd[k] / frames + 1e-20);
    var mid = [], kc = Math.round(1450 / df); for (k = Math.round(700 / df); k <= Math.round(2200 / df); k++) mid.push(db[k]);
    mid.sort(function (a, b) { return a - b; });
    var plat = mid[mid.length >> 1];
    // 平顶的两个边：从中间往外，掉到平顶以下 10 dB 的地方
    var lo = kc, hi = kc; while (lo > 2 && db[lo] > plat - 10) lo--; while (hi < half - 2 && db[hi] > plat - 10) hi++;
    var loHz = lo * df, hiHz = hi * df, width = hiHz - loHz;
    var res = { plat: plat, lo: loHz, hi: hiHz };
    this.last = res;
    var ok = width >= 1400 && width <= 2500 && loHz >= 250 && hiHz <= 2900;
    if (ok) {
      // 边缘外面要低得多（陡）
      var outHi = 0, nh = 0; for (k = hi + Math.round(200 / df); k <= Math.min(half - 1, hi + Math.round(600 / df)); k++) { outHi += db[k]; nh++; }
      if (nh) ok = outHi / nh < plat - 12;
      // 平顶要平
      var inn = []; for (k = lo + Math.round(150 / df); k <= hi - Math.round(150 / df); k++) inn.push(db[k]);
      inn.sort(function (a, b) { return a - b; });
      var spread = inn.length > 10 ? inn[Math.floor(inn.length * 0.9)] - inn[Math.floor(inn.length * 0.1)] : 99;
      if (ok) ok = spread < 15;   // 短波多径会在平顶上刻出凹口：先放宽，下面按导频再收紧
    }
    // 每个瞬间都是宽带：最强 120 Hz 占带内能量的比例（单音接近 1，平顶宽带约 0.05–0.15）
    conc.sort(function (a, b) { return a - b; });
    if (ok) ok = conc[conc.length >> 1] < 0.3;
    // 强度稳定
    if (ok) { var m = 0, v = 0; pw.forEach(function (q) { m += q; }); m /= pw.length; pw.forEach(function (q) { v += (q - m) * (q - m); }); ok = Math.sqrt(v / pw.length) / m < 0.45; }
    // 导频：平顶上高出周围 4 dB 以上的细线；或者比之前的底噪高出 10 dB 以上
    var pil = 0;
    if (ok) for (k = lo + 3; k <= hi - 3; k++) { if (db[k] > db[k - 1] && db[k] >= db[k + 1]) { var nb = (db[k - 3] + db[k + 3]) / 2; if (db[k] - nb > 4) pil++; } }
    res.pil = pil; res.spread = spread;
    // 必须有导频细线（只凭“电平突然变大”会把扬声器对麦克风录的宽带杂音也当成数字信号）；平顶很平时 1 条就够，有凹口（多径）时要 2 条以上
    var hit = ok && pil <= 8 && (spread < 9 ? pil >= 1 : pil >= 2);
    if (hit) { this.hits++; this.off = 0; } else { this.hits = 0; if (++this.off >= 5) this.on = false; }
    if (this.hits >= 3 && !this.on) { this.on = true; return true; }
    return false;
  };

  // ================================================================== SSTV 解码器（流式）
  function SSTVDecoder(fs, opts) {
    opts = opts || {};
    this.fs = fs;
    this.ms = fs / 1000;
    if (opts.cancel !== false) this.tc = new ToneCanceller(fs, { lo: 300, hi: 2600, protect: IMG_REF, pair: true, refCheck: true });
    this.demod = new FreqDemod(fs, 1900);
    this.f = new Series(0, 'sum');
    this.raw = new Series(0, 'data');
    // 同步检测：1200 Hz 窄带能量占总能量的比例（回声、电平变化都不影响“是不是 1200 Hz”）；
    // 以及 SSTV 频段（1100–2700 Hz）能量占比（判断信号还在不在）
    this.sy = new Series(0, 'sum'); this.band = new Series(0, 'sum'); this.pr = new Series(0, 'sum'); this.pq = new Series(0, 'sum');
    var fc = 150, a1 = 1 - Math.exp(-2 * Math.PI * fc / fs), a2 = 1 - Math.exp(-2 * Math.PI * 700 / fs), ae = 1 - Math.exp(-2 * Math.PI * fc / fs);
    this.sd = { a: a1, b: a2, e: ae, ph: 0, ph2: 0, z: new Float64Array(6), w: new Float64Array(6), p: 0, pb: 0 };
    // 1200 Hz 检测三级低通的群时延与解调 FIR 的群时延之差（采样数）：找到的同步位置换算回频率序列的时间轴
    // （另减 0.9 ms：实测的剩余偏差，各模式一致；校准后整幅图的水平位置误差在 ±0.5 像素以内）
    this.syShift = 3 * (1 - a1) / a1 + (1 - ae) / ae / 2 - (Math.max(31, Math.round(fs / 12000 * 41) | 1) - 1) / 2 - 0.9 * fs / 1000;
    this.cb = opts;
    this.forced = opts.mode ? MODES[opts.mode] : null;
    this.reset();
  }
  SSTVDecoder.MODES = MODES;
  SSTVDecoder.prototype.reset = function () {
    this.state = 'search'; this.off = 0;
    this.mode = null; this.t0 = 0; this.period = 0; this.next = 0; this.syncs = []; this.lost = 0; this.afcM = null; this.afcRef = null; this.lineOff = null; this.afcOff0 = null;
    this.scanFrom = Math.max(0, this.f.n - Math.round(700 * this.ms));
    this.img = null; this.chroma = null;
  };
  SSTVDecoder.prototype.push = function (samples) {
    if (this.tc) samples = this.tc.process(samples);   // 先去掉稳定的干扰载波
    this.raw.push(samples);
    this.f.push(this.demod.process(samples));
    this.pr.push(this.demod.lastRe); this.pq.push(this.demod.lastIm);
    if (this.nd) { this.nf.push(this.nd.process(samples)); this.npr.push(this.nd.lastRe); this.npq.push(this.nd.lastIm); }
    this.syncSeries(samples);
    if (this.state === 'confirm') this.confirm();
    if (this.state === 'search') this.searchVis();
    if (this.state === 'search' && this.forced) this.searchSync();
    if (this.state === 'search' && !this.forced && this.cb.noVis !== false) this.searchNoVis();
    if (this.state === 'image') this.decodeLines(false);
    if (this.state === 'search' && this.cb.onFskId) this.searchFsk();
    if (this.cb.onDigital && this.state === 'search') { var dg = this.dgt || (this.dgt = new DigitalSstvDetector(this.fs)); if (dg.push(samples)) this.cb.onDigital(dg.last); }   // 数字 SSTV：只提示
    if (!this.cb.file) this.trim();
  };
  // 实时收听：只留还用得到的数据。等信号时留最近 25 秒（没有 VIS 时往回找 20 秒）；收图时从图像开头留起
  // （反射消除要从开头重新解调）；每多攒 10 秒整理一次
  SSTVDecoder.prototype.trim = function () {
    var ms = this.ms, n = this.raw.n, keep = n - 25000 * ms;
    if (this.state === 'image' || this.state === 'confirm') keep = Math.min(keep, (this.state === 'image' ? this.t0 : this.pending.t0) - 2000 * ms);
    if (keep - this.raw.base < 10000 * ms) return;
    var self = this;
    ['raw', 'f', 'sy', 'band', 'pr', 'pq', 'nf', 'npr', 'npq'].forEach(function (k) { if (self[k]) self[k].trim(keep); });
  };

  SSTVDecoder.prototype.syncSeries = function (x) {
    var S = this.sd, fs = this.fs, a = S.a, b = S.b, e = S.e, z = S.z, w = S.w, n = x.length, sy = new Float32Array(n), bd = new Float32Array(n);
    var w1 = 2 * Math.PI * (1200 + (this.off || 0)) / fs, w2 = 2 * Math.PI * (1900 + (this.off || 0)) / fs;
    for (var i = 0; i < n; i++) {
      var v = x[i];
      S.ph += w1; if (S.ph > 6.283185307179586) S.ph -= 6.283185307179586;
      S.ph2 += w2; if (S.ph2 > 6.283185307179586) S.ph2 -= 6.283185307179586;
      var ci = v * Math.cos(S.ph), cq = -v * Math.sin(S.ph);
      z[0] += a * (ci - z[0]); z[1] += a * (cq - z[1]); z[2] += a * (z[0] - z[2]); z[3] += a * (z[1] - z[3]); z[4] += a * (z[2] - z[4]); z[5] += a * (z[3] - z[5]);
      var di = v * Math.cos(S.ph2), dq = -v * Math.sin(S.ph2);
      w[0] += b * (di - w[0]); w[1] += b * (dq - w[1]); w[2] += b * (w[0] - w[2]); w[3] += b * (w[1] - w[3]); w[4] += b * (w[2] - w[4]); w[5] += b * (w[3] - w[5]);
      S.p += e * (v * v - S.p);                                  // 总功率（同样的平滑）
      var tot = S.p + 1e-12;
      sy[i] = Math.min(1, 2 * (z[4] * z[4] + z[5] * z[5]) / tot);
      bd[i] = Math.min(1, 2 * (w[4] * w[4] + w[5] * w[5]) / tot);
    }
    this.sy.push(sy); this.band.push(bd);
  };

  // ---- FSK ID：图像后面用 1900 / 2100 Hz 发的呼号（格式见 encodeSSTV）。用校验位确认，不会把图像内容误认成呼号。
  SSTVDecoder.prototype.searchFsk = function () {
    var ms = this.ms, f = this.f, bit = 22 * ms, o = this.off || 0, hi = 2100 + o, lo = 1900 + o;
    var t = Math.max(this.fskFrom || 0, f.n - Math.round(60 * this.fs));   // 最多回看 60 秒
    var step = Math.round(ms);
    for (; t + 130 * ms < f.n; t += step) {
      // 2100 Hz 约 100 ms，紧接着 1900 Hz
      if (Math.abs(f.mean(t, t + 20 * ms) - hi) > 70 || Math.abs(f.mean(t + 20 * ms, t + 80 * ms) - hi) > 70) continue;
      // 找 2100 → 1900 的跳变（应在 t 之后约 100 ms 处）
      var best = -1, bv = -1e9;
      for (var e = t + 85 * ms; e < t + 125 * ms; e += ms / 4) {
        var d = f.mean(e - 8 * ms, e) - f.mean(e, e + 8 * ms);
        if (d > bv) { bv = d; best = e; }
      }
      if (bv < 100) continue;
      var r = this.readFsk(best + bit, lo, hi);
      if (r === null) { this.fskFrom = t; return; }   // 数据还不够，等下一批
      if (r) {
        this.fskFrom = Math.round(r.end);
        this.cb.onFskId(r.call, best / this.fs);
        return;
      }
    }
    this.fskFrom = t;
  };
  // 从第一位开始读字符；返回 null 表示还没收全，false 表示不是有效的 FSK ID
  SSTVDecoder.prototype.readFsk = function (b0, lo, hi) {
    var ms = this.ms, f = this.f, bit = 22 * ms, mid = (lo + hi) / 2;
    function chr(i) {
      var v = 0;
      for (var j = 0; j < 6; j++) {
        var a = b0 + (i * 6 + j) * bit;
        if (a + bit > f.n) return -1;
        var m = f.mean(a + 4 * ms, a + bit - 4 * ms);
        if (Math.abs(m - mid) > 260) return -2;   // 既不是 1900 也不是 2100
        if (m < mid) v |= 1 << j;
      }
      return v;
    }
    var first = chr(0);
    if (first === -1) return null;
    if (first !== 0x2A) return false;
    var call = '', ck = 0;
    for (var i = 1; i <= 18; i++) {
      var c = chr(i);
      if (c === -1) return null;
      if (c < 0) return false;
      if (c === 0x01) {
        var sum = chr(i + 1);
        if (sum === -1) return null;
        if (sum !== (ck & 0x3F) || !call) return false;
        return { call: call, end: b0 + (i + 2) * 6 * bit };
      }
      var ch = String.fromCharCode(c + 0x20);
      if (!/[A-Z0-9\/-]/.test(ch)) return false;
      call += ch; ck ^= c;
    }
    return false;
  };
  // 调谐偏差大（> 250 Hz）时：解调器中心挪到 1900 + 偏差，同步检测（1200 + 偏差）也从 from 起重算。
  // 偏差不大时什么都不动，和以前完全一样
  // cen：指定解调中心（AFC 跟漂移时用）；之前的样本按各自当时的中心解读（见 cenHist）
  SSTVDecoder.prototype.recenter = function (off, from, force, cen) {
    var c = cen || 1900 + (Math.abs(off) > 250 ? Math.round(off) : 0), ms = this.ms, R = this.raw;
    from = Math.max(R.base, Math.round(from));
    if (c !== (this.cen || 1900)) {
      this.cen = c; this.redemod(this.cut || 850, from);
      if (this.nd) {   // 双路解调时，850 Hz 那一路也按新中心重解
        var nd = new FreqDemod(this.fs, c, 850), w0 = Math.max(R.base, from - nd.mix.h.length * 2);
        if (from > w0) nd.process(R.slice(w0, from));
        var o = nd.process(R.slice(from, R.n)), F = this.nf.head(from), P = this.npr.head(from), Q = this.npq.head(from);
        F.push(o); P.push(nd.lastRe); Q.push(nd.lastIm); P.cens = cenHist(this.npr, this.nd.center, from, c);
        this.nd = nd; this.nf = F; this.npr = P; this.npq = Q;
      }
    }
    if (Math.abs(off) <= 250 && !this.syOff && !force) return;
    this.syOff = Math.abs(off) > 250 || !!force;
    var sd = this.sd; sd.z = new Float64Array(6); sd.w = new Float64Array(6); sd.p = 0; sd.ph = 0; sd.ph2 = 0;
    var w0 = Math.max(R.base, from - Math.round(100 * ms));
    this.sy = this.sy.head(from); this.band = this.band.head(from);
    if (from > w0) { this.syncSeries(R.slice(w0, from)); this.sy = this.sy.head(from); this.band = this.band.head(from); }   // 预热滤波器
    if (R.n > from) this.syncSeries(R.slice(from, R.n));
  };
  // 数据结束：把剩下的行解出来，并用全部同步脉冲重新校正斜率
  SSTVDecoder.prototype.finish = function () {
    if (this.state === 'image') { this.decodeLines(true); this.done('end'); }
  };

  // ---- VIS 码：1900 Hz 引导 300 ms，1200 Hz 起始位 30 ms，8 位（1100 = 1，1300 = 0，低位在前，第 8 位偶校验），1200 Hz 停止位
  // 窄带检测：返回某频率的单音在 [a, b) 内的“纯度”（该单音功率 / 总功率，纯单音约为 1，噪声接近 0）
  SSTVDecoder.prototype.tone = function (f, a, b) {
    var n0 = Math.max(this.raw.base, Math.round(a)), n1 = Math.min(this.raw.n, Math.round(b)), N = n1 - n0;
    if (N < 16) return 0;
    var x = this.raw.data; n0 -= this.raw.base;   // 原始声音只存原值
    var w = 2 * Math.PI * f / this.fs, re = 0, im = 0, pw = 0, sw = 0;
    for (var i = 0; i < N; i++) {
      var h = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / N), v = x[n0 + i];
      re += h * v * Math.cos(w * i); im -= h * v * Math.sin(w * i);
      pw += v * v; sw += h;
    }
    var amp = 2 * Math.sqrt(re * re + im * im) / sw;
    return pw > 0 ? Math.min(1, amp * amp / 2 / (pw / N)) : 0;
  };
  SSTVDecoder.prototype.visCarrier = function (t, off) {
    var ms = this.ms, R = this.raw;
    if (this.visCar && this.visCar > t) return;
    // 判位音（1100 / 1300 Hz）上正好压着一个稳定的载波：减不得（会连位一起减掉），这次读出的 VIS 码不可信
    var b1 = this.peak(1060 + off, 1140 + off, 5, t - 280 * ms, t - 20 * ms), b3 = this.peak(1260 + off, 1340 + off, 5, t - 280 * ms, t - 20 * ms);
    this.visBitCar = Math.max(b1[1], b3[1]) >= 0.03;
    var pk = this.peak(1130 + off, 1270 + off, 5, t - 280 * ms, t - 20 * ms);   // 只管两个判位音（1100 / 1300）之间的：正好压在判位音上的减掉会连位一起减掉
    if (pk[1] < 0.03 || pk[0] <= 1140 + off || pk[0] >= 1260 + off) return;   // 峰在边上：其实是范围外（判位音上）的载波漏进来的
    var a = Math.max(R.base, Math.round(t - 300 * ms)), b = Math.min(R.n, Math.round(t + 720 * ms)), N = b - a;
    if (N < 400 * ms) return;
    var x = R.data, o = a - R.base, fs = this.fs, proj = function (f) {
      var w = 2 * Math.PI * f / fs, re = 0, im = 0;
      for (var i = 0; i < N; i++) { var v = x[o + i]; re += v * Math.cos(w * i); im -= v * Math.sin(w * i); }
      return [re, im];
    };
    var bf = pk[0], bv = -1;
    for (var df = -6; df <= 6; df += 0.5) { var p0 = proj(pk[0] + df), v0 = p0[0] * p0[0] + p0[1] * p0[1]; if (v0 > bv) { bv = v0; bf = pk[0] + df; } }
    var f0 = bf; for (df = -0.5; df <= 0.5; df += 0.05) { p0 = proj(f0 + df); v0 = p0[0] * p0[0] + p0[1] * p0[1]; if (v0 > bv) { bv = v0; bf = f0 + df; } }
    var pr = proj(bf), ar = 2 * pr[0] / N, ai = 2 * pr[1] / N, w = 2 * Math.PI * bf / fs;
    // 从引导音一直减到已收到的最后一个采样；再把它交给消载波的（它要攒够约 1.4 秒才认得出，这时图像已经开始了——
    // 载波正好压在同步频率上，开头几行的同步全被盖住，行同步一锁错整张图就毁了）
    var M = R.n - a;
    for (var i = 0; i < M; i++) x[o + i] -= ar * Math.cos(w * i) - ai * Math.sin(w * i);
    if (this.tc && !this.tc.tones.some(function (q) { return Math.abs(q.f - bf) < 3; }) && this.tc.tones.length < 4) {
      var ph = (w * M) % (2 * Math.PI);
      this.tc.tones.push({ f: bf, ar: ar, ai: ai, ph: ph, miss: 0 });
    }
    this.redemod(this.cut || 850, a);
    this.recenter(off, a, true);
    this.visCar = R.n;
    if (root.QSODSP_DEBUG) root.QSODSP_DEBUG('viscar', bf.toFixed(2), Math.sqrt(ar * ar + ai * ai).toFixed(3));
  };
  // 在频率范围内找最强的单音
  SSTVDecoder.prototype.peak = function (lo, hi, step, a, b) {
    var best = lo, bv = -1;
    for (var f = lo; f <= hi; f += step) { var v = this.tone(f, a, b); if (v > bv) { bv = v; best = f; } }
    return [best, bv];
  };

  // ---- VIS 码：1900 Hz 引导 300 ms，1200 Hz 起始位 30 ms，8 位（1100 = 1，1300 = 0，低位在前，第 8 位偶校验），1200 Hz 停止位
  SSTVDecoder.prototype.searchVis = function () {
    var ms = this.ms, end = this.raw.n - Math.round(560 * ms), step = Math.round(5 * ms);   // 留足 MMSSTV 16 位扩展 VIS 的长度
    var best = null;
    for (var t = Math.max(this.scanFrom, Math.round(330 * ms)); t < end; t += step) {
      // 粗筛：起始位前 20 ms 是引导音、后 20 ms 是比引导音低 700 Hz 的单音（对方或本机调谐不准时整体偏移，±600 Hz 内都能认；
      // 先在 ±350 Hz 内找，找不到再放宽，偏差不大时和以前一样）
      var L1 = this.peak(1550, 2250, 40, t - 30 * ms, t - 10 * ms);
      if (L1[1] < 0.18) L1 = this.peak(1200, 2600, 40, t - 30 * ms, t - 10 * ms);
      if (L1[1] < 0.18) continue;
      var S1 = this.peak(L1[0] - 900, L1[0] - 500, 40, t + 5 * ms, t + 25 * ms);
      if (S1[1] < 0.18 || Math.abs(L1[0] - S1[0] - 700) > 120) continue;
      // 用 200 ms 引导音精确测出频率偏差（分辨率 5 Hz）
      var LP = this.peak(L1[0] - 80, L1[0] + 80, 5, t - 220 * ms, t - 20 * ms);
      if (LP[1] < 0.15) continue;
      var off = LP[0] - 1900;
      // 引导音正好和一个被抵消掉的干扰载波重合（引导音也被抵消了一部分，量不准）：改用 30 ms 起始位（1200 Hz）量偏差
      if (this.tc && this.tc.tones.some(function (q) { return Math.abs(q.f - LP[0]) < 30; })) {
        var SP = this.peak(S1[0] - 60, S1[0] + 60, 5, t + 3 * ms, t + 27 * ms);
        if (SP[1] >= 0.15) off = SP[0] - 1200;
      }
      // 引导音期间 1130–1270 Hz 还有一个稳定的单音：是干扰载波（录音一开头就是 VIS，消载波的还没来得及跟上），
      // 它会漏进 1100 / 1300 Hz 的判位、把 VIS 读错。用引导音到 VIS 结束这近一秒整段拟合出它，从原始声音里减掉再判位
      this.visCarrier(t, off);
      // 精确定位起始位开头（±12 ms 内，1200 Hz 单音出现的上升沿）
      var bestT = t, bestEdge = -Infinity;
      for (var d = -12 * ms; d <= 12 * ms; d += ms) {
        var e = this.tone(1200 + off, t + d, t + d + 20 * ms) - this.tone(1200 + off, t + d - 20 * ms, t + d) +
          this.tone(1900 + off, t + d - 20 * ms, t + d) - this.tone(1900 + off, t + d, t + d + 20 * ms);
        if (e > bestEdge) { bestEdge = e; bestT = t + d; }
      }
      var self = this, weak = [], readBit = function (i) {
        var a0 = bestT + (30 + 30 * i + 5) * ms, a1 = a0 + 20 * ms, p1 = self.tone(1100 + off, a0, a1), p0 = self.tone(1300 + off, a0, a1);
        if (Math.max(p1, p0) < 0.05) weak.push(i);   // 这一位两个音都没有：信号刚好掉了一下
        return p1 > p0 ? 1 : 0;
      };
      var b, raw = 0, ones = 0, nbits = 8;
      for (b = 0; b < 8; b++) { var bit = readBit(b); raw |= bit << b; ones += bit; }
      // 只掉了一位而校验不对：按偶校验把这一位补回来（卫星过境时的短暂衰落常见）
      if (ones % 2 !== 0 && weak.length === 1 && weak[0] < 8) { raw ^= 1 << weak[0]; ones += (raw >> weak[0]) & 1 ? 1 : -1; }
      // MMSSTV 扩展 VIS：第一个字节为 0x23，紧接着再发 8 位（不带校验），共 16 位后才是停止位
      if (raw === 0x23) { for (b = 0; b < 8; b++) raw |= readBit(8 + b) << (8 + b); nbits = 16; }
      var stopAt = function (k) { return self.tone(1200 + off, bestT + (30 + 30 * k + 5) * ms, bestT + (30 + 30 * k + 25) * ms); };
      var extra = 0, stop = stopAt(nbits);
      // 有的发送端（实测某业余卫星）在 8 位之后多发一个 0 位（1300 Hz）才是停止位：也认
      if (stop < 0.12 && nbits === 8 && weak.length <= 1 && readBit(8) === 0 && weak.indexOf(8) < 0 && stopAt(9) >= 0.12) { extra = 1; stop = stopAt(9); }
      if (stop < 0.12) continue;
      if (weak.length > 1) continue;   // 不止一位是空的：不是 VIS（噪声或别的信号碰巧像）
      if (nbits === 8 && ones % 2 !== 0) continue;   // 校验失败
      best = { t: bestT, code: nbits === 8 ? raw & 0x7F : raw, off: off, len: (60 + 30 * (nbits + extra)) * ms };
      if (root.QSODSP_DEBUG) root.QSODSP_DEBUG('vis', best.code, 'extra', extra, 'weak', weak.join(','), 't', Math.round(bestT), 'stop', stop.toFixed(2));
      break;
    }
    if (!best) { this.scanFrom = Math.max(this.scanFrom, end); return; }
    if (Math.abs(best.off) > 600) {
      if (this.cb.onError && (this.lastErr == null || this.lastErr < best.t - 5000 * ms)) { this.lastErr = best.t; this.cb.onError('收到 SSTV 的 VIS 码，但频率偏了约 ' + Math.round(best.off) + ' Hz（超出 ±600 Hz），请把收信机调准后再试'); }
      this.scanFrom = best.t + Math.round(best.len);
      return;
    }
    var m = this.forced || MODES[best.code];
    if (!m) {
      // 判位音上压着干扰载波读错的码：不提示（没有 VIS 的那条路照样会按同步脉冲认出模式出图）
      if (this.visBitCar) { this.scanFrom = best.t + Math.round(best.len); return; }
      if (this.cb.onError && (this.lastErr == null || this.lastErr < best.t - 5000 * ms)) { this.lastErr = best.t; this.cb.onError('收到未知的 VIS 码 ' + (best.code > 255 ? '0x' + best.code.toString(16).toUpperCase() : best.code) + '，可以手动选择模式'); }
      this.scanFrom = best.t + Math.round(best.len);
      return;
    }
    this.off = best.off; if (this.tc) this.tc.offset = this.off;   // 保护频率跟着调谐偏差走
    this.recenter(this.off, best.t + best.len - 20 * ms);
    // 引导音（稳定的 1900 Hz）上频率读数的抖动：用来判断信号好坏，决定解调能跟多快
    var Fq = this.f, lv = [], la = best.t - 260 * ms, lb = best.t - 30 * ms;
    for (var q = la; q < lb; q += ms) lv.push(Fq.mean(q, q + ms));
    lv.sort(function (a, b) { return a - b; });
    var med = lv[lv.length >> 1] || 1900, dev = lv.map(function (v) { return Math.abs(v - med); }).sort(function (a, b) { return a - b; });
    this.jit = dev.length ? dev[dev.length >> 1] : 0;
    if (root.QSODSP_DEBUG) root.QSODSP_DEBUG('jitter', this.jit);
    this.pending = { m: m, t0: best.t + best.len + (m.scottie ? 9 * ms : 0), code: best.code, after: best.t + best.len };
    this.confirm();
  };

  // VIS 之后确认确实有图像同步脉冲（数据不够时等下一批）
  SSTVDecoder.prototype.confirm = function () {
    var p = this.pending, ms = this.ms, P = p.m.line * ms, stage = p.stage || 0, k = [4, 8, 16, 32, 64, 128][stage], need = [2, 3, 5, 8, 12, 20][stage];
    if (this.f.n < p.t0 + k * P + 20 * ms) { this.state = 'confirm'; return; }
    this.mode = p.m; this.period = P; this.t0 = p.t0;
    var hits = 0;
    for (var n = 0; n < k; n++) if (this.findSync(p.t0 + (n * p.m.line + p.m.syncAt) * ms) >= 0) hits++;
    var stk = this.stackSync(p.t0, k);
    if (root.QSODSP_DEBUG) root.QSODSP_DEBUG('confirm', p.m.name, hits, k, Math.round(p.t0), this.off, stk.s.toFixed(3));
    this.mode = null;
    // VIS 收到了、开头几行却找不到几个同步：可能刚好碰上衰落（卫星过境常见），逐步多看几行
    // （4 → 8 → … → 128 行，约要 1/6 的同步对得上；最多等约 25 秒），图像从 VIS 处开始，前面的行照样补画
    var nk = [4, 8, 16, 32, 64, 128][stage + 1];
    // 叠加后的反差：纯噪声实测 < 0.03，真实弱信号 0.15 以上
    var ok = hits >= need || stk.s >= (k <= 4 ? 0.15 : 0.08);
    if (!ok && (hits >= 1 || stk.s >= 0.04) && nk && nk * P <= 25000 * ms) { p.stage = stage + 1; this.state = 'confirm'; return; }
    this.pending = null;
    if (ok) this.start(p.m, p.t0 + (hits < need ? stk.d : 0), p.code);
    else { this.state = 'search'; this.off = 0; this.recenter(0, p.after); this.scanFrom = Math.round(p.after); }
  };

  // 把 k 行同步位置上的“1200 Hz 能量占比反差”叠加平均（允许整体错开几毫秒）：
  // 单行淹没在噪声里找不到，叠加多行后真同步会冒出来，噪声则互相抵消
  SSTVDecoder.prototype.stackSync = function (t0, k) {
    var m = this.mode, Y = this.sy, ms = this.ms, L = m.syncLen * ms, side = Math.min(3 * ms, L / 2), sh = this.syShift, best = -Infinity, bd = 0;
    var win = Math.min(12, m.syncLen * 1.5) * ms;
    for (var d = -win; d <= win; d += ms / 2) {
      var s = 0;
      for (var n = 0; n < k; n++) { var u = t0 + (n * m.line + m.syncAt) * ms + d + sh; s += Y.mean(u, u + L) - 0.5 * (Y.mean(u - side, u) + Y.mean(u + L, u + L + side)); }
      if (s / k > best) { best = s / k; bd = d; }
    }
    return { s: best, d: bd };
  };
  // 手动指定模式且没有 VIS 时：用连续的同步脉冲定位起点
  SSTVDecoder.prototype.searchSync = function () {
    var m = this.forced, F = this.f, ms = this.ms, P = m.line * ms, L = m.syncLen * ms;
    var from = Math.max(this.scanFrom, 0), end = F.n - Math.round(3 * P);
    for (var t = from; t < end; t += Math.max(1, Math.round(ms / 2))) {
      if (!(F.mean(t, t + L) < 1300)) continue;
      if (!(F.mean(t + P, t + P + L) < 1300 && F.mean(t + 2 * P, t + 2 * P + L) < 1300)) continue;
      if (!(F.mean(t + L + 1 * ms, t + P - 2 * ms) > 1400)) continue;
      this.start(m, t - m.syncAt * ms, null);
      return;
    }
    this.scanFrom = Math.max(from, end);
  };

  // 解调速度按模式定：一个像素越短，频率要跟得越快，否则快速模式（Martin M2、PD 120 等）的细节会被抹糊。
  // 截止频率约为“0.45 / 像素时长”，限制在 850–2000 Hz（慢速模式保持原来的 850 Hz，抗噪更好）
  function demodCut(m) {
    var tpx = Infinity;
    m.segs.forEach(function (sg) { if (/^(G|B|R|Y|Y0|Y1)$/.test(sg[0])) tpx = Math.min(tpx, sg[1] / m.w); });
    m.tpx = isFinite(tpx) ? tpx : 0.5;
    return isFinite(tpx) ? Math.max(850, Math.min(2000, 0.45 / (tpx / 1000))) : 850;
  }
  SSTVDecoder.prototype.redemod = function (cut, from) {
    var fs = this.fs, nd = new FreqDemod(fs, this.cen || 1900, cut), taps = nd.mix.h.length, R = this.raw, i0 = Math.max(R.base, Math.round(from)), b0 = this.f.base;
    var w0 = Math.max(R.base, i0 - taps * 2);
    if (i0 > w0) nd.process(R.slice(w0, i0));            // 预热滤波器
    var out = nd.process(R.slice(i0, R.n)), F = this.f.head(i0), P1 = this.pr.head(i0), P2 = this.pq.head(i0);
    F.push(out); P1.push(nd.lastRe); P2.push(nd.lastIm); P1.cens = cenHist(this.pr, this.demod.center, i0, nd.center);
    if (cut > 880 && !this.nd && this.cb.dual !== false) { this.nf = this.f; this.npr = this.pr; this.npq = this.pq; this.nd = this.demod; }
    else if (cut <= 880) { this.nd = this.nf = this.npr = this.npq = null; }
    this.f = F; this.pr = P1; this.pq = P2; this.demod = nd; this.cut = cut;
  };
  // 按信号强度加权的平均频率：Σ z[n]·conj(z[n-1]) 的角度。回声、衰落把信号抵消得很弱时，瞬时频率乱跳，
  // 但那几个点的向量很短、几乎不影响结果；噪声里的“咔嗒”尖峰也一样
  SSTVDecoder.prototype.applyEcho = function (e) {
    var fs = this.fs, R = this.raw, from = Math.max(R.base, Math.round(this.t0 - 50 * this.ms)), self = this;
    function remake(cut, F0, P0, Q0) {
      var nd = new FreqDemod(fs, self.cen || 1900, cut), taps = nd.mix.h.length, w0 = Math.max(R.base, from - taps * 2), b0 = F0.base;
      if (from > w0) nd.process(R.slice(w0, from));
      nd.setEcho(e);
      var out = nd.process(R.slice(from, R.n)), F = F0.head(from), P = P0.head(from), Q = Q0.head(from);
      F.push(out); P.push(nd.lastRe); Q.push(nd.lastIm); P.cens = cenHist(P0, P0.cens ? P0.cens[P0.cens.length - 1][1] : self.cen || 1900, from, nd.center);
      return [nd, F, P, Q];
    }
    var r = remake(this.cut || 850, this.f, this.pr, this.pq); this.demod = r[0]; this.f = r[1]; this.pr = r[2]; this.pq = r[3];
    if (this.nd) { r = remake(850, this.nf, this.npr, this.npq); this.nd = r[0]; this.nf = r[1]; this.npr = r[2]; this.npq = r[3]; }
    this.echo = e;
    // 逆滤波会带来一点群延时：同步后沿按新的解调结果重新测，水平位置跟着校正
    var self2 = this; this.edges = []; this.syncs.forEach(function (p) { var eo = self2.edgeAt(p[1]); if (eo != null) self2.edges.push(eo); });
    this.ecorr = median(this.edges.slice(-80));
    // 频漂跟踪也按新的解调结果从头量（逆滤波会让同步上量到的频率整体变一点，新旧混着用会被当成一次跳变）
    if (this.afcOff0 != null) {
      // 重放时只算各行偏差、不挪同步检测（同步位置都已找到）；重放完偏差和之前不一样，再从下一行起挪一次
      var sy = this.syncs.slice(), off1 = this.off; this.off = this.afcOff0; this.afcM = null; this.afcRef = null; this.lineOff = null;
      this.afcReplay = true; sy.forEach(function (p) { self2.afc(p[0], p[1]); }); this.afcReplay = false;
      if (this.off !== off1) { if (this.tc) this.tc.offset = this.off; this.recenter(this.off, this.lineStart(this.next) - 20 * this.ms, true, 1900 + (Math.abs(this.off) > 100 ? Math.round(this.off) : 0)); }
    }
    // 噪声实测和已画的行按新的解调结果重来
    this.noise = []; this.lws = [];
    for (var n = 0; n < this.next; n++) { this.lineWeight(n); this.renderLine(n); if (this.cb.onLine) this.cb.onLine(this, n); }
  };
  // 随图像推进估计几次反射（开始后第 2–10、10–18、20–28、40–48 秒）：图像顶部常是均匀背景、明暗跳变少，估不准，
  // 后面内容丰富了再估；保留改善最大的一次，改善不够（幅度起伏少不到 ECHO_MIN）就不动
  var ECHO_WIN = [[2, 10], [10, 18], [20, 28], [40, 48]];
  SSTVDecoder.prototype.checkEcho = function (final) {
    if (this.cb.echo === false) return;
    var ms = this.ms, end = this.t0 + this.mode.rows * this.period, k = this.echoTry || 0;
    while (k < ECHO_WIN.length) {
      var a = this.t0 + ECHO_WIN[k][0] * 1000 * ms, b = Math.min(this.t0 + ECHO_WIN[k][1] * 1000 * ms, end);
      if (b - a < 3000 * ms) { k = ECHO_WIN.length; break; }        // 图像不够长了
      if (this.raw.n < b) { if (!final) break; b = this.raw.n; if (b - a < 3000 * ms) { k = ECHO_WIN.length; break; } }
      k++; this.echoTry = k;
      var e = estimateEcho(this.raw.slice(a, b), this.fs);
      // 每一窗提出一组候选；所有候选放到目前全部窗口上一起打分（单看一窗容易被内容骗）
      var W = this.echoWins || (this.echoWins = []), C = this.echoCands || (this.echoCands = []);
      W.push({ zr: e.zr, zi: e.zi, base: e.base }); if (e.d > 0) C.push({ d: e.d, cr: e.cr, ci: e.ci, mag: e.mag, ms: e.ms });
      var pick = null;
      C.forEach(function (c) {
        var g = 0, lo = Infinity; c.per = [];
        W.forEach(function (w) { var v = w.base > 0 ? 1 - echoScore(w.zr, w.zi, c.d, c.cr, c.ci, 3) / w.base : 0; g += v; lo = Math.min(lo, v); c.per.push(v); });
        c.gain = g / W.length; c.low = lo; if (!pick || c.gain > pick.gain) pick = c;
      });
      if (root.QSODSP_DEBUG) root.QSODSP_DEBUG('echo', e.ms.toFixed(2), e.mag.toFixed(2), e.gain.toFixed(3), pick ? 'pick ' + pick.ms.toFixed(2) + ' ' + pick.gain.toFixed(3) + ' [' + pick.per.map(function (v) { return v.toFixed(2); }).join(',') + ']' : '');
      var thr = root.QSODSP_ECHO_MIN != null ? root.QSODSP_ECHO_MIN : ECHO_MIN;
      // 第一窗（图像顶部）常是均匀背景，不算；其后至少 2 窗、且每一窗都要有足够改善，才认为是真实存在的反射
      var rest = pick ? pick.per.slice(1) : [], okAll = rest.length >= 2 && Math.min.apply(null, rest) >= thr && pick.per[0] > -0.05;
      var want = pick && okAll ? pick : null;
      if (want !== (this.echo || null) && (want || this.echo)) this.applyEcho(want);
    }
    this.echoTry = k;
  };
  var ECHO_MIN = 0.12;
  // 解调中心的历史：图像中途挪过中心（AFC 跟漂移），之前的样本仍按当时的中心解读
  function cenHist(P, oldC, from, c) { return (P.cens || [[-Infinity, oldC]]).filter(function (e) { return e[0] < from; }).concat([[from, c]]); }
  function wmean(F, P, Q, c, fs, a, b) {
    if (P.cens) for (var k = P.cens.length - 1; k >= 0; k--) if (P.cens[k][0] <= a) { c = P.cens[k][1]; break; }
    var re = P.mean(a, b), im = Q.mean(a, b);
    if (!(re * re + im * im > 0)) return F.mean(a, b);
    return c + fs / (2 * Math.PI) * Math.atan2(im, re);
  }
  SSTVDecoder.prototype.fmean = function (a, b) {
    var v = wmean(this.f, this.pr, this.pq, this.demod.center, this.fs, a, b), k = this.lw;
    if (!this.nd || k == null || k >= 1) return v;
    var u = wmean(this.nf, this.npr, this.npq, this.nd.center, this.fs, a, b);
    return u + (v - u) * k;
  };
  // 快速解调的实际噪声：同步脉冲中段本该是一条平线，按像素宽度取若干小段平均，看它们散得多开（Hz）。
  // 引导音上的抖动看不出回声（稳定单音不受回声影响），实拍录音里常常引导音很稳、图像却满是颗粒；
  // 所以每行都在图像进行中实测，噪声小用快速解调（细节清楚），噪声大逐渐换回 850 Hz（干净）
  SSTVDecoder.prototype.lineNoise = function (st) {
    var m = this.mode, ms = this.ms, a = st + m.syncAt * ms + 1.2 * ms, b = st + (m.syncAt + m.syncLen) * ms - 1.2 * ms, pw = m.tpx * ms * 1.5, v = [];
    var self = this;
    function sd(F, P, Q, c) {
      var v = [];
      for (var t = a; t + pw <= b; t += pw / 2) v.push(wmean(F, P, Q, c, self.fs, t, t + pw));
      if (v.length < 3) return null;
      var mu = 0, q = 0; v.forEach(function (x) { mu += x; }); mu /= v.length; v.forEach(function (x) { q += (x - mu) * (x - mu); });
      return Math.sqrt(q / (v.length - 1));
    }
    var w = sd(this.f, this.pr, this.pq, this.demod.center);
    // 音量过大削波时，1200 Hz 同步脉冲的 3 次谐波（3600 Hz）落进快速解调的通带，同步上的读数来回跳，会被误当成噪声大。
    // 850 Hz 那一路看不到这个谐波：真噪声在快速一路上最多约是它的 2.4 倍，超过 3 倍的部分不算
    if (w != null && this.nd) { var n2 = sd(this.nf, this.npr, this.npq, this.nd.center); if (n2 != null) w = Math.min(w, 3 * n2); }
    return w;
  };
  // ---- 没有 VIS（录音 / 视频从图像中间开始、VIS 被切掉或没收到）：找等间隔的 1200 Hz 同步脉冲，
  // 按行周期和脉冲长度在模式表里对上号，连续 8 行以上对得上才开始，从对上的那一行往下画
  SSTVDecoder.prototype.searchNoVis = function () {
    var ms = this.ms, Y = this.sy, n = Y.n, step = Math.round(0.5 * ms);
    if (n < 6000 * ms) return;
    var from = Math.max(this.nvFrom || 0, n - Math.round(20000 * ms));
    if (n - from < 1500 * ms) return;
    var pulses = this.nvPulses || (this.nvPulses = []), t = from, on = -1;
    for (; t < n - step; t += step) {
      var v = Y.mean(t, t + step);
      if (v > 0.45) { if (on < 0) on = t; }
      else if (on >= 0) { if (t - on >= 3 * ms && t - on <= 32 * ms) pulses.push([on, t - on]); on = -1; }
    }
    this.nvFrom = on >= 0 ? on : t;
    while (pulses.length && pulses[0][0] < n - 20000 * ms) pulses.shift();
    if (pulses.length < 9) { this.huntOff(n); return; }
    var best = null, codes = Object.keys(MODES);
    for (var ci = 0; ci < codes.length; ci++) {
      var m = MODES[codes[ci]], P = m.line * ms, Ls = m.syncLen * ms;
      if (!m.syncLen || m.line < 100) continue;
      var cand = pulses.filter(function (p) { return p[1] > 0.6 * Ls && p[1] < 1.6 * Ls; });
      if (cand.length < 9) continue;
      for (var a = 0; a < cand.length - 8; a++) {
        var t0 = cand[a][0], hits = 0, miss = 0, last = t0, k = 1, j = a + 1;
        while (k < 60 && j < cand.length) {
          var exp = t0 + k * P, tol = 1.5 * ms + 0.01 * k * P;
          while (j < cand.length && cand[j][0] < exp - tol) j++;
          if (j < cand.length && Math.abs(cand[j][0] - exp) <= tol) { hits++; last = cand[j][0]; j++; } else { miss++; if (miss > 3 && miss > hits / 3) break; }
          if (exp > n) break;
          k++;
        }
        if (hits >= 8 && hits >= 0.75 * (hits + miss) && (!best || hits > best.hits || (hits === best.hits && Math.abs(cand[a][1] - Ls) < best.dl))) best = { m: m, code: +codes[ci], t: t0, hits: hits, dl: Math.abs(cand[a][1] - Ls) };
        if (best && best.m === m) break;
      }
    }
    if (!best) { this.huntOff(n); return; }
    // 调谐偏差：同步脉冲里的频率应为 1200 Hz
    var fl = [], F = this.f, Ls2 = best.m.syncLen * ms;
    for (var q = 0; q < 8; q++) fl.push(F.mean(best.t + q * best.m.line * ms + 0.25 * Ls2, best.t + q * best.m.line * ms + 0.75 * Ls2));
    fl.sort(function (x, y) { return x - y; });
    var off = fl[fl.length >> 1] - 1200;
    // 用宽带解调量这串脉冲所在行里“最低的那段频率”：同步总比图像最暗的黑色还低 300 Hz。
    // 调谐偏得多时（比如 -420 Hz），图像里的黑色正好落在 1200 Hz 附近，会被当成同步；真同步在更低处
    var sh = this.syncHz(best), o2 = sh ? sh.low - 1200 : off;
    if (root.QSODSP_DEBUG) root.QSODSP_DEBUG('novis', best.m.name, best.hits, 'F', Math.round(off), 'sh', sh && Math.round(sh.low), sh && Math.round(sh.pulse), 'cur', this.off);
    var nvSkip = function (self) {
      // 等间隔的脉冲对上了某种模式，但频率偏得太多：硬解只会出错图，提示调准
      if (self.cb.onError && (self.lastErr == null || self.lastErr < best.t - 10000 * ms)) { self.lastErr = best.t; self.cb.onError('像是 SSTV 信号（没收到 VIS），但频率偏了约 ' + Math.round(o2) + ' Hz，超出能可靠识别的范围（±600 Hz），请把收信机调准后再试'); }
      self.nvPulses = []; self.nvFrom = Math.round(best.t + 8 * best.m.line * ms); self.nvRetune = 0;
    };
    if (Math.abs(o2) > 600) { nvSkip(this); return; }
    if (sh && (sh.pulse - sh.low > 150 || Math.abs(o2 - (this.off || 0)) > 80)) {
      // 同步检测对着的频率不对（找到的可能是图像的黑色）：按量到的偏差重调同步检测，回头把最近 20 秒重找一遍
      if ((this.nvRetune || 0) >= 2) { nvSkip(this); return; }
      this.nvRetune = (this.nvRetune || 0) + 1;
      this.off = o2; if (this.tc) this.tc.offset = o2;
      this.recenter(o2, Math.max(this.raw.base, n - Math.round(20000 * ms)), true);
      this.nvPulses = []; this.nvFrom = 0;
      return;
    }
    this.nvRetune = 0;
    if (!(Math.abs(off) < 250 && Math.abs(o2 - off) < 100)) off = o2;   // 解调读数可信（偏差不大、与宽带量的一致）时照旧用它
    this.recenter(off, best.t - best.m.syncAt * ms - 50 * ms);
    this.off = off; if (this.tc) this.tc.offset = off;
    var med = fl[fl.length >> 1], dv = fl.map(function (x) { return Math.abs(x - med); }).sort(function (x, y) { return x - y; });
    this.jit = dv[dv.length >> 1] * 2;
    this.pulses = null; this.nvPulses = []; this.nvFrom = 0;
    this.noVis = true;
    this.start(best.m, best.t - best.m.syncAt * ms, best.code);
  };
  // 没有 VIS 时估调谐偏差：同步检测只看 1200 + 当前偏差附近，偏了 100 Hz 以上就一个同步脉冲也找不到（以前就此空转、不出图也不报错）。
  // 每过 3 秒，用宽带解调把最近 4 秒分成 0.5 秒一段，取每段里持续 4 ms、频率最低的那一段：SSTV 每行都有同步，
  // 它就是每行里最低的音（比最暗的黑色还低 300 Hz），各段的最低值应该很一致；噪声、话音的最低值则东一个西一个。
  // 量出的同步频率和当前设的差 80 Hz 以上：按它重调同步检测、把最近 20 秒重找一遍；超出 ±600 Hz 则提示调准
  SSTVDecoder.prototype.huntOff = function (n) {
    var ms = this.ms, R = this.raw;
    if (n - (this.huntAt || 0) < 3000 * ms) return false;
    this.huntAt = n;
    var a0 = Math.max(R.base, n - Math.round(4000 * ms));
    if (n - a0 < 2000 * ms) return false;
    var dm = new FreqDemod(this.fs, 1500, 1300), F = dm.process(R.slice(a0, n)), cs = new Float64Array(F.length + 1), i;
    for (i = 0; i < F.length; i++) cs[i + 1] = cs[i] + F[i];
    var w = Math.max(4, Math.round(4 * ms)), blk = Math.round(500 * ms), mins = [], all = [];
    for (var b0 = Math.round(50 * ms); b0 + blk <= F.length - w; b0 += blk) {
      var mn = Infinity;
      for (i = b0; i < b0 + blk; i += 2) { var v = (cs[i + w] - cs[i]) / w; if (v < mn) mn = v; }
      mins.push(mn);
    }
    for (i = 0; i < F.length; i += 16) all.push(F[i]);
    if (mins.length < 5) return false;
    var srt = function (x) { return x.slice().sort(function (p, q) { return p - q; }); }, sm = srt(mins), med = sm[sm.length >> 1];
    var dev = srt(mins.map(function (x) { return Math.abs(x - med); }))[mins.length >> 1], sa = srt(all), mid = sa[sa.length >> 1];
    // 各段最低值很一致、没贴着解调下限、整体频率明显高于它（图像在同步之上 300–1100 Hz）：才是 SSTV 的同步
    if (!(dev < 35 && med > 400 + 60 && mid - med > 250 && mid - med < 1300)) return false;
    var off = Math.round(med - 1200);
    if (root.QSODSP_DEBUG) root.QSODSP_DEBUG('hunt', 'sync', Math.round(med), 'dev', Math.round(dev), 'mid', Math.round(mid), 'off', off, 'cur', this.off || 0);
    if (Math.abs(off) > 600) {
      if (this.cb.onError && (this.lastErr == null || this.lastErr < n - 10000 * ms)) { this.lastErr = n; this.cb.onError('像是 SSTV 信号（没收到 VIS），但频率偏了约 ' + off + ' Hz，超出能可靠识别的范围（±600 Hz），请把收信机调准后再试'); }
      return true;
    }
    if (Math.abs(off - (this.off || 0)) <= 80) { this.huntPrev = null; return false; }
    // 旁边有正在消除的干扰载波：量到的最低频率可能被它带偏，不改
    if (this.tc && this.tc.tones.some(function (q) { return Math.abs(q.f - med) < 120; })) return false;
    // 连续两次（相隔 3 秒）量得一致才改，免得一次碰巧的读数把对的偏差改错
    var prev = this.huntPrev; this.huntPrev = off;
    if (prev == null || Math.abs(prev - off) > 30) return false;
    this.huntPrev = null;
    this.off = off; if (this.tc) this.tc.offset = off;
    var from = Math.max(R.base, n - Math.round(20000 * ms));
    this.recenter(off, from, true);
    this.nvPulses = []; this.nvFrom = from; this.nvRetune = 0;
    return false;
  };
  // 没有 VIS 时核对找到的那串脉冲：用宽带解调（约 250–2650 Hz）量两样东西——
  //   pulse：这些脉冲本身的频率（8 行中位数）；low：每一行里持续约 0.6 个同步长度、频率最低的那段（8 行中位数）。
  // 真同步就是每行里最低的音（比最暗的黑色还低 300 Hz），两者应一致；pulse 明显高于 low，说明找到的是图像里的黑色
  // （调谐偏低 400 多 Hz 时黑色正好落到 1200 Hz 附近），真同步在 low。模式认错了（行周期不对）也不影响 low：每段都至少含一个真同步
  SSTVDecoder.prototype.syncHz = function (b) {
    var ms = this.ms, P = b.m.line * ms, Ls = b.m.syncLen * ms, R = this.raw;
    var a0 = Math.max(R.base, Math.round(b.t - 0.25 * P)), a1 = Math.min(R.n, Math.round(b.t + 8.25 * P));
    var lines = Math.floor((a1 - a0) / P);
    if (lines < 5) return null;
    var dm = new FreqDemod(this.fs, 1350, 1300), F = dm.process(R.slice(a0, a1)), cs = new Float64Array(F.length + 1), i;
    for (i = 0; i < F.length; i++) cs[i + 1] = cs[i] + F[i];
    var w = Math.max(4, Math.round(0.6 * Ls)), dly = (dm.mix.h.length - 1) / 2, lo = [], pu = [], off0 = b.t - a0, rad = Math.max(Ls, 15 * ms) + dly, v;
    for (var q = 0; q < lines; q++) {
      var mn = Infinity, s0 = Math.round(q * P), s1 = Math.min(F.length - w, Math.round((q + 1) * P));
      for (i = s0; i < s1; i++) { v = (cs[i + w] - cs[i]) / w; if (v < mn) mn = v; }
      if (isFinite(mn)) lo.push(mn);
      // 找到的脉冲附近（前后各约一个同步长度，检测有群时延）最低的那段
      var pm = Infinity, pa = Math.max(0, Math.round(off0 + q * P - rad)), pb = Math.min(F.length - w, Math.round(off0 + q * P + rad));
      for (i = pa; i < pb; i++) { v = (cs[i + w] - cs[i]) / w; if (v < pm) pm = v; }
      if (isFinite(pm)) pu.push(pm);
    }
    var med = function (x) { x.sort(function (p, q) { return p - q; }); return x.length ? x[x.length >> 1] : 0; };
    return lo.length >= 5 && pu.length >= 5 ? { low: med(lo), pulse: med(pu) } : null;
  };
  SSTVDecoder.prototype.start = function (m, t0, code) {
    // 信号好（引导音上频率读数抖动 < 5 Hz）才用快速解调；噪声大（> 15 Hz）时保持原来的 850 Hz，噪声不会被放大
    var want = demodCut(m), j = this.jit || 0, k = j <= 5 ? 1 : j >= 15 ? 0 : (15 - j) / 10;
    want = 850 + (want - 850) * k;
    if (Math.abs(want - (this.cut || 850)) > 30) this.redemod(want, t0 - 50 * this.ms);
    this.state = 'image'; this.mode = m; this.t0 = t0; this.period = m.line * this.ms; this.next = 0;
    this.syncs = []; this.lost = 0; this.afcM = null; this.afcRef = null; this.lineOff = null; this.afcOff0 = null; this.edges = []; this.ecorr = 0; this.r36v = null; this.noise = []; this.lw = null; this.lws = []; this.echoTry = 0; this.echoWins = []; this.echoCands = [];
    this.img = new Uint8ClampedArray(m.w * m.h * 4);
    this.chroma = [];
    // 亮度 + 色差模式：先按窄范围显示，边收边看发送方实际用哪种（decideRange）
    this.range = this.cb.range || 'studio'; this.rawY = /^(yuv|pd|r36)$/.test(m.color) ? new Uint8ClampedArray(m.w * m.h) : null;
    if (this.echo) { this.applyEcho(null); this.echo = null; }   // 上一幅图的反射参数不沿用，这幅重新估
    if (this.cb.dual === false && this.nd) this.nd = this.nf = this.npr = this.npq = null;   // 设备跟不上时只留一路解调
    if (this.cb.onStart) this.cb.onStart(m, code);
  };

  // 在预计位置附近找同步脉冲的起点：取“脉冲内平均频率”与“两侧平均频率”反差最大的位置
  // 同步脉冲按“1200 Hz 窄带能量占总能量的比例”来找，而不是看解调出的频率高低：
  // 图像里的黑色（1500 Hz）几乎没有 1200 Hz 成分，不会被当成同步（以前会，整行错位、出现一大块品红 / 青色）；
  // 扬声器对着麦克风时的回声只改变能量、不改变频率，同步照样找得到
  SSTVDecoder.prototype.findSync = function (expected) {
    var Y = this.sy, ms = this.ms, L = this.mode.syncLen * ms, side = Math.min(3 * ms, L / 2), win = Math.min(12, this.mode.syncLen * 1.5) * ms;
    var sh = this.syShift, best = -1, bestScore = -Infinity, bestIn = 0, sc = [];
    var t0 = Math.round(expected - win), t1 = Math.round(expected + win);
    for (var t = t0; t <= t1; t++) {
      var u = t + sh, inside = Y.mean(u, u + L), around = 0.5 * (Y.mean(u - side, u) + Y.mean(u + L, u + L + side));
      var score = inside - around; sc.push(score);
      if (score > bestScore) { bestScore = score; best = t; bestIn = inside; }
    }
    if (!(bestIn > 0.35 && bestScore > 0.15)) return -1;
    // 抛物线插值，定位到小于一个采样
    var k = best - t0;
    if (k > 0 && k < sc.length - 1) { var y0 = sc[k - 1], y1 = sc[k], y2 = sc[k + 1], den = y0 - 2 * y1 + y2; if (den < 0) best += Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)); }
    return best;
  };

  // 按已找到的同步脉冲做线性拟合（稳健：去掉偏差最大的点后再拟合），修正采样率偏差造成的倾斜
  SSTVDecoder.prototype.fit = function () {
    var pts = this.syncs, nominal0 = this.mode.line * this.ms;
    if (pts.length < 6) {
      // 刚开始只有几个同步脉冲：先用首尾两点估计行周期，跟上时钟偏差（长行模式每行漂移可达几毫秒）
      if (pts.length >= 2) {
        var p0 = pts[0], p1 = pts[pts.length - 1];
        if (p1[0] > p0[0]) {
          var per = (p1[1] - p0[1]) / (p1[0] - p0[0]);
          if (Math.abs(per / nominal0 - 1) < 0.02) { this.period = per; this.t0 = p0[1] - p0[0] * per - this.mode.syncAt * this.ms; }
        }
      }
      return;
    }
    function lsq(arr) {
      var n = arr.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
      arr.forEach(function (p) { sx += p[0]; sy += p[1]; sxx += p[0] * p[0]; sxy += p[0] * p[1]; });
      var b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
      return [(sy - b * sx) / n, b];
    }
    var ab = lsq(pts);
    for (var it = 0; it < 2; it++) {
      var res = pts.map(function (p) { return Math.abs(p[1] - (ab[0] + ab[1] * p[0])); });
      var sorted = res.slice().sort(function (a, b) { return a - b; }), lim = Math.max(sorted[Math.floor(sorted.length * 0.7)] * 2.5, this.ms * 0.6);
      var keep = pts.filter(function (p, i) { return res[i] <= lim; });
      if (keep.length < 6) break;
      ab = lsq(keep);
    }
    var nominal = this.mode.line * this.ms;
    if (Math.abs(ab[1] / nominal - 1) < 0.02) { this.period = ab[1]; this.t0 = ab[0] - this.mode.syncAt * this.ms; }
  };

  // 逐行时间基准：全局行周期 + 每行同步偏差的中值滤波（保留音频断续造成的跳变，滤掉噪声抖动）
  SSTVDecoder.prototype.retime = function () {
    var P = this.period, sa = this.mode.syncAt * this.ms, rows = this.next, pts = this.syncs;
    if (pts.length < 6) { this.timing = null; return; }
    var offs = pts.map(function (p) { return [p[0], p[1] - sa - p[0] * P]; });
    var med = offs.map(function (o, i) {
      var w = offs.slice(Math.max(0, i - 4), Math.min(offs.length, i + 5)).map(function (x) { return x[1]; }).sort(function (a, b) { return a - b; });
      return [o[0], w[Math.floor(w.length / 2)]];
    });
    var t = new Float64Array(rows), j = 0;
    for (var n = 0; n < rows; n++) {
      while (j + 1 < med.length && Math.abs(med[j + 1][0] - n) <= Math.abs(med[j][0] - n)) j++;
      t[n] = med[j][1] + n * P;
    }
    this.timing = t;
  };
  SSTVDecoder.prototype.lineStart = function (n) { return this.timing && n < this.timing.length ? this.timing[n] : this.t0 + n * this.period; };

  // 发送方用的亮度范围：真正的黑色 / 白色背景在原始亮度直方图上会形成尖峰（噪声对称地散在两侧）。
  // 暗峰在 16 附近、亮峰在 235 附近 → 窄范围（MMSSTV、QSSTV、国际空间站等，最常见）；暗峰在 0–7、亮峰在 248 以上 → 全范围。
  // 看不出来（图里没有纯黑纯白）时保持窄范围。被削到 0 / 255 的那一格不算（噪声大时窄范围的黑也会被削到 0）
  SSTVDecoder.prototype.decideRange = function (rows) {
    if (!this.rawY || this.cb.range) return false;
    var W = this.mode.w, N = Math.min(this.rawY.length, rows * W), h = new Float64Array(256), i;
    if (N < W * 24) return false;
    for (i = 0; i < N; i++) h[this.rawY[i]]++;
    var sm = function (k) { var t = 0, c = 0; for (var j = k - 2; j <= k + 2; j++) if (j >= 1 && j <= 254) { t += h[j]; c++; } return c ? t / c : 0; };
    function peak(a, b) { var best = -1, bv = 0; for (var k = a; k <= b; k++) { var v = sm(k); if (v > bv) { bv = v; best = k; } } return { at: best, share: bv * 5 / N }; }
    var lo = peak(1, 40), hi = peak(215, 254), full = 0, studio = 0;
    if (lo.share > 0.01) { if (lo.at <= 7) full++; else if (lo.at >= 11 && lo.at <= 24) studio++; }
    if (hi.share > 0.01) { if (hi.at >= 248) full++; else if (hi.at >= 226 && hi.at <= 242) studio++; }
    var want = full > studio ? 'full' : 'studio';
    if (root.QSODSP_DEBUG) root.QSODSP_DEBUG('range', want, JSON.stringify(lo), JSON.stringify(hi));
    if (want === this.range) return false;
    this.range = want; return true;
  };
  SSTVDecoder.prototype.lineWeight = function (n) {
    if (!this.nd) return;
    var sg = this.lineNoise(this.lineStart(n) + (this.ecorr || 0)); if (sg != null) this.noise.push(sg);
    var nz = this.noise.slice(-9).sort(function (p, q) { return p - q; }), md = nz.length ? nz[nz.length >> 1] : 0;
    (this.lws || (this.lws = []))[n] = md <= 4 ? 1 : md >= 12 ? 0 : (12 - md) / 8;
  };
  SSTVDecoder.prototype.decodeLines = function (final) {
    this.checkEcho(final);
    var m = this.mode, ms = this.ms, F = this.f;
    while (this.next < m.rows) {
      var n = this.next, st = this.lineStart(n);
      if (st + this.period + 15 * ms > F.n && !final) break;
      if (st + 20 * ms > F.n) { break; }
      var s = this.findSync(st + m.syncAt * ms);
      if (s >= 0) { this.syncs.push([n, s]); this.lost = 0; this.afc(n, s); var eo = this.edgeAt(s); if (eo != null) { (this.edges || (this.edges = [])).push(eo); this.ecorr = median(this.edges.slice(-80)); } } else this.lost++;
      if (n % 8 === 7 || n < 8) this.fit();
      this.lineWeight(n);
      this.renderLine(n);
      this.next++;
      if (this.cb.onLine) this.cb.onLine(this, n);
      if (n === 47 && this.decideRange(m.color === 'pd' ? 96 : 48)) for (var q = 0; q < this.next; q++) { this.renderLine(q); if (this.cb.onLine) this.cb.onLine(this, q); }
      if (this.lost > 60 && !final && !this.cb.file) {
        var lp = this.period, le = this.lineStart(n) + lp;
        if (this.band.mean(le - 3 * lp, le) < 0.5) { this.done('lost'); return; }   // 频段里已经不是 SSTV 了（停发、换台、只剩噪声）
      }
    }
    if (this.next >= m.rows) this.done('complete');
  };

  function median(a) { if (a.length < 8) return 0; var b = a.slice().sort(function (p, q) { return p - q; }); return b[b.length >> 1]; }
  // 慢频漂跟踪（AFC）：收信机 / 发信机的频率在一张图的几十秒到两分钟里慢慢漂（温漂、多普勒），整张图用开头量的一个偏差，
  // 越往下颜色越偏，漂过 50 Hz 后连同步都找不到。每行量同步脉冲中段的实际频率（两端会被前肩抹进来，不用），
  // 和开头 8 行的基准比：最近 16 行做线性拟合（先去掉离中位数 40 Hz 以上的），外推到这一行，得出这一行要多补的偏差。
  // 只补变化量：同步频率本身的量测偏差（滤波器、回声）开头就有，不算漂移；没漂移时补的是 0，画面和以前一样。
  // 累计漂了 40 Hz 以上：同步检测（1200 + 偏差的窄带）也挪过去，从这一行起重算
  SSTVDecoder.prototype.afc = function (n, s) {
    var m = this.mode, ms = this.ms, L = m.syncLen * ms;
    if (L < 3 * ms || n < 3 || root.QSODSP_NO_AFC) return;   // 开头几行常受滤波器过渡、停止位影响，不用
    // 在原始采样上量（不经解调滤波器：滤波器会把同步前后的图像内容抹进来，量到的频率随图像内容变，像在漂）：
    // 混频到 1200 + 偏差，滑动平均去掉和频，按间隔 4 个采样的相位差求频率。解调输出比原始采样晚半个滤波器长度，对齐回去
    var R = this.raw, fs = this.fs, dl = (this.demod.mix.h.length - 1) / 2, a0 = Math.round(s - dl + 0.2 * L), b0 = Math.round(s - dl + 0.8 * L);
    if (a0 - 4 < R.base || b0 > R.n) return;
    var f0 = 1200 + this.off, w = 2 * Math.PI * f0 / fs, ma = Math.max(3, Math.round(fs / (2 * f0))) | 1, hm = ma >> 1, zr = [], zi = [], i, k;
    for (i = a0; i < b0; i++) { var x = R.data[i - R.base]; zr.push(x * Math.cos(w * i)); zi.push(-x * Math.sin(w * i)); }
    var yr = [], yi = []; for (i = hm; i < zr.length - hm; i++) { var sr = 0, si = 0; for (k = -hm; k <= hm; k++) { sr += zr[i + k]; si += zi[i + k]; } yr.push(sr); yi.push(si); }
    var pr = 0, pi = 0; for (i = 4; i < yr.length; i++) { pr += yr[i] * yr[i - 4] + yi[i] * yi[i - 4]; pi += yi[i] * yr[i - 4] - yr[i] * yi[i - 4]; }
    if (!(pr * pr + pi * pi > 0)) return;
    var A = this.afcM || (this.afcM = []), v = f0 + Math.atan2(pi, pr) / (2 * Math.PI * 4 / fs);
    if (this.afcRef == null && !A.length) this.afcOff0 = this.off;
    // 和预测差 60 Hz 以上的不要（同步没找准、量到了图像里）：漂移不会一行跳这么多，留着会把跟踪带跑
    if (this.afcRef != null) { var lo0 = this.lineOff, pv = this.off; for (var q = n - 1; q >= 0 && lo0; q--) if (lo0[q] != null) { pv = lo0[q]; break; } if (Math.abs(v - this.afcRef - pv) > 60) return; }
    A.push([n, v]);
    if (A.length < 10) return;
    var fitL = function (P) {   // 最小二乘直线：截距、斜率、残差标准差、横坐标均值与离差平方和
      var k = P.length, sx = 0, sy = 0, sxx = 0, sxy = 0; P.forEach(function (p) { sx += p[0]; sy += p[1]; sxx += p[0] * p[0]; sxy += p[0] * p[1]; });
      var mx = sx / k, Sxx = sxx - k * mx * mx, sl = Sxx > 0 ? (sxy - k * mx * (sy / k)) / Sxx : 0, ic = sy / k - sl * mx, e = 0;
      P.forEach(function (p) { var r = p[1] - ic - sl * p[0]; e += r * r; });
      return { ic: ic, sl: sl, sd: Math.sqrt(e / Math.max(1, k - 2)), mx: mx, Sxx: Sxx, k: k };
    };
    // 基准：开头 10 行（剔除离群后）的直线在第一行处的值（图像一开始就在漂也不会把基准带偏），减去当时的偏差
    if (this.afcRef == null) {
      var B0 = A.slice(0, 10), f0 = fitL(B0);
      B0 = B0.filter(function (p) { return Math.abs(p[1] - f0.ic - f0.sl * p[0]) <= Math.max(10, 2.5 * f0.sd); }); if (B0.length >= 6) f0 = fitL(B0);
      this.afcRef = f0.ic + f0.sl * A[0][0] - this.off;
    }
    var R = A.slice(-48), F1 = fitL(R), lim = Math.max(25, 3 * F1.sd);   // 先拟合一遍，按离直线的距离剔除（漂得快时不能按中位数剔）
    R = R.filter(function (p) { return Math.abs(p[1] - F1.ic - F1.sl * p[0]) < lim; });
    if (R.length < 10) return;
    F1 = fitL(R); var abs = F1.ic + F1.sl * n - this.afcRef;   // 这一行的绝对偏差
    // 和现在用的偏差差得不显著（预测误差的 3 倍以内，或不到 6 Hz）就不动：没漂移时画面和以前完全一样
    var se = F1.sd * Math.sqrt(1 / F1.k + (n - F1.mx) * (n - F1.mx) / (F1.Sxx || 1));
    if (Math.abs(abs - this.off) < Math.max(6, 3 * se)) abs = this.off;
    (this.lineOff || (this.lineOff = []))[n] = abs;
    if (Math.abs(abs - this.off) > 40) {   // 已经漂得多了：同步检测挪过去，从下一行开头重算
      this.off = abs; if (this.tc) this.tc.offset = abs;
      if (!this.afcReplay) this.recenter(abs, this.lineStart(n + 1) - 20 * ms, true, 1900 + (Math.abs(abs) > 100 ? Math.round(abs) : 0));
      if (root.QSODSP_DEBUG) root.QSODSP_DEBUG('afc', n, Math.round(abs));
    }
  };
  // 同步脉冲之后如果是 1500 Hz 的前肩：找频率从 1200 升到 1500 的那一刻，返回它与预期位置之差（采样数）
  SSTVDecoder.prototype.edgeAt = function (s) {
    var m = this.mode, i = 0; while (i < m.segs.length && m.segs[i][0] !== 'sync') i++;
    var nx = m.segs[i + 1]; if (!nx || !/^(porch|sep)$/.test(nx[0]) || nx[1] < 0.5) return null;
    // 回声会把上一行末尾的高频抹进同步脉冲，造成提前的“假跳变”：取离预期位置最近的那一次上升
    var ms = this.ms, L = m.syncLen * ms, F = this.f, th = 1350 + this.off, w = Math.min(0.25, nx[1] / 3) * ms, prev = null, best = null;
    for (var t = s + L - 2.5 * ms; t <= s + L + 2.5 * ms; t += 1) {
      var v = F.mean(t - w, t + w);
      if (prev != null && prev < th && v >= th) { var c = (t - 1 + (th - prev) / (v - prev)) - (s + L); if (best == null || Math.abs(c) < Math.abs(best)) best = c; }
      prev = v;
    }
    return best;
  };
  // 按当前时间基准把第 n 行信号转成像素
  SSTVDecoder.prototype.renderLine = function (n) {
    var m = this.mode, ms = this.ms, F = this.f, st = this.lineStart(n) + (this.ecorr || 0), img = this.img, W = m.w;
    var off = this.lineOff && this.lineOff[n] != null ? this.lineOff[n] : this.off;
    this.lw = this.lws && this.lws[n] != null ? this.lws[n] : null;
    var self = this;
    function seg(name) {
      var a = st + m.at[name] * ms, dur = m.segs.filter(function (x) { return x[0] === name; })[0][1] * ms, out = new Uint8ClampedArray(W);
      // 每个像素取其时间窗内的平均频率；窗宽为像素宽度的 1.5 倍，降低噪声。
      // 解调滤波器会把相邻的同步 / 分隔脉冲（远低于黑电平）抹进扫描两端约 0.7 ms：
      // 两端的像素只用扫描内部、不受影响的那部分，否则各色通道被拉低的程度不同，图像边上会出现彩边
      var pw = dur / W, g = Math.min(0.7 * ms, dur * 0.05), lo = a + g, hi = a + dur - g;
      for (var x = 0; x < W; x++) {
        var c = a + (x + 0.5) * pw, w0 = Math.max(c - pw * 0.75, lo), w1 = Math.min(c + pw * 0.75, hi);
        if (w1 - w0 < pw * 0.5) { if (c < lo + pw) { w0 = lo; w1 = lo + pw; } else { w0 = hi - pw; w1 = hi; } }
        out[x] = lum(self.fmean(w0, w1) - off);
      }
      return out;
    }
    function put(row, r, g, b) {
      var o = row * W * 4;
      for (var x = 0; x < W; x++) { img[o] = r[x]; img[o + 1] = g[x]; img[o + 2] = b[x]; img[o + 3] = 255; o += 4; }
    }
    // 亮度 + 色差 → RGB。大多数发送软件用窄范围（黑 16、白 235，色差 16–240），少数用全范围（0–255），见 decideRange
    var full = self.range === 'full', ky = full ? 1 : 255 / 219, y0 = full ? 0 : 16, kc = full ? 1 : 255 / 224;
    function yuv(row, Y, U, V) {
      var o = row * W * 4;
      if (self.rawY) self.rawY.set(Y, row * W);
      for (var x = 0; x < W; x++) {
        var y = (Y[x] - y0) * ky, u = (U[x] - 128) * kc, v = (V[x] - 128) * kc;
        img[o] = clamp8(y + 1.402 * v); img[o + 1] = clamp8(y - 0.344136 * u - 0.714136 * v); img[o + 2] = clamp8(y + 1.772 * u); img[o + 3] = 255;
        o += 4;
      }
    }
    if (m.color === 'rgb') put(n, seg('R'), seg('G'), seg('B'));
    else if (m.color === 'bw') { var L = seg('Y'); put(n, L, L, L); }
    else if (m.color === 'yuv') yuv(n, seg('Y'), seg('BY'), seg('RY'));
    else if (m.color === 'pd') { var U = seg('BY'), V = seg('RY'); yuv(2 * n, seg('Y0'), U, V); yuv(2 * n + 1, seg('Y1'), U, V); }
    else if (m.color === 'r36') {
      var Y = seg('Y'), C = seg('C');
      // 分隔段频率判断这一行是 R-Y（1500 Hz）还是 B-Y（2300 Hz）
      var sepF = F.mean(st + m.at.sep * ms + 0.5 * ms, st + (m.at.sep + 4) * ms) - off;
      // 各行交替出现：按已收各行的“多数票”定下奇偶相位，个别行被回声 / 噪声读错也不会颜色错乱；
      // 不同软件从哪一种开始不一样，多数票能自动适应
      var vote = self.r36v || (self.r36v = {}); if (isFinite(sepF)) vote[n] = (sepF > 1900) === (n % 2 === 1) ? 1 : -1;
      var sum = 0, cnt = 0; for (var q in vote) { sum += vote[q]; cnt++; }
      var odd = cnt >= 4 ? (sum >= 0 ? n % 2 === 1 : n % 2 === 0) : (isFinite(sepF) ? sepF > 1900 : n % 2 === 1);
      self.chroma[n] = { Y: Y, C: C, odd: odd };
      var prev = self.chroma[n - 1], U, V2;
      if (odd) { U = C; V2 = prev && !prev.odd ? prev.C : C.map(function () { return 128; }); }
      else { V2 = C; U = prev && prev.odd ? prev.C : C.map(function () { return 128; }); }
      yuv(n, Y, U, V2);
      if (prev) yuv(n - 1, prev.Y, odd ? U : prev.C, odd ? (prev.odd ? V2 : prev.C) : V2);
    }
  };

  SSTVDecoder.prototype.done = function (why) {
    if (this.state !== 'image') return;
    var m = this.mode;
    // 用全部同步脉冲重新拟合，再按逐行校正后的时间基准重画整幅图
    this.fit();
    this.retime();
    this.decideRange(m.color === 'pd' ? this.next * 2 : this.next);
    for (var n = 0; n < this.next; n++) this.renderLine(n);
    this.timing = null;
    // 没有 VIS、从中途开始：收到的行先画在上面；如果对方是正常发完的，把它们挪到底部对齐，各行就回到原来的位置
    var got = m.color === 'pd' ? this.next * 2 : this.next;
    if (this.noVis && got < m.h && got > 0) {
      var sh = m.h - got, W4 = m.w * 4, im = this.img;
      im.copyWithin(sh * W4, 0, got * W4); im.fill(0, 0, sh * W4);
      for (var z = 3; z < sh * W4; z += 4) im[z] = 255;
    }
    var result = { mode: m, width: m.w, height: m.h, rows: this.noVis && got >= 16 ? m.h : got, data: this.img, reason: why, noVis: !!this.noVis, missingTop: this.noVis ? m.h - got : 0,
      slant: this.period / (m.line * this.ms), offset: Math.round(this.off), range: this.rawY ? this.range : null };
    this.state = 'search'; this.noVis = false; this.nvPulses = []; this.nvFrom = Math.round(this.lineStart(this.next));
    this.scanFrom = Math.round(this.lineStart(this.next));
    this.fskFrom = Math.max(this.fskFrom || 0, this.scanFrom - Math.round(200 * this.ms));
    var st = this.cb.stack === false ? null : this.stackWith(result);
    if (this.cb.onDone) this.cb.onDone(result);
    if (st && this.cb.onDone) this.cb.onDone(st);
  };
  // 同一张图重复发送（国际空间站、活动台常连发两三次）：和之前收到的比，同一模式、都收全、内容高度相似，
  // 就按各自的噪声大小加权平均，另出一张“叠加 N 次”的结果——叠两次噪声约降 3 dB，三次约 4.8 dB
  SSTVDecoder.prototype.stackWith = function (r) {
    var m = r.mode, W = m.w, H = m.h, N = W * H, px = r.data, i;
    if (r.rows < H * 0.95 || r.noVis) { this.stk = null; return null; }
    var Y = new Float32Array(N);
    for (i = 0; i < N; i++) Y[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    var sg = imgSigma(Y, W, H), wt = 1 / Math.max(1, sg * sg), S = this.stk;
    if (S && S.mode === m) {
      // 找左右错开多少像素最像（两次的同步可能差一两个像素）
      var ref = S.Y, best = -2, bd = 0;
      for (var dx = -6; dx <= 6; dx++) { var c = imgCorr(ref, Y, W, H, dx); if (c > best) { best = c; bd = dx; } }
      if (best > 0.8) {
        for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
          var xs = Math.min(W - 1, Math.max(0, x + bd)), o = y * W + x, so = (y * W + xs) * 4;
          S.acc[o * 3] += px[so] * wt; S.acc[o * 3 + 1] += px[so + 1] * wt; S.acc[o * 3 + 2] += px[so + 2] * wt; S.wt[o] += wt;
        }
        S.n++;
        var out = new Uint8ClampedArray(N * 4);
        for (i = 0; i < N; i++) { var w0 = S.wt[i]; out[i * 4] = S.acc[i * 3] / w0; out[i * 4 + 1] = S.acc[i * 3 + 1] / w0; out[i * 4 + 2] = S.acc[i * 3 + 2] / w0; out[i * 4 + 3] = 255; S.Y[i] = 0.299 * out[i * 4] + 0.587 * out[i * 4 + 1] + 0.114 * out[i * 4 + 2]; }
        var res = {}; for (var k in r) if (r.hasOwnProperty(k)) res[k] = r[k];
        res.data = out; res.stacked = S.n; res.reason = 'stack';
        return res;
      }
    }
    var acc = new Float32Array(N * 3), ws = new Float32Array(N);
    for (i = 0; i < N; i++) { acc[i * 3] = px[i * 4] * wt; acc[i * 3 + 1] = px[i * 4 + 1] * wt; acc[i * 3 + 2] = px[i * 4 + 2] * wt; ws[i] = wt; }
    this.stk = { mode: m, Y: Y, acc: acc, wt: ws, n: 1 };
    return null;
  };
  // 图像噪声（亮度的二阶差分的中位数，排除边缘）
  function imgSigma(A, w, h) {
    var d = [], x, y;
    for (y = 1; y < h - 1; y += 2) for (x = 1; x < w - 1; x += 2) { var o = y * w + x; d.push(Math.abs(2 * A[o] - A[o - 1] - A[o + 1]) + Math.abs(2 * A[o] - A[o - w] - A[o + w])); }
    d.sort(function (p, q) { return p - q; }); return (d[d.length >> 1] || 0) / 2.5;
  }
  // 两张亮度图的相关系数（第二张左右错开 dx），按 4×4 缩小后算，快且不受噪声左右
  function imgCorr(A, B, w, h, dx) {
    var sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
    for (var y = 0; y + 4 <= h; y += 4) for (var x = 8; x + 12 <= w; x += 4) {
      var a = 0, b = 0;
      for (var yy = y; yy < y + 4; yy++) for (var xx = x; xx < x + 4; xx++) { a += A[yy * w + xx]; b += B[yy * w + xx + dx]; }
      sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
    }
    var va = saa - sa * sa / n, vb = sbb - sb * sb / n;
    return va > 0 && vb > 0 ? (sab - sa * sb / n) / Math.sqrt(va * vb) : 0;
  }

  // ================================================================== NOAA APT
  // 采样率 20800 Hz（每个像素 5 个采样），2400 Hz 副载波调幅，每秒 2 行，每行 2080 像素
  var APT_RATE = 20800, APT_WORDS = 4160, APT_W = 2080;
  // 同步 A（39 个像素）：4 个低，7 个周期的 1040 Hz 方波（高高低低），再 7 个低
  var SYNC_A = (function () { var t = [-1, -1, -1, -1]; for (var i = 0; i < 7; i++) t.push(1, 1, -1, -1); for (i = 0; i < 7; i++) t.push(-1); return t; })();

  function decodeAPT(samples, fs, progress) {
    if (fs !== APT_RATE) throw new Error('APT 需要 20800 Hz 采样');
    // 整段文件：先用前 10 秒找出干扰单音，再从头处理，开头几行也能干净（APT 自己的 2400 Hz 载波不动）
    var tcA = new ToneCanceller(fs, { lo: 300, hi: 4800, protect: [[2370, 2430]] });
    tcA.process(samples.subarray(0, Math.min(samples.length, fs * 10)));
    samples = tcA.restart().process(samples);
    var n = samples.length, mix = new Mixer(fs, 2400, 2200, 63), I = new Float32Array(n), Q = new Float32Array(n);
    // 分块处理，便于报告进度
    var chunk = 1 << 16;
    for (var s = 0; s < n; s += chunk) {
      var e = Math.min(n, s + chunk);
      mix.process(samples.subarray(s, e), I.subarray(s, e), Q.subarray(s, e));
      if (progress) progress(0.6 * e / n);
    }
    var words = Math.floor(n / 5), amp = new Float32Array(words);
    for (var w = 0; w < words; w++) {
      var acc = 0;
      for (var k = 0; k < 5; k++) { var i2 = w * 5 + k; acc += Math.sqrt(I[i2] * I[i2] + Q[i2] * Q[i2]); }
      amp[w] = acc / 5;
    }
    // 同步 A 相关
    var L = SYNC_A.length, corr = new Float32Array(words);
    for (w = 0; w + L < words; w++) {
      var mean = 0;
      for (k = 0; k < L; k++) mean += amp[w + k];
      mean /= L;
      var c = 0;
      for (k = 0; k < L; k++) c += (amp[w + k] - mean) * SYNC_A[k];
      corr[w] = c;
    }
    if (progress) progress(0.8);
    // 第一行：在开头 1.5 行范围内找最强的同步；之后按实测行周期逐行跟踪（可应对时钟偏差和多普勒）
    var first = 0;
    for (w = 1; w < Math.min(words - L, Math.round(APT_W * 1.5)); w++) if (corr[w] > corr[first]) first = w;
    var lines = [first], period = APT_W, quality = [corr[first]];
    while (true) {
      var exp = lines[lines.length - 1] + period;
      if (exp + APT_W > words) break;
      var bestP = Math.round(exp), bestC = -Infinity;
      for (var d = -20; d <= 20; d++) { var p = Math.round(exp) + d; if (p >= 0 && p + L < words && corr[p] > bestC) { bestC = corr[p]; bestP = p; } }
      lines.push(bestP); quality.push(bestC);
      // 最近 16 行的行距中位数作为下一行的预测周期
      var k0 = Math.max(1, lines.length - 16), diffs = [];
      for (var k = k0; k < lines.length; k++) diffs.push(lines[k] - lines[k - 1]);
      diffs.sort(function (a, b) { return a - b; });
      var med = diffs[Math.floor(diffs.length / 2)];
      if (Math.abs(med - APT_W) < 20) period = med;
    }
    // 平滑：每行与前后 8 行的直线拟合比较，偏差大的（同步被噪声淹没）改用拟合值
    var fixedL = lines.slice();
    for (var li = 0; li < lines.length; li++) {
      var a0 = Math.max(0, li - 8), a1 = Math.min(lines.length - 1, li + 8), sx = 0, sy = 0, sxx = 0, sxy = 0, cnt = 0;
      for (k = a0; k <= a1; k++) { if (k === li) continue; sx += k; sy += lines[k]; sxx += k * k; sxy += k * lines[k]; cnt++; }
      if (cnt < 4) continue;
      var b = (cnt * sxy - sx * sy) / (cnt * sxx - sx * sx), a = (sy - b * sx) / cnt, fit = a + b * li;
      if (Math.abs(lines[li] - fit) > 3) fixedL[li] = Math.round(fit);
    }
    lines = fixedL.filter(function (v) { return v >= 0 && v + APT_W <= words; });
    // 逐行增益（对付衰落 QSB）：每行开头的同步 A 是固定的黑白条，它的白、黑电平就是这一行的“标尺”；
    // 相邻 5 行取中位数去掉噪声，再把每行按自己的标尺拉回统一的亮度
    if (lines.length >= 5) {
      var hiL = [], loL = [];
      lines.forEach(function (base) {
        var h = 0, nh = 0, l = 0, nl = 0;
        for (var k = 0; k < L; k++) { if (SYNC_A[k] > 0) { h += amp[base + k]; nh++; } else { l += amp[base + k]; nl++; } }
        hiL.push(h / nh); loL.push(l / nl);
      });
      var med5 = function (arr, i) { var a = arr.slice(Math.max(0, i - 2), i + 3).sort(function (p, q) { return p - q; }); return a[a.length >> 1]; };
      var spans = lines.map(function (_, i) { return med5(hiL, i) - med5(loL, i); }), refSpan = spans.slice().sort(function (p, q) { return p - q; })[spans.length >> 1];
      var namp = new Float32Array(amp), refLo = loL.slice().sort(function (p, q) { return p - q; })[loL.length >> 1];
      lines.forEach(function (base, i) {
        var sp = spans[i], lo0 = med5(loL, i);
        if (!(sp > refSpan * 0.05)) return;                // 这一行同步太弱（信号几乎没了）：不硬拉，免得把噪声放大
        var g = refSpan / sp;
        for (var x = 0; x < APT_W; x++) namp[base + x] = refLo + (amp[base + x] - lo0) * g;
      });
      amp = namp;
    }
    // 亮度归一化（去掉两端 0.5% 极值）
    var hist = new Uint32Array(1024), maxA = 0;
    for (w = 0; w < words; w++) if (amp[w] > maxA) maxA = amp[w];
    for (w = 0; w < words; w++) hist[Math.min(1023, Math.floor(amp[w] / maxA * 1023))]++;
    function pct(p) { var target = words * p, acc2 = 0; for (var b = 0; b < 1024; b++) { acc2 += hist[b]; if (acc2 >= target) return b / 1023 * maxA; } return maxA; }
    var lo = pct(0.005), hi = pct(0.995), scale = 255 / Math.max(1e-9, hi - lo);
    var H = lines.length, img = new Uint8ClampedArray(APT_W * H * 4);
    for (var y = 0; y < H; y++) {
      var o = y * APT_W * 4, base = lines[y];
      for (var x = 0; x < APT_W; x++) {
        var v = clamp8((amp[base + x] - lo) * scale);
        img[o] = img[o + 1] = img[o + 2] = v; img[o + 3] = 255; o += 4;
      }
    }
    if (progress) progress(1);
    return { width: APT_W, height: H, data: img, rows: H, starts: lines };
  }

  // ================================================================== 音频文件解码与重采样（浏览器）
  function decodeAudioFile(arrayBuffer, rate) {
    var AC = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    if (!AC) return Promise.reject(new Error('浏览器不支持音频解码'));
    var probe = new AC(1, 1, 44100);
    return new Promise(function (res, rej) { probe.decodeAudioData(arrayBuffer.slice(0), res, function () { rej(new Error('无法识别这个音频文件，请用 WAV、MP3、M4A 或 OGG')); }); })
      .then(function (buf) {
        var len = Math.ceil(buf.duration * rate), off = new AC(1, len, rate), src = off.createBufferSource();
        // 多声道混成单声道
        var mono = off.createBuffer(1, buf.length, buf.sampleRate), d = mono.getChannelData(0);
        for (var ch = 0; ch < buf.numberOfChannels; ch++) {
          var c = buf.getChannelData(ch);
          for (var i = 0; i < c.length; i++) d[i] += c[i] / buf.numberOfChannels;
        }
        src.buffer = mono; src.connect(off.destination); src.start();
        return off.startRendering().then(function (r) { return { samples: r.getChannelData(0), rate: rate, duration: buf.duration }; });
      });
  }

  // ================================================================== 气象传真 WEFAX（JMH、DWD 等 HF 无线电传真）
  // 副载波调频：1500 Hz 黑、2300 Hz 白。开始信号为黑白交替的 300 Hz（IOC 576）或 675 Hz（IOC 288），结束信号 450 Hz。
  // 之后约 30 秒定相信号：每行一个窄脉冲，用来确定行首。每行像素数 = π × IOC。
  var FAX_LPM = [120, 60, 90, 100, 180, 240];   // 常见行速（每分钟行数，即转鼓每分钟的转数 rpm）
  function WefaxDecoder(fs, opts) {
    opts = opts || {};
    this.fs = fs; this.cb = opts;
    if (opts.cancel !== false) this.tc = new ToneCanceller(fs, { lo: 300, hi: 2700, protect: IMG_REF, pair: true });
    this.demod = new FreqDemod(fs, 1900, 1100);
    this.f = new Series();
    this.lpm = opts.lpm || 0; this.ioc = opts.ioc || 0;
    this.state = 'search'; this.scanFrom = 0; this.next = 0;
    if (opts.manual) this.begin(0, this.ioc || 576, true);
  }
  WefaxDecoder.LPM = FAX_LPM;
  // 解调后频率序列里某个调制频率（300/450/675 Hz）的强度：该分量功率 / 总波动功率
  WefaxDecoder.prototype.tone = function (fm, a, b) {
    var F = this.f, n0 = Math.max(0, Math.round(a)), n1 = Math.min(F.n, Math.round(b)), N = n1 - n0;
    if (N < 64) return 0;
    var mean = F.mean(n0, n1), w = 2 * Math.PI * fm / this.fs, re = 0, im = 0, pw = 0, d = F.data;
    for (var i = 0; i < N; i += 2) { var v = d[n0 + i] - mean; re += v * Math.cos(w * i); im -= v * Math.sin(w * i); pw += v * v; }
    var amp = 2 * Math.sqrt(re * re + im * im) / (N / 2);
    return pw > 0 ? Math.min(1, amp * amp / 2 / (pw / (N / 2))) : 0;
  };
  WefaxDecoder.prototype.push = function (samples) {
    if (this.tc) samples = this.tc.process(samples);
    this.f.push(this.demod.process(samples));
    var fs = this.fs, F = this.f, win = Math.round(0.5 * fs), step = Math.round(0.25 * fs);
    if (this.state === 'search') {
      for (var t = this.scanFrom; t + win <= F.n; t += step) {
        var s576 = this.tone(300, t, t + win), s288 = this.tone(675, t, t + win);
        if (s576 > 0.35 || s288 > 0.35) {
          // 连续 1.5 秒以上才算开始信号
          this.toneRun = (this.toneRun || 0) + 1;
          this.toneIoc = s576 >= s288 ? 576 : 288;
          // 开始信号在黑（1500）和白（2300 Hz）之间来回跳：顺便量出实际的黑、白频率，调谐偏了也能纠正亮度
          var vals = Array.prototype.slice.call(F.data.subarray(t, t + win)).sort(function (p, q) { return p - q; });
          var fb = vals[Math.floor(vals.length * 0.1)], fw = vals[Math.floor(vals.length * 0.9)];
          if (fw - fb > 500 && fw - fb < 1100) { this.cal = this.cal || []; this.cal.push({ v: (fb + fw) / 2 - 1900, clean: !!(this.tc && this.tc.tones.length) }); }
          if (this.toneRun >= 6 && this.cb.onTone) { this.cb.onTone(this.toneIoc); this.cb.onTone = null; }
        } else if ((this.toneRun || 0) >= 6) {
          this.begin(t + step, this.ioc || this.toneIoc, false);   // 开始信号结束 -> 进入定相与图像
          this.toneRun = 0;
          break;
        } else this.toneRun = 0;
        this.scanFrom = t + step;
      }
    }
    if (this.state === 'image') this.decode(false);
  };
  WefaxDecoder.prototype.begin = function (t0, ioc, manual) {
    // 调谐偏差：开始信号里量出的中心与 1900 Hz 之差（取中位数；偏得离谱就不用）
    var cal = this.cal || [], cl = cal.filter(function (e) { return e.clean; });
    if (this.tc && this.tc.tones.length) cal = cl;   // 有干扰载波正在被消除：只用消除之后量的，之前的被载波带偏了
    // 开始信号（黑白来回跳）自己的谱线每隔“跳变频率”一条，以 1900 Hz 为中心；载波正好压在这样一条线上时，
    // 消除载波也会削掉开始信号的一部分，量出来不准，宁可不纠正
    var rate = (ioc === 288 ? 675 : 300), onComb = this.tc && this.tc.tones.some(function (t) { var k = (t.f - 1900 - rate / 2) / rate; return Math.abs(k - Math.round(k)) * rate < 6 || Math.abs((t.f - 1900) / rate - Math.round((t.f - 1900) / rate)) * rate < 6; });
    if (onComb) cal = [];
    var c = cal.map(function (e) { return e.v; }).sort(function (p, q) { return p - q; }), mo = c.length >= 3 ? c[c.length >> 1] : 0;
    this.foff = Math.abs(mo) >= 15 && Math.abs(mo) <= 250 ? mo : 0; this.cal = [];
    this.state = 'image'; this.t0 = t0; this.ioc = ioc; this.width = Math.round(Math.PI * ioc);
    this.manual = manual; this.next = 0; this.rows = []; this.phase = 0; this.ppm = 0; this.phased = false;
    this.stopScan = t0; this.stopAt = 0;
    if (!this.lpm) this.lpm = 120;   // 先按 120 行/分钟显示，定相信号足够后自动识别
    this.period = 60 / this.lpm * this.fs;
    if (this.cb.onStart) this.cb.onStart({ ioc: ioc, lpm: this.lpm, width: this.width, manual: manual });
  };
  // 定相：把一段信号按行周期折叠平均，找出最窄最突出的脉冲位置，作为行首
  // wFrac：按多宽（占行长的比例）去找脉冲；返回脉冲中心 pos、实测宽度 width（采样数）
  WefaxDecoder.prototype.fold = function (a, lines, P, manualFrac) {
    var F = this.f, bins = 1600, prof = new Float64Array(bins), cnt = 0;
    for (var k = 0; k < lines; k++) {
      var s = a + k * P;
      if (s + P > F.n) break;
      for (var b = 0; b < bins; b++) prof[b] += F.mean(s + b * P / bins, s + (b + 1) * P / bins);
      cnt++;
    }
    if (!cnt) return null;
    for (b = 0; b < bins; b++) prof[b] /= cnt;
    var sorted = Array.prototype.slice.call(prof).sort(function (x, y) { return x - y; }), med = sorted[bins >> 1];
    var w = Math.round(bins * 0.05), best = 0, bestV = 0, sign = 1;   // 先按标准宽度（行长 5%）找脉冲
    for (b = 0; b < bins; b++) {
      var acc = 0;
      for (var j = 0; j < w; j++) acc += prof[(b + j) % bins] - med;
      if (Math.abs(acc) > Math.abs(bestV)) { bestV = acc; best = b; sign = acc > 0 ? 1 : -1; }
    }
    var spread = sorted[Math.floor(bins * 0.9)] - sorted[Math.floor(bins * 0.1)];
    // 量出脉冲的实际边沿：从窗口里最突出的点向两侧找“超过峰值一半”的连续区间
    var peak = best, pv = 0;
    for (j = 0; j < w; j++) { var v = (prof[(best + j) % bins] - med) * sign; if (v > pv) { pv = v; peak = best + j; } }
    var lo = peak, hi = peak, lim = Math.round(bins * 0.12);
    while (peak - lo < lim && (prof[((lo - 1) % bins + bins) % bins] - med) * sign > pv / 2) lo--;
    while (hi - peak < lim && (prof[(hi + 1) % bins] - med) * sign > pv / 2) hi++;
    var measured = (hi - lo + 1) / bins, center = (lo + hi + 1) / 2;
    // 手动指定“同步信号长度”：在脉冲附近按指定宽度重新找最突出的位置，取其中心作为行首
    if (manualFrac) {
      var w2 = Math.max(2, Math.round(bins * manualFrac)), b2 = peak, v2 = -Infinity;
      for (b = peak - lim; b <= peak + lim; b++) {
        var acc2 = 0;
        for (j = 0; j < w2; j++) acc2 += (prof[((b + j) % bins + bins) % bins] - med) * sign;
        if (acc2 > v2) { v2 = acc2; b2 = b; }
      }
      center = b2 + w2 / 2; measured = w2 / bins;
    }
    return { pos: best / bins * P, center: center / bins * P, width: measured * P, win: w / bins * P,
      strength: Math.abs(bestV) / w, spread: spread, sign: sign };
  };
  // 找定相脉冲用的窗口宽度（占行长的比例）：手动指定“同步信号长度”时按指定值，否则先按 5% 找，再量实际宽度
  WefaxDecoder.prototype.wFrac = function (P) { return this.cb.pulseMs ? this.cb.pulseMs / 1000 * this.fs / P : 0; };
  WefaxDecoder.prototype.autoPhase = function () {
    var fs = this.fs, a = this.t0 + 1 * fs;
    // 识别行速：哪种行周期折叠出来的脉冲最突出
    var bestL = this.lpm, bestS = -1, bestR = null;
    var cands = this.cb.lpm ? [this.cb.lpm] : FAX_LPM;
    for (var i = 0; i < cands.length; i++) {
      var P = 60 / cands[i] * fs, r = this.fold(a, Math.floor(10 * fs / P), P, this.wFrac(P));
      if (r && r.strength > bestS) { bestS = r.strength; bestL = cands[i]; bestR = r; }
    }
    if (!bestR || bestR.strength < 150) return false;      // 没有明显的定相脉冲
    this.lpm = bestL; this.period = 60 / bestL * fs;
    // 斜率：每 4 秒折叠一次求脉冲位置，对时间做直线拟合
    var P0 = this.period, pts = [], seg = Math.max(2, Math.round(4 * fs / P0)), r1 = null;
    // 用实测（或手动指定）的脉冲宽度做匹配窗口，逐段定位脉冲中心：既抗噪声，又不受窗口比脉冲宽造成的偏差影响
    var match = this.cb.pulseMs ? this.wFrac(P0) : Math.min(0.12, Math.max(0.01, bestR.width / P0));
    for (var k = 0; k + seg <= Math.floor(26 * fs / P0); k += seg) {
      var r = this.fold(a + k * P0, seg, P0, match);
      if (!r || r.strength < 100) continue;
      if (!r1) r1 = r;
      var pos = r.center;
      if (pts.length) { var prev = pts[pts.length - 1][1]; while (pos - prev > P0 / 2) pos -= P0; while (prev - pos > P0 / 2) pos += P0; }
      pts.push([k, pos]);
    }
    var ppm = 0;
    if (pts.length >= 3) {
      var sx = 0, sy = 0, sxx = 0, sxy = 0;
      pts.forEach(function (q) { sx += q[0]; sy += q[1]; sxx += q[0] * q[0]; sxy += q[0] * q[1]; });
      var nn = pts.length, slope = (nn * sxy - sx * sy) / (nn * sxx - sx * sx);   // 每行漂移的采样数
      ppm = slope / P0 * 1e6;
      if (Math.abs(ppm) > 3000) ppm = 0;
      r1 = { pos: (sy - slope * sx) / nn };
    }
    this.ppm = ppm;
    // 定相脉冲跨在行首两侧，行首取脉冲中心（实测宽度；手动指定“同步信号长度”时按指定宽度）
    // 折叠是从 a（图像开始后 1 秒）起算的，换算回相对图像开始的位置；行周期不能整除 1 秒时（如 100 行/分）这一步不能省
    this.phase = (((r1 ? r1.pos : bestR.center) + (a - this.t0)) % P0 + P0) % P0;
    this.pulseMs = Math.round((this.cb.pulseMs ? this.cb.pulseMs / 1000 * fs : bestR.width) / fs * 1000);
    this.pulseSign = bestR.sign;
    this.phased = true;
    if (this.cb.onPhase) this.cb.onPhase({ lpm: this.lpm, ppm: ppm, pulseMs: this.pulseMs });
    return true;
  };
  WefaxDecoder.prototype.lineStart = function (n, ppm, shift) {
    var P = this.period * (1 + (ppm == null ? this.ppm : ppm) / 1e6);
    return this.t0 + this.phase + n * P + (shift || 0) * P;
  };
  WefaxDecoder.prototype.row = function (n, ppm, shift) {
    var F = this.f, W = this.width, st = this.lineStart(n, ppm, shift), P = this.period * (1 + (ppm == null ? this.ppm : ppm) / 1e6), pw = P / W;
    var out = new Uint8ClampedArray(W), off = this.foff || 0;
    for (var x = 0; x < W; x++) out[x] = lum(F.mean(st + x * pw, st + (x + 1) * pw) - off);
    return out;
  };
  WefaxDecoder.prototype.decode = function (final) {
    var fs = this.fs, F = this.f;
    if (!this.phased && !this.manual && !this.phaseTried && F.n > this.t0 + 22 * fs) { this.phaseTried = true; this.autoPhase(); }
    // 结束信号（450 Hz）
    var win = Math.round(0.5 * fs);
    while (!this.stopAt && this.stopScan + win <= F.n) {
      if (this.tone(450, this.stopScan, this.stopScan + win) > 0.35) { this.stopRun = (this.stopRun || 0) + 1; if (this.stopRun >= 4) this.stopAt = this.stopScan - 1.5 * fs; }
      else this.stopRun = 0;
      this.stopScan += Math.round(0.25 * fs);
    }
    var end = this.stopAt || F.n;
    // 定相前先等一会儿（避免先按错误的行首显示）；手动模式立即开始
    if (!this.phased && !this.manual && !final && F.n < this.t0 + 22 * fs) return;
    while (this.lineStart(this.next + 1) <= end && this.next < 4000) {
      var r = this.row(this.next);
      this.rows[this.next] = r;
      if (this.cb.onLine) this.cb.onLine(this, this.next, r);
      this.next++;
    }
    if (this.stopAt || final) this.done(this.stopAt ? 'stop' : 'end');
  };
  WefaxDecoder.prototype.finish = function () { if (this.state === 'image') this.decode(true); };
  // 去掉开头的定相行：平滑后中间平坦、行首两侧有定相脉冲的行
  WefaxDecoder.prototype.isPhasingRow = function (r) {
    var W = this.width, k = Math.max(4, Math.round(W / 80)), sm = new Float32Array(W), acc = 0;
    for (var x = 0; x < W; x++) { acc += r[x]; if (x >= k) acc -= r[x - k]; sm[x] = acc / Math.min(x + 1, k); }
    // 行首两侧各占脉冲宽度的一半（按实测宽度，没有测到时按标准的 5%）
    var half = this.pulseMs && this.lpm ? this.pulseMs / 1000 / (60 / this.lpm) / 2 : 0.025;
    var e = Math.max(3, Math.round(W * Math.min(0.06, Math.max(0.005, half)))), mid = 0, n = 0, left = 0, right = 0;
    for (x = 0; x < W; x++) {
      if (x < e) left += r[x]; else if (x >= W - e) right += r[x]; else if (x > 2 * e && x < W - 2 * e) { mid += sm[x]; n++; }
    }
    mid /= n; left /= e; right /= e;
    // 定相脉冲跨在行首两侧：左右两端都要和中间明显不同，而且方向一致
    if (!((left - mid > 70 && right - mid > 70) || (mid - left > 70 && mid - right > 70))) return false;
    var dev = 0;
    for (x = 2 * e + k; x < W - 2 * e; x++) dev += Math.abs(sm[x] - mid);
    dev /= (W - 4 * e - k);
    return dev < 18;
  };
  WefaxDecoder.prototype.firstImageRow = function () {
    // 定相行从开头连续出现；遇到连续 3 行不像定相行就认为图像开始
    var rows = this.rows, limit = Math.min(rows.length, Math.round(this.lpm * 70 / 60)), last = -1, miss = 0;
    for (var y = 0; y < limit; y++) {
      if (this.isPhasingRow(rows[y])) { last = y; miss = 0; }
      else if (++miss >= 3 && (last >= 0 || y >= 6)) break;
    }
    return last + 1;
  };
  WefaxDecoder.prototype.done = function (why) {
    if (this.state !== 'image') return;
    this.state = 'done';
    var self = this, startRow = this.manual ? 0 : this.firstImageRow();
    var result = {
      ioc: this.ioc, lpm: this.lpm, width: this.width, ppm: Math.round(this.ppm), reason: why, phased: this.phased, pulseMs: this.phased ? this.pulseMs : 0,
      // 按给定斜率（ppm）与左右平移（行宽的比例）重新生成图像
      render: function (ppm, shift, invert) {
        var H = self.next - startRow, W = self.width, data = new Uint8ClampedArray(W * Math.max(1, H) * 4);
        for (var y = 0; y < H; y++) {
          var r = self.row(y + startRow, ppm, shift), o = y * W * 4;
          for (var x = 0; x < W; x++) { var v = invert ? 255 - r[x] : r[x]; data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255; o += 4; }
        }
        return { width: W, height: H, data: data };
      }
    };
    result.height = this.next - startRow;
    if (this.cb.onDone) this.cb.onDone(result);
  };

  // ================================================================== 实时重采样（声卡 44.1/48 kHz -> 解码采样率）
  function Resampler(inRate, outRate) {
    this.ratio = inRate / outRate; this.pos = 0; this.prev = 0;
    this.h = lowpass(outRate * 0.42, inRate, 63); this.buf = new Float32Array(63); this.bp = 0; this.last = 0;
  }
  Resampler.prototype.process = function (x) {
    var out = [], h = this.h, n = h.length, buf = this.buf, bp = this.bp;
    for (var i = 0; i < x.length; i++) {
      buf[bp] = x[i];
      var acc = 0, j = bp;
      for (var t = 0; t < n; t++) { acc += h[t] * buf[j]; j = j === 0 ? n - 1 : j - 1; }
      bp = bp + 1 === n ? 0 : bp + 1;
      // 线性插值取出落在 [i-1, i] 之间的输出采样点
      while (this.pos <= 1) { out.push(this.last + (acc - this.last) * this.pos); this.pos += this.ratio; }
      this.pos -= 1; this.last = acc;
    }
    this.bp = bp;
    return Float32Array.from(out);
  };

  // 3×3 中值滤波，去掉噪点（逐通道）
  // 自适应降噪：先估计噪声有多大（干净的图几乎不动），亮度做保边平滑（双边滤波），颜色平滑得更狠——
  // 人眼对颜色细节不敏感，彩色雪花、回声造成的彩色波纹主要在颜色里。strength 0–2，默认 1
  function cleanImage(data, w, h, strength) {
    var k = strength == null ? 1 : strength, N = w * h, Y = new Float32Array(N), U = new Float32Array(N), V = new Float32Array(N), i, x, y;
    for (i = 0; i < N; i++) { var r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2]; Y[i] = 0.299 * r + 0.587 * g + 0.114 * b; U[i] = b - Y[i]; V[i] = r - Y[i]; }
    // 去“咔嗒”点：弱信号时调频解调偶尔读错，图上出现孤立的黑白小点、短横线（只在一行上，和上下两行都差很多）。
    // 双边滤波会把它们当成边缘留下来，先单独处理：像素同时比上下两行都亮（或都暗）超过门限，就用上下平均代替。
    // 只有这种点多（> 2.5%，干净图像实测 < 1%）才做，否则细横线等真实细节会被误伤
    var T = 25, hit = [];
    for (y = 1; y < h - 1; y++) for (x = 0; x < w; x++) {
      var o0 = y * w + x, up = Y[o0 - w], dn = Y[o0 + w], v0 = Y[o0];
      if ((v0 - up > T && v0 - dn > T) || (up - v0 > T && dn - v0 > T)) hit.push(o0);
    }
    var clicks = hit.length / N;
    if (clicks > 0.025) hit.forEach(function (o) { Y[o] = (Y[o - w] + Y[o + w]) / 2; U[o] = (U[o - w] + U[o + w]) / 2; V[o] = (V[o - w] + V[o + w]) / 2; });
    // 噪声估计：相邻像素差的中位数（排除边缘：取中位数而不是平均）
    function sigma(A) { var d = []; for (y = 1; y < h - 1; y += 2) for (x = 1; x < w - 1; x += 2) { var o = y * w + x; d.push(Math.abs(2 * A[o] - A[o - 1] - A[o + 1]) + Math.abs(2 * A[o] - A[o - w] - A[o + w])); } d.sort(function (p, q) { return p - q; }); return (d[d.length >> 1] || 0) / 2.5; }
    var sy = sigma(Y), sc = Math.max(sigma(U), sigma(V));
    // 每一行的颜色噪声（行内二阶差分的中位数）：衰落时个别几行特别花，整幅的噪声估计却不高
    var rn = new Float32Array(h);
    for (y = 0; y < h; y++) { var dd2 = []; for (x = 1; x < w - 1; x += 2) { var oo = y * w + x; dd2.push(Math.abs(2 * U[oo] - U[oo - 1] - U[oo + 1]) + Math.abs(2 * V[oo] - V[oo - 1] - V[oo + 1])); } dd2.sort(function (p, q) { return p - q; }); rn[y] = dd2[dd2.length >> 1] || 0; }
    var rmed = Array.prototype.slice.call(rn).sort(function (p, q) { return p - q; })[h >> 1] || 0;
    function bilateral(A, rad, sr) {
      if (!(sr > 0.5)) return A;
      var out = new Float32Array(N), ws = [], inv = -1 / (2 * sr * sr);
      for (var dy = -rad; dy <= rad; dy++) for (var dx = -rad; dx <= rad; dx++) ws.push([dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * rad * rad * 0.6))]);
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
        var o = y * w + x, c = A[o], sw = 0, sv = 0;
        for (var t = 0; t < ws.length; t++) { var xx = x + ws[t][0], yy = y + ws[t][1]; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; var v = A[yy * w + xx], dd = v - c, wt = ws[t][2] * Math.exp(dd * dd * inv); sw += wt; sv += wt * v; }
        out[o] = sv / sw;
      }
      return out;
    }
    // 亮度：噪声小于 2 时基本不动；颜色：半径 2、容差放宽
    Y = bilateral(Y, 1, k * (sy < 2 ? 0 : 2.2 * sy));
    U = bilateral(U, 2, k * (sc < 2 ? 0 : 3.5 * sc)); V = bilateral(V, 2, k * (sc < 2 ? 0 : 3.5 * sc));
    // 比一般的行花 1.5 倍以上的行：颜色再做两遍水平 1-2-1 平滑（亮度不动，不会糊）
    if (k > 0) for (y = 0; y < h; y++) if (rn[y] > 1.5 * rmed && rn[y] > 4) {
      for (var pass = 0; pass < 2; pass++) [U, V].forEach(function (A) { var o0 = y * w, prev = A[o0]; for (x = 1; x < w - 1; x++) { var c0 = A[o0 + x]; A[o0 + x] = (prev + 2 * c0 + A[o0 + x + 1]) / 4; prev = c0; } });
    }
    var out = new Uint8ClampedArray(data.length);
    for (i = 0; i < N; i++) { var yy2 = Y[i], bb = U[i] + yy2, rr = V[i] + yy2, gg = (yy2 - 0.299 * rr - 0.114 * bb) / 0.587; out[i * 4] = rr; out[i * 4 + 1] = gg; out[i * 4 + 2] = bb; out[i * 4 + 3] = 255; }
    out.noise = { y: sy, c: sc, clicks: clicks };
    return out;
  }
  function median3(data, w, h) {
    var out = new Uint8ClampedArray(data), v = new Array(9);
    for (var y = 1; y < h - 1; y++) for (var x = 1; x < w - 1; x++) for (var c = 0; c < 3; c++) {
      var k = 0;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) v[k++] = data[((y + dy) * w + x + dx) * 4 + c];
      v.sort(function (a, b) { return a - b; });
      out[(y * w + x) * 4 + c] = v[4];
    }
    return out;
  }

  // ================================================================== SSTV 编码（发图）
  // 生成可直接用电台发射的 SSTV 音频。时序与解码器共用同一张模式表；VIS 头、各段频率按规范：
  //   同步 1200 Hz，前肩 / 分隔 1500 Hz（Robot 色差前的前肩为 1900 Hz，Robot 偶数行分隔 1500 / 奇数行 2300 Hz），
  //   像素 1500（黑）–2300 Hz（白）。相位连续合成，每段按累计时间精确取样点，长图也不会因舍入误差倾斜。
  // img：{ width, height, data: RGBA }，尺寸必须等于模式的 w × h
  // opts：fs 采样率（默认 22050）、level 幅度 0–1（默认 0.7）、leadMs 开头静音、voxMs VOX 前导（1900 Hz）、
  //       cwId 结尾 CW 呼号文本、cwWpm、cwHz、tailMs 结尾静音
  var MORSE = { A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.',
    O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..', '0': '-----', '1': '.----',
    '2': '..---', '3': '...--', '4': '....-', '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.', '/': '-..-.',
    '.': '.-.-.-', ',': '--..--', '?': '..--..', '=': '-...-', '+': '.-.-.', '-': '-....-', '@': '.--.-.', "'": '.----.',
    '(': '-.--.', ')': '-.--.-', ':': '---...', '"': '.-..-.', '!': '-.-.--', '&': '.-...' };
  // 勤务符号（连发、中间不留字间隔）：写成 <SK> 这样
  // CH：中文拼音报文开头（————，中国无线电协会《CW 发送汉字报文的推荐操作规范》）；DO：转和文（日文电码），SN：转回欧文。
  // 这张表只用于发送和解析 <..> 写法，解码用的码表不变
  var PROSIGNS = { AR: '.-.-.', SK: '...-.-', KN: '-.--.', BT: '-...-', BK: '-...-.-', AS: '.-...', CT: '-.-.-', SN: '...-.', HH: '........', CH: '----', DO: '-..---' };
  // 和文电码（日文假名，片假名为准；平假名发送时按片假名）。゛ 浊点、゜ 半浊点单独发，跟在假名后面
  var WABUN = { 'ア': '--.--', 'イ': '.-', 'ウ': '..-', 'エ': '-.---', 'オ': '.-...', 'カ': '.-..', 'キ': '-.-..', 'ク': '...-', 'ケ': '-.--', 'コ': '----',
    'サ': '-.-.-', 'シ': '--.-.', 'ス': '---.-', 'セ': '.---.', 'ソ': '---.', 'タ': '-.', 'チ': '..-.', 'ツ': '.--.', 'テ': '.-.--', 'ト': '..-..',
    'ナ': '.-.', 'ニ': '-.-.', 'ヌ': '....', 'ネ': '--.-', 'ノ': '..--', 'ハ': '-...', 'ヒ': '--..-', 'フ': '--..', 'ヘ': '.', 'ホ': '-..',
    'マ': '-..-', 'ミ': '..-.-', 'ム': '-', 'メ': '-...-', 'モ': '-..-.', 'ヤ': '.--', 'ユ': '-..--', 'ヨ': '--', 'ラ': '...', 'リ': '--.',
    'ル': '-.--.', 'レ': '---', 'ロ': '.-.-', 'ワ': '-.-', 'ヰ': '.-..-', 'ヱ': '.--..', 'ヲ': '.---', 'ン': '.-.-.', '゛': '..', '゜': '..--.',
    'ー': '.--.-', '、': '.-.-.-', '」': '.-.-..', '（': '-.--.-', '）': '.-..-.' };
  // 假名拆成发送单元：平假名转片假名，小写假名按大写发，带浊点 / 半浊点的拆成“假名 + ゛ / ゜”
  function kanaUnits(c) {
    var k = c.charCodeAt(0);
    if (k >= 0x3041 && k <= 0x3096) { c = String.fromCharCode(k + 0x60); k += 0x60; }   // 平假名 → 片假名
    var small = 'ァィゥェォッャュョヮヵヶ', big = 'アイウエオツヤユヨワカケ', si = small.indexOf(c);
    if (si >= 0) c = big.charAt(si);
    if (c === 'ヴ') return ['ウ', '゛'];
    if (c === '。') return ['」'];
    if (WABUN[c]) return [c];
    var base = String.fromCharCode(k - 1), base2 = String.fromCharCode(k - 2);
    if ('カキクケコサシスセソタチツテトハヒフヘホ'.indexOf(base) >= 0) return [base, '゛'];
    if ('ハヒフヘホ'.indexOf(base2) >= 0) return [base2, '゜'];
    return null;
  }
  var MORSE_REV = (function () {
    var r = {};
    Object.keys(MORSE).forEach(function (k) { if (!r[MORSE[k]]) r[MORSE[k]] = k; });
    r['...-.-'] = '<SK>'; r['-.--.'] = '<KN>'; r['-...-.-'] = '<BK>'; r['-.-.-'] = '<CT>'; r['........'] = '<HH>';
    return r;
  })();
  // 摩尔斯码的前缀树：节点 0 为根，kid[节点][0 点 / 1 划] → 子节点，ch[节点] → 该节点结束时的字符（无效码为 null）
  var MTREE = (function () {
    var kid = [[-1, -1]], ch = [null];
    Object.keys(MORSE_REV).forEach(function (code) {
      var n = 0;
      for (var i = 0; i < code.length; i++) { var b = code[i] === '.' ? 0 : 1; if (kid[n][b] < 0) { kid[n][b] = kid.length; kid.push([-1, -1]); ch.push(null); } n = kid[n][b]; }
      ch[n] = MORSE_REV[code];
    });
    return { kid: kid, ch: ch };
  })();
  // 概率解码一个词（可选的“概率解码”）：不先判点划再翻译，而是在所有合法的摩尔斯组合里找整体最可能的一串——
  // 每一小段时间有没有信号按包络强弱打分，每个点、划、间隔的长短按此人实测的点长、字间隔打分（偏得越多越不可信），
  // 动态规划一次算出最优解。手键节奏乱、信号弱时更能“兼顾全局”。
  // env：这个词的包络（每毫秒一个）；p：{ dit, ig, cgap, on, off }。返回 { text, score } 或 null
  function probWord(env, p) {
    var step = Math.max(1, Math.round(p.dit / 12)), T = Math.floor(env.length / step);
    if (T < 4 || T > 1500 || !(p.on > p.off)) return null;
    var C = new Float64Array(T + 1), i, j;
    for (i = 0; i < T; i++) {
      var e = 0; for (j = 0; j < step; j++) e += env[i * step + j]; e /= step;
      var z = ((e - p.off) / (p.on - p.off) - 0.5) * 8; C[i + 1] = C[i] + Math.max(-4, Math.min(4, z));   // 有信号的对数似然比（截到 ±4）
    }
    var u = p.dit / step, dah = (p.dah || 3 * p.dit) / step, ig = (p.ig || p.dit) / step, cg = Math.max(2.2 * u, p.cgap / step), S2 = 2 * 0.32 * 0.32;
    function dur(L, m) { var r = Math.log(L / m); return -r * r / S2; }
    var NN = MTREE.kid.length, NEG = -1e18, maxM = Math.ceil(5 * u), maxG = Math.ceil(Math.max(5 * u, cg * 1.9));
    // best[t][node*2 + phase]：在时刻 t、走到前缀树节点 node、刚结束一个间隔（0）/ 点划（1）时的最高得分
    var W = NN * 2, best = new Float64Array((T + 1) * W).fill(NEG), back = new Int32Array((T + 1) * W * 3);
    for (i = 0; i <= T; i++) { best[i * W] = -(C[i] - C[0]); back[(i * W) * 3] = -1; }   // 开头的静音任意长（只算“没信号”的分）
    for (var t = 0; t < T; t++) for (var st = 0; st < W; st++) {
      var b0 = best[t * W + st]; if (b0 <= NEG / 2) continue;
      var node = st >> 1, ph = st & 1, L, sc, to, k;
      if (ph === 0) {   // 接一个点或划
        for (var bit = 0; bit < 2; bit++) {
          var nx = MTREE.kid[node][bit]; if (nx < 0) continue;
          var mu = bit ? dah : u;
          for (L = Math.max(1, Math.floor(mu * 0.35)); L <= Math.min(maxM, T - t); L++) {
            sc = b0 + (C[t + L] - C[t]) + dur(L, mu); to = ((t + L) * W + nx * 2 + 1);
            if (sc > best[to]) { best[to] = sc; k = to * 3; back[k] = t; back[k + 1] = st; back[k + 2] = 0; }
          }
        }
      } else {   // 接一个点内间隔（还在这个字里）或字间隔（这个字结束，回到根）
        for (L = Math.max(1, Math.floor(ig * 0.35)); L <= Math.min(maxG, T - t); L++) {
          var gs = -(C[t + L] - C[t]);
          sc = b0 + gs + dur(L, ig); to = (t + L) * W + node * 2;
          if (sc > best[to]) { best[to] = sc; k = to * 3; back[k] = t; back[k + 1] = st; back[k + 2] = 0; }
          if (MTREE.ch[node]) { sc = b0 + gs + dur(L, cg); to = (t + L) * W; if (sc > best[to]) { best[to] = sc; k = to * 3; back[k] = t; back[k + 1] = st; back[k + 2] = 1; } }
        }
      }
    }
    // 结尾：最后一个点划之后到词尾都是静音（不计长短）
    var bs = NEG, bt = -1, bst = -1;
    for (t = 1; t <= T; t++) for (var n2 = 1; n2 < NN; n2++) { if (!MTREE.ch[n2]) continue; var s0 = best[t * W + n2 * 2 + 1]; if (s0 <= NEG / 2) continue; var tot = s0 - (C[T] - C[t]); if (tot > bs) { bs = tot; bt = t; bst = n2 * 2 + 1; } }
    if (bt < 0) return null;
    var out = [MTREE.ch[bst >> 1]], tt = bt, ss = bst;
    while (tt >= 0) {
      var kk = (tt * W + ss) * 3, pt = back[kk]; if (pt < 0) break;
      var ps = back[kk + 1]; if (back[kk + 2] === 1) out.push(MTREE.ch[ps >> 1]);
      tt = pt; ss = ps;
    }
    return { text: out.reverse().join(''), score: bs };
  }
  // 把文字拆成要发的单元：字母 / 数字 / 标点，或 <SK> 这样的勤务符号；空格表示词间隔
  function cwUnits(text) {
    var out = [], t = String(text || '').toUpperCase(), i = 0;
    while (i < t.length) {
      var c = t[i];
      if (c === '<') {
        var j = t.indexOf('>', i), ps = j > i ? t.slice(i + 1, j) : '';
        if (PROSIGNS[ps]) { out.push({ ch: '<' + ps + '>', code: PROSIGNS[ps] }); i = j + 1; continue; }
      }
      if (/\s/.test(c)) { if (out.length && out[out.length - 1].ch !== ' ') out.push({ ch: ' ' }); i++; continue; }
      if (MORSE[c]) out.push({ ch: c, code: MORSE[c] });
      else if (/[\u3041-\u30ff、。（）]/.test(c)) { var ku = kanaUnits(c); if (ku) ku.forEach(function (x) { out.push({ ch: x, code: WABUN[x] }); }); }
      i++;
    }
    while (out.length && out[out.length - 1].ch === ' ') out.pop();
    return out;
  }
  // 时间：点长 = 1200 / WPM 毫秒（PARIS 标准）。Farnsworth：字符按 wpm 发，字间、词间按 eff 拉长（ARRL 公式）
  function cwTiming(wpm, eff) {
    var dit = 1200 / wpm, charGap = 3 * dit, wordGap = 7 * dit;
    if (eff && eff < wpm) {
      var ta = (60 * wpm - 37.2 * eff) / (wpm * eff) * 1000;   // 每个标准词总共要加的间隔（毫秒）
      charGap = 3 * ta / 19; wordGap = 7 * ta / 19;
    }
    return { dit: dit, dah: 3 * dit, charGap: charGap, wordGap: wordGap };
  }
  // CW 音频：返回采样与每个字符的开始时间（秒），供界面同步显示
  function encodeCW(text, opts) {
    opts = opts || {};
    var fs = opts.fs || 22050, hz = opts.hz || 700, amp = Math.max(0.05, Math.min(1, opts.level == null ? 0.7 : opts.level));
    var T = cwTiming(opts.wpm || 20, opts.eff), units = cwUnits(text), segs = [], marks = [], t = opts.leadMs == null ? 100 : opts.leadMs;
    var jitter = opts.jitter || 0, rnd = opts.seed ? (function (x) { return function () { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; }; })(opts.seed) : Math.random;
    var j = function (ms) { return jitter ? ms * (1 + (rnd() * 2 - 1) * jitter) : ms; };   // 模拟手键的节奏误差
    units.forEach(function (u, k) {
      if (u.ch === ' ') { t += T.wordGap - T.charGap; return; }
      marks.push({ ch: u.ch, t: t / 1000 });
      for (var i = 0; i < u.code.length; i++) {
        var d = j(u.code[i] === '.' ? T.dit : T.dah);
        segs.push([t, d]); t += d;
        if (i < u.code.length - 1) t += j(T.dit);
      }
      if (k < units.length - 1) t += j(T.charGap);
    });
    t += opts.tailMs == null ? 200 : opts.tailMs;
    var N = Math.ceil(t / 1000 * fs), out = new Float32Array(N), w = 2 * Math.PI * hz / fs, ramp = Math.max(1, Math.round((opts.rampMs || 5) / 1000 * fs));
    segs.forEach(function (sg) {
      var a = Math.round(sg[0] / 1000 * fs), b = Math.min(N, Math.round((sg[0] + sg[1]) / 1000 * fs)), n = b - a;
      for (var i = 0; i < n; i++) {
        var e = 1;
        if (i < ramp) e = 0.5 - 0.5 * Math.cos(Math.PI * i / ramp);       // 升余弦起落，避免咔嗒声
        else if (i > n - ramp) e = 0.5 - 0.5 * Math.cos(Math.PI * (n - i) / ramp);
        var tt = (a + i) / fs;   // drift：频率随时间线性漂移（Hz/秒），用于测试解码器跟踪
        out[a + i] = amp * e * Math.sin(opts.drift ? 2 * Math.PI * (hz * tt + opts.drift * tt * tt / 2) : w * (a + i));
      }
    });
    return { samples: out, fs: fs, seconds: t / 1000, marks: marks, timing: T };
  }

  // ================================================================== CW 解码（流式）
  // 自动找音调频率（300–2000 Hz），混频到基带后取包络，按噪声底和信号峰自适应定门限；
  // 点划长短按“点长”自动跟踪，能跟上 5–50 WPM 的速度变化。
  var BW_K = 2.0;
  function CWDecoder(fs, opts) {
    opts = opts || {};
    this.fs = fs; this.cb = opts;
    this.fixedHz = opts.hz || 0;
    this.hz = this.fixedHz || 0;
    this.track = opts.track == null ? 60 : opts.track;   // 固定音调时允许慢慢跟到 ±track Hz 内的信号（设的音调和实际差一点也能解）
    this.near = 0; this.wideN = 0; this.candN = 0; this.lkN = 0;
    // 固定音调：先不解码，等设定音调附近确实出现键控信号，再像自动模式锁定那样估底噪、补解缓冲里的开头。
    // 否则从第一个采样就开始解，底噪和速度都还没摸清，开头的字会丢或解错（快码的短报文甚至整段乱掉）
    this.armed = !this.fixedHz; this.armQ = 0; this.armT = null;
    this.otsu = opts.otsu !== false && !root.QSODSP_NO_OTSU;   // 两类分界门限（见 tick），可关掉做对比
    this.buf = new Float32Array(Math.round(fs * 2.0)); this.bufN = 0; this.bufPos = 0;   // 2 秒：第一次对准前补解用；找音调只看最近 1 秒
    this.sinceScan = 0;
    this.ph = 0; this.i1 = 0; this.q1 = 0; this.i2 = 0; this.q2 = 0; this.i3 = 0; this.q3 = 0;
    this.dec = Math.max(1, Math.round(fs / 1000)); this.dc = 0;        // 包络按 1 ms 取样
    this.env = 0; this.peak = 0; this.noise = 0; this.on = false; this.run = 0;
    this.dit = opts.wpm ? 1200 / opts.wpm : 60;
    this.code = ''; this.gapDone = 0; this.marks = 0; this.cgap = 3 * this.dit;
    this.recentMarks = []; this.recentGaps = []; this.ticks = 0; this.lens = []; this.igaps = []; this.allGaps = []; this.cut = null;
    this.bw = 0; this.setBw();
    this.text = '';
    this.toff = 0; this.tms = 0; this.rev = []; this.profiles = []; this.goodDit = 0; this.lowQ = 0;   // toff：已从 text 开头裁掉的字数
    this.seg = null; this.newSeg('start');
    this.wev = []; this.wraw = ''; this.wgap = 0;   // 开头一段的点划 / 间隔长度：速度、间隔规律摸清后重新断一遍字
  }
  // 找音调：把最近 1 秒分成 25 ms 一段，对 300–2500 Hz 每 10 Hz 算各段的功率。
  // CW 信号时有时无，各段功率高低差别大；不间断的载波各段都一样，噪声则差别小——按“高段与低段之差”打分，
  // 所以附近有更强的载波或噪声时，也会选中真正在发报的那个信号。
  var CW_HI = 2500;   // 自动找音调的上限：有的电台 / SDR 把 CW 音调设得较高
  CWDecoder.prototype.scan = function () {
    var n = Math.min(this.bufN, Math.round(this.fs * 1.0)), x = this.buf, fs = this.fs, start = (this.bufPos - n + x.length) % x.length, step = fs >= 16000 ? 2 : 1, hiHz = CW_HI;
    if (n < fs * 0.4) return;
    var blk = Math.round(fs * 0.025 / step) * step, nb = Math.floor(n / blk), scores = [], best = 0, bv = 0;
    if (nb < 8) return;
    var pw = new Float64Array(nb), L = blk / step, his = [];
    if (!this.tab || this.tab.L !== L) {   // 各频率的 cos / sin 表，只算一次
      this.tab = { L: L, c: [], s: [] };
      for (var f0 = 300; f0 <= hiHz; f0 += 10) {
        var tc = new Float32Array(L), ts = new Float32Array(L), w0 = 2 * Math.PI * f0 / fs;
        for (var j = 0; j < L; j++) { tc[j] = Math.cos(w0 * j * step); ts[j] = Math.sin(w0 * j * step); }
        this.tab.c.push(tc); this.tab.s.push(ts);
      }
    }
    // 先把要用的采样按 step 抽出来，避免反复取模
    var xs = new Float32Array(nb * L);
    for (var q = 0; q < nb * L; q++) xs[q] = x[(start + q * step) % x.length];
    // 300 Hz 以下 6 格（240–290 Hz）也算一下键控得分，只给最低端的“尖不尖”当左侧参照（往低频越来越强的风噪，单看右侧会被当成尖峰）
    var lowSc = [];
    if (!this.fixedHz) for (var lf = 240; lf < 300; lf += 10) {
      var tl = this.tabLo || (this.tabLo = {});
      if (!tl[lf] || tl[lf].L !== L) { var c0 = new Float32Array(L), s0 = new Float32Array(L), w1 = 2 * Math.PI * lf / fs; for (var j1 = 0; j1 < L; j1++) { c0[j1] = Math.cos(w1 * j1 * step); s0[j1] = Math.sin(w1 * j1 * step); } tl[lf] = { L: L, c: c0, s: s0 }; }
      for (var b1 = 0; b1 < nb; b1++) { var re1 = 0, im1 = 0, o1 = b1 * L; for (var k1 = 0; k1 < L; k1++) { var v1 = xs[o1 + k1]; re1 += v1 * tl[lf].c[k1]; im1 += v1 * tl[lf].s[k1]; } pw[b1] = re1 * re1 + im1 * im1; }
      var so1 = Array.prototype.slice.call(pw).sort(function (p, q) { return p - q; });
      lowSc.push(Math.sqrt(so1[Math.floor(nb * 0.85)]) - Math.sqrt(so1[Math.floor(nb * 0.2)]));
    }
    if (lowSc.length) { var al = this.accLo && this.accLo.length === lowSc.length ? this.accLo : lowSc.slice(); for (var la = 0; la < lowSc.length; la++) al[la] = al[la] * 0.65 + lowSc[la] * 0.35; this.accLo = al; }
    var allAm = [];
    for (var fi = 0, f = 300; f <= hiHz; f += 10, fi++) {
      if (this.fixedHz && Math.abs(f - this.fixedHz) > 200) { scores.push(0); his.push(0); continue; }   // 固定了频率（点选的那一路、多路解码）：只看附近，省电
      var tc2 = this.tab.c[fi], ts2 = this.tab.s[fi];
      for (var b = 0; b < nb; b++) {
        var re = 0, im = 0, o = b * L;
        for (var k = 0; k < L; k++) { var v = xs[o + k]; re += v * tc2[k]; im += v * ts2[k]; }
        pw[b] = re * re + im * im;
      }
      if (!this.fixedHz) { var am = new Float64Array(nb); for (b = 0; b < nb; b++) am[b] = Math.sqrt(pw[b]); allAm[fi] = am; }
      var sorted = Array.prototype.slice.call(pw).sort(function (p, q) { return p - q; });
      var lo = sorted[Math.floor(nb * 0.2)], hi = sorted[Math.floor(nb * 0.85)];
      var sc = Math.sqrt(hi) - Math.sqrt(lo);        // 用幅度差打分
      scores.push(sc); his.push(Math.sqrt(hi));
      if (sc > bv) { bv = sc; best = f; }
    }
    // 乐器、人声的音符带谐波：基频和二倍频的强弱一起变（同时起、同时落），CW 是纯正弦，二倍频上只有噪声。
    // 和二倍频（或二分之一频）起落一致、那边又有相当能量的，多半是音符，得分打折，免得锁到音乐上（只看偶次谐波：削波的 CW 主要产生奇次谐波）
    if (!this.fixedHz && !this.noHarm && allAm.length) this.harmonic(scores, allAm, nb);
    // 各频率的得分跨多次扫描累积平均（约 2 秒）：噪声的起伏被平均掉，真信号的得分保持住，弱信号也能锁定
    var acc = this.acc && this.acc.length === scores.length ? this.acc : scores.slice();
    for (var i2 = 0; i2 < scores.length; i2++) acc[i2] = acc[i2] * 0.65 + scores[i2] * 0.35;
    this.acc = acc;
    // 峰够不够“尖”：CW 是窄的，偏开 ±60 Hz 得分就掉下去；风噪、谈话、音乐这类宽带声音（尤其往低频越来越强的风噪）两侧差不多高。
    // 按两侧中较低的一侧算（旁边紧挨着别的台时，至少有一侧是低的）；最低端、最高端只看有的那一侧。优先在尖峰里挑最强的
    var accLo = this.accLo, promOf = function (k) { var sl = k >= 6 ? acc[k - 6] : accLo ? accLo[k] : Infinity, sr = k + 6 < acc.length ? acc[k + 6] : Infinity; return acc[k] / Math.max(Math.min(sl, sr), 1e-12); };
    var bi = -1;
    for (i2 = 0; i2 < acc.length; i2++) if (promOf(i2) > 1.5 && (bi < 0 || acc[i2] > acc[bi])) bi = i2;
    var sharp = bi >= 0;
    if (!sharp) { bi = 0; for (i2 = 1; i2 < acc.length; i2++) if (acc[i2] > acc[bi]) bi = i2; }
    // 2000 Hz 以上（少数电台 / SDR 把音调设得很高）：要明显强过 2000 Hz 以下最强的信号才选它，免得开头的宽带噪声突发把解码拉到高频
    var b20 = Math.round((2000 - 300) / 10);
    if (bi > b20) { var lb = 0; for (i2 = 1; i2 <= b20; i2++) if (acc[i2] > acc[lb]) lb = i2; if (acc[lb] * 1.5 >= acc[bi]) bi = lb; }
    // 音调中心：键击（电键的咔嗒声）是宽带的，也随键控起落，得分高的地方可能落在音调旁边的“裙边”上；
    // 在 ±150 Hz 内取有信号时功率最强的频率，才是真正的音调
    var ah = this.accHi && this.accHi.length === his.length ? this.accHi : his.slice();
    for (i2 = 0; i2 < his.length; i2++) ah[i2] = ah[i2] * 0.65 + his[i2] * 0.35;
    this.accHi = ah;
    { var pk = bi; for (i2 = Math.max(0, bi - 15); i2 <= Math.min(ah.length - 1, bi + 15); i2++) if (ah[i2] > ah[pk] && acc[i2] > acc[bi] * 0.5) pk = i2; bi = pk; }
    // 底噪按 300–2000 Hz 估（和扩大范围以前一样）：高频那段常被电台滤波器压低，混进来会让门槛偏松
    var accN = this.fixedHz ? acc.filter(function (v) { return v > 0; }) : acc.slice(0, b20 + 1);
    // 固定音调只看 ±200 Hz：旁边的强邻台（主瓣、旁瓣）占了其中一大片，中位数会被抬高、锁定质量被算低而被静噪——这时取较低的 30% 处
    var med = accN.slice().sort(function (p, q) { return p - q; })[this.fixedHz ? Math.floor(accN.length * 0.3) : accN.length >> 1] || 1e-12;
    this.med = med;
    var ratio = acc[bi] / med;
    best = 300 + bi * 10;
    this.lastScan = { hz: best, ratio: ratio };
    if (this.hz) {
      this.dry = this.marks === this.mk0 ? (this.dry || 0) + 1 : 0; this.mk0 = this.marks;   // 连续几次扫描没有新的点划
      var cq = Math.max(0, Math.min(acc.length - 1, Math.round((this.hz - 300) / 10))); this.lockQ = acc[cq] / med;
      // 静噪了 1 秒以上（锁定的频率上只剩噪声）又出现键控信号：噪声期间测到的长短不可信，作为新的一段重新摸规律
      if (this.lockQ < 2.5) this.lowQ++; else { if (this.lowQ >= 4 && this.marks > 0) this.newSeg('resume'); this.lowQ = 0; }
      if (this.seg) this.seg.maxQ = Math.max(this.seg.maxQ || 0, this.lockQ);
    }
    // 设定音调和实际差一点时，真正的台可能就在“旁边”：开始解、并确认在当前频率上清楚地解出过信号以后才放
    if (this.fixedHz && this.hz && this.armed && this.fxGood && !this.noNotch) this.setNotch(acc, med); else if (!this.armed) this.notch = null;   // 只在指定了频率时（点选、设定音调、多路解码）：自动寻找时人声、风噪的谐波常被当成邻台
    if (this.fixedHz && !this.armed) {
      // 还没开始解：设定音调上（或 ±track Hz 内更强的键控峰上）连续两次看到键控信号，就对准它、补解最近 2 秒
      var a0 = Math.round((this.fixedHz - 300) / 10), aw = Math.max(1, Math.round((this.track || 10) / 10)), ab = -1;
      for (var ak = Math.max(0, a0 - aw); ak <= Math.min(acc.length - 1, a0 + aw); ak++) if (ab < 0 || acc[ak] > acc[ab]) ab = ak;
      // 设定音调上本身有键控信号就对准它（旁边更强的邻台不管）；设定音调上没有，才挪到附近的峰上，之后 5 秒内还可以改对准更靠近设定值的峰
      // 底噪用 ±200 Hz 内得分的下四分位：旁边有强邻台时它的主瓣、旁瓣占了一大片，中位数会被抬高，设定音调上的信号就一直“不够强”、永远不开始解
      var fl = accN.slice().sort(function (p, q) { return p - q; })[Math.floor(accN.length * 0.25)] || med;
      var pkAt = a0 > 0 && a0 < acc.length - 1 && acc[a0] >= acc[a0 - 1] * 0.9 && acc[a0] >= acc[a0 + 1] * 0.9;
      // 这里按中位数判断（锁定质量另用较低的分位数）：设定音调只在别的台的旁瓣、坡上时，不能当成“设定音调上有信号”
      var mid = accN.slice().sort(function (p, q) { return p - q; })[accN.length >> 1] || med;
      // 设定音调本身是个峰（那里有台）：就对准它，旁边更强的邻台不管；不是峰、只在坡上，且附近有强一倍以上的峰：挪过去
      var onSet = a0 >= 0 && a0 < acc.length && (pkAt ? (acc[a0] / med > 3 || acc[a0] / fl > 5) && !(ab >= 0 && ab !== a0 && acc[ab] > 4 * acc[a0]) : (acc[a0] / mid > 3 && !(ab >= 0 && ab !== a0 && acc[ab] > 2 * acc[a0])));
      var tgt = onSet ? a0 : (ab >= 0 && acc[ab] / mid > 3 && acc[ab] > 2 * acc[a0] ? ab : -1);
      if (tgt >= 0 && (this.armT == null || this.armT === tgt)) { this.armQ++; this.armT = tgt; } else { this.armQ = tgt >= 0 ? 1 : 0; this.armT = tgt >= 0 ? tgt : null; }
      if (this.armQ >= 2) {
        this.hz = 300 + tgt * 10; this.hzArm = this.hz; this.armed = true; this.notch = null; this.nSeen = null; this.lockQ = acc[tgt] / med; this.lockAt = this.text.length;
        if (tgt !== a0) { this.fxGood = true; this.fxRe = 20; } else if (this.lockQ >= 4) this.fxGood = true;
        this.replay(2);
      }
      return;
    }
    if (this.fixedHz) {
      // 设的音调和实际差一点（±track Hz）：
      //   设好以后还从没清楚地锁上过信号（锁定质量一直不够、不出字），而 ±track Hz 内有强一倍以上的键控信号（连续两次在同一处）：
      //   一次性对准过去，并补解最近 1 秒；
      //   一旦在当前频率上清楚地解出过信号，之后只跟 ±10 Hz 的慢漂移——旁边 50–80 Hz 处的邻台、主台停下来时还在发的别的台，都不会把解码拉走
      var tr = this.track, fi0 = Math.round((this.fixedHz - 300) / 10), cur = Math.max(0, Math.min(acc.length - 1, Math.round((this.hz - 300) / 10)));
      var near = function (c, w) { var b = -1; for (var k = Math.max(0, c - w); k <= Math.min(acc.length - 1, c + w); k++) if (b < 0 || acc[k] > acc[b]) b = k; return b; };
      if (this.lockQ >= 4) this.fxGood = true;
      if (tr > 0 && !this.fxGood && this.lowQ >= 2) {
        var tb = near(fi0, Math.round(tr / 10));
        if (tb >= 0 && tb !== cur && acc[tb] / med > 3 && acc[tb] > acc[cur] * 2) {
          var th = 300 + tb * 10;
          if (this.tcand && Math.abs(th - this.tcand) <= 10) { this.hz = th; this.hzArm = th; this.tcand = 0; this.lowQ = 0; this.fxGood = true; this.fxRe = 20; this.lockQ = acc[tb] / med; this.replay(2); }
          else this.tcand = th;
        } else this.tcand = 0;
      } else if (this.fxRe > 0) {
        // 改对准时，之前对准的是先开口的邻台：它的字删掉，速度重新摸
        // 刚自动对准过（不是设定值本身）：5 秒内若出现更靠近设定值的键控峰——例如更强的邻台先开口、主台随后才开始——改对准它一次
        this.fxRe--;
        var cb = -1, wr = Math.round(tr / 10);
        for (var k = Math.max(1, fi0 - wr); k <= Math.min(acc.length - 2, fi0 + wr); k++)
          if (acc[k] >= acc[k - 1] && acc[k] >= acc[k + 1] && acc[k] / med > 3 && acc[k] >= acc[cur] * 0.25 && Math.abs(k - fi0) < Math.abs(cur - fi0) && (cb < 0 || Math.abs(k - fi0) < Math.abs(cb - fi0))) cb = k;
        if (cb >= 0) { var ch = 300 + cb * 10; if (this.tcand && Math.abs(ch - this.tcand) <= 10) { this.tcand = 0; this.fxRe = 0; this.relearn(ch, true); this.hzArm = ch; this.lockQ = acc[cb] / med; this.replay(2); } else this.tcand = ch; }
        else this.tcand = 0;
      } else {
        this.tcand = 0;
        var fb = tr > 0 ? near(cur, 1) : -1;   // ±10 Hz（扫描步长）内的慢漂移
        // 慢漂移最多离开始解时对准的频率 ±20 Hz：真正的音调漂移只有几赫兹，再远就是旁边更强的邻台在一点点把解码拽过去
        if (fb >= 0 && fb !== cur && acc[fb] / med > 3 && acc[fb] > acc[cur] * 1.3 && Math.abs(300 + fb * 10 - this.fixedHz) <= tr && Math.abs(300 + fb * 10 - (this.hzArm || this.fixedHz)) <= 20) this.hz += (300 + fb * 10 - this.hz) * 0.3;
      }
      return;
    }
    if (!this.hz) {
      // 刚找到音调（连续两次在同一处）：把缓冲里的最近 1 秒补解，开头的字符不丢
      if (ratio > 3 && sharp && this.cand && Math.abs(best - this.cand) <= 20) { this.hz = best; this.cand = 0; this.lockQ = ratio; this.lockAt = this.text.length; this.lockAtHz = best; this.replay(); }   // 锁定质量先记上，补解时静噪才起作用
      else this.cand = ratio > 3 && sharp ? best : 0;
      return;
    }
    // 换了台（频率跳了 30 Hz 以上；慢漂移不算）：记下锁上的时刻、点划数；删字的起点若不是在锁上这一路时记的，也从这里记起
    if (this.lockT == null || Math.abs(this.lockHz - this.hz) > 30) {
      this.lockT = this.tms; this.lockHz = this.hz; this.lockMk = this.marks;
      if (this.lockAtHz == null || Math.abs(this.lockAtHz - this.hz) > 30) { this.lockAt = this.text.length; this.lockAtHz = this.hz; }
    }
    if (Math.abs(best - this.hz) <= 40) { if (ratio > 2.5) this.hz += (best - this.hz) * 0.3; this.cand = 0; this.near = 0; return; }
    var ci = Math.max(0, Math.min(acc.length - 1, Math.round((this.hz - 300) / 10)));
    // 附近（±100 Hz）明显更强，且中间没有低谷：多半是同一个台、开始时锁偏了（例如先锁在了键击的裙边上），连续两次就挪过去
    var lo2 = Infinity; for (i2 = Math.min(ci, bi); i2 <= Math.max(ci, bi); i2++) lo2 = Math.min(lo2, acc[i2]);   // 两者之间没有低谷 = 同一个信号的坡
    // 偏 40–70 Hz、强度只有三分之一以下：正是分段频谱的第一旁瓣（25 ms 一段，旁瓣在 ±1.5/25ms 附近），中间隔着零点也照样挪
    var side = Math.abs(best - this.hz) <= 70 && acc[ci] < acc[bi] * 0.35;
    if (Math.abs(best - this.hz) <= 100 && ratio > 4 && acc[bi] > acc[ci] * 2 && (lo2 > acc[ci] * 0.8 || side)) { if (++this.near >= 2) { this.hz = best; this.near = 0; this.cand = 0; } return; }
    this.near = 0;
    // 锁定的频率上约 3 秒一个点划都没解出来（多半锁在了一个起伏的载波上），而别处有强一倍以上的键控信号：换过去，并补解最近 1 秒。
    // 正在发报的台一直有点划，所以旁边出现别的电台照样不会把解码拉走
    if (this.dry >= Math.max(12, Math.ceil(16 * this.dit / 250)) && ratio > 4 && acc[bi] > acc[ci] * 2 && Math.abs(bi - ci) >= 5) { this.dry = 0; this.cand = 0; this.quiet = 0; this.switchTo(best); return; }
    // 锁着的不是尖峰（多半是风噪、谈话、音乐这类宽带声音），别处有强一倍以上的尖峰，持续约 2 秒：换过去并补解。
    // 两个真正的电台都是尖峰，这条不会让解码在两个台之间跳
    // 锁在最低端（360 Hz 以下）的：左边没有可比的参照，尖不尖量不准——往低频越来越强的风噪在这里常被当成尖峰，按“不尖”处理
    var edge = ci < 6;
    if (sharp && (promOf(ci) < 1.5 || edge) && acc[bi] > acc[ci] * 2 && Math.abs(bi - ci) >= 5 && ratio > 4) {
      // 差得很多：两次（约 0.5 秒）就换，开头锁在风噪上时，CW 一来就能接上
      // 之前锁着的是噪声：在噪声上摸出来的速度、长短分界全不能用，按新信号从头摸（另起一行），再补解
      if ((this.wideN = (this.wideN || 0) + 1) >= (acc[bi] > acc[ci] * (edge ? 2.5 : 4) ? 2 : 8)) { this.wideN = 0; this.cand = 0; this.quiet = 0; this.relearn(best); this.replay(); }
      return;
    }
    this.wideN = 0;
    // 锁上以后一个点划都还没解出来，别处却有强 4 倍以上的尖峰（例如开头只有一段噪声时先锁错了地方）：连续两次就换过去并补解
    if (this.lkHz !== this.hz) { this.lkHz = this.hz; this.lkMarks = this.marks; this.lkN = 0; }
    if (sharp && this.marks === this.lkMarks && acc[bi] > acc[ci] * 4 && Math.abs(bi - ci) >= 5 && ratio > 4) {
      if (++this.lkN >= 2) { this.cand = 0; this.quiet = 0; this.switchTo(best); }
      return;
    }
    this.lkN = 0;
    // 刚锁上不久（8 秒内、只解出二十来个点划），别处出现强 3 倍以上的尖峰、这一次扫描也强得多：先前锁的多半是音符、喇叭声，CW 刚出现。
    // 换过去（当成锁错，删字、重新摸规律、补解）。锁上久了、解出很多字以后不再这样换，正在抄的台不会被旁边更强的台抢走
    if (!this.noDom && sharp && this.tms - this.lockT < 8000 && this.marks - this.lockMk <= 20 && acc[bi] > acc[ci] * 3 && scores[bi] > scores[ci] * 2 && Math.abs(bi - ci) >= 5 && ratio > 5) {
      if ((this.domN = (this.domN || 0) + 1) >= 2) { this.domN = 0; this.cand = 0; this.quiet = 0; this.switchTo(best); }
      return;
    }
    this.domN = 0;
    // 当前频率上还有明显的键控信号时不换台（旁边出现别的电台不会把解码拉走）；当前的台安静了才考虑换
    this.quiet = acc[ci] / med > 2.5 ? 0 : (this.quiet || 0) + 1;
    if (this.quiet < 8) { this.cand = 0; return; }   // 当前的台安静了约 2 秒，才考虑换台
    // 换到别的频率：要明显强于其他频率，且连续三次扫描都在同一处
    if (ratio > 4 && this.cand && Math.abs(best - this.cand) <= 20) { if (++this.candN >= 2) { this.cand = 0; this.switchTo(best, true); } }
    else { this.cand = ratio > 4 ? best : 0; this.candN = 0; }
  };
  // 换到指定频率只解那一路（hz 为 0：改回自动寻找）。另起一行，速度规律沿用（同一个台的可能性大），电平、门限重新开始
  // 自动寻找时换到另一个频率。刚锁上几秒、只解出寥寥几个点划就要换：多半是锁在了一个音符、一声喇叭上，CW 随后才出现——
  // 当成锁错，删掉锁错期间的字、重新摸规律，补解最近 1.5 秒（开头的字不丢；再长会把 CW 出现前的干扰也算进电平）；否则照旧（quietSw：当前的台安静了换台，不补解）
  CWDecoder.prototype.switchTo = function (hz, quietSw) {
    if (this.lockT != null && this.tms - this.lockT < 8000 && this.marks - this.lockMk <= 20) { this.relearn(hz); this.replay(1.5); return; }
    this.hz = hz; this.lockAt = this.text.length; this.lockAtHz = hz; if (!quietSw) this.replay();
  };
  // 换到另一个信号、而之前锁着的是噪声：滤波器、电平、速度和长短分界都从头来
  CWDecoder.prototype.relearn = function (hz, drop) {
    if (this.lens.length) this.endChar();
    // 刚锁上不久（8 秒内、只解出二十来个点划）就换走：锁错期间解出来的全是噪声冒出的字，删掉。
    // 锁上很久、已经解出很多字的不删（以前没有这个限制，长录音里换台会把前面几分钟的字全删掉）
    var fresh = drop || (this.lockT != null && this.tms - this.lockT < 8000 && this.marks - this.lockMk <= 20);
    if (fresh && this.lockAt != null && this.text.length > this.lockAt) {
      var cut = this.text.length - this.lockAt; this.text = this.text.slice(0, this.lockAt);
      if (this.cb.onRewrite) this.cb.onRewrite(this.text, this.status(), { cut: cut, text: '', p: this.wordParams() });
    }
    this.wev = []; this.wraw = ''; this.wgap = 0;
    this.tent = null; this.tentSp = null; this.hz = hz; this.notch = null; this.nSeen = null;
    this.i1 = this.q1 = this.i2 = this.q2 = this.i3 = this.q3 = 0; this.nb = null; this.rn = 0;
    this.on = false; this.run = 0; this.pend = 0; this.lens = []; this.igaps = []; this.code = '';
    this.peak = 0; this.noise = 0; this.sig = 0; this.ticks = 0; this.lowQ = 0; this.hist = null;
    this.dit = this.cb.wpm ? 1200 / this.cb.wpm : 60; this.cgap = 3 * this.dit; this.cut = null; this.gapClass = null; this.ig = 0;
    this.recentMarks = []; this.recentGaps = []; this.allGaps = []; this.goodDit = 0; this.setBw();
    if (this.text && !/\n$/.test(this.text)) this.emit('\n');
    this.seg = null; this.newSeg('start');
    this.lockAt = this.text.length; this.lockAtHz = hz;
  };
  CWDecoder.prototype.setHz = function (hz, track) {
    if (this.lens.length) this.endChar();
    this.tent = null; this.tentSp = null;
    this.fixedHz = hz || 0; this.hz = this.fixedHz; this.cand = 0; this.near = 0; this.candN = 0; this.tcand = 0; this.fxGood = false;
    this.armed = !this.fixedHz; this.armQ = 0; this.armT = null;
    if (track != null) this.track = track;
    this.i1 = this.q1 = this.i2 = this.q2 = this.i3 = this.q3 = 0; this.nb = null; this.rn = 0;
    this.on = false; this.run = 0; this.pend = 0; this.lens = []; this.igaps = []; this.code = '';
    this.peak = 0; this.noise = 0; this.sig = 0; this.ticks = 0; this.acc = null; this.accHi = null; this.lowQ = 0; this.lockQ = undefined; this.hist = null;
    if (this.text && !/\n$/.test(this.text)) this.emit('\n');
    this.seg = null; this.newSeg('start');
  };
  CWDecoder.prototype.harmonic = function (scores, A, nb) {
    var nbin = A.length, mean = new Float64Array(nbin), sd = new Float64Array(nbin), i, b;
    for (i = 0; i < nbin; i++) { var m = 0, q = 0, a = A[i]; for (b = 0; b < nb; b++) m += a[b]; m /= nb; for (b = 0; b < nb; b++) q += (a[b] - m) * (a[b] - m); mean[i] = m; sd[i] = Math.sqrt(q / nb) || 1e-12; }
    var corr = function (x, y) { var a = A[x], c = A[y], s = 0; for (var k = 0; k < nb; k++) s += (a[k] - mean[x]) * (c[k] - mean[y]); return s / nb / (sd[x] * sd[y]); };
    var pen = new Float64Array(nbin);
    for (i = 0; i < nbin; i++) {
      var f = 300 + i * 10, hit = false;
      // 二倍频（±20 Hz）：能量至少是基频的十分之一、起落相关系数 0.7 以上
      var h = Math.round((2 * f - 300) / 10);
      for (var d = -2; d <= 2 && !hit; d++) { var j = h + d; if (j >= 0 && j < nbin && mean[j] > 0.1 * mean[i] && corr(i, j) > 0.85) hit = true; }
      // 二分之一频：这里是谐波，基频在下面（基频通常更强）
      var g = Math.round((f / 2 - 300) / 10);
      for (d = -1; d <= 1 && !hit; d++) { j = g + d; if (j >= 0 && j < nbin && mean[j] > 0.5 * mean[i] && corr(i, j) > 0.85) hit = true; }
      if (hit) pen[i] = 1;
    }
    for (i = 0; i < nbin; i++) if (pen[i]) scores[i] *= 0.25;
  };
  // 锁定频率两旁 30–250 Hz 内明显的键控峰（至少有锁定信号的四成强）：在基带上各放一个陷波。频率按相邻三格抛物线插值，精确到几赫兹
  CWDecoder.prototype.setNotch = function (acc, med) {
    var ci = Math.round((this.hz - 300) / 10), want = [], self = this;
    if (ci < 0 || ci >= acc.length) { this.notch = null; return; }
    var ref = Math.max(acc[ci], med * 3);
    for (var k = 1; k < acc.length - 1; k++) {
      var d = Math.abs(k - ci) * 10;
      if (d < 30 || d > 250 || !(acc[k] >= acc[k - 1] && acc[k] > acc[k + 1]) || acc[k] < ref * 0.4 || acc[k] / med < 4) continue;
      var den = acc[k - 1] - 2 * acc[k] + acc[k + 1], dk = den < 0 ? 0.5 * (acc[k - 1] - acc[k + 1]) / den : 0;
      want.push(300 + (k + Math.max(-0.5, Math.min(0.5, dk))) * 10);
    }
    // 连续 3 次扫描都在同一处（±5 Hz）才算邻台：电台的音调是稳的，人声、音乐的谐波一直在变，跟着它们来回改陷波只会引入瞬变
    var seen = this.nSeen || [], ns = [];
    want.forEach(function (f) { var o = seen.filter(function (v) { return Math.abs(v.f - f) <= 5; })[0]; ns.push({ f: f, n: o ? o.n + 1 : 1 }); });
    this.nSeen = ns;
    want = ns.filter(function (v) { return v.n >= 3; }).map(function (v) { return v.f; });
    want = want.sort(function (p, q) { return acc[Math.round((q - 300) / 10)] - acc[Math.round((p - 300) / 10)]; }).slice(0, 2);
    var old = this.notch || [], out = [];
    want.forEach(function (f) {
      var o = old.filter(function (t) { return Math.abs(t.f - f) < 4; })[0];
      if (o) { out.push(o); return; }
      var w = 2 * Math.PI * (f - self.hz) / self.fs;
      out.push({ f: f, c: Math.cos(w), s: Math.sin(w), xr: 0, xi: 0, zr: 0, zi: 0 });
    });
    // 自己的音调慢慢跟着漂了：陷波相对位置跟着改
    out.forEach(function (t) { var w = 2 * Math.PI * (t.f - self.hz) / self.fs; t.c = Math.cos(w); t.s = Math.sin(w); });
    this.notch = out.length ? out : null;
  };
  // 通带里正在键控的信号（最近一次扫描）：[{ hz, q }]，按强弱排序
  CWDecoder.prototype.peaks = function (n) {
    var acc = this.acc, med = this.med, out = [];
    if (!acc || !med) return out;
    // 只认“尖”的峰（两侧 ±60 Hz 中较低的一侧明显更低）：回声、音乐、谈话这类宽带声音冒出来的鼓包不算另一个台
    var sharpAt = function (k) { var sl = k >= 6 ? acc[k - 6] : Infinity, sr = k + 6 < acc.length ? acc[k + 6] : Infinity; return acc[k] > 1.5 * Math.min(sl, sr); };
    var idx = []; for (var i = 1; i < acc.length - 1; i++) if (acc[i] >= acc[i - 1] && acc[i] >= acc[i + 1] && acc[i] / med > 4 && sharpAt(i)) idx.push(i);
    idx.sort(function (a, b) { return acc[b] - acc[a]; });
    // 相隔至少 80 Hz；离更强的信号 150 Hz 以内、又不到它三分之一的，是它的旁瓣或键击，不算
    for (var k = 0; k < idx.length && out.length < (n || 4); k++) {
      var hz = 300 + idx[k] * 10, q = acc[idx[k]] / med;
      if (out.every(function (p) { return Math.abs(p.hz - hz) >= 80 && !(Math.abs(p.hz - hz) < 150 && q < p.q / 3); })) out.push({ hz: hz, q: q });
    }
    return out;
  };
  CWDecoder.prototype.replay = function (sec) {
    // sec 秒，默认 1 秒；固定音调第一次自动对准时补 2 秒（要等锁定质量确认，开头的字常常已经滚到 1 秒以前了）
    var x = this.buf, n = Math.min(this.bufN, Math.round(this.fs * (sec || 1.0))), start = (this.bufPos - n + x.length) % x.length, i;
    // 第一遍只看包络，估出底噪（较低的 20%）和峰值；第二遍从头正式解码
    this.prime = [];
    for (i = 0; i < n; i++) this.demod(x[(start + i) % x.length]);
    var env = this.prime.slice().sort(function (a, b) { return a - b; });
    this.prime = null;
    if (env.length) {
      var low = env.slice(0, Math.max(1, Math.floor(env.length * 0.3)));
      this.noise = Math.max(1e-9, low.reduce(function (a, b) { return a + b; }, 0) / low.length);   // 较低 30% 的平均
      this.peak = env[env.length - 1]; this.ticks = 1e9;
    }
    this.ph = 0; this.i1 = this.q1 = this.i2 = this.q2 = this.i3 = this.q3 = 0; this.dc = 0;
    for (i = 0; i < n; i++) this.demod(x[(start + i) % x.length]);
  };
  // 包络低通的带宽跟着速度走：快码要宽、慢码可以窄（抗噪声更好）
  CWDecoder.prototype.setBw = function () {
    var bw = Math.max(12, Math.min(80, 1000 / this.dit * BW_K));
    if (Math.abs(bw - this.bw) > 2) { this.bw = bw; this.a = 1 - Math.exp(-2 * Math.PI * bw / this.fs); }
  };
  CWDecoder.prototype.push = function (samples) {
    var fs = this.fs;
    for (var k = 0; k < samples.length; k++) {
      var x = samples[k];
      // 环形缓冲，供找音调
      this.buf[this.bufPos] = x; this.bufPos = (this.bufPos + 1) % this.buf.length; if (this.bufN < this.buf.length) this.bufN++;
      if (++this.sinceScan >= fs * 0.25) { this.sinceScan = 0; this.scan(); }
      if (this.hz && this.armed) this.demod(x);
    }
  };
  CWDecoder.prototype.demod = function (x) {
    var a = this.a;
    this.ph += 2 * Math.PI * this.hz / this.fs; if (this.ph > 6.283185307179586) this.ph -= 6.283185307179586;
    var ii = x * Math.cos(this.ph), qq = -x * Math.sin(this.ph);
    // 旁边的强邻台：在基带上它在 +Δf 处，用复数单极点陷波只去掉那一侧（宽约 25 Hz），自己的信号（0 Hz）几乎不受影响
    var NT = this.notch;
    if (NT) for (var nk = 0; nk < NT.length; nk++) {
      var t = NT[nk], zr = ii - (t.c * t.xr - t.s * t.xi) + 0.99 * (t.c * t.zr - t.s * t.zi), zi = qq - (t.c * t.xi + t.s * t.xr) + 0.99 * (t.c * t.zi + t.s * t.zr);
      t.xr = ii; t.xi = qq; t.zr = zr; t.zi = zi; ii = zr; qq = zi;
    }
    this.i1 += a * (ii - this.i1); this.q1 += a * (qq - this.q1);
    this.i2 += a * (this.i1 - this.i2); this.q2 += a * (this.q1 - this.q2);
    this.i3 += a * (this.i2 - this.i3); this.q3 += a * (this.q2 - this.q3);   // 第三级：对邻近电台抑制更好
    // 噪声消隐用的两个参考通道：音调上下各 400 Hz（太低时都放在上面）。CW 信号是窄的，雷电、天电是宽带的——
    // 两边参考通道和信号通道同时变强，就是宽带脉冲，不是点划
    var r = this.nb || (this.nb = { p1: 0, p2: 0, s: new Float64Array(8) }), w = 2 * Math.PI / this.fs, f1 = this.hz + 400, f2 = this.hz > 520 ? this.hz - 400 : this.hz + 800, z = r.s;
    r.p1 += w * f1; if (r.p1 > 6.283185307179586) r.p1 -= 6.283185307179586;
    r.p2 += w * f2; if (r.p2 > 6.283185307179586) r.p2 -= 6.283185307179586;
    z[0] += a * (x * Math.cos(r.p1) - z[0]); z[1] += a * (-x * Math.sin(r.p1) - z[1]); z[2] += a * (z[0] - z[2]); z[3] += a * (z[1] - z[3]);
    z[4] += a * (x * Math.cos(r.p2) - z[4]); z[5] += a * (-x * Math.sin(r.p2) - z[5]); z[6] += a * (z[4] - z[6]); z[7] += a * (z[5] - z[7]);
    if (++this.dc >= this.dec) {
      this.dc = 0;
      var e = Math.sqrt(this.i3 * this.i3 + this.q3 * this.q3);
      this.tick(e, Math.min(Math.hypot(z[2], z[3]), Math.hypot(z[6], z[7])));
    }
  };
  // 每 1 ms 一次：更新峰值 / 底噪，判断有无信号，量点划与间隔
  CWDecoder.prototype.tick = function (e, ref) {
    var ms = 1000 / (this.fs / this.dec);
    if (this.prime) { this.prime.push(e); return; }
    this.tms += ms;
    // 宽带脉冲（雷电等）：参考通道的平时电平慢慢跟随；突然和信号通道一样强时，这一小段保持原来的通 / 断状态
    if (ref != null) {
      if (!this.rn) this.rn = ref;
      var burst = ref > this.rn * 5 && ref > e * 0.5;
      if (!burst) this.rn += (ref - this.rn) * 0.005;
      if (burst || this.blankHold > 0) {
        this.blankHold = burst ? 8 : this.blankHold - 1;   // 脉冲过后再保持几毫秒（滤波器的拖尾）
        this.run += ms; if (this.pend) this.pend = 0;
        if (!this.on) this.idle();
        return;
      }
    }
    // 三点中值：去掉单个采样的尖峰（天电脉冲）
    var h = this.hist || (this.hist = [e, e, e]); h.shift(); h.push(e);
    e = h[0] > h[1] ? (h[1] > h[2] ? h[1] : h[0] > h[2] ? h[2] : h[0]) : (h[0] > h[2] ? h[0] : h[1] > h[2] ? h[2] : h[1]);
    if (this.cb.prob) { var er = this.envR || (this.envR = new Float32Array(16384)); er[this.envN & 16383] = e; this.envN = (this.envN || 0) + 1; }   // 概率解码用：最近 16 秒的包络
    // 信号电平（自动增益）：有信号时快速跟随，没信号时按约 10 个点长回落——衰落（QSB）时门限跟着降
    if (this.on) this.peak += (e - this.peak) * (e > this.peak ? 0.2 : 0.03);
    else {
      // 没信号时回落的快慢看信噪比：信号弱（< 11 dB）时快些，衰落时门限能跟着降；信号够强时慢些（约 30 个点长），
      // 间隔里噪声的起伏不会因为门限降得太快而被当成点划
      var q = this.sig && this.noise ? this.sig / this.noise : 0, td = q <= 3.55 ? 10 : q >= 5 ? 30 : 10 + 20 * (q - 3.55) / 1.45;
      this.peak = Math.max(e, this.peak * Math.exp(-ms / (td * this.dit)));
    }
    // 底噪：只在没有信号时，按包络的平均值慢慢跟随（不能贴着最低点走，否则噪声起伏会被当成信号）
    var warm = ++this.ticks < 60;   // 固定音调、没有回放时的短暂热身
    if (this.noise === 0) this.noise = e;
    // 近期真实信号的电平（只在有信号时慢慢更新）：门限不低于它的 1/5，信号结束后的噪声起伏不会被当成点划
    if (this.on && this.run > this.dit * 0.5) this.sig = this.sig ? this.sig + (Math.min(e, this.sig * 3) - this.sig) * 0.002 : e;
    if (this.sig && this.peak > this.sig * 2) this.peak = this.sig * 2;   // 雷电等强脉冲不会把电平顶得太高，后面的字不会漏
    var lvl = Math.max(this.peak, this.noise * 3, (this.sig || 0) * 0.4), span = lvl - this.noise;
    // 有回声拖尾（点划结束后 25 ms 包络还明显高于底噪，至少量过 8 个点划）：断开门限抬高到和接通一样，点划按时结束，不被拖尾拉长、吞掉后面的间隔
    // 中位数和下四分位都要明显高于零：真正的回声每个点划后面都有拖尾；弱信号、阵风只是偶尔有几个偏高
    var tl = this.tails, rev = false;
    if (!this.noRev && tl && tl.length >= 12) { var ts = tl.slice().sort(function (p, q) { return p - q; }); rev = ts[ts.length >> 1] > 0.035 && ts[ts.length >> 2] > 0.015; }
    this.reverb = rev;
    var want = this.on ? e > this.noise + span * (rev ? 0.5 : 0.35) : e > this.noise + span * 0.5;   // 带回差的门限
    // 两类分界门限：最近 3 秒包络（对数）按 Otsu 分成“有信号 / 没信号”两类，每 100 ms 重算；两类分得开（类间方差占比够大、
    // 电平差 10 dB 以上）时，按两类均值的线性中点给出门限，和原来跟踪峰值、底噪得出的门限取较高的一个——
    // 人声、城市噪声、接收机底噪起伏时，原来的门限常被拉低而冒出假点划。衰落时不用（3 秒统计跟不上，原来的门限能跟着降）
    if (this.otsu) {
      var O = this.ot || (this.ot = { b: new Float32Array(3000), n: 0, p: 0, th: 0, ok: false, k: 0 });
      O.b[O.p] = Math.log(e + 1e-9); O.p = (O.p + 1) % 3000; if (O.n < 3000) O.n++;
      if (++O.k >= 100 && O.n >= 1200) {
        O.k = 0; var lo = Infinity, hi = -Infinity, j; for (j = 0; j < O.n; j++) { if (O.b[j] < lo) lo = O.b[j]; if (O.b[j] > hi) hi = O.b[j]; }
        var NB = 48, H = new Float64Array(NB), w = (hi - lo) / NB || 1; for (j = 0; j < O.n; j++) H[Math.min(NB - 1, Math.floor((O.b[j] - lo) / w))]++;
        var tot = O.n, sum = 0; for (j = 0; j < NB; j++) sum += j * H[j];
        var wb = 0, sb = 0, best = -1, bt = 0, mu = sum / tot, vt = 0; for (j = 0; j < NB; j++) vt += H[j] * (j - mu) * (j - mu);
        for (j = 0; j < NB - 1; j++) { wb += H[j]; sb += j * H[j]; var wf = tot - wb; if (!wb || !wf) continue; var mb = sb / wb, mf = (sum - sb) / wf, bv = wb * wf * (mb - mf) * (mb - mf) / tot; if (bv > best) { best = bv; bt = j; } }
        // 两类的均值（对数域）换回线性：门限放在两者的线性中点，断开门限在 35% 处（和原来的回差一致）
        var w0 = 0, s0 = 0, w1 = 0, s1 = 0; for (j = 0; j < NB; j++) { if (j <= bt) { w0 += H[j]; s0 += H[j] * (lo + (j + 0.5) * w); } else { w1 += H[j]; s1 += H[j] * (lo + (j + 0.5) * w); } }
        O.ok = vt > 0 && best / vt > 0.55 && w0 && w1; if (O.ok) { O.nz = Math.exp(s0 / w0); O.sg = Math.exp(s1 / w1); O.ok = O.sg > O.nz * 3.2 && w1 > tot * 0.08; }
      }
      // 衰落（最近 20 个点划的峰值高低相差约 3.5 dB 以上）时不用：两类分界按 3 秒统计，跟不上衰落，原来的跟踪门限能跟着降
      var mp = this.mpks, fadeQ = false;
      if (mp && mp.length >= 8) { var ms2 = mp.slice().sort(function (p, q) { return p - q; }); fadeQ = ms2[Math.floor(ms2.length * 0.85)] > 1.5 * ms2[Math.floor(ms2.length * 0.15)]; }
      if (O.ok && !fadeQ) {
        var sp2 = O.sg - O.nz, tOn = Math.max(O.nz + sp2 * 0.5, this.noise + span * 0.5), tOff = Math.max(O.nz + sp2 * (rev ? 0.5 : 0.35), this.noise + span * (rev ? 0.5 : 0.35));
        want = this.on ? e > tOff : e > tOn;
      }
    }
    // 只在确实没有信号时更新底噪（刚断开时包络还在回落、或信号刚来还在防抖时都不计入）
    if (!this.on && !want && !this.pend && (warm || this.run > this.dit)) this.noise += (e - this.noise) * (warm ? 0.1 : 0.01);
    if (warm) { this.on = false; this.run = 0; return; }
    // 防抖：新状态要持续约 1/4 个点长才算数，噪声造成的闪断不会把一划拆成两点
    var deb = Math.max(4, Math.min(20, this.dit * 0.25));
    if (this.on) { if (e > this.mpk) this.mpk = e; this.mcnt++; }
    // 回声拖尾：每个点划结束后 25 ms 时包络还剩峰值的几成（干净信号、衰落都在一两成以下，外放加房间混响时明显更高）
    // 量的是“回落”：结束后 25 ms 比 100 ms 时高出多少（回声的拖尾在衰减；阵风、谈话这类起伏的噪声两个时刻差不多高，不算）
    if (!this.on && this.tailAt && this.tms >= this.tailAt && this.tailE1 == null) this.tailE1 = e;
    if (!this.on && this.tailAt && this.tms >= this.tailAt + 75) { var tr = this.tails || (this.tails = []); if (this.tailPk > this.noise) tr.push((this.tailE1 - e) / (this.tailPk - this.noise)); if (tr.length > 24) tr.shift(); this.tailAt = 0; this.tailE1 = null; }
    if (want === this.on) { this.pend = 0; this.run += ms; if (!this.on) this.idle(); return; }
    this.pend = (this.pend || 0) + ms;
    if (this.pend < deb) { this.run += ms; if (!this.on) this.idle(); return; }
    var on = want, len = this.run - this.pend + ms;
    this.edge(on, len, this.pend);
  };
  // 通 / 断状态改变：len 是刚结束的那段（点划或间隔）的长度，pend 是新状态已经持续的时间
  CWDecoder.prototype.edge = function (on, len, pend) {
    if (on && this.cb.prob && !this.wraw && !this.lens.length && this.wFrom == null) this.wFrom = this.envN - Math.round(pend) - Math.round(this.dit);   // 词的第一个点划（往前留一个点长）
    if (!on && this.cb.prob) this.wLast = this.envN - Math.round(pend);
    if (!on && this.mpk > 0) { var pk2 = this.mpks || (this.mpks = []); pk2.push(this.mpk); if (pk2.length > 20) pk2.shift(); }
    if (!on) { this.tailAt = this.tms - pend + 25; this.tailPk = this.mpk; this.tailE1 = null; } else this.tailAt = 0;   // 间隔不到 100 ms 就又有信号：这次不量
    if (on) { this.mpk = 0; this.mcnt = 0; this.lone = !this.lens.length && (!this.text || /\s$/.test(this.text)); }   // 词首的点划（前面暂存着一个 E/T 时不算：EE、IT 之类）
    this.on = on; this.run = pend; this.pend = 0;
    if (this.hz) {
      // 长停顿之后又开始发：可能换了人（轮流发报），作为新的一段
      if (on && this.marks > 0 && len > this.pauseMs()) this.newSeg('pause');
      var evt = { v: on ? -len : len, a: on ? 0 : this.mpk, t: this.tms, lk: !(this.lockQ < 2.5) };
      var rv = this.rev; rv.push(evt); while (rv.length > 400 || (rv.length && rv[0].t < this.tms - 3000)) rv.shift();   // 最近 3 秒，供“静噪后恢复”往回找开头
      var sg = this.seg;
      if (sg && sg.need && !sg.done && !(on && !sg.ev.length)) { sg.ev.push(evt); if (sg.ev.length > 1200) sg.done = true; }
      if (sg && sg.pause && !(on && !sg.pause.buf.length) && sg.pause.buf.length < 400) sg.pause.buf.push(evt);   // 等着判断换没换人的这几个点划
    }
    // 给智能校正：本词里每个点划和间隔的长度（点划附带相对电平，衰落时更不确定）
    if ((this.cb.onWord || this.cb.prob) && this.hz && !(this.lockQ < 2.5)) {
      if (!on) this.wev.push({ m: 1, len: len, q: this.sig > 0 ? Math.min(2, this.mpk / this.sig) : 1 });
      else if (this.wev.length) this.wev.push({ m: 0, len: len });
      else this.wgap = len;   // 本词前面的间隔（判断是不是和上一个词连在一起）
    }   // 正数是点划，负数是间隔
    if (!on) this.mark(len);
    else {
      // 字间隔：记下实际长度（Farnsworth 慢速练习时字间隔会拉得很长）
      var u = this.unit();
      if (this.lens.length && this.gapDone === 0) this.igaps.push(len);   // 字符内部的间隔（拆分无效码时用）
      if (this.marks > 0 && len < u * 30 && !(this.lockQ < 2.5)) { this.allGaps.push(len); if (this.allGaps.length > 48) this.allGaps.shift(); this.gapClass = gapClasses(this.allGaps, u, this.bias()); }
      if (len < (this.gapClass ? this.gapClass[0] : u * 1.8) && this.lens.length) this.ig = this.ig ? this.ig * 0.8 + len * 0.2 : len;   // 点划之间的间隔
      if (len > u * 2 && this.marks > 0) {   // 第一个点划之前的静音不算
        var rg = this.recentGaps; rg.push(len); if (rg.length > 16) rg.shift();
        var sp = rg.length >= 3 ? split2(rg, 1.5) : null;
        if (sp) this.cgap = sp[0];                                       // 字间隔、词间隔两类都有
        else if (rg.length >= 3) {
          var g = rg.slice().sort(function (x, y) { return x - y; })[rg.length >> 1];
          this.cgap = g < 5 * this.dit ? g : this.cgap;                // 只有一类：短的算字间隔
          // Farnsworth：间隔都长、而且彼此差不多，多半全是字间隔
          if (g >= 5 * this.dit && rg.length >= 4 && Math.max.apply(null, rg) / Math.min.apply(null, rg) < 1.5) this.cgap = g;
        }
        this.cgap = Math.max(3 * this.dit, this.cgap);
      }
      this.gapDone = 0;
    }
  };
  CWDecoder.prototype.wordGap = function () { return Math.max(5 * this.unit(), this.cgap * 1.6); };
  // 时间单位：门限的回差会让点划测得偏长、间隔偏短，取“点长 + 点内间隔”的平均，两边的偏差正好抵消
  CWDecoder.prototype.unit = function () { return this.ig ? (this.dit + this.ig) / 2 : this.dit; };
  CWDecoder.prototype.bias = function () { return this.ig ? Math.max(0, (this.dit - this.ig) / 2) : 0; };
  // 把最近的若干个长度分成“短 / 长”两类：相邻两值相差 1.8 倍以上的最大跳变处分开；分不开时返回 null
  function split2(list, minRatio) {
    var a = list.slice().sort(function (x, y) { return x - y; }), at = -1, best = minRatio || 1.8;
    for (var i = 1; i < a.length; i++) { var r = a[i] / a[i - 1]; if (r > best) { best = r; at = i; } }
    if (at < 0) return null;
    var mean = function (b) { return b.reduce(function (s, v) { return s + v; }, 0) / b.length; };
    return [mean(a.slice(0, at)), mean(a.slice(at))];
  }
  // 一维 k-means（对数尺度）：把长度分成 k 群，init 是各群的初始中心；返回各群中心（升序），太近的群会合并
  function kmeans1(list, init) {
    var x = list.map(Math.log), c = init.map(Math.log);
    for (var it = 0; it < 12; it++) {
      var sum = c.map(function () { return 0; }), cnt = c.map(function () { return 0; });
      x.forEach(function (v) { var bi = 0; for (var j = 1; j < c.length; j++) if (Math.abs(v - c[j]) < Math.abs(v - c[bi])) bi = j; sum[bi] += v; cnt[bi]++; });
      c = c.filter(function (v, j) { return cnt[j]; }).map(function (v) { return v; });
      var nc = []; for (var j0 = 0, k0 = 0; j0 < cnt.length; j0++) if (cnt[j0]) nc.push(sum[j0] / cnt[j0]);
      c = nc;   // 没有成员的群去掉
      // 合并离得太近（不到 1.5 倍）的相邻群
      var keep = [c[0]];
      for (var j2 = 1; j2 < c.length; j2++) { if (c[j2] - keep[keep.length - 1] < Math.log(1.5)) keep[keep.length - 1] = (keep[keep.length - 1] + c[j2]) / 2; else keep.push(c[j2]); }
      c = keep;
    }
    return c.map(Math.exp);
  }
  // 按此人发报的习惯把最近的间隔分成“点内 / 字间 / 词间”三群，返回 [点内与字间的分界, 字间与词间的分界]；样本不够时返回 null
  // b：测量偏差（门限的回差让间隔偏短 b、点划偏长 b），先补回去再分群，分界再减回来
  function gapClasses(list, u, b) {
    if (list.length < 12) return null;
    b = b || 0;
    // 初始中心 1、3、7、15 个点长；没有成员的群去掉（Farnsworth 的长字间隔会落在 7、长词间隔落在 15）
    var c = kmeans1(list.map(function (v) { return v + b; }), [u, 3 * u, 7 * u, 15 * u]).map(function (v) { return v - b; });
    if (c[0] > u * 2) return null;                       // 最短的一群应当是点内间隔
    var t1, t2;
    if (c.length >= 3) { t1 = Math.pow(c[0], 0.35) * Math.pow(c[1], 0.65); t2 = Math.sqrt(c[1] * c[2]); }
    else if (c.length === 2) { t1 = Math.pow(c[0], 0.35) * Math.pow(c[1], 0.65); t2 = Math.max(c[1] * 1.7, u * 5); }   // 只分出两群：第二群当字间隔
    else return null;
    t1 = Math.max(t1, c[0] * 1.4);
    // 分界不离开默认值（2 个时间单位）太远：衰落、噪声让分群出错时也不会偏得离谱；Farnsworth（字间隔特别长）除外
    if (!(c.length >= 2 && c[1] > u * 6)) t1 = Math.max(u * 1.4, Math.min(u * 2.6, t1));
    return [t1, Math.max(t2, t1 * 1.4)];
  }
  CWDecoder.prototype.mark = function (len) {
    if (len < Math.max(8, this.dit * 0.3)) return;                      // 毛刺
    var rm = this.recentMarks;
    // 电平明显低于近期信号的点划（信号停了以后的噪声、衰落谷底）不参与速度估计：否则噪声的短脉冲会把速度越估越快
    var faint = (this.sig > 0 && this.mcnt > 0 && this.mpk < this.sig * 0.5) || this.lockQ < 2.5;   // 静噪期间（只有噪声）的也不算
    if (!faint && (len > this.dit * 0.5 || this.marks < 8)) { rm.push(len); if (rm.length > 12) rm.shift(); }   // 太短的脉冲不参与速度估计
    // 点长：最近的点划能分成两类时取短的那类；分不开时看它们比当前点长长还是短
    var sp = rm.length >= 3 && !faint ? split2(rm) : null;
    if (sp && sp[1] / sp[0] < 5) this.dit = this.dit * 0.5 + sp[0] * 0.5;
    else if (rm.length >= 4 && !faint) {
      var avg = rm.reduce(function (s, v) { return s + v; }, 0) / rm.length;
      if (avg < this.dit * 0.6) this.dit = avg;                         // 全是点，而且比估计的快
      else if (avg > this.dit * 2.4) this.dit = avg / 3;                // 全是划，而且比估计的慢
    }
    var dit = this.dit;
    if (faint) { /* 不更新点长 */ } else if (len < dit * 2) this.dit = dit * 0.85 + len * 0.15; else this.dit = dit * 0.85 + len / 3 * 0.15;
    this.dit = Math.max(24, Math.min(240, this.dit));                   // 5–50 WPM
    this.setBw();
    this.marks++;
    if (!faint && this.lockQ >= 4) this.goodDit = this.dit;
    var sg = this.seg;
    if (sg) {
      sg.marks++; if (this.mpk > 0) { sg.as.push(this.mpk); if (sg.as.length > 60) sg.as.shift(); }
      if (sg.marks % 8 === 0) { sg.ditPrev = sg.ditNow; sg.ditNow = this.dit; }
      if (sg.k && !(this.lockQ < 2.5)) { sg.k.push({ len: len, a: this.mpk }); if (sg.k.length >= 3) this.decideSeg(sg); }
    }
    if (rm.length >= 8) {   // 此人的点 / 划分界（先去掉测量偏差）
      var bb = this.bias(), km = kmeans1(rm.map(function (v) { return Math.max(1, v - bb); }), [this.dit, this.dit * 3]);
      this.cut = km.length === 2 ? Math.sqrt(km[0] * km[1]) + bb : this.cut;
    }
    // 词首、电平明显低于近期信号的点划：可能是信号结束后或衰落谷底的噪声，先记下，看后面有没有跟着别的字
    if (!this.lens.length) this.weak = this.lone && this.sig > 0 && this.mcnt > 0 && this.mpk < this.sig * 0.5;
    this.lens.push(len);                                                // 字符收完再按最新的点长判定点划
    this.code = this.lens.map(function () { return '.'; }).join('');
    if (this.lens.length > 9) { this.emit('*'); this.lens = []; this.igaps = []; this.code = ''; }
  };
  CWDecoder.prototype.charCode = function () {
    var dit = this.dit, l = this.lens, mx = Math.max.apply(null, l), mn = Math.min.apply(null, l);
    // 同一个字符里点划都有时，按这个字符自己的长短分开，最稳
    var cut = mx / mn >= 2 ? Math.sqrt(mx * mn) : (this.cut || dit * 2);
    return l.map(function (v) { return v < cut ? '.' : '-'; }).join('');
  };
  // 收完一个字符：无效码时试着在字符内最大的间隔处拆成两个有效字符（字间隔偏短、两个字粘在一起时常见）
  CWDecoder.prototype.endChar = function () {
    var code = this.charCode(), ch = MORSE_REV[code];
    if (!ch && this.lens.length > 1 && this.igaps.length === this.lens.length - 1) {
      var order = this.igaps.map(function (g, i) { return [g, i]; }).sort(function (p, q) { return q[0] - p[0]; });
      for (var k = 0; k < Math.min(2, order.length) && !ch; k++) {
        var at = order[k][1] + 1, c1 = MORSE_REV[code.slice(0, at)], c2 = MORSE_REV[code.slice(at)];
        if (c1 && c2) { this.emit(c1); ch = c2; }
      }
    }
    // 仍然无效：像 HamFist 那样按概率找最可能的有效字符——每个点划离点 / 划分界越近越不确定，翻过来的代价越小；
    // 一个很长的“划”也可能是两个点被噪声连在一起（中间的间隔被填上了）
    if (!ch && this.lens.length) ch = this.softChar();
    // 孤零零一个弱点划（E、T）：暂不输出；后面紧跟着字才补上，接着是词间隔或结束就当噪声丢掉
    if (ch && this.lens.length === 1 && (this.weak || (this.lone && this.lockQ < 4))) { this.tent = ch; this.tentWeak = this.weak; }
    else this.emit(ch || '*');
    this.lens = []; this.igaps = []; this.code = ''; this.weak = false;
  };
  CWDecoder.prototype.softChar = function () {
    var l = this.lens, cut = this.cut || this.dit * 2, d = this.dit, best = null, bc = 2.2;   // 代价上限：太牵强就还是 *
    var base = l.map(function (v) { return v < cut ? '.' : '-'; });
    var cost = l.map(function (v) { return Math.abs(Math.log(v / cut)) * 3; });   // 翻转这个点划的代价（对数距离）
    var tryCode = function (code, c) { var ch = MORSE_REV[code]; if (ch && c < bc) { bc = c; best = ch; } };
    for (var i = 0; i < l.length; i++) {
      var f = base.slice(); f[i] = f[i] === '.' ? '-' : '.'; tryCode(f.join(''), cost[i]);
      for (var j = i + 1; j < l.length; j++) { var f2 = f.slice(); f2[j] = f2[j] === '.' ? '-' : '.'; tryCode(f2.join(''), cost[i] + cost[j] + 0.3); }
      // 长“划”拆成两个点：长度约等于 点 + 间隔 + 点 = 3 个单位时代价最小
      if (base[i] === '-') { var m = base.slice(); m.splice(i, 1, '.', '.'); tryCode(m.join(''), 0.8 + Math.abs(Math.log(l[i] / (3 * d)))); }
    }
    return best;
  };
  // 间隔：超过 2.5 个点长结束一个字符，超过 6 个点长再加一个空格
  CWDecoder.prototype.idle = function () {
    var gap = this.run, dit = this.unit(), gc = this.gapClass;
    if (this.gapDone === 0 && gap > (gc ? gc[0] : dit * 2) && this.lens.length) { this.endChar(); this.gapDone = 1; }
    if (this.gapDone === 1 && gap > (gc ? gc[1] : this.wordGap())) { this.emit(' '); this.gapDone = 2; }
  };
  CWDecoder.prototype.emit = function (ch) {
    // 静噪：锁定的频率上已经几乎没有键控起落（只剩噪声）时不出字；解码照常进行，信号一回来就接着出字
    if (!this.inReseg && this.hz && this.lockQ < 2.5 && ch !== ' ' && ch !== '\n') { this.tent = null; return; }
    if (this.tent) {
      var t = this.tent; this.tent = null;
      if (ch !== ' ' && ch !== '\n') this.emit(t);
      else if (!this.inReseg && !this.tentWeak) { this.tentSp = { ch: t, t: this.tms }; return; }   // 后面是词间隔：电平正常的先记着，下一个字隔着正常的词间隔就来了（像“E E TEST”）再补上
    }
    if (this.tentSp) {
      var ts = this.tentSp; this.tentSp = null;
      // 隔着正常的词间隔又有字来了：补出暂存的那个字和空格；隔得很长（前后都是长静音）就当噪声丢掉
      var gc = this.gapClass, wg = gc ? gc[1] : this.wordGap();
      if (ch !== ' ' && ch !== '\n' && this.tms - ts.t < wg * 1.8 + 14 * this.unit()) { var l0 = this.text.slice(-1); if (this.text && !/\s/.test(l0)) this.emit(' '); this.emit(ts.ch); this.emit(' '); }
    }
    var last = this.text.slice(-1);
    if (ch === ' ' && (!this.text || last === ' ' || last === '\n')) return;
    if (ch === '\n') { if (!this.text || last === '\n') return; if (last === ' ') { this.text = this.text.slice(0, -1); if (this.cb.onRewrite) this.cb.onRewrite(this.text, this.status(), { cut: 1, text: '', p: this.wordParams() }); } }
    if (!this.inReseg) { if (ch === ' ' || ch === '\n') this.flushWord(); else this.wraw += ch; }
    this.text += ch;
    if (!this.inReseg && this.text.length > 8000) { var cut = this.text.length - 6000; this.text = this.text.slice(cut); this.toff += cut; }   // 只留最近的文字
    var sg = this.seg;
    if (!this.inReseg && sg && sg.need && !sg.done) { sg.evAt = sg.ev.length; sg.evTextAt = this.toff + this.text.length; }
    if (this.cb.onChar) this.cb.onChar(ch, this.status());
    if (!this.inReseg && sg && sg.need && !sg.done && this.calibReady(sg)) this.reseg(sg);
  };
  // 长停顿：超过 2 倍的词间隔、至少 1 秒（轮流发报时交接的停顿常在 1–3 秒）
  CWDecoder.prototype.pauseMs = function () { return Math.max(1000, 2 * (this.gapClass ? this.gapClass[1] : this.wordGap())); };
  // 这一段的规律摸清了：至少 16 个点划、已分出间隔的类别、最近两轮的点长相差不到 12%；最多等 40 个点划
  CWDecoder.prototype.calibReady = function (sg) {
    if (sg.marks >= 40 || sg.ev.length > 600) return true;
    if (!(sg.marks >= 16 && !!this.gapClass && sg.ditPrev > 0 && Math.abs(sg.ditNow - sg.ditPrev) / sg.ditNow < 0.12)) return false;
    // 还要见过至少 3 个词间隔、4 个字间隔：Farnsworth 慢速的字间隔拉得很长，见得太少会把字间隔当成词间隔
    var t1 = this.gapClass[0], t2 = this.gapClass[1], nw = 0, nc = 0;
    for (var i = 0; i < sg.ev.length; i++) { var g = -sg.ev[i].v; if (g > t2) nw++; else if (g > t1) nc++; }
    return nw >= 3 && nc >= 4;
  };
  // 收尾、分段时提前重断的最低要求：间隔已分出类别，见过至少 2 个词间隔、3 个字间隔
  CWDecoder.prototype.calibOk = function (sg) {
    if (sg.marks < 6 || !this.gapClass) return false;
    var t1 = this.gapClass[0], t2 = this.gapClass[1], nw = 0, nc = 0;
    for (var i = 0; i < sg.ev.length; i++) { var g = -sg.ev[i].v; if (g > t2) nw++; else if (g > t1) nc++; }
    return nw >= 2 && nc >= 3;
  };
  // 统计清零（噪声期间测到的长短不可信、或换了个发报习惯不同的人）
  CWDecoder.prototype.resetStats = function (dit) {
    this.recentMarks = []; this.recentGaps = []; this.allGaps = []; this.gapClass = null; this.cut = null; this.ig = 0;
    if (dit) this.dit = dit;
    this.cgap = 3 * this.dit; this.setBw();
  };
  // 用一批点划 / 间隔长度快速摸规律（换人、静噪恢复时，不必等慢慢跟踪）
  CWDecoder.prototype.learn = function (evs) {
    var rm = this.recentMarks, ag = this.allGaps, i, v;
    for (i = 0; i < evs.length; i++) { v = evs[i].v; if (v > 0) { if (v >= 8) { rm.push(v); if (rm.length > 12) rm.shift(); } } else if (-v < this.dit * 30) { ag.push(-v); if (ag.length > 48) ag.shift(); } }
    var sp = rm.length >= 3 ? split2(rm) : null;
    if (sp && sp[1] / sp[0] < 5) this.dit = sp[0];
    else if (rm.length >= 2) { var md = rm.slice().sort(function (a, b) { return a - b; })[rm.length >> 1]; if (md < this.dit * 0.6) this.dit = md; else if (md > this.dit * 2.4) this.dit = md / 3; }
    this.dit = Math.max(24, Math.min(240, this.dit));
    this.gapClass = gapClasses(ag, this.unit(), this.bias()); this.setBw();
  };
  function median(a) { var b = a.slice().sort(function (x, y) { return x - y; }); return b.length ? b[b.length >> 1] : 0; }
  // 新的一段：start（开始收听）、pause（长停顿后又开始发）、resume（静噪后又有信号）
  CWDecoder.prototype.newSeg = function (reason) {
    var old = this.seg, at = this.toff + this.text.length;
    // 长停顿、静噪后恢复：先不切开，看接下来 3 个点划——节奏或电平和之前明显不同（换了人、或之前收到的是噪声）才切开
    this.tent = null; this.tentSp = null;   // 停顿前暂存的单个 E/T 不跨过停顿补出
    if (reason === 'resume' && old && old.k && old.pause && old.pause.reason === 'pause') {   // 等着判断的长停顿后，又是静噪后恢复：按“恢复”判断（前面那段可能是噪声）
      var f0 = this.tms - 1500, rw0 = this.rev.filter(function (e) { return e.t > f0; }); while (rw0.length && rw0[0].v < 0) rw0.shift();
      old.k = []; old.pause.reason = 'resume'; old.pause.rw = rw0; old.pause.buf = []; old.pause.tms = this.tms;
      return;
    }
    if (reason !== 'start' && old && !old.k) {
      var from = this.tms - 1500, rw = null;
      if (reason === 'resume') { rw = this.rev.filter(function (e) { return e.t > from; }); while (rw.length && rw[0].v < 0) rw.shift(); }
      old.k = []; old.pause = { reason: reason, t0: at, ev: old.ev.length, lvl: old.as.length ? median(old.as) : 0, maxQ: old.maxQ || 0, marks: old.marks, rw: rw, tms: this.tms, buf: [], dit: this.dit };   // 停顿时的点长：判断时不受新来的点划影响
      return;
    }
    if (reason !== 'start') return;
    this.seg = { reason: reason, ev: [], t0: at, evAt: 0, evTextAt: at, marks: 0, as: [], need: true, done: false, k: null, ditNow: 0, ditPrev: 0 };
  };
  // 停顿 / 恢复后的前 3 个点划：和之前比，节奏或电平明显不同就切开——先找以前存的档案，没有就重新摸规律
  CWDecoder.prototype.decideSeg = function (sg) {
    var k = sg.k, pz = sg.pause, d = pz && pz.dit || this.dit, mis = 0, lvl = median(k.map(function (x) { return x.a; })), i;
    sg.k = null; sg.pause = null;
    if (!pz) return;
    for (i = 0; i < k.length; i++) { var r = k[i].len / d; if (!(r > 0.6 && r < 1.6) && !(r > 2.2 && r < 4.6)) mis++; }
    var db = pz.lvl > 0 && lvl > 0 ? Math.abs(20 * Math.log(lvl / pz.lvl) / Math.LN10) : 0;
    if (!(mis >= 2 || (db > 6 && mis >= 1))) return;   // 还是同一个人、同一个信号
    // 之前那一段：静噪恢复前很短、锁定一直很勉强、电平低 6 dB 以上——那是噪声冒出来的字，去掉；否则是前一个人，校准它的开头、存档
    var noise = pz.reason === 'resume' && pz.maxQ < 4 && pz.marks < 60 && pz.lvl > 0 && lvl > pz.lvl * 2;
    var evTextAt = sg.evTextAt, nowEnd = this.toff + this.text.length;
    if (!sg.done && sg.need) { sg.ev = sg.ev.slice(0, pz.ev); sg.evAt = Math.min(sg.evAt, pz.ev); sg.evTextAt = Math.min(evTextAt, pz.t0); }
    var ns = { reason: pz.reason, ev: [], t0: pz.t0, evAt: 0, evTextAt: nowEnd, marks: k.length, as: k.map(function (x) { return x.a; }), need: true, done: false, k: null, ditNow: 0, ditPrev: 0 };
    if (noise) { this.seg = ns; this.dropText(sg.t0, ns); }
    else {
      if (!sg.done && sg.need && this.calibOk(sg)) this.reseg(sg);
      if (sg.marks >= 10 && sg.as.length >= 6) this.saveProfile(sg);
      ns.t0 = Math.min(pz.t0 + (this.toff + this.text.length - nowEnd), this.toff + this.text.length);   // 停顿处（前一段重断可能改了长度）
      this.seg = ns;
    }
    var best = null, bs = 1e9;
    for (var j = 0; !noise && j < this.profiles.length; j++) {
      var pf = this.profiles[j], pdb = Math.abs(20 * Math.log(lvl / pf.lvl) / Math.LN10), pm = 0;
      for (i = 0; i < k.length; i++) { var r2 = k[i].len / pf.dit; if (!(r2 > 0.6 && r2 < 1.6) && !(r2 > 2.2 && r2 < 4.6)) pm++; }
      if (pm === 0 && pdb < 6 && pdb < bs) { bs = pdb; best = pf; }
    }
    // 这一段已经收到的点划补进来（恢复时往回多找 1.5 秒：静噪还没放开时的开头），开头可以重断
    var evs;
    evs = (pz.reason === 'resume' && pz.rw ? pz.rw : []).concat(pz.buf);
    ns.ev = evs;
    if (best) this.loadProfile(best);
    else { this.resetStats(this.goodDit || this.dit); this.learn(evs.length ? evs : k.map(function (x) { return { v: x.len }; })); }
    if (!noise && this.text && this.text.slice(-1) !== '\n') this.emitBreak(ns);
  };
  // 换人：另起一行（已经输出的这一段的字挪到新的一行）
  CWDecoder.prototype.emitBreak = function (sg) {
    var at = sg.t0 - this.toff;
    if (at <= 0 || at > this.text.length) return;
    var head = this.text.slice(0, at).replace(/\s+$/, ''), tail = this.text.slice(at).replace(/^\s+/, '');
    var old = this.text.slice(head.length);
    this.text = head + '\n' + tail;
    sg.t0 = this.toff + head.length + 1; sg.evTextAt = this.toff + this.text.length;
    if (this.cb.onRewrite) this.cb.onRewrite(this.text, this.status(), { cut: old.length, text: '\n' + tail, p: this.wordParams() });
  };
  // 去掉 [from, 这一段开头) 之间的文字（前一段是噪声）
  CWDecoder.prototype.dropText = function (from, sg) {
    var a = Math.max(0, from - this.toff), b = sg.t0 - this.toff;
    if (b <= a || b > this.text.length) return;
    var rest = this.text.slice(b).replace(/^\s+/, ''), old = this.text.length - a, head = this.text.slice(0, a);
    this.text = head + rest; var sh = this.text.length - (head.length + rest.length);
    var dlt = old - rest.length; sg.t0 -= dlt; sg.evTextAt -= dlt;
    if (this.cb.onRewrite) this.cb.onRewrite(this.text, this.status(), { cut: old, text: rest, p: this.wordParams() });
  };
  CWDecoder.prototype.saveProfile = function (sg) {
    var lvl = median(sg.as), p = { lvl: lvl, dit: this.dit, ig: this.ig, cut: this.cut, cgap: this.cgap, gapClass: this.gapClass, allGaps: this.allGaps.slice(), recentMarks: this.recentMarks.slice(), recentGaps: this.recentGaps.slice(), sig: this.sig };
    for (var j = 0; j < this.profiles.length; j++) {
      var q = this.profiles[j];
      if (Math.abs(20 * Math.log(lvl / q.lvl) / Math.LN10) < 4 && Math.abs(q.dit - p.dit) / p.dit < 0.2) { this.profiles[j] = p; return; }
    }
    this.profiles.push(p); if (this.profiles.length > 6) this.profiles.shift();
  };
  CWDecoder.prototype.loadProfile = function (p) {
    this.dit = p.dit; this.ig = p.ig; this.cut = p.cut; this.cgap = p.cgap; this.gapClass = p.gapClass;
    this.allGaps = p.allGaps.slice(); this.recentMarks = p.recentMarks.slice(); this.recentGaps = p.recentGaps.slice(); this.setBw();
  };
  // 开头重断：刚锁定时还不知道此人的速度和间隔习惯（尤其 Farnsworth 慢速：字间隔拉得很长，容易被当成词间隔，
  // 出现“T E X T”），等规律摸清后，用最终的点长、点划分界和间隔分类把开头记下的长度重新断字，替换开头的文字
  CWDecoder.prototype.reseg = function (sg) {
    sg.done = true;
    var ev = sg.ev.slice(0, sg.evAt), gc = this.gapClass, u = this.unit(), d = this.dit;
    var t1 = gc ? gc[0] : u * 2, t2 = gc ? gc[1] : this.wordGap();
    var a0 = sg.t0 - this.toff, a1 = sg.evTextAt - this.toff;
    if (ev.length < 6 || a0 < 0 || a1 > this.text.length || a1 < a0) return;
    // 开头的证据清理：断成“组”（字间隔分开），在第一组像样的字出现之前，丢掉明显是噪声的孤立点划——
    // 电平远低于这一段的正常点划、长短既不像点也不像划、或者前后都隔着很长的静音（真正发的 E、T 两边是正常的词间隔）
    var groups = [], cur = null, gapBefore = 1e9;
    for (var i = 0; i < ev.length; i++) {
      var v = ev[i].v;
      if (v > 0) { if (!cur) { cur = { from: i, n: 0, amp: [], len: [], gb: gapBefore, lk: false }; groups.push(cur); } cur.n++; cur.amp.push(ev[i].a); cur.len.push(v); if (ev[i].lk) cur.lk = true; }
      else if (-v > t1) { if (cur) cur.ga = -v; cur = null; gapBefore = -v; }
    }
    var mq = median(sg.as.length ? sg.as : [1]), skipTo = 0;
    for (var gI = 0; gI < groups.length; gI++) {
      var G = groups[gI], weak = median(G.amp) < mq * 0.45;
      var lone = G.n === 1, r = G.len[0] / d, odd = lone && !(r > 0.55 && r < 1.6) && !(r > 2.0 && r < 4.8);
      if (weak || odd) { skipTo = gI + 1; continue; }
      // 一串孤立的单个点划（E、T），后面隔着很长的静音才开始真正的报文：整串都是噪声（真正发的“E E TEST”后面紧接着正文）
      if (lone) { var j2 = gI; while (j2 < groups.length && groups[j2].n === 1 && !(groups[j2].ga > t2 * 2.2)) j2++; if (j2 < groups.length && groups[j2].n === 1 && groups[j2].ga > t2 * 2.2) { skipTo = gI = j2 + 0; skipTo++; continue; } }
      break;
    }
    var start = skipTo < groups.length ? groups[skipTo].from : ev.length, mute = {};
    for (gI = skipTo; gI < groups.length; gI++) if (!groups[gI].lk) for (var m2 = groups[gI].from, c2 = 0; c2 < groups[gI].n; m2++) if (ev[m2].v > 0) { mute[m2] = 1; c2++; }   // 静噪期间的点划：当时没出字，重断时也不出
    var save = { lens: this.lens, igaps: this.igaps, text: this.text, cb: this.cb, tent: this.tent, weak: this.weak, wraw: this.wraw };
    var self = this;
    this.cb = {}; this.text = ''; this.tent = null; this.inReseg = true; this.lens = []; this.igaps = []; this.weak = false;
    var emitChar = function () { if (self.lens.length) { self.endChar(); } };
    for (i = start; i < ev.length; i++) {
      var vv = ev[i].v;
      if (vv > 0) { if (vv >= Math.max(8, this.dit * 0.3) && !mute[i]) this.lens.push(vv); }
      else {
        var g = -vv;
        if (g > t1) { emitChar(); if (g > t2) this.emit(' '); }
        else if (this.lens.length) this.igaps.push(g);
      }
    }
    emitChar();
    var out = this.text.replace(/\s+$/, '');
    this.inReseg = false;
    this.lens = save.lens; this.igaps = save.igaps; this.cb = save.cb; this.tent = save.tent; this.weak = save.weak; this.wraw = save.wraw;
    this.text = save.text;
    var head = this.text.slice(a0, a1).replace(/\s+$/, ''), tail = this.text.slice(a1);
    if (out !== head && (out || skipTo)) {
      var lead = this.text.slice(0, a0), rest = out + (out && tail && !/^\s/.test(tail) ? ' ' : '') + (out ? tail : tail.replace(/^\s+/, ''));
      var old = this.text.length - a0;
      this.text = lead + rest;
      if (this.cb.onRewrite) this.cb.onRewrite(this.text, this.status(), { cut: old, text: rest, p: this.wordParams() });
    }
  };
  // 一个词收完：把原始结果和测得的长度交给智能校正（cwfix.js）
  CWDecoder.prototype.flushWord = function () {
    // 概率解码：整个词重新找最可能的读法，和直接判出来的不同就换掉
    // 只在这个词里各点划强弱差不多（相差不到 6 dB、没有明显衰落）时用：衰落时整体电平不准，概率模型反而容易错
    var qs = this.wev.filter(function (v) { return v.m && v.q > 0; }).map(function (v) { return v.q; }), flat = qs.length && Math.max.apply(null, qs) / Math.min.apply(null, qs) < 2;
    if (this.cb.prob && flat && this.wraw && this.wFrom != null && this.wLast > this.wFrom && this.envN - this.wFrom < 16000) {
      var a = Math.max(this.wFrom, this.envN - 16000), b = Math.min(this.envN, this.wLast + Math.round(this.dit)), env = new Float32Array(b - a);
      for (var q = a; q < b; q++) env[q - a] = this.envR[q & 16383];
      var dah = this.cut ? Math.max(2 * this.dit, Math.min(5 * this.dit, this.cut * this.cut / this.dit)) : 3 * this.dit;   // 此人实测的划长（点划分界是点长和划长的几何平均）
      var r = probWord(env, { dit: this.dit, dah: dah, ig: this.ig, cgap: this.cgap, on: this.sig || this.peak, off: this.noise });
      if (r && r.text && r.text !== this.wraw && this.text.slice(-this.wraw.length) === this.wraw) {
        var cut = this.wraw.length; this.text = this.text.slice(0, -cut) + r.text; this.wraw = r.text;
        if (this.cb.onRewrite) this.cb.onRewrite(this.text, this.status(), { cut: cut, text: r.text, p: this.wordParams() });
      }
    }
    this.wFrom = null;
    if (this.cb.onWord && (this.wraw || this.wev.length)) {
      this.cb.onWord({ raw: this.wraw, ev: this.wev, gapBefore: this.wgap, p: this.wordParams() });
    }
    this.wev = []; this.wraw = ''; this.wgap = 0;
  };
  // 当前的长短分界（点 / 划、字间 / 词间）：交给智能校正、语言层按点划长短自己断字用
  CWDecoder.prototype.wordParams = function () {
    var gc = this.gapClass, u = this.unit();
    return { u: u, dit: this.dit, cut: this.cut || this.dit * 2, bias: this.bias(), t1: gc ? gc[0] : u * 2, t2: gc ? gc[1] : this.wordGap() };
  };
  CWDecoder.prototype.status = function () {
    // 门限会让点显得偏短、间隔偏长：速度按“点长 + 点内间隔”的平均算
    var unit = this.ig ? (this.dit + this.ig) / 2 : this.dit;
    return { wpm: Math.round(1200 / unit), hz: Math.round(this.hz), snr: this.noise > 0 ? 20 * Math.log10(this.peak / this.noise) : 0, on: this.on };
  };
  CWDecoder.prototype.finish = function () {
    if (this.on) { this.mark(this.run); this.on = false; this.run = 0; }
    if (this.lens.length) this.endChar();
    this.tent = null;
    var sg = this.seg;
    if (sg && sg.need && !sg.done && this.calibOk(sg)) { sg.evAt = sg.ev.length; sg.evTextAt = this.toff + this.text.length; this.reseg(sg); }
    this.flushWord();
  };
  // 亮度 + 色差模式（Robot、PD、MP）按电视的“窄范围”发：亮度 16–235、色差 16–240（中心 128），与 MMSSTV、QSSTV 等常用软件一致，
  // 对方收到的图黑白两端不会被削掉、颜色也不会偏艳
  function sstvYuv(r, g, b) { var Y = 0.299 * r + 0.587 * g + 0.114 * b; return [16 + Y * 219 / 255, 128 + (b - Y) * 0.564 * 224 / 255, 128 + (r - Y) * 0.713 * 224 / 255]; }
  // FSK ID 可用的字符：大写字母、数字、/ 和 -，最多 16 个
  function fskIdText(v) { return String(v || '').toUpperCase().replace(/[^A-Z0-9\/-]/g, '').slice(0, 16); }

  function encodeSSTV(img, vis, opts) {
    opts = opts || {};
    var m = MODES[vis];
    if (!m) throw new Error('不支持的 SSTV 模式');
    if (!img || img.width !== m.w || img.height !== m.h) throw new Error('图像尺寸应为 ' + m.w + '×' + m.h);
    var fs = opts.fs || 22050, amp = Math.max(0.05, Math.min(1, opts.level == null ? 0.7 : opts.level));
    var W = m.w, H = m.h, px = img.data, segs = [];   // [频率 Hz（0 为静音）, 时长 ms]
    var tone = function (f, ms) { if (ms > 0) segs.push([f, ms]); };
    var P = function (x, y) { var o = (Math.min(H - 1, y) * W + x) * 4; return [px[o], px[o + 1], px[o + 2]]; };
    var val = function (v) { return 1500 + Math.max(0, Math.min(255, v)) / 255 * 800; };
    tone(0, opts.leadMs == null ? 300 : opts.leadMs);
    tone(1900, opts.voxMs || 0);                       // VOX 前导：与引导音同频，接收方只会当作较长的引导音
    tone(1900, 300); tone(1200, 10); tone(1900, 300); tone(1200, 30);
    if (vis > 255) { for (var b = 0; b < 16; b++) tone((vis >> b) & 1 ? 1100 : 1300, 30); }   // MMSSTV 16 位扩展 VIS
    else {
      var ones = 0;
      for (b = 0; b < 7; b++) { var bit = (vis >> b) & 1; ones += bit; tone(bit ? 1100 : 1300, 30); }
      tone(ones % 2 ? 1100 : 1300, 30);              // 偶校验
    }
    tone(1200, 30);                                   // 停止位
    if (m.scottie) tone(1200, 9);                     // Scottie：VIS 后先发一个同步脉冲
    for (var n = 0; n < m.rows; n++) {
      var sepCount = 0, prev = '';
      for (var k = 0; k < m.segs.length; k++) {
        var name = m.segs[k][0], dur = m.segs[k][1];
        if (name === 'sync') { tone(1200, dur); prev = name; continue; }
        if (name === 'porch') { tone(prev === 'sep' && (m.color === 'r36' || m.color === 'yuv') ? 1900 : 1500, dur); prev = name; continue; }
        if (name === 'sep') {
          var sf = 1500;
          if (m.color === 'r36') sf = n % 2 ? 2300 : 1500;
          if (m.color === 'yuv') sf = sepCount ? 2300 : 1500;
          sepCount++; tone(sf, dur); prev = name; continue;
        }
        prev = name;
        var pw = dur / W;
        for (var x = 0; x < W; x++) {
          var v;
          if (name === 'R' || name === 'G' || name === 'B') v = P(x, n)['RGB'.indexOf(name)];
          else if (name === 'Y') v = sstvYuv.apply(null, P(x, n))[0];
          else if (name === 'Y0') v = sstvYuv.apply(null, P(x, 2 * n))[0];
          else if (name === 'Y1') v = sstvYuv.apply(null, P(x, 2 * n + 1))[0];
          else if (name === 'RY' || name === 'BY') {
            var kk = name === 'RY' ? 2 : 1;
            v = m.color === 'pd' ? (sstvYuv.apply(null, P(x, 2 * n))[kk] + sstvYuv.apply(null, P(x, 2 * n + 1))[kk]) / 2 : sstvYuv.apply(null, P(x, n))[kk];
          } else if (name === 'C') {
            var y0 = n - (n % 2), k2 = n % 2 ? 1 : 2;
            v = (sstvYuv.apply(null, P(x, y0))[k2] + sstvYuv.apply(null, P(x, Math.min(H - 1, y0 + 1)))[k2]) / 2;
          } else v = 0;
          segs.push([val(v), pw]);
        }
      }
    }
    // FSK ID（MMSSTV / QSSTV 兼容）：图像结束后用 1900 / 2100 Hz 两个频率、每位 22 ms 发出呼号，
    // 对方软件会在接收窗口里自动显示呼号。格式：1500 Hz 300 ms、2100 Hz 100 ms、1900 Hz 22 ms，
    // 然后每个字符 6 位、低位在前（1 = 1900 Hz，0 = 2100 Hz）：0x2A、各字符（ASCII − 0x20）、0x01、校验（各字符异或），最后 1900 Hz 100 ms。
    var fskCall = fskIdText(opts.fskId);
    if (fskCall) {
      var fskChar = function (c) { for (var i = 0; i < 6; i++) { tone(c & 1 ? 1900 : 2100, 22); c >>= 1; } };
      tone(1500, 300); tone(2100, 100); tone(1900, 22);
      fskChar(0x2A);
      var ck = 0;
      fskCall.split('').forEach(function (ch) { var v = ch.charCodeAt(0) - 0x20; ck ^= v; fskChar(v); });
      fskChar(0x01); fskChar(ck & 0x3F);
      tone(1900, 100);
    }
    // 结尾 CW 呼号（表明电台身份）
    if (opts.cwId) {
      var unit = 1200 / (opts.cwWpm || 20), cwHz = opts.cwHz || 1000;
      tone(0, 400);
      String(opts.cwId).toUpperCase().split('').forEach(function (ch, i) {
        if (ch === ' ') { tone(0, unit * 4); return; }
        var code = MORSE[ch];
        if (!code) return;
        code.split('').forEach(function (s2, j) { tone(cwHz, s2 === '.' ? unit : unit * 3); if (j < code.length - 1) tone(0, unit); });
        tone(0, unit * 3);
      });
    }
    tone(0, opts.tailMs == null ? 300 : opts.tailMs);
    // 相位连续合成：用累计时间（双精度）换算到采样点，段边界不累积舍入误差
    var total = 0; for (k = 0; k < segs.length; k++) total += segs[k][1];
    var N = Math.ceil(total / 1000 * fs), out = new Float32Array(N), ph = 0, t = 0, idx = 0, fade = Math.round(fs * 0.004);
    for (k = 0; k < segs.length; k++) {
      var f = segs[k][0]; t += segs[k][1];
      var end = Math.min(N, Math.round(t / 1000 * fs));
      for (; idx < end; idx++) {
        if (f) { ph += 2 * Math.PI * f / fs; if (ph > 1e6) ph %= 2 * Math.PI; out[idx] = amp * Math.sin(ph); }
        else out[idx] = 0;
      }
    }
    // 每段声音的开头和结尾做 4 ms 余弦淡入淡出，避免爆音和电台的瞬态
    var inSound = false, start = 0;
    for (var i2 = 0; i2 <= N; i2++) {
      var nz = i2 < N && out[i2] !== 0;
      if (nz && !inSound) { inSound = true; start = i2; }
      if ((!nz || i2 === N) && inSound) {
        inSound = false;
        var len = i2 - start, fl = Math.min(fade, Math.floor(len / 2));
        if (len > 4 * fade) {
          for (var j2 = 0; j2 < fl; j2++) { var w = 0.5 - 0.5 * Math.cos(Math.PI * j2 / fl); out[start + j2] *= w; out[i2 - 1 - j2] *= w; }
        }
      }
    }
    return { samples: out, fs: fs, seconds: total / 1000, mode: m };
  }

  // 测试音：用于调整音量（1500 / 1900 / 2300 Hz 依次各 1 秒，循环）
  function testTone(fs, seconds, level) {
    fs = fs || 22050; seconds = seconds || 6;
    var N = Math.round(fs * seconds), out = new Float32Array(N), ph = 0, a = level == null ? 0.7 : level, fr = [1500, 1900, 2300];
    for (var i = 0; i < N; i++) { ph += 2 * Math.PI * fr[Math.floor(i / fs) % 3] / fs; out[i] = a * Math.sin(ph); }
    return out;
  }

  // 模拟“手机外放 → 手台麦克风 → FM 信道 → 对方电台”的劣化，用于发射前自检：
  //   话音带通 300–2700 Hz、软削波（过载）、白噪声、收发双方声卡时钟偏差
  function simulateRadio(samples, fs, opt) {
    opt = opt || {};
    var x = Float32Array.from(samples);
    function biquad(arr, type, f0, q) {
      var w0 = 2 * Math.PI * f0 / fs, al = Math.sin(w0) / (2 * q), cs = Math.cos(w0), b0, b1, b2, a0, a1, a2;
      if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; } else { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; }
      a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al;
      var x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (var i = 0; i < arr.length; i++) {
        var y = (b0 * arr[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
        x2 = x1; x1 = arr[i]; y2 = y1; y1 = y; arr[i] = y;
      }
    }
    biquad(x, 'hp', opt.lo || 300, 0.707); biquad(x, 'hp', opt.lo || 300, 0.707);
    biquad(x, 'lp', opt.hi || 2700, 0.707); biquad(x, 'lp', opt.hi || 2700, 0.707);
    var drive = opt.drive || 1.6, seed = 12345;
    function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
    for (var i = 0; i < x.length; i++) {
      var v = Math.tanh(x[i] * drive) / Math.tanh(drive);                 // 过载时的软削波
      var u = rnd() || 1e-9, u2 = rnd();
      x[i] = v + (opt.noise == null ? 0.05 : opt.noise) * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * u2);
    }
    // 时钟偏差：按比例重采样
    var ratio = 1 + (opt.ppm == null ? 2000 : opt.ppm) / 1e6, M = Math.floor(x.length / ratio), y2 = new Float32Array(M);
    for (i = 0; i < M; i++) { var p2 = i * ratio, i0 = Math.floor(p2), fr = p2 - i0; y2[i] = x[i0] * (1 - fr) + (x[i0 + 1] || 0) * fr; }
    return y2;
  }

  // ================================================================== 后台任务（在 Web Worker 里运行，不卡页面；没有 Worker 时在页面里直接运行）
  // 每个任务只收发可结构化克隆的数据（数组、TypedArray、普通对象）。
  var tasks = {
    // SSTV 发图：编码，并可选“模拟手台信道 → 解码”自检
    sstvtx: function (p) {
      var enc = encodeSSTV(p.img, p.vis, p.opts);
      var out = { samples: enc.samples, fs: enc.fs, seconds: enc.seconds, res: null, vis: null };
      if (p.checkRate) {
        var sim = simulateRadio(enc.samples, enc.fs, {}), rs = new Resampler(enc.fs, p.checkRate).process(sim), res = null;
        out.fsk = '';
        var dec = new SSTVDecoder(p.checkRate, { file: true, onStart: function (mm, code) { out.vis = code; }, onDone: function (r) { res = res || r; },
          onFskId: function (c) { out.fsk = out.fsk || c; } });
        for (var i = 0; i < rs.length; i += 8192) dec.push(rs.subarray(i, i + 8192));
        dec.finish();
        if (res) out.res = { width: res.width, height: res.height, rows: res.rows, data: res.data };
      }
      return out;
    },
    // NOAA APT 整段录音解码
    apt: function (p) {
      var r = decodeAPT(p.samples, APT_RATE);
      return { width: r.width, height: r.height, rows: r.rows, data: r.data, starts: r.starts };
    }
  };
  // 第 n 次 onLine 对应图像里的哪几行（PD 一次两行；Robot 36 色度要和上一行配对，上一行也会更新）
  function sstvRows(m, n) { return m.color === 'pd' ? [2 * n, 2 * n + 1] : m.color === 'r36' ? [Math.max(0, n - 1), n] : [n, n]; }
  function taskTransfer(r) {
    var t = [];
    (function walk(o, depth) {
      if (!o || depth > 3) return;
      if (ArrayBuffer.isView(o)) { if (t.indexOf(o.buffer) < 0) t.push(o.buffer); return; }
      if (typeof o === 'object') Object.keys(o).forEach(function (k) { walk(o[k], depth + 1); });
    })(r, 0);
    return t;
  }

  root.QSODSP = { fftMag: fftMag, DigitalSstvDetector: DigitalSstvDetector, probWord: probWord, sstvRows: sstvRows, cleanImage: cleanImage, estimateEcho: estimateEcho, encodeCW: encodeCW, CWDecoder: CWDecoder, cwTiming: cwTiming, cwUnits: cwUnits, MORSE: MORSE, PROSIGNS: PROSIGNS, WABUN: WABUN, fskIdText: fskIdText, tasks: tasks, taskTransfer: taskTransfer, encodeSSTV: encodeSSTV, testTone: testTone, simulateRadio: simulateRadio, WefaxDecoder: WefaxDecoder, SSTVDecoder: SSTVDecoder, MODES: MODES, decodeAPT: decodeAPT, ToneCanceller: ToneCanceller, APT_RATE: APT_RATE, decodeAudioFile: decodeAudioFile,
    FreqDemod: FreqDemod, lowpass: lowpass, Resampler: Resampler, median3: median3 };
})(typeof window !== 'undefined' ? window : globalThis);
