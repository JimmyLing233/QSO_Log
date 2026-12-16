// 界面多语言：翻译资源是否齐全、一致，用语是否符合各地规范。用法：node tests/test_i18n.js
// 检查的是 docs/tools/i18n_build.py、i18n_places.py 生成到 app/static 的文件；改了界面文字后先运行
//   node docs/tools/i18n_extract.js && python3 docs/tools/i18n_build.py
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), STATIC = path.join(ROOT, 'app', 'static'), DOC = path.join(ROOT, 'docs', 'i18n');
const I = require(path.join(STATIC, 'i18n.js'));
const { collect } = require(path.join(ROOT, 'docs', 'tools', 'i18n_extract.js'));
let pass = 0, fail = 0;
function ok(c, name, detail) { if (c) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 600)); } }
const load = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const cat = id => { const d = load(path.join(STATIC, 'i18n-' + id + '.json')); delete d._locale; delete d._note; return d; };
const forms = v => (v && typeof v === 'object' ? Object.values(v) : [v]);

// ---- 原文表与代码一致
const live = collect(), saved = load(path.join(DOC, 'source.json'));
const liveKeys = Object.keys(live).sort(), savedKeys = Object.keys(saved).sort();
ok(JSON.stringify(liveKeys) === JSON.stringify(savedKeys), 'docs/i18n/source.json 与代码里的 _() 一致（改了文字请重新运行 i18n_extract.js）',
  { added: liveKeys.filter(k => !saved[k]).slice(0, 5), removed: savedKeys.filter(k => !live[k]).slice(0, 5) });
const KEYS = savedKeys;

// ---- 每种全量语言都齐全，译文非空
const FULL = { 'zh-Hant-TW': cat('zh-Hant-TW'), en: cat('en'), ja: cat('ja') };
const HK = cat('zh-Hant-HK'), GB = cat('en-GB');
for (const id of Object.keys(FULL)) {
  const c = FULL[id], miss = KEYS.filter(k => c[k] == null), empty = KEYS.filter(k => c[k] != null && forms(c[k]).some(x => typeof x !== 'string' || (!x.trim() && k.trim() && k === k.trim())));
  // ↑ 拼接用的片段（前后带空格）在某些语言里可以译成空串，语序由前后片段承担
  ok(!miss.length, id + '：每条原文都有译文', miss.slice(0, 8));
  ok(!empty.length, id + '：译文没有空串', empty.slice(0, 8));
  const extra = Object.keys(c).filter(k => !saved[k]);
  ok(!extra.length, id + '：没有多余的旧条目', extra.slice(0, 5));
}
ok(Object.keys(HK).every(k => saved[k]) && Object.keys(GB).every(k => saved[k]), '差异层（zh-Hant-HK、en-GB）的键都在原文表里');

