// 解码器回归测试：用内置编码器生成 SSTV / NOAA APT / 气象传真信号，再解码比对。
// 噪声用固定种子，结果可重复。用法：node tests/test_dsp.js
'use strict';
const path = require('path');
require(path.join(__dirname, '..', 'app', 'static', 'dsp.js'));
const D = globalThis.QSODSP;
let seed = 20261208;
function rand() { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; }
const results = [];
function check(name, ok, detail) {
  results.push(ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
}

function testImage(w, h) {
  const px = new Uint8ClampedArray(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 3, bar = Math.floor(x / (w / 8));
    const bars = [[255, 255, 255], [255, 255, 0], [0, 255, 255], [0, 255, 0], [255, 0, 255], [255, 0, 0], [0, 0, 255], [0, 0, 0]];
    if (y < h / 3) { px.set(bars[bar], o); }
    else if (y < 2 * h / 3) { const g = Math.round(x / (w - 1) * 255); px.set([g, g, g], o); }
    else { px.set([Math.round(x / w * 255), Math.round((y - 2 * h / 3) / (h / 3) * 255), 128 + Math.round(100 * Math.sin(x / 12))], o); }
  }
  return px;
}
function yuvOf(r, g, b) { const Y = 0.299 * r + 0.587 * g + 0.114 * b; return [Y, (b - Y) * 0.564 + 128, (r - Y) * 0.713 + 128]; }

function encodeSSTV(vis, fsOut, opt) {
  const m = D.MODES[vis], W = m.w, H = m.h, img = opt.fill ? new Uint8ClampedArray(W * H * 3).map((_, i) => opt.fill[i % 3]) : testImage(W, H);
  const clock = opt.clock || 1, pieces = [];
  const tone = (f, ms) => pieces.push([f, ms * clock]);
  const val = v => 1500 + Math.max(0, Math.min(255, v)) / 255 * 800;
  tone(0, 800);   // 静默
  tone(1900, 300); tone(1200, 10); tone(1900, 300); tone(1200, 30);
  if (vis > 255) {   // MMSSTV 扩展 VIS：16 位，低位在前，不带校验
    for (let b = 0; b < 16; b++) tone((vis >> b) & 1 ? 1100 : 1300, 30);
  } else {
    let ones = 0;
    for (let b = 0; b < 7; b++) { const bit = (vis >> b) & 1; ones += bit; tone(bit ? 1100 : 1300, 30); }
    tone(ones % 2 ? 1100 : 1300, 30);
  }
  tone(1200, 30);
  if (m.scottie) tone(1200, 9);
  const P = (x, y) => { const o = (y * W + x) * 3; return [img[o], img[o + 1], img[o + 2]]; };
  for (let n = 0; n < m.rows; n++) {
    let sepCount = 0, prev = '';
    for (const [name, dur] of m.segs) {
      if (name === 'sync') { tone(1200, dur); prev = name; continue; }
      if (name === 'porch') { tone(prev === 'sep' && (m.color === 'r36' || m.color === 'yuv') ? 1900 : 1500, dur); prev = name; continue; }
      if (name === 'sep') {
        let f = 1500;
        if (m.color === 'r36') f = n % 2 ? 2300 : 1500;
        if (m.color === 'yuv') f = sepCount ? 2300 : 1500;
        sepCount++; tone(f, dur); prev = name; continue;
      }
      prev = name;
      const pw = dur / W;
      for (let x = 0; x < W; x++) {
        let v;
        if (name === 'R' || name === 'G' || name === 'B') v = P(x, n)['RGB'.indexOf(name)];
        else if (name === 'Y') v = yuvOf(...P(x, n))[0];
        else if (name === 'Y0') v = yuvOf(...P(x, 2 * n))[0];
        else if (name === 'Y1') v = yuvOf(...P(x, 2 * n + 1))[0];
        else if (name === 'RY' || name === 'BY') {
          const rows = m.color === 'pd' ? [2 * n, 2 * n + 1] : [n];
          const k = name === 'RY' ? 2 : 1;
          v = rows.reduce((s, y) => s + yuvOf(...P(x, y))[k], 0) / rows.length;
        } else if (name === 'C') {
          const pair = [n - (n % 2), n - (n % 2) + 1].filter(y => y < H), k = n % 2 ? 1 : 2;
          v = pair.reduce((s, y) => s + yuvOf(...P(x, y))[k], 0) / pair.length;
        }
        tone(val(v), pw);
      }
    }
  }
  tone(0, 500);
  // 相位连续的调频信号
  const total = pieces.reduce((s, p) => s + p[1], 0), N = Math.ceil(total / 1000 * fsOut), out = new Float32Array(N);
  let t = 0, ph = 0, idx = 0;
  for (const [f, ms] of pieces) {
    t += ms / 1000 * fsOut;
    while (idx < t && idx < N) { if (f) { const tt = idx / fsOut; ph += 2 * Math.PI * (f + (opt.shift || 0) + (opt.drift ? opt.drift * Math.max(0, tt - 2) : 0) + (opt.jump && tt >= opt.jump[0] ? opt.jump[1] : 0)) / fsOut; out[idx] = 0.5 * Math.sin(ph); } idx++; }
  }
  if (opt.noise && !opt.lateNoise) for (let i = 0; i < N; i++) out[i] += opt.noise * gauss();
  return { samples: out, img, m };
}
function gauss() { let u = 0, v = 0; while (!u) u = rand(); v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

function compare(src, res, m) {
  let err = 0, n = 0;
  const rows = res.rows;
  for (let y = 4; y < Math.min(rows, m.h) - 2; y++) for (let x = 4; x < m.w - 4; x++) {
    const o = (y * m.w + x), so = o * 3, d = o * 4;
    if (m.color === 'bw') { err += Math.abs(yuvOf(src[so], src[so + 1], src[so + 2])[0] - res.data[d]); n++; continue; }
    for (let c = 0; c < 3; c++) { err += Math.abs(src[so + c] - res.data[d + c]); n++; }
  }
  return err / n;
}


// 稳定载波（opt.carrier = 频率，与信号一样强）、QSB 衰落（opt.qsb = dB，0.2 Hz）；
// opt.lateNoise：噪声在衰落之后才加（真实 QSB：信号衰落、接收机底噪不变）。不设时噪声在编码时就加了、跟着一起衰落（相当于 AGC）
function hurt(x, fsr, opt) {
  if (!opt.carrier && !opt.qsb && !opt.lateNoise) return x;
  if (opt.lead) { const z = new Float32Array(x.length + Math.round(opt.lead * fsr)); z.set(x, z.length - x.length); x = z; }   // 发射之前载波就已经在了
  const pk = opt.carrierLevel || 0.5;   // 与信号幅度（0.5）一样强
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const t = i / fsr; let v = x[i];
    if (opt.qsb) v *= Math.pow(10, -opt.qsb / 20 * (0.5 - 0.5 * Math.cos(2 * Math.PI * 0.2 * t)));
    if (opt.carrier) v += pk * Math.sin(2 * Math.PI * opt.carrier * t);
    if (opt.lateNoise) v += opt.lateNoise * gauss();
    y[i] = v;
  }
  return y;
}
function runSSTV(vis, opt) {
  const fsDec = 12000, enc = encodeSSTV(vis, fsDec, opt);
  enc.samples = hurt(enc.samples, fsDec, opt);
  if (opt.cut) enc.samples = enc.samples.subarray(Math.round(opt.cut * fsDec));   // 从图像中间开始（没有 VIS）
  let result = null, started = null;
  const dec = new D.SSTVDecoder(fsDec, { file: true, mode: opt.force ? vis : 0, onStart: (m, code) => { started = code; }, onDone: r => { result = result || r; } });
  for (let i = 0; i < enc.samples.length; i += 2048) dec.push(enc.samples.subarray(i, i + 2048));
  dec.finish();
  return { name: enc.m.name, started, result, mae: result ? compare(enc.img, result, enc.m) : Infinity };
}

// ---------------------------------------------------------------- APT
function encodeAPT(lines, opt) {
  const W = 2080, fsA = 20800, img = new Uint8ClampedArray(W * lines);
  const sync = [0, 0, 0, 0]; for (let i = 0; i < 7; i++) sync.push(1, 1, 0, 0); for (let i = 0; i < 7; i++) sync.push(0);
  for (let y = 0; y < lines; y++) for (let x = 0; x < W; x++) {
    let v;
    if (x < 39) v = sync[x] ? 244 : 11;
    else if (x < 86) v = 20;                        // 空白
    else if (x < 995) v = Math.round(128 + 100 * Math.sin((x + y * 3) / 40) * Math.cos(y / 30));
    else v = Math.round((x - 995) / 1085 * 255);
    img[y * W + x] = v;
  }
  const offset = opt.offset || 0, N = (lines * W + offset) * 5, out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const wIdx = Math.floor((i / 5 - offset) * (opt.clock || 1));
    const v = wIdx >= 0 && wIdx < lines * W ? img[wIdx] : 0;
    out[i] = (0.05 + 0.9 * v / 255) * Math.sin(2 * Math.PI * 2400 * i / fsA) + (opt.noise || 0) * gauss();
  }
  return { samples: out, img };
}

