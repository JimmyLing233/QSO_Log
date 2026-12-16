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

// ================= 词典、按上下文纠错、无报头提示（P2–P4）
const fs = require('fs');
const PYD = JSON.parse(fs.readFileSync(S('cw_py.json'), 'utf8')), WBD = JSON.parse(fs.readFileSync(S('cw_wb.json'), 'utf8')), CTCD = JSON.parse(fs.readFileSync(S('cw_ctc.json'), 'utf8'));
function runD(txt, o, mode) {
  const lang = new L.Lang({ mode: mode || 'auto' });
  lang.setDict('py', PYD); lang.setDict('wb', WBD); lang.setDict('ctc', CTCD);
  const view = new V.View(new F.Fixer({}), lang);
  const dec = new D.CWDecoder(8000, { onChar: c => view.onChar(c), onRewrite: (t, st, rw) => view.onRewrite(t, rw), onWord: pk => view.onWord(pk) });
  const x = sig(txt, o || {});
  for (let i = 0; i < x.length; i += 512) dec.push(x.subarray(i, i + 512));
  dec.finish();
  const t = lang.text().split('\n');
  return { tr: t[0], hz: (t[1] || '').replace(/ \| /g, '|'), html: lang.html(), lang, raw: view.text };
}
check('词典：拼音 1218 种声调组合、常用词 3 万以上', Object.keys(PYD.w).length > 20000 && Object.keys(PYD.c).length > 380);
{
  const r = runD('<CH> = NI3 HAO3 HEN3 GAO1 XING4 HE2 NI3 TONG1 LIAN2 <AR>', { wpm: 20 });
  check('转汉字：你好很高兴和你通联', r.hz === '你好很高兴和你通联', r.hz);
  const r2 = runD(EX1, { wpm: 20 });
  check('转汉字：规范例 1“急需生石灰（1000KG）龙胆紫（100）瓶”，括号处断开', r2.hz.indexOf('急需生石灰|') === 0 && r2.hz.split('|').length === 3, r2.hz);
}
{
  const a = runD('<CH> = JIAN4 <AR>', { wpm: 20 }), b = runD('<CH> = JIAN4 / V KANG1 / <AR>', { wpm: 20 });
  check('示例词：jiàn 单独是“见”，带“v kang1”就是“健”', a.hz === '见' && b.hz === '健', [a.hz, b.hz]);
}
{
  const r = runD('<CH> = XIN4 HAO4 HEN3 HAI3 III R PSE RPT XIN4 HAO4 HEN3 HAO3 <AR>', { wpm: 20 });
  check('核对：两遍不一致，按更通顺的一遍（信号很好）', r.hz === '信号很好|信号很好', r.hz);
  check('核对：不一致的音节标出来', r.html.indexOf('cw-l-diff') >= 0);
}
{
  const r = runD('<CH> = ZHONG1 GUO2 <AR>', { wpm: 20 });
  check('needs：有词典后不再要', r.lang.needs().length === 0);
  const l2 = new L.Lang({ mode: 'py' });
  check('needs：拼音状态缺拼音词典', l2.needs().join() === 'py');
}
// 合成“手键”：每个点划、间隔长度随机抖动，比较纠错开 / 关（同一组随机数）
function wordEv(word, dit, jit, rnd2) {
  const g = () => { let u = 0; while (!u) u = rnd2(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd2()); };
  const J = k => Math.max(0.25 * dit, k * dit * (1 + jit * g())), ev = [];
  D.cwUnits(word).forEach(x => { if (x.ch === ' ') return; if (ev.length) ev.push({ m: 0, len: J(3) }); x.code.split('').forEach((c, j) => { if (j) ev.push({ m: 0, len: J(1) }); ev.push({ m: 1, len: J(c === '.' ? 1 : 3), q: 1 }); }); });
  return { raw: word, ev, p: { cut: 2 * dit, t1: 2 * dit, t2: 5 * dit } };
}
function jitRun(text, mode, fix, seed, jit) {
  let s2 = seed; const r2 = () => { s2 = (s2 * 1664525 + 1013904223) >>> 0; return s2 / 4294967296; };
  const lang = new L.Lang({ mode, fix }); lang.setDict('py', PYD); lang.setDict('wb', WBD); lang.setDict('ctc', CTCD);
  let end = 0; text.split(' ').forEach(w => { end += w.length + 1; lang.onWord(wordEv(w, 60, jit, r2), end); });
  return lang;
}
function acc(a, b) { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i].concat(Array(n).fill(0))); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return 1 - d[m][n] / m; }
{
  const ZH = '<CH> = NI3 HAO3 HEN3 GAO1 XING4 HE2 NI3 TONG1 LIAN2 WO3 DE MING2ZI4 JIAO4 ZHANG1 WEI3 XIN4 HAO4 YOU3 SHUAI1 LUO4 QING3 MAN4 FA1 XIE4XIE4 ZAI4 JIAN4 <AR>';
  const want = '你好很高兴和你通联我的名字叫张伟信号有衰落请慢发谢谢再见';
  let a0 = 0, a1 = 0;
  for (let k = 0; k < 8; k++) { a0 += acc(want, (jitRun(ZH, 'auto', false, 100 + k, 0.15).text().split('\n')[1] || '').replace(/[ |]/g, '')); a1 += acc(want, (jitRun(ZH, 'auto', true, 100 + k, 0.15).text().split('\n')[1] || '').replace(/[ |]/g, '')); }
  check(`手键抖动 15%：汉字准确率纠错后不降（${(a0 / 8 * 100).toFixed(0)}% → ${(a1 / 8 * 100).toFixed(0)}%）`, a1 >= a0);
  const JA = '<DO> コチラハ スズキ デス シグナルハ ツヨイ デス マタ オネガイシマス <SN>', wj = 'コチラハスズキデスシグナルハツヨイデスマタオネガイシマス';
  let b0 = 0, b1 = 0;
  for (let k = 0; k < 8; k++) { const g = l => l.items.map(it => it.parts.filter(p => p.k === 'wb').map(p => p.t).join('')).join(''); b0 += acc(wj, g(jitRun(JA, 'auto', false, 200 + k, 0.2))); b1 += acc(wj, g(jitRun(JA, 'auto', true, 200 + k, 0.2))); }
  check(`手键抖动 20%：和文准确率纠错后不降（${(b0 / 8 * 100).toFixed(0)}% → ${(b1 / 8 * 100).toFixed(0)}%）`, b1 >= b0);
  const CT = '0022 0948 5478 7193 7022 1129 6079 0491', wc = '中国无线电';
  let c0 = 0, c1 = 0;
  for (let k = 0; k < 8; k++) { c0 += acc(wc, jitRun(CT, 'ctc', false, 300 + k, 0.15).text().replace(/\s/g, '').slice(0, 5)); c1 += acc(wc, jitRun(CT, 'ctc', true, 300 + k, 0.15).text().replace(/\s/g, '').slice(0, 5)); }
  check(`手键抖动 15%：电码准确率纠错后不降（${(c0 / 8 * 100).toFixed(0)}% → ${(c1 / 8 * 100).toFixed(0)}%）`, c1 >= c0);
}
// 无报头提示（真实音频走解码器）
{
  const r = runD('NI3 HAO3 HEN3 GAO1 XING4 HE2 NI3 TONG1 LIAN2 WO3 JIAO4 LI3 MING2', { wpm: 20 });
  check('无报头：拼音出提示', r.lang.hint && r.lang.hint.kind === 'py', r.lang.hint);
  check('无报头：提示前不出译文', !r.lang.has());
  r.lang.acceptHint();
  const t = r.lang.text().split('\n');
  check('采纳提示：从疑似开始处按拼音显示并转汉字', t[0].indexOf('拼音（无报头）') >= 0 && (t[1] || '').replace(/ \| /g, '').indexOf('你好很高兴') === 0, t);
  const w = runD('CQ DE JA1XYZ コチラハ ヤマダ デス シグナルハ ツヨイ デス K', { wpm: 18 });
  check('无报头：和文出提示', w.lang.hint && w.lang.hint.kind === 'wb', w.lang.hint);
  w.lang.acceptHint();
  check('采纳和文提示：转成假名', w.lang.text().replace(/\s/g, '').indexOf('コチラハヤマダデス') >= 0, w.lang.text());
  const c = runD('0022 0948 5478 7193 7022', { wpm: 18 });
  check('无报头：四位电码出提示', c.lang.hint && c.lang.hint.kind === 'ctc', c.lang.hint);
  const n = runD('CH NI3 HAO3 HEN3 GAO1 XING4 HE2 NI3 TONG1 LIAN2', { wpm: 20 }, 'en');
  check('手动“只看英文”：不出提示也不出译文', !n.lang.hint && !n.lang.has());
  const d = runD('NI3 HAO3 HEN3 GAO1 XING4 HE2 NI3 TONG1 LIAN2 WO3', { wpm: 20 });
  d.lang.dismissHint();
  check('点“不是”后提示消失', !d.lang.hint);
}
// 发报：汉字转拼音报文（规范例 1 原文）
{
  const P = new L.PyDict(PYD);
  const t = P.toPinyin('急需生石灰1000KG，龙胆紫100瓶');
  check('发报：汉字转拼音报文与规范例 1 一致', t === '<CH> = JI2 XU1 SHENG1 SHI2 HUI1 )1000KG) LONG2 DAN3 ZI3 )100) PING2 <AR>', t);
  const t2 = P.toPinyin('我的名字。谢谢');
  check('发报：轻声（的）不写数字、句号处用 =', /^<CH> = WO3 DE MING2 ZI4? = XIE4 XIE4? <AR>$/.test(t2), t2);
  const r = runD(t, { wpm: 20 });
  check('发报 → 收报一圈：汉字还原', r.hz.replace(/\|/g, '').indexOf('急需生石灰') === 0, r.hz);
}
// 英文语料：一个提示都不能出（含中国台拼音名字、地名、呼号、比赛交换）
{
  let s3 = 77; const r3 = () => { s3 = (s3 * 1664525 + 1013904223) >>> 0; return s3 / 4294967296; }, pick = a => a[Math.floor(r3() * a.length)];
  const NAMES = ['LI', 'WANG', 'ZHANG WEI', 'XIAOMING', 'LIU', 'CHEN', 'XIAO LI', 'QIANG', 'JOHN', 'TARO', 'HANS'], QTH = ['BEIJING', 'SHANGHAI', 'CHENGDU', 'XIAN', 'HANGZHOU', 'TOKYO', 'TEXAS'];
  const call = () => pick(['BG', 'BH', 'BD', 'JA', 'DL', 'K', 'W']) + Math.floor(r3() * 10) + pick(['ABC', 'XYZ', 'LI', 'ZH', 'XU']);
  const T = [() => `CQ CQ DE ${call()} ${call()} K`, () => `${call()} DE ${call()} GM TNX FER CALL UR RST 5NN NAME ${pick(NAMES)} QTH ${pick(QTH)} HW? AR KN`,
    () => `R TNX ${pick(NAMES)} RIG IC7300 ANT YAGI WX SUNNY TEMP ${Math.floor(r3() * 30)}C`, () => `${call()} 599 ${String(Math.floor(r3() * 9999)).padStart(4, '0')} TU`,
    () => `TO DO LIST HW CPY? = TNX FER QSO 73 TU`, () => `MY NAME IS ${pick(NAMES)} AND I LIVE NEAR ${pick(QTH)}`];
  let hints = 0, words = 0;
  for (let q = 0; q < 60; q++) {
    const lang = new L.Lang({}); let s2 = q + 1; const r2 = () => { s2 = (s2 * 1664525 + 1013904223) >>> 0; return s2 / 4294967296; };
    Array.from({ length: 6 }, () => pick(T)()).join(' ').split(/\s+/).forEach((w, i) => { const h0 = lang.hint; lang.onWord(wordEv(w, 60, 0.15, r2), i * 6 + 6); words++; if (lang.hint && !h0) hints++; });
  }
  check(`英文语料 ${words} 词（约 ${(words / 1200).toFixed(1)} 小时）：误提示 0 次`, hints === 0, hints);
}

