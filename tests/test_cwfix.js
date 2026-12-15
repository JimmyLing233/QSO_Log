// CW 智能校正（app/static/cwfix.js）测试：node tests/test_cwfix.js
// 直接按点划 / 间隔长度构造“一个词”，逐条验证规则；最后用真实音频跑两段，确认干净信号一个字都不动
const path = require('path');
require(path.join(__dirname, '..', 'app', 'static', 'dsp.js'));
require(path.join(__dirname, '..', 'app', 'static', 'cwfix.js'));
const D = globalThis.QSODSP, F = globalThis.QSOCWFix;
const results = [];
function check(name, ok, detail) { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); }

const U = 60, P = { u: U, dit: U, cut: 2 * U, bias: 0, t1: 2 * U, t2: 5 * U };
// 按文字生成长度；tweak(i, kind, len) 可改第 i 个元素（点划或间隔）的长度
function pkt(text, tweak, raw) {
  const ev = []; let k = 0;
  const units = D.cwUnits(text);
  units.forEach((u, ui) => {
    if (u.ch === ' ') { ev.push({ m: 0, len: 7 * U, word: true }); return; }
    for (let i = 0; i < u.code.length; i++) {
      if (i) ev.push({ m: 0, len: U });
      ev.push({ m: 1, len: u.code[i] === '.' ? U : 3 * U, q: 1 });
    }
    if (ui < units.length - 1 && units[ui + 1].ch !== ' ') ev.push({ m: 0, len: 3 * U });
  });
  ev.forEach((e, i) => { const v = tweak && tweak(i, e); if (v) { e.len = v; e.word = false; } });   // 改过长度的词间隔留在词里（被当成了字间隔）
  return { raw: raw, ev: ev.filter(e => !e.word), p: P, gapBefore: 7 * U };
}
function fix(text, tweak, raw, opts, before) {
  const f = new F.Fixer(opts || {});
  (before || []).forEach(w => f.word(pkt(w, null, w)));
  return f.word(pkt(text, tweak, raw));
}

// ---- 呼号 DE 呼号粘在一起（发报的人把这里的词间隔发得和字间隔一样短）：重新断开
{
  // 实录的情况：ZL1ALA 和 DE 之间就是普通字间隔（3 个点长），DE 和 BD3OIT 之间 4.5 个点长
  const ev = []; let first = true;
  for (const w of ['ZL1ALA', 'DE', 'BD3OIT']) { const pk = pkt(w); if (!first) ev.push({ m: 0, len: w === 'DE' ? 3 * U : 4.5 * U }); ev.push(...pk.ev); first = false; }
  const f = new F.Fixer({}), r2 = f.word({ raw: 'ZL1ALADEBD3OIT', ev, p: P, gapBefore: 7 * U });
  check('呼号 DE 呼号粘成一个词（ZL1ALADEBD3OIT）：断开成 ZL1ALA DE BD3OIT', r2.changed && r2.out === 'ZL1ALA DE BD3OIT', r2.out);
  const f2 = new F.Fixer({}), ev2 = pkt('BD3DEX').ev, r3 = f2.word({ raw: 'BD3DEX', ev: ev2, p: P, gapBefore: 7 * U });
  check('呼号里正好有 DE（BD3DEX）：不拆', !r3.changed, r3.out);
}
// ---- 不该动的
let r = fix('BEIJING', null, 'BEIJING');
check('原文是常用地名：不动', !r.changed && r.out === 'BEIJING');
r = fix('ZHANG', (i, e) => e.m && i === 0 ? 2 * U : 0, 'ZHANG');   // 第一个划落在分界上
check('词表里没有的名字（ZHANG）、即使点划模棱两可也不动', !r.changed && r.out === 'ZHANG', r.out);
r = fix('HOMEBREWING', (i, e) => e.m && i === 4 ? 1.9 * U : 0, 'HOMEBREWING');
check('练习报文里的生僻词（HOMEBREWING）：不动', !r.changed, r.out);
r = fix('BG7XYZ', null, 'BG7XYZ');
check('格式合法的呼号：不动', !r.changed);
r = fix('599', null, '599');
check('报告 599：不动', !r.changed);
r = fix('TEST', (i, e) => e.m && i === 2 ? 2.1 * U : 0, 'TEST');
check('原文 TEST 合理：不会因为声学上也像 TEXT 之类就改', !r.changed);