function encodeFax(opt) {
  const FS = opt.fs || 6000, lpm = opt.lpm || 120, ioc = opt.ioc || 576, W = Math.round(Math.PI * ioc), H = opt.lines || 300;
  const clock = 1 + (opt.ppm || 0) / 1e6, P = 60 / lpm * clock;   // 发射端行周期（秒）
  const img = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 255;
    if (x < 30) v = 0;                                            // 左边黑框
    else if ((x - 200) ** 2 + (y - 150) ** 2 < 90 ** 2) v = 0;    // 黑圆
    else if (y % 40 < 2 || x % 150 < 2) v = 60;                   // 网格线（类似天气图经纬线）
    else if (x > 1200) v = Math.round((x - 1200) / (W - 1200) * 255);
    img[y * W + x] = v;
  }
  const segs = []; // [startSec, durSec, fn(tSec)->freq]
  let t = 1.0;
  const startHz = ioc === 576 ? 300 : 675;
  segs.push([t, 5, tt => (Math.floor(tt * startHz * 2) % 2) ? 2300 : 1500]); t += 5;
  const phLines = Math.round(30 / P);   // 定相信号约 30 秒（WMO 惯例）
  const half = (opt.pulseMs ? opt.pulseMs / 1000 / (60 / lpm) : 0.05) / 2;   // 定相脉冲跨在行首两侧，默认共占行长 5%
  segs.push([t, phLines * P, tt => { const u = (tt / P) % 1; return u < half || u > 1 - half ? 2300 : 1500; }]); t += phLines * P;
  segs.push([t, H * P, tt => { const y = Math.floor(tt / P), x = Math.floor((tt / P - y) * W); return 1500 + img[y * W + Math.min(W - 1, x)] / 255 * 800; }]); t += H * P;
  segs.push([t, 5, tt => (Math.floor(tt * 450 * 2) % 2) ? 2300 : 1500]); t += 5;
  segs.push([t, 6, () => 1500]); t += 6;
  const N = Math.ceil((t + 1) * FS), out = new Float32Array(N); let ph = 0;
  let si = 0;
  for (let i = 0; i < N; i++) {
    const ts = i / FS; while (si < segs.length && ts >= segs[si][0] + segs[si][1]) si++;
    let f = 0;
    if (si < segs.length && ts >= segs[si][0]) f = segs[si][2](ts - segs[si][0]) + (opt.shift || 0);
    if (f) { ph += 2 * Math.PI * f / FS; out[i] = 0.5 * Math.sin(ph); }
    out[i] += (opt.noise || 0) * gauss();
  }
  return { samples: out, img, W, H };
}

function runFax(opt) {
  const enc = encodeFax(opt);
  enc.samples = hurt(enc.samples, 6000, opt);
  let res = null;
  const dec = new D.WefaxDecoder(6000, { file: true, pulseMs: opt.decPulseMs || 0, onDone: r => { res = r; } });
  for (let i = 0; i < enc.samples.length; i += 4096) dec.push(enc.samples.subarray(i, i + 4096));
  dec.finish();
  if (!res) return null;
  const img = res.render();
  let err = 0, n = 0;
  for (let y = 5; y < Math.min(img.height, enc.H) - 5; y++) for (let x = 40; x < enc.W - 40; x += 3) { err += Math.abs(img.data[(y * img.width + x) * 4] - enc.img[y * enc.W + x]); n++; }
  return { res, rows: img.height, mae: err / n, H: enc.H };
}

