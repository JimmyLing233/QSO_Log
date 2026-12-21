// 观测层 vs 时序层：逐毫秒比较解码器的通 / 断判断和真值按键状态（自动对齐 0–120 ms 的延迟）
// node xb_fer.js DIR auto|fixed
if (process.env.NO_OTSU) globalThis.QSODSP_NO_OTSU = 1;
const fs = require('fs'), path = require('path');
require(path.join(__dirname, '..', '..', 'app', 'static', 'dsp.js'));
const D = globalThis.QSODSP;
const [dir, mode] = process.argv.slice(2);
const norm = s => s.toUpperCase().replace(/<([A-Z]+)>/g, ' $1 ').replace(/\s+/g, ' ').trim();
function lev(a, b) { const m = a.length, n = b.length; let p = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }
const man = fs.readFileSync(path.join(dir, 'manifest.tsv'), 'utf8').split('\n').slice(1).filter(Boolean).map(l => { const f = l.split('\t'); return { file: f[0], group: f[1], freq: +f[3], text: f[6] || '' }; });
const rows = [];
for (const e of man) {
  const kf = path.join(dir, e.file.replace(/\.wav$/, '.key')); if (!fs.existsSync(kf) || !e.text) continue;
  const K = fs.readFileSync(kf), b = fs.readFileSync(path.join(dir, e.file)); const n = (b.length - 44) / 2, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(44 + i * 2) / 32768;
  let o = ''; const d = new D.CWDecoder(8000, Object.assign({ onChar: c => o += c, onRewrite: t => o = t }, mode === 'fixed' ? { hz: e.freq } : {}));
  const on = new Uint8Array(Math.ceil(n / 8));
  for (let i = 0; i < n; i += 8) { d.push(x.subarray(i, i + 8)); on[i >> 3] = d.on ? 1 : 0; }
  d.finish();
  // 只在发报期间（第一个点划前 0.3 s 到最后一个点划后 0.3 s）比较；对齐延迟取误差最小的
  let f0 = K.indexOf(1), f1 = K.lastIndexOf(1); if (f0 < 0) continue; f0 = Math.max(0, f0 - 300); f1 = Math.min(K.length - 1, f1 + 300);
  let best = 1;
  for (let lag = 0; lag <= 120; lag += 4) { let err = 0, cnt = 0; for (let m = f0; m <= f1 && m + lag < on.length; m++) { cnt++; if (on[m + lag] !== K[m]) err++; } best = Math.min(best, err / cnt); }
  const want = norm(e.text), cer = Math.min(1, lev(norm(o), want) / want.length);
  rows.push({ g: e.group, fer: best, cer });
}
const G = {};
rows.forEach(r => { const g = G[r.g] || (G[r.g] = []); g.push(r); });
console.log('场景'.padEnd(16) + ' 段数  平均CER  平均按键误判  | 按键误判<5% 的段：CER  | ≥5% 的段：CER（段数）');
const show = (name, rs) => { const avg = k => rs.reduce((a, r) => a + r[k], 0) / rs.length; const lo = rs.filter(r => r.fer < 0.05), hi = rs.filter(r => r.fer >= 0.05); const m = a => a.length ? (a.reduce((s, r) => s + r.cer, 0) / a.length * 100).toFixed(1) + '%' : '-'; console.log(name.padEnd(16) + String(rs.length).padStart(4) + (avg('cer') * 100).toFixed(1).padStart(8) + '%' + (avg('fer') * 100).toFixed(1).padStart(10) + '%     | ' + (m(lo) + '（' + lo.length + '）').padStart(14) + '   | ' + (m(hi) + '（' + hi.length + '）').padStart(14)); };
Object.entries(G).forEach(([g, rs]) => show(g, rs)); show('合计', rows);
// 错字总量里，多少来自按键误判高的段
const tot = rows.reduce((a, r) => a + r.cer, 0), fromHi = rows.filter(r => r.fer >= 0.05).reduce((a, r) => a + r.cer, 0);
console.log('错字中来自“按键误判 ≥5%”段的比例：' + (100 * fromHi / tot).toFixed(0) + '%');
