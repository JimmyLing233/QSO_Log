/* 老浏览器提示：Internet Explorer 和旧版 Microsoft Edge（EdgeHTML 内核）都已停止安全更新。
 * IE 无法运行本应用（缺少 fetch、Promise、Web Audio、CSS 变量等），整页显示提示和换浏览器的步骤；
 * 旧版 Edge 可以用，但部分显示和功能不正常，右下角浮出一张提示卡片，可以关掉继续用（本次打开期间不再出现）。
 * 只用最老的 JavaScript 写法，保证在 IE 里也能执行；不写内联样式（网站的安全策略不允许），外观全在 app.css 的 .obw-* 里。
 * 其他浏览器里什么都不做。 */
(function () {
  var ua = navigator.userAgent || '';
  var isIE = !!document.documentMode || /Trident\/|MSIE /.test(ua);
  var isOldEdge = !isIE && /Edge\/\d+/.test(ua);   // 新版 Edge 的标识是“Edg/”，不受影响
  if (!isIE && !isOldEdge) return;
  window.QSO_OLD_BROWSER = isIE ? 'ie' : 'edge';
  var SVG = 'http://www.w3.org/2000/svg';
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.appendChild(document.createTextNode(text)); return e; }
  function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]); return parent; }
  // 小图标：viewBox 与若干 [标签, 属性] 画出 SVG
  function icon(cls, box, parts) {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', box); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    for (var i = 0; i < parts.length; i++) {
      var n = document.createElementNS(SVG, parts[i][0]), a = parts[i][1];
      for (var k in a) if (a.hasOwnProperty(k)) n.setAttribute(k, a[k]);
      s.appendChild(n);
    }
    return s;
  }
  function logo() {   // 与应用标志相同：中心一点、两层电波
    var line = { fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' };
    return icon('obw-glyph', '0 0 32 32', [
      ['circle', { cx: '16', cy: '16', r: '3', fill: 'currentColor' }],
      ['path', merge(line, { d: 'M10.3 21.7a8 8 0 0 1 0-11.4M21.7 10.3a8 8 0 0 1 0 11.4' })],
      ['path', merge(line, { d: 'M6.1 25.9a14 14 0 0 1 0-19.8M25.9 6.1a14 14 0 0 1 0 19.8', opacity: '.45' })]]);
  }
  function warn(cls) {
    return icon(cls, '0 0 24 24', [['path', { d: 'M12 8v5m0 3.5h.01M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
      fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]]);
  }
  function merge(a, b) { var o = {}, k; for (k in a) if (a.hasOwnProperty(k)) o[k] = a[k]; for (k in b) if (b.hasOwnProperty(k)) o[k] = b[k]; return o; }
  function link(text, href) { var a = el('a', 'obw-link', text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }
  function step(n, title, text) { var li = el('li', 'obw-step'); add(li, el('span', 'obw-step-n', String(n)), add(el('div', 'obw-step-body'), el('b', 'obw-step-t', title), el('span', 'obw-step-d', text))); return li; }
  var RISK = '停止支持，不再有安全更新。在里面登录、输入密码，可能泄露你的密码和日志数据。';

  function showIE() {
    document.body.className += ' old-ie';
    var page = el('div', 'obw-page'), card = el('main', 'obw-card');
    card.setAttribute('role', 'main');
    add(card,
      add(el('div', 'obw-brand'), add(el('span', 'obw-logo'), logo()), add(el('span', 'obw-name', 'QSO Log'), el('small', 'obw-sub', '业余无线电通联日志'))),
      add(el('div', 'obw-hero'), add(el('span', 'obw-badge'), warn('obw-badge-i')),
        add(el('div', 'obw-hero-t'), el('h1', 'obw-title', '请换一个浏览器打开'), el('p', 'obw-lead', 'QSO Log 不支持 Internet Explorer'))),
      el('p', 'obw-text', 'Internet Explorer 已于 2022 年 6 月' + RISK + '本应用用到的许多功能（录音解码、深色主题等）IE 也做不到。'));
    var url = location.href, box = el('div', 'obw-url'), input = el('input', 'obw-url-in'), copy = el('button', 'obw-btn obw-btn-dark', '复制地址');
    input.type = 'text'; input.readOnly = true; input.value = url; input.setAttribute('aria-label', '本页地址');
    input.onclick = function () { input.select(); };
    copy.type = 'button';
    copy.onclick = function () {
      var ok = false;
      try { ok = window.clipboardData ? window.clipboardData.setData('Text', url) : false; } catch (e) { ok = false; }
      if (!ok) { input.focus(); input.select(); try { ok = document.execCommand('copy'); } catch (e2) { ok = false; } }
      copy.innerHTML = ''; copy.appendChild(document.createTextNode(ok ? '已复制' : '请按 Ctrl+C 复制'));
    };
    add(box, input, copy);
    var steps = add(el('ol', 'obw-steps'),
      step(1, '打开新版 Microsoft Edge', 'Windows 10 / 11 自带：在开始菜单里搜索“Edge”。没有的话，打开“设置 → Windows 更新”装好更新就会有。'),
      step(2, '复制本页地址', '点下面的“复制地址”。'),
      step(3, '粘贴到新浏览器的地址栏，回车打开', '登录信息和日志都保存在服务器上，换浏览器不会丢。'));
    add(card, el('h2', 'obw-h2', '三步换浏览器'), steps, box,
      add(el('p', 'obw-alt'), document.createTextNode('也可以用 '), link('Chrome', 'https://www.google.com/chrome/'), document.createTextNode(' 或 '),
        link('Firefox', 'https://www.mozilla.org/firefox/'), document.createTextNode('，下载新版 Edge：'), link('microsoft.com/edge', 'https://www.microsoft.com/edge')));
    add(page, card);
    document.body.insertBefore(page, document.body.firstChild);
  }

  function showEdge() {
    try { if (sessionStorage.getItem('qsolog.oldEdgeOk') === '1') return; } catch (e) { /* 隐私模式等 */ }
    var card = el('div', 'obw-toast');
    card.setAttribute('role', 'alert');   // 读屏软件会念出来；不抢键盘焦点，免得打断正在输入的内容
    var title = el('b', 'obw-toast-t', '你在用旧版 Microsoft Edge'); title.id = 'obw-toast-t';
    var desc = el('p', 'obw-toast-d', '它已于 2021 年' + RISK + '部分显示和功能也可能不正常，建议换成新版 Edge。'); desc.id = 'obw-toast-d';
    var more = add(el('ol', 'obw-steps obw-steps-sm'),
      step(1, '打开“设置 → 更新和安全 → Windows 更新”', '装好更新后，旧版 Edge 会自动换成新版。'),
      step(2, '或者下载新版 Edge、Chrome、Firefox', '用新浏览器打开本页，登录信息和日志都在服务器上，不会丢。'));
    var how = el('button', 'obw-btn obw-btn-ghost', '怎么换？'), ok = el('button', 'obw-btn obw-btn-dark', '知道了，继续使用');
    how.type = 'button'; ok.type = 'button';
    how.setAttribute('aria-expanded', 'false');
    how.onclick = function () {
      var open = (' ' + card.className + ' ').indexOf(' obw-open ') < 0;
      card.className = open ? 'obw-toast obw-open' : 'obw-toast';
      how.setAttribute('aria-expanded', open ? 'true' : 'false');
      how.innerHTML = ''; how.appendChild(document.createTextNode(open ? '收起' : '怎么换？'));
    };
    ok.onclick = function () {
      try { sessionStorage.setItem('qsolog.oldEdgeOk', '1'); } catch (e) { /* 忽略 */ }
      if (card.parentNode) card.parentNode.removeChild(card);
    };
    add(card, add(el('div', 'obw-toast-head'), add(el('span', 'obw-badge obw-badge-sm'), warn('obw-badge-i')), title), desc, more,
      add(el('div', 'obw-actions'), how, ok));
    document.body.appendChild(card);
  }

  function show() { if (isIE) showIE(); else showEdge(); }
  if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
})();