// ---- SSTV：全部模式，含时钟误差与噪声（QUICK=1 时只跑几种代表模式，超长模式留给完整测试）
const QUICK = !!process.env.QUICK, QUICK_MODES = [8, 44, 95, 0x2523];
for (const vis of QUICK ? QUICK_MODES : [8, 12, 44, 40, 60, 56, 93, 99, 95, 98, 96,
  76, 97, 4, 2, 6, 10, 59, 63, 55, 113, 114, 115, 94, 0x2523, 0x2923, 0x2A23, 0x2C23]) {
  const r = runSSTV(vis, { noise: 0.15, clock: 1.0015 });
  check('SSTV ' + r.name + ' 识别 VIS', r.started === vis, 'got ' + r.started);
  check('SSTV ' + r.name + ' 图像误差', r.mae < 35, 'MAE ' + r.mae.toFixed(1));
}
let r = runSSTV(44, { noise: 0.15, clock: 1.0015, force: true });
check('SSTV 手动指定模式', r.result && r.mae < 35, 'MAE ' + r.mae.toFixed(1));
r = runSSTV(95, { noise: 0.15, clock: 1.0015, shift: 90 });
check('SSTV 偏调 +90 Hz', r.started === 95 && Math.abs(r.result.offset - 90) <= 20 && r.mae < 35, 'offset ' + (r.result && r.result.offset) + ' MAE ' + r.mae.toFixed(1));
r = runSSTV(44, { noise: 0.15, clock: 0.9985, shift: -110 });
check('SSTV 偏调 -110 Hz', r.started === 44 && Math.abs(r.result.offset + 110) <= 20 && r.mae < 35, 'offset ' + (r.result && r.result.offset) + ' MAE ' + r.mae.toFixed(1));
r = runSSTV(8, { noise: 0.15, clock: 1, shift: 320 });
check('SSTV 偏调 +320 Hz（调谐偏得多）', r.started === 8 && Math.abs(r.result.offset - 320) <= 20 && r.mae < 35, 'offset ' + (r.result && r.result.offset) + ' MAE ' + r.mae.toFixed(1));
r = runSSTV(95, { noise: 0.15, clock: 1, shift: -330 });
check('SSTV 偏调 -330 Hz', r.started === 95 && Math.abs(r.result.offset + 330) <= 20 && r.mae < 35, 'offset ' + (r.result && r.result.offset) + ' MAE ' + r.mae.toFixed(1));
r = runSSTV(8, { noise: 0.15, clock: 1, carrier: 1700, lead: 4 });
check('SSTV 图像频带内有一样强的载波（干扰单音消除）', r.result && r.mae < 35, 'MAE ' + r.mae.toFixed(1));
r = runSSTV(95, { noise: 0.15, clock: 1, carrier: 1000, lead: 4 });
check('SSTV PD 120 + 1000 Hz 载波', r.result && r.mae < 35, 'MAE ' + r.mae.toFixed(1));
// 干扰载波正好落在图像自己的参考频点上（黑 1500、白 2300、同步 1200）：照样要消掉
for (const [vis, hz] of [[8, 1500], [95, 1500], [8, 2300], [8, 1200]]) {
  r = runSSTV(vis, { noise: 0.15, clock: 1, carrier: hz, lead: 4 });
  check('SSTV ' + r.name + ' + ' + hz + ' Hz 载波（参考频点）', r.started === vis && r.mae < 35, 'MAE ' + r.mae.toFixed(1));
}
// RGB 模式（Martin / Scottie）黑白音调大片出现时，参考频点上的载波一度会跟丢（尖峰检测被图像撑宽）：按相位连贯核对后照样消掉
for (const [vis, hz] of [[44, 1500], [44, 2300], [60, 1500], [60, 2300]]) {
  r = runSSTV(vis, { noise: 0.1, clock: 1, carrier: hz, lead: 2 });
  check('SSTV ' + r.name + ' + ' + hz + ' Hz 载波（RGB 模式黑 / 白频点）', r.started === vis && r.mae < 15, 'MAE ' + r.mae.toFixed(1));
}
// 慢频漂（AFC）：每行量同步脉冲的实际频率，跟着漂移补偿；漂过 40 Hz 同步检测跟过去，漂过 100 Hz 解调中心也跟过去
for (const [vis, d, lim] of [[8, 2, 22], [44, -4, 15], [95, 10, 30], [60, -10, 18]]) {
  r = runSSTV(vis, { noise: 0.1, clock: 1, drift: d });
  check('SSTV ' + r.name + ' 慢频漂 ' + d + ' Hz/s', r.started === vis && r.mae < lim, 'MAE ' + r.mae.toFixed(1) + ' 终了偏差 ' + (r.result && r.result.offset));
}
r = runSSTV(44, { noise: 0.1, clock: 1, jump: [15, 45] });
check('SSTV Martin M1 图像中途频率跳 +45 Hz', r.started === 44 && r.mae < 11, 'MAE ' + r.mae.toFixed(1));
// 真实 QSB：信号衰落 12 dB、底噪不变（噪声在衰落之后加）
r = runSSTV(44, { lateNoise: 0.1, clock: 1, qsb: 12 });
check('SSTV Martin M1 真实 QSB 12 dB（先衰落后叠噪）', r.started === 44 && r.mae < 25, 'MAE ' + r.mae.toFixed(1));
// 反过来：大片纯色图像自己的音调不能被当成干扰消掉（长行周期模式 1.4 秒里只有一个同步，最容易误判）
for (const [vis, fill] of [[76, [255, 255, 255]], [94, [128, 128, 128]], [95, [128, 128, 128]], [76, [0, 0, 0]]]) {
  r = runSSTV(vis, { noise: 0.15, clock: 1, fill });
  check('SSTV ' + r.name + ' 纯色 ' + fill[0] + ' 不被当成干扰', r.started === vis && r.mae < 20, 'MAE ' + r.mae.toFixed(1));
}
// 偏调超过 ±350 Hz：VIS 照样认得出，解调中心跟着挪（±600 Hz 内）
for (const [vis, sh] of [[8, 500], [44, -600], [95, 420]]) {
  r = runSSTV(vis, { noise: 0.15, clock: 1, shift: sh });
  check('SSTV ' + r.name + ' 偏调 ' + sh + ' Hz', r.started === vis && Math.abs(r.result.offset - sh) <= 20 && r.mae < 35, 'got ' + r.started + ' offset ' + (r.result && r.result.offset) + ' MAE ' + r.mae.toFixed(1));
}
// 没有 VIS、偏调很多：图像里的黑色会落到 1200 Hz 附近像同步。宁可不出图，也不能认成别的模式
for (const [vis, sh] of [[8, -420], [44, -420], [44, -600], [8, -600]]) {
  r = runSSTV(vis, { noise: 0.15, clock: 1, shift: sh, cut: 20 });
  check('SSTV ' + r.name + ' 无 VIS 偏调 ' + sh + ' Hz 不认错模式', r.started == null || r.started === vis, 'got ' + r.started);
}
r = runSSTV(95, { noise: 0.15, clock: 1, shift: -420, cut: 20 });
check('SSTV PD 120 无 VIS 偏调 -420 Hz', r.started === 95 && Math.abs(r.result.offset + 420) <= 20, 'got ' + r.started + ' offset ' + (r.result && r.result.offset));
r = runSSTV(8, { noise: 0.35, clock: 1 });
check('SSTV 较强噪声仍能出图', r.result && r.mae < 70, 'MAE ' + r.mae.toFixed(1));

