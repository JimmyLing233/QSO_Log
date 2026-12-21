// 错误归因：node xb_attr.js DIR auto|fixed [邻台文字]
// 每个错字归到 A 锁错（大部分时间没对准真值 ±40 Hz）/ B 邻台混入（输出里出现邻台的词）/ D 首尾多字 / C 中间断错、判错
if (process.env.NO_OTSU) globalThis.QSODSP_NO_OTSU = 1;
const fs = require('fs'), path = require('path');
require(path.join(__dirname, '..', '..', 'app', 'static', 'dsp.js'));
const D = globalThis.QSODSP;
const [dir, mode] = process.argv.slice(2);
const NB = new Set('TEST DE JA1ZLO K CQ'.split(' ').filter(w => w.length > 2));   // 仿真邻台发的词
const norm = s => s.toUpperCase().replace(/<([A-Z]+)>/g, ' $1 ').replace(/\s+/g, ' ').trim();
function align(a, b) {   // a 输出、b 真值：返回 a 每个字符是 匹配/替换/插入，以及删除数
  const m = a.length, n = b.length, d = []; for (let i = 0; i <= m; i++) { d.push(new Int32Array(n + 1)); d[i][0] = i; } for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  const op = new Array(m).fill('M'); let i = m, j = n, del = 0, delPos = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) { op[i - 1] = a[i - 1] === b[j - 1] ? 'M' : 'S'; i--; j--; }
    else if (i > 0 && d[i][j] === d[i - 1][j] + 1) { op[i - 1] = 'I'; i--; }
    else { del++; delPos.push(i); j--; }
  }
  return { op, del, delPos, dist: d[m][n] };
}
const man = fs.readFileSync(path.join(dir, 'manifest.tsv'), 'utf8').split('\n').slice(1).filter(Boolean).map(l => { const f = l.split('\t'); return { file: f[0], group: f[1], cond: f[2], freq: +f[3], text: f[6] || '' }; });
const T = {}; const add = (g, k, v) => { const t = T[g] || (T[g] = { A: 0, B: 0, C: 0, D: 0, n: 0, err: 0 }); t[k] += v; };
for (const e of man) {
  if (!e.text) continue;
  const b = fs.readFileSync(path.join(dir, e.file)); const n = (b.length - 44) / 2, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(44 + i * 2) / 32768;
  let o = ''; const d = new D.CWDecoder(8000, Object.assign({ onChar: c => o += c, onRewrite: t => o = t }, mode === 'fixed' ? { hz: e.freq } : {}));
  let on = 0, tot = 0;
  for (let i = 0; i < n; i += 512) { d.push(x.subarray(i, i + 512)); if (d.hz) { tot++; if (Math.abs(d.hz - e.freq) <= 40) on++; } }
  d.finish();
  const want = norm(e.text), got = norm(o), al = align(got, want), errs = Math.min(want.length, al.dist);
  add(e.group, 'n', want.length); add(e.group, 'err', errs);
  if (!errs) continue;
  if (!tot || on / tot < 0.5) { add(e.group, 'A', errs); continue; }   // 大部分时间没对准：全算锁错
  // 首尾多出的：第一个匹配之前、最后一个匹配之后的插入
  const firstM = al.op.indexOf('M'), lastM = al.op.lastIndexOf('M');
  let dd = 0, bb = 0, cc = 0;
  const words = got.split(' '); let pos = 0; const nbChar = new Array(got.length).fill(false);
  words.forEach(w => { if (NB.has(w) && want.split(' ').indexOf(w) < 0) for (let k = 0; k < w.length; k++) nbChar[pos + k] = true; pos += w.length + 1; });
  al.op.forEach((o2, i) => { if (o2 === 'M') return; if (nbChar[i]) bb++; else if (firstM < 0 || i < firstM || i > lastM) dd++; else cc++; });
  cc += al.del;   // 漏字算 C（中间断错、漏判）
  const s = dd + bb + cc, k = errs / Math.max(1, s);
  add(e.group, 'D', dd * k); add(e.group, 'B', bb * k); add(e.group, 'C', cc * k);
}
const pct = v => (v * 100).toFixed(0).padStart(4) + '%';
console.log('场景'.padEnd(14) + '   CER   |  A锁错  B邻台  C中间  D首尾   （各类占错字的比例）');
let S = { A: 0, B: 0, C: 0, D: 0, n: 0, err: 0 };
for (const [g, t] of Object.entries(T)) { for (const k in S) S[k] += t[k]; console.log(g.padEnd(14) + pct(t.err / t.n) + '   |' + ['A', 'B', 'C', 'D'].map(k => pct(t.err ? t[k] / t.err : 0)).join('  ')); }
console.log('合计'.padEnd(14) + pct(S.err / S.n) + '   |' + ['A', 'B', 'C', 'D'].map(k => pct(S.err ? S[k] / S.err : 0)).join('  '));
