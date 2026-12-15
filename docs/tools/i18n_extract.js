#!/usr/bin/env node
// 收集界面要翻译的简体原文：各脚本里的 _('…') 第一个参数，以及 index.html 里的静态中文（文字和 placeholder / title / aria-label / alt）。
// 输出 docs/i18n/source.json：{ "原文": ["文件", ...] }。翻译文件以它为准；tests/test_i18n.js 检查每种语言都有译文。
// 用法：node docs/tools/i18n_extract.js
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), STATIC = path.join(ROOT, 'app', 'static');
const CJK = /[一-鿿]/;

function unescapeJs(s) {
  return s.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, function (m, e) {
    if (e[0] === 'u' && e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16));
    if (e[0] === 'x' && e.length === 3) return String.fromCharCode(parseInt(e.slice(1), 16));
    return { n: '\n', t: '\t', r: '\r', '0': '\0' }[e] || e;
  });
}
function fromJs(src) {
  const out = [], re = /(?:^|[^\w$.])N?_\(\s*'((?:[^'\\\n]|\\.)*)'/g;
  let m;
  while ((m = re.exec(src))) { const k = unescapeJs(m[1]); if (CJK.test(k)) out.push(k); }
  return out;
}
function fromHtml(html) {
  const out = [];
  html = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  // 带 data-no-i18n 的元素不翻（只按单层元素判断，够用）
  html.replace(/>([^<>]+)</g, function (m, t) { const k = t.replace(/\s+/g, ' ').trim(); if (k && CJK.test(k)) out.push(decode(k)); return m; });
  html.replace(/\s(?:placeholder|title|aria-label|alt|data-tip)="([^"]*)"/g, function (m, v) { const k = v.trim(); if (k && CJK.test(k)) out.push(decode(k)); return m; });
  return out;
}
function decode(s) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'); }

function collect() {
  const keys = {};
  const add = (k, f) => { (keys[k] = keys[k] || []).indexOf(f) < 0 && keys[k].push(f); };
  fs.readdirSync(STATIC).filter(f => f.endsWith('.js') && !/^(cwpy|sw)\.js$/.test(f)).forEach(f => fromJs(fs.readFileSync(path.join(STATIC, f), 'utf8')).forEach(k => add(k, f)));
  fromHtml(fs.readFileSync(path.join(STATIC, 'index.html'), 'utf8')).forEach(k => add(k, 'index.html'));
  return keys;
}
if (require.main === module) {
  const keys = collect(), sorted = {};
  Object.keys(keys).sort().forEach(k => { sorted[k] = keys[k]; });
  fs.mkdirSync(path.join(ROOT, 'docs', 'i18n'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'docs', 'i18n', 'source.json'), JSON.stringify(sorted, null, 1) + '\n');
  console.log('源文', Object.keys(sorted).length, '条');
}
module.exports = { collect, fromJs, fromHtml };