// ---- 占位符、HTML 标签、属性与引号和原文一致
const ph = s => (String(s).match(/\{\w+\}/g) || []).sort().join(' ');
const tags = s => (String(s).match(/<\/?[a-zA-Z][\w-]*/g) || []).join(' ');
const attrs = s => (String(s).match(/\s[\w-]+="/g) || []).sort().join(' ');
const qcount = s => [(String(s).match(/"/g) || []).length, (String(s).match(/</g) || []).length, (String(s).match(/>/g) || []).length].join(',');
for (const [id, c] of Object.entries(Object.assign({}, FULL, { 'zh-Hant-HK': HK, 'en-GB': GB }))) {
  const bad = { ph: [], tag: [], attr: [], q: [] };
  for (const k of Object.keys(c)) for (const v of forms(c[k])) {
    if (ph(v) !== ph(k)) bad.ph.push([k, v]);
    if (tags(v) !== tags(k)) bad.tag.push([k, v]);
    if (attrs(v) !== attrs(k)) bad.attr.push([k, v]);
    if (qcount(v) !== qcount(k)) bad.q.push([k, v]);
  }
  ok(!bad.ph.length, id + '：占位符 {…} 与原文一致', bad.ph.slice(0, 3));
  ok(!bad.tag.length, id + '：HTML 标签顺序与原文一致', bad.tag.slice(0, 3));
  ok(!bad.attr.length, id + '：HTML 属性与原文一致', bad.attr.slice(0, 3));
  ok(!bad.q.length, id + '：引号与尖括号个数与原文一致', bad.q.slice(0, 3));
}
// class / data-* 等属性值原样保留（只有 title、aria-label、placeholder、alt 的值可以翻译）
{
  const fixedAttrs = s => (String(s).match(/\s(?:class|data-[\w-]+|id|type|name|role|href|value|for|inputmode|maxlength|min|max|step|accept|rel|target|viewBox|tabindex|aria-(?!label|roledescription)[\w-]*)="[^"]*"/g) || []).join(' ');
  const bad = [];
  for (const [id, c] of Object.entries(FULL)) for (const k of Object.keys(c)) for (const v of forms(c[k])) if (fixedAttrs(v) !== fixedAttrs(k)) bad.push([id, k, v]);
  ok(!bad.length, '各语言：class、data-*、type 等属性值没有被翻译', bad.slice(0, 3));
}

// ---- 繁体：没有残留简体字；两地用语符合术语表
const ONLY = new Set(fs.readFileSync(path.join(DOC, 'simplified-only.txt'), 'utf8').trim());
const hantText = c => Object.values(c).map(v => forms(v).join(' ')).join('\n');
for (const [id, c] of [['zh-Hant-TW', FULL['zh-Hant-TW']], ['zh-Hant-HK', HK], ['places-zh-Hant', load(path.join(STATIC, 'i18n-places-zh-Hant.json'))]]) {
  // 地名里的“于”“余”“范”是本字（于都县、大余县、范县），繁体照写
  const keep = id === 'places-zh-Hant' ? '于余范' : '';
  const hits = [...new Set([...hantText(c)].filter(ch => ONLY.has(ch) && keep.indexOf(ch) < 0))];
  ok(!hits.length, id + '：没有残留简体字', hits.join(''));
  ok(!/臺/.test(hantText(c)), id + '：统一用“台”');
}
const csv = fs.readFileSync(path.join(DOC, 'glossary.csv'), 'utf8').trim().split('\n').map(l => l.split(','));
const head = csv.shift(), col = n => head.indexOf(n);
const avoid = (n) => csv.map(r => r[col(n)]).filter(Boolean).flatMap(x => x.split('/')).filter(w => w && w.length > 1);
// 繁体（台湾）完整表；香港 = 差异层叠在台湾上
const twAll = FULL['zh-Hant-TW'], hkAll = Object.assign({}, twAll, HK);
const lint = (c, words) => { const out = []; for (const w of words) for (const [k, v] of Object.entries(c)) if (forms(v).some(x => x.includes(w))) { out.push(w + ' ← ' + k.slice(0, 30)); break; } return out; };
ok(!lint(twAll, avoid('tw_avoid')).length, 'zh-Hant-TW：没有出现术语表里台湾地区不用的写法', lint(twAll, avoid('tw_avoid')).slice(0, 8));
ok(!lint(hkAll, avoid('hk_avoid')).length, 'zh-Hant-HK：没有出现术语表里香港不用的写法', lint(hkAll, avoid('hk_avoid')).slice(0, 8));

// ---- 地区称谓：港澳台在各语言里都作为中国的地区出现（正向核对：每一处都属于下列写法之一）
const PLACES = { 'zh-Hant': load(path.join(STATIC, 'i18n-places-zh-Hant.json')), en: load(path.join(STATIC, 'i18n-places-en.json')), ja: load(path.join(STATIC, 'i18n-places-ja.json')) };
const EXPECT = {
  'zh-Hant': { 中国香港: '中國香港', 中国澳门: '中國澳門', 中国台湾: '中國台灣', 台湾省: '台灣省', 香港特别行政区: '香港特別行政區', 澳门特别行政区: '澳門特別行政區' },
  en: { 西藏自治区: 'Xizang Autonomous Region', 中国香港: 'Hong Kong, China', 中国澳门: 'Macao, China', 中国台湾: 'Taiwan, China', 台湾省: 'Taiwan Province', 香港特别行政区: 'Hong Kong SAR', 澳门特别行政区: 'Macao SAR' },
  ja: { 中国澳门: '中国マカオ', 香港特别行政区: '香港特別行政区', 澳门特别行政区: 'マカオ特別行政区' }
};
for (const [loc, m] of Object.entries(EXPECT)) {
  const got = Object.keys(m).filter(k => PLACES[loc][k] !== m[k]).map(k => [k, PLACES[loc][k]]);
  ok(!got.length, 'places-' + loc + '：港澳台地名是规定写法', got);
}
ok(!PLACES.ja['中国香港'] && !PLACES.ja['中国台湾'], 'places-ja：中国香港、中国台湾与原文同形（日文同样写“中国香港”“中国台湾”）');
ok(FULL.en['中国香港'] === 'Hong Kong, China' && FULL.en['中国澳门'] === 'Macao, China' && FULL.en['中国台湾地区'] === 'Taiwan, China', 'en：法规地区菜单里的港澳台写法');
ok(FULL.ja['中国澳门'] === '中国マカオ' && /^中国台湾/.test(FULL.ja['中国台湾地区']) && FULL.ja['中国香港'] === '中国香港', 'ja：法规地区菜单里的港澳台写法');
ok(FULL['zh-Hant-TW']['中国台湾地区'] === '中國台灣地區' && FULL['zh-Hant-TW']['中国香港'] === '中國香港', 'zh-Hant-TW：法规地区菜单里的港澳台写法');
// 英文里出现 Taiwan / Hong Kong / Macao 的每一处都属于这些写法
{
  const ALLOWED = [/Taiwan, China/g, /Hong Kong, China/g, /Macao, China/g, /Taiwan Province/g, /Taiwan Strait/g, /Hong Kong SAR/g, /Macao SAR/g,
    /Hong Kong, Macao (?:and|&) Taiwan/g, /China's [^.]*?(?:Hong Kong, Macao and Taiwan)/g];
  const bad = [];
  const scan = (where, s) => {
    let rest = String(s);
    for (const re of ALLOWED) rest = rest.replace(re, '');
    if (/Taiwan|Hong Kong|Macao|Macau/.test(rest)) bad.push(where + ': ' + String(s).slice(0, 90));
  };
  for (const [k, v] of Object.entries(Object.assign({}, FULL.en, GB))) forms(v).forEach(x => scan(k.slice(0, 20), x));
  // 省级简称（只出现在“中国的省级行政区”里）可以不带 China
  const shortOk = new Set(['香港', '澳门', '台湾']);
  for (const [k, v] of Object.entries(PLACES.en)) if (!shortOk.has(k)) scan(k, v);
  ok(!bad.length, 'en：Taiwan、Hong Kong、Macao 的每一处都是规定写法', bad.slice(0, 6));
}
// 黄岩岛、东沙群岛等按原文名称翻译
ok(FULL.en['黄岩岛'] === 'Huangyan Island' && PLACES.en['东沙群岛'] === undefined || FULL.en['东沙群岛'] === 'Dongsha Islands', 'en：黄岩岛、东沙群岛用中国的名称');
ok(/黄岩島/.test(FULL.ja['黄岩岛']) && /東沙群島/.test(FULL.ja['东沙群岛']), 'ja：黄岩岛、东沙群岛用中国的名称');

// ---- en-GB：可见文字里没有美式拼写
{
  const en = FULL.en, bad = [];
  const vis = s => String(s).replace(/<[^>]*>/g, ' ');
  for (const k of Object.keys(en)) {
    const v = GB[k] != null ? GB[k] : en[k];
    forms(v).forEach(x => { if (/\b(colors?|favorites?|centers?|licenses?|analyzer|canceled)\b/i.test(vis(x).replace(/Prediction Center/g, ''))) bad.push(x.slice(0, 60)); });
  }
  ok(!bad.length, 'en-GB：看得到的文字用英式拼写', bad.slice(0, 5));
  ok(GB['设置'] === undefined && GB[Object.keys(GB)[0]] !== en[Object.keys(GB)[0]], 'en-GB 只收录和 en 不同的条目');
}

// ---- i18n.js：语言识别、回退、复数、地名
ok(I.detect(['zh-HK']) === 'zh-Hant-HK' && I.detect(['zh-MO']) === 'zh-Hant-HK' && I.detect(['zh-TW']) === 'zh-Hant-TW' && I.detect(['zh-Hant']) === 'zh-Hant-TW', '浏览器语言：港澳 → 香港繁体，台湾与泛繁体 → 台湾繁体');
ok(I.detect(['zh-CN']) === 'zh-Hans-CN' && I.detect(['zh-SG']) === 'zh-Hans-CN' && I.detect(['zh']) === 'zh-Hans-CN', '其他中文 → 简体');
ok(I.detect(['ja-JP']) === 'ja' && I.detect(['en-GB']) === 'en-GB' && I.detect(['en-AU']) === 'en-GB' && I.detect(['en-US']) === 'en' && I.detect(['fr-FR', 'ja']) === 'ja' && I.detect(['fr']) === 'en', '日文、英式 / 美式英文、按偏好顺序找第一个认识的');
ok(I.resolve('ja', ['en']) === 'ja' && I.resolve('auto', ['zh-TW']) === 'zh-Hant-TW' && I.resolve('xx', ['en']) === 'en', '手动选择优先，auto 跟随浏览器');
I.use('zh-Hant-HK', [HK, FULL['zh-Hant-TW']], PLACES['zh-Hant']);
ok(I.t('保存') === (HK['保存'] || FULL['zh-Hant-TW']['保存']) && I.t('设置') === (HK['设置'] || FULL['zh-Hant-TW']['设置']), '香港繁体：先查差异层，再回退到台湾繁体');
ok(I.place('中国台湾') === '中國台灣' && I.place('北京市 海淀区') === '北京市 海淀區' && I.place('不存在的地名') === '不存在的地名', '地名：整名、按空格分段、查不到原样');
I.use('en', [FULL.en], PLACES.en);
ok(I.t('{label}超出范围', { label: 'Frequency' }) === 'Frequency is out of range' && I.t('没有的原文 {0}', ['x']) === '没有的原文 x', '填占位；查不到时显示原文');
ok(I.missing()['没有的原文 {0}'] === 1, '查不到的原文记在 missing 里');
ok(I.place('中国香港') === 'Hong Kong, China' && I.place('海淀区') === 'Haidian District' && I.place('韩国') === 'South Korea', 'en 地名');
I.use('ja', [{ x: { one: '1 件', other: '{n} 件' } }]);
ok(I.t('x', { n: 3 }) === '3 件', '复数形式按 n 选');
I.use('zh-Hans-CN', []);
ok(I.t('保存') === '保存' && I.place('中国台湾') === '中国台湾', '简体：原样');

// ---- 服务器：接口错误按请求语言翻译
{
  const py = 'import sys; sys.path.insert(0, "app"); import server as S\n' +
    'e = S.ApiError(400, "{label}超出范围", label=S.LABELS["freq"])\n' +
    'print(e.message); print(e.text("en")); print(e.text("ja")); print(e.text("zh-Hant-TW")); print(e.text("xx"))';
  let out = '';
  try { out = cp.execFileSync('python3', ['-c', py], { cwd: ROOT, env: Object.assign({}, process.env, { DATA_DIR: fs.mkdtempSync(path.join(require('os').tmpdir(), 'qi')) }) }).toString().trim().split('\n'); } catch (e) { out = [String(e)]; }
  ok(out[0] === '频率超出范围' && out[1] === 'Frequency is out of range' && out[2] === '周波数が範囲外です' && out[3] === '頻率超出範圍' && out[4] === '频率超出范围', '服务器错误：模板和其中的字段名都按 X-QSO-Lang 翻译，不认识的语言用简体', out);
}

// ---- 服务器：其他模块抛出的 Msg（在线服务、电台联动、证书、中继导入、通行密钥）也按请求语言翻译
{
  const py = [
    'import sys, socket; sys.path.insert(0, "app"); import server as S, i18n as I, linkage as L, online as O',
    'try:',
    '    O.clean_config({"hamqth": {"enabled": True}}, {})',
    'except O.OnlineError as e:',
    '    a = S.ApiError(400, I.msg_of(e))',
    'print(a.message); print(a.text("en"))',
    'b = S.ApiError(502, "连接 {kind}（{host}:{port}）失败：{error}", kind="rigctld", host="h", port=1, error=L.safe_error(socket.timeout()))',
    'print(b.text("en")); print(b.text("ja"))',
    'm = I.Msg("存储空间只剩 {mb} MB，空间耗尽时无法保存记录和备份。请清理磁盘，或删除 data/backups 里的旧文件。", mb=5)',
    'print(str(m)[:9]); print(I.tr(m, "en")[:22])',
    'print(I.tr(I.Msg("rigctld 返回错误：{error}", error=I.Msg("无数据")), "ja"))',
  ].join('\n');
  let out = [];
  try { out = cp.execFileSync('python3', ['-c', py], { cwd: ROOT, env: Object.assign({}, process.env, { DATA_DIR: fs.mkdtempSync(path.join(require('os').tmpdir(), 'qi')) }) }).toString().trim().split('\n'); } catch (e) { out = [String(e.stderr || e)]; }
  ok(/HamQTH/.test(out[0] || '') && /需要填写用户名和密码/.test(out[0]) && /^Enabling HamQTH requires a username and password$/.test(out[1] || ''), '其他模块的异常：简体照常，按请求语言翻译', out.slice(0, 2));
  ok(out[2] === 'Failed to connect to rigctld (h:1): Connection timed out' && out[3] === 'rigctld（h:1）への接続に失敗しました：接続がタイムアウトしました', '嵌套的 Msg（连接失败的原因）也一并翻译', out.slice(2, 4));
  ok(out[4] === '存储空间只剩 5 ' && out[5] === 'Only 5 MB of storage l', 'Msg 当字符串用时是简体，tr() 时按语言', out.slice(4, 6));
  ok(out[6] === 'rigctld がエラーを返しました：データなし', '占位的值是 Msg 时也翻译', out[6]);
}

// ---- 后台线程（没有翻译表）里的报错：记下原文模板，主线程按界面语言翻译
{
  require(path.join(STATIC, 'dsp.js'));
  const D = globalThis.QSODSP, keep = globalThis.QSOI18n;
  const tpl = '像是 SSTV 信号（没收到 VIS），但频率偏了约 {0} Hz，超出能可靠识别的范围（±600 Hz），请把收信机调准后再试';
  delete globalThis.QSOI18n;                       // 后台线程里就是这样
  const msg = D.t(tpl, [123]), src = D.i18nSrc(msg), plain = D.i18nSrc(D.t('不支持的 SSTV 模式'));
  globalThis.QSOI18n = keep;
  ok(msg.indexOf('123 Hz') > 0 && src && src[0] === tpl && src[1][0] === 123 && plain === null, '后台线程：填好的简体报错能找回原文模板和占位值', [msg.slice(0, 30), src]);
  I.use('en', [FULL.en]);
  ok(I.t(src[0], src[1]).indexOf('about 123 Hz') > 0 && I.t('不支持的 SSTV 模式') === 'Unsupported SSTV mode', '主线程按模板翻译', I.t(src[0], src[1]));
}

console.log('\n' + pass + ' / ' + (pass + fail) + ' 通过');
process.exit(fail ? 1 : 0);
