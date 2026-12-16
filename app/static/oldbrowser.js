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

  // 界面语言：这个脚本在最老的浏览器里也要能跑（不用 fetch、JSON 也可能没有），所以自带一张小翻译表。
  // 语言取自用户在设置里选的（localStorage 'qsolog.locale'），否则按浏览器语言；与 i18n.js 的规则一致。
  var LANG = (function () {
    var v = '';
    try { v = String(localStorage.getItem('qsolog.locale') || '').replace(/"/g, ''); } catch (e) { v = ''; }
    if (!v || v === 'auto') v = String(navigator.language || navigator.userLanguage || navigator.browserLanguage || 'en');
    v = v.toLowerCase();
    if (/^zh-(hant|tw|hk|mo)/.test(v)) return 'zht';
    if (/^zh/.test(v)) return 'zh';
    if (/^ja/.test(v)) return 'ja';
    return 'en';
  }());
  var T = {
    '业余无线电通联日志': ['業餘無線電通聯日誌', 'Amateur radio logbook', 'アマチュア無線ログ'],
    '请换一个浏览器打开': ['請換一個瀏覽器開啟', 'Please open this in another browser', '別のブラウザで開いてください'],
    '这个浏览器太旧，打不开 QSO Log': ['這個瀏覽器太舊，打不開 QSO Log', 'This browser is too old to run QSO Log', 'このブラウザは古すぎて QSO Log を開けません'],
    '旧浏览器大多已经停止安全更新，在里面登录、输入密码，可能泄露你的密码和日志数据；本应用用到的录音解码、深色主题等功能，它也做不到。': ['舊瀏覽器大多已經停止安全更新，在裡面登入、輸入密碼，可能洩露你的密碼和日誌資料；本應用用到的錄音解碼、深色主題等功能，它也做不到。', 'Most old browsers no longer get security updates, so signing in and typing passwords there may leak your password and log data; it also can\'t do things this app needs, such as decoding recordings or the dark theme.', '古いブラウザの多くはセキュリティ更新が終了しており、ログインやパスワード入力でパスワードやログのデータが漏れるおそれがあります。録音のデコードやダークテーマなど、本アプリに必要な機能も使えません。'],
    '三步换浏览器': ['三步換瀏覽器', 'Switch browsers in three steps', '3 ステップでブラウザを変更'],
    '打开一个新浏览器': ['開啟一個新瀏覽器', 'Open a modern browser', '新しいブラウザを開く'],
    '电脑上用新版 Edge、Chrome 或 Firefox；手机上用系统自带的浏览器。老式按键手机（功能机）打不开本应用，请换用电脑或智能手机。': ['電腦上用新版 Edge、Chrome 或 Firefox；手機上用系統內建的瀏覽器。老式按鍵手機（功能機）打不開本應用，請換用電腦或智慧型手機。', 'On a computer use the new Edge, Chrome or Firefox; on a phone use the built-in browser. Feature phones can\'t run this app; please use a computer or smartphone.', 'パソコンでは新しい Edge、Chrome、Firefox、スマートフォンでは標準のブラウザを使ってください。従来型の携帯電話では使えないので、パソコンかスマートフォンをお使いください。'],
    '记下本页地址': ['記下本頁網址', 'Note this page\'s address', 'このページのアドレスを控える'],
    '把地址栏里的网址抄下来。': ['把網址列裡的網址抄下來。', 'Copy down the address from the address bar.', 'アドレスバーの URL を控えてください。'],
    '在新浏览器里打开，照常登录': ['在新瀏覽器裡開啟，照常登入', 'Open it in the new browser and sign in as usual', '新しいブラウザで開き、いつもどおりログイン'],
    '登录信息和日志都保存在服务器上，换浏览器不会丢。': ['登入資訊和日誌都儲存在伺服器上，換瀏覽器不會遺失。', 'Your sign-in and logs are stored on the server, so nothing is lost when you switch browsers.', 'ログイン情報とログはサーバーに保存されているので、ブラウザを変えても失われません。'],
    '下载新浏览器：': ['下載新瀏覽器：', 'Download a new browser: ', '新しいブラウザをダウンロード：'],
    '浏览器版本较旧': ['瀏覽器版本較舊', 'Your browser is out of date', 'ブラウザのバージョンが古いです'],
    '可以继续使用，但个别按钮、表格的排版可能不太整齐。更新系统或浏览器后显示会更好（iPhone、iPad 请更新 iOS；安卓请更新“Android System WebView”或换用新版 Chrome）。': ['可以繼續使用，但個別按鈕、表格的排版可能不太整齊。更新系統或瀏覽器後顯示會更好（iPhone、iPad 請更新 iOS；Android 請更新「Android System WebView」或換用新版 Chrome）。', 'You can keep using it, but some buttons and tables may not line up neatly. Updating the system or browser will look better (on iPhone and iPad update iOS; on Android update “Android System WebView” or use a current Chrome).', 'このまま使えますが、一部のボタンや表の配置が崩れることがあります。システムやブラウザを更新すると表示が改善します（iPhone、iPad は iOS を更新、Android は「Android System WebView」を更新するか新しい Chrome をお使いください）。'],
    '知道了': ['知道了', 'Got it', '了解'],
    'QSO Log 不支持 Internet Explorer': ['QSO Log 不支援 Internet Explorer', 'QSO Log doesn\'t support Internet Explorer', 'QSO Log は Internet Explorer に対応していません'],
    'Internet Explorer 已于 2022 年 6 月停止支持，不再有安全更新。在里面登录、输入密码，可能泄露你的密码和日志数据。本应用用到的许多功能（录音解码、深色主题等）IE 也做不到。': ['Internet Explorer 已於 2022 年 6 月停止支援，不再有安全更新。在裡面登入、輸入密碼，可能洩露你的密碼和日誌資料。本應用用到的許多功能（錄音解碼、深色主題等）IE 也做不到。', 'Internet Explorer reached end of support in June 2022 and no longer gets security updates. Signing in and typing passwords there may leak your password and log data. Many features this app uses (decoding recordings, the dark theme, etc.) don\'t work in IE either.', 'Internet Explorer は 2022 年 6 月にサポートが終了し、セキュリティ更新もありません。ログインやパスワード入力でパスワードやログのデータが漏れるおそれがあります。本アプリが使う多くの機能（録音のデコード、ダークテーマなど）も IE では動きません。'],
    '打开新版 Microsoft Edge': ['開啟新版 Microsoft Edge', 'Open the new Microsoft Edge', '新しい Microsoft Edge を開く'],
    'Windows 10 / 11 自带：在开始菜单里搜索“Edge”，没有的话装好 Windows 更新就会有。Windows 7 / 8 请装 Chrome 或 Firefox。': ['Windows 10 / 11 內建：在開始選單裡搜尋「Edge」，沒有的話裝好 Windows 更新就會有。Windows 7 / 8 請裝 Chrome 或 Firefox。', 'It comes with Windows 10 / 11: search for “Edge” in the Start menu; if it isn\'t there, install Windows updates. On Windows 7 / 8, install Chrome or Firefox.', 'Windows 10 / 11 に標準搭載：スタートメニューで「Edge」を検索してください。見つからない場合は Windows Update を適用すると入ります。Windows 7 / 8 では Chrome か Firefox をインストールしてください。'],
    '复制地址': ['複製網址', 'Copy address', 'アドレスをコピー'],
    '本页地址': ['本頁網址', 'This page\'s address', 'このページのアドレス'],
    '已复制': ['已複製', 'Copied', 'コピーしました'],
    '请按 Ctrl+C 复制': ['請按 Ctrl+C 複製', 'Press Ctrl+C to copy', 'Ctrl+C でコピーしてください'],
    '点下面的“复制地址”，或者把地址栏里的网址抄下来。': ['點下面的「複製網址」，或者把網址列裡的網址抄下來。', 'Click “Copy address” below, or copy down the address from the address bar.', '下の「アドレスをコピー」を押すか、アドレスバーの URL を控えてください。'],
    '你在用旧版 Microsoft Edge': ['你在用舊版 Microsoft Edge', 'You\'re using the legacy Microsoft Edge', '旧版の Microsoft Edge をお使いです'],
    '它已于 2021 年停止支持，不再有安全更新。在里面登录、输入密码，可能泄露你的密码和日志数据。部分显示和功能也可能不正常，建议换成新版 Edge。': ['它已於 2021 年停止支援，不再有安全更新。在裡面登入、輸入密碼，可能洩露你的密碼和日誌資料。部分顯示和功能也可能不正常，建議換成新版 Edge。', 'It reached end of support in 2021 and no longer gets security updates. Signing in and typing passwords there may leak your password and log data. Some display and features may not work properly either; switching to the new Edge is recommended.', '2021 年にサポートが終了し、セキュリティ更新もありません。ログインやパスワード入力でパスワードやログのデータが漏れるおそれがあります。一部の表示や機能も正しく動かない場合があるので、新しい Edge への切り替えをおすすめします。'],
    '打开“设置 → 更新和安全 → Windows 更新”': ['開啟「設定 → 更新與安全性 → Windows Update」', 'Open “Settings → Update & Security → Windows Update”', '「設定 → 更新とセキュリティ → Windows Update」を開く'],
    '装好更新后，旧版 Edge 会自动换成新版。': ['裝好更新後，舊版 Edge 會自動換成新版。', 'After the updates are installed, the legacy Edge is replaced by the new one automatically.', '更新を適用すると、旧版 Edge は自動的に新しい Edge に置き換わります。'],
    '或者下载新版 Edge、Chrome、Firefox': ['或者下載新版 Edge、Chrome、Firefox', 'Or download the new Edge, Chrome or Firefox', 'または新しい Edge、Chrome、Firefox をダウンロード'],
    '用新浏览器打开本页，登录信息和日志都在服务器上，不会丢。': ['用新瀏覽器開啟本頁，登入資訊和日誌都在伺服器上，不會遺失。', 'Open this page in the new browser; your sign-in and logs are on the server and won\'t be lost.', '新しいブラウザでこのページを開いてください。ログイン情報とログはサーバーにあるので失われません。'],
    '怎么换？': ['怎麼換？', 'How?', '変更方法'],
    '知道了，继续使用': ['知道了，繼續使用', 'Got it, continue', '了解、このまま使う'],
    '收起': ['收起', 'Hide', '閉じる']
  };
  function t(s) { var r = T[s]; if (!r || LANG === 'zh') return s; return r[{ zht: 0, en: 1, ja: 2 }[LANG]] || s; }
  // 整页提示里写死在 index.html 的文字
  function localizePage(root) {
    if (LANG === 'zh' || !root) return;
    var tags = ['b', 'small', 'h1', 'h2', 'p', 'span'];
    for (var i = 0; i < tags.length; i++) {
      var list = root.getElementsByTagName(tags[i]);
      for (var j = 0; j < list.length; j++) {
        var n = list[j].firstChild;
        if (n && n.nodeType === 3 && T[n.nodeValue.replace(/^\s+|\s+$/g, '')]) n.nodeValue = t(n.nodeValue.replace(/^\s+|\s+$/g, ''));
      }
    }
    try { document.documentElement.lang = { zht: 'zh-Hant', en: 'en', ja: 'ja' }[LANG]; } catch (e) { /* 忽略 */ }
  }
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
    var title = el('b', 'obw-toast-t', t('浏览器版本较旧'));
    var desc = el('p', 'obw-toast-d', t('可以继续使用，但个别按钮、表格的排版可能不太整齐。更新系统或浏览器后显示会更好（iPhone、iPad 请更新 iOS；安卓请更新“Android System WebView”或换用新版 Chrome）。'));
    var ok = el('button', 'obw-btn obw-btn-dark', t('知道了'));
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

  // 整页提示：页面里已经写好，这里按浏览器换文字，再加上复制地址
  function showPage() {
    if (!$('obw-legacy')) return;
    addClass(document.documentElement, 'obw-old');   // app.css：整页只留提示
    localizePage($('obw-legacy'));
    if (isIE) {
      setText($('obw-lead'), t('QSO Log 不支持 Internet Explorer'));
      setText($('obw-text'), t('Internet Explorer 已于 2022 年 6 月停止支持，不再有安全更新。在里面登录、输入密码，可能泄露你的密码和日志数据。本应用用到的许多功能（录音解码、深色主题等）IE 也做不到。'));
      setText($('obw-s1-t'), t('打开新版 Microsoft Edge'));
      setText($('obw-s1-d'), t('Windows 10 / 11 自带：在开始菜单里搜索“Edge”，没有的话装好 Windows 更新就会有。Windows 7 / 8 请装 Chrome 或 Firefox。'));
    }
    var url = location.href, box = el('div', 'obw-url'), input = el('input', 'obw-url-in'), copy = el('button', 'obw-btn obw-btn-dark', t('复制地址'));
    try { input.type = 'text'; } catch (e) { /* 老 IE 不许改 type，默认就是文本框 */ }
    input.readOnly = true; input.value = url; input.setAttribute('aria-label', t('本页地址'));
    input.onclick = function () { input.select(); };
    try { copy.type = 'button'; } catch (e2) { /* 同上 */ }
    copy.onclick = function () {
      var ok = false;
      try { ok = window.clipboardData ? window.clipboardData.setData('Text', url) : false; } catch (e) { ok = false; }
      if (!ok) { input.focus(); input.select(); try { ok = document.execCommand('copy'); } catch (e3) { ok = false; } }
      setText(copy, ok ? t('已复制') : t('请按 Ctrl+C 复制'));
    };
    setText($('obw-s2-d'), t('点下面的“复制地址”，或者把地址栏里的网址抄下来。'));
    var slot = $('obw-url-slot');
    if (slot) add(slot, add(box, input, copy));
  }

  // 旧版 Edge：右下角提示卡片
  function showEdge() {
    try { if (sessionStorage.getItem('qsolog.oldEdgeOk') === '1') return; } catch (e) { /* 隐私模式等 */ }
    var card = el('div', 'obw-toast');
    card.setAttribute('role', 'alert');   // 读屏软件会念出来；不抢键盘焦点，免得打断正在输入的内容
    var title = el('b', 'obw-toast-t', t('你在用旧版 Microsoft Edge')); title.id = 'obw-toast-t';
    var desc = el('p', 'obw-toast-d', t('它已于 2021 年停止支持，不再有安全更新。在里面登录、输入密码，可能泄露你的密码和日志数据。部分显示和功能也可能不正常，建议换成新版 Edge。')); desc.id = 'obw-toast-d';
    var more = add(el('ol', 'obw-steps obw-steps-sm'),
      step(t('打开“设置 → 更新和安全 → Windows 更新”'), t('装好更新后，旧版 Edge 会自动换成新版。')),
      step(t('或者下载新版 Edge、Chrome、Firefox'), t('用新浏览器打开本页，登录信息和日志都在服务器上，不会丢。')));
    var how = el('button', 'obw-btn obw-btn-ghost', t('怎么换？')), ok = el('button', 'obw-btn obw-btn-dark', t('知道了，继续使用'));
    how.type = 'button'; ok.type = 'button';
    how.setAttribute('aria-expanded', 'false');
    how.onclick = function () {
      var open = (' ' + card.className + ' ').indexOf(' obw-open ') < 0;
      card.className = open ? 'obw-toast obw-open' : 'obw-toast';
      how.setAttribute('aria-expanded', open ? 'true' : 'false');
      setText(how, open ? t('收起') : t('怎么换？'));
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
