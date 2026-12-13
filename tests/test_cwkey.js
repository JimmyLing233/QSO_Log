// 发报练习核心逻辑（app/static/cwkey.js）测试：node tests/test_cwkey.js
const path = require('path');
require(path.join(__dirname, '..', 'app', 'static', 'dsp.js'));
require(path.join(__dirname, '..', 'app', 'static', 'cwkey.js'));
const D = globalThis.QSODSP, K = globalThis.QSOCWKey;
const results = [];
function check(name, ok, detail) { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); }

// 用手键“发”一段文字：o 控制划的倍数、点划间隔、字间隔和抖动
function send(text, o) {
  o = o || {}; const u = 1200 / (o.wpm || 20); let t = 1000, s = 7;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 4294967296 - 0.5) * 2 * (o.jitter || 0); };
  const out = []; const dec = new K.KeyDecoder({ wpm: o.decWpm || 18, onChar: c => out.push(c) });
  D.cwUnits(text).forEach((un, i, all) => {
    if (un.ch === ' ') { t += u * ((o.word || 7) - (o.chr || 3)); return; }
    for (let k = 0; k < un.code.length; k++) {
      const len = (un.code[k] === '.' ? 1 : (o.dah || 3)) * u * (1 + rnd());
      dec.down(t); for (let x = t; x < t + len; x += 5) dec.tick(x); t += len; dec.up(t);
      if (k < un.code.length - 1) { const g = (o.intra || 1) * u * (1 + rnd()); for (let x = t; x < t + g; x += 5) dec.tick(x); t += g; }
    }
    if (i < all.length - 1) { const g = (o.chr || 3) * u; for (let x = t; x < t + g; x += 5) dec.tick(x); t += g; }
  });
  for (let x = t; x < t + 20 * u; x += 5) dec.tick(x);
  return { text: out.join('').trim(), st: dec.stats(), dec };
}

let r = send('CQ CQ DE BG1UX K');
check('手键：标准节奏译码正确', r.text === 'CQ CQ DE BG1UX K', r.text);
check('手键：评估实测速度约 20 WPM、点划比约 3', Math.abs(r.st.wpm - 20) < 1.5 && Math.abs(r.st.ratio - 3) < 0.2, r.st.wpm.toFixed(1) + ' ' + r.st.ratio.toFixed(2));
check('手键：标准节奏的建议是“节奏很好”', /节奏很好/.test(r.st.advice), r.st.advice);
r = send('PARIS PARIS PARIS', { wpm: 12, decWpm: 25 });
check('手键：起始速度设得不准（实际 12 WPM，起始按 25）几个字内跟上', /PARIS PARIS$/.test(r.text), r.text);
r = send('THE QUICK BROWN FOX', { dah: 2.2 });
check('手键：划偏短时提示“划偏短”', r.text === 'THE QUICK BROWN FOX' && /划偏短/.test(r.st.advice), r.text + ' | ' + r.st.advice);
r = send('TEST TEST TEST DE BG1UX', { chr: 1.9, word: 7 });
check('手键：字间隔太紧会粘字，并提示“字与字之间太紧”', r.text !== 'TEST TEST TEST DE BG1UX' && /字与字之间太紧/.test(r.st.advice), r.text + ' | ' + r.st.advice);
r = send('CQ CQ DE BG1UX', { jitter: 0.12 });
check('手键：±12% 的手抖仍能译对', r.text === 'CQ CQ DE BG1UX', r.text);
r = send('5NN TU', { intra: 1.9 });
check('手键：点划之间停太久时提示', /点划之间停得太久/.test(r.st.advice), r.st.advice);

// ---- 双桨自动键：给定桨的按放时刻，逐毫秒推进，记录键的通断
function paddle(events, mode, wpm) {
  const keys = []; const k = new K.Iambic({ mode: mode, wpm: wpm || 20, onKey: (d, t) => keys.push([d, t]) });
  const end = Math.max.apply(null, events.map(e => e[0])) + 2000; let ei = 0;
  events.sort((a, b) => a[0] - b[0]);
  for (let t = 0; t <= end; t++) { while (ei < events.length && events[ei][0] <= t) { k.paddle(events[ei][1], events[ei][2], t); ei++; } k.update(t); }
  // 键的通断 → 点划
  const els = []; for (let i = 0; i + 1 < keys.length; i += 2) els.push(Math.round((keys[i + 1][1] - keys[i][1]) / (1200 / (wpm || 20))) === 1 ? '.' : '-');
  return { code: els.join(''), keys };
}
let p = paddle([[0, 'dit', true], [250, 'dit', false]]);
check('双桨：按住点桨 250 ms（20 WPM）发出 3 个点', p.code === '...', p.code);
p = paddle([[0, 'dah', true], [420, 'dah', false]]);
check('双桨：按住划桨 420 ms 发出 2 个划（第 3 个还没开始）', p.code === '--', p.code);
p = paddle([[0, 'dah', true], [30, 'dit', true], [100, 'dah', false], [100, 'dit', false]], 'B');
check('双桨 Iambic B：划的期间挤压后同时松开，补发一个点（-.）', p.code === '-.', p.code);
p = paddle([[0, 'dah', true], [30, 'dit', true], [100, 'dah', false], [100, 'dit', false]], 'A');
check('双桨 Iambic A：同样操作只有划（-）', p.code === '-', p.code);
p = paddle([[0, 'dah', true], [10, 'dit', true], [610, 'dah', false], [610, 'dit', false]], 'A');
check('双桨：一直挤压两个桨，点划交替（-.-.；20 WPM 下第 4 个点在 600 ms 开始）', p.code === '-.-.', p.code);
{
  // 双桨产生的时序直接交给译码器：K（-.-）
  const out = []; const dec = new K.KeyDecoder({ wpm: 20, fixed: true, onChar: c => out.push(c) });
  const k = new K.Iambic({ mode: 'B', wpm: 20, onKey: (d, t) => d ? dec.down(t) : dec.up(t) });
  const ev = [[0, 'dah', true], [10, 'dit', true], [200, 'dit', false], [300, 'dah', false]]; let ei = 0;
  for (let t = 0; t < 2000; t++) { while (ei < ev.length && ev[ei][0] <= t) { k.paddle(ev[ei][1], ev[ei][2], t); ei++; } k.update(t); dec.tick(t); }
  check('双桨 + 译码：挤压发出 K', out.join('').trim() === 'K', JSON.stringify(out.join('')));
}

const pass = results.filter(Boolean).length;
console.log('\n' + pass + ' / ' + results.length + ' 通过');
process.exit(pass === results.length ? 0 : 1);
