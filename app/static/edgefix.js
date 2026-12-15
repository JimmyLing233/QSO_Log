/* 弹性布局间距（gap）和 :has() 的兼容补丁。最早为旧版 Microsoft Edge（EdgeHTML 内核）写的；现在 oldbrowser.js 对所有浏览器探测，
 * 缺 gap 或 :has() 的（旧版 Edge、iOS 14.5 以前的 Safari、Android 旧 WebView、老电视浏览器等）才下载这个文件，新浏览器不会下载。
 *
 * 1. 弹性布局的间距（gap）：旧版 Edge 不认 display:flex 里的 gap，按钮、表单行、工具栏会挤在一起。
 *    这里读取 app.css，找出所有写了 gap 的规则（连同 @media 条件），对当前页面上真正是弹性布局的元素，
 *    按排列方向给子元素补上等量的外边距；换行排列时逐行量位置，只给不在第一行 / 第一列的子元素补。
 *    子元素自己已经有外边距（比如 margin-left:auto 把按钮推到右边）的不动。页面变化、窗口缩放后重新计算。
 * 2. :has() 选择器：旧版 Edge 不认，改由这里给相应元素加类名，app.css 里有对应的写法。
 *
 * 写法要求：ES5；不写内联样式属性（网站的安全策略不允许），只通过 element.style 设置，这是允许的。 */
