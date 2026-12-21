// 同题对比打分：node xb_score.js DIR name1=out1.tsv name2=out2.tsv ...
// 每个文件：目标台的文字（多路输出取频率离目标最近、40 Hz 以内的一路）与标准答案比 CER；
// 空台文件：所有输出的字数折算成每分钟误字
const fs = require('fs'), path = require('path');
const [dir, ...runs] = process.argv.slice(2);
const norm = s => (s || '').toUpperCase().replace(/<([A-Z]+)>/g, ' $1 ').replace(/[^A-Z0-9/?.,= ]/g, '*').replace(/\s+/g, ' ').trim();
function lev(a, b) { const m = a.length, n = b.length; let p = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }
const isCall = w => /^[A-Z0-9]{1,3}[0-9][A-Z]{1,4}(\/[A-Z0-9]+)?$/.test(w) && /[A-Z]/.test(w.split(/[0-9][A-Z]{1,4}/)[0] + 'X');
const man = fs.readFileSync(path.join(dir, 'manifest.tsv'), 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map(l => { const f = l.split('\t'); return { file: f[0], group: process.env.CW_TOTAL ? 'all' : f[1], cond: process.env.CW_TOTAL ? 'all' : f[2], freq: +f[3], secs: +f[5], text: f[6] || '' }; });
function load(f) { const m = {}; fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).forEach(l => { const [name, rt, rest] = l.split('\t'); m[name] = { rt: +rt, tracks: (rest || '').split('|').filter(Boolean).map(t => { const i = t.indexOf(':'); return { hz: +t.slice(0, i), text: t.slice(i + 1) }; }) }; }); return m; }
const R = runs.map(a => { const [n, f] = a.split('='); return { n, m: load(f) }; });

function pick(tr, hz) { let best = null; for (const t of tr) if (Math.abs(t.hz - hz) <= 40 && (!best || Math.abs(t.hz - hz) < Math.abs(best.hz - hz))) best = t; if (best) return best.text; let m = null; for (const t of tr) if (!m || t.text.length > m.text.length) m = t; return m ? m.text : ''; }   // 40 Hz 内没有：取字最多的一路（主台）
// 单路输出（我们的解码器只出一路）：不按频率挑
function textOf(r, e) { const tr = r.tracks; if (tr.length <= 1) return tr.length ? tr[0].text : ''; return pick(tr, e.freq); }

const rows = {};   // group -> cond -> run -> {c, n, calls, callsOk, busted, falseCh, mins, rt}
for (const e of man) {
  for (const r of R) {
    const o = r.m[e.file]; if (!o) continue;
    const g = (rows[e.group] = rows[e.group] || {}), c = (g[e.cond] = g[e.cond] || {}), a = (c[r.n] = c[r.n] || { c: 0, n: 0, calls: 0, ok: 0, busted: 0, fch: 0, mins: 0, rt: 0, k: 0 });
    a.rt += o.rt; a.k++;
    if (e.group === 'silence') { a.fch += o.tracks.map(t => norm(t.text).replace(/ /g, '')).join('').length; a.mins += e.secs / 60; continue; }
    const want = norm(e.text), got = norm(textOf(o, e));
    a.c += Math.min(want.length, lev(got, want)); a.n += want.length;
    const wc = want.split(' ').filter(isCall), gw = got.split(' ');
    a.calls += wc.length; a.ok += wc.filter(w => gw.includes(w)).length;
    a.busted += gw.filter(w => isCall(w) && !want.split(' ').includes(w)).length;
  }
}
const pct = (x, n) => n ? (100 * x / n).toFixed(1).padStart(5) : '    -';
for (const g of Object.keys(rows)) {
  console.log(`\n== ${g}`);
  const head = g === 'silence' ? R.map(r => r.n.padStart(10)).join(' ') + '   （误字/分钟）' : R.map(r => (r.n + ' CER').padStart(12) + (' 呼号').padStart(6)).join(' ');
  console.log('条件'.padEnd(22) + head);
  const tot = {};
  for (const [cond, c] of Object.entries(rows[g])) {
    let line = cond.padEnd(24);
    for (const r of R) {
      const a = c[r.n]; if (!a) { line += '   -'; continue; }
      const t = (tot[r.n] = tot[r.n] || { c: 0, n: 0, calls: 0, ok: 0, busted: 0, fch: 0, mins: 0 });
      for (const k of Object.keys(t)) t[k] += a[k];
      line += g === 'silence' ? (a.fch / a.mins).toFixed(1).padStart(10) + ' ' : pct(a.c, a.n).padStart(12) + '%' + pct(a.ok, a.calls).padStart(6) + '%';
    }
    console.log(line);
  }
  let line = '合计'.padEnd(22);
  for (const r of R) { const t = tot[r.n]; if (!t) continue; line += g === 'silence' ? (t.fch / t.mins).toFixed(1).padStart(10) + ' ' : pct(t.c, t.n).padStart(12) + '%' + pct(t.ok, t.calls).padStart(6) + '%' + ` 错呼号${t.busted}`; }
  console.log(line);
}
console.log('\n每秒音频的处理时间：' + R.map(r => { let s = 0, k = 0; for (const e of man) { const o = r.m[e.file]; if (o) { s += o.rt; k++; } } return `${r.n} ${(s / k * 1000).toFixed(1)} ms`; }).join('，'));
