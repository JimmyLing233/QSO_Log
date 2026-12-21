// CW 声学环境评测：外放 → 房间回声 → 麦克风，叠加音乐 / 风噪 / 谈话声。DSP=... 换解码器
const fs = require('fs'), path = require('path');
const DSPF = process.env.DSP || path.join(__dirname, '..', '..', 'app', 'static', 'dsp.js');
const B = require('./acoustic.js');               // 声学信道（48 kHz），它自己加载了一份 dsp
delete require.cache[require.resolve(DSPF)]; require(DSPF); const D = globalThis.QSODSP;
const FS = 48000;
function rng(s) { return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s + 0.5) / 4294967296; }; }
function gauss(r) { return Math.sqrt(-2 * Math.log(r())) * Math.cos(2 * Math.PI * r()); }
function rms(x) { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / x.length); }
function up(x, from) { const r = FS / from, y = new Float32Array(Math.floor(x.length * r)); for (let i = 0; i < y.length; i++) { const t = i / r, k = Math.floor(t), f = t - k; y[i] = (x[k] || 0) * (1 - f) + (x[k + 1] || 0) * f; } return y; }
function lp(x, fc) { const a = 1 - Math.exp(-2 * Math.PI * fc / FS); const y = new Float32Array(x.length); let v = 0; for (let i = 0; i < x.length; i++) { v += a * (x[i] - v); y[i] = v; } return y; }
// ---- 背景声
function music(n, seed) {   // 和弦 + 旋律（带谐波、包络）+ 鼓点
  const r = rng(seed), y = new Float32Array(n), scale = [0, 2, 4, 5, 7, 9, 11];
  const note = (k) => 220 * Math.pow(2, (scale[((k % 7) + 7) % 7] + 12 * Math.floor(k / 7)) / 12);
  let t = 0;
  while (t < n) {
    const dur = Math.round(FS * (0.15 + r() * 0.45)), root = Math.floor(r() * 10) - 2, chord = [root, root + 2, root + 4], mel = root + 7 + Math.floor(r() * 5);
    for (const [k, amp] of chord.map(k => [k, 0.25]).concat([[mel, 0.45]])) {
      const f = note(k);
      for (let i = 0; i < dur && t + i < n; i++) {
        const env = Math.min(1, i / (FS * 0.01)) * Math.exp(-i / (FS * 0.35)), ph = 2 * Math.PI * f * i / FS;
        y[t + i] += amp * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph) + 0.12 * Math.sin(4 * ph));
      }
    }
    if (r() < 0.5) for (let i = 0; i < FS * 0.08 && t + i < n; i++) y[t + i] += 0.6 * gauss(r) * Math.exp(-i / (FS * 0.02));
    t += dur;
  }
  return y;
}
function talk(n, seed) {   // 声门脉冲（基频起伏）过三个随音节变化的共振峰，音节约 4 Hz，词间停顿
  const r = rng(seed), y = new Float32Array(n);
  let f0 = 150, ph = 0, t = 0;
  const res = (x, f, bw) => { const R = Math.exp(-Math.PI * bw / FS), c = 2 * R * Math.cos(2 * Math.PI * f / FS); const o = new Float32Array(x.length); let y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = x[i] + c * y1 - R * R * y2; y2 = y1; y1 = v; o[i] = v; } return o; };
  while (t < n) {
    const syl = Math.round(FS * (0.15 + r() * 0.15)), pause = r() < 0.2 ? Math.round(FS * (0.2 + r() * 0.5)) : 0;
    const F = [300 + r() * 600, 900 + r() * 1300, 2200 + r() * 800], src = new Float32Array(syl);
    for (let i = 0; i < syl; i++) { f0 += (r() - 0.5) * 0.5; f0 = Math.max(90, Math.min(240, f0)); ph += f0 / FS; if (ph >= 1) { ph -= 1; src[i] = 1; } src[i] += 0.03 * gauss(r); }
    let s = res(src, F[0], 80); const s2 = res(src, F[1], 120), s3 = res(src, F[2], 160);
    for (let i = 0; i < syl && t + i < n; i++) y[t + i] = (s[i] + 0.6 * s2[i] + 0.3 * s3[i]) * Math.sin(Math.PI * i / syl);
    t += syl + pause;
  }
  return y;
}
function wind(n, seed) {   // 低频隆隆 + 阵风起伏 + 少量“呼呼”的宽带
  const r = rng(seed), w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = gauss(r);
  const low = lp(lp(w, 150), 150), hiss = lp(w, 1500), y = new Float32Array(n);
  for (let i = 0; i < n; i++) { const g = 0.4 + 0.6 * Math.max(0, Math.sin(2 * Math.PI * 0.23 * i / FS) + 0.5 * Math.sin(2 * Math.PI * 0.61 * i / FS + 1)); y[i] = g * (8 * low[i] + 0.15 * hiss[i]); }
  return y;
}
function mix(x, bg, snrDb) { const k = rms(x) / Math.pow(10, snrDb / 20) / rms(bg), y = new Float32Array(x); for (let i = 0; i < y.length; i++) y[i] += bg[i] * k; return y; }

module.exports = { B, D, FS, rng, gauss, rms, up, lp, music, talk, wind, mix };
