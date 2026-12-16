// CW 解码页的“界面层”（app/static/cwview.js）：解码器 → 智能校正 → 显示 / 复制 / 提取呼号，整条链在 Node 里走一遍。
// 用法：node tests/test_cwview.js
'use strict';
const path = require('path');
const S = p => path.join(__dirname, '..', 'app', 'static', p);
require(S('dsp.js')); require(S('cwfix.js')); require(S('cwview.js'));
const D = globalThis.QSODSP, F = globalThis.QSOCWFix, V = globalThis.QSOCWView;
let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : '  ' + JSON.stringify(detail))); }

let sd = 9; const rnd = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
function sig(txt, o) {
  const x = D.encodeCW(txt, Object.assign({ fs: 8000, hz: 700, level: 0.4, leadMs: 1500, tailMs: 2500 }, o)).samples;
  if (o.noise) for (let i = 0; i < x.length; i++) x[i] += (rnd() - 0.5) * o.noise;
  return x;
}
function add(x, y) { const z = new Float32Array(Math.max(x.length, y.length)); for (let i = 0; i < z.length; i++) z[i] = (x[i] || 0) + (y[i] || 0); return z; }
// 和网页一样：解码器的三个回调都交给 View
function run(x, opts) {
  const view = new V.View(new F.Fixer({ calls: ['BG1TST'] }));
  const dec = new D.CWDecoder(8000, Object.assign({
    onChar: c => view.onChar(c), onRewrite: (t, st, rw) => view.onRewrite(t, rw), onWord: pk => view.onWord(pk) }, opts || {}));
  for (let i = 0; i < x.length; i += 512) dec.push(x.subarray(i, i + 512));
  dec.finish();
  return { on: view.shown(true).replace(/\s+/g, ' ').trim(), off: view.shown(false).replace(/\s+/g, ' ').trim(), calls: view.calls(true), html: view.fixedHtml(), view };
}