// ---- 发送：报头和假名能发出去
{
  const u = D.cwUnits('<CH> = JI2 <AR> <DO> ガッコウ <SN>').map(x => x.ch).join('');
  check('发送：<CH> <DO> 报头、假名拆浊点', u === '<CH> = JI2 <AR> <DO> カ゛ツコウ <SN>', u);
}

// ---- 港澳台繁体电码本、繁体显示
{
  const CTT = JSON.parse(fs.readFileSync(S('cw_ctct.json'), 'utf8')), HANT = JSON.parse(fs.readFileSync(S('cw_hant.json'), 'utf8'));
  const rev = {}; Object.keys(CTT).forEach(k => { if (/^\d{4}$/.test(k) && !rev[CTT[k]]) rev[CTT[k]] = k; });
  const word = '香港無線電通聯', codes = [...word].map(c => rev[c]);
  check('繁体电码本：常用繁体字都有电码（' + codes.join(' ') + '）', codes.every(Boolean), codes);
  check('繁体电码本：与大陆电码本同码的字对得上（0022 中、0948 國 / 国）', CTT['0022'] === '中' && CTT['0948'] === '國' && CTCD['0948'] === '国');
  const diff = Object.keys(CTT).filter(k => /^\d{4}$/.test(k) && CTCD[k] && CTCD[k] !== CTT[k] && (CTT._s[CTT[k]] || CTT[k]) !== CTCD[k]).length;
  check('两本电码本确有不同的码（' + diff + ' 组），需要分开', diff > 100);
  const mk = (book, script) => { const l = new L.Lang({ mode: 'ctc', book, script }); l.setDict('py', PYD); l.setDict('ctc', CTCD); l.setDict('ctct', CTT); l.setDict('hant', HANT); return l; };
  const lt = mk('tw', 'hant'); let end = 0;
  codes.forEach(c => { end += 5; lt.onWord(wordEv(c, 60, 0, () => 0.5), end); });
  check('按繁体电码本解出：' + lt.text().replace(/\s/g, ''), lt.text().replace(/\s/g, '') === word, lt.text());
  check('缺词典时要的是繁体电码本', new L.Lang({ mode: 'ctc', book: 'tw' }).needs().indexOf('ctct') >= 0 && new L.Lang({ mode: 'ctc' }).needs().indexOf('ctc') >= 0);
  const lc = mk('cn', 'hans'); end = 0;
  codes.forEach(c => { end += 5; lc.onWord(wordEv(c, 60, 0, () => 0.5), end); });
  check('同样的码按大陆电码本解：结果不同（说明选对电码本要紧）', lc.text().replace(/\s/g, '') !== word, lc.text());
  // 繁体抖动：按搭配挑字照样能用（搭配查简体词典）
  let t0 = 0, t1 = 0;
  for (let k = 0; k < 8; k++) {
    for (const fix of [false, true]) {
      let s2 = 400 + k; const r2 = () => { s2 = (s2 * 1664525 + 1013904223) >>> 0; return s2 / 4294967296; };   // 两种情况用同样的抖动
      const l = new L.Lang({ mode: 'ctc', fix, book: 'tw' }); l.setDict('py', PYD); l.setDict('ctct', CTT); let e = 0;
      codes.forEach(c => { e += 5; l.onWord(wordEv(c, 60, 0.2, r2), e); });
      const a = acc(word, l.text().replace(/\s/g, '').slice(0, word.length)); if (fix) t1 += a; else t0 += a;
    }
  }
  check(`繁体电码，手键抖动 20%：纠错后不降（${(t0 / 8 * 100).toFixed(0)}% → ${(t1 / 8 * 100).toFixed(0)}%）`, t1 >= t0);
  // 拼音报文转出的汉字：繁体界面显示繁体
  const ZH = '<CH> = XIN4 HAO4 HEN3 HAO3 XIE4XIE4 ZAI4 JIAN4 <AR>';
  const run2 = script => { const l = new L.Lang({ mode: 'auto', script }); l.setDict('py', PYD); l.setDict('hant', HANT); let e = 0; ZH.split(' ').forEach(w => { e += w.length + 1; l.onWord(wordEv(w, 60, 0, () => 0.5), e); }); return (l.text().split('\n')[1] || '').replace(/[ |]/g, ''); };
  check('拼音转汉字：简体 ' + run2('hans'), run2('hans') === '信号很好谢谢再见', run2('hans'));
  check('拼音转汉字：繁体 ' + run2('hant'), run2('hant') === '信號很好謝謝再見', run2('hant'));
  // 发报：繁体输入也能转拼音报文
  const P = new L.PyDict(PYD);
  check('繁体输入先换简体再转拼音', P.toPinyin(L.toSimp('信號很好', HANT)) === P.toPinyin('信号很好') && L.toSimp('香港無線電', HANT) === '香港无线电', L.toSimp('信號很好', HANT));
}

