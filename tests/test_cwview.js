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

console.log('\n' + pass + ' / ' + (pass + fail) + ' 通过');
process.exit(fail ? 1 : 0);
