// SSTV 画质基准：编码 →（视频网站音频压缩 → 扬声器 → 房间回声 → 麦克风噪声 / 自动增益 / 时钟偏差）→ 按网页实时收听的路径解码
// 指标：解出率、模式对不对、平均误差、亮度结构相似度（SSIM，越高越清楚）、整行错位比例、颜色误差
// 用法：node bench.js [解码器 dsp.js 路径] [场景过滤] [模式过滤] [保存图片目录]
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const DSP = process.env.DSP || path.join(__dirname, '..', '..', 'app', 'static', 'dsp.js');
require(DSP); const D = globalThis.QSODSP;
const LAB = __dirname, FS = 48000, DEC = 12000;
const onlyCh = process.env.CH ? process.env.CH.split(',') : null, onlyMode = process.env.MODES ? process.env.MODES.split(',').map(Number) : null, SAVE = process.env.SAVE || '';
const IMGS = (process.env.IMGS || 'card,astronaut,coffee').split(',');
const MODES = onlyMode || [44, 40, 60, 56, 8, 12, 99, 95];
function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s + 0.5) / 4294967296; }; }
function gauss(r) { return Math.sqrt(-2 * Math.log(r())) * Math.cos(2 * Math.PI * r()); }
// ---- 信道
function biquad(x, type, f0, Q, fs) {   // RBJ 二阶滤波
  const w = 2 * Math.PI * f0 / fs, al = Math.sin(w) / (2 * Q), c = Math.cos(w); let b0, b1, b2, a0, a1, a2;
  if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; } else if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; } else { const A = Math.pow(10, Q.gain / 40); const al2 = Math.sin(w) / (2 * Q.q); b0 = 1 + al2 * A; b1 = -2 * c; b2 = 1 - al2 * A; a0 = 1 + al2 / A; a1 = -2 * c; a2 = 1 - al2 / A; return run(); }
  a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; return run();
  function run() { const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; } return y; }
}
function codec(x, kind) {   // 视频网站的有损音频压缩：往返一次
  const enc = kind === 'opus' ? ['-c:a', 'libopus', '-b:a', '64k', '-f', 'ogg'] : ['-c:a', 'aac', '-b:a', '96k', '-f', 'adts'];
  const a = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'f32le', '-ar', String(FS), '-ac', '1', '-i', 'pipe:0'].concat(enc, ['pipe:1']), { input: Buffer.from(x.buffer, x.byteOffset, x.byteLength), maxBuffer: 1 << 30 });
  const b = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'f32le', '-ac', '1', '-ar', String(FS), 'pipe:1'], { input: a.stdout, maxBuffer: 1 << 30 });
  return new Float32Array(b.stdout.buffer, b.stdout.byteOffset, b.stdout.length >> 2).slice();
}
function room(x, r, rt60, dist, drr, refl) {   // 房间：直达声 + 早期反射 + 指数衰减的混响尾巴
  const n = Math.round(FS * rt60 * 0.9), h = new Float32Array(n); h[Math.round(FS * dist / 343)] = 1;
  // 早期反射：桌面一次（1–3 ms，较强），墙面若干次（4–20 ms，较弱）；refl = [墙面次数, 最弱, 最强]
  const R = refl || [5, 0.08, 0.3], d0 = Math.round(FS * dist / 343);
  h[d0 + Math.round(FS * (0.001 + r() * 0.002))] += -(R[2] + 0.1);
  for (let k = 0; k < R[0]; k++) { const t = d0 + Math.round(FS * (0.004 + r() * 0.016)); if (t < n) h[t] += (r() < 0.5 ? -1 : 1) * (R[1] + (R[2] - R[1]) * r()); }
  // 混响尾巴的总能量按“直达声 / 混响”比例（drr，dB）缩放：近处 +8 dB 左右，远处、空房间 0 dB 上下
  const tau = rt60 / 6.9, tail = new Float32Array(n); let e = 0; for (let i = Math.round(FS * 0.02); i < n; i++) { tail[i] = gauss(r) * Math.exp(-i / FS / tau); e += tail[i] * tail[i]; }
  const k = Math.sqrt(Math.pow(10, -(drr == null ? 6 : drr) / 10) / e); for (let i = 0; i < n; i++) h[i] += tail[i] * k;
  return fftconv(x, h);
}
// FFT 分段卷积（overlap-add）
function fft(re, im, inv) { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) { const a = (inv ? 2 : -2) * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const ur = re[i + k], ui = im[i + k], vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr; re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; } }
function fftconv(x, h) { let N = 1; while (N < h.length * 2) N <<= 1; const L = N - h.length + 1, Hr = new Float64Array(N), Hi = new Float64Array(N); Hr.set(h); fft(Hr, Hi, false);
  const y = new Float32Array(x.length + h.length); for (let s0 = 0; s0 < x.length; s0 += L) { const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < L && s0 + i < x.length; i++) re[i] = x[s0 + i]; fft(re, im, false);
    for (let i = 0; i < N; i++) { const a = re[i] * Hr[i] - im[i] * Hi[i], b = re[i] * Hi[i] + im[i] * Hr[i]; re[i] = a; im[i] = b; } fft(re, im, true); for (let i = 0; i < N && s0 + i < y.length; i++) y[s0 + i] += re[i]; } return y; }