// ================= 问题报告回归
// 解码器重断开头（摸清速度后重新断字）时，语言层按点划长短自己断出的译文不能被清掉；Farnsworth 开头的字间隔被当成词间隔也要合回来
function runH(txt, o, mode) {
  const lang = new L.Lang({ mode: mode || 'auto' });
  lang.setDict('py', PYD); lang.setDict('wb', WBD); lang.setDict('ctc', CTCD);
  const view = new V.View(new F.Fixer({}), lang);
  const dec = new D.CWDecoder(8000, Object.assign({ onChar: c => view.onChar(c), onRewrite: (t, st, rw) => view.onRewrite(t, rw), onWord: pk => view.onWord(pk) }, o.hz ? { hz: o.hz } : {}));
  const x = sig(txt, o);
  for (let i = 0; i < x.length; i += 512) dec.push(x.subarray(i, i + 512));
  dec.finish();
  const t = lang.text().split('\n');
  return { tr: t[0], hz: (t[1] || '').replace(/ \| /g, ''), lang, raw: view.text };
}
for (const w of [15, 20, 25]) { const r = runH('<DO> コチラハ ヤマダ デス <SN>', { wpm: w }); check(`纯和文（${w} WPM，开头会被重断）：译文还在`, r.tr.replace(/\s/g, '').indexOf('コチラハヤマダデス') >= 0, r.tr); }
for (const [w, e] of [[18, 8], [20, 10], [25, 12]]) { const r = runH('<CH> = NI3 HAO3 HEN3 GAO1 XING4 <AR>', { wpm: w, eff: e }); check(`拼音 Farnsworth ${w}/${e}：重断后照样转出“你好很高兴”`, r.hz === '你好很高兴', r.tr + ' / ' + r.hz); }
// 固定音调：开头那组 ----（<CH>）不能少一划
for (const w of [18, 22, 25, 30]) { const r = runH('<CH> = NI3 HAO3 HEN3 GAO1 XING4 <AR>', { wpm: w, hz: 700 }); check(`固定 700 Hz、${w} WPM：认出 <CH> 报头`, r.hz === '你好很高兴', r.raw.trim().slice(0, 30) + ' / ' + r.hz); }
// 声调：字典里不标声调的轻声字（吗、啦）不能顶替明写了 1–4 声的音节
{
  const P = new L.Lang({ mode: 'py' }); P.setDict('py', PYD); const dict = P.dict.py;
  const cv = t => dict.convert(t.split(' ').map(w => L.splitPinyin(w)[0])).out.map(o => o.w).join('');
  for (const [t, want] of [['BA1', '八'], ['MA1', '妈'], ['LA1', '拉'], ['MA3', '马'], ['NI3 HAO3 MA', '你好吗'], ['XIE4 XIE', '谢谢']]) check(`声调：${t} → ${want}`, cv(t) === want, cv(t));
}
// 无报头提示：比赛序号、日期时间、气压这类四位数字不是电码；A1 E2 这种不是拼音
for (const t of ['TU 5NN 0012 0013 0014 0015', 'QTC 1216 0930 1013 2024 K', 'WX 1013 1012 1011 1010 HPA', 'A1 E2 I3 O4 U5 K']) {
  const r = runH(t, { wpm: 20 }); check(`不误报：「${t}」`, !r.lang.hint, r.lang.hint);
}

console.log(`\n${pass} / ${pass + fail} 通过`);
process.exit(fail ? 1 : 0);
