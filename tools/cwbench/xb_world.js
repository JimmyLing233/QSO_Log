// 扩充评测集：真实世界的各种恶劣工况（声学 + 电台信道 + 极端），生成 8 kHz WAV + manifest（与 xbench 同格式）
// node xb_world.js OUTDIR [seeds]
const fs = require('fs'), path = require('path');
const N = require('./xb_noise.js');
const { B, D, FS, rng, gauss, rms, up, lp, music, talk, wind, mix } = N;
const OUT = process.argv[2], SEEDS = +(process.argv[3] || 2), RATE = 8000;
fs.mkdirSync(OUT, { recursive: true });

const TEXTS = [
  'CQ CQ DE BG1UX BG1UX K',
  'BG1UX DE JA1XYZ UR 599 NAME TARO QTH TOKYO BK',
  'R TNX FER CALL UR RST 579 HR NAME LI QTH BEIJING HW',
  'VK2DEF DE BG7IJK GM OM TNX RPRT 559 WX SUNNY',
  'CQ TEST BY1PK BY1PK TEST',
  'TU 73 ES GL DE BA4QRS SK',
  'DL1MN DE BD8XYZ RIG IC7300 ANT DIPOLE PWR 100W',
  'QRZ DE BH4ABC K',
];
// ---- 额外的背景声（48 kHz）
function biq(x, type, f0, q, gainDb) {   // RBJ biquad
  const w = 2 * Math.PI * f0 / FS, cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * q), A = Math.pow(10, (gainDb || 0) / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'hp') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
  const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
function babble(n, seed) { const y = new Float32Array(n); for (let k = 0; k < 5; k++) { const t = talk(n, seed * 7 + k), s = 0.5 + 0.5 * (k % 3); for (let i = 0; i < n; i++) y[i] += t[i] * s; } return y; }
function urban(n, seed) {   // 城市背景：车流低频隆隆（起伏）+ 远处人声 + 喇叭（带谐波的短促单音）+ 警笛（来回扫频，扫过 CW 音调）
  const r = rng(seed), y = new Float32Array(n);
  const w = new Float32Array(n); for (let i = 0; i < n; i++) w[i] = gauss(r);
  const rumble = lp(lp(w, 120), 300);
  for (let i = 0; i < n; i++) y[i] = 6 * rumble[i] * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.07 * i / FS + 1));
  const bb = babble(n, seed + 3); for (let i = 0; i < n; i++) y[i] += 0.25 * bb[i];
  for (let t = Math.floor(r() * FS * 3); t < n; t += Math.floor(FS * (2 + r() * 5))) {   // 喇叭
    const f = 380 + r() * 120, L = Math.floor(FS * (0.2 + r() * 0.5));
    for (let i = 0; i < L && t + i < n; i++) { const ph = 2 * Math.PI * f * i / FS, e = Math.min(1, i / 200, (L - i) / 200); y[t + i] += 0.5 * e * (Math.sin(ph) + 0.6 * Math.sin(2 * ph) + 0.4 * Math.sin(3 * ph) + 0.2 * Math.sin(4 * ph)); }
  }
  let ph = 0; const sirenOn = r() < 2;   // 警笛：650–1500 Hz，周期 3 秒
  if (sirenOn) for (let i = 0; i < n; i++) { const f = 1075 + 425 * Math.sin(2 * Math.PI * i / (3 * FS)); ph += 2 * Math.PI * f / FS; y[i] += 0.12 * Math.sin(ph) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 0.05 * i / FS)); }
  return y;
}
function white(n, seed) { const r = rng(seed), y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = gauss(r); return y; }
// 房间驻波：桌面强反射形成梳状滤波（凹口正好落在 CW 音调附近）+ 低频房间模态共振
function standing(x, notchHz) {
  const d = Math.round(FS / (2 * notchHz)), y = new Float32Array(x.length);   // 延迟 d：凹口在 notchHz 的奇数倍
  for (let i = 0; i < x.length; i++) y[i] = x[i] + 0.85 * (i >= d ? x[i - d] : 0);
  let z = biq(y, 'peak', 110, 8, 12); z = biq(z, 'peak', 165, 8, 9); z = biq(z, 'peak', 220, 6, 6);
  return z;
}
function dropouts(x, seed, p) { const r = rng(seed), y = new Float32Array(x), L = Math.round(FS * 0.02); for (let t = 0; t < y.length; t += L) if (r() < p) y.fill(0, t, t + L); return y; }
function clip(x, k) { const y = new Float32Array(x.length), s = rms(x) * k; for (let i = 0; i < x.length; i++) y[i] = Math.max(-s, Math.min(s, x[i])); return y; }

