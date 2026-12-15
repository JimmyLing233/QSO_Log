/* 老浏览器提示。
 * 换浏览器的整页提示（#obw-legacy）直接写在 index.html 里：脚本跑不起来、甚至不认识 CSS 的远古浏览器
 * （IE 8 及更早、Java 写的手机浏览器等）也能看到。能运行本应用的浏览器里，app.css 用 @supports 把它藏起来。
 * 这个脚本只做补充：
 *   - Internet Explorer、以及认得 @supports 但缺少本应用必需功能的旧浏览器：显示整页提示，换成更贴切的文字，加上“复制地址”；
 *   - 旧版 Microsoft Edge（EdgeHTML 内核）：能用，但部分显示和功能不正常，右下角浮出一张提示卡片，可以关掉继续用（本次打开期间不再出现）；
 *   - 其他能用、但缺少部分排版功能的浏览器（iOS 12–14 的 Safari、Android 7–9 的旧 WebView、老电视浏览器等）：
 *     探测弹性布局间距（gap）、:has()、min() / max()、zoom，缺 gap 或 :has() 就加载补丁 edgefix.js，缺 min() / max() 用 app.css 里的替代写法，
 *     缺 zoom 时“字号”设置无效、在设置里注明；排版会走样的浏览器右下角也浮出提示卡片（可关掉继续用）。
 * 只用最老的 JavaScript 写法（IE 8 也能执行）；不写内联样式（网站的安全策略不允许），外观全在 app.css 的 .obw-* 里。
 * 其他浏览器里什么都不做。 */