function resample(x, ratio) { const n = Math.floor(x.length / ratio), y = new Float32Array(n); for (let i = 0; i < n; i++) { const t = i * ratio, k = Math.floor(t), f = t - k; y[i] = (x[k] || 0) * (1 - f) + (x[k + 1] || 0) * f; } return y; }
function agc(x) { let g = 1, env = 0.1; const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); env += (a - env) * (a > env ? 0.01 : 0.0002); const want = 0.3 / Math.max(env, 1e-3); g += (Math.min(want, 30) - g) * 0.00005; y[i] = x[i] * g; } return y; }
function pink(n, r) { const y = new Float32Array(n); let b0 = 0, b1 = 0, b2 = 0; for (let i = 0; i < n; i++) { const w = gauss(r); b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; y[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; } return y; }
function rms(x) { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / x.length); }
const CHANNELS = {
  xOpus: { codec: 'opus' }, xSpeaker: { speaker: true }, xRefl: { rt60: 0.25, dist: 0.4, drr: 30, refl: [4, 0.05, 0.2] }, xTail: { rt60: 0.25, dist: 0.4, drr: 10, refl: [0, 0, 0.0] }, xNoise: { snr: 30 }, xAgc: { agc: true },

  clean: { },
  codec: { codec: 'aac' },
  roomMild: { codec: 'opus', speaker: true, rt60: 0.25, dist: 0.4, drr: 10, refl: [4, 0.05, 0.2], snr: 30, agc: true },
  roomStrong: { codec: 'aac', speaker: true, rt60: 0.45, dist: 1.0, drr: 5, refl: [6, 0.1, 0.35], snr: 20, agc: true, ppm: 150 },
  roomBad: { codec: 'opus', speaker: true, rt60: 0.6, dist: 1.5, drr: 2, refl: [8, 0.15, 0.5], snr: 12, agc: true, ppm: -300, fo: 40, clip: 2.5 },
  // 短波电台直接接声卡：带内白噪声（信噪比按 2.5 kHz 带宽算）、单频干扰（载波 / 哨声）、慢衰落
  hfNoise: { white: 6 },
  hfTone: { white: 20, tones: [[1750, 0.5], [2150, 0.35]] },
  hfQsb: { white: 12, qsb: [0.25, 0.85] },
  hf20: { white: 20 },
  hf12: { white: 12 },
};
function channel(x, c, seed) {
  const r = rng(seed); let y = x;
  if (c.codec) y = codec(y, c.codec);
  if (c.speaker) { y = biquad(y, 'hp', 280, 0.8, FS); y = biquad(y, 'lp', 7000, 0.7, FS); y = biquad(y, 'peak', 1700, { q: 2, gain: 5 }, FS); if (c.clip) for (let i = 0; i < y.length; i++) y[i] = Math.tanh(y[i] * c.clip) / Math.tanh(c.clip); }
  if (c.fo) { // 频率整体偏移（对方 / 本机调谐不准，或播放变速）：用解析信号近似平移
    const N = y.length, out = new Float32Array(N); const hil = hilbert(y); for (let i = 0; i < N; i++) { const ph = 2 * Math.PI * c.fo * i / FS; out[i] = y[i] * Math.cos(ph) - hil[i] * Math.sin(ph); } y = out; }
  if (c.rt60) y = room(y, r, c.rt60, c.dist, c.drr, c.refl);
  if (c.snr != null) { const s = rms(y), nz = pink(y.length, r), k = s / Math.pow(10, c.snr / 20) / rms(nz); for (let i = 0; i < y.length; i++) y[i] += nz[i] * k; }
  if (c.qsb) { const f = c.qsb[0], dpt = c.qsb[1], y2 = new Float32Array(y.length); for (let i = 0; i < y.length; i++) y2[i] = y[i] * (1 - dpt * (0.5 + 0.5 * Math.sin(2 * Math.PI * f * i / FS))); y = y2; }
  if (c.tones) { const s = rms(y), y2 = new Float32Array(y); for (const [hz, a] of c.tones) for (let i = 0; i < y.length; i++) y2[i] += s * Math.SQRT2 * a * Math.sin(2 * Math.PI * hz * i / FS + hz); y = y2; }
  if (c.white != null) { const s = rms(x), w = new Float32Array(y.length); for (let i = 0; i < w.length; i++) w[i] = gauss(r); let nz = biquad(biquad(w, 'hp', 300, 0.7, FS), 'lp', 2800, 0.7, FS); const k = s / Math.pow(10, c.white / 20) / rms(nz); const y2 = new Float32Array(y); for (let i = 0; i < y.length; i++) y2[i] += nz[i] * k; y = y2; }
  if (c.agc) y = agc(y);
  if (c.ppm) y = resample(y, 1 + c.ppm / 1e6);
  return y;
}
function hilbert(x) { const M = 63, h = new Float32Array(M); for (let k = 0; k < M; k++) { const n = k - (M - 1) / 2; h[k] = n % 2 ? 2 / (Math.PI * n) * (0.54 - 0.46 * Math.cos(2 * Math.PI * k / (M - 1))) : 0; } const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) { let s = 0; for (let k = 0; k < M; k++) { const j = i - k + (M - 1) / 2; if (j >= 0 && j < x.length) s += h[k] * x[j]; } y[i] = s; } return y; }
// ---- 解码（与网页实时收听一样：48 kHz → 12 kHz 重采样后逐块送入）
function decode(x) {
  const rs = new D.Resampler(FS, DEC); let res = null; const d = new D.SSTVDecoder(DEC, { file: !!process.env.FILE, onStart: (m) => { if (process.env.DBG) console.error('  开始', m.name); }, onError: e => { if (process.env.DBG) console.error('  错误', e); }, onDone: r => { if (process.env.DBG) console.error('  结束', r.mode.name, r.rows, r.reason); if (!res && r.rows >= 16) res = r; } });
  const eq = null;
  for (let i = 0; i < x.length; i += 4096) { let b = rs.process(x.subarray(i, i + 4096)); if (eq) b = eq.process(b); d.push(b); }
  d.push(new Float32Array(DEC * 2)); d.finish(); return res;
}
// ---- 指标
function lumA(p, o) { return 0.299 * p[o] + 0.587 * p[o + 1] + 0.114 * p[o + 2]; }
function metrics(res, src, W, H) {
  const px = res.data, rows = Math.min(H, res.rows); let mae = 0, n = 0, cerr = 0, mis = 0, nrow = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; mae += (Math.abs(px[o] - src[o / 4 * 3]) + Math.abs(px[o + 1] - src[o / 4 * 3 + 1]) + Math.abs(px[o + 2] - src[o / 4 * 3 + 2])) / 3; n++;
    const Ys = 0.299 * src[o / 4 * 3] + 0.587 * src[o / 4 * 3 + 1] + 0.114 * src[o / 4 * 3 + 2], Yd = lumA(px, o); cerr += Math.abs((px[o + 2] - Yd) - (src[o / 4 * 3 + 2] - Ys)) / 2 + Math.abs((px[o] - Yd) - (src[o / 4 * 3] - Ys)) / 2; }
  // 每行最佳水平偏移（±10 像素）
  for (let y = 4; y < rows - 4; y += 2) { let best = 0, be = 1e18; for (let s = -10; s <= 10; s++) { let e = 0; for (let x = 12; x < W - 12; x++) { const o = (y * W + x) * 4, so = (y * W + x + s) * 3; e += Math.abs(lumA(px, o) - (0.299 * src[so] + 0.587 * src[so + 1] + 0.114 * src[so + 2])); } if (e < be) { be = e; best = s; } } nrow++; if (Math.abs(best) >= 2) mis++; }
  // 亮度 SSIM（8×8 窗口）
  let ss = 0, sn = 0; const C1 = 6.5, C2 = 58.5;
  for (let by = 0; by + 8 <= rows; by += 8) for (let bx = 0; bx + 8 <= W; bx += 8) { let ma = 0, mb = 0, va = 0, vb = 0, cv = 0; const A = [], B = [];
    for (let y = by; y < by + 8; y++) for (let x = bx; x < bx + 8; x++) { const o = (y * W + x) * 4, so = (y * W + x) * 3; A.push(lumA(px, o)); B.push(0.299 * src[so] + 0.587 * src[so + 1] + 0.114 * src[so + 2]); }
    for (let i = 0; i < 64; i++) { ma += A[i]; mb += B[i]; } ma /= 64; mb /= 64; for (let i = 0; i < 64; i++) { va += (A[i] - ma) ** 2; vb += (B[i] - mb) ** 2; cv += (A[i] - ma) * (B[i] - mb); } va /= 63; vb /= 63; cv /= 63;
    ss += ((2 * ma * mb + C1) * (2 * cv + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2)); sn++; }
  return { mae: mae / n, ssim: ss / sn, mis: mis / nrow, chroma: cerr / n, rows };
}
function savePng(file, res, W, H) {   // 用 ffmpeg 存成 PNG 方便目视检查
  const rgb = Buffer.alloc(W * H * 3); for (let i = 0; i < W * H; i++) { rgb[i * 3] = res.data[i * 4]; rgb[i * 3 + 1] = res.data[i * 4 + 1]; rgb[i * 3 + 2] = res.data[i * 4 + 2]; }
  spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', W + 'x' + H, '-i', 'pipe:0', file], { input: rgb });
}
module.exports = { D, FS, DEC, LAB, CHANNELS, channel, decode, metrics, savePng, rng };
if (require.main === module) main();
function main() {
// ---- 主循环
const chans = Object.keys(CHANNELS).filter(k => !onlyCh || onlyCh.includes(k)), table = {}, perMode = {};
let seed = 1;
for (const code of MODES) {
  const m = D.MODES[code];
  for (const name of IMGS) {
    const f = path.join(LAB, 'img', `${name}_${m.w}x${m.h}.rgb`); if (!fs.existsSync(f)) continue;
    const src = fs.readFileSync(f), rgba = new Uint8ClampedArray(m.w * m.h * 4); for (let i = 0; i < m.w * m.h; i++) { rgba[i * 4] = src[i * 3]; rgba[i * 4 + 1] = src[i * 3 + 1]; rgba[i * 4 + 2] = src[i * 3 + 2]; rgba[i * 4 + 3] = 255; }
    const enc = D.encodeSSTV({ width: m.w, height: m.h, data: rgba }, code, { fs: FS, level: 0.5 }), x0 = enc.samples || enc;
    const lead = new Float32Array(FS), x = new Float32Array(lead.length * 2 + x0.length); x.set(x0, lead.length);
    for (const ch of chans) {
      const y = channel(x, CHANNELS[ch], seed++); let res = decode(y);
      const k = ch, t = table[k] || (table[k] = { n: 0, ok: 0, mae: 0, ssim: 0, mis: 0, chroma: 0 }); t.n++;
      const pm = perMode[m.name] || (perMode[m.name] = {}); const pt = pm[ch] || (pm[ch] = { n: 0, ok: 0, ssim: 0, mis: 0 }); pt.n++;
      if (!res || res.mode !== m) continue;
      if (process.env.CLEAN) { const c = D.cleanImage(res.data, m.w, Math.min(m.h, res.rows), +process.env.CLEAN); const full = new Uint8ClampedArray(res.data); full.set(c.subarray(0, Math.min(full.length, c.length))); res = Object.assign({}, res, { data: full }); }
      const r = metrics(res, src, m.w, m.h); t.ok++; t.mae += r.mae; t.ssim += r.ssim; t.mis += r.mis; t.chroma += r.chroma; pt.ok++; pt.ssim += r.ssim; pt.mis += r.mis;
      if (SAVE) { fs.mkdirSync(SAVE, { recursive: true }); savePng(path.join(SAVE, `${m.name.replace(/ /g, '')}_${name}_${ch}.png`), res, m.w, m.h); }
    }
  }
}
console.log('场景'.padEnd(12), '解出', '平均误差', 'SSIM', '错位行', '颜色误差');
for (const [k, t] of Object.entries(table)) console.log(k.padEnd(12), (t.ok + '/' + t.n).padEnd(6), (t.mae / t.ok).toFixed(1).padStart(7), (t.ssim / t.ok).toFixed(3).padStart(6), ((t.mis / t.ok) * 100).toFixed(1).padStart(5) + '%', (t.chroma / t.ok).toFixed(1).padStart(7));
console.log('\n各模式 SSIM / 错位行（按场景）');
for (const [mn, o] of Object.entries(perMode)) console.log(mn.padEnd(12), chans.map(c => { const t = o[c]; return t && t.ok ? (t.ssim / t.ok).toFixed(2) + '/' + Math.round(t.mis / t.ok * 100) + '%' : '×'; }).join('  '));

}
