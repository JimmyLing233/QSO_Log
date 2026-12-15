// CW 语言层（app/static/cwlang.js）：中文拼音报文、日文和文、四位电码的译文行。
// 用内置编码器发报 → 解码器 → cwview（带语言层）走一遍；英文报文不能出任何译文。用法：node tests/test_cwlang.js
'use strict';
const path = require('path');
const S = p => path.join(__dirname, '..', 'app', 'static', p);
require(S('dsp.js')); require(S('cwfix.js')); require(S('cwview.js')); require(S('cwlang.js'));
const D = globalThis.QSODSP, F = globalThis.QSOCWFix, V = globalThis.QSOCWView, L = globalThis.QSOCWLang;
let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) pass++; else fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : '  ' + JSON.stringify(detail))); }

let sd = 11; const rnd = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
function sig(txt, o) {
  const x = D.encodeCW(txt, Object.assign({ fs: 8000, hz: 700, level: 0.4, leadMs: 1500, tailMs: 2500 }, o)).samples;
  if (o && o.noise) for (let i = 0; i < x.length; i++) x[i] += (rnd() - 0.5) * o.noise;
  return x;
}
function run(txt, o, mode, ctc) {
  const lang = new L.Lang({ mode: mode || 'auto', ctc: ctc || null });
  const view = new V.View(new F.Fixer({}), lang);
  const dec = new D.CWDecoder(8000, Object.assign({
    onChar: c => view.onChar(c), onRewrite: (t, st, rw) => view.onRewrite(t, rw), onWord: pk => view.onWord(pk) }, o && o.hz0 ? { hz: o.hz0 } : {}));
  const x = sig(txt, o || {});
  for (let i = 0; i < x.length; i += 512) dec.push(x.subarray(i, i + 512));
  dec.finish();
  return { raw: view.text.replace(/\s+/g, ' ').trim(), tr: lang.text(), html: lang.html(), has: lang.has(), lang };
}

// ---- 纯文本部分
check('声调：ji2 → jí', L.toneMark('ji', 2) === 'jí');
check('声调：lv4 → lǜ', L.toneMark('lv', 4) === 'lǜ');
check('声调：gou3 → gǒu（ou 标 o）', L.toneMark('gou', 3) === 'gǒu');
check('声调：hui1 → huī（标最后一个元音）', L.toneMark('hui', 1) === 'huī');
check('声调：liu2 → liú', L.toneMark('liu', 2) === 'liú');
const sp = L.splitPinyin('XIAN1');
check('切音节：xian1 是一个音节', sp && sp.length === 1 && sp[0].s === 'xian' && sp[0].t === 1, sp);
const sp2 = L.splitPinyin("XI'AN1");
check("切音节：xi'an1 是两个", sp2 && sp2.length === 2, sp2);
const sp3 = L.splitPinyin('LONG2DAN3ZI3');
check('切音节：long2dan3zi3', sp3 && sp3.map(x => x.s + x.t).join(' ') === 'long2 dan3 zi3', sp3);
check('切音节：U: 写法当 ü', (L.splitPinyin('NU:3') || [])[0].s === 'nv');
check('非法音节切不开', L.splitPinyin('QSL') === null && L.splitPinyin('XYZ') === null);
const bad = L.splitPinyin('BIANG2');
check('没有的音节：biang 切不开或分成合法音节', bad === null || bad.every(x => L.PY[x.s]));
const t5 = L.splitPinyin('MA5');
check('5 当轻声', t5 && t5[0].t === 0 && t5[0].ok);
check('浊点并到假名上：カ゛→ガ、ハ゜→パ、ウ゛→ヴ', L.kanaJoin('カ゛ハ゜ウ゛') === 'ガパヴ');

