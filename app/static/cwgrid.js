// CW 点划网格：按每个点划 / 间隔的实测长度（软判决）列出一串电码声学上可能的读法及代价。
// 与具体文字无关：码表（点划 → 字符）、罕见字符的附加代价、最长码长都由调用方给出。
// 英文智能校正（cwfix.js）用拉丁码表；中文拼音、日文和文、四位电码的辅助识别也复用这里。
// 浏览器和 Node（测试）里都能用：导出为 QSOGrid。
(function (root) {
  'use strict';

  function softplus(z) { return z > 30 ? z : Math.log(1 + Math.exp(z)); }

  // 点 / 划的代价：离此人点划分界越远越确定；衰落时（电平低）更不确定
  function markCost(len, sym, p, q) {
    var s = q < 0.6 ? 0.22 : 0.13, d = (Math.log(Math.max(1, len)) - Math.log(p.cut)) / s;
    return sym === '.' ? softplus(d) : softplus(-d);
  }
  // 间隔：点划之间（i）/ 字间（c）/ 词间（w），按此人的两条分界
  function gapCost(len, kind, p) {
    // 词间隔因人而异、变化大得多（快手常把词间隔压得很短），这条分界放宽些
    var s = 0.16, s2 = 0.28, d1 = (Math.log(Math.max(1, len)) - Math.log(p.t1)) / s, d2 = (Math.log(Math.max(1, len)) - Math.log(p.t2)) / s2;
    if (kind === 'i') return softplus(d1);
    if (kind === 'c') return softplus(-d1) + softplus(d2);
    return softplus(-d2);
  }

  // 束搜索：ev 为 [{ m: 是否为点划, len: 毫秒, q: 电平 }...]，p 为此人的分界 { cut, t1, t2 }；
  // ab = { rev: { 点划串: 字符 }, rare: { 字符: 附加代价 }, maxLen: 最长码长 }。返回 { 文字: 声学代价 }
  function lattice(ev, p, ab, B) {
    var REV = ab.rev, RARE = ab.rare || {}, maxLen = ab.maxLen || 8, beam = [{ code: '', text: '', cost: 0 }];
    function prune(list) {
      var best = {}, out = [];
      list.forEach(function (s) { var k = s.code + '|' + s.text; if (!(k in best) || best[k].cost > s.cost) best[k] = s; });
      Object.keys(best).forEach(function (k) { out.push(best[k]); });
      out.sort(function (a, b) { return a.cost - b.cost; });
      return out.slice(0, B);
    }
    for (var i = 0; i < ev.length; i++) {
      var e = ev[i], next = [];
      if (e.m) {
        for (var b = 0; b < beam.length; b++) {
          var st = beam[b];
          if (st.code.length >= maxLen) continue;
          next.push({ code: st.code + '.', text: st.text, cost: st.cost + markCost(e.len, '.', p, e.q) });
          next.push({ code: st.code + '-', text: st.text, cost: st.cost + markCost(e.len, '-', p, e.q) });
        }
      } else {
        var ci = gapCost(e.len, 'i', p), cc = gapCost(e.len, 'c', p), cw = gapCost(e.len, 'w', p);
        for (b = 0; b < beam.length; b++) {
          st = beam[b];
          next.push({ code: st.code, text: st.text, cost: st.cost + ci });
          var ch = REV[st.code];
          if (ch) {
            var rare = RARE[ch] || 0;
            next.push({ code: '', text: st.text + ch, cost: st.cost + cc + rare });
            next.push({ code: '', text: st.text + ch + ' ', cost: st.cost + cw + rare });
          }
        }
      }
      beam = prune(next);
    }
    var res = {};
    beam.forEach(function (st) {
      var ch = st.code ? REV[st.code] : '';
      if (st.code && !ch) return;
      var t = (st.text + (ch || '')).trim();
      if (!t) return;
      var c = st.cost + (RARE[ch] || 0);
      if (!(t in res) || res[t] > c) res[t] = c;
    });
    return res;
  }

  root.QSOGrid = { softplus: softplus, markCost: markCost, gapCost: gapCost, lattice: lattice };
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