// ---- SSTV 发图：程序自带的编码器 → 模拟手台信道（话音带通、过载、噪声、时钟偏差）→ 解码器
function rgbaImage(w, h) {
  const rgb = testImage(w, h), d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = rgb[i * 3]; d[i * 4 + 1] = rgb[i * 3 + 1]; d[i * 4 + 2] = rgb[i * 3 + 2]; d[i * 4 + 3] = 255; }
  return { width: w, height: h, data: d, rgb };
}
function txRoundTrip(vis, chan) {
  const m = D.MODES[vis], img = rgbaImage(m.w, m.h);
  const enc = D.encodeSSTV(img, vis, { fs: 22050, voxMs: 500, cwId: 'DE BG1TST', level: 0.9 });
  const a = new D.Resampler(enc.fs, 12000).process(D.simulateRadio(enc.samples, enc.fs, chan));
  let res = null, started = null;
  const dec = new D.SSTVDecoder(12000, { file: true, onStart: (mm, c) => { started = c; }, onDone: r => { res = res || r; } });
  for (let i = 0; i < a.length; i += 4096) dec.push(a.subarray(i, i + 4096));
  dec.finish();
  return { name: m.name, vis: started === vis, mae: res ? compare(img.rgb, res, m) : Infinity };
}
for (const vis of QUICK ? QUICK_MODES : Object.keys(D.MODES).map(Number)) {
  const r = txRoundTrip(vis, {});
  check('SSTV 发图 ' + r.name + '（模拟手台信道）', r.vis && r.mae < 40, 'VIS ' + r.vis + ' MAE ' + r.mae.toFixed(1));
}
for (const vis of [8, 44, 95, 0x2523]) {
  const r = txRoundTrip(vis, { lo: 400, hi: 2500, drive: 3, noise: 0.15, ppm: -3000 });
  check('SSTV 发图 ' + r.name + '（恶劣信道：窄带、重度削波、强噪声、-0.3% 时钟）', r.vis && r.mae < 60, 'VIS ' + r.vis + ' MAE ' + r.mae.toFixed(1));
}
// ---- FSK ID（MMSSTV / QSSTV 兼容）：图像后面的呼号
function fskRun(list, chan) {
  // list: [[vis, call], ...] 依次发多幅图，返回解出的呼号与图像数
  const parts = list.map(([vis, call]) => { const m = D.MODES[vis]; return D.encodeSSTV(rgbaImage(m.w, m.h), vis, { fs: 22050, fskId: call, cwId: call ? 'DE ' + call : '', level: 0.9 }).samples; });
  const all = new Float32Array(parts.reduce((n, x) => n + x.length, 0)); let o = 0; parts.forEach(x => { all.set(x, o); o += x.length; });
  const a = new D.Resampler(22050, 12000).process(chan ? D.simulateRadio(all, 22050, chan) : all);
  const got = []; let imgs = 0;
  const dec = new D.SSTVDecoder(12000, { file: true, onDone: () => imgs++, onFskId: c => got.push(c) });
  for (let i = 0; i < a.length; i += 4096) dec.push(a.subarray(i, i + 4096));
  dec.finish();
  return { got, imgs };
}
for (const [name, list, chan] of [
  ['FSK ID：Robot 36 无噪声', [[8, 'BG1UX']], null],
  ['FSK ID：Martin M1 手台信道', [[44, 'BA1AA/P']], {}],
  ['FSK ID：PD 120 恶劣信道', [[95, 'JA1XYZ']], { lo: 400, hi: 2500, drive: 3, noise: 0.15, ppm: -3000 }],
  ['FSK ID：连续两幅图、两个呼号', [[8, 'BG1UX'], [2, 'BH4ABC-1']], {}],
  ['FSK ID：没发时不误报', [[8, ''], [44, ''], [94, '']], { noise: 0.1 }]
]) {
  const r = fskRun(list, chan), want = list.map(x => x[1]).filter(Boolean);
  check(name, r.imgs === list.length && r.got.join() === want.join(), '图像 ' + r.imgs + ' 呼号 ' + JSON.stringify(r.got));
}
// ---- 同一张图重复发送：叠加后噪声更小；两张不同的图不叠
function stackRun(imgs, noise) {
  const m = D.MODES[8], parts = imgs.map(im => D.encodeSSTV(im, 8, { fs: 22050, level: 0.9 }).samples);
  const all = new Float32Array(parts.reduce((n, x) => n + x.length + 44100, 0)); let o = 0; parts.forEach(x => { all.set(x, o); o += x.length + 44100; });
  const a = new D.Resampler(22050, 12000).process(D.simulateRadio(all, 22050, { noise }));
  const res = []; const dec = new D.SSTVDecoder(12000, { file: true, onDone: r => res.push(r) });
  for (let i = 0; i < a.length; i += 4096) dec.push(a.subarray(i, i + 4096));
  dec.finish();
  const src = imgs[0].rgb, mae = r => { let e = 0; for (let i = 0; i < m.w * m.h; i++) for (let c = 0; c < 3; c++) e += Math.abs(r.data[i * 4 + c] - src[i * 3 + c]); return e / (m.w * m.h * 3); };
  return res.map(r => ({ stacked: r.stacked || 0, mae: mae(r) }));
}
check('SSTV 叠加：同一张图连发两次，另出一张叠加结果，误差更小', (() => {
  const im = rgbaImage(320, 240), r = stackRun([im, im], 0.5), s1 = r.filter(x => !x.stacked), st = r.filter(x => x.stacked === 2)[0];
  return !!st && s1.length === 2 && st.mae < Math.min(s1[0].mae, s1[1].mae) * 0.92;
})(), JSON.stringify(stackRun([rgbaImage(320, 240), rgbaImage(320, 240)], 0.5).map(x => x.stacked + ':' + x.mae.toFixed(1))));
check('SSTV 叠加：两张不同的图不叠加', (() => {
  const a = rgbaImage(320, 240), b = rgbaImage(320, 240);
  for (let i = 0; i < b.data.length; i += 4) { const t = b.data[i]; b.data[i] = b.data[i + 2]; b.data[i + 2] = 255 - t; b.data[i + 1] = 255 - b.data[i + 1]; }
  for (let y = 0; y < 240; y++) for (let x = 0; x < 320; x++) { const i = (y * 320 + x) * 4, j = ((239 - y) * 320 + x) * 4; if (y < 120) { for (let c = 0; c < 3; c++) { const t = b.data[i + c]; b.data[i + c] = b.data[j + c]; b.data[j + c] = t; } } }
  return stackRun([a, b], 0.2).every(x => !x.stacked);
})());
// ---- 数字 SSTV（HamDRM）只识别、提示：合成的 OFDM 要报，模拟 SSTV、底噪不报
function digRun(x) { let n = 0; const d = new D.SSTVDecoder(12000, { onDigital: () => n++ }); for (let i = 0; i < x.length; i += 4096) d.push(x.subarray(i, i + 4096)); d.finish(); return n; }
check('数字 SSTV：认出类 HamDRM 的 OFDM 信号（只提示一次）', (() => {
  let sd = 5; const r = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return (sd + 0.5) / 4294967296; };
  const df = 46.875, Tu = 256, Tg = 64, ks = []; for (let f = 375; f <= 2550; f += df) ks.push(f);
  const x = new Float32Array(12000 * 12); let t = 12000 * 2;
  while (t < x.length) { const sym = ks.map(f => [725, 1475, 1850].some(q => Math.abs(q - f) < 20) ? [1.41, 0] : [((r() * 4 | 0) * 2 - 3) / 3, ((r() * 4 | 0) * 2 - 3) / 3]); for (let i = -Tg; i < Tu && t < x.length; i++, t++) { let v = 0; for (let k = 0; k < ks.length; k++) { const ph = 2 * Math.PI * ks[k] * i / 12000; v += sym[k][0] * Math.cos(ph) - sym[k][1] * Math.sin(ph); } x[t] = v * 0.02; } }
  for (let i = 0; i < x.length; i++) x[i] += (r() - 0.5) * 0.004;
  return digRun(x) === 1;
})());
check('数字 SSTV：模拟 SSTV、电台底噪不误报', (() => {
  const m = D.MODES[8], a = new D.Resampler(22050, 12000).process(D.simulateRadio(D.encodeSSTV(rgbaImage(m.w, m.h), 8, { fs: 22050, level: 0.9 }).samples, 22050, { noise: 0.1 }));
  let sd = 9; const r = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return (sd + 0.5) / 4294967296; };
  const nz = new Float32Array(12000 * 15); let p1 = 0, p2 = 0; for (let i = 0; i < nz.length; i++) { const w = r() - 0.5; p1 = p1 * 0.75 + w; p2 = p2 * 0.9 + p1 * 0.1; nz[i] = p1 - p2; }
  return digRun(a) === 0 && digRun(nz) === 0;
})());
check('FSK ID：只保留可用字符', D.fskIdText('bg1ux 中文!') === 'BG1UX');
// ---- CW：编码时间与解码
const T20 = D.cwTiming(20), TF = D.cwTiming(18, 10);
check('CW 时间：20 WPM 点长 60 ms、字间 180 ms、词间 420 ms', T20.dit === 60 && T20.charGap === 180 && T20.wordGap === 420);
check('CW 时间：Farnsworth 18/10 拉长字间与词间', Math.abs(TF.dit - 66.67) < 0.01 && TF.charGap > 3 * TF.dit && Math.abs(TF.wordGap / TF.charGap - 7 / 3) < 1e-9);
check('CW：PARIS 正好 50 个点长', (() => { const e = D.encodeCW('PARIS', { fs: 8000, wpm: 20, leadMs: 0, tailMs: 0 }); return Math.abs(e.seconds - 43 * 0.06) < 1e-9; })());
check('CW：勤务符号连发', D.cwUnits('CQ <SK> <XX>').map(u => u.ch).join('|') === 'C|Q| |<SK>| |X|X');
function cwLev(a, b) { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i]); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; }
const CWTXT = 'CQ CQ DE BG1UX BG1UX K <SK> 599 5NN TU 73 QTH BEIJING';
for (const [name, o, maxCer, wpmTol] of [
  ['CW 解码 20 WPM 无噪声', { wpm: 20, hz: 700 }, 0, 1],
  ['CW 解码 12 WPM', { wpm: 12, hz: 600, noise: 0.05 }, 0.02, 1],
  ['CW 解码 40 WPM', { wpm: 40, hz: 550, noise: 0.05 }, 0.03, 2],
  ['CW 解码 Farnsworth 15/5', { wpm: 15, eff: 5, hz: 700, noise: 0.05 }, 0.05, 1],
  ['CW 解码 手键节奏 ±15%', { wpm: 18, hz: 650, noise: 0.1, jitter: 0.15 }, 0.02, 2],
  ['CW 解码 强噪声', { wpm: 25, hz: 1000, noise: 0.5 }, 0.02, 2]
]) {
  const e = D.encodeCW(CWTXT, { fs: 8000, wpm: o.wpm, eff: o.eff, hz: o.hz, level: 0.5, jitter: o.jitter, seed: 3 });
  const x = e.samples.map(v => v + (o.noise || 0) * gauss());
  let out = ''; const dec = new D.CWDecoder(8000, { onChar: c => { out += c; } });
  for (let i = 0; i < x.length; i += 512) dec.push(x.subarray(i, i + 512));
  dec.finish();
  const cer = cwLev(out.trim(), CWTXT) / CWTXT.length, st = dec.status();
  check(name, cer <= maxCer && Math.abs(st.wpm - o.wpm) <= wpmTol && Math.abs(st.hz - o.hz) <= 15, JSON.stringify(out.trim()) + ' ' + st.wpm + ' WPM ' + st.hz + ' Hz');
}
// 干扰场景：附近的强载波、邻近电台、衰落、天电、漂移
function cwScene(o, seed) {
  let sd = seed; const r = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return (sd + 0.5) / 4294967296; };
  const g = () => Math.sqrt(-2 * Math.log(r())) * Math.cos(2 * Math.PI * r());
  const e = D.encodeCW(CWTXT, { fs: 8000, wpm: 20, hz: o.hz || 700, level: 1, leadMs: o.lead || 1500, tailMs: 1500, drift: o.drift || 0 });
  const x = new Float32Array(e.samples.length);
  for (let i = 0; i < x.length; i++) {
    const t = i / 8000;
    let a = 0.3; if (o.qsb) a *= Math.pow(10, -o.qsb / 20 * (0.5 - 0.5 * Math.cos(2 * Math.PI * 0.25 * t)));
    x[i] = e.samples[i] * a + (o.noise || 0.05) * g();
    if (o.carrier) x[i] += o.carrier[1] * Math.sin(2 * Math.PI * o.carrier[0] * t);
    if (o.qrn && r() < o.qrn) x[i] += (r() * 2 - 1) * 3;
  }
  // 信号出现之前只有一串键击（宽带的咔嗒声，像在别处按电键）：不能把解码锁在信号旁边的“影子”频率上
  if (o.clicks) for (let k = 0, at = 2000; at < (o.lead || 1500) * 8 - 4000; k++, at += 400 + Math.floor(r() * 1200)) for (let j = 0; j < 24; j++) x[at + j] += (j & 1 ? -1 : 1) * o.clicks * Math.exp(-j / 6);
  if (o.burst) for (let k = 0; k < o.burst; k++) { const at = Math.floor(r() * (x.length - 400)); for (let i = at; i < at + 400; i++) x[i] += (r() * 2 - 1) * 2; }   // 雷电：50 ms 宽带强噪声
  if (o.other) { const e2 = D.encodeCW('TEST DE JA1XYZ JA1XYZ TEST K', { fs: 8000, wpm: 25, hz: o.other[0], level: 1, leadMs: 4000 }); for (let i = 0; i < Math.min(x.length, e2.samples.length); i++) x[i] += o.other[1] * e2.samples[i]; }
  return x;
}
for (const [name, o, maxCer] of [
  ['CW 抗干扰：+150 Hz 处有比信号强 10 dB 的载波', { carrier: [850, 0.95] }, 0.02],
  ['CW 抗干扰：+300 Hz 处有比信号强 20 dB 的载波', { carrier: [1000, 3] }, 0.02],
  ['CW 抗干扰：旁边 +250 Hz 出现另一个电台，不被拉走', { other: [950, 0.3] }, 0.02],
  ['CW 抗干扰：旁边 +120 Hz 出现比我们强 6 dB 的电台', { other: [820, 0.6] }, 0.12],
  ['CW 抗干扰：QSB 衰落 15 dB', { qsb: 15, noise: 0.1 }, 0.15],
  ['CW 抗干扰：天电脉冲', { qrn: 0.002 }, 0.03],
  ['CW 抗干扰：频率漂移 2 Hz/秒', { drift: 2 }, 0.02],
  ['CW 抗干扰：弱信号（约 0 dB / 500 Hz）', { noise: 0.6 }, 0.45],
  ['CW 抗干扰：音调较高（1700 Hz）', { hz: 1700 }, 0.02],
  ['CW 抗干扰：雷电突发 ×8（噪声消隐）', { burst: 8 }, 0.05],
  ['CW 抗干扰：信号出现前只有键击', { clicks: 1.5, lead: 5000 }, 0.03]
]) {
  let out = ''; const dec = new D.CWDecoder(8000, { onChar: c => { out += c; } });
  const x = cwScene(o, 7);
  for (let i = 0; i < x.length; i += 512) dec.push(x.subarray(i, i + 512));
  dec.finish();
  const cer = cwLev(out.trim().replace(/\s+/g, ' '), CWTXT) / CWTXT.length;
  check(name, cer <= maxCer, '错字率 ' + (cer * 100).toFixed(1) + '% ' + JSON.stringify(out.trim()).slice(0, 60));
}
// 分段：多人轮流发报、开头的噪声突发、真实的 E
function cwMix(parts, noise, seed) {   // parts: [文本, wpm, 幅度, 音调, 前面的停顿 ms, 手键误差]
  let sd = seed; const r = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return (sd + 0.5) / 4294967296; };
  const g = () => Math.sqrt(-2 * Math.log(r())) * Math.cos(2 * Math.PI * r());
  const segs = parts.map(([t, wpm, a, hz, pause, jit], k) => ({ a, pause, s: D.encodeCW(t, { fs: 8000, wpm, hz, level: 1, jitter: jit || 0, seed: 11 + k, leadMs: 0, tailMs: 0 }).samples }));
  const n = segs.reduce((m, p) => m + p.s.length + p.pause * 8, 0) + 12000, x = new Float32Array(n); let at = 0;
  for (const p of segs) { at += p.pause * 8; for (let i = 0; i < p.s.length; i++) x[at + i] += p.a * p.s[i]; at += p.s.length; }
  for (let i = 0; i < n; i++) x[i] += noise * g();
  return { x, r };
}
function checkA(name, r) { check(name, r[0], r[1]); }
function cwRun(x) { let out = ''; const dec = new D.CWDecoder(8000, { onChar: c => { out += c; }, onRewrite: (t, st, rw) => { out = rw ? out.slice(0, Math.max(0, out.length - rw.cut)) + rw.text : t; } }); for (let i = 0; i < x.length; i += 512) dec.push(x.subarray(i, i + 512)); dec.finish(); return out; }
checkA('CW 分段：两人轮流发报（速度、强弱不同），换人另起一行、错字少', (() => {
  const P = [['CQ CQ DE BG1UX BG1UX K', 26, 0.3, 700, 1500], ['BG1UX DE JA1ABC JA1ABC K', 15, 0.12, 730, 1500, 0.15], ['JA1ABC DE BG1UX UR 599 NAME LI QTH BEIJING K', 26, 0.3, 700, 1500], ['R TNX LI UR 579 NAME KEN 73 K', 15, 0.12, 730, 1500, 0.15]];
  const out = cwRun(cwMix(P, 0.04, 3).x), ref = P.map(p => p[0]).join(' '), cer = cwLev(out.replace(/\s+/g, ' ').trim(), ref) / ref.length;
  return [cer <= 0.08 && (out.match(/\n/g) || []).length >= 2, '错字率 ' + (cer * 100).toFixed(1) + '% ' + JSON.stringify(out)];
})());
checkA('CW 分段：信号前的噪声突发不留下乱码，正文开头不错', (() => {
  const m = cwMix([['QTH BEIJING NAME LI', 20, 0.3, 700, 4000]], 0.06, 5), x = m.x, r = m.r;
  for (let k = 0; k < 6; k++) { const at = Math.floor(r() * 3500 * 8), len = Math.floor(8 * (10 + r() * 60)), hz = 700 + (r() * 2 - 1) * 30, a = 0.12 * (0.5 + r()); for (let i = 0; i < len; i++) x[at + i] += a * Math.sin(2 * Math.PI * hz * (at + i) / 8000) * Math.sin(Math.PI * i / len); }
  const out = cwRun(x).replace(/\s+/g, ' ').trim();
  return [/^QTH BEIJING/.test(out), JSON.stringify(out)];
})());
checkA('CW 分段：正文里真实的 E E、EE 不被当成噪声删掉', (() => {
  const out = cwRun(cwMix([['E E TEST DE BD8FOM K TU 73 EE', 20, 0.3, 700, 1500]], 0.05, 7).x).replace(/\s+/g, ' ').trim();
  return [out === 'E E TEST DE BD8FOM K TU 73 EE', JSON.stringify(out)];
})());
// 概率解码（可选）：干净信号结果不变；手键节奏很乱时错字不比平时多
function cwRunP(x, prob) { let out = ''; const dec = new D.CWDecoder(8000, { prob, onChar: c => { out += c; }, onRewrite: (t, st, rw) => { out = rw ? out.slice(0, Math.max(0, out.length - rw.cut)) + rw.text : t; } }); for (let i = 0; i < x.length; i += 512) dec.push(x.subarray(i, i + 512)); dec.finish(); return out.replace(/\s+/g, ' ').trim(); }
checkA('CW 概率解码：干净信号与平时一样', (() => { const t = 'CQ CQ DE BG1UX BG1UX K 599 TU 73', x = cwMix([[t, 22, 0.3, 700, 1000]], 0.03, 9).x, a = cwRunP(x, false), b = cwRunP(x, true); return [a === t && b === t, JSON.stringify([a, b])]; })());
checkA('CW 概率解码：手键节奏误差 ±25% 时错字不多于平时', (() => {
  const t = 'CQ CQ DE BG1UX BG1UX K QTH BEIJING NAME LI RIG IC7300 ANT DIPOLE 73', x = cwMix([[t, 18, 0.3, 700, 1000, 0.25]], 0.05, 4).x;
  const ea = cwLev(cwRunP(x, false), t) / t.length, eb = cwLev(cwRunP(x, true), t) / t.length;
  return [eb <= ea + 0.01, '平时 ' + (ea * 100).toFixed(1) + '% 概率 ' + (eb * 100).toFixed(1) + '%'];
})());
// 开头重断：Farnsworth 慢速开头还没摸清间隔规律时会拆字，规律清楚后用 onRewrite 换掉开头
check('CW 解码：Farnsworth 18/6 开头重断后不拆字', (() => {
  const txt = 'TEXT IS FROM DECEMBER QST PAGE 50 ANTENNA CAN BE MADE OF COPPER PIPE';
  const e = D.encodeCW(txt, { fs: 8000, wpm: 18, eff: 6, hz: 700, level: 0.3, leadMs: 1500, tailMs: 1500 });
  let out = '', rw = 0; const dec = new D.CWDecoder(8000, { onChar: c => { out += c; }, onRewrite: t => { out = t; rw++; } });
  for (let i = 0; i < e.samples.length; i += 512) dec.push(e.samples.subarray(i, i + 512));
  dec.finish();
  return cwLev(out.trim().replace(/\s+/g, ' '), txt) / txt.length <= 0.03;
})());
check('CW 解码：只有噪声时不出字', (() => { const x = new Float32Array(8000 * 5).map(() => 0.3 * gauss()); let out = ''; const dec = new D.CWDecoder(8000, { onChar: c => { out += c; } }); dec.push(x); dec.finish(); return out.replace(/ /g, '').length <= 2; })());
check('SSTV 发图：尺寸不对时报错', (() => { try { D.encodeSSTV({ width: 10, height: 10, data: new Uint8ClampedArray(400) }, 8); return false; } catch (e) { return /尺寸/.test(e.message); } })());

