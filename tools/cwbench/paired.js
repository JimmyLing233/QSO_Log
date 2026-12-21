// 配对比较：同一批文件上两个版本的解码结果，按段算 CER 差，bootstrap 95% 置信区间。
// node paired.js DIR a.tsv b.tsv   （tsv 为 xb_ours / xbench dec 的输出）
// 判定（事先写死）：平均下降 ≥ 1.5 个百分点、且置信区间上界 < 0，才算“b 比 a 好”；反之上界、下界对调算“变差”；其余“看不出差别”
'use strict';
const fs = require('fs'), path = require('path');
const [dir, fa, fb] = process.argv.slice(2);
const norm = s => (s || '').toUpperCase().replace(/<([A-Z]+)>/g, ' $1 ').replace(/[^A-Z0-9/?.,= ]/g, '*').replace(/\s+/g, ' ').trim();
function lev(a, b) { const m = a.length, n = b.length; let p = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }
function load(f) { const m = {}; fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).forEach(l => { const [name, , rest] = l.split('\t'); m[name] = (rest || '').split('|').filter(Boolean).map(t => { const i = t.indexOf(':'); return { hz: +t.slice(0, i), text: t.slice(i + 1) }; }); }); return m; }
function pick(tr, hz) { if (tr.length <= 1) return tr.length ? tr[0].text : ''; let b = null; for (const t of tr) if (Math.abs(t.hz - hz) <= 40 && (!b || Math.abs(t.hz - hz) < Math.abs(b.hz - hz))) b = t; if (b) return b.text; let m = null; for (const t of tr) if (!m || t.text.length > m.text.length) m = t; return m ? m.text : ''; }
const man = fs.readFileSync(path.join(dir, 'manifest.tsv'), 'utf8').split('\n').slice(1).filter(Boolean).map(l => { const f = l.split('\t'); return { file: f[0], group: f[1], freq: +f[3], text: f[6] || '' }; }).filter(e => e.text);
const A = load(fa), B = load(fb);
const groups = {};
for (const e of man) {
  if (!A[e.file] || !B[e.file]) continue;
  const w = norm(e.text), ca = Math.min(1, lev(norm(pick(A[e.file], e.freq)), w) / w.length), cb = Math.min(1, lev(norm(pick(B[e.file], e.freq)), w) / w.length);
  (groups[e.group] = groups[e.group] || []).push(cb - ca); (groups['合计'] = groups['合计'] || []).push(cb - ca);
}
let sd = 12345; const rnd = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
console.log('场景'.padEnd(16) + '段数   平均差    95% 置信区间        判定');
for (const [g, d] of Object.entries(groups)) {
  const mean = d.reduce((a, b) => a + b, 0) / d.length, bs = [];
  for (let k = 0; k < 2000; k++) { let s = 0; for (let i = 0; i < d.length; i++) s += d[Math.floor(rnd() * d.length)]; bs.push(s / d.length); }
  bs.sort((a, b) => a - b); const lo = bs[50], hi = bs[1949];
  const v = mean <= -0.015 && hi < 0 ? '变好' : mean >= 0.015 && lo > 0 ? '变差' : '看不出差别';
  console.log(g.padEnd(16) + String(d.length).padStart(4) + (mean * 100).toFixed(1).padStart(8) + ' 点   [' + (lo * 100).toFixed(1) + ', ' + (hi * 100).toFixed(1) + ']'.padEnd(6) + '   ' + v);
}
