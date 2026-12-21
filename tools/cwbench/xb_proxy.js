// 无标准答案的真实录音打分（代理指标）：node xb_proxy.js name1=out1.tsv name2=out2.tsv ...
// 关键词命中：录音里听得出、能互相印证的词（去空格后匹配，每词最多计实际出现次数）
// 垃圾率：单字母 E/T/I/A/M/N 词占全部词的比例（噪声误触发的典型产物）
// 多路输出（CW4I）把各路文字拼在一起计，同时报告总字数，避免“多出字多命中”的错觉
'use strict';
var fs = require('fs');
var KEYS = ['BY4WNG', 'BG8LZW', 'BG5E', 'DE', 'UR', 'RST', '579', '5NN', 'TNX', 'RPRT',
  'BEST', '73', 'FROM', 'NANJING', 'TU', 'CQ', 'BK'];
function load(f) {
  var o = {};
  fs.readFileSync(f, 'utf8').split('\n').forEach(function (l) {
    if (!l.trim()) return;
    var c = l.split('\t'), txt = (c[2] || '').split('|').map(function (s) {
      return s.replace(/^[\d.]+:/, '');
    }).join(' ');
    o[c[0]] = txt;
  });
  return o;
}
function count(hay, k) { var n = 0, i = 0; while ((i = hay.indexOf(k, i)) >= 0) { n++; i += k.length; } return n; }
var runs = process.argv.slice(2).map(function (a) { var p = a.split('='); return { n: p[0], d: load(p[1]) }; });
var files = Object.keys(runs[0].d).sort();
files.forEach(function (f) {
  console.log('\n== ' + f);
  console.log('版本'.padEnd(8) + '总字数'.padStart(6) + '关键词命中'.padStart(8) + '每百字命中'.padStart(8) + '垃圾词率'.padStart(8) + '  命中明细');
  runs.forEach(function (r) {
    var t = (r.d[f] || '').toUpperCase(), ns = t.replace(/\s+/g, '');
    var words = t.split(/\s+/).filter(Boolean);
    var junk = words.filter(function (w) { return /^[ETIAMN]$/.test(w); }).length;
    var hits = 0, det = [];
    KEYS.forEach(function (k) { var c = count(ns, k); if (c) { hits += c; det.push(k + '×' + c); } });
    console.log(r.n.padEnd(10) + String(ns.length).padStart(6) + String(hits).padStart(10) +
      (ns.length ? (100 * hits / ns.length).toFixed(1) : '0').padStart(10) +
      (words.length ? (100 * junk / words.length).toFixed(0) + '%' : '-').padStart(10) + '  ' + det.join(' '));
  });
});
