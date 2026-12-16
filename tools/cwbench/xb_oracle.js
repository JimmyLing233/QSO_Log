// 神谕实验：包络里有没有信息？逐毫秒记下解码器看到的包络，用真值挑每段最好的固定门限（以及最好的延迟），
// 和解码器自己的通 / 断判断比按键误判率。node xb_oracle.js DIR auto|fixed
if (process.env.NO_OTSU) globalThis.QSODSP_NO_OTSU = 1;
const fs = require('fs'), path = require('path');
require(path.join(__dirname, '..', '..', 'app', 'static', 'dsp.js'));
const D = globalThis.QSODSP;
const [dir, mode] = process.argv.slice(2);
const man = fs.readFileSync(path.join(dir, 'manifest.tsv'), 'utf8').split('\n').slice(1).filter(Boolean).map(l => { const f = l.split('\t'); return { file: f[0], group: f[1], freq: +f[3] }; });
const G = {};
for (const e of man) {
  const kf = path.join(dir, e.file.replace(/\.wav$/, '.key')); if (!fs.existsSync(kf)) continue;
  const K = fs.readFileSync(kf), b = fs.readFileSync(path.join(dir, e.file)); const n = (b.length - 44) / 2, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(44 + i * 2) / 32768;
  const d = new D.CWDecoder(8000, mode === 'fixed' ? { hz: e.freq } : {});
  const env = new Float32Array(Math.ceil(n / 8) + 10), on = new Uint8Array(env.length); let m = 0;
  const tk = d.tick.bind(d); d.tick = function (ev, ref) { tk(ev, ref); };
  // 记下每毫秒送进 tick 的包络（锁定之后）和通 / 断
  const orig = d.tick; d.tick = function (ev, ref) { if (m < env.length) { env[m] = ev; } orig.call(this, ev, ref); if (m < on.length) on[m] = this.on ? 1 : 0; m++; };
  for (let i = 0; i < n; i += 512) d.push(x.subarray(i, i + 512));
  // 只比较发报期间；tick 从锁定之后才开始：按毫秒数对齐到文件末尾
  const off = Math.ceil(n / 8) - m;   // 前面没出 tick 的毫秒数
  let f0 = K.indexOf(1), f1 = K.lastIndexOf(1); if (f0 < 0) continue; f0 = Math.max(0, f0 - 300); f1 = Math.min(K.length - 1, f1 + 300);
  const at = t => t - off;   // 文件时刻 → tick 序号
  const ferOf = (pred) => { let best = 1; for (let lag = 0; lag <= 80; lag += 4) { let err = 0, c = 0; for (let t = f0; t <= f1; t++) { const q = at(t + lag); if (q < 0 || q >= m) { if (K[t]) { err++; } c++; continue; } c++; if (pred(q) !== K[t]) err++; } best = Math.min(best, err / c); } return best; };
  const dec = ferOf(q => on[q]);
  // 神谕门限：在包络的分位数里挑最好的
  const vals = Array.from(env.subarray(0, m)).sort((p, q) => p - q); let orc = 1;
  for (let qq = 0.3; qq <= 0.95; qq += 0.05) { const th = vals[Math.floor(qq * (vals.length - 1))]; orc = Math.min(orc, ferOf(q => env[q] > th ? 1 : 0)); }
  (G[e.group] = G[e.group] || []).push({ dec, orc });
}
console.log('场景'.padEnd(16) + '段数  解码器按键误判   神谕固定门限');
let all = [];
for (const [g, r] of Object.entries(G)) { all = all.concat(r); const a = k => (r.reduce((s, v) => s + v[k], 0) / r.length * 100).toFixed(1) + '%'; console.log(g.padEnd(16) + String(r.length).padStart(4) + a('dec').padStart(12) + a('orc').padStart(14)); }
const a = k => (all.reduce((s, v) => s + v[k], 0) / all.length * 100).toFixed(1) + '%'; console.log('合计'.padEnd(16) + String(all.length).padStart(4) + a('dec').padStart(12) + a('orc').padStart(14));