(function () {
  var ua = navigator.userAgent || '';
  var isIE = !!document.documentMode || /Trident\/|MSIE /.test(ua);
  var isOldEdge = !isIE && /Edge\/\d+/.test(ua);   // 新版 Edge 的标识是“Edg/”，不受影响
  var isOld = !isIE && !capable();
  if (window.QSO_EDGEFIX_TEST) loadFix();   // 测试用：在新浏览器里也加载旧版 Edge 补丁
  if (!isIE && !isOldEdge && !isOld) {
    // 能用的浏览器：探测几项排版功能，缺了就补
    if (document.body) lite();
    else if (document.addEventListener) document.addEventListener('DOMContentLoaded', lite, false);
    return;
  }
  window.QSO_OLD_BROWSER = isIE ? 'ie' : isOld ? 'old' : 'edge';

  function sup(p, v) { try { return !!(window.CSS && CSS.supports && (v === undefined ? CSS.supports(p) : CSS.supports(p, v))); } catch (e) { return false; } }
  function flexGapOK() {
    var d = document.createElement('div');
    d.style.display = 'flex'; d.style.flexDirection = 'column'; d.style.rowGap = '1px'; d.style.position = 'absolute';
    d.appendChild(document.createElement('div')); d.appendChild(document.createElement('div'));
    document.body.appendChild(d);
    var ok = d.scrollHeight === 1;
    document.body.removeChild(d);
    return ok;
  }
  // 能运行、但缺少部分排版功能：补得上的补，补不上的提示
  function lite() {
    var gap = window.QSO_LITE_TEST ? false : flexGapOK(), has = sup('selector(:has(a))'), mm = sup('width', 'min(1px, 2px)'), zoom = sup('zoom', '1');
    var root = document.documentElement;
    if (!mm) addClass(root, 'obw-nominmax');
    if (!zoom) addClass(root, 'obw-nozoom');
    if (!gap || !has) loadFix();
    if (gap && mm) return;   // 只缺 :has()（几条小细节，补丁已经顶上）或 zoom：不打扰
    window.QSO_OLD_BROWSER = window.QSO_OLD_BROWSER || 'lite';
    showLite();
  }
  function showLite() {
    try { if (sessionStorage.getItem('qsolog.liteOk') === '1') return; } catch (e) { /* 隐私模式等 */ }
    var card = el('div', 'obw-toast');
    card.setAttribute('role', 'status');
    var title = el('b', 'obw-toast-t', '浏览器版本较旧');
    var desc = el('p', 'obw-toast-d', '可以继续使用，但个别按钮、表格的排版可能不太整齐。更新系统或浏览器后显示会更好（iPhone、iPad 请更新 iOS；安卓请更新“Android System WebView”或换用新版 Chrome）。');
    var ok = el('button', 'obw-btn obw-btn-dark', '知道了');
    ok.type = 'button';
    ok.onclick = function () {
      try { sessionStorage.setItem('qsolog.liteOk', '1'); } catch (e) { /* 忽略 */ }
      if (card.parentNode) card.parentNode.removeChild(card);
    };
    add(card, add(el('div', 'obw-toast-head'), el('span', 'obw-badge obw-badge-sm', '!'), title), desc, add(el('div', 'obw-actions'), ok));
    document.body.appendChild(card);
  }

  // 本应用离不开的功能；缺任何一项，应用就会白屏或乱掉
  function capable() {
    try {
      var E = window.Element && Element.prototype;
      return !!(window.fetch && window.Promise && Object.assign && window.JSON && document.addEventListener &&
        E && E.closest && ('classList' in document.documentElement) &&
        window.CSS && CSS.supports && CSS.supports('--a', '0'));
    } catch (e) { return false; }
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.appendChild(document.createTextNode(text)); return e; }
  function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]); return parent; }
  function setText(node, text) { if (!node) return; while (node.firstChild) node.removeChild(node.firstChild); node.appendChild(document.createTextNode(text)); }
  function addClass(node, cls) { if ((' ' + node.className + ' ').indexOf(' ' + cls + ' ') < 0) node.className += (node.className ? ' ' : '') + cls; }
  // 序号由 app.css 的计数器画出（不认识 CSS 时退回有序列表自带的 1. 2.）
  function step(title, text) { var li = el('li', 'obw-step'); add(li, add(el('div', 'obw-step-body'), el('b', 'obw-step-t', title), el('span', 'obw-step-d', text))); return li; }
  var RISK = '停止支持，不再有安全更新。在里面登录、输入密码，可能泄露你的密码和日志数据。';

  // 整页提示：页面里已经写好，这里按浏览器换文字，再加上复制地址
  function showPage() {
    if (!$('obw-legacy')) return;
    addClass(document.documentElement, 'obw-old');   // app.css：整页只留提示
    if (isIE) {
      setText($('obw-lead'), 'QSO Log 不支持 Internet Explorer');
      setText($('obw-text'), 'Internet Explorer 已于 2022 年 6 月' + RISK + '本应用用到的许多功能（录音解码、深色主题等）IE 也做不到。');
      setText($('obw-s1-t'), '打开新版 Microsoft Edge');
      setText($('obw-s1-d'), 'Windows 10 / 11 自带：在开始菜单里搜索“Edge”，没有的话装好 Windows 更新就会有。Windows 7 / 8 请装 Chrome 或 Firefox。');
    }
    var url = location.href, box = el('div', 'obw-url'), input = el('input', 'obw-url-in'), copy = el('button', 'obw-btn obw-btn-dark', '复制地址');
    try { input.type = 'text'; } catch (e) { /* 老 IE 不许改 type，默认就是文本框 */ }
    input.readOnly = true; input.value = url; input.setAttribute('aria-label', '本页地址');
    input.onclick = function () { input.select(); };
    try { copy.type = 'button'; } catch (e2) { /* 同上 */ }
    copy.onclick = function () {
      var ok = false;
      try { ok = window.clipboardData ? window.clipboardData.setData('Text', url) : false; } catch (e) { ok = false; }
      if (!ok) { input.focus(); input.select(); try { ok = document.execCommand('copy'); } catch (e3) { ok = false; } }
      setText(copy, ok ? '已复制' : '请按 Ctrl+C 复制');
    };
    setText($('obw-s2-d'), '点下面的“复制地址”，或者把地址栏里的网址抄下来。');
    var slot = $('obw-url-slot');
    if (slot) add(slot, add(box, input, copy));
  }

  // 旧版 Edge：右下角提示卡片
  function showEdge() {
    try { if (sessionStorage.getItem('qsolog.oldEdgeOk') === '1') return; } catch (e) { /* 隐私模式等 */ }
    var card = el('div', 'obw-toast');
    card.setAttribute('role', 'alert');   // 读屏软件会念出来；不抢键盘焦点，免得打断正在输入的内容
    var title = el('b', 'obw-toast-t', '你在用旧版 Microsoft Edge'); title.id = 'obw-toast-t';
    var desc = el('p', 'obw-toast-d', '它已于 2021 年' + RISK + '部分显示和功能也可能不正常，建议换成新版 Edge。'); desc.id = 'obw-toast-d';
    var more = add(el('ol', 'obw-steps obw-steps-sm'),
      step('打开“设置 → 更新和安全 → Windows 更新”', '装好更新后，旧版 Edge 会自动换成新版。'),
      step('或者下载新版 Edge、Chrome、Firefox', '用新浏览器打开本页，登录信息和日志都在服务器上，不会丢。'));
    var how = el('button', 'obw-btn obw-btn-ghost', '怎么换？'), ok = el('button', 'obw-btn obw-btn-dark', '知道了，继续使用');
    how.type = 'button'; ok.type = 'button';
    how.setAttribute('aria-expanded', 'false');
    how.onclick = function () {
      var open = (' ' + card.className + ' ').indexOf(' obw-open ') < 0;
      card.className = open ? 'obw-toast obw-open' : 'obw-toast';
      how.setAttribute('aria-expanded', open ? 'true' : 'false');
      setText(how, open ? '收起' : '怎么换？');
    };
    ok.onclick = function () {
      try { sessionStorage.setItem('qsolog.oldEdgeOk', '1'); } catch (e) { /* 忽略 */ }
      if (card.parentNode) card.parentNode.removeChild(card);
    };
    add(card, add(el('div', 'obw-toast-head'), el('span', 'obw-badge obw-badge-sm', '!'), title), desc, more,
      add(el('div', 'obw-actions'), how, ok));
    document.body.appendChild(card);
  }

  // 弹性布局间距、:has() 的补丁，见 edgefix.js；只在缺这些功能的浏览器上下载
  function loadFix() {
    if (loadFix.done) return;
    loadFix.done = true;
    var s = document.createElement('script');
    s.src = '/static/edgefix.js';
    document.getElementsByTagName('head')[0].appendChild(s);
  }

  function show() {
    if (isOldEdge && !isOld) { addClass(document.documentElement, 'obw-edge'); loadFix(); showEdge(); }
    else showPage();
  }
  if (document.body) show();
  else if (document.addEventListener) document.addEventListener('DOMContentLoaded', show, false);
  else if (window.attachEvent) window.attachEvent('onload', show);
}());