(function () {
  'use strict';
  var TEST = !!window.QSO_EDGEFIX_TEST;   // 测试用：在新浏览器里关掉原生 gap，用这里的补法顶替，好逐像素对比
  var doc = document, root = doc.documentElement;

  function flexGapOK() {
    var d = doc.createElement('div');
    d.style.display = 'flex'; d.style.flexDirection = 'column'; d.style.rowGap = '1px'; d.style.position = 'absolute';
    d.appendChild(doc.createElement('div')); d.appendChild(doc.createElement('div'));
    doc.body.appendChild(d);
    var ok = d.scrollHeight === 1;
    doc.body.removeChild(d);
    return ok;
  }

  // ---------------------------------------------------------------- 读 app.css 里的 gap 规则
  function px(v) {
    v = String(v).trim();
    if (v === '0') return 0;
    var m = /^(-?[\d.]+)(px|mm|em|rem)$/.exec(v);
    if (!m) return null;
    var n = parseFloat(m[1]);
    return m[2] === 'px' ? n : m[2] === 'mm' ? n * 96 / 25.4 : n * 16;
  }
  function parse(css) {
    css = css.replace(/\/\*[\s\S]*?\*\//g, '');
    var rules = [], stack = [], i = 0, start = 0, n = css.length;
    while (i < n) {
      var ch = css.charAt(i);
      if (ch === '{') {
        var pre = css.slice(start, i).trim();
        if (pre.charAt(0) === '@') {
          var m = /^@(media|supports)\s+([\s\S]*)$/.exec(pre);
          stack.push(m ? { t: m[1], q: m[2] } : { t: 'skip' });
          start = i + 1;
        } else {
          var end = css.indexOf('}', i);
          if (end < 0) break;
          var body = css.slice(i + 1, end), r = gapOf(body);
          if (r) { r.sel = pre; r.conds = stack.slice(); rules.push(r); }
          var sides = autoSides(body);
          if (sides) AUTO.push({ sel: pre, conds: stack.slice(), sides: sides });
          i = end; start = end + 1;
        }
      } else if (ch === '}') {
        stack.pop(); start = i + 1;
      } else if (ch === ';' && !stack.length) {
        start = i + 1;   // @import、@charset 之类
      }
      i++;
    }
    return rules;
  }
  // 哪几侧写了 margin:auto，如 { marginLeft: 1 }
  function autoSides(body) {
    var decls = body.split(';'), o = null, NAMES = ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'];
    for (var k = 0; k < decls.length; k++) {
      var d = decls[k], c = d.indexOf(':');
      if (c < 0) continue;
      var p = d.slice(0, c).trim().toLowerCase(), v = d.slice(c + 1).replace(/!important/, '').trim().split(/\s+/);
      if (p === 'margin') {
        var t = v[0], r = v[1] || t, b = v[2] || t, l = v[3] || r, all = [t, r, b, l];
        for (var n = 0; n < 4; n++) if (all[n] === 'auto') { o = o || {}; o[NAMES[n]] = 1; }
      } else if (/^margin-(top|right|bottom|left)$/.test(p) && v[0] === 'auto') {
        o = o || {}; o['margin' + p.charAt(7).toUpperCase() + p.slice(8)] = 1;
      }
    }
    return o;
  }
  function gapOf(body) {
    var decls = body.split(';'), rg = null, cg = null, hit = false;
    for (var k = 0; k < decls.length; k++) {
      var d = decls[k], c = d.indexOf(':');
      if (c < 0) continue;
      var p = d.slice(0, c).trim().toLowerCase(), v = d.slice(c + 1).replace(/!important/, '').trim();
      if (p === 'gap') { var a = v.split(/\s+/), x = px(a[0]), y = a.length > 1 ? px(a[1]) : x; if (x != null) { rg = x; hit = true; } if (y != null) { cg = y; hit = true; } }
      else if (p === 'row-gap') { var r1 = px(v); if (r1 != null) { rg = r1; hit = true; } }
      else if (p === 'column-gap') { var c1 = px(v); if (c1 != null) { cg = c1; hit = true; } }
    }
    return hit ? { rg: rg, cg: cg } : null;
  }
  function active(conds) {
    for (var k = 0; k < conds.length; k++) {
      var c = conds[k];
      if (c.t === 'skip') return false;
      try {
        if (c.t === 'media' && !(window.matchMedia && matchMedia(c.q).matches)) return false;
        if (c.t === 'supports' && !(window.CSS && CSS.supports && CSS.supports(c.q))) return false;
      } catch (e) { return false; }
    }
    return true;
  }

  // ---------------------------------------------------------------- 补间距
  var RULES = null, AUTO = [], touched = [];
  // 在子元素原有的外边距上加上间距（原生 gap 也是叠加在外边距之外的）
  function setM(el, prop, base, add) {
    if (!el.__fgo) { el.__fgo = {}; touched.push(el); }
    if (!(prop in el.__fgo)) el.__fgo[prop] = el.style[prop];
    el.style[prop] = (base + add) + 'px';
  }
  // 写了 margin:auto 的子元素（用来把自己推到一边）不动，否则会被固定成数值
  var autoNow = [];
  function autoList() {
    autoNow = [];
    for (var k = 0; k < AUTO.length; k++) if (active(AUTO[k].conds)) autoNow.push(AUTO[k]);
  }
  function isAuto(el, side) {
    var m = el.matches || el.msMatchesSelector || el.webkitMatchesSelector;
    for (var k = 0; k < autoNow.length; k++) {
      if (!autoNow[k].sides[side]) continue;
      try { if (m.call(el, autoNow[k].sel)) return true; } catch (e) { /* 不认的选择器 */ }
    }
    return false;
  }
  function restore() {
    for (var k = 0; k < touched.length; k++) {
      var el = touched[k], o = el.__fgo;
      for (var p in o) if (o.hasOwnProperty(p)) el.style[p] = o[p];
      el.__fgo = null;
    }
    touched = [];
  }
  // ::before / ::after 也是弹性布局的子项（比如图例里的小圆点），没法用 element.style 设，
  // 就在已经加载的 app.css 里临时插一条只针对这个元素的规则；下次重算前删掉
  var pRules = [], pMarked = [], pId = 0;
  function sheet() {
    for (var k = 0; k < doc.styleSheets.length; k++) if (/\/static\/app\.css/.test(doc.styleSheets[k].href || '')) return doc.styleSheets[k];
    return null;
  }
  var CSSN = { marginLeft: 'margin-left', marginRight: 'margin-right', marginTop: 'margin-top', marginBottom: 'margin-bottom' };
  function pseudoM(box, ps, prop, val) {
    var sh = sheet();
    if (!sh) return;
    if (!box.getAttribute('data-fgp')) { box.setAttribute('data-fgp', String(++pId)); pMarked.push(box); }
    try {
      var i = sh.insertRule('[data-fgp="' + box.getAttribute('data-fgp') + '"]::' + ps + '{' + CSSN[prop] + ':' + val + 'px !important}', sh.cssRules.length);
      pRules.push(sh.cssRules[i]);
    } catch (e) { /* 忽略 */ }
  }
  function pseudoRestore() {
    var sh = sheet(), k, j;
    if (sh) for (k = 0; k < pRules.length; k++) for (j = sh.cssRules.length - 1; j >= 0; j--) if (sh.cssRules[j] === pRules[k]) { sh.deleteRule(j); break; }
    for (k = 0; k < pMarked.length; k++) pMarked[k].removeAttribute('data-fgp');
    pRules = []; pMarked = [];
  }
  function unset(el, prop) { if (el.__fgo && prop in el.__fgo) { el.style[prop] = el.__fgo[prop]; delete el.__fgo[prop]; } }
  function plain(cs) {
    return (cs.backgroundColor === 'transparent' || cs.backgroundColor === 'rgba(0, 0, 0, 0)') && cs.backgroundImage === 'none' &&
      !parseFloat(cs.borderLeftWidth) && !parseFloat(cs.borderRightWidth) && (cs.boxShadow === 'none' || !cs.boxShadow);
  }
  function pseudo(box, ps) {
    var pcs = getComputedStyle(box, '::' + ps), c = pcs.content;
    if (!c || c === 'none' || c === 'normal' || pcs.display === 'none' || pcs.position === 'absolute' || pcs.position === 'fixed') return null;
    return { el: null, ps: ps, cs: pcs, o: 0, i: -1 };
  }
  function num(cs, prop) { return parseFloat(cs[prop]) || 0; }
  var MAIN = { row: 'marginLeft', 'row-reverse': 'marginRight', column: 'marginTop', 'column-reverse': 'marginBottom' };
  var TRAIL = { row: 'marginRight', 'row-reverse': 'marginLeft', column: 'marginBottom', 'column-reverse': 'marginTop' };
  function layout() {
    restore(); pseudoRestore();
    if (!RULES) return;
    autoList();
    var list = [], k, j;
    for (k = 0; k < RULES.length; k++) {
      var r = RULES[k];
      if (!active(r.conds)) continue;
      var nodes;
      try { nodes = doc.querySelectorAll(r.sel); } catch (e) { continue; }   // 旧版 Edge 不认的选择器
      for (j = 0; j < nodes.length; j++) {
        var el = nodes[j], g = el.__fgv;
        if (!el.getClientRects().length) continue;   // 当前看不见（所在页面或弹窗没打开）：跳过，显示出来时会重算
        if (!g) { g = el.__fgv = {}; list.push(el); }
        if (r.rg != null) g.rg = r.rg;
        if (r.cg != null) g.cg = r.cg;
      }
    }
    // 先把要算的都读出来，再统一写，少触发重排
    var jobs = [];
    for (k = 0; k < list.length; k++) {
      var box = list[k], gv = box.__fgv; box.__fgv = null;
      var cs = getComputedStyle(box);
      if (cs.display !== 'flex' && cs.display !== 'inline-flex') continue;
      var dir = cs.flexDirection || 'row', row = dir.indexOf('row') === 0;
      var main = row ? gv.cg : gv.rg, cross = row ? gv.rg : gv.cg;
      main = main || 0; cross = cross || 0;
      if (!main && !cross) continue;
      if (TEST) { box.style.setProperty('gap', '0', 'important'); box.style.setProperty('row-gap', '0', 'important'); box.style.setProperty('column-gap', '0', 'important'); }
      var kids = [];
      // 子元素，加上直接写在里面的文字（如按钮里图标后面的文字，原生 gap 对它同样起作用）
      for (j = 0; j < box.childNodes.length; j++) {
        var c = box.childNodes[j];
        if (c.nodeType === 3) { if (/\S/.test(c.nodeValue)) kids.push({ el: null, t: c, o: 0, i: j }); continue; }
        if (c.nodeType !== 1) continue;
        var kcs = getComputedStyle(c);
        if (kcs.display === 'none' || kcs.position === 'absolute' || kcs.position === 'fixed') continue;
        kids.push({ el: c, cs: kcs, o: parseInt(kcs.order, 10) || 0, i: j });
      }
      kids.sort(function (x, y) { return x.o - y.o || x.i - y.i; });   // 按显示顺序（order 属性）算，不按源代码顺序
      var pb = pseudo(box, 'before'), pa = pseudo(box, 'after');
      if (pb) kids.unshift(pb);
      if (pa) kids.push(pa);
      if (kids.length < 2) continue;
      jobs.push({ box: box, cs: cs, kids: kids, dir: dir, row: row, main: main, cross: cross, wrap: cs.flexWrap !== 'nowrap', w0: box.getBoundingClientRect().width });
    }
    var prop, crossProp, q;
    for (k = 0; k < jobs.length; k++) {
      q = jobs[k]; prop = MAIN[q.dir] || 'marginLeft';
      var trail = TRAIL[q.dir] || 'marginRight';
      q.auto = []; q.autoT = []; q.autoC = []; q.mBase = []; q.cBase = []; q.gapAt = [];
      for (j = 0; j < q.kids.length; j++) {
        var ke = q.kids[j].el;   // 文字没有外边距，当作 auto 处理：间距加到相邻的元素上
        q.auto[j] = !ke || isAuto(ke, prop);
        q.autoT[j] = !ke || isAuto(ke, trail);
        q.autoC[j] = !ke || isAuto(ke, q.row ? 'marginTop' : 'marginLeft');
        q.mBase[j] = ke ? num(q.kids[j].cs, prop) : 0;
        q.cBase[j] = ke ? num(q.kids[j].cs, q.row ? 'marginTop' : 'marginLeft') : 0;
      }
      // 换行的横排：每个子元素（连同第一个）都加上间距，容器再往回挪同样的距离、宽度多出这一截，
      // 这样每行能放下的东西和原生 gap 完全一样，换行位置不变。只在容器没有背景和左右边框时这样做，否则看得出挪动。
      q.trick = false;
      if (q.wrap && q.main && q.row && plain(q.cs) && q.auto.indexOf(true) < 0) {
        var side = q.dir === 'row' ? 'marginLeft' : 'marginRight';
        setM(q.box, side, num(q.cs, side), -q.main);
        if (Math.abs(q.box.getBoundingClientRect().width - q.w0 - q.main) < 1) {
          q.trick = true;
          for (j = 0; j < q.kids.length; j++) setM(q.kids[j].el, prop, q.mBase[j], q.main);
          continue;
        }
        unset(q.box, side);   // 容器宽度是写死的，退回逐个补的办法
      }
      if (q.main) for (j = 1; j < q.kids.length; j++) {
        if (!q.auto[j]) { setM(q.kids[j].el, prop, q.mBase[j], q.main); q.gapAt[j] = { el: q.kids[j].el, p: prop }; }
        else if (!q.autoT[j - 1]) {   // 自己是 margin:auto 或文字，间距改加在前一个子元素的另一侧，效果相同
          var pe = q.kids[j - 1].el;
          setM(pe, trail, (pe.__fgo && trail in pe.__fgo) ? parseFloat(pe.style[trail]) || 0 : num(q.kids[j - 1].cs, trail), q.main);
          q.gapAt[j] = { el: pe, p: trail };
        }
        else if (q.kids[j - 1].ps) pseudoM(q.box, q.kids[j - 1].ps, trail, num(q.kids[j - 1].cs, trail) + q.main);
        else if (q.kids[j].ps) pseudoM(q.box, q.kids[j].ps, prop, num(q.kids[j].cs, prop) + q.main);
      }
    }
    // 横向滚动的一排（如手机上的工具标签）：应用先把选中的那一项滚到可见处，补上间距后它会往后挪，这里再滚回来
    for (k = 0; k < jobs.length; k++) {
      q = jobs[k];
      if (!q.row || q.wrap || (q.cs.overflowX !== 'auto' && q.cs.overflowX !== 'scroll') || q.box.scrollWidth <= q.box.clientWidth + 4) continue;
      var cur = q.box.querySelector('[aria-current="page"], [aria-selected="true"]');
      if (!cur) continue;
      var bl = q.box.getBoundingClientRect().left, cl = cur.getBoundingClientRect().left - bl + q.box.scrollLeft, cr = cl + cur.offsetWidth;
      if (cl < q.box.scrollLeft || cr > q.box.scrollLeft + q.box.clientWidth) q.box.scrollLeft = Math.max(0, cl - 16);
    }
    // 换行排列：量出每个子元素在第几行，行首不要主方向的间距，第二行起加交叉方向的间距
    for (k = 0; k < jobs.length; k++) {
      q = jobs[k];
      if (!q.wrap) continue;
      prop = MAIN[q.dir] || 'marginLeft'; crossProp = q.row ? 'marginTop' : 'marginLeft';
      var rects = [];
      for (j = 0; j < q.kids.length; j++) {
        if (q.kids[j].el) rects.push(q.kids[j].el.getBoundingClientRect());
        else if (q.kids[j].ps) rects.push(null);
        else { var rg = doc.createRange(); rg.selectNodeContents(q.kids[j].t); rects.push(rg.getBoundingClientRect()); }
      }
      var line = 0, starts = [];
      for (j = 1; j < q.kids.length; j++) {
        var a = rects[j - 1], b = rects[j], br;
        if (!a || !b) continue;   // 伪元素：当作和相邻的在同一行
        // 换行判断：这一个的起点落在上一个的终点之前（第一个占满整行时也判断得对）
        if (q.dir === 'row') br = b.left < a.right - 0.5;
        else if (q.dir === 'row-reverse') br = b.right > a.left + 0.5;
        else if (q.dir === 'column') br = b.top < a.bottom - 0.5;
        else br = b.bottom > a.top + 0.5;
        if (br) { line++; starts.push(j); }
        if (line && q.cross && !q.autoC[j]) setM(q.kids[j].el, crossProp, q.cBase[j], q.cross);
      }
      var undone = [];
      for (j = 0; !q.trick && j < starts.length; j++) {
        var g = q.gapAt[starts[j]];
        if (g && g.el.__fgo && g.p in g.el.__fgo) { undone.push({ j: starts[j], g: g, v: g.el.style[g.p] }); g.el.style[g.p] = g.el.__fgo[g.p]; }
      }
      // 复核：去掉行首间距后，这一项如果又挤回了上一行，说明带上间距本来就放不下，把间距加回去（行首会缩进一点，但换行位置和原生一致）
      for (j = 0; j < undone.length; j++) {
        var u = undone[j], ue = q.kids[u.j], pe2 = q.kids[u.j - 1];
        if (!ue.el || !pe2 || !pe2.el) continue;
        var ra = pe2.el.getBoundingClientRect(), rb = ue.el.getBoundingClientRect();
        if (q.dir === 'row' ? rb.left < ra.right - 0.5 : rb.right > ra.left + 0.5) continue;   // 仍在新的一行，没问题
        // 先试着把间距放到上一行最后一项的另一侧：它自己没被挤走的话，这一项行首就不用缩进
        var tp = TRAIL[q.dir] || 'marginRight', top0 = ra.top;
        setM(pe2.el, tp, num(pe2.cs, tp), q.main);
        if (Math.abs(pe2.el.getBoundingClientRect().top - top0) < 0.5 && ue.el.getBoundingClientRect().top > top0 + 0.5) continue;
        unset(pe2.el, tp);
        u.g.el.style[u.g.p] = u.v;
      }
    }
  }

  // ---------------------------------------------------------------- :has() 的替代类名
  function toggle(el, cls, on) { if (el.classList.contains(cls) !== on) { if (on) el.classList.add(cls); else el.classList.remove(cls); } }
  function hasFix() {
    var k, l;
    l = doc.querySelectorAll('.switch');
    for (k = 0; k < l.length; k++) { var inp = l[k].querySelector('input'); toggle(l[k], 'obw-has-dis', !!(inp && inp.disabled)); }
    l = doc.querySelectorAll('.dec-live');
    for (k = 0; k < l.length; k++) { var st = l[k].querySelector('[data-live-start]'); toggle(l[k], 'obw-has-idle', !!(st && !st.classList.contains('btn-danger'))); }
    var modal = false; l = doc.querySelectorAll('.modal');
    for (k = 0; k < l.length; k++) if (!l[k].hasAttribute('hidden')) modal = true;
    toggle(doc.body, 'obw-has-modal', modal);
  }

  // ---------------------------------------------------------------- 何时重算
  var needGap = TEST || !flexGapOK(), timer = 0, last = 0, cost = 0, busy = false;
  function run() {
    timer = 0;
    if (busy) return;
    busy = true;
    var t0 = Date.now();
    try { hasFix(); if (needGap) layout(); } catch (e) { /* 出错不影响页面其余部分 */ }
    busy = false; cost = Date.now() - t0; last = Date.now();
    if (mo) mo.takeRecords();   // 自己改的类名不再触发一轮
  }
  // 两次重算至少隔 200 毫秒；机器慢、一次算得久时隔得更久（不超过约 20% 的时间花在这上面）
  function later() { if (!timer) timer = setTimeout(run, Math.max(40, Math.max(200, cost * 4) - (Date.now() - last))); }
  function onlyText(recs) {
    for (var k = 0; k < recs.length; k++) {
      var r = recs[k];
      if (r.type !== 'childList') return false;
      var all = [].slice.call(r.addedNodes).concat([].slice.call(r.removedNodes));
      for (var j = 0; j < all.length; j++) if (all[j].nodeType !== 3) return false;
    }
    return true;
  }
  var mo = window.MutationObserver ? new MutationObserver(function (recs) { if (!onlyText(recs)) later(); }) : null;
  if (mo) mo.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'disabled'] });
  window.addEventListener('resize', later);
  window.addEventListener('hashchange', later);
  window.QSO_EDGEFIX = { run: run };
  if (!needGap) { run(); return; }
  var x = new XMLHttpRequest();
  x.open('GET', '/static/app.css');
  x.onload = function () { if (x.status === 200) { RULES = parse(x.responseText); run(); } };
  x.send();
}());