// ---- CW 信号（8 kHz 编码，升到 48 kHz）
function cw(text, o, seed) {
  const e = D.encodeCW(text, { fs: 8000, wpm: o.wpm || 20, eff: o.eff, hz: o.hz || 700, level: 0.4, jitter: o.jitter || 0, seed, leadMs: 1500, tailMs: 2500, drift: o.drift || 0 });
  let x = e.samples;
  if (o.qsb) { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] * Math.pow(10, -o.qsb[1] / 20 * (0.5 - 0.5 * Math.cos(2 * Math.PI * o.qsb[0] * i / 8000))); x = y; }
  return up(x, 8000);
}
// 一种工况：sig（CW 参数）+ 处理链 fx(x48, seed) → x48
const C = [];
const add = (group, cond, sig, fx) => C.push({ group, cond, sig, fx });
const bg = (gen, snr) => (x, s) => mix(x, gen(x.length, s), snr);
const ROOM1 = { speaker: true, rt60: 0.25, dist: 0.4, drr: 10, refl: [4, 0.05, 0.2], snr: 40, agc: true };
const ROOM2 = { speaker: true, rt60: 0.45, dist: 1.0, drr: 5, refl: [6, 0.1, 0.35], snr: 35, agc: true };
const HALL = { speaker: true, rt60: 0.8, dist: 2.0, drr: 2, refl: [8, 0.1, 0.4], snr: 35, agc: true };
const room = (cfg) => (x, s) => B.channel(x, cfg, s);
const chain = (...fs) => (x, s) => fs.reduce((y, f, k) => f(y, s + k * 101), x);
const HAND = { jitter: 0.12 }, MACH = {};
for (const [fn, f] of [['机器', MACH], ['手键', HAND]]) {
  add('对照', '直连_' + fn, f, x => x);
  add('人声', '谈话0dB_' + fn, f, bg(talk, 0));
  add('人声', '谈话-6dB_' + fn, f, bg(talk, -6));
  add('人声', '多人嘈杂0dB_' + fn, f, bg(babble, 0));
  add('风噪', '风噪0dB_' + fn, f, bg(wind, 0));
  add('风噪', '风噪-6dB_' + fn, f, bg(wind, -6));
  add('音乐', '音乐0dB_' + fn, f, bg(music, 0));
  add('回声', '轻回声_' + fn, f, room(ROOM1));
  add('回声', '强回声_' + fn, f, room(ROOM2));
  add('回声', '大厅_' + fn, f, room(HALL));
  add('驻波', '梳状凹口650_' + fn, f, x => standing(x, 650));
  add('驻波', '梳状凹口700_' + fn, f, x => standing(x, 700));
  add('驻波', '驻波+轻回声_' + fn, f, chain(x => standing(x, 680), room(ROOM1)));
  add('城市', '城市0dB_' + fn, f, bg(urban, 0));
  add('城市', '城市-6dB_' + fn, f, bg(urban, -6));
  add('热噪声', '白噪声0dB_' + fn, f, bg(white, 0));
  add('热噪声', '白噪声-6dB_' + fn, f, bg(white, -6));
  add('热噪声', '白噪声-10dB_' + fn, f, bg(white, -10));
  add('组合', '风噪+谈话+轻回声_' + fn, f, chain(room(ROOM1), bg(wind, 3), bg(talk, 3)));
  add('组合', '城市+强回声_' + fn, f, chain(room(ROOM2), bg(urban, 3)));
}
// 极端工况
add('极端', '削波过载', MACH, x => clip(mix(x, white(x.length, 5), 10), 0.3));
add('极端', 'AGC抽吸+静电', MACH, (x, s) => B.channel(mix(x, white(x.length, s), 3), { agc: true }, s));
add('极端', '手机编码opus', HAND, (x, s) => B.channel(mix(x, wind(x.length, s), 3), { codec: 'opus', speaker: true }, s));
add('极端', '网络丢包5%', MACH, (x, s) => dropouts(mix(x, white(x.length, s), 6), s, 0.05));
add('极端', '采样率偏差+频偏', MACH, (x, s) => B.channel(mix(x, white(x.length, s), 6), { ppm: 3000, fo: 80 }, s));
add('极端', '5WPM慢速', { wpm: 5 }, bg(white, 3));
add('极端', '45WPM快速', { wpm: 45 }, bg(white, 6));
add('极端', 'Farnsworth18-8', { wpm: 18, eff: 8 }, bg(white, 3));
add('极端', '快衰落20dB1Hz', { qsb: [1, 20] }, bg(white, 6));
add('极端', '新手手键30%', { wpm: 12, jitter: 0.3 }, bg(white, 6));
add('极端', '高音调2000Hz', { hz: 2000 }, bg(white, 3));
add('极端', '低音调400Hz+风', { hz: 400 }, bg(wind, 0));