// ---- NOAA APT
const a = encodeAPT(300, { offset: 777, noise: 0.08, clock: 1.0005 });
const ar = D.decodeAPT(a.samples, 20800);
let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = 0;
for (let y = 5; y < Math.min(ar.height, 290); y++) for (let x = 100; x < 990; x++) {
  const p = a.img[y * 2080 + x], q = ar.data[(y * 2080 + x) * 4];
  sx += p; sy += q; sxx += p * p; syy += q * q; sxy += p * q; n++;
}
const corr = (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
check('APT 行数', Math.abs(ar.height - 300) <= 2, ar.height + ' 行');
check('APT 图像相关系数', corr > 0.9, corr.toFixed(4));
function aptCorr(opt) {
  const e = encodeAPT(200, Object.assign({ offset: 777, noise: 0.08 }, opt));
  const r2 = D.decodeAPT(hurt(e.samples, 20800, opt), 20800);
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = 0;
  for (let y = 5; y < Math.min(r2.height, 190); y++) for (let x = 100; x < 990; x += 2) { const p = e.img[y * 2080 + x], q = r2.data[(y * 2080 + x) * 4]; sx += p; sy += q; sxx += p * p; syy += q * q; sxy += p * q; n++; }
  return (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
}
let ac = aptCorr({ qsb: 15 });
check('APT QSB 衰落 15 dB（按同步条逐行增益）', ac > 0.7, ac.toFixed(3));
ac = aptCorr({ carrier: 1000 });
check('APT 有一样强的 1000 Hz 载波', ac > 0.9, ac.toFixed(3));

// ---- 气象传真
for (const [name, opt, maxMae] of [
  ['WEFAX 120 LPM 无噪声', { lines: 200 }, 5],
  ['WEFAX 时钟 +400 ppm', { lines: 200, ppm: 400, noise: 0.15 }, 35],
  ['WEFAX 时钟 -700 ppm 强噪声', { lines: 200, ppm: -700, noise: 0.3 }, 65],
  ['WEFAX 60 LPM', { lines: 120, lpm: 60, ppm: 200, noise: 0.15 }, 35],
  ['WEFAX IOC 288', { lines: 150, ioc: 288, lpm: 120, noise: 0.15 }, 35],
  ['WEFAX 偏调 +60 Hz', { lines: 200, ppm: 300, noise: 0.15, shift: 60 }, 35],
  ['WEFAX 偏调 -120 Hz（按开始信号校准黑白）', { lines: 200, noise: 0.1, shift: -120 }, 25],
  ['WEFAX 有一样强的 1000 Hz 载波', { lines: 200, noise: 0.1, carrier: 1000 }, 30],
  ['WEFAX 图像频带内 1700 Hz 载波', { lines: 200, noise: 0.1, carrier: 1700 }, 30],
  ['WEFAX 同步信号 15 ms（自动测量）', { lines: 200, ppm: 300, noise: 0.15, pulseMs: 15 }, 35],
  ['WEFAX 同步信号 10 ms（自动测量）', { lines: 200, ppm: -300, noise: 0.15, pulseMs: 10 }, 35],
  ['WEFAX 同步信号 40 ms（自动测量）', { lines: 200, ppm: 200, noise: 0.15, pulseMs: 40 }, 35],
  ['WEFAX 同步信号 20 ms（手动指定 20 ms）', { lines: 200, ppm: 300, noise: 0.15, pulseMs: 20, decPulseMs: 20 }, 35],
  ['WEFAX 100 LPM', { lines: 150, lpm: 100, ppm: 200, noise: 0.15 }, 35],
  ['WEFAX 180 LPM', { lines: 200, lpm: 180, ppm: 200, noise: 0.15 }, 35],
  ['WEFAX 90 LPM', { lines: 150, lpm: 90, ppm: -250, noise: 0.15 }, 35],
  ['WEFAX 240 LPM', { lines: 200, lpm: 240, ppm: 150, noise: 0.15 }, 35]
]) {
  const f = runFax(opt);
  const ok = f && f.res.lpm === (opt.lpm || 120) && f.res.ioc === (opt.ioc || 576) && Math.abs(f.res.ppm - (opt.ppm || 0)) <= 80 &&
    Math.abs(f.rows - f.H) <= 4 && f.mae < maxMae &&
    (!opt.pulseMs || Math.abs(f.res.pulseMs - (opt.decPulseMs || opt.pulseMs)) <= 3);
  check(name, ok, f ? ('LPM ' + f.res.lpm + ' IOC ' + f.res.ioc + ' ppm ' + f.res.ppm + ' 行 ' + f.rows + ' 同步 ' + f.res.pulseMs + 'ms MAE ' + f.mae.toFixed(1)) : '没有出图');
}

// ---- 问题报告回归：没有 VIS 时频偏、1200 Hz 载波、超出 ±600 Hz 的提示
function runE(vis, opt) {
  const fsDec = 12000, enc = encodeSSTV(vis, fsDec, opt);
  enc.samples = hurt(enc.samples, fsDec, opt);
  if (opt.cut) enc.samples = enc.samples.subarray(Math.round(opt.cut * fsDec));
  let result = null, started = null; const errs = [];
  const dec = new D.SSTVDecoder(fsDec, { file: true, onStart: (m, code) => { started = code; }, onDone: r => { result = result || r; }, onError: e => errs.push(String(e)) });
  for (let i = 0; i < enc.samples.length; i += 2048) dec.push(enc.samples.subarray(i, i + 2048));
  dec.finish();
  return { name: enc.m.name, started, result, errs, mae: result ? compare(enc.img, result, enc.m) : Infinity };
}
for (const sh of [100, 200, 300, -200, -300]) {
  r = runE(44, { noise: 0.15, clock: 1, shift: sh, cut: 20 });
  check('SSTV Martin M1 无 VIS 偏调 ' + sh + ' Hz 照样出图', r.started === 44 && Math.abs(r.result.offset - sh) <= 40 && r.mae < 50, 'got ' + r.started + ' offset ' + (r.result && r.result.offset) + ' MAE ' + r.mae.toFixed(1));
}
for (const [vis, lim] of [[44, 20], [95, 30], [8, 30]]) {
  r = runE(vis, { noise: 0.1, clock: 1, carrier: 1200 });
  check('SSTV ' + r.name + ' 录音一开头就有 1200 Hz 等强载波：VIS 读对、画面正常', r.started === vis && r.mae < lim && !r.errs.length, 'got ' + r.started + ' MAE ' + r.mae.toFixed(1) + ' ' + r.errs.join('|'));
}
r = runE(8, { noise: 0.02, clock: 1, shift: 650 });
check('SSTV 偏调 +650 Hz（有 VIS）：提示偏了约 +650 Hz', r.errs.some(e => /偏了约 6[2-7]\d Hz/.test(e)), r.errs.join('|'));
r = runE(44, { noise: 0.02, clock: 1, shift: 650, cut: 20 });
check('SSTV 偏调 +650 Hz（无 VIS）：提示的偏差是正的', r.errs.some(e => /偏了约 6\d\d Hz/.test(e)) && !r.errs.some(e => /偏了约 -/.test(e)), r.errs.join('|'));

const pass = results.filter(Boolean).length;
console.log('\n' + pass + ' / ' + results.length + ' 通过');
process.exit(pass === results.length ? 0 : 1);