// 1. Farnsworth 慢速开头会触发“开头重断”：校正打开时也不能丢开头（曾经只剩 BG1UX BG1UX K）
for (const [w, e, nz] of [[18, 8, 0], [15, 5, 0], [15, 5, 0.15]]) {
  const T = 'CQ CQ DE BG1UX BG1UX K', r = run(sig(T, { wpm: w, eff: e, noise: nz }));
  check(`Farnsworth ${w}/${e}${nz ? ' + 噪声' : ''}：校正打开时开头不丢`, r.on === T && r.off === T, r);
  check(`Farnsworth ${w}/${e}${nz ? ' + 噪声' : ''}：DE 后面的呼号`, r.calls.join() === 'BG1UX', r.calls);
}
// 2. 普通速度：校正前后一致
{ const T = 'CQ CQ CQ DE BA4ALC BA4ALC PSE K', r = run(sig(T, { wpm: 20 })); check('20 WPM：校正前后都正确', r.on === T && r.off === T, r); }
// 3. 邻台 +100 Hz、同样强、同时发：固定 700 Hz 只解这一路
{
  const T = 'CQ CQ DE BG1UX BG1UX K', x = add(sig(T, { wpm: 20 }), sig('TEST DE JA1XYZ JA1XYZ TEST TEST K', { wpm: 22, hz: 800, leadMs: 500 }));
  const r = run(x, { hz: 700 });
  check('邻台 +100 Hz 等功率：固定音调只解这一路', r.off === T, r.off);
}
// 3b. 固定音调时，50–80 Hz 外同时在发的邻台（等功率或弱 6 dB）不能把解码拉过去（曾经被 ±60 Hz 的跟踪拉走）
for (const df of [50, 60, 70, 80]) for (const att of [1, 0.5]) {
  const T = 'CQ CQ DE BG1UX BG1UX K', x = add(sig(T, { wpm: 20 }), sig('TEST DE JA1XYZ JA1XYZ TEST TEST K', { wpm: 22, hz: 700 + df, level: 0.4 * att }));
  const view = new V.View(null), d = new D.CWDecoder(8000, { hz: 700, onChar: c => view.onChar(c), onRewrite: (t, st, rw) => view.onRewrite(t, rw) });
  for (let i = 0; i < x.length; i += 512) d.push(x.subarray(i, i + 512));
  d.finish();
  const out = view.text.replace(/\s+/g, ' ').trim();
  check(`固定 700 Hz、邻台 +${df} Hz ${att === 1 ? '等功率' : '弱 6 dB'}：不被拉走`, Math.abs(d.status().hz - 700) <= 10 && /DE BG1UX BG1UX K$/.test(out) && !/JA1XYZ/.test(out), [d.status().hz, out]);
}
// 4. 固定音调和实际差 50 Hz：慢慢跟过去（以前完全没输出）
{ const T = 'CQ CQ DE BG1UX BG1UX K', r = run(sig(T, { wpm: 20, hz: 650 }), { hz: 700 }); check('固定 700 Hz、实际 650 Hz：能解出', r.off.length >= T.length - 4 && /BG1UX BG1UX K$/.test(r.off), r.off); }
{ const T = 'CQ CQ DE BG1UX BG1UX K', r = run(sig(T, { wpm: 20, hz: 750, leadMs: 300 }), { hz: 700 }); check('固定 700 Hz、实际 750 Hz、前导只有 0.3 秒：能解出', /CQ DE BG1UX BG1UX K$/.test(r.off), r.off); }
// 4b. 设定 700 Hz：主台实际在 650 Hz，更强的邻台在 760 Hz、而且先开口：最终对准主台
{
  const S = 8000, main = sig('CQ CQ DE BG1UX BG1UX K', { wpm: 20, hz: 650, leadMs: 0, tailMs: 0 }), nb = sig('TEST DE JA1XYZ JA1XYZ TEST TEST TEST K', { wpm: 20, hz: 760, level: 0.8, leadMs: 0, tailMs: 0 });
  const x = new Float32Array(S * 22); for (const [at, s0] of [[S * 0.5, nb], [S * 1.5, main]]) for (let i = 0; i < s0.length; i++) x[at + i] += s0[i];
  const view = new V.View(null), d = new D.CWDecoder(8000, { hz: 700, onChar: c => view.onChar(c), onRewrite: (t, st, rw) => view.onRewrite(t, rw) });
  for (let i = 0; i < x.length; i += 512) d.push(x.subarray(i, i + 512)); d.finish();
  const out = view.text.replace(/\s+/g, ' ').trim();
  check('设定 700 Hz、主台 650、更强邻台 760 先开口：最终对准主台', Math.abs(d.status().hz - 650) <= 10 && /CQ CQ DE BG1UX BG1UX K$/.test(out), [d.status().hz, out]);
}
// 4c. 自动寻找：A 台 650 Hz 发完，静默 4 秒，B 台 720 Hz 开始：能重新捕获
{
  const S = 8000, a = sig('CQ CQ DE BG1UX BG1UX K', { wpm: 20, hz: 650, leadMs: 0, tailMs: 0 }), b = sig('BG1UX DE JA1XYZ JA1XYZ K', { wpm: 20, hz: 720, leadMs: 0, tailMs: 0 });
  const x = new Float32Array(S + a.length + S * 4 + b.length + S * 2); x.set(a, S); x.set(b, S * 5 + a.length);
  const r = run(x);
  check('自动：A 台 650 Hz 发完、静默、B 台 720 Hz 开始：重新捕获', /^CQ CQ DE BG1UX BG1UX K .G1UX DE JA1XYZ JA1XYZ K$/.test(r.off), r.off);
}
// 4d. 开头先有一段风噪（往低频越来越强、忽大忽小），CW 随后才开始：不锁在 300 Hz 的风噪上
{
  const S = 8000, x = sig('CQ CQ DE BG1UX BG1UX K', { wpm: 15, hz: 700 });
  let sd2 = 11; const g = () => { sd2 = (sd2 * 1664525 + 1013904223) >>> 0; const u = (sd2 + 0.5) / 4294967296; sd2 = (sd2 * 1664525 + 1013904223) >>> 0; return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * (sd2 + 0.5) / 4294967296); };
  const lp = (a0, fc) => { const k = 1 - Math.exp(-2 * Math.PI * fc / S); const y = new Float32Array(a0.length); let v = 0; for (let i = 0; i < a0.length; i++) { v += k * (a0[i] - v); y[i] = v; } return y; };
  const w = new Float32Array(x.length); for (let i = 0; i < w.length; i++) w[i] = g();
  const low = lp(lp(w, 150), 150), hiss = lp(w, 1500); let sx = 0, sw = 0; const wn = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) { const gu = 0.4 + 0.6 * Math.max(0, Math.sin(2 * Math.PI * 0.23 * i / S) + 0.5 * Math.sin(2 * Math.PI * 0.61 * i / S + 1)); wn[i] = gu * (8 * low[i] + 0.15 * hiss[i]); sx += x[i] * x[i]; sw += wn[i] * wn[i]; }
  const k = Math.sqrt(sx / sw) * 2; for (let i = 0; i < x.length; i++) x[i] += wn[i] * k;
  const view = new V.View(null), d = new D.CWDecoder(8000, { onChar: c => view.onChar(c), onRewrite: (t, st, rw) => view.onRewrite(t, rw) });
  for (let i = 0; i < x.length; i += 512) d.push(x.subarray(i, i + 512)); d.finish();
  check('开头先有风噪：锁到 700 Hz 的电码，不锁在低频风噪上', Math.abs(d.status().hz - 700) <= 20 && /DE BG1UX/.test(view.text), [d.status().hz, view.text.slice(0, 60)]);
}
// 5. 旁边有缓慢起伏的载波、而且比电码先出现：不会一直锁在载波上
{
  const T = 'CQ CQ DE BG1UX BG1UX K', a = sig(T, { wpm: 20 }), x = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) x[i] = a[i] + 0.4 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.3 * i / 8000)) * Math.sin(2 * Math.PI * 800 * i / 8000);
  const r = run(x); check('起伏载波 +100 Hz 先出现：换到电码上', /DE BG1UX BG1UX K$/.test(r.off), r.off);
}
// 6. 音调 2400 Hz（自动范围扩到 2500 Hz）
{ const T = 'CQ CQ DE BG1UX BG1UX K', r = run(sig(T, { wpm: 20, hz: 2400 })); check('音调 2400 Hz：自动找到', r.off === T, r.off); }
// 7. HTML 转义、清空
{
  const v = new V.View(null); v.onChar('<'); v.onChar('B');
  check('HTML 里原文被转义', v.fixedHtml().indexOf('&lt;B') >= 0 && v.fixedHtml().indexOf('<B') < 0, v.fixedHtml());
  v.clear(); check('清空', v.shown(true) === '' && v.shown(false) === '');
}