// ---- 规范里的例子：发报 → 解码 → 译文（15 / 25 WPM）
const EX1 = 'UR RST 547 QSB HR QRS NW <CH> = JI2 XU1 SHENG1 SHI2 HUI1 (1000KG) LONG2 DAN3 ZI3 (100) PING2 <AR> HW? KN';
for (const w of [15, 25]) {
  const r = run(EX1, { wpm: w });
  check(`例 1（${w} WPM）：拼音带调号`, r.tr.indexOf('jí xū shēng shí huī') >= 0, r.tr);
  check(`例 1（${w} WPM）：括号里原样`, r.tr.indexOf('（ 1000KG ）') >= 0 && r.tr.indexOf('（ 100 ）') >= 0, r.tr);
  check(`例 1（${w} WPM）：AR 之后回到英文，HW? KN 不进译文`, /lóng dǎn zǐ .*píng 【AR】$/.test(r.tr), r.tr);
  check(`例 1（${w} WPM）：原文行和以前一样（英文解码不变）`, r.raw.indexOf('UR RST 547 QSB HR QRS NW') === 0, r.raw);
}
// 按规范左右括号都发 —·——·—；加噪声
{
  const r = run('<CH> = JI2 XU1 )1000KG) LONG2 DAN3 ZI3 <AR>', { wpm: 20 });
  check('括号都发 —·——·—：开合配对', r.tr.indexOf('（ 1000KG ） lóng') >= 0, r.tr);
  const r2 = run(EX1, { wpm: 20, noise: 0.15 });
  check('例 1 加噪声：拼音照样带调号', r2.tr.indexOf('jí xū shēng shí huī') >= 0 && r2.tr.indexOf('píng') >= 0, r2.tr);
}
// 例 2：斜线里的示例词，v 代表本字；// 是斜线本身
{
  const r = run('<CH> = LIAN2 / V XI2 / YAO4 / ZHONG4 V / KU4 // 5 <AR>', { wpm: 18 });
  check('例 2：示例词放在〔例：〕里，v 显示为～', r.tr.indexOf('〔例： ～ xí 〕') >= 0, r.tr);
  check('例 2：// 是斜线本身', r.tr.indexOf('kù / 5') >= 0, r.tr);
}
// 例 3：停顿 + 核对（R PSE RPT 原样，不当拼音错）
{
  const r = run('<CH> = LONG2 DAN3 ZI3 III R PSE RPT LONG DAN ZI <KN>', { wpm: 20 });
  check('例 3：停顿符号', r.tr.indexOf('‖') >= 0, r.tr);
  check('例 3：核对段 R PSE RPT 原样、long dan zi 无调', r.tr.indexOf('R PSE RPT long dan zi') >= 0 && r.html.indexOf('cw-l-bad') < 0, r.tr);
}
// 写错的音节、声调不存在：标出来
{
  const r = run('<CH> = SHEMG1 BA5 <AR>', { wpm: 20 });
  check('不合法的音节标红', r.html.indexOf('cw-l-bad') >= 0 && r.tr.indexOf('shemg1') >= 0, r.tr);
}
// 文字写的 CH（C、H 两个字母）也认
{ const r = run('CH = NI3 HAO3 AR', { wpm: 20 }); check('字母 CH + = 也进入拼音', r.tr.indexOf('nǐ hǎo') >= 0, r.tr); }
// 只有 CH、后面没有 = ：不切换
{ const r = run('CH NI HAO K', { wpm: 20 }); check('CH 后面没有 =：不出译文', !r.has, r.tr); }

// ---- 和文
for (const w of [15, 22]) {
  const r = run('CQ DE JA1XYZ <DO> コチラハ ヤマダ デス <SN> K', { wpm: w });
  check(`和文（${w} WPM）：DO … SN 之间转成假名`, r.tr.indexOf('コチラハヤマダデス') >= 0 || r.tr.replace(/ /g, '').indexOf('コチラハヤマダデス') >= 0, r.tr);
  check(`和文（${w} WPM）：SN 之后回英文`, /【SN】$/.test(r.tr), r.tr);
}
{ const r = run('ホレ アリガトウ ラタ', { wpm: 18 }, 'wb'); check('手动和文：ア リ ガ ト ウ', r.tr.replace(/\s/g, '').indexOf('アリガトウ') >= 0, r.tr); }

// ---- 四位电码
{
  const ctc = { '0022': '中', '0948': '国', '5478': '无', '7193': '线', '7022': '电' };
  const r = run('0022 0948 5478 7193 7022', { wpm: 18 }, 'ctc', ctc);
  check('四位电码转汉字', r.tr === '中国无线电', r.tr);
  const r2 = run('0022 9999', { wpm: 18 }, 'ctc', ctc);
  check('电码本里没有的组：原样标出', r2.tr.indexOf('中') >= 0 && r2.html.indexOf('cw-l-bad') >= 0, r2.tr);
}

// ---- 英文通联：自动模式下一个译文都不能出（含 DO、TO、J 这类容易和报头混的字）
for (const [t, w] of [['CQ CQ DE BG1UX BG1UX K', 20], ['TO DO LIST HW CPY? = TNX FER QSO 73 TU', 18], ['MM TTTT OT J 5NN TU', 25], ['UR RST 599 = NAME HR OP = QTH BEIJING', 15]]) {
  const r = run(t, { wpm: w });
  check(`英文 ${w} WPM「${t.slice(0, 18)}…」：没有译文`, !r.has, r.tr);
}
// 手动“英文”：任何报头都不切换
{ const r = run('<CH> = NI3 HAO3 <AR>', { wpm: 20 }, 'en'); check('手动英文：报头也不切换', !r.has, r.tr); }

// ---- 解码器改写（开头重断）时译文跟着退回，不残留
{
  const lang = new L.Lang({});
  lang.onWord({ raw: 'X', ev: [], p: null }, 5);
  lang.st.cur = 'py';
  lang.items.push({ end: 12, before: { cur: 'en', pend: 0, pendDo: 0, paren: false, note: false }, parts: [{ k: 'py', t: 'nǐ' }], cur: 'py' });
  lang.cut(8);
  check('改写：之后的译文作废、状态退回', lang.items.length === 1 && lang.st.cur === 'en');
}

// ---- 发送：报头和假名能发出去
{
  const u = D.cwUnits('<CH> = JI2 <AR> <DO> ガッコウ <SN>').map(x => x.ch).join('');
  check('发送：<CH> <DO> 报头、假名拆浊点', u === '<CH> = JI2 <AR> <DO> カ゛ツコウ <SN>', u);
}

console.log(`\n${pass} / ${pass + fail} 通过`);
process.exit(fail ? 1 : 0);