// ---- 该改的
// 5NN 的最后一个划被测短（落在分界附近），解码器判成点 → 5NI 不合理，5NN 合理
r = fix('5NN', (i, e) => i === 14 ? 1.8 * U : 0, '5NI');
check('点划模棱两可：5NI → 5NN', r.changed && r.out === '5NN', JSON.stringify(r));
// 两个词之间的间隔偏短，被当成字间隔：CQCQ → CQ CQ（字母一个不变，只是重新断开）
r = fix('CQ CQ', (i, e) => !e.m && e.word ? 4.2 * U : 0, 'CQCQ');
check('词间隔偏短：CQCQ → CQ CQ', r.changed && r.out === 'CQ CQ', JSON.stringify(r));
// 字间隔偏短被当成点划间隔：TU 读成一个字母 '..-'+'-'? 用 QTH：Q T 之间间隔偏短 → 解码器得到无效码 *
r = fix('QTH', (i, e) => i === 7 ? 1.7 * U : 0, 'QT*');
check('有 * 的词：QT* → QTH', r.changed && r.out === 'QTH', JSON.stringify(r));

// ---- 呼号的前后文核对
// 同一个台已经报过两次 BG1UD，这次第一个划被测短 → 解码成 BG1US（也是合法格式），声学上接近已出现两次的 BG1UD
r = fix('BG1UD', (i, e) => i === 32 ? 1.7 * U : 0, 'BG1US', {}, ['BG1UD', 'BG1UD']);
check('本次已出现两次的呼号：BG1US → BG1UD', r.changed && r.out === 'BG1UD', JSON.stringify(r));
r = fix('BG1UD', (i, e) => i === 32 ? 1.7 * U : 0, 'BG1US', {}, ['BG1UD']);
check('只出现过一次：不改（可能真是另一个台）', !r.changed, JSON.stringify(r));
r = fix('BG1UD', (i, e) => i === 32 ? 1.7 * U : 0, 'BG1US', { calls: ['BG1UD'] });
check('自己的呼号：BG1US → BG1UD', r.changed && r.out === 'BG1UD', JSON.stringify(r));
r = fix('BG1US', null, 'BG1US', { calls: ['BG1UD'] });
check('点划清清楚楚的 BG1US：即使自己是 BG1UD 也不改', !r.changed, JSON.stringify(r));

// ---- 噪声拼出来的乱码不会被“改成”像呼号的东西
r = fix('TUYINN', (i, e) => e.m ? e.len * (i % 3 ? 1.35 : 0.75) : 0, 'TUYINN');
check('乱码不会被改成只是格式像呼号的词', !r.changed || !F.CALL_RE.test(r.out), JSON.stringify(r));

// ---- 被拆开的词：C Q → CQ（前一个词只有一个字母）
{
  const f = new F.Fixer();
  const a = pkt('C', null, 'C'), b = pkt('Q', null, 'Q'); b.gapBefore = 4.8 * U;
  f.word(a); r = f.word(b);
  check('字间隔偏长、一个词被拆开：C Q → CQ', r.mergePrev === 1 && r.out === 'CQ', JSON.stringify(r));
}

// ---- 真实音频：干净信号一个字都不改；节奏乱的手键能改对一部分
function audio(text, o, seed, fixOn) {
  const e = D.encodeCW(text, { fs: 8000, wpm: o.wpm || 20, hz: 700, level: 0.4, jitter: o.jitter || 0, seed: seed, leadMs: 1500, tailMs: 1500 });
  let s = seed; const g = () => { s = (s * 1664525 + 1013904223) >>> 0; const u = (s + 0.5) / 4294967296; s = (s * 1664525 + 1013904223) >>> 0; return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * (s + 0.5) / 4294967296); };
  const x = e.samples.map(v => v + (o.noise || 0.05) * g());
  const f = new F.Fixer(), words = [];
  const dec = new D.CWDecoder(8000, { onChar: () => {}, onWord: pk => { const w = f.word(pk); for (let k = 0; k < (w.mergePrev || 0); k++) words.pop(); words.push(w); } });
  for (let i = 0; i < x.length; i += 512) dec.push(x.subarray(i, i + 512));
  dec.finish();
  return { raw: words.map(w => w.raw).join(' '), out: words.map(w => w.out).join(' '), changed: words.filter(w => w.changed).length };
}
const T1 = 'CQ CQ DE BG1UX BG1UX K', T2 = 'BG1UX DE JA1ABC TNX FER CALL UR RST 599 NAME HIRO QTH OSAKA HW CPY KN';
let a = audio(T1, {}, 11), b = audio(T2, { wpm: 25 }, 12);
check('干净信号：原文正确，校正一个字都不改（1）', a.raw === T1 && a.changed === 0 && a.out === T1, a.out);
check('干净信号：原文正确，校正一个字都不改（2）', b.raw === T2 && b.changed === 0 && b.out === T2, b.out);

const pass = results.filter(Boolean).length;
console.log('\n' + pass + ' / ' + results.length + ' 通过');
process.exit(pass === results.length ? 0 : 1);