// 固定音调：先等设定音调上出现键控信号，再估底噪、补解开头（以前从第一个采样就解，开头丢字，快码短报文整段乱）
{
  const D2 = globalThis.QSODSP;
  for (const w of [25, 35, 40]) for (const lead of [300, 1000]) {
    const e = D2.encodeCW('QRZ DE BH4ABC K', { fs: 8000, wpm: w, hz: 700, level: 1, leadMs: lead, tailMs: 1500, seed: 3 });
    const x = new Float32Array(e.samples.length); let sd = 7;
    const g = () => { sd = (sd * 1664525 + 1013904223) >>> 0; const a = (sd + .5) / 4294967296; sd = (sd * 1664525 + 1013904223) >>> 0; const b = (sd + .5) / 4294967296; return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b); };
    for (let i = 0; i < x.length; i++) x[i] = e.samples[i] * 0.3 + 0.02 * g();
    let o = ''; const d = new D2.CWDecoder(8000, { hz: 700, onChar: c => o += c, onRewrite: t => o = t });
    for (let i = 0; i < x.length; i += 512) d.push(x.subarray(i, i + 512)); d.finish();
    check(`固定 700 Hz、${w} WPM、前面静音 ${lead} ms：整句正确`, o.trim() === 'QRZ DE BH4ABC K', o.trim());
  }
}

console.log('\n' + pass + ' / ' + (pass + fail) + ' 通过');
process.exit(fail ? 1 : 0);
