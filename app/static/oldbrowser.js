/* 老浏览器提示：Internet Explorer 和旧版 Microsoft Edge（EdgeHTML 内核）都已停止安全更新。
 * IE 无法运行本应用（缺少 fetch、Promise、Web Audio、CSS 变量等），直接显示提示页；
 * 旧版 Edge 可以用，但部分显示和功能不正常，顶部提示一次，可以关掉继续用。
 * 只用最老的 JavaScript 写法，保证在 IE 里也能执行；其他浏览器里什么都不做。 */
(function () {
  var ua = navigator.userAgent || '';
  var isIE = !!document.documentMode || /Trident\/|MSIE /.test(ua);
  var isOldEdge = !isIE && /Edge\/\d+/.test(ua);   // 新版 Edge 的标识是“Edg/”，不受影响
  if (!isIE && !isOldEdge) return;
  window.QSO_OLD_BROWSER = isIE ? 'ie' : 'edge';
  var risk = '这个浏览器已不再有安全更新，继续使用可能泄露你的密码和日志数据。';
  var how = '请改用新版 Microsoft Edge（Windows 10 / 11 自带，在开始菜单搜索“Edge”；也可以通过 Windows 更新获得）、Chrome 或 Firefox 打开本页。';
  function el(tag, cls, text) { var e = document.createElement(tag); e.className = cls; if (text) e.appendChild(document.createTextNode(text)); return e; }
  function show() {
    var box;
    if (isIE) {
      document.body.className += ' old-ie';
      box = el('div', 'ob-page');
      box.appendChild(el('h1', 'ob-title', 'QSO Log 不支持 Internet Explorer'));
      box.appendChild(el('p', 'ob-text', 'Internet Explorer 已于 2022 年停止支持。' + risk));
      box.appendChild(el('p', 'ob-text', how));
      box.appendChild(el('p', 'ob-url', location.href));
      document.body.insertBefore(box, document.body.firstChild);
      return;
    }
    try { if (sessionStorage.getItem('qsolog.oldEdgeOk') === '1') return; } catch (e) { /* 隐私模式等 */ }
    box = el('div', 'ob-bar');
    box.setAttribute('role', 'alert');
    box.appendChild(el('span', 'ob-bar-text', '你在用旧版 Microsoft Edge，它已于 2021 年停止支持。' + risk + '部分显示和功能可能不正常。' + how));
    var btn = el('button', 'ob-bar-btn', '知道了，继续使用');
    btn.type = 'button';
    btn.onclick = function () {
      try { sessionStorage.setItem('qsolog.oldEdgeOk', '1'); } catch (e) { /* 忽略 */ }
      if (box.parentNode) box.parentNode.removeChild(box);
    };
    box.appendChild(btn);
    document.body.insertBefore(box, document.body.firstChild);
  }
  if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
})();