let man = 'file\tgroup\tcond\tfreq\twpm\tsecs\ttext\n', k = 0;
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const SEED0 = +(process.env.SEED0 || 1);   // 考试集用调参时没用过的种子（例如 SEED0=11）
for (let seed = SEED0; seed < SEED0 + SEEDS; seed++) for (const c of C) {
  if (only && !only.test(c.cond)) continue;
  const text = TEXTS[(k + seed * 3) % TEXTS.length], sd = 1000 * seed + k;
  let x = cw(text, c.sig, sd);
  const clean = D.encodeCW(text, { fs: 8000, wpm: c.sig.wpm || 20, eff: c.sig.eff, hz: c.sig.hz || 700, level: 0.4, jitter: c.sig.jitter || 0, seed: sd, leadMs: 1500, tailMs: 2500, drift: c.sig.drift || 0 }).samples;
  x = c.fx(x, sd);
  const rs = new D.Resampler(FS, RATE), y = rs.process(x);
  let pk = 1e-9; for (const v of y) pk = Math.max(pk, Math.abs(v));
  const n = y.length, h = Buffer.alloc(44 + n * 2);
  h.write('RIFF', 0); h.writeUInt32LE(36 + n * 2, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) h.writeInt16LE(Math.round(y[i] / pk * 30000), 44 + i * 2);
  const name = `${String(k).padStart(4, '0')}_${c.group}_${c.cond}.wav`;
  fs.writeFileSync(path.join(OUT, name), h);
  { const K = Buffer.alloc(Math.ceil(clean.length / 8)); for (let m = 0; m < K.length; m++) { let mx = 0; for (let q = m * 8; q < Math.min(clean.length, m * 8 + 8); q++) mx = Math.max(mx, Math.abs(clean[q])); K[m] = mx > 0.12 ? 1 : 0; } fs.writeFileSync(path.join(OUT, name.replace(/\.wav$/, '.key')), K); }
  man += `${name}\t${c.group}\t${c.cond}\t${c.sig.hz || 700}\t${c.sig.wpm || 20}\t${(n / RATE).toFixed(1)}\t${text.replace(/<SK>/g, 'SK')}\n`;
  k++;
}
fs.writeFileSync(path.join(OUT, 'manifest.tsv'), man);
console.log('wrote', k, 'files');
