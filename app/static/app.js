/* QSO Log — front-end. Vanilla JS, no build step, no external requests. */
// 界面语言就绪（翻译表下载好）之后再运行：下面建常量表时就要用到 _()
(function (go) { if (window.QSOI18n && window.QSOI18n.ready) window.QSOI18n.ready.then(go, go); else go(); })(function () {
  'use strict';
  // Internet Explorer 运行不了本应用（oldbrowser.js 已显示提示页），这里不再往下执行
  if (window.QSO_OLD_BROWSER === 'ie' || window.QSO_OLD_BROWSER === 'old') return;   // 跑不动本应用的浏览器：只显示换浏览器提示（oldbrowser.js）

  // 界面文字：_('简体原文', { 占位符 })，见 i18n.js
  // N_('原文')：只标记“这是要翻译的原文”（给提取脚本看），不翻译；用在先选好原文、再交给 _() 的地方
  function N_(s) { return s; }
  // 地名显示：记录里存简体地名，显示时按界面语言换写法（数据不变）
  // 服务器初建时给的默认名称（用户没改过时按界面语言显示；改过的名称原样显示）
  var DEFAULT_NAMES = {}; [N_('固定台'), N_('主电台'), N_('地址'), N_('车载'), N_('便携'), N_('野外'), N_('MCP 密钥')].forEach(function (n) { DEFAULT_NAMES[n] = 1; });
  function dn(name) { return DEFAULT_NAMES[name] ? _(name) : (name || ''); }
  var P = window.QSOI18n && window.QSOI18n.place ? window.QSOI18n.place : function (x) { return x == null ? '' : String(x); };
  // 地名输入框（国家、省、市、区县）：框里显示当前语言的写法，程序读写的仍是简体原名。
  // 只换这几个框的 value：写入时记下原名、显示译名；读出时译名换回原名，用户自己输入的译名按地名表反查，查不到原样。
  (function () {
    var I = window.QSOI18n, desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement && HTMLInputElement.prototype, 'value');
    if (!I || !I.unplace || !I.hasPlaces || !I.hasPlaces() || !desc || !desc.get || !document.documentElement.addEventListener) return;
    var SEL = 'input[data-combo="country"],input[data-combo="province"],input[data-combo="city"],input[data-combo="district"]';
    // 反查只认这一栏该有的地名：国家栏只认国家，省、市、区县栏只认国内区划（不会把美国的 Georgia 认成格鲁吉亚）
    function kindOk(kind) {
      return function (name) {
        if (kind === 'country') return !GEO.countries || GEO.countries.some(function (c) { return c.n === name; });
        var R = GEO.regions; if (!R) return true;
        if (kind === 'province') return !!(R[name] || R[fullProvince(name)]);
        return Object.keys(R).some(function (p) { return Object.keys(R[p]).some(function (c) { return kind === 'city' ? c === name : R[p][c].indexOf(name) >= 0; }); });
      };
    }
    function install(el) {
      if (el.__placeV) return;
      el.__placeV = true;
      var raw = desc.get.call(el);
      Object.defineProperty(el, 'value', {
        configurable: true,
        get: function () {
          var shown = desc.get.call(this), v = this.getAttribute('data-place-v');
          if (v != null && shown === P(v)) return v;
          var back = I.unplace(shown, kindOk(this.getAttribute('data-combo')));
          return back != null ? back : shown;
        },
        set: function (x) {
          x = x == null ? '' : String(x);
          var shown = P(x);
          if (shown !== x) this.setAttribute('data-place-v', x); else this.removeAttribute('data-place-v');
          desc.set.call(this, shown);
        }
      });
      if (raw) el.value = raw;
    }
    function scan(root) {
      if (!root || root.nodeType !== 1) return;
      if (root.matches && root.matches(SEL)) install(root);
      if (root.querySelectorAll) Array.prototype.forEach.call(root.querySelectorAll(SEL), install);
    }
    scan(document.body);
    if (window.MutationObserver) new MutationObserver(function (list) { list.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, scan); }); })
      .observe(document.body, { childList: true, subtree: true });
    // 读数据的代码有时就在渲染之后同一刻，等不到 MutationObserver：聚焦、取值前再补一次
    document.addEventListener('focusin', function (e) { if (e.target && e.target.matches && e.target.matches(SEL)) install(e.target); }, true);
    window.QSOPlaceInputs = scan;
  })();
  var _ = window.QSOI18n ? window.QSOI18n.t : function (s, v) { return v ? String(s).replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; }) : s; };
  // 样式表里由 ::before / ::after 显示的文字，按当前语言放进 CSS 变量
  (function () {
    var q = function (x) { return '"' + String(x).replace(/["\\]/g, '\\$&') + '"'; };
    var st = document.documentElement.style;
    st.setProperty('--t-none', q(_('暂无')));
    st.setProperty('--t-expires', q(_('到期') + ' '));
    st.setProperty('--t-last-used', q(_('最近') + ' '));
    st.setProperty('--t-img-missing', q(_('图片文件缺失')));
  })();

  // ================================================================== 基础数据
  var BANDS = [
    ['2190m', 0.1357, 0.1378], ['630m', 0.472, 0.479], ['160m', 1.8, 2.0], ['80m', 3.5, 4.0],
    ['60m', 5.06, 5.45], ['40m', 7.0, 7.3], ['30m', 10.1, 10.15], ['20m', 14.0, 14.35],
    ['17m', 18.068, 18.168], ['15m', 21.0, 21.45], ['12m', 24.89, 24.99], ['10m', 28.0, 29.7],
    ['6m', 50.0, 54.0], ['4m', 70.0, 71.0], ['2m', 144.0, 148.0], ['1.25m', 222.0, 225.0],
    ['70cm', 420.0, 450.0], ['33cm', 902.0, 928.0], ['23cm', 1240.0, 1300.0], ['13cm', 2300.0, 2450.0],
    ['9cm', 3300.0, 3500.0], ['6cm', 5650.0, 5925.0], ['3cm', 10000.0, 10500.0]
  ];
  var BAND_LOW = {};
  BANDS.forEach(function (b) { BAND_LOW[b[0]] = b[1]; });
  var BAND_DEFAULT_FREQ = {
    '160m': 1.84, '80m': 3.573, '60m': 5.357, '40m': 7.074, '30m': 10.136, '20m': 14.074, '17m': 18.1,
    '15m': 21.074, '12m': 24.915, '10m': 28.074, '6m': 50.313, '2m': 144.174, '70cm': 432.174
  };
  var MODES = ['SSB', 'CW', 'FM', 'AM', 'FT8', 'FT4', 'RTTY', 'PSK31', 'JS8', 'Q65', 'MSK144', 'JT65',
    'SSTV', 'PKT', 'DMR', 'C4FM', 'D-STAR', 'M17', 'FREEDV', 'OLIVIA', 'MFSK', 'USB', 'LSB'];
  var QUICK_MODES = ['SSB', 'CW', 'FM', 'FT8', 'FT4'];
  var VOICE_DIGI = { FM: 1, DMR: 1, C4FM: 1, 'D-STAR': 1, M17: 1, AM: 1 };
  var PHONE = { SSB: 1, FM: 1, AM: 1, USB: 1, LSB: 1, DMR: 1, C4FM: 1, 'D-STAR': 1, M17: 1, FREEDV: 1 };
  var CWLIKE = { CW: 1, RTTY: 1, PSK31: 1, OLIVIA: 1 };
  var QSL_OPTS = [['', '—'], ['N', _('否')], ['Y', _('是')], ['R', _('已请求')], ['Q', _('排队中')], ['I', _('忽略')]];
  var QSL_VIA_OPTS = [['', '—'], ['B', _('卡片局')], ['D', _('直邮')], ['E', _('电子')], ['M', _('经管理员')]];
  var CONT_OPTS = [['', _('自动')], ['AS', _('亚洲')], ['EU', _('欧洲')], ['NA', _('北美洲')], ['SA', _('南美洲')], ['AF', _('非洲')], ['OC', _('大洋洲')], ['AN', _('南极洲')]];
  var PROP_OPTS = [['', '—'], ['F2', _('F2 电离层')], ['ES', _('Es 偶发 E 层')], ['TEP', _('跨赤道')], ['GWAVE', _('地波')],
    ['LOS', _('视距')], ['TR', _('对流层')], ['MS', _('流星余迹')], ['EME', _('月面反射')], ['AUR', _('极光')], ['AUE', _('极光 E')],
    ['BS', _('后向散射')], ['RS', _('雨散射')], ['FAI', _('场向不规则体')], ['ION', _('电离层散射')], ['IRL', _('激光')], ['ECH', _('回波')]];
  var VIA_OPTS = [['', _('直频')], ['RPT', _('中继')], ['SAT', _('卫星')], ['NET', _('网络')]];
  var VIA_NAME = { '': _('直频'), RPT: _('中继'), SAT: _('卫星'), NET: _('网络') };
  var SATS = ['ISS', 'SO-50', 'AO-91', 'AO-7', 'AO-27', 'RS-44', 'IO-117', 'CAS-4A', 'CAS-4B', 'CAS-5A', 'CAS-6',
    'XW-2A', 'TEVEL', 'PO-101', 'FO-29', 'QO-100'];
  var LICENSE_RULES = {
    A: { label: _('A 类'), hf: null, vhf: 25, strict: false, max: 3000 },
    B: { label: _('B 类'), hf: 15, vhf: 25, strict: true, max: null },
    B_OLD: { label: _('B 类（2024-03-01 前取得）'), hf: 100, vhf: 25, strict: false, max: null },
    C: { label: _('C 类'), hf: 1000, vhf: 25, strict: false, max: null }
  };

  var BAND_GROUPS = [
    ['LF', _('LF / MF · 长波与中波'), ['2190m', '630m', '160m']],
    ['HF', _('HF · 短波'), ['80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m']],
    ['VHF', _('VHF · 甚高频'), ['6m', '4m', '2m', '1.25m']],
    ['UHF', _('UHF · 特高频'), ['70cm', '33cm', '23cm', '13cm']],
    ['SHF', _('SHF · 微波'), ['9cm', '6cm', '3cm']]
  ];
  var MODE_GROUPS = [
    [_('话音'), ['SSB', 'USB', 'LSB', 'FM', 'AM']],
    [_('等幅报'), ['CW']],
    [_('数字'), ['FT8', 'FT4', 'JS8', 'Q65', 'MSK144', 'JT65', 'RTTY', 'PSK31', 'OLIVIA', 'MFSK', 'SSTV', 'PKT']],
    [_('数字话音'), ['DMR', 'C4FM', 'D-STAR', 'M17', 'FREEDV']]
  ];
  var PROVINCE_GROUPS = [
    [_('1 区'), ['北京市']], [_('2 区'), ['黑龙江省', '吉林省', '辽宁省']], [_('3 区'), ['天津市', '内蒙古自治区', '河北省', '山西省']],
    [_('4 区'), ['上海市', '山东省', '江苏省']], [_('5 区'), ['浙江省', '江西省', '福建省']], [_('6 区'), ['安徽省', '河南省', '湖北省']],
    [_('7 区'), ['湖南省', '广东省', '广西壮族自治区', '海南省']], [_('8 区'), ['四川省', '重庆市', '贵州省', '云南省']],
    [_('9 区'), ['陕西省', '甘肃省', '宁夏回族自治区', '青海省']], [_('0 区'), ['新疆维吾尔自治区', '西藏自治区']],
    [_('港澳台地区'), ['香港特别行政区', '澳门特别行政区', '台湾省']]
  ];
  // 各省无线电管理职能所在部门。第三列为 true 的已在官方页面核实，其余按现行机构名称列出，请以证书为准。
  var AUTHORITIES = [
    ['北京市', '北京市经济和信息化局', true], ['天津市', '天津市工业和信息化局'], ['河北省', '河北省工业和信息化厅', true],
    ['山西省', '山西省工业和信息化厅'], ['内蒙古自治区', '内蒙古自治区工业和信息化厅'], ['辽宁省', '辽宁省工业和信息化厅'],
    ['吉林省', '吉林省工业和信息化厅'], ['黑龙江省', '黑龙江省工业和信息化厅'], ['上海市', '上海市经济和信息化委员会'],
    ['江苏省', '江苏省工业和信息化厅'], ['浙江省', '浙江省经济和信息化厅', true], ['安徽省', '安徽省经济和信息化厅'],
    ['福建省', '福建省工业和信息化厅', true], ['江西省', '江西省工业和信息化厅'], ['山东省', '山东省工业和信息化厅'],
    ['河南省', '河南省工业和信息化厅'], ['湖北省', '湖北省经济和信息化厅', true], ['湖南省', '湖南省工业和信息化厅'],
    ['广东省', '广东省工业和信息化厅'], ['广西壮族自治区', '广西壮族自治区工业和信息化厅'], ['海南省', '海南省工业和信息化厅', true],
    ['重庆市', '重庆市经济和信息化委员会'], ['四川省', '四川省经济和信息化厅'], ['贵州省', '贵州省工业和信息化厅'],
    ['云南省', '云南省工业和信息化厅'], ['西藏自治区', '西藏自治区经济和信息化厅'], ['陕西省', '陕西省工业和信息化厅'],
    ['甘肃省', '甘肃省工业和信息化厅'], ['青海省', '青海省工业和信息化厅'], ['宁夏回族自治区', '宁夏回族自治区工业和信息化厅'],
    ['新疆维吾尔自治区', '新疆维吾尔自治区工业和信息化厅']
  ];
  var REGION_PROVINCE = { '中国香港': '香港特别行政区', '中国澳门': '澳门特别行政区', '中国台湾': '台湾省' };
  var CHINA_NAMES = { '中国': 1, '中国香港': 1, '中国澳门': 1, '中国台湾': 1 };
  function provShort(p) {
    return String(p || '').replace('特别行政区', '').replace('维吾尔自治区', '').replace('壮族自治区', '')
      .replace('回族自治区', '').replace('自治区', '').replace(/[省市]$/, '');
  }
  var SHORT_TO_FULL = { '中国台湾': '台湾省', '中国香港': '香港特别行政区', '中国澳门': '澳门特别行政区', '内蒙': '内蒙古自治区' };
  PROVINCE_GROUPS.forEach(function (g) { g[1].forEach(function (p) { SHORT_TO_FULL[provShort(p)] = p; }); });
  function fullProvince(p) { p = String(p || '').trim(); return SHORT_TO_FULL[p] || p; }
  // 省市区与国家数据（/static/regions.json、/static/countries.json，启动后异步载入）
  var GEO = { regions: null, countries: null, pinyin: null };
  function loadGeo() {
    var pre = window.QSOLOG_DATA;
    if (pre) { GEO.regions = pre.regions; GEO.countries = pre.countries; GEO.pinyin = pre.pinyin; return; }
    ['regions', 'countries', 'pinyin'].forEach(function (k) {
      fetch('/static/' + k + '.json', { credentials: 'same-origin' }).then(function (r) { return r.json(); })
        .then(function (d) { GEO[k] = d; }).catch(function () { /* 下拉会显示“可以直接输入” */ });
    });
  }
  function pyKeys(name) { var p = GEO.pinyin && GEO.pinyin[name]; return p ? [name, p[0], p[1]] : [name]; }
  function cityFrozen(prov) {
    var r = GEO.regions && GEO.regions[prov];
    return !!(r && Object.keys(r).length === 1 && r[''] !== undefined);
  }
  var CTCSS_ALL = [67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2, 110.9,
    114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 150.0, 151.4, 156.7, 159.8, 162.2, 165.5, 167.9, 171.3,
    173.8, 177.3, 179.9, 183.5, 186.2, 189.9, 192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7, 229.1, 233.6,
    241.8, 250.3, 254.1];
  var DCS_CODES = ('023 025 026 031 032 036 043 047 051 053 054 065 071 072 073 074 114 115 116 122 125 131 132 134 143 ' +
    '145 152 155 156 162 165 172 174 205 212 223 225 226 243 244 245 246 251 252 255 261 263 265 266 271 274 306 311 ' +
    '315 325 331 332 343 346 351 356 364 365 371 411 412 413 423 431 432 445 446 452 454 455 462 464 465 466 503 506 ' +
    '516 523 526 532 546 565 606 612 624 627 631 632 654 662 664 703 712 723 731 732 734 743 754').split(' ');
  var OFFSETS = ['-5.000', '+5.000', '-0.600', '+0.600', '-1.600', '+1.600', '-7.600', '0.000'];
  function bandHint(name) {
    var lo = BAND_LOW[name];
    if (lo < 1) return Math.round(lo * 1000) + ' kHz';
    if (lo >= 1000) return (lo / 1000).toFixed(1).replace(/\.0$/, '') + ' GHz';
    return lo + ' MHz';
  }
  function bandOptions(withCats) {
    return BAND_GROUPS.map(function (g) {
      return '<optgroup label="' + g[1] + '">' + (withCats ? '<option value="cat:' + g[0] + _('">全部 ') + g[0] + '</option>' : '') +
        g[2].map(function (b) { return '<option value="' + b + '">' + b + '\u3000' + bandHint(b) + '</option>'; }).join('') + '</optgroup>';
    }).join('');
  }
  var MODE_NAMES = {
    SSB: _('单边带'), USB: _('上边带'), LSB: _('下边带'), FM: _('调频'), AM: _('调幅'), CW: _('等幅报'), PKT: _('数据包 / APRS'),
    FT8: _('弱信号数字'), FT4: _('弱信号数字（快速）'), JS8: _('键盘通信数字'), Q65: _('弱信号（散射 / 月面反射）'),
    MSK144: _('流星余迹'), JT65: _('弱信号数字'), RTTY: _('无线电传'), PSK31: _('相移键控'), OLIVIA: _('多音频移键控'),
    MFSK: _('多频移键控'), SSTV: _('慢扫描电视'), DMR: _('数字移动无线电'), C4FM: _('四电平调频（数字话音）'),
    'D-STAR': _('数字话音'), M17: _('开源数字话音'), FREEDV: _('开源数字话音（短波）')
  };
  function modeLabel(m) { return MODE_NAMES[m] ? m + ' · ' + MODE_NAMES[m] : m; }
  function modeOptions() {
    return MODE_GROUPS.map(function (g) {
      return '<optgroup label="' + g[0] + '">' + g[1].map(function (m) {
        return '<option value="' + m + '">' + esc(modeLabel(m)) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
  }
  // 下拉组件的选项来源
  function prefixOf(input) { return /^my_/.test(input.name || '') ? 'my_' : ''; }
  // 自动识别的国家、省份显示在占位文字里（按界面语言换了写法），原值另存在 data-auto-v，读数据时用它
  function autoVal(el) { return el ? (el.getAttribute('data-auto-v') || (el.getAttribute('data-auto') ? el.placeholder : '')) : ''; }
  function setAuto(el, v) { el.value = ''; el.placeholder = P(v); el.setAttribute('data-auto', '1'); el.setAttribute('data-auto-v', v); }
  function clearAuto(el) { el.placeholder = ''; el.removeAttribute('data-auto'); el.removeAttribute('data-auto-v'); }
  function countryOf(form) {
    var c = form.elements.country;
    return c ? (c.value.trim() || autoVal(c) || c.placeholder || '') : '';
  }
  function provOf(form, prefix) {
    var el = form.elements[prefix + 'province'];
    if (!el) return '';
    return fullProvince(el.value.trim() || autoVal(el));
  }
  var COMBO = {
    net: function () {
      var mine = ((Net.info || {}).nets || []).map(function (x) { return { v: x.name, hint: _('{0} 条', [x.n]) }; });
      return mine.length ? [{ label: _('参加过的点名'), items: mine }] : [];
    },
    contest: function () {
      var mine = ((Contest.info || {}).contests || []).map(function (x) { return { v: x.id, hint: _('{0} 条', [x.n]) }; });
      var common = ['CQ-WW-SSB', 'CQ-WW-CW', 'CQ-WW-RTTY', 'CQ-WPX-SSB', 'CQ-WPX-CW', 'ARRL-DX-SSB', 'ARRL-DX-CW', 'IARU-HF', 'WAE-DX-CW', 'ALL-ASIAN-DX-CW', 'ALL-ASIAN-DX-SSB', 'CQ-WW-DIGI', 'FT8-RU']
        .filter(function (x) { return !mine.some(function (m) { return m.v === x; }); }).map(function (x) { return { v: x }; });
      return (mine.length ? [{ label: _('我的比赛'), items: mine }] : []).concat([{ label: _('常见比赛（Cabrillo 名称）'), items: common }]);
    },
    province: function (input) {
      if (!prefixOf(input) && countryOf(input.form) && !CHINA_NAMES[countryOf(input.form)]) return [];
      return PROVINCE_GROUPS.map(function (g) {
        return { label: g[0], grid: true, items: g[1].map(function (p) { return { v: p, label: P(provShort(p)), keys: pyKeys(p).concat([P(p)]) }; }) };
      });
    },
    city: function (input) {
      var prov = provOf(input.form, prefixOf(input)), r = GEO.regions && GEO.regions[prov];
      if (!r) return [];
      return [{ label: P(prov), grid: true, items: Object.keys(r).filter(Boolean).map(function (c) { return { v: c, label: P(c), keys: pyKeys(c).concat([P(c)]) }; }) }];
    },
    district: function (input) {
      var pre = prefixOf(input), prov = provOf(input.form, pre), r = GEO.regions && GEO.regions[prov];
      if (!r) return [];
      var city = input.form.elements[pre + 'city'].value.trim();
      if (r[city]) return [{ label: P(city || prov), grid: true, items: r[city].map(function (d) { return { v: d, label: P(d), keys: [P(d)] }; }) }];
      return Object.keys(r).map(function (c) {
        return { label: P(c || prov), grid: true, items: r[c].map(function (d) { return { v: d, label: P(d), keys: [P(d)], city: c }; }) };
      });
    },
    country: function () {
      var list = GEO.countries || [], groups = { cn: [], iso: [], dx: [] };
      list.forEach(function (c) {
        groups[c.g].push({ v: c.n, label: P(c.n), hint: c.a2 || '', keys: [c.py, c.ab, c.a2, c.a3, c.en, P(c.n)] });
      });
      return [{ label: P('中国'), items: groups.cn }, { label: _('国家与地区（按拼音排序）'), items: groups.iso },
        { label: _('业余无线电实体（DXCC，非 ISO 国家）'), items: groups.dx }].filter(function (g) { return g.items.length; });
    },
    // 核发机构：按证书版本与等级把相关的一组放在最前
    authority: function (input) {
      var prov = { label: _('省级无线电管理机构 · 新版 A、B 类证书、电台执照'), items: AUTHORITIES.map(function (a) {
        return { v: a[1], hint: a[2] ? provShort(a[0]) : _('{0} · 以证书为准', [provShort(a[0])]), keys: [a[0], provShort(a[0])] };
      }) };
      var national = { label: _('国家层面 · C 类证书（新旧版）、15W 以上短波电台'), items: [
        { v: _('中国无线电协会业余无线电分会'), hint: _('C 类考核与换发组织单位') },
        { v: _('工业和信息化部无线电管理局'), hint: _('国家无线电管理机构 · 以证书为准') }
      ] };
      var old = { label: _('旧版证书 · A、B、C 类统一核发'), items: [{ v: _('中国无线电协会'), hint: _('旧版《中国无线电协会业余电台操作证书》') }] };
      var box = input.closest && input.closest('.cert-grid');
      if (!box) return [prov, national, old];
      var c = readCert(box);
      if (c.version === 'old') return [old, national, prov];
      if (c['class'] === 'C') return [national, prov, old];
      return [prov, national, old];
    },
    license: function () {
      return [{ label: _('电台执照'), items: (App.settings.licenses || []).map(function (l) {
        return { v: l.number || l.call, hint: [l.call, l.primary ? _('主执照') : ''].filter(Boolean).join(' · ') };
      }) }];
    },
    mycall: function () {
      var me = App.settings.me || {}, items = [];
      if (me.call) items.push({ v: me.call, hint: _('主呼号') });
      (me.calls || []).forEach(function (c) { items.push({ v: c.call, hint: c.label || _('异地 / 海外') }); });
      return items.length ? [{ label: _('我的呼号'), items: items }] : [];
    },
    operator: function () {
      var me = App.settings.me || {};
      var items = [{ v: '', label: _('本人'), hint: me.call || '', op: null }].concat((App.settings.operators || []).map(function (o) {
        return { v: o.name || o.call, hint: o.trainee ? _('实习{0}', [o.call ? ' · ' + o.call : '']) : o.call, op: o, keys: [o.call] };
      }));
      return [{ label: _('操作员'), items: items }];
    },
    opcall: function (input) {
      var name = input.form.elements.operator_name.value.trim();
      var o = (App.settings.operators || []).filter(function (x) { return (x.name || x.call) === name; })[0];
      if (!o) return [];
      var items = (o.call ? [{ v: o.call, hint: _('主呼号') }] : []).concat((o.calls || []).map(function (c) { return { v: c.call, hint: c.label }; }));
      return items.length ? [{ label: o.name || o.call, items: items }] : [];
    },
    rig: function () {
      return [{ label: _('我的设备'), items: (App.settings.rigs || []).map(function (r) { return { v: r.name, hint: r.sn ? 'SN ' + r.sn : '' }; }) }];
    },
    antenna: function () {
      return [{ label: _('我的天线'), items: (App.settings.antennas || []).map(function (a) { return { v: a.name, hint: a.note }; }) }];
    },
    address: function () {
      return [{ label: _('常用地址'), items: (App.settings.addresses || []).map(function (a) {
        return { v: a.name, hint: (a.home ? _('固定台 · ') : '') + place(a), addr: a };
      }) }];
    },
    tone: function () {
      return [{ label: _('CTCSS 模拟亚音（Hz）'), grid: true, items: CTCSS_ALL.map(function (t) { return { v: t.toFixed(1) }; }) },
        { label: _('DCS 数字亚音'), grid: true, items: DCS_CODES.map(function (c) { return { v: 'D' + c + 'N' }; }) }];
    },
    sat: function () {
      var F = window.QSOFamous;
      if (!F) return [{ label: _('常见业余卫星'), grid: true, items: SATS.map(function (t) { return { v: t }; }) }];
      return [{ label: _('在用卫星（AMSAT，{0} 核对）', [F.SATS_CHECKED]), items: F.SATS.map(function (t) {
        return { v: t.name, hint: (t.type === 'fm' ? _('FM 中继 ') : _('线性 ')) + t.mode + (t.st === 'weak' ? _(' · 不稳定') : '') };
      }) }, { label: _('已失效（补记旧通联用）'), grid: true, items: F.OLD_SATS.map(function (t) { return { v: t }; }) }];
    },
    repeater: function (input) {
      if (input.form && formState(input.form).via !== 'RPT') return null;
      var mine = (App.settings.repeaters || []).map(function (r) {
        return { v: r.name, hint: repHint({ freq_rx: r.freq_rx, offset: r.freq ? fmtOff(r.freq - r.freq_rx) : '', ctcss: r.ctcss, modes: [r.mode || 'FM'] }),
          keys: [String(r.freq_rx)], rep: { freq_rx: r.freq_rx, freq: r.freq || r.freq_rx, ctcss: r.ctcss, ctcss_rx: r.ctcss_rx, modes: [r.mode || 'FM'] } };
      });
      var dir = function (list) {
        return list.map(function (r) {
          return { v: r.call + (r.place ? ' ' + r.place.split(' ').slice(-1)[0] : ''), label: r.call + (r.place ? ' · ' + r.place : ''),
            hint: repHint(r) + (r.status ? ' · ' + r.status : ''), keys: [r.call, r.place, r.freq_rx, r.freq], rep: r };
        });
      };
      var d = RepDir.data || { builtin: { items: [] }, imported: { items: [] } };
      return [{ label: _('常用中继'), items: mine }, { label: _('导入的中继{0}', [d.imported.name ? '（' + d.imported.name + '）' : '']), items: dir(d.imported.items), limit: 40 },
        { label: _('内置中继目录（公开信息，仅供参考）'), items: dir(d.builtin.items), limit: 40 }];
    },
    offset: function () {
      return [{ label: _('常用频差（MHz，发射 − 接收）'), items: OFFSETS.map(function (o) { return { v: o, hint: o === '0.000' ? _('同频') : '' }; }) }];
    }
  };

  // ================================================================== 表单字段定义
  function isSWL(s) { return s.type === 'SWL'; }
  function moved(s) { return s.via === 'RPT' || s.via === 'SAT'; }
  function viaIn() { var a = arguments; return function (s) { for (var i = 0; i < a.length; i++) if (s.via === a[i]) return true; return false; }; }

  var SECTIONS = [
    { id: 'core', fields: [
      { k: 'date', label: _('日期'), note: 'UTC', type: 'date', mono: true, cls: 'span-2 m-half' },
      { k: 'time', label: _('时间'), note: 'UTC', type: 'time', mono: true, cls: 'span-2 m-half', live: true },
      { k: 'freq', label: function (s) { return moved(s) ? _('发射频率') : _('频率'); },
        note: function (s) { return moved(s) ? _('上行 MHz') : 'MHz'; },
        type: 'num', mono: true, ph: function (s) { return moved(s) ? '' : '14.074'; }, max: 12, anchor: true,
        cls: function (s) { return s.via === 'SAT' ? 'span-3 m-half' : 'span-2 m-half'; } },
      { k: 'band', label: _('波段'), type: 'band', cls: function (s) { return !moved(s) && isSWL(s) ? 'span-3 m-half' : 'span-2 m-half'; } },
      { k: 'mode', label: _('模式'), type: 'mode', cls: function (s) {
        if (moved(s)) return isSWL(s) ? 'span-6 m-half' : 'span-3 m-half';
        return isSWL(s) ? 'span-3 m-half' : 'span-2 m-half';
      } },
      { k: 'power', label: _('功率'), note: 'W', type: 'num', mono: true, max: 8, hint: true,
        cls: function (s) { return moved(s) ? 'span-3 m-half' : 'span-2 m-half'; },
        when: function (s) { return !isSWL(s); } },
      { k: '_chips', type: 'chips', cls: 'span-6', logOnly: true }
    ] },
    { id: 'link', icon: function (s) { return { RPT: 'i-tower', SAT: 'i-sat', NET: 'i-globe' }[s.via] || 'i-tower'; },
      title: function (s) { return _('{0}信息', [VIA_NAME[s.via]]); }, when: function (s) { return !!s.via; }, fields: [
      { k: '_preset', label: _('常用中继'), type: 'preset', cls: 'span-3', when: viaIn('RPT') },
      { k: 'rpt_name', label: function (s) { return s.via === 'NET' ? _('节点 / 房间') : _('中继名称 / 呼号'); }, type: 'text', max: 60, combo: 'repeater',
        cls: function (s) { return s.via === 'NET' ? 'span-6' : 'span-3'; }, when: viaIn('RPT', 'NET'),
        ph: function (s) { return s.via === 'NET' ? _('例如 EchoLink 节点、网络房间') : _('例如 BR1XX 北京 439.460'); } },
      { k: 'sat_name', label: _('卫星'), type: 'text', upper: true, max: 30, combo: 'sat', cls: 'span-3 m-half', when: viaIn('SAT'), ph: 'SO-50' },
      { k: 'sat_mode', label: _('卫星模式'), type: 'text', upper: true, max: 10, cls: 'span-3 m-half', when: viaIn('SAT'), ph: 'V/U' },
      { k: '_satcard', type: 'satcard', cls: 'span-6', when: viaIn('SAT'), logOnly: true },
      { k: 'freq_rx', label: _('接收频率'), note: _('下行 MHz'), type: 'num', mono: true, max: 12,
        cls: function (s) { return s.via === 'SAT' ? 'span-3 m-half' : 'span-2 m-half'; }, when: viaIn('RPT', 'SAT') },
      { k: '_offset', label: _('频差'), note: 'MHz', type: 'text', mono: true, max: 9, combo: 'offset', ph: '-5.000', cls: 'span-2 m-half', when: viaIn('RPT') },
      { k: '_slot', type: 'slot' },
      { k: 'ctcss', label: _('亚音'), note: _('发射'), type: 'text', mono: true, upper: true, max: 8, combo: 'tone', ph: '88.5 / D023N',
        cls: 'span-3 m-half', when: viaIn('RPT', 'SAT') },
      { k: 'ctcss_rx', label: _('亚音'), note: _('接收'), type: 'text', mono: true, upper: true, max: 8, combo: 'tone', ph: _('可选'),
        cls: 'span-3 m-half', when: viaIn('RPT') }
    ] },
    { id: 'report', fields: [
      { k: 'rst_sent', label: function (s) { return isSWL(s) ? _('收听报告') : _('RST 发'); }, type: 'text', mono: true, max: 8,
        cls: function (s) { return isSWL(s) ? 'span-2 m-half' : 'span-1 m-half'; } },
      { k: 'rst_rcvd', label: _('RST 收'), type: 'text', mono: true, max: 8, cls: 'span-1 m-half', when: function (s) { return !isSWL(s); } },
      { k: 'heard_with', label: _('对方正在联络'), type: 'text', mono: true, upper: true, max: 30, cls: 'span-2 m-half', when: isSWL, ph: _('呼号') },
      { k: 'name', label: _('姓名'), type: 'text', max: 80, cls: function (s) { return isSWL(s) ? 'span-2' : 'span-4'; } }
    ] },
    { id: 'place', icon: 'i-pin', title: _('对方位置'), fields: [
      { k: 'country', label: _('国家 / 地区'), note: _('自动识别'), type: 'text', max: 60, combo: 'country', cls: 'span-2 m-half', auto: true },
      { k: 'province', label: _('省 / 州'), type: 'text', max: 30, combo: 'province', cls: 'span-2 m-half', auto: true },
      { k: 'city', label: _('市'), type: 'text', max: 40, combo: 'city', cls: 'span-2 m-half' },
      { k: 'district', label: _('区 / 县'), type: 'text', max: 40, combo: 'district', cls: 'span-2 m-half' },
      { k: 'landmark', label: _('地标 / 详细位置'), type: 'text', max: 120, cls: 'span-2 m-half', ph: _('可选') },
      { k: 'grid', label: _('网格'), type: 'text', mono: true, max: 8, cls: 'span-2 m-half', ph: 'OL72 / OL72bm' }
    ] },
    { id: 'qsl', fields: [
      { k: 'comment', label: _('备注'), type: 'text', max: 1000, cls: 'span-6' }
    ] },
    { id: 'more', title: _('更多信息'), more: true, groups: [
      { id: 'me', title: _('我方'), note: _('默认取自当前台站配置，可逐项修改'), fields: [
        { k: 'station_call', label: _('使用呼号'), type: 'text', mono: true, upper: true, max: 20, combo: 'mycall', cls: 'span-2 m-half' },
        { k: 'operator_name', label: _('操作员'), type: 'text', max: 40, combo: 'operator', ph: _('本人'), cls: 'span-2 m-half' },
        { k: 'operator', label: _('操作员呼号'), type: 'text', mono: true, upper: true, max: 20, combo: 'opcall', ph: _('实习可留空'), cls: 'span-2 m-half' },
        { k: 'my_rig', label: _('设备'), type: 'text', max: 120, combo: 'rig', cls: 'span-2 m-half' },
        { k: 'my_antenna', label: _('天线'), type: 'text', max: 120, combo: 'antenna', cls: 'span-2 m-half' },
        { k: 'license_no', label: _('电台执照'), type: 'text', mono: true, max: 40, combo: 'license', cls: 'span-2' },
        { k: '_address', label: _('常用地址'), type: 'text', max: 30, combo: 'address', ph: _('选择后填入下面的位置'), cls: 'span-2' },
        { k: 'my_province', label: _('省'), type: 'text', max: 30, combo: 'province', cls: 'span-2 m-half' },
        { k: 'my_city', label: _('市'), type: 'text', max: 40, combo: 'city', cls: 'span-2 m-half' },
        { k: 'my_district', label: _('区 / 县'), type: 'text', max: 40, combo: 'district', cls: 'span-2 m-half' },
        { k: 'my_landmark', label: _('地标 / 详细位置'), type: 'text', max: 120, cls: 'span-2 m-half' },
        { k: 'my_grid', label: _('我的网格'), type: 'text', mono: true, max: 8, cls: 'span-2 m-half' }
      ] },
      { id: 'peer', title: _('对方设备'), fields: [
        { k: 'rig', label: _('设备'), type: 'text', max: 120, cls: 'span-2 m-half' },
        { k: 'antenna', label: _('天线'), type: 'text', max: 120, cls: 'span-2 m-half' },
        { k: 'rx_pwr', label: _('功率'), note: 'W', type: 'num', mono: true, max: 8, cls: 'span-2' }
      ] },
      { id: 'contest', title: _('比赛'), note: _('打开记录页顶部的“比赛”后才显示'), fields: [
        { k: 'contest_id', label: _('比赛'), type: 'text', upper: true, max: 40, cls: 'span-2', ph: _('例如 CQ-WW-SSB') },
        { k: 'stx', label: _('发出交换'), type: 'text', mono: true, max: 40, cls: 'span-2 m-half' },
        { k: 'srx', label: _('收到交换'), type: 'text', mono: true, max: 40, cls: 'span-2 m-half' }
      ] },
      { id: 'act', title: _('活动'), fields: [
        { k: 'net', label: _('点名'), type: 'text', max: 60, cls: 'span-2', combo: 'net', ph: _('例如 北京周三晚点名') },
        { k: 'sota_ref', label: _('对方 SOTA'), type: 'text', mono: true, upper: true, max: 20, cls: 'span-2 m-half', ph: 'BY/BJ-001' },
        { k: 'pota_ref', label: _('对方 POTA'), type: 'text', mono: true, upper: true, max: 60, cls: 'span-2 m-half', ph: 'CN-0001' },
        { k: 'iota', label: 'IOTA', type: 'text', mono: true, upper: true, max: 10, cls: 'span-2 m-half', ph: 'AS-007' },
        { k: 'my_sota_ref', label: _('我的 SOTA'), type: 'text', mono: true, upper: true, max: 20, cls: 'span-2 m-half' },
        { k: 'my_pota_ref', label: _('我的 POTA'), type: 'text', mono: true, upper: true, max: 60, cls: 'span-2 m-half' }
      ] },
      { id: 'qsl', title: _('QSL 与确认'), fields: [
        { k: 'qsl_sent', label: _('QSL 卡发'), type: 'select', opts: QSL_OPTS, cls: 'span-3 m-half' },
        { k: 'qsl_rcvd', label: _('QSL 卡收'), type: 'select', opts: QSL_OPTS, cls: 'span-3 m-half' },
        { k: 'qsl_via', label: _('QSL 经由'), type: 'text', mono: true, upper: true, max: 40, cls: 'span-3 m-half', ph: _('管理员呼号') },
        { k: 'qsl_sent_via', label: _('寄出方式'), type: 'select', opts: QSL_VIA_OPTS, cls: 'span-3 m-half' },
        { k: 'qsl_ref', label: _('单据号'), type: 'text', mono: true, max: 60, cls: 'span-6', ph: _('卡片局单号、挂号信 / 快递单号等') },
        { k: 'lotw_sent', label: _('LoTW 上传'), type: 'select', opts: QSL_OPTS, cls: 'span-3 m-half' },
        { k: 'lotw_rcvd', label: _('LoTW 确认'), type: 'select', opts: QSL_OPTS, cls: 'span-3 m-half' },
        { k: 'eqsl_sent', label: _('eQSL 发'), type: 'select', opts: QSL_OPTS, cls: 'span-3 m-half' },
        { k: 'eqsl_rcvd', label: _('eQSL 收'), type: 'select', opts: QSL_OPTS, cls: 'span-3 m-half' }
      ] },
      { id: 'other', title: _('其他'), fields: [
        { k: 'time_off', label: _('结束时间'), note: 'UTC', type: 'text', mono: true, max: 5, cls: 'span-2 m-half', ph: 'HH:MM' },
        { k: 'prop_mode', label: _('传播方式'), type: 'select', opts: PROP_OPTS, cls: 'span-2 m-half', when: function (s) { return !s.via; } },
        { k: 'dxcc', label: _('DXCC 编号'), type: 'num', mono: true, max: 3, cls: 'span-2 m-half', auto: true },
        { k: 'cont', label: _('大洲'), type: 'select', opts: CONT_OPTS, cls: 'span-2 m-half', auto: true },
        { k: 'cqz', label: _('CQ 分区'), type: 'num', mono: true, max: 2, cls: 'span-2 m-half', auto: true },
        { k: 'ituz', label: _('ITU 分区'), type: 'num', mono: true, max: 2, cls: 'span-2 m-half', auto: true }
      ] }
    ] }
  ];
  var ALL_FIELDS = [];
  SECTIONS.forEach(function (sec) {
    (sec.fields || []).forEach(function (f) { f.section = sec; ALL_FIELDS.push(f); });
    (sec.groups || []).forEach(function (g) { g.fields.forEach(function (f) { f.section = sec; ALL_FIELDS.push(f); }); });
  });
  var DATA_FIELDS = ALL_FIELDS.filter(function (f) { return f.k.charAt(0) !== '_' && f.k !== 'date' && f.k !== 'time'; });
  var PROFILE_KEYS = ['station_call', 'operator', 'operator_name', 'license_no', 'my_grid', 'my_province', 'my_city', 'my_district',
    'my_landmark', 'my_rig', 'my_antenna', 'my_sota_ref', 'my_pota_ref'];
  var AUTO_KEYS = ['country', 'province', 'dxcc', 'cont', 'cqz', 'ituz'];

  // ================================================================== 小工具
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function val(v, s) { return typeof v === 'function' ? v(s) : v; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function utcParts(d) {
    d = d || new Date();
    return {
      date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()),
      time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()),
      hm: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes())
    };
  }
  function normTime(v) {
    v = String(v || '').trim();
    var m = /^(\d{1,2})[:：]?(\d{2})(?:[:：]?(\d{2}))?$/.exec(v);
    if (!m) return null;
    var h = +m[1], mi = +m[2], se = m[3] ? +m[3] : 0;
    if (h > 23 || mi > 59 || se > 59) return null;
    return pad(h) + ':' + pad(mi) + ':' + pad(se);
  }
  function normHM(v) { var t = normTime(v); return t ? t.slice(0, 5) : null; }
  function num(v) { var f = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(f) ? f : null; }
  function bandFromFreq(f) {
    f = num(f);
    if (f === null) return '';
    for (var i = 0; i < BANDS.length; i++) if (f >= BANDS[i][1] && f <= BANDS[i][2]) return BANDS[i][0];
    return '';
  }
  function defaultRst(mode) { return PHONE[mode] ? '59' : CWLIKE[mode] ? '599' : ''; }
  function fmtFreq(f) {
    if (f == null || f === '') return '';
    // 习惯写法：MHz 至少保留 3 位小数（14.250、7.050、145.500），更精确时保留到 Hz
    var n = Number(f);
    if (!isFinite(n)) return String(f);
    var s = n.toFixed(6).replace(/0+$/, '');
    var dec = s.length - s.indexOf('.') - 1;
    return dec < 3 ? n.toFixed(3) : s;
  }
  function fmtKm(d) { return d == null ? '' : Math.round(d).toLocaleString() + ' km'; }
  function debounce(fn, ms) {
    var t;
    return function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, ms); };
  }
  function store(key, v) {
    try {
      if (v === undefined) return JSON.parse(localStorage.getItem('qsolog.' + key) || 'null');
      localStorage.setItem('qsolog.' + key, JSON.stringify(v));
    } catch (e) { return null; }
  }
  function isTyping(e) {
    var t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }
  function icon(id) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#' + id + '" xlink:href="#' + id + '"/></svg>'; }
  function place(q, mine) {
    var p = mine ? 'my_' : '';
    var parts = [q[p + 'province'], q[p + 'city'], q[p + 'district'], q[p + 'landmark']].filter(Boolean);
    return parts.length ? parts.map(P).join(' ') : (q[p + 'qth'] || '');
  }

  // 法规地区：功率合规、操作证等级、合规打印格式只内置了中国大陆的规定
  // CW 四位电码的电码本：用户选过就用选过的；以前只有大陆电码本、选过“四位电码”的照旧；否则繁体界面默认用港澳台繁体电码本
  function cwBookPref() {
    return store('cwBook') || (store('cwLang') === 'ctc' ? 'cn' : window.QSOI18n && /^zh-Hant/.test(QSOI18n.locale()) ? 'tw' : 'cn');
  }
  function regRegion() { return (App.settings && App.settings.reg_region) || 'CN'; }

  // 功率合规：与服务器端 refdata.power_check 一致
  function powerCheck(freq, band, power, lic) {
    if (regRegion() !== 'CN') return null;   // 只内置了中国大陆的规定
    lic = lic || {};
    var cls = LICENSE_RULES[lic['class']] || null;
    var hfCap = num(lic.hf_max), vhfCap = num(lic.vhf_max);
    if (!cls && hfCap === null && vhfCap === null && !lic.minor) return null;
    var mhz = num(freq);
    if (mhz === null && band) mhz = BAND_LOW[band];
    if (mhz == null) return null;
    var hf = mhz < 30;
    if (lic.minor) {
      if (mhz < 30 || mhz > 3000) return _('未成年人只能在 30–3000MHz 发射');
      if (num(power) !== null && num(power) > 25) return _('超出未成年人的功率上限（应不大于 25W）');
    }
    if (cls) {
      if (hf && cls.hf === null) return _('{0}操作证不能在 30MHz 以下发射', [cls.label]);
      if (cls.max && mhz > cls.max) return _('{0}操作证只能在 30–3000MHz 发射', [cls.label]);
    }
    var pw = num(power);
    if (pw === null) return null;
    var limit = null, strict = false, src = '';
    if (cls) { limit = hf ? cls.hf : cls.vhf; strict = hf && cls.strict; src = cls.label; }
    var cap = hf ? hfCap : vhfCap;
    if (cap !== null && (limit === null || cap < limit || (cap === limit && !strict))) { limit = cap; strict = false; src = _('执照核定'); }
    if (limit === null) return null;
    if ((strict && pw >= limit) || (!strict && pw > limit)) {
      return _(hf ? (strict ? N_('超出 {src} 30MHz 以下的功率上限（应小于 {w}W）') : N_('超出 {src} 30MHz 以下的功率上限（应不大于 {w}W）'))
        : (strict ? N_('超出 {src} 30MHz 以上的功率上限（应小于 {w}W）') : N_('超出 {src} 30MHz 以上的功率上限（应不大于 {w}W）')), { src: src, w: limit });
    }
    return null;
  }
  function powerLimitText(freq, band, lic) {
    lic = lic || {};
    var cls = LICENSE_RULES[lic['class']];
    var mhz = num(freq);
    if (mhz === null && band) mhz = BAND_LOW[band];
    if (mhz == null) return '';
    var hf = mhz < 30, cap = num(hf ? lic.hf_max : lic.vhf_max), lim = cls ? (hf ? cls.hf : cls.vhf) : null;
    if (cap !== null && (lim === null || cap <= lim)) return _('上限 {0}W（执照）', [cap]);
    if (lim !== null) return _('上限 {0}{1}W', [hf && cls.strict ? '<' : '≤', lim]);
    return '';
  }

  // ================================================================== API
  function api(method, path, body, raw, tries) {
    tries = tries || 0;
    var opts = { method: method, credentials: 'same-origin', headers: { 'X-Requested-With': 'QSOLog', 'X-QSO-Lang': window.QSOI18n ? QSOI18n.locale() : 'zh-Hans-CN' } };
    if (body !== undefined) {
      if (raw) { opts.body = body; opts.headers['Content-Type'] = 'application/octet-stream'; }
      else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
    }
    return fetch(path, opts).then(function (res) {
      // 503：服务器连接数满时直接拒绝、没有执行请求，稍等片刻重试即可
      if (res.status === 503 && tries < 3) {
        return new Promise(function (r) { setTimeout(r, 400 + tries * 600); }).then(function () { return api(method, path, body, raw, tries + 1); });
      }
      return res.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { /* not json */ }
        if (res.status === 401 && path.indexOf('/api/login') !== 0 && path.indexOf('/api/password') !== 0) showAuth(false);
        if (!res.ok) {
          var err = new Error((data && data.error) || (_('请求失败（{0}）', [res.status])));
          err.status = res.status;
          throw err;
        }
        return data;
      });
    }, function () { var e = new Error(_('无法连接服务器，请检查网络')); e.offline = true; throw e; });
  }

  // ================================================================== 提示与对话框
  function toast(msg, kind, action) {
    var box = $('#toasts');
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || 'ok') + (action && action.keep ? ' keep' : '');
    el.innerHTML = icon(kind === 'err' || kind === 'warn' ? 'i-alert' : 'i-check') + '<span></span>';
    el.querySelector('span').textContent = msg;
    if (action) {
      var b = document.createElement('button');
      b.className = 'undo';
      b.textContent = action.label;
      b.addEventListener('click', function () { action.fn(); dismiss(); });
      el.appendChild(b);
    }
    box.appendChild(el);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    var timer = setTimeout(dismiss, action && action.keep ? 9000 : action ? 6000 : kind === 'warn' ? 5000 : 2800);
    function dismiss() {
      clearTimeout(timer);
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }
  }

  var dialogResolve = null;
  function ask(title, msg, okText, danger) {
    var d = $('#dialog');
    $('#dialog-title').textContent = title;
    $('#dialog-msg').textContent = msg || '';
    var ok = $('#dialog-ok');
    ok.textContent = okText || _('确定');
    ok.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
    d.hidden = false;
    var prev = document.activeElement;
    setTimeout(function () { ok.focus(); }, 30);
    return new Promise(function (resolve) {
      dialogResolve = function (v) {
        d.hidden = true;
        dialogResolve = null;
        if (prev && prev.focus) prev.focus();
        resolve(v);
      };
    });
  }
  function initDialog() {
    $('#dialog-ok').addEventListener('click', function () { if (dialogResolve) dialogResolve(true); });
    $('#dialog-cancel').addEventListener('click', function () { if (dialogResolve) dialogResolve(false); });
    $('#dialog').addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (dialogResolve) dialogResolve(false); }
      if (e.key === 'Tab') {
        e.preventDefault();
        (document.activeElement === $('#dialog-ok') ? $('#dialog-cancel') : $('#dialog-ok')).focus();
      }
    });
  }

  // ================================================================== 主题与时钟
  function applyTheme(t) {
    t = t || store('theme') || 'auto';
    var root = document.documentElement, size = store('size') || 'm', motion = store('motion') || 'auto', cvd = store('cvd') || 'off';
    root.setAttribute('data-theme', t);
    root.setAttribute('data-size', size);
    root.setAttribute('data-motion', motion);
    if (cvd === 'on') root.setAttribute('data-cvd', 'on'); else root.removeAttribute('data-cvd');
    // 对比度：手动“增强”，或跟随系统的“增强对比度”（prefers-contrast: more）
    var contrast = store('contrast') || 'auto', sysMore = window.matchMedia && matchMedia('(prefers-contrast: more)').matches;
    if (contrast === 'more' || (contrast === 'auto' && sysMore)) root.setAttribute('data-contrast', 'more'); else root.removeAttribute('data-contrast');
    $$('[data-contrast-opt]').forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-contrast-opt') === contrast)); });
    $$('[data-cvd-opt]').forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-cvd-opt') === cvd)); });
    $$('[data-theme-opt]').forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-theme-opt') === t)); });
    $$('[data-size-opt]').forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-size-opt') === size)); });
    $$('[data-motion-opt]').forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-motion-opt') === motion)); });
  }
  function reducedMotion() {
    return store('motion') === 'reduce' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  // 滚到能看见：新浏览器用平滑滚动；旧版 Edge 不认 scrollIntoView 的参数对象（会当成“对齐到顶部”），改用老写法
  var SMOOTH_OK = window.QSO_OLD_BROWSER !== 'edge';
  function scrollIntoViewSoft(el, block, instant) {
    if (!el) return;
    if (SMOOTH_OK) { el.scrollIntoView(instant ? { block: block } : { block: block, behavior: reducedMotion() ? 'auto' : 'smooth' }); return; }
    var r = el.getBoundingClientRect();
    if (block === 'center') { el.scrollIntoView(true); window.scrollBy(0, -Math.max(0, (innerHeight - r.height) / 2)); return; }
    var top = 0, bottom = innerHeight, p = el.parentElement;
    for (; p && p !== document.body; p = p.parentElement) {
      var oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) { var pr = p.getBoundingClientRect(); top = Math.max(top, pr.top); bottom = Math.min(bottom, pr.bottom); break; }
    }
    if (r.top < top) el.scrollIntoView(true);
    else if (r.bottom > bottom) el.scrollIntoView(false);
  }
  function tickClocks() {
    var now = new Date(), u = utcParts(now);
    $$('[data-clock="utc"]').forEach(function (el) { el.textContent = u.time; });
    $$('[data-clock="date"]').forEach(function (el) { el.textContent = u.date; });
    $$('[data-clock="local"]').forEach(function (el) { el.textContent = pad(now.getHours()) + ':' + pad(now.getMinutes()); });
    if (Log.live && Log.form) {
      Log.form.elements.date.value = u.date;
      if (Log.form.elements.time.value !== u.hm) Log.form.elements.time.value = u.hm;
    }
  }

  // ================================================================== 表单构建
  function fieldControl(f, id) {
    var cls = 'input' + (f.mono ? ' mono' : '') + (f.upper ? ' upper' : '');
    var name = f.k;
    function options(list) {
      return list.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('');
    }
    switch (f.type) {
      case 'band':
        return '<select id="' + id + '" name="band" class="' + cls + ' select mono"><option value="">—</option>' + bandOptions(false) + '</select>';
      case 'mode':
        return '<select id="' + id + '" name="mode" class="' + cls.replace(' mono', '') + ' select"><option value="">—</option>' + modeOptions() + '</select>';
      case 'select':
        return '<select id="' + id + '" name="' + name + '" class="' + cls + ' select">' + options(f.opts) + '</select>';
      case 'preset':
        return '<span class="preset-row"><select id="' + id + _('" class="input select" data-preset><option value="">选择常用中继…</option></select>') +
          _('<button type="button" class="btn btn-ghost btn-sm" data-save-preset title="把当前中继信息存为常用">存为常用</button></span>');
      case 'date':
        return '<input id="' + id + '" name="' + name + '" type="date" class="' + cls + '"' + (name === 'date' ? ' required' : '') + '>';
      case 'time':
        return '<input id="' + id + '" name="time" type="text" inputmode="numeric" maxlength="5" placeholder="HH:MM" autocomplete="off" spellcheck="false" class="' + cls + '" required>';
      default:
        return '<input id="' + id + '" name="' + name + '" type="text" class="' + cls + '"' +
          (f.max ? ' maxlength="' + f.max + '"' : '') +
          (f.type === 'num' ? ' inputmode="decimal"' : '') +
          (f.combo ? ' data-combo="' + f.combo + '"' : '') +
          ' autocomplete="off" spellcheck="false"' + (f.upper ? ' autocapitalize="characters"' : '') + '>';
    }
  }

  function fieldHtml(f, mode) {
    if (f.logOnly && mode !== 'log') return '';
    var id = mode + '-' + f.k.replace(/^_/, 'x');
    if (f.type === 'chips') {
      return '<div class="chips span-6" data-f="' + f.k + _('" role="group" aria-label="常用模式"><span class="chips-label">常用模式</span>') +
        QUICK_MODES.map(function (m) { return '<button type="button" class="chip" data-mode-chip="' + m + '">' + m + '</button>'; }).join('') + '</div>';
    }
    var noteHtml = '<em data-note></em>';
    if (f.live && mode === 'log') {
      noteHtml = _('<label class="live-toggle" title="实时跟随当前 UTC 时间"><input type="checkbox" data-live checked>') +
        _('<span class="live-dot"></span><span>实时</span></label>');
    }
    if (f.type === 'slot') return '<span class="slot" data-anchor="link" hidden></span>';
    if (f.type === 'satcard') return '<div class="sat-slot" data-f="' + f.k + '" data-satcard></div>';
    var tag = (f.live && mode === 'log') || f.type === 'preset' ? 'div' : 'label';
    return (f.anchor ? '<span class="slot" data-anchor="core" hidden></span>' : '') +
      '<' + tag + ' class="field" data-f="' + f.k + '"' + (tag === 'label' ? ' for="' + id + '"' : '') + '>' +
      '<span class="field-label"><span data-label></span>' + noteHtml + '</span>' + fieldControl(f, id) +
      (f.hint ? '<span class="hint" data-hint></span>' : '') + '</' + tag + '>';
  }

  function buildForm(container, mode) {
    var html = '';
    SECTIONS.forEach(function (sec) {
      var inner = '';
      if (sec.groups) {
        // 每个小类可以单独折叠，折叠状态按小类记住（记录页和编辑窗口共用）
        var gs = store('grpOpen') || {};
        sec.groups.forEach(function (g) {
          inner += '<details class="grp" data-grp="' + g.id + '"' + (gs[g.id] === false ? '' : ' open') + '><summary class="group-label">' + esc(g.title) + (g.note ? '<em>' + esc(g.note) + '</em>' : '') + '</summary>' +
            '<div class="form-fields">' + g.fields.map(function (f) { return fieldHtml(f, mode); }).join('') + '</div></details>';
        });
      } else {
        inner = sec.fields.map(function (f) { return fieldHtml(f, mode); }).join('');
      }
      if (sec.more) {
        html += '<details class="more" data-sec="' + sec.id + '"><summary><span>' + esc(sec.title) +
          _('</span><em>我方台站、对方设备、活动、QSL 卡与 LoTW/eQSL、DXCC 分区等</em></summary><div class="form-fields">') + inner + '</div></details>';
      } else {
        html += '<div class="sec" data-sec="' + sec.id + '">' +
          (sec.title ? '<div class="sec-label" data-sec-title="' + sec.id + '"></div>' : '') +
          '<div class="form-fields">' + inner + '</div></div>';
      }
    });
    container.innerHTML = html;
    initCombos(container);
    initControls(container);
    container.addEventListener('toggle', function (e) {
      var g = e.target.getAttribute && e.target.getAttribute('data-grp'); if (!g) return;
      var gs = store('grpOpen') || {}; gs[g] = e.target.open; store('grpOpen', gs);
    }, true);
  }

  // ================================================================== 下拉组件（可筛选，也可自由输入）
  var openCombo = null;
  // 下拉面板相对窗口定位：不被弹窗的滚动区域裁掉，下方空间不够时向上展开
  function placePanel(wrap, panel, minWidth) {
    var r = wrap.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
    var width = Math.min(Math.max(r.width, minWidth || 0), vw - 16);
    var below = vh - r.bottom - 10, above = r.top - 10;
    var up = below < 220 && above > below;
    var room = Math.max(120, Math.min(320, (up ? above : below) - 6));
    var left = Math.min(Math.max(8, r.left), vw - 8 - width);
    panel.style.position = 'fixed';
    panel.style.left = left + 'px';
    panel.style.width = width + 'px';
    panel.style.maxHeight = room + 'px';
    if (up) { panel.style.top = 'auto'; panel.style.bottom = (vh - r.top + 6) + 'px'; }
    else { panel.style.bottom = 'auto'; panel.style.top = (r.bottom + 6) + 'px'; }
    panel.classList.toggle('up', up);
  }
  function reposition() { if (openCombo && openCombo.place) openCombo.place(); }
  // 打开后再校准一次：弹窗或手机底部面板可能还在滑入动画中
  function settle() { requestAnimationFrame(reposition); setTimeout(reposition, 320); }
  window.addEventListener('resize', reposition);
  document.addEventListener('scroll', function (e) {
    if (!openCombo) return;
    if (e.target && e.target.nodeType === 1 && openCombo.wrap.contains(e.target)) return;  // 面板自身滚动
    reposition();
  }, true);
  function initCombos(root) {
    $$('input[data-combo]', root).forEach(function (el) { if (!el._combo) el._combo = makeCombo(el, el.getAttribute('data-combo')); });
  }
  function makeCombo(input, kind) {
    var wrap = document.createElement('span');
    wrap.className = 'combo';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'combo-btn';
    btn.tabIndex = -1;
    btn.setAttribute('aria-label', _('展开选项'));
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    wrap.appendChild(btn);
    var panel = document.createElement('div');
    panel.className = 'combo-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'listbox');
    wrap.appendChild(panel);
    var st = { active: -1, items: [] };
    var api = { close: close, wrap: wrap, open: function () { open(''); }, place: function () { placePanel(wrap, panel, kind === 'repeater' ? 360 : 260); } };

    function render(filter) {
      var f = String(filter || '').trim().toLowerCase(), html = '', items = [];
      var srcGroups = COMBO[kind](input) || [];
      // 匹配度：完全相同 0，开头相同 1，包含 2；不匹配返回 -1
      function score(it) {
        var best = -1;
        [it.v, it.label, it.hint].concat(it.keys || []).forEach(function (k) {
          if (!k) return;
          var t = String(k).toLowerCase(), sc = t === f ? (k === it.hint ? 0 : 0.5) : t.indexOf(f) === 0 ? 1 : t.indexOf(f) > 0 ? 2 : -1;
          if (sc >= 0 && (best < 0 || sc < best)) best = sc;
        });
        return best;
      }
      var scored = srcGroups.map(function (g) {
        var list = g.items.map(function (it, i) { return { it: it, sc: f ? score(it) : 0, i: i }; })
          .filter(function (x) { return x.sc >= 0; })
          .sort(function (a, b) { return a.sc - b.sc || a.i - b.i; });
        return { g: g, list: list.slice(0, g.limit || 1e9).map(function (x) { return x.it; }), best: list.length ? list[0].sc : 9 };
      });
      if (f) scored.sort(function (a, b) { return a.best - b.best; });
      scored.forEach(function (sg) {
        var g = sg.g, list = sg.list;
        if (!list.length) return;
        html += '<div class="combo-group">' + esc(g.label) + '</div><div class="combo-items' + (g.grid ? ' grid' : '') + '">';
        list.forEach(function (it) {
          items.push(it);
          html += '<div class="combo-opt" role="option" data-i="' + (items.length - 1) + '" title="' + esc(it.v) + '"><span>' + esc(it.label || it.v) + '</span>' +
            (it.hint ? '<em>' + esc(it.hint) + '</em>' : '') + '</div>';
        });
        html += '</div>';
      });
      if (!items.length) html = '<div class="combo-empty">' + (srcGroups.length ? _('没有匹配项，可以直接输入') : _('没有可选项，可以直接输入')) + '</div>';
      panel.innerHTML = html;
      st.items = items;
      st.active = -1;
      items.forEach(function (it, i) { if (it.v === input.value) st.active = i; });
    }
    function mark(scroll) {
      $$('.combo-opt', panel).forEach(function (o) {
        var on = +o.getAttribute('data-i') === st.active;
        o.classList.toggle('active', on);
        o.setAttribute('aria-selected', String(on));
        if (on && scroll && o.scrollIntoView) scrollIntoViewSoft(o, 'nearest', true);
      });
    }
    function open(filter) {
      if (input.readOnly || input.disabled || !COMBO[kind](input)) return;
      if (openCombo && openCombo !== api) openCombo.close();
      render(filter);
      panel.hidden = false;
      wrap.classList.add('open');
      input.setAttribute('aria-expanded', 'true');
      openCombo = api;
      api.place();
      settle();
      mark(true);
    }
    function close() {
      panel.hidden = true;
      wrap.classList.remove('open');
      input.setAttribute('aria-expanded', 'false');
      if (openCombo === api) openCombo = null;
    }
    function pick(i) {
      var it = st.items[i];
      if (!it) return;
      input.value = it.v;
      unmarkField(input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      close();
      var ev = new CustomEvent('combopick', { bubbles: true, detail: it });
      input.dispatchEvent(ev);
    }
    btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (panel.hidden) { input.focus(); open(''); } else close();
    });
    input.addEventListener('click', function () { if (panel.hidden) open(''); });
    input.addEventListener('input', function (e) { if (e.isTrusted) open(input.value); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (panel.hidden) open('');
        var n = st.items.length;
        if (!n) return;
        st.active = e.key === 'ArrowDown' ? (st.active + 1) % n : (st.active - 1 + n) % n;
        mark(true);
      } else if (e.key === 'Enter' && !panel.hidden && st.active >= 0 && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        pick(st.active);
      } else if (e.key === 'Escape' && !panel.hidden) {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab') close();
    });
    panel.addEventListener('mousedown', function (e) { e.preventDefault(); });
    panel.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var o = e.target.closest('.combo-opt');
      if (o) pick(+o.getAttribute('data-i'));
    });
    input.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== input) close(); }, 150); });
    return api;
  }
  document.addEventListener('mousedown', function (e) { if (openCombo && !openCombo.wrap.contains(e.target)) openCombo.close(); });

  // ================================================================== 自绘下拉框（替代浏览器默认样式，底层仍是原生 select）
  var SELECT_VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  var CHEVRON = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function initControls(root) {
    $$('select', root || document).forEach(enhanceSelect);
    $$('input[type="date"]', root || document).forEach(enhanceDate);
  }
  function enhanceSelect(sel) {
    if (sel._x) return;
    sel._x = true;
    var bare = sel.classList.contains('select-bare');
    var wrap = document.createElement('span');
    wrap.className = 'xsel' + (bare ? ' xsel-bare' : '') + (sel.getAttribute('data-wrap') ? ' ' + sel.getAttribute('data-wrap') : '');
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add('xsel-native');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = (bare ? 'xsel-btn bare' : 'input xsel-btn') + (sel.classList.contains('mono') ? ' mono' : '');
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    var selLabel = sel.getAttribute('aria-label') || '';
    btn.innerHTML = (selLabel ? '<span class="sr-only">' + esc(selLabel) + '：</span>' : '') + '<span class="xsel-val"></span>' + CHEVRON;
    wrap.appendChild(btn);
    var panel = document.createElement('div');
    panel.className = 'combo-panel xsel-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'listbox');
    wrap.appendChild(panel);
    var st = { active: -1, opts: [] }, typed = '', typedAt = 0;
    var api = { close: close, wrap: wrap, place: function () { placePanel(wrap, panel, 200); } };

    function refresh() {
      var o = sel.options[sel.selectedIndex];
      $('.xsel-val', btn).textContent = o ? o.textContent : '';
      btn.classList.toggle('placeholder', !sel.value);
    }
    Object.defineProperty(sel, 'value', {
      configurable: true,
      get: function () { return SELECT_VALUE.get.call(sel); },
      set: function (v) { SELECT_VALUE.set.call(sel, v); refresh(); }
    });
    if (window.MutationObserver) new MutationObserver(refresh).observe(sel, { childList: true, subtree: true });
    sel.addEventListener('change', refresh);
    sel.addEventListener('focus', function () { btn.focus(); });
    refresh();

    function render() {
      var html = '', opts = [], loose = '';
      function optHtml(o) {
        opts.push(o);
        var on = o.value === sel.value;
        return '<div class="combo-opt xsel-opt' + (on ? ' sel' : '') + '" role="option" aria-selected="' + on + '" data-i="' + (opts.length - 1) + '">' +
          '<span>' + esc(o.textContent) + '</span>' + (on ? icon('i-check') : '') + '</div>';
      }
      Array.prototype.forEach.call(sel.children, function (ch) {
        if (ch.tagName === 'OPTGROUP') {
          if (loose) { html += '<div class="combo-items">' + loose + '</div>'; loose = ''; }
          html += '<div class="combo-group">' + esc(ch.label) + '</div><div class="combo-items">' +
            Array.prototype.map.call(ch.children, optHtml).join('') + '</div>';
        } else if (ch.tagName === 'OPTION') loose += optHtml(ch);
      });
      if (loose) html += '<div class="combo-items">' + loose + '</div>';
      panel.innerHTML = html;
      st.opts = opts;
      st.active = -1;
      opts.forEach(function (o, i) { if (o.value === sel.value) st.active = i; });
    }
    function mark(scroll) {
      $$('.combo-opt', panel).forEach(function (o) {
        var on = +o.getAttribute('data-i') === st.active;
        o.classList.toggle('active', on);
        if (on && scroll && o.scrollIntoView) scrollIntoViewSoft(o, 'nearest', true);
      });
    }
    function open() {
      if (openCombo && openCombo !== api) openCombo.close();
      render();
      panel.hidden = false;
      wrap.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
      openCombo = api;
      api.place();
      settle();
      mark(true);
    }
    function close() {
      panel.hidden = true;
      wrap.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
      if (openCombo === api) openCombo = null;
    }
    function pick(i) {
      var o = st.opts[i];
      if (!o) return;
      var changed = o.value !== sel.value;
      sel.value = o.value;
      close();
      btn.focus();
      if (changed) {
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    btn.addEventListener('click', function (e) { e.preventDefault(); if (panel.hidden) open(); else close(); });
    btn.addEventListener('keydown', function (e) {
      var n = st.opts.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (panel.hidden) { open(); return; }
        if (!n) return;
        st.active = e.key === 'ArrowDown' ? Math.min(st.active + 1, n - 1) : Math.max(st.active - 1, 0);
        mark(true);
      } else if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (panel.hidden) open(); else pick(st.active);
      } else if (e.key === 'Escape' && !panel.hidden) {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab') {
        close();
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
        // 键入首字母跳转
        var now = Date.now();
        typed = now - typedAt > 700 ? e.key.toLowerCase() : typed + e.key.toLowerCase();
        typedAt = now;
        if (panel.hidden) render();
        for (var i = 0; i < st.opts.length; i++) {
          if (st.opts[i].textContent.toLowerCase().indexOf(typed) === 0) {
            if (panel.hidden) { sel.value = st.opts[i].value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
            else { st.active = i; mark(true); }
            break;
          }
        }
      }
    });
    panel.addEventListener('mousedown', function (e) { e.preventDefault(); });
    panel.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var o = e.target.closest('.combo-opt');
      if (o) pick(+o.getAttribute('data-i'));
    });
    btn.addEventListener('blur', function () { setTimeout(function () { if (!wrap.contains(document.activeElement)) close(); }, 150); });
  }

  // ================================================================== 自绘日期选择（YYYY-MM-DD，可直接输入）
  function normDate(v) {
    var m = /^(\d{4})\D?(\d{1,2})\D?(\d{1,2})$/.exec(String(v || '').trim());
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCMonth() !== mo - 1) return null;
    return y + '-' + pad(mo) + '-' + pad(d);
  }
  function enhanceDate(input) {
    if (input._x) return;
    input._x = true;
    var bare = !input.classList.contains('input');
    input.type = 'text';
    input.setAttribute('inputmode', 'numeric');
    input.setAttribute('autocomplete', 'off');
    input.maxLength = 10;
    if (!input.placeholder) input.placeholder = 'YYYY-MM-DD';
    input.classList.add('mono');
    var wrap = document.createElement('span');
    wrap.className = 'xdate' + (bare ? ' xdate-bare' : '');
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    var btn = null;
    if (!bare) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'combo-btn';
      btn.tabIndex = -1;
      btn.setAttribute('aria-label', _('打开日历'));
      btn.innerHTML = icon('i-cal');
      wrap.appendChild(btn);
    }
    var panel = document.createElement('div');
    panel.className = 'combo-panel cal-panel';
    panel.hidden = true;
    wrap.appendChild(panel);
    var view = null;
    var api = { close: close, wrap: wrap, place: function () { placePanel(wrap, panel, 280); } };
    function todayUtc() { var u = utcParts(); return u.date; }
    function render() {
      var y = view[0], m = view[1];
      var first = new Date(Date.UTC(y, m, 1)), days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      var lead = (first.getUTCDay() + 6) % 7, today = todayUtc(), cur = normDate(input.value);
      var html = _('<div class="cal-head"><button type="button" class="icon-btn" data-cal="-1" aria-label="上个月">‹</button>') +
        '<span class="cal-title">' + y + _(' 年 ') + (m + 1) + _(' 月</span>') +
        _('<button type="button" class="icon-btn" data-cal="1" aria-label="下个月">›</button></div><div class="cal-grid">') +
        [_('一'), _('二'), _('三'), _('四'), _('五'), _('六'), _('日')].map(function (w) { return '<span class="cal-w">' + w + '</span>'; }).join('');
      for (var i = 0; i < lead; i++) html += '<span></span>';
      for (var d = 1; d <= days; d++) {
        var ds = y + '-' + pad(m + 1) + '-' + pad(d);
        html += '<button type="button" class="cal-d' + (ds === today ? ' today' : '') + (ds === cur ? ' sel' : '') + '" data-day="' + ds + '">' + d + '</button>';
      }
      html += '</div><div class="cal-foot"><button type="button" class="link-btn" data-day="' + today + _('">今天（UTC）</button>') +
        _('<button type="button" class="link-btn" data-day="">清除</button></div>');
      panel.innerHTML = html;
    }
    function open() {
      if (openCombo && openCombo !== api) openCombo.close();
      var cur = normDate(input.value) || todayUtc();
      view = [+cur.slice(0, 4), +cur.slice(5, 7) - 1];
      render();
      panel.hidden = false;
      wrap.classList.add('open');
      openCombo = api;
      api.place();
      settle();
    }
    function close() { panel.hidden = true; wrap.classList.remove('open'); if (openCombo === api) openCombo = null; }
    function set(v) {
      input.value = v;
      unmarkField(input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    panel.addEventListener('mousedown', function (e) { e.preventDefault(); });
    panel.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var nav = e.target.closest('[data-cal]');
      if (nav) { view[1] += +nav.getAttribute('data-cal'); if (view[1] < 0) { view[1] = 11; view[0]--; } if (view[1] > 11) { view[1] = 0; view[0]++; } render(); return; }
      var d = e.target.closest('[data-day]');
      if (d) { set(d.getAttribute('data-day')); close(); }
    });
    if (btn) {
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); if (panel.hidden) { input.focus(); open(); } else close(); });
    } else {
      input.addEventListener('click', function () { if (panel.hidden) open(); });
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
      if (e.key === 'ArrowDown' && panel.hidden) { e.preventDefault(); open(); }
    });
    input.addEventListener('blur', function () {
      setTimeout(function () { if (document.activeElement !== input) close(); }, 150);
      var n = normDate(input.value);
      if (n && n !== input.value) set(n);
    });
  }

  // ================================================================== 国家 → 省 → 市 → 区县 逐级选择
  function matchCountry(v) {
    var key = String(v || '').trim().toLowerCase().replace(/\s+/g, '');
    if (!key || !GEO.countries || /[^\x00-\x7f]/.test(key)) return null;
    for (var i = 0; i < GEO.countries.length; i++) {
      var c = GEO.countries[i];
      if (key === c.a2.toLowerCase() || key === c.a3.toLowerCase() || key === c.py || key === (c.en || '').toLowerCase().replace(/\s+/g, '')) return c.n;
    }
    return null;
  }
  function applyPlace(form) {
    var els = form.elements;
    ['', 'my_'].forEach(function (pre) {
      var prov = els[pre + 'province'], city = els[pre + 'city'];
      if (!prov || !city) return;
      if (!pre) {
        var region = REGION_PROVINCE[countryOf(form)];
        prov.readOnly = !!region;
        prov.classList.toggle('frozen', !!region);
        if (region) setAuto(prov, region);
        else if (prov.getAttribute('data-auto') && Object.keys(REGION_PROVINCE).some(function (k) { return REGION_PROVINCE[k] === autoVal(prov); })) clearAuto(prov);
      }
      var frozen = cityFrozen(provOf(form, pre));
      city.readOnly = frozen;
      city.classList.toggle('frozen', frozen);
      if (frozen) { city.value = ''; city.placeholder = _('无市级'); city.title = _('直辖市、特别行政区没有市一级，直接选择区'); }
      else if (city.placeholder === _('无市级')) { city.placeholder = ''; city.title = ''; }
    });
  }
  function wireCascade(form) {
    var els = form.elements;
    ['', 'my_'].forEach(function (pre) {
      var prov = els[pre + 'province'], city = els[pre + 'city'], dist = els[pre + 'district'];
      if (!prov || !city || !dist) return;
      function next(el) { setTimeout(function () { el.focus(); if (el._combo) el._combo.open(); }, 30); }
      function provChanged() {
        var p = provOf(form, pre), r = GEO.regions && GEO.regions[p];
        if (r && city.value && !r[city.value]) city.value = '';
        if (r && dist.value) {
          var all = city.value && r[city.value] ? r[city.value] : [].concat.apply([], Object.keys(r).map(function (k) { return r[k]; }));
          if (all.indexOf(dist.value) < 0) dist.value = '';
        }
        applyPlace(form);
      }
      prov.addEventListener('change', provChanged);
      prov.addEventListener('blur', function () { var f = fullProvince(prov.value); if (f !== prov.value) { prov.value = f; provChanged(); } });
      prov.addEventListener('combopick', function () { next(cityFrozen(provOf(form, pre)) ? dist : city); });
      city.addEventListener('combopick', function () {
        var r = GEO.regions && GEO.regions[provOf(form, pre)];
        if (r && dist.value && (r[city.value] || []).indexOf(dist.value) < 0) dist.value = '';
        next(dist);
      });
      dist.addEventListener('combopick', function (e) {
        if (e.detail && e.detail.city && !city.value && !city.readOnly) city.value = e.detail.city;
      });
    });
    var country = els.country;
    if (country) {
      country.addEventListener('input', function () { applyPlace(form); });
      country.addEventListener('change', function () { applyPlace(form); });
      country.addEventListener('blur', function () {
        var n = matchCountry(country.value);
        if (n) { country.value = n; applyPlace(form); }
      });
    }
  }

  // ================================================================== 接收频率 / 频差 / 发射频率 联动
  function parseOff(v) {
    v = String(v || '').replace(/[−–—]/g, '-').replace(/mhz/i, '').trim();
    if (!v) return null;
    if (v === '同频') return 0;
    var f = parseFloat(v);
    return isFinite(f) && Math.abs(f) < 1000 ? f : null;
  }
  function fmtOff(d) { return Math.abs(d) < 0.0005 ? '0.000' : (d > 0 ? '+' : '-') + Math.abs(d).toFixed(3); }
  function linkFreqs(rx, off, tx, after) {
    if (!rx || !off || !tx) return;
    function fromTx() { var a = num(tx.value), b = num(rx.value); if (a !== null && b !== null) off.value = fmtOff(a - b); }
    function toTx() {
      var b = num(rx.value), d = parseOff(off.value);
      if (b !== null && d !== null) tx.value = fmtFreq(Math.round((b + d) * 1e6) / 1e6);
      if (after) after();
    }
    rx.addEventListener('input', function () {
      if (parseOff(off.value) === null) {
        var mem = store('offsets') || {}, b = bandFromFreq(rx.value);
        if (b && mem[b] && !tx.value) off.value = mem[b];
      }
      if (parseOff(off.value) !== null) toTx(); else fromTx();
      if (after) after();
    });
    off.addEventListener('input', toTx);
    off.addEventListener('change', toTx);
    off.addEventListener('blur', function () { var d = parseOff(off.value); if (d !== null) off.value = fmtOff(d); });
    tx.addEventListener('input', fromTx);
    return fromTx;
  }

  function buildBar(bar) {
    bar.innerHTML =
      _('<div class="seg" role="radiogroup" aria-label="记录类型" data-seg="qso_type">') +
        _('<button type="button" role="radio" data-v="">通联</button><button type="button" role="radio" data-v="SWL">守听</button></div>') +
      _('<div class="seg" role="radiogroup" aria-label="通联方式" data-seg="via">') +
        VIA_OPTS.map(function (o) { return '<button type="button" role="radio" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</div>' +
      '<input type="hidden" name="qso_type"><input type="hidden" name="via">' +
      (bar.getAttribute('data-bar') === 'log'
        ? '<button type="button" class="contest-btn" data-contest-toggle aria-pressed="false">' + icon('i-flag') + _('<span>比赛</span></button>') +
          _('<button type="button" class="contest-btn" data-net-toggle aria-pressed="false" title="中继点名：连续登记报到的台">') + icon('i-tower') + _('<span>点名</span></button>') +
          _('<button type="button" class="contest-btn" data-beacon-toggle aria-pressed="false" title="NCDXF/IARU 国际信标：现在谁在发，听到了记为守听">') + icon('i-wave') + _('<span>信标</span></button>') +
          '<button type="button" class="rig-chip" data-rig-chip hidden></button>' +
          _('<label class="profile-pick" title="当前台站配置">') + icon('i-pin') + _('<select class="select-bare" data-profile aria-label="台站配置"></select></label>')
        : '');
  }

  function formState(form) {
    return { type: form.elements.qso_type.value, via: form.elements.via.value };
  }

  // 根据类型 / 方式刷新可见字段、标签与布局
  function applyState(form) {
    var s = formState(form);
    var cg = $('[data-grp="contest"]', form), E = form.elements;
    if (cg) cg.hidden = !((form.id === 'log-form' && contestState().on) || (E.contest_id && (E.contest_id.value || E.stx.value || E.srx.value)));
    var rn = form.elements.rpt_name;
    if (rn && rn._combo) rn._combo.wrap.classList.toggle('combo-off', s.via !== 'RPT');
    $$('[data-seg]', form).forEach(function (seg) {
      var v = form.elements[seg.getAttribute('data-seg')].value;
      $$('button', seg).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-v') === v)); });
    });
    SECTIONS.forEach(function (sec) {
      var secEl = $('[data-sec="' + sec.id + '"]', form);
      if (!secEl) return;
      secEl.hidden = !!(sec.when && !sec.when(s));
      var t = $('[data-sec-title="' + sec.id + '"]', form);
      if (t) t.innerHTML = (sec.icon ? icon(val(sec.icon, s)) : '') + '<span>' + esc(val(sec.title, s)) + '</span>';
      if (t && sec.id === 'place' && form.id === 'log-form') {
        t.innerHTML += '<button type="button" class="sec-toggle" data-place-toggle aria-expanded="' + String(placeOpen()) + '">' +
          '<em data-place-sum></em><i>' + (placeOpen() ? _('收起') : _('展开')) + '</i></button>';
        secEl.classList.toggle('collapsed', !placeOpen());
        updatePlaceSummary(form);
      }
    });
    // 中继 / 卫星时，把发射频率移到“接收频率、频差”旁边
    var fEl = $('[data-f="freq"]', form), anchor = $('[data-anchor="' + (moved(s) ? 'link' : 'core') + '"]', form);
    if (fEl && anchor && fEl.previousElementSibling !== anchor) anchor.parentNode.insertBefore(fEl, anchor.nextSibling);
    ALL_FIELDS.forEach(function (f) {
      var el = $('[data-f="' + f.k + '"]', form);
      if (!el) return;
      el.hidden = !!(f.when && !f.when(s));
      el.className = el.className.replace(/\b(span-\d|m-half)\b/g, '').replace(/\s+/g, ' ').trim() + ' ' + (val(f.cls, s) || '');
      var lab = $('[data-label]', el);
      if (lab) lab.textContent = val(f.label, s) || '';
      var note = $('[data-note]', el);
      if (note) note.textContent = val(f.note, s) || '';
      if (f.ph) {
        var input = el.querySelector('input');
        if (input && !input.getAttribute('data-auto')) input.placeholder = val(f.ph, s);
      }
    });
    updateOffset(form);
    updatePowerHint(form);
    applyPlace(form);
    if (form.id === 'log-form') updateSummary();
    if (form.id === 'log-form') {
      $('#log-save').innerHTML = icon('i-check') + '<span>' + (isSWL(s) ? _('保存守听') : _('保存通联')) + '</span>';
      $('#view-log .view-title').textContent = isSWL(s) ? _('记录守听') : _('记录通联');
    }
  }

  function wireForm(form) {
    var els = form.elements;
    wireCascade(form);
    els.operator_name.addEventListener('combopick', function (e) {
      var o = e.detail && e.detail.op;
      els.operator.value = o ? (o.call || '') : '';
      if (!o) els.operator_name.value = '';
      updatePowerHint(form);
    });
    els.operator.addEventListener('input', function () { els.operator.value = els.operator.value.toUpperCase(); });
    els._address.addEventListener('combopick', function (e) {
      var a = e.detail && e.detail.addr;
      if (!a) return;
      ['province', 'city', 'district', 'landmark', 'grid'].forEach(function (k) { els['my_' + k].value = a[k] || ''; });
      applyPlace(form);
      if (form === Log.form && Log.lookup) lookup();
    });
    $$('[data-seg]', form).forEach(function (seg) {
      seg.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-v]');
        if (!b) return;
        var key = seg.getAttribute('data-seg'), v = b.getAttribute('data-v');
        els[key].value = v;
        if (key === 'via' && (v === 'RPT' || v === 'NET') && !VOICE_DIGI[els.mode.value]) {
          els.mode.value = 'FM';
          els.mode.dispatchEvent(new Event('change'));
        }
        // 从短波直频切到中继 / 卫星：清掉沿用的短波频率，波段换成上次用的 V/U 段
        if (key === 'via' && (v === 'RPT' || v === 'SAT')) {
          var cur = num(els.freq.value), bl = BAND_LOW[els.band.value];
          if ((cur !== null && cur < 30) || (cur === null && bl != null && bl < 30)) {
            els.freq.value = ''; els.freq_rx.value = ''; els._offset.value = '';
            var vb = store('vuBand');
            els.band.value = BAND_LOW[vb] >= 30 ? vb : '2m';
            els.band.dispatchEvent(new Event('change'));
          }
        }
        applyState(form);
        form.dispatchEvent(new CustomEvent('statechange'));
      });
    });
    function autoBand() {
      var b = bandFromFreq(els.freq.value) || bandFromFreq(els.freq_rx.value);
      if (b) els.band.value = b;
      updatePowerHint(form);
    }
    els.freq.addEventListener('input', autoBand);
    linkFreqs(els.freq_rx, els._offset, els.freq, autoBand);
    els.band.addEventListener('change', function () {
      if (form === Log.form && BAND_LOW[els.band.value] >= 30) store('vuBand', els.band.value);
      if (els.band.value && bandFromFreq(els.freq.value) !== els.band.value) {
        els.freq.value = BAND_DEFAULT_FREQ[els.band.value] && !formState(form).via ? fmtFreq(BAND_DEFAULT_FREQ[els.band.value]) : '';
      }
      updatePowerHint(form);
    });
    els.power.addEventListener('input', function () { updatePowerHint(form); });
    els.time.addEventListener('blur', function () { var t = normHM(els.time.value); if (t) els.time.value = t; });
    els.time_off.addEventListener('blur', function () { var t = normHM(els.time_off.value); if (t) els.time_off.value = t; });
    ['grid', 'my_grid'].forEach(function (k) {
      els[k].addEventListener('blur', function () {
        var g = els[k].value.trim();
        if (g) els[k].value = g.slice(0, 2).toUpperCase() + g.slice(2, 4) + g.slice(4, 6).toLowerCase() + g.slice(6);
      });
    });
    if (els.rpt_name) {
      els.rpt_name.addEventListener('combopick', function (e) { if (e.detail.rep) fillRepeater(form, e.detail.rep); });
      els.rpt_name.addEventListener('blur', function () {
        if (formState(form).via !== 'RPT' || els.freq_rx.value.trim()) return;
        var r = matchRepeater(els.rpt_name.value);
        if (r) { fillRepeater(form, r); toast(_('已按中继目录填入 {0} 的频率和亚音，请核对', [r.call])); }
      });
    }
    var preset = $('[data-preset]', form);
    if (preset) {
      preset.addEventListener('change', function () {
        var r = (App.settings.repeaters || []).filter(function (x) { return x.id === preset.value; })[0];
        if (!r) return;
        els.rpt_name.value = r.name || '';
        els.freq_rx.value = fmtFreq(r.freq_rx);
        els.freq.value = r.freq ? fmtFreq(r.freq) : fmtFreq(r.freq_rx);
        els.ctcss.value = r.ctcss || '';
        els.ctcss_rx.value = r.ctcss_rx || '';
        els._offset.value = '';
        if (r.mode) { ensureOption(els.mode, r.mode); els.mode.value = r.mode; els.mode.dispatchEvent(new Event('change')); }
        var b = bandFromFreq(els.freq.value);
        if (b) els.band.value = b;
        applyState(form);
        preset.value = '';
      });
      $('[data-save-preset]', form).addEventListener('click', function () {
        var r = { name: els.rpt_name.value.trim(), freq_rx: els.freq_rx.value.trim(), freq: els.freq.value.trim(),
          ctcss: els.ctcss.value.trim(), ctcss_rx: els.ctcss_rx.value.trim(), mode: els.mode.value, note: '' };
        if (!r.name || !r.freq_rx) { toast(_('请先填写中继名称和接收频率'), 'err'); return; }
        var list = (App.settings.repeaters || []).slice();
        list.push(r);
        saveSettings({ repeaters: list }).then(function () { toast(_('已存为常用中继：{0}', [r.name])); });
      });
    }
  }

  // ================================================================== 中继目录
  var RepDir = { data: null };
  function loadRepDir() {
    return api('GET', '/api/repeaters').then(function (d) { RepDir.data = d; renderRepDir(); }, function () {});
  }
  function repHint(r) {
    return [_('收 {0}', [typeof r.freq_rx === 'string' ? r.freq_rx : fmtFreq(r.freq_rx)]), r.offset && +r.offset ? fmtOff(+r.offset) : _('同频'), r.ctcss ? _('亚音 {0}', [r.ctcss]) : '', (r.modes || []).join('/')]
      .filter(Boolean).join(' · ');
  }
  // 只认呼号完全相同、而且只有一条的情况，避免填错
  function matchRepeater(text) {
    var d = RepDir.data, m = String(text || '').trim().toUpperCase().match(/^B[A-Z0-9]{3,6}/);
    if (!d || !m) return null;
    var hits = d.imported.items.concat(d.builtin.items).filter(function (r) { return r.call.toUpperCase() === m[0]; });
    return hits.length === 1 ? hits[0] : null;
  }
  function fillRepeater(form, r) {
    var els = form.elements;
    els.freq_rx.value = fmtFreq(r.freq_rx);
    els.freq.value = fmtFreq(r.freq || r.freq_rx);
    els.ctcss.value = r.ctcss || '';
    if (els.ctcss_rx) els.ctcss_rx.value = r.ctcss_rx || '';
    updateOffset(form);
    var mode = (r.modes || [])[0];
    if (mode) { ensureOption(els.mode, mode); els.mode.value = mode; els.mode.dispatchEvent(new Event('change')); }
    var b = bandFromFreq(els.freq.value);
    if (b) els.band.value = b;
    applyState(form);
  }
  function renderRepDir() {
    var box = $('#repdir-body'), d = RepDir.data;
    if (!box || !d) return;
    var imp = d.imported;
    N_('国内业余中继台公开信息，仅供查频参考；以当地无线电管理机构最新公示和实际参数为准。');   // 内置目录 about 字段的原文
    box.innerHTML = _('<div class="repdir-row"><div><b>内置目录 ') + d.builtin.items.length + _(' 座</b><p>') + esc(_(d.builtin.about)) + '</p>' +
      _('<p class="hint-text">来源：') + d.builtin.sources.map(function (s) { return esc(s.name) + '（' + esc(s.date) + '）'; }).join('、') +
      _('；经 cn-repeater-index（MIT）整理，本程序统一了频率、亚音与模式写法。</p></div></div>') +
      '<div class="repdir-row"><div><b>' + (imp.items.length ? _('已导入 {0} 座{1}', [imp.items.length, imp.name ? '：' + esc(imp.name) : '']) : _('导入自己的中继列表')) + '</b>' +
      _('<p>支持 CHIRP 导出的 CSV，或带表头（呼号、下行、上行、亚音、模式、地区、备注）的表格。导入会替换上一次导入的内容，不影响“常用中继”。</p></div>') +
      '<div class="btn-row"><label class="btn btn-ghost btn-sm">' + icon('i-up') + _('选择 CSV 文件<input type="file" accept=".csv,text/csv" id="repdir-file" hidden></label>') +
      (imp.items.length ? _('<button type="button" class="btn btn-ghost btn-sm btn-danger-text" id="repdir-clear">清空导入</button>') : '') + '</div></div>';
  }
  function initRepDir() {
    var box = $('#repdir-body');
    if (!box) return;
    box.addEventListener('change', function (e) {
      if (e.target.id !== 'repdir-file' || !e.target.files[0]) return;
      var f = e.target.files[0];
      if (f.size > 3 * 1024 * 1024) { toast(_('文件太大（上限 3 MB）'), 'err'); return; }
      f.text().then(function (text) { return api('POST', '/api/repeaters/import', { text: text, name: f.name.replace(/\.csv$/i, '') }); })
        .then(function (d) { RepDir.data = d; renderRepDir(); toast(_('已导入 {0} 座中继', [d.added])); }, function (er) { toast(er.message, 'err'); });
    });
    box.addEventListener('click', function (e) {
      if (!e.target.closest('#repdir-clear')) return;
      ask(_('清空导入的中继？'), _('只清空导入的列表；内置目录和“常用中继”不受影响。'), _('清空'), true).then(function (ok) {
        if (ok) api('DELETE', '/api/repeaters/import').then(function (d) { RepDir.data = d; renderRepDir(); toast(_('已清空')); });
      });
    });
  }

  function updateOffset(form) {
    var off = form.elements._offset;
    if (!off) return;
    var tx = num(form.elements.freq.value), rx = num(form.elements.freq_rx.value);
    if (tx !== null && rx !== null) off.value = fmtOff(tx - rx);
  }

  // 保存栏上的摘要：一眼确认要保存的内容
  // 对方位置默认：手机上收起，电脑上展开；用户切换后记住
  function placeOpen() {
    var v = store('placeOpen');
    return v === null ? !window.matchMedia('(max-width: 720px)').matches : !!v;
  }
  function updatePlaceSummary(form) {
    var el = $('[data-place-sum]', form);
    if (!el) return;
    var e = form.elements;
    var parts = [P(e.country.value || autoVal(e.country) || e.country.placeholder), P(e.province.value || autoVal(e.province) || e.province.placeholder), e.city.value, e.district.value, e.grid.value]
      .filter(Boolean).filter(function (v, i, a) { return a.indexOf(v) === i; });
    el.textContent = parts.join(' · ') || _('未填写');
  }

  function updateSummary() {
    var box = $('#log-summary');
    if (!box || !Log.form) return;
    var els = Log.form.elements, s = formState(Log.form);
    var call = els.call.value.trim();
    var parts = [];
    var radio = [els.band.value, els.mode.value].filter(Boolean).join(' ');
    if (radio) parts.push(radio);
    if (s.via) parts.push(VIA_NAME[s.via] + (els.rpt_name.value && s.via !== 'SAT' ? ' ' + els.rpt_name.value : els.sat_name.value && s.via === 'SAT' ? ' ' + els.sat_name.value : ''));
    if (!isSWL(s) && els.power.value) parts.push(els.power.value + 'W');
    var where = [P(els.province.value || autoVal(els.province) || els.province.placeholder), P(els.city.value), P(els.district.value)].filter(Boolean).join(' ');
    if (where) parts.push(where);
    box.innerHTML = (isSWL(s) ? _('<i class="mini-tag swl">守听</i>') : '') +
      '<b>' + esc(call || _('未填呼号')) + '</b>' + (parts.length ? '<span>' + esc(parts.join(' · ')) + '</span>' : '');
    box.classList.toggle('no-call', !call);   // 不用 empty：那是列表空状态的通用样式（带 56px 内边距）
  }

  function updatePowerHint(form) {
    var hint = $('[data-hint]', form);
    if (!hint) return null;
    var els = form.elements, lic = licenseFor(form);
    var issue = formState(form).type === 'SWL' ? null : powerCheck(els.freq.value, els.band.value, els.power.value, lic);
    var src = form === Log.form && Log.powerSrc && !Log.powerManual ? Log.powerSrc : '';
    hint.textContent = issue || [powerLimitText(els.freq.value, els.band.value, lic), src].filter(Boolean).join(' · ');
    hint.classList.toggle('bad', !!issue);
    els.power.classList.toggle('warn', !!issue);
    return issue;
  }

  function ensureOption(select, value) {
    if (!value) return;
    var exists = $$('option', select).some(function (o) { return o.value === value; });
    if (!exists) { var o = document.createElement('option'); o.value = value; o.textContent = value; select.appendChild(o); }
  }

  function fillForm(form, q) {
    var els = form.elements;
    var ts = (q.ts || '').replace('T', ' ');
    els.call.value = q.call || '';
    els.date.value = ts.slice(0, 10);
    els.time.value = ts.slice(11, 16);
    els.qso_type.value = q.qso_type || '';
    els.via.value = q.via || '';
    DATA_FIELDS.forEach(function (f) {
      var el = els[f.k];
      if (!el) return;
      var v = q[f.k];
      if (f.k === 'freq' || f.k === 'freq_rx') v = fmtFreq(v);
      if (f.k === 'time_off' && v) v = String(v).slice(0, 5);
      if (el.tagName === 'SELECT') ensureOption(el, v);
      el.value = v == null ? '' : v;
    });
    if (form.elements._offset) form.elements._offset.value = '';
    // 自动识别的值放在占位符里：保持留空，下次保存时仍会自动识别
    AUTO_KEYS.forEach(function (k) {
      var el = els[k];
      var auto = (k === 'province' ? q.auto_province : q.auto_country) === '1';
      el.removeAttribute('data-auto'); el.removeAttribute('data-auto-v');
      if (el.tagName === 'SELECT') { if (auto) el.value = ''; return; }
      el.placeholder = '';
      if (auto && q[k]) setAuto(el, q[k]);
    });
    applyState(form);
  }

  function readForm(form) {
    var els = form.elements, s = formState(form);
    var out = {
      call: els.call.value.trim().toUpperCase().replace(/\s+/g, ''),
      ts: els.date.value + ' ' + (normHM(els.time.value) || els.time.value) + ':00',
      qso_type: s.type, via: s.via
    };
    DATA_FIELDS.forEach(function (f) {
      var el = els[f.k];
      if (!el) return;
      var visible = !(f.when && !f.when(s)) && !(f.section.when && !f.section.when(s));
      out[f.k] = visible ? el.value.trim() : '';
    });
    if (out.freq) out.freq = out.freq.replace(',', '.');
    if (out.freq_rx) out.freq_rx = out.freq_rx.replace(',', '.');
    return out;
  }

  // ---- 字段报错（所有表单共用）：红框之外，也让读屏知道“哪个框错了、错在哪”。
  //   框上设 aria-invalid，aria-describedby 指向本表单的报错文字；先写文字、再设属性、最后聚焦，
  //   读屏聚焦到这个框时就会念出原因。字段报错时报错文字暂不当 alert 播报（否则会念两遍），
  //   服务器返回这类不属于某个框的错误照旧是 alert。改了这个框，红框和报错文字一起消失。
  var fieldErrN = 0;
  function unmarkField(el) {
    if (!el || !el.getAttribute) return;
    el.classList.remove('invalid');
    el.removeAttribute('aria-invalid');
    var id = el.getAttribute('data-err-for');
    if (id) {
      var d = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(function (x) { return x && x !== id; });
      if (d.length) el.setAttribute('aria-describedby', d.join(' ')); else el.removeAttribute('aria-describedby');
      el.removeAttribute('data-err-for');
    }
  }
  function resetErrBox(form) {
    var box = $('.form-error', form);
    if (box && box.hasAttribute('data-field-err')) { box.removeAttribute('data-field-err'); box.textContent = ''; box.setAttribute('role', 'alert'); }
  }
  function clearFieldErrors(form) {
    $$('.invalid, [aria-invalid="true"]', form).forEach(unmarkField);
    resetErrBox(form);
  }
  function markFieldError(form, el, msg, noFocus) {
    clearFieldErrors(form);
    if (!el) return msg;
    var box = $('.form-error', form);
    if (box) {
      if (!box.id) box.id = 'form-err-' + (++fieldErrN);
      box.removeAttribute('role'); box.setAttribute('data-field-err', ''); box.textContent = msg;
      var d = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
      if (d.indexOf(box.id) < 0) d.push(box.id);
      el.setAttribute('aria-describedby', d.join(' ')); el.setAttribute('data-err-for', box.id);
    }
    el.classList.add('invalid'); el.setAttribute('aria-invalid', 'true');
    var more = el.closest('details');
    if (more) more.open = true;
    if (!form.qsoErrWatch) {
      form.qsoErrWatch = true;
      var off = function (e) {
        var t = e.target;
        if (t && t.getAttribute && t.getAttribute('aria-invalid') === 'true') unmarkField(t);
        // 有的框自己的输入处理已经先清掉了红框：只要表单里没有出错的框了，报错文字也清掉
        if (!$('[aria-invalid="true"]', form)) resetErrBox(form);
      };
      form.addEventListener('input', off); form.addEventListener('change', off);
    }
    if (!noFocus) el.focus();
    return msg;
  }

  function validate(form, data) {
    clearFieldErrors(form);
    var bad = null, msg = '';
    function fail(name, m) { if (!bad) { bad = form.elements[name]; msg = m; } }
    var callRe = /^[A-Z0-9]{1,8}(\/[A-Z0-9]{1,8}){0,2}$/;
    if (!data.call) fail('call', _('请输入对方呼号'));
    else if (!callRe.test(data.call)) fail('call', _('呼号格式不正确'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.elements.date.value)) fail('date', _('请填写日期'));
    if (!normHM(form.elements.time.value)) fail('time', _('时间格式不正确，例如 1355 或 13:55'));
    ['freq', 'freq_rx'].forEach(function (k) {
      if (data[k] && !(num(data[k]) > 0 && /^[0-9.]+$/.test(data[k]))) fail(k, _('频率需为数字（MHz）'));
    });
    ['power', 'rx_pwr'].forEach(function (k) {
      if (data[k] && !/^\d+(\.\d+)?\s*[wW]?$/.test(data[k])) fail(k, _('功率请填写数字（单位 W）'));
    });
    var gridRe = /^[A-R]{2}([0-9]{2}([A-X]{2}([0-9]{2})?)?)?$/i;
    if (data.grid && !gridRe.test(data.grid)) fail('grid', _('网格格式不正确，例如 OL72 或 OL72bm'));
    if (data.my_grid && !gridRe.test(data.my_grid)) fail('my_grid', _('我的网格格式不正确'));
    ['ctcss', 'ctcss_rx'].forEach(function (k) {
      if (data[k] && !/^(\d{2,3}(\.\d)?|D[0-7]{3}[NI]?)$/i.test(data[k])) fail(k, _('亚音请填写 CTCSS 频率（如 88.5）或 DCS 码（如 D023N）'));
    });
    if (data.time_off && !normTime(data.time_off)) fail('time_off', _('结束时间格式不正确'));
    ['station_call', 'operator', 'heard_with'].forEach(function (k) {
      if (data[k] && !callRe.test(data[k].toUpperCase())) fail(k, _('呼号格式不正确'));
    });
    if (data.via === 'RPT' && !data.freq_rx && !data.freq) fail('freq_rx', _('请填写中继频率'));
    if (bad) return markFieldError(form, bad, msg);
    return '';
  }

  // ================================================================== 应用状态
  var App = { settings: { profiles: [], repeaters: [], license: {} }, view: null };
  var Log = { form: null, powerOk: {}, live: true, prefilled: {}, lastRst: '', lookupSeq: 0, lookup: null, initialized: false };
  var Book = { offset: 0, limit: 50, total: 0, items: [], selMode: false, sel: {} };

  // ================================================================== 登录
  function showAuth(setup) {
    $('#boot').hidden = true;
    $('#shell').hidden = true;
    $('#modal').hidden = true;
    $('#auth').hidden = false;
    var form = $('#auth-form');
    form.setAttribute('data-setup', setup ? '1' : '');
    $('#auth-title').textContent = setup ? _('开始使用') : _('欢迎回来');
    $('#auth-desc').textContent = setup ? _('首次使用，请设置登录密码。之后在任何设备上都用它登录。') : _('输入密码以继续。');
    $('#auth-call-wrap').hidden = !setup;
    $('#auth-confirm-wrap').hidden = !setup;
    $('#auth-code-wrap').hidden = !(setup && App.setupCode);
    $('#auth-submit').textContent = setup ? _('创建并进入') : _('登录');
    $('#auth-password').setAttribute('autocomplete', setup ? 'new-password' : 'current-password');
    $('#auth-error').textContent = '';
    $('#auth-passkey').hidden = true;
    if (!setup && window.PublicKeyCredential && window.isSecureContext) {
      api('GET', '/api/state').then(function (st) { $('#auth-passkey').hidden = !st.passkey_login; }).catch(function () {});
    }
    setTimeout(function () { (setup ? $('#auth-call') : $('#auth-password')).focus(); }, 50);
  }

  // ================================================================== 通行密钥（WebAuthn）
  function b64uToBuf(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  function bufToB64u(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function credJson(c) {
    var r = c.response, out = { id: c.id, rawId: bufToB64u(c.rawId), type: c.type, response: { clientDataJSON: bufToB64u(r.clientDataJSON) } };
    if (r.attestationObject) out.response.attestationObject = bufToB64u(r.attestationObject);
    if (r.authenticatorData) { out.response.authenticatorData = bufToB64u(r.authenticatorData); out.response.signature = bufToB64u(r.signature); }
    if (r.userHandle) out.response.userHandle = bufToB64u(r.userHandle);
    return out;
  }
  function passkeyErr(e) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return _('已取消，或没有可用的通行密钥');
    if (e && e.name === 'InvalidStateError') return _('这台设备已经添加过通行密钥了');
    if (e && e.name === 'SecurityError') return _('这个地址不能使用通行密钥（需要 HTTPS 和主机名）');
    return (e && e.message) || _('操作失败');
  }
  function passkeyLogin() {
    var err = $('#auth-error');
    err.textContent = '';
    api('POST', '/api/passkey-login/options', {}).then(function (o) {
      return navigator.credentials.get({ publicKey: { challenge: b64uToBuf(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: o.userVerification, allowCredentials: [] } });
    }).then(function (c) { return api('POST', '/api/passkey-login', { credential: credJson(c) }); })
      .then(function () { enterApp(); }, function (e) {
        // 旧版 Edge 只支持一部分通行密钥功能，不能“不输用户名直接选密钥”登录
        err.textContent = window.QSO_OLD_BROWSER === 'edge' ? _('这个浏览器（旧版 Edge）不支持用通行密钥登录，请输入密码登录，或换用新版 Edge') : passkeyErr(e);
      });
  }

  function initAuth() {
    $('#auth-passkey').addEventListener('click', passkeyLogin);
    $('#auth-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var setup = this.getAttribute('data-setup') === '1';
      var pw = $('#auth-password').value, err = $('#auth-error');
      clearFieldErrors(this); err.textContent = '';
      if (pw.length < 8) { markFieldError(this, $('#auth-password'), _('密码至少 8 位')); return; }
      if (setup && pw !== $('#auth-confirm').value) { markFieldError(this, $('#auth-confirm'), _('两次输入的密码不一致')); return; }
      var btn = $('#auth-submit');
      btn.disabled = true;
      var req = setup
        ? api('POST', '/api/setup', { password: pw, station_call: $('#auth-call').value.trim(), setup_code: $('#auth-code').value.trim() })
        : api('POST', '/api/login', { password: pw });
      req.then(function () {
        $('#auth-password').value = '';
        $('#auth-confirm').value = '';
        enterApp();
      }, function (e2) { err.textContent = e2.message; if (setup && /设置码/.test(e2.message)) { $('#auth-code-wrap').hidden = false; $('#auth-code').focus(); } else $('#auth-password').select(); })
        .then(function () { btn.disabled = false; });
    });
  }

  function enterApp() {
    $('#auth').hidden = true;
    $('#boot').hidden = true;
    $('#shell').hidden = false;
    loadOnline();
    loadRepDir();
    loadSettings().then(function () {
      if (!Log.initialized) { resetLog(true); Log.initialized = true; }
      route();
      shortPlaceholders();
      maybeOnboard();
      api('GET', '/api/state').then(function (st) { checkClock(st.server_time); showSysWarn(st.warnings); }).catch(function () {});
      pollLive();
    });
  }

  // ================================================================== 路由
  var VIEWS = ['log', 'book', 'stats', 'tools', 'settings'];
  function go(view) {
    if (location.hash !== '#' + view) location.hash = view;
    else route();
  }
  function route() {
    if ($('#shell').hidden) return;
    // 切换页面时收起弹窗与下拉
    if (!$('#modal').hidden) closeEdit();
    if (!$('#sheet').hidden) closeSheet();
    $('#jsonbox').hidden = true;
    if (openCombo) openCombo.close();
    var v = (location.hash || '').replace('#', '');
    if (v === 'tools/beacons') { var bs = beaconState(); bs.on = true; saveBeacon(bs); location.replace('#log'); return; }   // 旧地址：信标已并入记录页
    if (v.indexOf('tools/') === 0) {   // 工具的独立地址：#tools/sstv
      var tid = v.slice(6);
      if (TOOL_FN[tid]) store('tool', tid);
      v = 'tools';
    }
    if (VIEWS.indexOf(v) === -1) v = 'log';
    App.view = v;
    VIEWS.forEach(function (name) { $('#view-' + name).hidden = name !== v; });
    $$('[data-view]').forEach(function (b) {
      var on = b.getAttribute('data-view') === v;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $('#topbar-title').textContent = _($('#view-' + v).getAttribute('data-title'));
    // 换页面时回到顶部；但在工具页里换工具不跳（否则手机上会先跳到顶、再滑下来）
    if (!(v === 'tools' && App.prevView === 'tools')) window.scrollTo(0, 0);
    var changed = App.prevView !== v;
    App.prevView = v;
    if (changed) {
      document.title = _($('#view-' + v).getAttribute('data-title')) + ' · QSO Log';
      // 键盘 / 读屏用户换页后从页首开始；首次打开不抢焦点
      if (App.routed && !(v === 'log' && window.matchMedia('(min-width: 761px)').matches)) {
        var h1 = $('#view-' + v + ' h1');
        if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
      }
    }
    App.routed = true;
    if (v === 'log') { loadRecent(); if (window.matchMedia('(min-width: 761px)').matches) Log.form.elements.call.focus(); }
    if (v === 'book') loadBook(true);
    if (v === 'stats') loadStats();
    if (v === 'settings') { renderSettings(); if (store('settingsTab') === 'link') loadLinkage(); }
    if (v === 'log') pollLive();
    if (v === 'tools') renderTools(); else { clearInterval(Tools.timer); if (Tools.cleanup) { Tools.cleanup(); Tools.cleanup = null; } }
  }

  // ================================================================== 设置
  var PROFILE_TYPES = [['fixed', _('固定台')], ['mobile', _('车载')], ['portable', _('便携（手台）')], ['field', _('野外 / 临时')]];
  var TYPE_NAME = { fixed: _('固定台'), mobile: _('车载'), portable: _('便携（手台）'), field: _('野外 / 临时') };
  var POWER_ROWS = [['SSB', _('SSB 单边带')], ['CW', _('CW 等幅报')], ['AM', _('AM 调幅')], ['FM', _('FM / 数字话音')], ['DIGI', _('数字模式（FT8 等）')]];
  var CLASS_OPTS = [['', _('未设置')], ['A', _('A 类')], ['B', _('B 类')], ['B_OLD', _('B 类（2024-03-01 前取得）')], ['C', _('C 类')]];

  function byId(list, id) { return (list || []).filter(function (x) { return x.id === id; })[0] || null; }
  function homeAddress() { return (App.settings.addresses || []).filter(function (a) { return a.home; })[0] || null; }
  function currentProfile() {
    var list = App.settings.profiles || [];
    var id = store('profile');
    return list.filter(function (p) { return p.id === id; })[0] || list[0] || {};
  }
  function myCall() { return (App.settings.me || {}).call || ''; }
  // 当前操作员对应的操作证等级（实习或未登记时按本人）
  function primaryLicense() {
    var list = App.settings.licenses || [];
    return list.filter(function (l) { return l.primary; })[0] || list[0] || null;
  }
  // 适用的限制：操作员的操作证等级与是否未成年（实习或未登记时按本人）+ 所用电台执照的核定功率
  function licenseFor(form) {
    var S = App.settings, mine = (S.me || {}).license || {};
    var lic = { 'class': mine['class'] || '', minor: !!mine.minor };
    if (form && form.elements.operator_name) {
      var keys = [form.elements.operator_name.value.trim().toUpperCase(), form.elements.operator.value.trim().toUpperCase()];
      (S.operators || []).forEach(function (o) {
        var c = o.license || {};
        if (!c['class'] && !c.minor) return;
        var ok = [o.name, o.call].concat((o.calls || []).map(function (x) { return x.call; }))
          .some(function (k) { return k && keys.indexOf(String(k).toUpperCase()) >= 0; });
        if (ok) lic = { 'class': c['class'] || lic['class'], minor: !!c.minor };
      });
    }
    var no = form && form.elements.license_no ? form.elements.license_no.value.trim() : '';
    var st = (S.licenses || []).filter(function (l) { return no && (l.number === no || l.call === no); })[0] || primaryLicense();
    lic.hf_max = st ? st.hf_max : '';
    lic.vhf_max = st ? st.vhf_max : '';
    return lic;
  }
  function daysUntil(date) {
    if (!date) return null;
    var a = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
    var t = utcParts().date;
    var b = Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10));
    return Math.round((a - b) / 864e5);
  }
  // 证书换发、执照到期提醒
  function reminders() {
    var S = App.settings, out = [];
    function cert(c, who) {
      if (c && c.version === 'old') out.push(_('{0}的旧版操作证书{1}', [who, utcParts().date > RENEW_DEADLINE ? _('已过换发期限') : _('需在 ') + RENEW_DEADLINE + _(' 前换发')]));
    }
    cert((S.me || {}).license, _('你'));
    (S.operators || []).forEach(function (o) { cert(o.license, o.name || o.call); });
    (S.licenses || []).forEach(function (l) {
      var d = daysUntil(l.expires);
      if (d === null) return;
      if (d < 0) out.push(_('电台执照 {0} 已于 {1} 到期', [l.number || l.call, l.expires]));
      else if (d <= 60) out.push(_('电台执照 {0} 将于 {1} 到期（还有 {2} 天）', [l.number || l.call, l.expires, d]));
    });
    return out;
  }
  function renderReminders() {
    var box = $('#reminders');
    if (!box) return;
    var r = reminders();
    box.hidden = !r.length;
    box.innerHTML = r.map(function (t) { return '<li>' + icon('i-alert') + '<span>' + esc(t) + '</span></li>'; }).join('');
  }

  // 证书 / 执照提醒：同样的内容每天最多弹一次；点“知道了”后 7 天内不再弹（设置页里一直可见）
  function showReminderToast() {
    var r = reminders();
    if (!r.length) return;
    var key = r.join('|'), today = utcParts().date, seen = store('remindSeen') || {}, mute = store('remindMute') || {};
    if (seen.key === key && seen.day === today) return;
    if (mute.key === key && mute.until >= today) return;
    store('remindSeen', { key: key, day: today });
    var until = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    setTimeout(function () {
      toast(r[0] + (r.length > 1 ? _('（另有 {0} 项提醒，见设置 → 执照与中继）', [r.length - 1]) : ''), 'warn', {
        label: _('知道了'), keep: true, fn: function () { store('remindMute', { key: key, until: until }); }
      });
    }, 800);
  }

  function loadSettings() {
    return api('GET', '/api/settings').then(function (s) {
      App.settings = s;
      store('settingsCache', s);
      onSettingsChanged();
      if (!App.remindedOnce) {
        App.remindedOnce = true;
        showReminderToast();
      }
    }).catch(function (err) {
      // 断网：用上次缓存的设置继续记录
      var cached = store('settingsCache');
      if (err && err.offline && cached) { App.settings = cached; onSettingsChanged(); }
    });
  }

  function saveSettings(patch) {
    return api('PUT', '/api/settings', patch).then(function (s) {
      App.settings = s;
      onSettingsChanged();
      if (App.view === 'settings') renderSettings();
      return s;
    }, function (err) { toast(err.message, 'err'); throw err; });
  }

  function onSettingsChanged() {
    var s = App.settings;
    var rs = $('#reg-select'); if (rs) rs.value = regRegion();
    var prof = currentProfile();
    $$('[data-bind="station_call"]').forEach(function (el) { el.textContent = myCall() || _('通联日志'); });
    $('#app-version').textContent = 'v' + (s.version || '');
    var sel = $('[data-profile]', Log.form);
    if (sel) {
      sel.innerHTML = (s.profiles || []).map(function (p) {
        return '<option value="' + esc(p.id) + '">' + esc(dn(p.name) + ' · ' + (TYPE_NAME[p.type] || _('固定台'))) + '</option>';
      }).join('');
      sel.value = prof.id || '';
      $('.profile-pick', Log.form).hidden = !(s.profiles || []).length;
    }
    $$('[data-preset]').forEach(function (p) {
      p.innerHTML = '<option value="">' + ((s.repeaters || []).length ? _('选择常用中继…') : _('暂无常用中继')) + '</option>' +
        (s.repeaters || []).map(function (r) {
          return '<option value="' + esc(r.id) + '">' + esc(r.name + ' · ' + fmtFreq(r.freq_rx) + (r.ctcss ? ' · ' + r.ctcss : '')) + '</option>';
        }).join('');
    });
    var fp = $('#flt-province');
    if (fp && fp.options.length <= 1) {
      fp.insertAdjacentHTML('beforeend', PROVINCE_GROUPS.map(function (g) {
        return '<optgroup label="' + g[0] + '">' + g[1].map(function (p) { return '<option value="' + esc(p) + '">' + esc(P(provShort(p))) + '</option>'; }).join('') + '</optgroup>';
      }).join(''));
    }
    if (Log.form) updatePowerHint(Log.form);
    if (Edit.form) updatePowerHint(Edit.form);
  }

  // ---------------------------------------------------------------- 列表型设置
  var LISTS = {
    profiles: {
      el: '#profile-list', title: _('台站配置'), min: 1,
      item: function (p) {
        var S = App.settings, rig = byId(S.rigs, p.rig), ant = byId(S.antennas, p.antenna);
        var addr = byId(S.addresses, p.address) || (p.type === 'fixed' ? homeAddress() : null), op = byId(S.operators, p.operator);
        return { title: dn(p.name), badge: TYPE_NAME[p.type], current: p.id === currentProfile().id,
          sub: [p.call || myCall(), op ? _('操作员 {0}', [op.name || op.call]) : '', rig && rig.name, ant && ant.name, addr && addr.name,
            (function () { var l = byId(S.licenses, p.license); return l ? _('执照 {0}', [l.number || l.call]) : ''; })()].filter(Boolean).join(' · ') };
      },
      form: function () {
        var S = App.settings;
        return [
          { k: 'name', label: _('名称'), type: 'text', max: 30, ph: _('例如 家里、车上、山顶'), cls: 'span-3 m-half' },
          { k: 'type', label: _('类型'), type: 'select', opts: PROFILE_TYPES, cls: 'span-3 m-half' },
          { k: 'call', label: _('使用呼号'), type: 'select', cls: 'span-3 m-half',
            opts: [['', _('主呼号{0}', [myCall() ? ' · ' + myCall() : ''])]].concat(((S.me || {}).calls || []).map(function (c) { return [c.call, c.call + (c.label ? ' · ' + c.label : '')]; })) },
          { k: 'operator', label: _('默认操作员'), type: 'select', cls: 'span-3 m-half',
            opts: [['', _('本人')]].concat((S.operators || []).map(function (o) { return [o.id, (o.name || o.call) + (o.trainee ? _('（实习）') : '')]; })) },
          { k: 'rig', label: _('设备'), type: 'select', cls: 'span-2 m-half', opts: [['', '—']].concat((S.rigs || []).map(function (r) { return [r.id, r.name]; })) },
          { k: 'antenna', label: _('天线'), type: 'select', cls: 'span-2 m-half', opts: [['', '—']].concat((S.antennas || []).map(function (a) { return [a.id, a.name]; })) },
          { k: 'license', label: _('电台执照'), type: 'select', cls: 'span-6',
            opts: [['', _('使用主执照')]].concat((S.licenses || []).map(function (l) { return [l.id, (l.number || _('未填编号')) + (l.call ? ' · ' + l.call : '') + (l.primary ? _('（主执照）') : '')]; })) },
          { k: 'address', label: _('地址'), type: 'select', cls: 'span-2',
            opts: [['', _('固定台用固定台地址，其他不填')]].concat((S.addresses || []).map(function (a) { return [a.id, a.name + (a.home ? _('（固定台）') : '')]; })) }
        ];
      },
      blank: { type: 'fixed' }
    },
    licenses: {
      el: '#license-list', title: _('电台执照'),
      item: function (l) {
        var d = daysUntil(l.expires);
        var badge = d === null ? '' : d < 0 ? _('已过期') : d <= 60 ? _('即将到期') : '';
        return { title: (l.number || _('未填编号')) + (l.call ? ' · ' + l.call : ''), badge: [l.primary ? _('主执照') : '', badge].filter(Boolean).join(' · '),
          sub: [l.kind === 'area' ? _('设置区域 {0}', [l.site || '—']) : _('台址 {0}', [l.site || '—']), l.freqs,
            l.hf_max || l.vhf_max ? _('核定功率 {0}{1}', [l.hf_max ? _('短波 ') + l.hf_max + 'W' : '', l.vhf_max ? _(' 超短波 ') + l.vhf_max + 'W' : '']) : '',
            l.expires ? _('有效期至 {0}', [l.expires]) : ''].filter(Boolean).join(' · ') };
      },
      form: function () {
        return [
          { k: 'number', label: _('执照编号'), type: 'text', mono: true, max: 40, cls: 'span-3 m-half' },
          { k: 'call', label: _('呼号'), type: 'text', mono: true, upper: true, max: 20, combo: 'mycall', cls: 'span-3 m-half' },
          { k: 'kind', label: _('类型'), type: 'select', opts: [['fixed', _('固定台址')], ['area', _('设置区域（移动 / 便携）')]], cls: 'span-3 m-half' },
          { k: 'primary', label: _('设为主执照'), type: 'switch', cls: 'span-3 m-half' },
          { k: 'site', label: _('台址 / 设置区域'), type: 'text', max: 120, cls: 'span-6' },
          { k: 'freqs', label: _('使用频率'), type: 'text', max: 120, ph: _('按执照填写，例如 144–146MHz、430–440MHz'), cls: 'span-6' },
          { k: 'hf_max', label: _('核定功率 · 30MHz 以下'), note: 'W', type: 'num', mono: true, max: 8, cls: 'span-3 m-half' },
          { k: 'vhf_max', label: _('核定功率 · 30MHz 以上'), note: 'W', type: 'num', mono: true, max: 8, cls: 'span-3 m-half' },
          { k: 'issued', label: _('颁发日期'), type: 'date', cls: 'span-2 m-half' },
          { k: 'expires', label: _('有效期至'), note: _('不超过 5 年'), type: 'date', cls: 'span-2 m-half' },
          { k: 'authority', label: _('发证机关'), type: 'text', max: 60, combo: 'authority', cls: 'span-2' },
          { k: 'note', label: _('备注'), type: 'text', max: 120, cls: 'span-6' }
        ];
      },
      blank: { kind: 'fixed' }
    },
    rigs: {
      el: '#rig-list', title: _('设备'),
      item: function (r) {
        var pw = POWER_ROWS.map(function (row) {
          var v = (r.power || {})[row[0]] || {};
          return v.hf || v.vhf ? row[0] + ' ' + [v.hf, v.vhf].filter(Boolean).join('/') + 'W' : '';
        }).filter(Boolean).join('  ');
        return { title: dn(r.name), sub: [r.sn ? 'SN ' + r.sn : '', r.approval ? _('核准码 {0}', [r.approval]) : '', pw].filter(Boolean).join(' · ') || _('未填写详情') };
      },
      form: function () {
        return [
          { k: 'name', label: _('名称 / 型号'), type: 'text', max: 60, ph: _('例如 IC-7300'), cls: 'span-3' },
          { k: 'sn', label: _('序列号 SN'), type: 'text', mono: true, max: 60, cls: 'span-3 m-half' },
          { k: 'approval', label: _('型号核准码'), type: 'text', mono: true, max: 60, ph: 'CMIIT ID', cls: 'span-3 m-half' },
          { k: 'note', label: _('备注'), type: 'text', max: 120, cls: 'span-3' },
          { k: 'power', label: _('各模式发射功率'), note: _('W，留空表示不支持或不确定'), type: 'powergrid', cls: 'span-6' }
        ];
      }
    },
    antennas: {
      el: '#antenna-list', title: _('天线'),
      item: function (a) { return { title: a.name, sub: a.note || '' }; },
      form: function () {
        return [
          { k: 'name', label: _('名称 / 型号'), type: 'text', max: 60, ph: _('例如 Diamond X-50、40m 偶极'), cls: 'span-6' },
          { k: 'note', label: _('备注'), type: 'text', max: 120, ph: _('波段、架设高度、方向等'), cls: 'span-6' }
        ];
      }
    },
    addresses: {
      el: '#address-list', title: _('常用地址'),
      item: function (a) { return { title: dn(a.name), badge: a.home ? _('固定台地址') : '', sub: [place(a), a.grid].filter(Boolean).join(' · ') }; },
      form: function () {
        return [
          { k: 'name', label: _('名称'), type: 'text', max: 30, ph: _('例如 家、单位、香山'), cls: 'span-3 m-half' },
          { k: 'home', label: _('设为固定台地址'), type: 'switch', cls: 'span-3 m-half' },
          { k: 'province', label: _('省'), type: 'text', max: 30, combo: 'province', cls: 'span-2 m-half' },
          { k: 'city', label: _('市'), type: 'text', max: 40, combo: 'city', cls: 'span-2 m-half' },
          { k: 'district', label: _('区 / 县'), type: 'text', max: 40, combo: 'district', cls: 'span-2' },
          { k: 'landmark', label: _('地标 / 详细位置'), type: 'text', max: 120, cls: 'span-4', ph: _('可选') },
          { k: 'grid', label: _('网格'), type: 'text', mono: true, max: 8, cls: 'span-2', ph: 'OM89ax' }
        ];
      }
    },
    operators: {
      el: '#operator-list', title: _('操作员'),
      item: function (o) {
        var cls = (o.license || {})['class'];
        return { title: o.name || o.call, badge: o.trainee ? _('实习') : '',
          sub: [o.call, cls ? _('{0}操作证', [LICENSE_RULES[cls].label]) : '', (o.calls || []).map(function (c) { return c.call; }).join(' / '), o.note].filter(Boolean).join(' · ') };
      },
      form: function () {
        return [
          { k: 'name', label: _('姓名'), type: 'text', max: 30, cls: 'span-3 m-half' },
          { k: 'call', label: _('呼号'), type: 'text', mono: true, upper: true, max: 20, ph: _('实习可留空'), cls: 'span-3 m-half' },
          { k: 'trainee', label: _('实习操作员（无呼号或在指导下操作）'), type: 'switch', cls: 'span-6' },
          { k: 'license', label: _('操作证'), type: 'cert', cls: 'span-6' },
          { k: 'calls', label: _('异地 / 海外呼号'), type: 'calls', cls: 'span-6' },
          { k: 'note', label: _('备注'), type: 'text', max: 120, cls: 'span-6' }
        ];
      }
    },
    repeaters: {
      el: '#repeater-list', title: _('常用中继'),
      item: function (r) {
        return { title: r.name, sub: [_('收 {0}', [fmtFreq(r.freq_rx)]), r.freq ? _('发 {0}（{1}）', [fmtFreq(r.freq), fmtOff(r.freq - r.freq_rx)]) : '',
          r.ctcss ? _('亚音 {0}', [r.ctcss]) : '', r.mode, r.note].filter(Boolean).join(' · ') };
      },
      form: function () {
        return [
          { k: 'name', label: _('名称 / 呼号'), type: 'text', max: 60, cls: 'span-6', ph: _('例如 BR1XX 北京 439.460') },
          { k: 'freq_rx', label: _('接收频率'), note: _('下行 MHz'), type: 'num', mono: true, max: 12, cls: 'span-2 m-half' },
          { k: '_offset', label: _('频差'), note: 'MHz', type: 'text', mono: true, max: 9, combo: 'offset', ph: '-5.000', cls: 'span-2 m-half' },
          { k: 'freq', label: _('发射频率'), note: _('上行 MHz'), type: 'num', mono: true, max: 12, cls: 'span-2' },
          { k: 'ctcss', label: _('亚音'), note: _('发射'), type: 'text', mono: true, upper: true, max: 8, combo: 'tone', cls: 'span-2 m-half', ph: '88.5' },
          { k: 'ctcss_rx', label: _('亚音'), note: _('接收'), type: 'text', mono: true, upper: true, max: 8, combo: 'tone', cls: 'span-2 m-half', ph: _('可选') },
          { k: 'mode', label: _('模式'), type: 'mode', cls: 'span-2' },
          { k: 'note', label: _('备注'), type: 'text', max: 120, cls: 'span-6', ph: _('覆盖范围、管理员等') }
        ];
      },
      blank: { mode: 'FM' }
    }
  };

  function renderLists() {
    Object.keys(LISTS).forEach(function (key) {
      var cfg = LISTS[key], list = App.settings[key] || [];
      $(cfg.el).innerHTML = list.map(function (x) {
        var it = cfg.item(x);
        return '<li><div class="item-main"><div class="item-title">' + esc(it.title || '—') +
          (it.badge ? '<span class="badge badge-worked">' + esc(it.badge) + '</span>' : '') +
          (it.current ? _('<span class="badge badge-new">当前</span>') : '') + '</div>' +
          '<div class="item-sub">' + esc(it.sub || '') + '</div></div>' +
          '<button type="button" class="icon-btn" data-edit-item="' + key + ':' + esc(x.id) + _('" aria-label="编辑">') + icon('i-edit') + '</button></li>';
      }).join('') || _('<li class="item-empty">还没有') + cfg.title + '。</li>';
    });
  }

  function editItem(key, id) {
    var cfg = LISTS[key], list = (App.settings[key] || []).slice(), idx = -1;
    list.forEach(function (x, i) { if (x.id === id) idx = i; });
    openSheet({
      title: (idx >= 0 ? _('编辑') : _('新增')) + cfg.title,
      fields: cfg.form(),
      values: idx >= 0 ? list[idx] : (cfg.blank || {}),
      onSave: function (data) {
        if (idx >= 0) { data.id = list[idx].id; list[idx] = data; } else list.push(data);
        if (key === 'addresses' && data.home) list.forEach(function (a) { if (a !== data) a.home = false; });
        if (key === 'licenses' && data.primary) list.forEach(function (a) { if (a !== data) a.primary = false; });
        var patch = {}; patch[key] = list;
        return api('PUT', '/api/settings', patch).then(function (s) {
          App.settings = s; onSettingsChanged(); renderSettings(); toast(_('已保存'));
          if (Log.form && (key === 'profiles' || key === 'rigs' || key === 'addresses' || key === 'antennas' || key === 'licenses')) applyProfile(true);
        });
      },
      onDelete: idx >= 0 && !(cfg.min && list.length <= cfg.min) ? function () {
        list.splice(idx, 1);
        var patch = {}; patch[key] = list;
        return api('PUT', '/api/settings', patch).then(function (s) { App.settings = s; onSettingsChanged(); renderSettings(); toast(_('已删除')); });
      } : null
    });
  }

  // 呼号行编辑器（异地 / 海外呼号）
  function callRowsHtml(list) {
    return (list || []).map(callRowHtml).join('');
  }
  function callRowHtml(c) {
    c = c || {};
    return _('<div class="call-row-item"><input class="input mono upper" data-cr="call" maxlength="20" autocapitalize="characters" spellcheck="false" placeholder="例如 VR2/BG1ABC" value="') + esc(c.call || '') + '">' +
      _('<input class="input" data-cr="label" maxlength="40" placeholder="地区 / 说明，例如 香港、日本" value="') + esc(c.label || '') + '">' +
      _('<button type="button" class="icon-btn" data-cr-del aria-label="删除">') + icon('i-x') + '</button></div>';
  }
  function readCallRows(box) {
    return $$('.call-row-item', box).map(function (row) {
      return { call: $('[data-cr="call"]', row).value.trim().toUpperCase(), label: $('[data-cr="label"]', row).value.trim() };
    }).filter(function (c) { return c.call; });
  }
  function wireCallRows(box, addBtn) {
    box.addEventListener('click', function (e) {
      var d = e.target.closest('[data-cr-del]');
      if (d) d.closest('.call-row-item').remove();
    });
    if (addBtn) addBtn.addEventListener('click', function () {
      box.insertAdjacentHTML('beforeend', callRowHtml());
      $$('[data-cr="call"]', box).pop().focus();
    });
  }
  var CERT_VERSIONS = [['new', _('新版：业余无线电台操作技术能力验证证书')], ['old', _('旧版：中国无线电协会业余电台操作证书')]];
  var RENEW_DEADLINE = '2026-12-31';
  function certHtml(c) {
    c = c || {};
    function opts(list, cur) { return list.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === (cur || '') ? ' selected' : '') + '>' + o[1] + '</option>'; }).join(''); }
    return '<div class="cert-grid">' +
      _('<label class="field"><span class="field-label">等级</span><select class="input select" data-cert="class">') + opts(CLASS_OPTS, c['class']) + '</select></label>' +
      _('<label class="field"><span class="field-label">证书版本</span><select class="input select" data-cert="version">') + opts(CERT_VERSIONS, c.version || 'new') + '</select></label>' +
      _('<label class="field"><span class="field-label">证书编号</span><input class="input mono" data-cert="number" maxlength="40" value="') + esc(c.number || '') + '"></label>' +
      _('<label class="field"><span class="field-label">发证日期</span><input class="input mono" type="date" data-cert="date" value="') + esc(c.date || '') + '"></label>' +
      _('<label class="field span-all"><span class="field-label">核发机构</span><input class="input" data-cert="authority" data-combo="authority" maxlength="60" value="') + esc(c.authority || '') + '"></label>' +
      '<label class="switch span-all"><input type="checkbox" data-cert="minor"' + (c.minor ? ' checked' : '') + _('><span class="switch-ui"></span><span>未成年人（只能使用 30–3000MHz、不大于 25W，第八条）</span></label>') +
      '<p class="cert-hint span-all" data-cert-hint>' + esc(certHint(c)) + '</p>' +
      '</div>';
  }
  function certHint(c) {
    var isC = c['class'] === 'C';
    if ((c.version || 'new') === 'old') {
      var renew = isC ? _('新版 C 类由中国无线电协会统一组织换发') : _('新版 A、B 类按核发地向所在省级无线电管理机构换发');
      return _('旧版 A、B、C 类证书都是中国无线电协会核发的《中国无线电协会业余电台操作证书》。{0}{1}。', [utcParts().date > RENEW_DEADLINE ? _('换发期限（') + RENEW_DEADLINE + _('）已过，请尽快换发；') : _('可使用至 ') + RENEW_DEADLINE + _('，请在此前换发；'), renew]);
    }
    if (isC) return _('C 类由国家层面组织：中国无线电协会业余无线电分会组织考核和换发，工业和信息化部无线电管理局监督。核发机构以证书上印的为准。');
    return _('新版 A、B 类证书由省级无线电管理机构（各省工业和信息化厅、经济和信息化厅等）核发，以证书上印的为准。');
  }
  function readCert(box) {
    var o = {};
    $$('[data-cert]', box).forEach(function (el) {
      var k = el.getAttribute('data-cert');
      if (k) o[k] = el.type === 'checkbox' ? el.checked : el.value.trim();
    });
    if (o.version === 'old' && !o.authority && box.closest && box.closest('form')) o.authority = _('中国无线电协会');
    return o;
  }
  function wireCert(box) {
    initCombos(box);
    initControls(box);
    var auth = $('[data-cert="authority"]', box);
    function update() {
      var c = readCert(box);
      $('[data-cert-hint]', box).textContent = certHint(c);
      // 旧版证书统一由中国无线电协会核发：留空时自动填入
      if (c.version === 'old' && !auth.value.trim()) auth.value = _('中国无线电协会');
      auth.placeholder = c.version === 'old' ? _('中国无线电协会') : c['class'] === 'C' ? _('国家层面，以证书为准') : _('所在省级无线电管理机构，以证书为准');
    }
    ['version', 'class'].forEach(function (k) {
      var el = $('[data-cert="' + k + '"]', box);
      if (el) el.addEventListener('change', update);
    });
    update();
  }
  function powerGridHtml(p) {
    p = p || {};
    return _('<table class="power-grid"><thead><tr><th>模式</th><th>短波 HF<em>30MHz 以下</em></th><th>超短波 V/UHF<em>30MHz 以上</em></th></tr></thead><tbody>') +
      POWER_ROWS.map(function (row) {
        var v = p[row[0]] || {};
        return '<tr><td>' + row[1] + '</td>' + ['hf', 'vhf'].map(function (b) {
          return '<td><input class="input mono" inputmode="decimal" maxlength="8" data-pw="' + row[0] + ':' + b + '" value="' + esc(v[b] || '') + '" placeholder="—"></td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table>';
  }
  function readPowerGrid(box) {
    var out = {};
    $$('[data-pw]', box).forEach(function (el) {
      var k = el.getAttribute('data-pw').split(':');
      out[k[0]] = out[k[0]] || {};
      out[k[0]][k[1]] = el.value.trim();
    });
    return out;
  }

  function renderSettings() {
    var s = App.settings, me = s.me || {};
    applyTheme();
    var tab = store('settingsTab') || 'station';
    $$('[data-tab]', $('#settings-tabs')).forEach(function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === tab)); });
    $$('[data-panel]').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== tab; });
    if (tab === 'system' && !renderSettings.aboutLoaded) { renderSettings.aboutLoaded = true; loadAbout(); loadAccount(); loadHttps(); }
    if (tab === 'mcp' && !renderSettings.mcpLoaded) { renderSettings.mcpLoaded = true; loadMcp(); }
    // 我的呼号与操作证
    var mf = $('#me-form');
    mf.elements.call.value = me.call || '';
    mf.elements.name.value = me.name || '';
    $('#me-calls').innerHTML = callRowsHtml(me.calls);
    $('#me-cert').innerHTML = certHtml(me.license);
    wireCert($('#me-cert'));
    renderLists();
    renderRules();
    renderReminders();
    // 国家数据
    var c = s.cty || {};
    var builtin = c.source === 'builtin', bundled = c.source === 'bundled';
    $('#cty-note').textContent = builtin ? _('当前：内置简表') : bundled ? _('当前：内置 AD1C 数据 {0}（{1} 个 DXCC 实体）', [c.bundled_version || '', c.entities])
      : _('当前：上传的 {0}（{1} 个实体）', [c.source, c.entities]);
    $('#cty-desc').textContent = builtin
      ? _('内置简表覆盖约 150 个常见国家/地区，只按呼号前缀估算。需要准确的 DXCC 实体、CQ/ITU 分区和大洲时，到 country-files.com 下载 AD1C 的 cty.dat（或含 DXCC 编号的 cty.csv）后在这里上传。')
      : bundled
        ? _('已内置 AD1C Country Files（') + (c.bundled_version || '') + _('），可识别全部 DXCC 实体、CQ / ITU 分区和大洲，包括特殊呼号例外。数据每隔几个月会更新：到 country-files.com 下载新的 cty.dat 后在这里上传即可覆盖内置数据。中国呼号的省份按分区号与后缀首字母推断；带 /数字 的异地操作只提示所在分区。')
        : _('正在使用上传的 AD1C Country Files 识别国家/地区与分区（含特殊呼号例外）。手动填写过的国家/地区和省份不会被改动。');
    $('#cty-reset').hidden = builtin || bundled;
    api('GET', '/api/backup/list').then(function (r) {
      $('#backup-note').textContent = _('保留最近 {0} 份', [r.keep]);
      $('#backup-list').innerHTML = r.items.slice(0, 5).map(function (b) {
        return '<li><span>' + esc(b.name) + '</span><span>' + esc((b.size / 1024).toFixed(0)) + ' KB</span></li>';
      }).join('') || _('<li><span>暂无自动备份</span><span></span></li>');
    }).catch(function () {});
  }

  function renderRules() {
    var S = App.settings, me = S.me || {}, cur = (me.license || {})['class'];
    var people = [{ name: me.call || _('本人'), c: me.license || {} }].concat((S.operators || []).map(function (o) { return { name: o.name || o.call, c: o.license || {} }; }));
    var rows = [['A', _('A 类'), _('不可发射'), '≤ 25W（30–3000MHz）'], ['B', _('B 类'), '< 15W', '≤ 25W'],
      ['B_OLD', _('B 类（2024-03-01 前取得）'), '≤ 100W', '≤ 25W'], ['C', _('C 类'), '≤ 1000W', '≤ 25W'], ['MINOR', _('未成年人'), _('不可发射'), '≤ 25W（30–3000MHz）']];
    var lic = primaryLicense();
    if (regRegion() !== 'CN') {   // 只内置了中国大陆的规定；其他法规地区只保留执照到期提醒
      $('#license-rules').innerHTML = '<ul class="reminders" id="reminders" hidden></ul><p class="muted">' + _('当前法规地区没有内置功率与操作证规定，记录时不做功率检查。可在“语言与地区”里更改法规地区。') + '</p>';
      renderReminders();
      return;
    }
    $('#license-rules').innerHTML = '<ul class="reminders" id="reminders" hidden></ul>' +
      _('<table class="rules-table"><thead><tr><th>操作证</th><th>30MHz 以下</th><th>30MHz 以上</th><th>适用人员</th></tr></thead><tbody>') +
      rows.map(function (r) {
        var who = people.filter(function (p) { return r[0] === 'MINOR' ? p.c.minor : p.c['class'] === r[0]; }).map(function (p) { return p.name; });
        return '<tr class="' + (r[0] === cur ? 'on' : '') + '"><td>' + r[1] + '</td><td class="mono">' + r[2] + '</td><td class="mono">' + r[3] + '</td><td>' + esc(who.join('、')) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<ul class="rules-notes">' +
      _('<li>操作证等级按人设置；记录时按所选操作员的等级检查，实习或未登记等级时按本人。</li>') +
      _('<li>电台执照载明的核定功率优先，与操作证上限取更严格的值') + (lic ? _('（当前主执照：{0}{1}{2}）', [esc(lic.number || lic.call), lic.hf_max ? _('，短波 {0}W', [esc(lic.hf_max)]) : '', lic.vhf_max ? _('，超短波 {0}W', [esc(lic.vhf_max)]) : '']) : '') + '。</li>' +
      _('<li>设置、使用 15 瓦以上的短波业余无线电台，需向国家无线电管理机构申请（第十条）。</li>') +
      _('<li>电台执照有效期不超过 5 年（第二十条）；到期前 60 天起在这里提醒。</li>') +
      _('<li>日志应如实记入通信时间、频率、模式和对象，并保留 2 年以上（第三十六条）；每次通信开始、结束时发送呼号，通信中间隔不超过 10 分钟（第三十七条）。</li>') +
      _('<li>依据工信部《业余无线电台管理办法》（工信部令第 67 号，2024 年 3 月 1 日起施行）。条款内容以官方文本与你的证书、执照为准。</li></ul>');
    renderReminders();
  }

  // ---------------------------------------------------------------- 通用编辑弹窗
  var Sheet = { onSave: null, onDelete: null, lastFocus: null, fields: [] };
  function openSheet(opts) {
    var form = $('#sheet-form');
    $('#sheet-title').textContent = opts.title;
    var vals = opts.values || {};
    Sheet.fields = opts.fields;
    $('#sheet-fields').innerHTML = opts.fields.map(function (f) {
      var id = 'sheet-' + f.k, head = '<span class="field-label"><span>' + esc(f.label) + '</span>' + (f.note ? '<em>' + esc(f.note) + '</em>' : '') + '</span>';
      if (f.type === 'switch') {
        return '<label class="switch ' + f.cls + '"><input type="checkbox" name="' + f.k + '"' + (vals[f.k] ? ' checked' : '') + '><span class="switch-ui"></span><span>' + esc(f.label) + '</span></label>';
      }
      if (f.type === 'calls') {
        return '<div class="field ' + f.cls + '" data-special="calls"><div class="sub-head"><span>' + esc(f.label) + _('</span><button type="button" class="link-btn" data-cr-add>+ 添加</button></div>') +
          '<div class="call-rows">' + callRowsHtml(vals[f.k]) + '</div></div>';
      }
      if (f.type === 'cert') {
        return '<div class="field ' + f.cls + '" data-special="cert"><div class="sub-head"><span>' + esc(f.label) + '</span></div>' + certHtml(vals[f.k]) + '</div>';
      }
      if (f.type === 'powergrid') {
        return '<div class="field ' + f.cls + '" data-special="powergrid">' + head + powerGridHtml(vals[f.k]) + '</div>';
      }
      if (f.type === 'select') {
        return '<label class="field ' + f.cls + '" for="' + id + '">' + head + '<select id="' + id + '" name="' + f.k + '" class="input select">' +
          f.opts.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('') + '</select></label>';
      }
      return '<label class="field ' + (f.cls || 'span-3 m-half') + '" for="' + id + '">' + head + fieldControl(f, id) + '</label>';
    }).join('');
    opts.fields.forEach(function (f) {
      var el = form.elements[f.k];
      if (!el || f.type === 'switch' || el.length !== undefined && el.tagName !== 'SELECT') return;
      var v = vals[f.k];
      if (f.k === 'freq' || f.k === 'freq_rx') v = fmtFreq(v);
      if (el.tagName === 'SELECT') ensureOption(el, v);
      el.value = v == null ? '' : v;
      if (f.ph) el.placeholder = f.ph;
    });
    var calls = $('[data-special="calls"]', form);
    if (calls) wireCallRows($('.call-rows', calls), $('[data-cr-add]', calls));
    var cert = $('[data-special="cert"]', form);
    if (cert) wireCert(cert);
    initCombos($('#sheet-fields'));
    initControls($('#sheet-fields'));
    wireCascade(form);
    applyPlace(form);
    var sync = linkFreqs(form.elements.freq_rx, form.elements._offset, form.elements.freq);
    if (sync) sync();
    $('.form-error', form).textContent = '';
    $('#sheet-delete').hidden = !opts.onDelete;
    Sheet.onSave = opts.onSave;
    Sheet.onDelete = opts.onDelete;
    Sheet.lastFocus = document.activeElement;
    $('#sheet').hidden = false;
    $('.modal-body', $('#sheet')).scrollTop = 0;
    setTimeout(function () { var first = $('input:not([type=checkbox]), select', $('#sheet-fields')); if (first && first.type !== 'hidden') first.focus(); }, 30);
  }
  function readSheet() {
    var form = $('#sheet-form'), data = {};
    Sheet.fields.forEach(function (f) {
      if (f.k.charAt(0) === '_') return;
      if (f.type === 'switch') data[f.k] = form.elements[f.k].checked;
      else if (f.type === 'calls') data[f.k] = readCallRows($('[data-special="calls"]', form));
      else if (f.type === 'cert') data[f.k] = readCert($('[data-special="cert"]', form));
      else if (f.type === 'powergrid') data[f.k] = readPowerGrid($('[data-special="powergrid"]', form));
      else if (form.elements[f.k]) data[f.k] = form.elements[f.k].value.trim();
    });
    return data;
  }
  function closeSheet() {
    $('#sheet').hidden = true;
    if (Sheet.lastFocus && Sheet.lastFocus.focus) Sheet.lastFocus.focus();
  }
  function initSheet() {
    var form = $('#sheet-form');
    $$('[data-close]', $('#sheet')).forEach(function (el) { el.addEventListener('click', closeSheet); });
    $('#sheet').addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('#dialog').hidden) { e.preventDefault(); closeSheet(); } });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      Sheet.onSave(readSheet()).then(closeSheet, function (err) { $('.form-error', form).textContent = err.message; });
    });
    $('#sheet-delete').addEventListener('click', function () {
      if (!Sheet.onDelete) return;
      ask(_('确定删除？'), _('删除后无法恢复。'), _('删除'), true).then(function (ok) {
        if (ok) Sheet.onDelete().then(closeSheet, function (err) { $('.form-error', form).textContent = err.message; });
      });
    });
  }

  function initSettings() {
    $$('[data-tab]', $('#settings-tabs')).forEach(function (b) {
      b.addEventListener('click', function () { store('settingsTab', b.getAttribute('data-tab')); renderSettings(); if (b.getAttribute('data-tab') === 'link') loadLinkage(); if (b.getAttribute('data-tab') === 'system') { loadAbout(); loadAccount(); loadHttps(); } if (b.getAttribute('data-tab') === 'mcp') loadMcp(); });
    });
    $$('[data-add]').forEach(function (b) { b.addEventListener('click', function () { editItem(b.getAttribute('data-add'), null); }); });
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-edit-item]');
      if (b) { var p = b.getAttribute('data-edit-item').split(':'); editItem(p[0], p[1]); }
    });
    wireCallRows($('#me-calls'), $('#mecall-add'));
    $('#me-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var f = this;
      saveSettings({ me: { call: f.elements.call.value.trim(), name: f.elements.name.value.trim(),
        calls: readCallRows($('#me-calls')), license: readCert($('#me-cert')) } })
        .then(function () { toast(_('已保存')); if (Log.form) applyProfile(true); });
    });
    var cf = $('#cty-file');
    $('#cty-upload').addEventListener('click', function () { cf.click(); });
    cf.addEventListener('change', function () {
      var f = cf.files[0];
      cf.value = '';
      if (!f) return;
      api('POST', '/api/cty', f, true).then(function (r) {
        App.settings.cty = r.cty;
        renderSettings();
        toast(_('已载入 {0} 个国家/地区实体', [r.entities]));
        return ask(_('重新识别已有记录？'), _('用新数据重新识别所有“自动识别”的国家/地区与分区。手动填写的不会改动。'), _('重新识别'));
      }).then(function (ok) { if (ok) recompute(); }, function (err) { toast(err.message, 'err'); });
    });
    $('#cty-reset').addEventListener('click', function () {
      ask(_('恢复内置数据？'), _('将删除已上传的 cty 文件，改用程序内置的 AD1C 数据。'), _('恢复')).then(function (ok) {
        if (!ok) return;
        api('DELETE', '/api/cty').then(function (r) { App.settings.cty = r.cty; renderSettings(); toast(_('已恢复内置数据')); recompute(); });
      });
    });
    $('#cty-recompute').addEventListener('click', recompute);
    var ob = $('#open-onboard');
    if (ob) ob.addEventListener('click', openOnboard);

    $$('[data-theme-opt]').forEach(function (b) {
      b.addEventListener('click', function () { var t = b.getAttribute('data-theme-opt'); store('theme', t); applyTheme(t); });
    });
    $$('[data-size-opt]').forEach(function (b) {
      b.addEventListener('click', function () { store('size', b.getAttribute('data-size-opt')); applyTheme(); });
    });
    $$('[data-motion-opt]').forEach(function (b) {
      b.addEventListener('click', function () { store('motion', b.getAttribute('data-motion-opt')); applyTheme(); });
    });
    $$('[data-cvd-opt]').forEach(function (b) {
      b.addEventListener('click', function () { store('cvd', b.getAttribute('data-cvd-opt')); applyTheme(); });
    });
    $$('[data-contrast-opt]').forEach(function (b) {
      b.addEventListener('click', function () { store('contrast', b.getAttribute('data-contrast-opt')); applyTheme(); });
    });
    // 系统里切换“增强对比度”时立即跟上
    if (window.matchMedia) { var mq = matchMedia('(prefers-contrast: more)'); if (mq.addEventListener) mq.addEventListener('change', function () { applyTheme(); }); }
    $('#password-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var f = this, err = $('.form-error', f);
      clearFieldErrors(f); err.textContent = '';
      if (f.elements['new'].value.length < 8) { markFieldError(f, f.elements['new'], _('新密码至少 8 位')); return; }
      if (f.elements['new'].value !== f.elements.confirm.value) { markFieldError(f, f.elements.confirm, _('两次输入的新密码不一致')); return; }
      api('POST', '/api/password', { old: f.elements.old.value, 'new': f.elements['new'].value }).then(function () {
        f.reset();
        toast(_('密码已修改，其他设备已退出登录'));
      }, function (e2) { err.textContent = e2.message; });
    });
    $('#logout').addEventListener('click', function () { api('POST', '/api/logout').then(function () { showAuth(false); }); });
    $('#logout-all').addEventListener('click', function () {
      ask(_('退出所有设备？'), _('所有设备（包括这一台）都需要重新登录。'), _('全部退出'), true).then(function (ok) {
        if (ok) api('POST', '/api/logout?all=1').then(function () { showAuth(false); });
      });
    });

    var drop = $('#import-drop'), file = $('#import-file');
    drop.addEventListener('click', function () { file.click(); });
    drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } });
    file.addEventListener('change', function () { if (file.files[0]) doImport(file.files[0]); file.value = ''; });
    ['dragenter', 'dragover'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { var f = e.dataTransfer && e.dataTransfer.files[0]; if (f) doImport(f); });
  }

  // ================================================================== 首次引导：呼号与证书 → 执照 → 设备与台站
  var Onb = { step: 0 };
  function needOnboard() {
    var me = App.settings.me || {};
    return !store('onboarded') && (!me.call || !(me.license || {})['class']) && !(App.settings.rigs || []).length;
  }
  function maybeOnboard() { if (needOnboard()) openOnboard(); }
  function rid() { return Math.random().toString(16).slice(2, 10); }

  function openOnboard() {
    var S = App.settings, me = S.me || {}, lic = (S.licenses || [])[0] || {}, prof = (S.profiles || [])[0] || {};
    var addr = (S.addresses || []).filter(function (a) { return a.home; })[0] || {};
    var box = $('#onboard');
    $('#onb-body').innerHTML =
      _('<section data-step="0"><p class="muted">先填最常用的信息，其余以后在“设置”里随时补充。</p><div class="grid-2">') +
        _('<label class="field"><span class="field-label">我的呼号</span><input class="input mono upper input-lg" name="call" maxlength="20" autocapitalize="characters" spellcheck="false" placeholder="BG1ABC" value="') + esc(me.call || '') + '"></label>' +
        _('<label class="field"><span class="field-label">姓名</span><input class="input" name="name" maxlength="30" placeholder="可选" value="') + esc(me.name || '') + '"></label></div>' +
        _('<div class="sub-head"><span>我的操作证</span><em>等级决定功率上限检查</em></div><div id="onb-cert">') + certHtml(me.license) + '</div></section>' +
      _('<section data-step="1" hidden><p class="muted">电台执照用于核定功率和到期提醒。还没有执照可以直接跳过。</p><div class="grid-2">') +
        _('<label class="field"><span class="field-label">执照编号</span><input class="input mono" name="lic_number" maxlength="40" value="') + esc(lic.number && lic.number !== '待补充' ? lic.number : '') + '"></label>' +
        _('<label class="field"><span class="field-label">有效期至</span><input class="input mono" type="date" name="lic_expires" value="') + esc(lic.expires || '') + '"></label>' +
        _('<label class="field"><span class="field-label">核定功率 · 短波</span><input class="input mono" name="lic_hf" inputmode="decimal" maxlength="6" placeholder="W，可空" value="') + esc(lic.hf_max || '') + '"></label>' +
        _('<label class="field"><span class="field-label">核定功率 · 超短波</span><input class="input mono" name="lic_vhf" inputmode="decimal" maxlength="6" placeholder="W，可空" value="') + esc(lic.vhf_max || '') + '"></label></div></section>' +
      _('<section data-step="2" hidden><p class="muted">告诉我你最常用的电台，记录时会自动填入设备、功率与我方位置。</p>') +
        '<div class="segmented onb-type" role="radiogroup">' + [['fixed', _('固定台')], ['mobile', _('车载')], ['portable', _('便携（手台）')], ['field', _('野外')]].map(function (t) {
          return '<button type="button" role="radio" data-onb-type="' + t[0] + '" aria-checked="' + String((prof.type || 'fixed') === t[0]) + '">' + t[1] + '</button>';
        }).join('') + '</div><div class="grid-2">' +
        _('<label class="field"><span class="field-label">电台型号</span><input class="input" name="rig" maxlength="60" placeholder="例如 IC-7300、FT-991A"></label>') +
        _('<label class="field"><span class="field-label">常用功率 · 短波</span><input class="input mono" name="rig_pw" inputmode="decimal" maxlength="6" placeholder="W"></label>') +
        _('<label class="field"><span class="field-label">常用功率 · 超短波（V/U 段）</span><input class="input mono" name="rig_pw_v" inputmode="decimal" maxlength="6" placeholder="W"></label>') +
        _('<label class="field"><span class="field-label">我的网格</span><input class="input mono" name="grid" maxlength="8" placeholder="例如 OM89" value="') + esc(addr.grid || '') + '"></label>' +
        _('<label class="field"><span class="field-label">台址（省 市）</span><input class="input" name="place" maxlength="60" placeholder="例如 北京市 海淀区" value="') + esc([addr.province, addr.city, addr.district].filter(Boolean).join(' ')) + '"></label>' +
        _('</div><p class="hint-text onb-pw" data-onb-pw aria-live="polite"></p><p class="hint-text">不知道网格？电脑上搜索“Maidenhead grid locator”，在地图上点你的位置即可得到。</p></section>');
    wireCert($('#onb-cert'));
    initControls($('#onb-body'));
    $$('[name=rig_pw],[name=rig_pw_v],[name=lic_hf],[name=lic_vhf]', box).forEach(function (el) { el.addEventListener('input', onbPowerHint); });
    $('#onb-cert').addEventListener('change', onbPowerHint);
    $$('[data-onb-type]', box).forEach(function (b) {
      b.addEventListener('click', function () { $$('[data-onb-type]', box).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); }); });
    });
    Onb.step = 0;
    showOnbStep();
    box.hidden = false;
    setTimeout(function () { var c = $('[name=call]', box); if (c && !c.value) c.focus(); }, 60);
  }

  // 向导里按操作证等级与执照核定功率，提示两档常用功率是否超限
  function onbPowerHint() {
    var box = $('#onboard'), el = $('[data-onb-pw]', box);
    if (!el) return;
    var g = function (n) { var x = $('[name="' + n + '"]', box); return x ? x.value.trim() : ''; };
    var c = readCert($('#onb-cert'));
    var lic = { 'class': c['class'], minor: c.minor, hf_max: g('lic_hf'), vhf_max: g('lic_vhf') };
    var hfIssue = g('rig_pw') ? powerCheck(14, '', g('rig_pw'), lic) : null;
    var vIssue = g('rig_pw_v') ? powerCheck(145, '', g('rig_pw_v'), lic) : null;
    var cls = LICENSE_RULES[lic['class']];
    var hfLim = powerLimitText(14, '', lic).replace('上限 ', ''), vLim = powerLimitText(145, '', lic).replace('上限 ', '');
    if (cls && cls.hf === null) hfLim = _('不能发射');
    var rule = hfLim || vLim ? _('按你的操作证与执照：短波 {0}，超短波 {1}。', [hfLim || _('不限'), vLim || _('不限')]) : '';
    var issue = [hfIssue && _('短波{0}', [hfIssue.replace(/^超出/, '超出')]), vIssue && _('超短波{0}', [vIssue])].filter(Boolean).join('；');
    el.textContent = issue ? _('{0}。请填实际常用的发射功率，否则每条记录都会提示。', [issue]) : rule;
    el.classList.toggle('bad', !!issue);
  }

  function showOnbStep() {
    var box = $('#onboard');
    $$('[data-step]', box).forEach(function (s) { s.hidden = +s.getAttribute('data-step') !== Onb.step; });
    $$('.onb-dots i', box).forEach(function (d, i) { d.classList.toggle('on', i <= Onb.step); });
    $('#onb-title').textContent = [_('欢迎使用 QSO Log'), _('电台执照'), _('设备与台站')][Onb.step];
    $('#onb-back').hidden = Onb.step === 0;
    $('#onb-skip').textContent = Onb.step === 1 ? _('跳过这一步') : _('以后再说');
    $('#onb-next').textContent = Onb.step === 2 ? _('完成') : _('下一步');
    $('.form-error', box).textContent = '';
    if (Onb.step === 2) onbPowerHint();
  }

  function finishOnboard() {
    var box = $('#onboard'), g = function (n) { var el = $('[name="' + n + '"]', box); return el ? el.value.trim() : ''; };
    var S = App.settings, me = JSON.parse(JSON.stringify(S.me || {}));
    me.call = g('call').toUpperCase();
    me.name = g('name');
    me.license = readCert($('#onb-cert'));
    var patch = { me: me };
    var licenses = (S.licenses || []).slice(), licId = '';
    if (g('lic_number')) {
      var l = licenses[0] ? JSON.parse(JSON.stringify(licenses[0])) : { id: rid(), primary: true, kind: 'fixed' };
      l.number = g('lic_number'); l.call = l.call || me.call; l.expires = g('lic_expires'); l.hf_max = g('lic_hf'); l.vhf_max = g('lic_vhf');
      if (l.note === '由旧版设置迁移，请补充执照信息') l.note = '';
      licenses[0] = l; licId = l.id; patch.licenses = licenses;
    }
    var type = ($('[data-onb-type][aria-checked="true"]', box) || {}).getAttribute ? $('[data-onb-type][aria-checked="true"]', box).getAttribute('data-onb-type') : 'fixed';
    var profiles = (S.profiles || []).map(function (p) { return JSON.parse(JSON.stringify(p)); });
    var prof = profiles[0] || { id: rid(), name: '' };
    prof.type = type;
    prof.name = { fixed: _('固定台'), mobile: _('车载'), portable: _('便携'), field: _('野外') }[type];
    if (g('rig')) {
      var pw = g('rig_pw'), pwv = g('rig_pw_v') || pw, power = {};
      ['SSB', 'CW', 'AM', 'FM', 'DIGI'].forEach(function (k) { power[k] = { hf: pw, vhf: pwv }; });
      var rig = { id: rid(), name: g('rig'), power: power };
      patch.rigs = (S.rigs || []).concat([rig]);
      prof.rig = rig.id;
    }
    if (g('grid') || g('place')) {
      var parts = g('place').split(/\s+/).filter(Boolean);
      var addrs = (S.addresses || []).map(function (a) { return JSON.parse(JSON.stringify(a)); });
      var home = addrs.filter(function (a) { return a.home; })[0];
      if (!home) { home = { id: rid(), home: type === 'fixed', name: _('家') }; addrs.push(home); }
      var prov = parts[0] || home.province || '';
      if (prov && !/(省|市|自治区|特别行政区)$/.test(prov)) prov = ({ '北京': '北京市', '天津': '天津市', '上海': '上海市', '重庆': '重庆市' })[prov] || prov;
      var muni = /^(北京|天津|上海|重庆)市?$/.test(prov);
      home.grid = g('grid'); home.province = prov;
      home.city = muni ? '' : (parts[1] || home.city || '');
      home.district = muni ? (parts[1] || home.district || '') : (parts[2] || home.district || '');
      patch.addresses = addrs;
      prof.address = home.id;
    }
    if (licId) prof.license = licId;
    profiles[0] = prof;
    patch.profiles = profiles;
    return api('PUT', '/api/settings', patch).then(function (s) {
      App.settings = s; onSettingsChanged(); store('onboarded', true);
      box.hidden = true;
      if (Log.form) applyProfile(true);
      toast(_('设置完成，开始记录吧'));
    }, function (err) { $('.form-error', box).textContent = err.message; });
  }

  function initOnboard() {
    var box = $('#onboard');
    if (!box) return;
    $('#onb-next').addEventListener('click', function () {
      if (Onb.step === 0) {
        var c = $('[name=call]', box).value.trim().toUpperCase();
        if (!/^[A-Z0-9]{1,8}(\/[A-Z0-9]{1,8}){0,2}$/.test(c) || !/\d/.test(c)) { markFieldError(box, $('[name=call]', box), _('请填写有效的呼号')); return; }
      }
      if (Onb.step === 2) { finishOnboard(); return; }
      Onb.step++; showOnbStep();
    });
    $('#onb-back').addEventListener('click', function () { if (Onb.step > 0) { Onb.step--; showOnbStep(); } });
    $('#onb-skip').addEventListener('click', function () {
      if (Onb.step === 1) { $('[name=lic_number]', box).value = ''; Onb.step++; showOnbStep(); return; }
      store('onboarded', true); box.hidden = true;
      toast(_('可以随时在“设置 → 台站与人员”里补充'));
    });
  }

  // ================================================================== 工具
  var TOOL_GROUPS = [['calc', _('计算')], ['ref', _('速查')], ['prop', _('传播')], ['cw', _('CW 电报')], ['data', _('图像与数据')]];
  var TOOLS = [
    { id: 'grid', g: 'calc', icon: 'i-globe', name: _('网格计算'), desc: _('经纬度与网格互转，距离和天线方位'), kw: _('maidenhead locator 经纬度 距离 方位 qth 坐标') },
    { id: 'antenna', g: 'calc', icon: 'i-tower', name: _('天线计算'), desc: _('偶极子、垂直、八木与同轴线长度'), kw: _('dipole yagi gp 波长 振子 同轴 馈线 巴伦') },
    { id: 'swr', g: 'calc', icon: 'i-gauge', name: _('驻波与功率'), desc: _('驻波、回波损耗、dBm、馈线损耗、S 表'), kw: _('swr vswr dbm dbw mw 回波 衰减 s表 s meter') },
    { id: 'link', g: 'calc', icon: 'i-link', name: _('链路预算'), desc: _('EIRP、路径损耗、接收电平与视距'), kw: _('eirp erp fspl dbi 增益 视距 自由空间') },
    { id: 'bands', g: 'ref', icon: 'i-wave', name: _('波段速查'), desc: _('频率范围、各类证书可用功率、FT8 频率'), kw: _('band plan 频段 ft4 ft8 频率 功率 操作证') },
    { id: 'tones', g: 'ref', icon: 'i-tone', name: _('亚音速查'), desc: _('CTCSS 亚音频率与 DCS 数字码'), kw: _('ctcss dcs 哑音 亚音频 中继') },
    { id: 'q', g: 'ref', icon: 'i-book', name: _('Q 简语与缩语'), desc: _('常用 Q 简语、缩语与数字代码'), kw: _('qso qth qsl qrz 73 88 cw 缩写') },
    { id: 'gray', g: 'prop', icon: 'i-sun', name: _('日月与灰线'), desc: _('昼夜分界线、日出日落；月亮方位仰角、EME 共同可见时段与多普勒'), kw: _('greyline grayline 日出 日落 晨昏 月亮 eme 月面反射 moon 多普勒') },
    { id: 'solar', g: 'prop', icon: 'i-spark', name: _('太阳与传播'), desc: _('太阳通量、K 指数与短波传播估算'), kw: _('sfi flux k a 指数 黑子 muf 电离层 传播') },
    { id: 'cw', g: 'cw', icon: 'i-key', name: _('电码与发报'), desc: _('电码表、文字转电码播放、速度换算'), kw: _('cw morse 摩尔斯 莫尔斯 电码 wpm farnsworth 发报 勤务符号') },
    { id: 'cwpractice', g: 'cw', icon: 'i-key', name: _('发报与抄收练习'), desc: _('发报：手键 / 双桨、外接电键、节奏评估；抄收：Koch 法、呼号、报文'), kw: _('cw morse koch 练习 抄收 发报 电键 手键 双桨 iambic 听力 考试 vail midi') },
    { id: 'cwdec', g: 'cw', icon: 'i-wave', name: _('CW 解码'), desc: _('实时收听或录音文件转成文字'), kw: _('cw morse decode 解码 抄报 自动') },
    { id: 'sstv', g: 'data', icon: 'i-image', name: _('SSTV 解码'), desc: _('实时收听或录音文件解码慢扫描电视'), kw: _('慢扫描 接收 图像 robot martin scottie pd') },
    { id: 'sstvtx', g: 'data', icon: 'i-send', name: _('SSTV 发图'), desc: _('生成 SSTV 图像音频，用电台发出'), kw: _('慢扫描 发射 发送 编码 图像') },
    { id: 'fax', g: 'data', icon: 'i-fax', name: _('气象传真'), desc: _('JMH 等短波气象传真天气图'), kw: _('wefax hf fax 天气图 jmh xsg') },
    { id: 'apt', g: 'data', icon: 'i-sat', name: _('气象卫星 APT'), desc: _('解码 NOAA APT 录音'), kw: _('noaa 卫星 云图 137') },
    { id: 'aprs', g: 'data', icon: 'i-aprs', name: _('APRS 解码'), desc: _('解析 APRS 数据包'), kw: _('数据包 信标 位置 mic-e beacon packet') },
    { id: 'gallery', g: 'data', icon: 'i-gallery', name: _('图片库'), desc: _('SSTV 与卫星云图，可关联通联记录'), kw: _('图片 相册 图库 云图') }
  ];
  var Tools = { timer: null };

  // 从 SSTV 发图 / 解码跳到记录页：模式 SSTV、时间为发射开始时间，保存后把图片关联到这条通联
  function logSstvQso(modeName, ts, img, call) {
    go('log');
    setTimeout(function () {
      var form = Log.form, L = form.elements;
      Log.live = false;
      var live = $('[data-live]', form); if (live) live.checked = false;
      if (ts) { L.date.value = ts.slice(0, 10); L.time.value = ts.slice(11, 16); }
      ensureOption(L.mode, 'SSTV');
      L.mode.value = 'SSTV';
      L.mode.dispatchEvent(new Event('change'));
      if (!L.comment.value) L.comment.value = 'SSTV ' + modeName;
      if (call) { L.call.value = call; L.call.dispatchEvent(new Event('input', { bubbles: true })); }
      Log.linkImage = img && img.id ? img.id : null;
      L.call.focus();
      toast(img ? _('已填好模式和时间；保存后这幅图会关联到这条通联') : _('已填好模式和时间，请补充对方呼号'));
    }, 60);
  }

  // 耗时计算放进 Web Worker；浏览器不支持或加载失败时退回页面里计算
  var DspWorker = { w: null, seq: 0, wait: {}, broken: false };
  function dspTask(cmd, p, transfer) {
    function local() {
      return new Promise(function (ok, no) { setTimeout(function () { try { ok(QSODSP.tasks[cmd](p)); } catch (e) { no(e); } }, 30); });
    }
    if (DspWorker.broken || !window.Worker) return local();
    if (!DspWorker.w) {
      try {
        DspWorker.w = new Worker('/static/dspworker.js');
        DspWorker.w.onmessage = function (e) {
          var m = e.data, h = DspWorker.wait[m.id];
          if (!h) return;
          delete DspWorker.wait[m.id];
          if (m.error) h.no(new Error(m.src ? _(m.src[0], m.src[1]) : _(m.error))); else h.ok(m.r);   // 后台线程没有翻译表，报错在这里按界面语言翻译
        };
        DspWorker.w.onerror = function (e) {
          if (e && e.preventDefault) e.preventDefault();
          DspWorker.broken = true;
          var pending = DspWorker.wait; DspWorker.wait = {};
          try { DspWorker.w.terminate(); } catch (x) { /* ignore */ }
          DspWorker.w = null;
          Object.keys(pending).forEach(function (k) { pending[k].retry(); });
        };
      } catch (e) { DspWorker.broken = true; return local(); }
    }
    return new Promise(function (ok, no) {
      var id = ++DspWorker.seq;
      // 交给 Worker 的数组会被转移；保留副本，Worker 出错时还能在页面里重算
      var keep = transfer && transfer.length ? null : p;
      DspWorker.wait[id] = { ok: ok, no: no, retry: function () { (keep ? Promise.resolve() : Promise.reject(new Error(_('后台计算失败，请重试')))).then(function () { return local(); }).then(ok, no); } };
      DspWorker.w.postMessage({ id: id, cmd: cmd, p: p }, transfer || []);
    });
  }

  function toolFloat(v) {
    var s = String(v == null ? '' : v).trim().replace(/，/g, '.').replace(/[０-９．－]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    if (s === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
    return parseFloat(s);
  }
  function fixed(v, d) { return v == null || !isFinite(v) ? '—' : Number(v).toFixed(d); }
  function myGrid() {
    var S = App.settings || {}, p = (S.profiles || [])[0] || {}, a = byId(S.addresses, p.address) || homeAddress();
    return (Log.form && Log.form.elements.my_grid.value) || (a && a.grid) || '';
  }
  function toolNum(name, label, unit, opts) {
    opts = opts || {};
    return '<label class="field tl-field"><span class="field-label">' + label + (unit ? '<em>' + unit + '</em>' : '') + '</span>' +
      '<input class="input mono" name="' + name + '" inputmode="decimal" autocomplete="off" spellcheck="false"' +
      (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '') + (opts.v != null ? ' value="' + esc(opts.v) + '"' : '') + '></label>';
  }
  function toolText(name, label, opts) {
    opts = opts || {};
    return '<label class="field tl-field"><span class="field-label">' + label + '</span><input class="input mono upper" name="' + name + '" autocomplete="off" spellcheck="false" autocapitalize="characters"' +
      (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '') + (opts.v ? ' value="' + esc(opts.v) + '"' : '') + ' maxlength="' + (opts.max || 12) + '"></label>';
  }
  function outRow(label, value, sub) {
    return '<div class="tl-out"><span class="k">' + label + '</span><span class="v">' + value + '</span>' + (sub ? '<span class="s">' + sub + '</span>' : '') + '</div>';
  }

  // ---------------------------------------------------------------- 网格
  // 公式在 calc.js（QSOCalc），有数值测试 tests/test_calc.js
  function latLonToGrid(lat, lon, len) { return QSOCalc.latLonToGrid(lat, lon, len); }
  function gridBox(g) { return QSOCalc.gridBox(g); }
  function rad(d) { return d * Math.PI / 180; }
  function deg(r) { return r * 180 / Math.PI; }
  function pathInfo(a, b) { return QSOCalc.pathInfo(a, b); }
  function compass(br) { return QSOCalc.compass(br); }
  function compassSvg(br, lbr) {
    var ticks = '';
    for (var i = 0; i < 360; i += 30) ticks += '<line x1="0" y1="-44" x2="0" y2="' + (i % 90 ? -40 : -37) + '" transform="rotate(' + i + ')"/>';
    return '<svg class="compass" viewBox="-56 -56 112 112" aria-hidden="true"><circle r="46" class="ring"/>' + ticks +
      '<text y="-30">N</text><text x="32" y="4">E</text><text y="38">S</text><text x="-32" y="4">W</text>' +
      (lbr != null ? '<g transform="rotate(' + lbr + ')"><line y2="-40" class="lp"/></g>' : '') +
      (br != null ? '<g transform="rotate(' + br + ')"><line y2="-40" class="sp"/><path d="M0 -46 5 -36 -5 -36Z" class="sp-head"/></g>' : '') +
      '<circle r="3" class="hub"/></svg>';
  }

  function toolGrid(box) {
    var mine = myGrid();
    box.innerHTML =
      _('<section class="tl-sec"><h3>位置 → 网格</h3><div class="tl-grid">') +
        toolNum('lat', _('纬度'), _('北为正'), { ph: '39.9042' }) + toolNum('lon', _('经度'), _('东为正'), { ph: '116.4074' }) +
      '</div><div class="tl-actions"><button type="button" class="btn btn-ghost btn-sm" data-geo>' + icon('i-pin') + _('使用当前位置</button><span class="hint-text" data-geo-msg></span></div>') +
      '<div class="tl-result" data-r="g1"></div></section>' +
      _('<section class="tl-sec"><h3>网格 → 位置</h3><div class="tl-grid">') + toolText('grid', _('网格'), { ph: 'OM89aw', v: mine, max: 8 }) + '</div><div class="tl-result" data-r="g2"></div></section>' +
      _('<section class="tl-sec"><h3>距离与天线方位</h3><div class="tl-grid">') +
        toolText('from', _('我的网格'), { ph: 'OM89', v: mine, max: 8 }) + toolText('to', _('对方网格或呼号'), { ph: _('PM95 或 JA1XYZ'), max: 20 }) +
      '</div><div class="tl-result tl-path" data-r="g3"></div></section>';
    function calc() {
      var f = function (n) { return $('[name="' + n + '"]', box).value; };
      var lat = toolFloat(f('lat')), lon = toolFloat(f('lon')), r1 = $('[data-r="g1"]', box);
      var g = latLonToGrid(lat, lon, 8);
      r1.innerHTML = g ? '<div class="tl-big mono">' + esc(g.slice(0, 6)) + '<button type="button" class="icon-btn" data-copy="' + esc(g.slice(0, 6)) + _('" aria-label="复制网格">') + icon('i-copy') + '</button></div>' +
        outRow(_('4 位'), '<span class="mono">' + g.slice(0, 4) + '</span>') + outRow(_('8 位'), '<span class="mono">' + g + '</span>')
        : (f('lat') || f('lon') ? _('<p class="tl-warn">纬度应在 −90 到 90 之间，经度在 −180 到 180 之间。</p>') : _('<p class="tl-hint">输入经纬度，或在手机上用当前位置。</p>'));
      var b = gridBox(f('grid')), r2 = $('[data-r="g2"]', box);
      r2.innerHTML = b ? outRow(_('中心'), '<span class="mono">' + fixed(b.lat, 4) + ', ' + fixed(b.lon, 4) + '</span>', (b.lat >= 0 ? _('北纬 ') : _('南纬 ')) + fixed(Math.abs(b.lat), 4) + '° · ' + (b.lon >= 0 ? _('东经 ') : _('西经 ')) + fixed(Math.abs(b.lon), 4) + '°') +
        outRow(_('范围'), '<span class="mono">' + fixed(b.s, 3) + '…' + fixed(b.n, 3) + ', ' + fixed(b.w, 3) + '…' + fixed(b.e, 3) + '</span>', _('约 {0} × {1} km', [Math.round((b.n - b.s) * 111), Math.round((b.e - b.w) * 111 * Math.cos(rad(b.lat)))])) +
        outRow(_('地图'), '<a href="https://www.openstreetmap.org/?mlat=' + fixed(b.lat, 4) + '&amp;mlon=' + fixed(b.lon, 4) + '#map=' + ((b.n - b.s) >= 1 ? 7 : 11) + '/' + fixed(b.lat, 4) + '/' + fixed(b.lon, 4) + _('" target="_blank" rel="noopener noreferrer">在 OpenStreetMap 上看 ') + icon('i-ext') + '</a>', _('新窗口打开，点了才会联网'))
        : (f('grid') ? _('<p class="tl-warn">网格格式应为 2、4、6 或 8 位，例如 OM89、OM89aw。</p>') : '');
      pathCalc();
    }
    var pathSeq = 0;
    function pathCalc() {
      var from = gridBox($('[name=from]', box).value), raw = $('[name=to]', box).value.trim(), r3 = $('[data-r="g3"]', box);
      var seq = ++pathSeq;
      function show(to, label) {
        if (seq !== pathSeq) return;
        if (!from || !to) { r3.innerHTML = '<p class="tl-hint">' + (!from ? _('先填写我的网格。') : label || _('输入对方网格，或已联络过、填写过网格的呼号。')) + '</p>'; return; }
        var p = pathInfo(from, to);
        r3.innerHTML = compassSvg(p.bearing, p.long_bearing) + '<div class="tl-outs">' +
          outRow(_('距离'), fixed(p.km, 0) + ' km', fixed(p.km * 0.621371, 0) + ' mi') +
          outRow(_('短程方位'), fixed(p.bearing, 0) + '°', compass(p.bearing)) +
          outRow(_('长程方位'), fixed(p.long_bearing, 0) + '°', fixed(p.long_km, 0) + ' km') + (label ? '<p class="tl-hint">' + esc(label) + '</p>' : '') + '</div>';
      }
      var tb = gridBox(raw);
      if (tb || !raw) { show(tb); return; }
      var call = normCall(raw);
      if (call.length < 3) { show(null); return; }
      api('GET', '/api/lookup?call=' + encodeURIComponent(call)).then(function (r) {
        var g = r.latest && r.latest.grid;
        if (g) show(gridBox(g), _('{0} 按日志里的网格 {1}', [call, g]));
        else show(null, _('{0}：日志里没有网格。可以直接输入对方网格。', [call]));
      }).catch(function () { show(null); });
    }
    box.addEventListener('input', debounce(calc, 150));
    $('[data-geo]', box).addEventListener('click', function () {
      var msg = $('[data-geo-msg]', box);
      if (!navigator.geolocation || !window.isSecureContext) {
        msg.textContent = _('浏览器只在 HTTPS 或本机访问时允许定位。可以在手机地图里长按位置获取经纬度后填入。');
        return;
      }
      msg.textContent = _('正在定位…');
      navigator.geolocation.getCurrentPosition(function (pos) {
        $('[name=lat]', box).value = pos.coords.latitude.toFixed(5);
        $('[name=lon]', box).value = pos.coords.longitude.toFixed(5);
        msg.textContent = _('精度约 {0} m', [Math.round(pos.coords.accuracy)]);
        calc();
      }, function (e) { msg.textContent = _('定位失败：{0}', [e.code === 1 ? _('没有定位权限') : e.message]); }, { enableHighAccuracy: true, timeout: 15000 });
    });
    calc();
  }

  // ---------------------------------------------------------------- 天线
  // 天线计算：先选波段和天线类型，再看尺寸（示意图标注）；修剪计算；进阶参数收起
  var ANT_BANDS = [['160m', 1.85], ['80m', 3.6], ['40m', 7.1], ['30m', 10.12], ['20m', 14.2], ['17m', 18.12], ['15m', 21.2], ['12m', 24.94], ['10m', 28.5], ['6m', 50.2], ['2m', 145], ['70cm', 435]];
  var ANT_TYPES = [
    ['dipole', _('偶极子'), _('水平半波，中心馈电，最基础')], ['invv', _('倒 V'), _('一根杆子就能架，两臂下垂')], ['gp', _('1/4λ 垂直'), _('地网天线，全向')],
    ['58', _('5/8λ 垂直'), _('低仰角增益更高，需匹配')], ['efhw', _('端馈半波'), _('一端馈电，便携常用')], ['loop', _('全波环'), _('方框 / 三角，安静、较低噪声')], ['yagi', _('3 单元八木'), _('定向，前向增益约 7 dBi')]
  ];
  var ANT_MAT = [['bare', _('裸导线'), 0.95], ['ins', _('带皮导线'), 0.93], ['tube', _('铝管'), 0.94]];
  function antLen(v) { return v >= 1 ? fixed(v, 2) + ' m' : fixed(v * 100, 1) + ' cm'; }
  // 示意图（简化，不按比例）
  function antSvg(t, L) {
    var g = function (x) { return '<text x="' + x[0] + '" y="' + x[1] + '" text-anchor="' + (x[3] || 'middle') + '">' + esc(x[2]) + '</text>'; };
    var feed = function (x, y) { return '<circle cx="' + x + '" cy="' + y + '" r="4" class="feed"/>'; };
    var body = {
      dipole: '<line x1="20" y1="50" x2="150" y2="50"/><line x1="170" y1="50" x2="300" y2="50"/>' + feed(160, 50) + '<line x1="160" y1="54" x2="160" y2="110" class="coax"/>' +
        g([85, 38, _('每臂 {0}', [antLen(L.arm)])]) + g([235, 38, _('每臂 {0}', [antLen(L.arm)])]) + g([160, 128, _('中心馈电（可加 1:1 巴伦）')]),
      invv: '<line x1="160" y1="22" x2="40" y2="100"/><line x1="160" y1="22" x2="280" y2="100"/><line x1="160" y1="22" x2="160" y2="125" class="mast"/>' + feed(160, 22) +
        g([75, 52, _('每臂 {0}', [antLen(L.arm)]), 'middle']) + g([245, 52, _('每臂 {0}', [antLen(L.arm)])]) + g([160, 140, _('顶角约 90°–120°，两端离地 ≥ 2 m')]),
      gp: '<line x1="160" y1="10" x2="160" y2="90"/><line x1="160" y1="92" x2="70" y2="130"/><line x1="160" y1="92" x2="250" y2="130"/>' + feed(160, 92) +
        g([172, 50, _('辐射体 {0}', [antLen(L.main)]), 'start']) + g([160, 148, _('地网每根 {0}，2–4 根，下斜约 45°（阻抗接近 50 Ω）', [antLen(L.rad)])]),
      '58': '<line x1="160" y1="6" x2="160" y2="96"/><rect x="152" y="98" width="16" height="16" rx="3" class="coil"/><line x1="160" y1="116" x2="70" y2="132"/><line x1="160" y1="116" x2="250" y2="132"/>' +
        g([172, 50, _('辐射体 {0}', [antLen(L.main)]), 'start']) + g([176, 110, _('底部匹配线圈'), 'start']) + g([160, 148, _('地网 4 根，每根约 1/4λ')]),
      efhw: '<rect x="26" y="40" width="22" height="22" rx="3" class="coil"/><line x1="48" y1="51" x2="300" y2="30"/><line x1="37" y1="62" x2="37" y2="110" class="coax"/><line x1="26" y1="62" x2="10" y2="96" class="coax"/>' +
        g([175, 28, _('辐射体 {0}', [antLen(L.main)])]) + g([56, 82, _('49:1 变压器'), 'start']) + g([160, 128, _('平衡线 / 地线约 {0}，馈线外皮加扼流', [antLen(L.cp)])]),
      loop: '<rect x="100" y="14" width="120" height="100"/>' + feed(160, 114) + '<line x1="160" y1="118" x2="160" y2="140" class="coax"/>' +
        g([160, 8, _('方框每边 {0}', [antLen(L.main / 4)])]) + g([232, 68, _('周长 {0}', [antLen(L.main)]), 'start']) + g([160, 152, _('三角形每边 {0}；阻抗约 100–120 Ω，用 1/4λ 75 Ω 线匹配', [antLen(L.main / 3)])]),
      yagi: '<line x1="40" y1="70" x2="280" y2="70" class="mast"/><line x1="70" y1="16" x2="70" y2="124"/><line x1="150" y1="20" x2="150" y2="120"/><line x1="240" y1="26" x2="240" y2="114"/>' + feed(150, 70) +
        g([70, 10, _('反射器 {0}', [antLen(L.yr)])]) + g([150, 14, _('振子 {0}', [antLen(L.yd)])]) + g([240, 20, _('引向器 {0}', [antLen(L.yi)])]) +
        g([110, 86, antLen(L.s1)]) + g([195, 86, antLen(L.s2)]) + g([160, 146, _('→ 主瓣方向（引向器一侧）')])
    }[t];
    return _('<svg class="ant-svg" viewBox="0 0 320 156" role="img" aria-label="天线示意图（不按比例）">') + body + '</svg>';
  }
  function toolAntenna(box) {
    var st = Object.assign({ t: 'dipole', m: 'bare' }, store('antTool') || {}), f0 = Log.form && toolFloat(Log.form.elements.freq.value);
    box.innerHTML =
      _('<div class="ant-bands" role="group" aria-label="波段">') + ANT_BANDS.map(function (b) { return '<button type="button" class="chip" data-ab="' + b[1] + '">' + b[0] + '</button>'; }).join('') + '</div>' +
      '<div class="tl-grid ant-top">' + toolNum('f', _('频率'), 'MHz', { v: f0 || 14.2 }) +
        _('<div class="field tl-field"><span class="field-label">材料</span><div class="seg seg-sm" data-am>') + ANT_MAT.map(function (x) { return '<button type="button" role="radio" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div></div></div>' +
      _('<div class="ant-types" role="radiogroup" aria-label="天线类型">') + ANT_TYPES.map(function (x) {
        return '<button type="button" role="radio" class="ant-type" data-at="' + x[0] + '"><b>' + x[1] + '</b><span>' + x[2] + '</span></button>';
      }).join('') + '</div>' +
      '<div class="ant-out" data-r="ant"></div>' +
      _('<section class="tl-sec ant-trim"><h3 class="sol-h">修剪<em>天线架好后用驻波表 / 分析仪找到驻波最低的频率</em></h3><div class="tl-grid">') + toolNum('fm', _('实测谐振在'), 'MHz', { ph: _('例如 13.95') }) + '</div><div data-r="trim"></div></section>' +
      _('<details class="tl-more"><summary>波长表、同轴线电长度、缩短系数</summary><div class="tl-grid">') +
        toolNum('k', _('缩短系数'), _('按材料自动'), {}) + toolNum('vf', _('同轴线速度因子'), '', { v: 0.66 }) + _('</div><p class="tl-hint">速度因子：实心 PE 约 0.66，发泡约 0.82，以电缆规格为准。</p><div class="tl-cards" data-r="more"></div></details>') +
      _('<p class="tl-note">按经典公式算出的起始尺寸，实际长度受线径、架设高度和周围物体影响：先留几厘米余量，再按“修剪”结果逐步剪短。</p>');
    var q = function (n) { return $('[name="' + n + '"]', box); };
    function kVal() { var v = toolFloat(q('k').value); return v > 0 && v <= 1.2 ? v : ANT_MAT.filter(function (x) { return x[0] === st.m; })[0][2]; }
    function dims(f) {
      var A = QSOCalc.antenna(f, kVal(), toolFloat(q('vf').value) || 0.66);
      return { A: A, L: {
        dipole: { main: A.dipole, arm: A.dipoleArm }, invv: { main: A.invV, arm: A.invV / 2 }, gp: { main: A.quarterVertical, rad: A.radial },
        '58': { main: A.fiveEighths }, efhw: { main: A.efhw, cp: A.efhwCounter }, loop: { main: A.loop },
        yagi: { main: A.yagi.driven, yr: A.yagi.reflector, yd: A.yagi.driven, yi: A.yagi.director, s1: A.yagi.spacingRD, s2: A.yagi.spacingDD } }[st.t] };
    }
    function calc() {
      $$('[data-at]', box).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-at') === st.t)); });
      $$('[data-am] [data-v]', box).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-v') === st.m)); });
      var f = toolFloat(q('f').value), out = $('[data-r="ant"]', box);
      $$('[data-ab]', box).forEach(function (b) { b.classList.toggle('on', f != null && Math.abs(+b.getAttribute('data-ab') - f) < 1e-6); });
      q('k').placeholder = String(ANT_MAT.filter(function (x) { return x[0] === st.m; })[0][2]);
      if (!f || f <= 0 || f > 3000) { out.innerHTML = _('<p class="tl-warn">请输入有效的频率（MHz）。</p>'); $('[data-r="trim"]', box).innerHTML = ''; return; }
      var d = dims(f), L = d.L, A = d.A, name = ANT_TYPES.filter(function (x) { return x[0] === st.t; })[0][1];
      var key = { dipole: [_('总长'), L.main], invv: [_('总长'), L.main], gp: [_('辐射体'), L.main], '58': [_('辐射体'), L.main], efhw: [_('辐射体'), L.main], loop: [_('周长'), L.main], yagi: [_('振子'), L.main] }[st.t];
      out.innerHTML = '<div class="ant-main"><div class="ant-big"><span>' + name + ' · ' + fixed(f, f < 100 ? 3 : 1) + ' MHz</span><b>' + antLen(key[1]) + '</b><em>' + key[0] + '</em></div>' + antSvg(st.t, L) + '</div>';
      trim();
      $('[data-r="more"]', box).innerHTML =
        _('<div class="tl-card"><h3 class="tl-card-h">波长</h3>') + [[_('全波长 λ'), A.lambda], ['3/4 λ', A.l34], ['5/8 λ', A.l58], ['1/2 λ', A.l12], ['1/4 λ', A.l14]].map(function (x) { return outRow(x[0], antLen(x[1])); }).join('') + _('<p class="tl-hint">自由空间波长，未乘缩短系数。</p></div>') +
        _('<div class="tl-card"><h3 class="tl-card-h">同轴线电长度</h3>') + outRow(_('λ/4 段'), antLen(A.coaxQuarter)) + outRow(_('λ/2 段'), antLen(A.coaxHalf)) + _('<p class="tl-hint">用于 1/4 波长阻抗变换、短截线和巴伦，已乘速度因子。</p></div>');
    }
    function trim() {
      var f = toolFloat(q('f').value), fm = toolFloat(q('fm').value), r = $('[data-r="trim"]', box);
      if (!f || !fm || fm <= 0) { r.innerHTML = _('<p class="tl-hint">填上实测谐振频率，就能算出要剪短还是加长多少。</p>'); return; }
      var L = dims(f).L.main, nl = QSOCalc.trim(L, fm, f), dl = nl - L, per = st.t === 'dipole' || st.t === 'invv';
      var cm = function (v) { return fixed(Math.abs(v) * 100, 1) + ' cm'; };
      r.innerHTML = '<p class="ant-trim-res">' + (Math.abs(dl) < 0.001 ? _('已经在目标频率上，不用调。') :
        (dl < 0 ? _('谐振偏低（天线偏长），') : _('谐振偏高（天线偏短），')) + (per ? _('每臂') : '') + '<b>' + (dl < 0 ? _('剪短 ') : _('加长 ')) + cm(per ? dl / 2 : dl) + '</b>' +
        (per ? _('（总共 {0}）', [cm(dl)]) : '') + _('，改到约 ') + antLen(nl) + '。') + (st.t === 'yagi' ? _('八木的三个单元按同样比例调整。') : '') + '</p>' +
        _('<p class="tl-hint">一次剪掉算出来的七八成，再测一次，避免剪过头。</p>');
    }
    box.addEventListener('click', function (e) {
      var t;
      if ((t = e.target.closest('[data-ab]'))) { q('f').value = t.getAttribute('data-ab'); calc(); return; }
      if ((t = e.target.closest('[data-at]'))) { st.t = t.getAttribute('data-at'); store('antTool', st); calc(); return; }
      if ((t = e.target.closest('[data-am] [data-v]'))) { st.m = t.getAttribute('data-v'); store('antTool', st); calc(); }
    });
    box.addEventListener('input', debounce(function (e) { if (e.target.name === 'fm') trim(); else calc(); }, 120));
    calc();
  }

  // ---------------------------------------------------------------- 驻波与功率
  var CABLES = QSOCalc.CABLES;   // 典型衰减（dB/100m），以厂家数据为准
  // 驻波与功率：三个标签页（驻波 / 馈线 / 功率与 S 表），每页只有几个输入，结果配一句白话结论
  function swrVerdict(swr) {
    if (!isFinite(swr)) return ['bad', _('全反射：天线断路或短路，不要发射')];
    if (swr <= 1.5) return ['good', _('很好，可以放心发射')];
    if (swr <= 2) return ['ok', _('可以用；多数电台满功率无压力，有条件再调一调')];
    if (swr <= 3) return ['warn', _('偏高：电台可能自动降功率，建议调天线或用天调')];
    return ['bad', _('太高：先检查天线、馈线和接头，别大功率发射')];
  }
  function swrScale(swr) {
    var pos = !isFinite(swr) ? 100 : Math.min(100, Math.max(0, (swr - 1) / 2 * 100));
    return '<div class="swr-scale" aria-hidden="true"><i data-style="left:' + pos + '%"></i><span data-style="left:0">1.0</span><span data-style="left:25%">1.5</span><span data-style="left:50%">2.0</span><span data-style="left:100%">3.0+</span></div>';
  }
  function toolSwr(box) {
    var st = Object.assign({ tab: 'swr', inp: 'swr', cable: 2 }, store('swrTool') || {}), f0 = Log.form && toolFloat(Log.form.elements.freq.value);
    var groups = [];
    CABLES.forEach(function (c, i) { var g = groups.filter(function (x) { return x.name === c.g; })[0]; if (!g) groups.push(g = { name: c.g, items: [] }); g.items.push(i); });
    box.innerHTML =
      '<div class="seg tl-tabs" role="tablist" data-tabs>' + [['swr', _('驻波')], ['feed', _('馈线损耗')], ['pwr', _('功率与 S 表')]].map(function (t) {
        return '<button type="button" role="tab" data-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' +
      // ---- 驻波
      '<div class="tl-pane" data-pane="swr">' +
        _('<div class="field tl-field"><span class="field-label">我知道的是</span><div class="seg seg-sm" data-inp>') + [['swr', _('驻波比')], ['pwr', _('正向 / 反向功率')], ['rl', _('回波损耗')]].map(function (x) {
          return '<button type="button" role="radio" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
        '<div class="tl-grid" data-inp-f="swr">' + toolNum('swr', _('驻波比 SWR'), ': 1', { v: '1.5' }) + toolNum('pw', _('发射功率（可选）'), 'W', { v: 100 }) + '</div>' +
        '<div class="tl-grid" data-inp-f="pwr">' + toolNum('pf', _('正向功率'), 'W', { v: 100 }) + toolNum('pr', _('反向功率'), 'W', { v: 4 }) + '</div>' +
        '<div class="tl-grid" data-inp-f="rl">' + toolNum('rl', _('回波损耗'), 'dB', { v: 14 }) + toolNum('pw2', _('发射功率（可选）'), 'W', { v: 100 }) + '</div>' +
        '<div data-r="swr"></div></div>' +
      // ---- 馈线
      '<div class="tl-pane" data-pane="feed">' +
        _('<div class="tl-grid"><label class="field tl-field span-2"><span class="field-label">电缆</span><select class="input select" name="cable">') +
          groups.map(function (g) { return '<optgroup label="' + esc(g.name) + '">' + g.items.map(function (i) { return '<option value="' + i + '">' + esc(CABLES[i].n) + '</option>'; }).join('') + '</optgroup>'; }).join('') +
        '</select></label>' + toolNum('len', _('长度'), 'm', { v: 20 }) + toolNum('cf', _('频率'), 'MHz', { v: f0 || 145 }) + toolNum('pin', _('发射功率'), 'W', { v: 50 }) + toolNum('cswr', _('天线端驻波（可选）'), ': 1', { ph: _('例如 1.8') }) + '</div>' +
        '<div data-r="feed"></div>' +
        _('<details class="tl-more" data-cmp><summary>同样长度、频率下各种电缆对比</summary><div class="tl-table-wrap" tabindex="0" role="region" aria-label="表格（可左右滚动）"><table class="tl-table" data-r="cmp"></table></div></details>') +
        _('<p class="tl-note">衰减按厂家典型数据估算，未计入接头；国产型号对应关系大致如此，以实际规格书为准。驻波会让馈线额外损耗一些，而且馈线越长越“美化”驻波：电台那头看到的比天线端低。</p></div>') +
      // ---- 功率与 S 表
      '<div class="tl-pane" data-pane="pwr">' +
        _('<h3 class="sol-h">功率单位<em>任填一项，其余自动换算</em></h3><div class="tl-grid tl-4">') + toolNum('w', _('功率'), 'W', { v: 100 }) + toolNum('mw', _('功率'), 'mW') + toolNum('dbm', _('功率'), 'dBm') + toolNum('dbw', _('功率'), 'dBW') + '</div>' +
        _('<h3 class="sol-h">S 表</h3><div class="tl-grid">') + toolNum('sdbm', _('信号电平'), 'dBm', { v: -73 }) +
          _('<div class="field tl-field"><span class="field-label">频段</span><div class="seg seg-sm" data-sband><button type="button" role="radio" data-v="hf" aria-checked="true">短波</button><button type="button" role="radio" data-v="vhf" aria-checked="false">超短波</button></div></div>') +
        '</div><div data-r="s5"></div></div>';
    var q = function (n) { return $('[name="' + n + '"]', box); };
    function show() {
      $$('[data-tab]', box).forEach(function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === st.tab)); });
      $$('[data-pane]', box).forEach(function (p) { p.hidden = p.getAttribute('data-pane') !== st.tab; });
      $$('[data-inp] [data-v]', box).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-v') === st.inp)); });
      $$('[data-inp-f]', box).forEach(function (g) { g.hidden = g.getAttribute('data-inp-f') !== st.inp; });
      store('swrTool', st);
    }
    function swr() {
      var r = $('[data-r="swr"]', box), g = null, pw = null;
      if (st.inp === 'swr') { var v = toolFloat(q('swr').value); if (v >= 1) g = QSOCalc.swrToGamma(v); pw = toolFloat(q('pw').value); }
      if (st.inp === 'rl') { var l = toolFloat(q('rl').value); if (l >= 0) g = QSOCalc.rlToGamma(l); pw = toolFloat(q('pw2').value); }
      if (st.inp === 'pwr') { var pf = toolFloat(q('pf').value), pr = toolFloat(q('pr').value); if (pf > 0 && pr >= 0 && pr < pf) { g = Math.sqrt(pr / pf); pw = pf; } else if (pf > 0 && pr >= pf) g = 1; }
      if (g == null) { r.innerHTML = '<p class="tl-hint">' + (st.inp === 'pwr' ? _('反向功率应小于正向功率。') : _('请输入有效数值（驻波比 ≥ 1）。')) + '</p>'; return; }
      var R = QSOCalc.fromGamma(g), v2 = swrVerdict(R.swr), inf = function (v, d) { return isFinite(v) ? fixed(v, d) : '∞'; };
      r.innerHTML = '<div class="swr-big ' + v2[0] + '"><b>' + (isFinite(R.swr) ? fixed(R.swr, 2) : '∞') + ' : 1</b><span>' + v2[1] + '</span></div>' + swrScale(R.swr) +
        '<div class="tl-result">' + outRow(_('回波损耗'), inf(R.rl, 1) + ' dB') + outRow(_('反射系数 |Γ|'), fixed(g, 3)) + outRow(_('反射功率'), fixed(R.refl, 1) + '%', pw > 0 ? _('约 {0} W', [fixed(pw * R.refl / 100, 1)]) : '') +
        outRow(_('失配损耗'), isFinite(R.mismatch) ? fixed(R.mismatch, 2) + ' dB' : '—', pw > 0 && isFinite(R.mismatch) ? _('约 {0} W 进入天线（不计馈线损耗）', [fixed(pw * R.delivered / 100, 1)]) : '') + '</div>';
    }
    function feed() {
      var c = CABLES[+q('cable').value] || CABLES[0], len = toolFloat(q('len').value), f = toolFloat(q('cf').value), pin = toolFloat(q('pin').value), sw = toolFloat(q('cswr').value), r = $('[data-r="feed"]', box);
      if (!len || len <= 0 || !f || f <= 0) { r.innerHTML = _('<p class="tl-hint">输入长度与频率。</p>'); return; }
      var R = QSOCalc.cableLoss(c, len, f, pin, sw > 1 ? sw : null);
      r.innerHTML = '<div class="swr-big ' + (R.total < 1 ? 'good' : R.total < 3 ? 'ok' : 'warn') + '"><b>' + fixed(R.total, 2) + ' dB</b><span>' +
        (R.out != null ? _('发 {0} W，到天线约 {1} W（损失 {2}%）', [fixed(pin, 0), fixed(R.out, 1), fixed(R.lostPct, 0)]) : _('损失 {0}% 功率', [fixed(R.lostPct, 0)])) + '</span></div>' +
        '<div class="tl-result">' + outRow(_('每 100 m'), fixed(R.per100, 2) + ' dB', _('{0} Ω · 速度因子 {1}', [c.z, c.vf])) +
        (R.swrRig ? outRow(_('驻波额外损耗'), fixed(R.extra, 2) + ' dB') + outRow(_('电台端看到的驻波'), fixed(R.swrRig, 2) + ' : 1', _('天线端是 {0} : 1', [fixed(sw, 2)])) : '') +
        (c.z !== 50 ? _('<p class="tl-warn">这是 ') + c.z + _(' Ω 线，接 50 Ω 电台和天线需要匹配（或用作阻抗变换段）。</p>') : '') + '</div>';
      var rows = CABLES.map(function (x, i) { return { i: i, x: x, R: QSOCalc.cableLoss(x, len, f, pin) }; }).filter(function (o) { return o.x.z === 50; }).sort(function (a, b) { return a.R.loss - b.R.loss; });
      $('[data-r="cmp"]', box).innerHTML = _('<thead><tr><th>电缆</th><th>损耗</th><th>到天线</th></tr></thead><tbody>') + rows.map(function (o) {
        return '<tr' + (o.i === +q('cable').value ? ' class="hit"' : '') + '><td>' + esc(o.x.n) + '</td><td class="num">' + fixed(o.R.loss, 2) + ' dB</td><td class="num">' + (o.R.out != null ? fixed(o.R.out, 1) + ' W' : fixed(100 - o.R.lostPct, 0) + '%') + '</td></tr>';
      }).join('') + '</tbody>';
    }
    function units(src) {
      var v = toolFloat(q(src).value), w = null;
      if (v == null) return;
      if (src === 'w' && v > 0) w = v;
      if (src === 'mw' && v > 0) w = v / 1000;
      if (src === 'dbm') w = QSOCalc.dbmToW(v);
      if (src === 'dbw') w = QSOCalc.dbmToW(v + 30);
      if (w == null) return;
      if (src !== 'w') q('w').value = w >= 1 ? fixed(w, 3).replace(/\.?0+$/, '') : w.toPrecision(3);
      if (src !== 'mw') q('mw').value = w * 1000 >= 1 ? fixed(w * 1000, 3).replace(/\.?0+$/, '') : (w * 1000).toPrecision(3);
      if (src !== 'dbm') q('dbm').value = fixed(QSOCalc.wToDbm(w), 2);
      if (src !== 'dbw') q('dbw').value = fixed(QSOCalc.wToDbm(w) - 30, 2);
    }
    function smeter() {
      var v = toolFloat(q('sdbm').value), hf = $('[data-sband] [aria-checked="true"]', box).getAttribute('data-v') === 'hf', r = $('[data-r="s5"]', box);
      if (v == null) { r.innerHTML = ''; return; }
      var R = QSOCalc.sMeter(v, hf), uv = R.microvolts;
      r.innerHTML = '<div class="tl-result">' + outRow(_('S 表读数'), R.text, _('{0} S9 = {1} dBm，每级 6 dB', [hf ? _('短波') : _('超短波'), R.s9])) + outRow(_('50 Ω 电压'), uv >= 1 ? fixed(uv, 2) + ' µV' : fixed(uv * 1000, 1) + ' nV') + '</div>';
    }
    box.addEventListener('click', function (e) {
      var t;
      if ((t = e.target.closest('[data-tab]'))) { st.tab = t.getAttribute('data-tab'); show(); return; }
      if ((t = e.target.closest('[data-inp] [data-v]'))) { st.inp = t.getAttribute('data-v'); show(); swr(); return; }
      if ((t = e.target.closest('[data-sband] [data-v]'))) { $$('[data-sband] [data-v]', box).forEach(function (x) { x.setAttribute('aria-checked', String(x === t)); }); smeter(); }
    });
    box.addEventListener('input', debounce(function (e) {
      var n = e.target.name;
      if (['swr', 'pw', 'pf', 'pr', 'rl', 'pw2'].indexOf(n) >= 0) swr();
      if (['len', 'cf', 'pin', 'cswr'].indexOf(n) >= 0) feed();
      if (['w', 'mw', 'dbm', 'dbw'].indexOf(n) >= 0) units(n);
      if (n === 'sdbm') smeter();
    }, 150));
    q('cable').value = String(Math.min(CABLES.length - 1, st.cable || 0));
    q('cable').addEventListener('change', function () { st.cable = +q('cable').value; store('swrTool', st); feed(); });
    initControls(box);
    show(); swr(); feed(); units('w'); smeter();
  }

  // ---------------------------------------------------------------- 波段速查
  // 范围按国际业余业务划分与国内常见执照核定频率整理；国内以主管部门规定和执照为准
  var BANDPLAN = [
    ['160m', 1.8, 2.0, '1.840', '', ''], ['80m', 3.5, 3.9, '3.573', '3.575', _('国际划分到 4.0 MHz，国内常见为 3.5–3.9 MHz')],
    ['60m', 5.3515, 5.3665, '5.357', '', _('部分国家开放，国内请以规定为准')], ['40m', 7.0, 7.2, '7.074', '7.0475', _('国际划分 7.0–7.3 MHz（各区不同）')],
    ['30m', 10.1, 10.15, '10.136', '10.140', _('只用于 CW 和窄带数字模式')], ['20m', 14.0, 14.35, '14.074', '14.080', ''],
    ['17m', 18.068, 18.168, '18.100', '18.104', ''], ['15m', 21.0, 21.45, '21.074', '21.140', ''], ['12m', 24.89, 24.99, '24.915', '24.919', ''],
    ['10m', 28.0, 29.7, '28.074', '28.180', _('29.3–29.51 MHz 常用于卫星下行')], ['6m', 50.0, 54.0, '50.313', '50.318', ''],
    ['2m', 144.0, 148.0, '144.174', '', _('145.8–146.0 MHz 为卫星业务段')], ['70cm', 430.0, 440.0, '', '', _('435–438 MHz 为卫星业务段；国际划分为 420–450 MHz')],
    ['23cm', 1240.0, 1300.0, '', '', ''], ['13cm', 2300.0, 2450.0, '', '', ''], ['6cm', 5650.0, 5850.0, '', '', ''], ['3cm', 10000.0, 10500.0, '', '', '']
  ];
  function classLimit(cls, f) {
    var hf = f < 30;
    if (cls === 'A') return f >= 30 && f <= 3000 ? '≤ 25 W' : null;
    if (cls === 'MINOR') return f >= 30 && f <= 3000 ? '≤ 25 W' : null;
    if (cls === 'B') return hf ? '< 15 W' : '≤ 25 W';
    if (cls === 'B_OLD') return hf ? '≤ 100 W' : '≤ 25 W';
    return hf ? '≤ 1000 W' : '≤ 25 W';
  }
  function toolBands(box) {
    var my = ((App.settings.me || {}).license || {});
    var mine = my.minor ? 'MINOR' : my['class'] || '';
    var cols = [['A', _('A 类')], ['B', _('B 类')], ['B_OLD', _('B 类（旧）')], ['C', _('C 类')]];
    box.innerHTML = '<section class="tl-sec"><div class="tl-grid">' + toolNum('qf', _('按频率查询'), 'MHz', { ph: _('例如 14.074、439.46') }) + '</div><div class="tl-result" data-r="bq"></div></section>' +
      _('<div class="tl-table-wrap" tabindex="0" role="region" aria-label="表格（可左右滚动）"><table class="tl-table bandplan"><thead><tr><th>波段</th><th>频率范围 MHz</th>') +
      cols.map(function (c) { return '<th class="lim' + (c[0] === mine ? ' mine' : '') + '">' + c[1] + (c[0] === mine ? _('<em>你</em>') : '') + '</th>'; }).join('') +
      _('<th>FT8 / FT4</th><th>说明</th></tr></thead><tbody>') + BANDPLAN.map(function (b) {
        return '<tr data-band="' + b[0] + '"><th scope="row" class="mono">' + b[0] + '</th><td class="mono">' + b[1] + ' – ' + b[2] + '</td>' +
          cols.map(function (c) { var l = classLimit(c[0], b[1]); return '<td class="lim' + (l ? '' : ' no') + (c[0] === mine ? ' mine' : '') + '">' + (l || _('不可发射')) + '</td>'; }).join('') +
          '<td class="mono">' + (b[3] || '—') + (b[4] ? ' / ' + b[4] : '') + '</td><td class="note">' + esc(b[5]) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      _('<p class="tl-note">功率上限按《业余无线电台管理办法》（工信部令第 67 号）：A 类只能在 30–3000 MHz 发射，不大于 25 W；B 类 30 MHz 以下小于 15 W（2024-03-01 前取得的 B 类不大于 100 W）；C 类 30 MHz 以下不大于 1000 W；30 MHz 以上均不大于 25 W；未成年人按 A 类范围。频率范围为常见划分，国内具体频段以《中华人民共和国无线电频率划分规定》和你的电台执照核定为准。FT8 / FT4 为 WSJT-X 默认拨号频率（USB）。</p>');
    $('[name=qf]', box).addEventListener('input', debounce(function () {
      var f = toolFloat(this.value), r = $('[data-r="bq"]', box);
      $$('tr.hit', box).forEach(function (t) { t.classList.remove('hit'); });
      if (f == null) { r.innerHTML = ''; return; }
      var b = BANDPLAN.filter(function (x) { return f >= x[1] && f <= x[2]; })[0];
      if (!b) { r.innerHTML = '<p class="tl-warn">' + esc(String(f)) + _(' MHz 不在常见业余波段内。</p>'); return; }
      var row = $('[data-band="' + b[0] + '"]', box); row.classList.add('hit'); scrollIntoViewSoft(row, 'nearest');
      r.innerHTML = '<div class="tl-big mono">' + b[0] + '</div>' + cols.map(function (c) { return outRow(c[1], classLimit(c[0], f) || _('不可发射')); }).join('') +
        (mine ? outRow(_('你的证书'), '<b>' + (classLimit(mine, f) || _('不可发射')) + '</b>') : '');
    }, 150));
  }

  // ---------------------------------------------------------------- 日月与灰线（昼夜、日出日落、月亮与 EME）
  function sunPos(date) {
    var n = date.getTime() / 864e5 - 10957.5;  // 距 J2000.0 的日数
    var L = (280.460 + 0.9856474 * n) % 360, g = rad((357.528 + 0.9856003 * n) % 360);
    var lam = rad(L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)), eps = rad(23.439 - 0.0000004 * n);
    var dec = Math.asin(Math.sin(eps) * Math.sin(lam));
    var ra = deg(Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)));
    var eot = ((L - ra + 540) % 360) - 180;   // 时差（度）
    var utcH = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    var lon = ((12 - utcH) * 15 - eot + 540) % 360 - 180;
    return { dec: deg(dec), lon: lon, eot: eot };
  }
  // 太阳高度为 h0 的分界线，以及夜侧多边形
  function nightPath(sun, h0) {
    var dec = rad(sun.dec), pts = [], s = Math.sin(rad(h0));
    for (var x = -180; x <= 180; x += 2) {
      var H = rad(x - sun.lon), A = Math.sin(dec), B = Math.cos(dec) * Math.cos(H), R = Math.sqrt(A * A + B * B);
      var lat = Math.abs(s / R) <= 1 ? deg(Math.asin(s / R) - Math.atan2(B, A)) : (sun.dec > 0 ? -90 : 90);
      if (lat < -90) lat += 180; if (lat > 90) lat -= 180;
      lat = Math.max(-90, Math.min(90, lat));
      pts.push(x + ' ' + (-lat).toFixed(2));
    }
    var pole = sun.dec >= 0 ? 90 : -90;   // 夜侧所在的极（SVG 中 y 向下）
    return 'M-180 ' + pole + 'L' + pts.join('L') + 'L180 ' + pole + 'Z';
  }
  function sunTimes(date, lat, lon) {
    var d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12)), sp = sunPos(d);
    var c = (Math.sin(rad(-0.833)) - Math.sin(rad(lat)) * Math.sin(rad(sp.dec))) / (Math.cos(rad(lat)) * Math.cos(rad(sp.dec)));
    if (c > 1) return { polar: 'night' };
    if (c < -1) return { polar: 'day' };
    var h0 = deg(Math.acos(c)), noon = 720 - 4 * lon - 4 * sp.eot;
    function t(min) { var dd = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + min * 60000); return dd; }
    return { rise: t(noon - 4 * h0), set: t(noon + 4 * h0), noon: t(noon) };
  }
  function hm(d, local) {
    if (!d) return '—';
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return local ? p(d.getHours()) + ':' + p(d.getMinutes()) : p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
  }
  function toolGray(box) {
    var mine = myGrid();
    box.innerHTML = '<div class="map-wrap gray-map" data-r="gmap"></div>' +
      _('<div class="gray-legend"><span><i class="lg day"></i>白天</span><span><i class="lg tw"></i>晨昏（灰线）</span><span><i class="lg nt"></i>夜间</span><span><i class="lg sun"></i>太阳直射点</span><span><i class="lg moon"></i>月下点</span><span class="gray-time" data-r="gtime"></span></div>') +
      '<section class="tl-sec"><div class="tl-grid">' + toolText('ga', _('我的网格'), { v: mine, ph: 'OM89', max: 8 }) + toolText('gb', _('对方网格（可选）'), { ph: 'JO62', max: 8 }) + '</div>' +
      '<div class="tl-cards" data-r="gsun"></div></section>' +
      _('<p class="tl-note">灰线（晨昏线）附近 D 层吸收弱，低波段（160 / 80 / 40 m）远距离通联的机会更好。双方同时处在日出或日落前后时最理想。示意图，只画陆地轮廓，不含国界。</p>') +
      _('<section class="tl-sec"><h3 class="sol-h">月亮与 EME（月面反射）</h3><div class="tl-grid">') + toolNum('gf', _('频率'), 'MHz', { v: emeFreq(), ph: '144.1' }) + toolNum('gm', _('最低仰角'), '°', { v: '10', ph: '10' }) + '</div>' +
      '<div class="tl-cards" data-r="gmoon"></div><div data-r="gwin"></div></section>' +
      _('<details class="tl-note tl-fold"><summary>EME 怎么约、怎么发</summary><p>EME 常见做法：双方约好先后发射（例如 144 MHz 常按约定由东边的台先发 2 分钟、430 MHz 由西边的台先发 2.5 分钟，具体以对方或网上约定为准）；报告用 T（能听出信号）、M（抄到部分呼号）、O（双方呼号都抄到）、RO、RRR；144 MHz 的 JT65 / Q65 等数字模式多在 144.100–144.160 MHz。') +
      _('月亮位置为低精度计算（误差约 0.2° 以内），劣化、天空噪声为粗估，只作安排时间参考。</p></details>');
    function emeFreq() {
      var f = parseFloat(Log.form && Log.form.elements.freq ? Log.form.elements.freq.value : '');
      return f >= 50 ? String(f) : '144.1';   // 记录页的频率在 VHF 以上就直接用
    }
    function draw() {
      var now = new Date(), sun = sunPos(now), w = App.world;
      var mg = QSOCalc.moonGeo(now), moonLon = ((mg.ra - QSOCalc.gmst(now)) % 360 + 540) % 360 - 180;   // 月下点
      var map = $('[data-r="gmap"]', box);
      if (!map) return;
      if (w) {
        var a = gridBox($('[name=ga]', box).value), b = gridBox($('[name=gb]', box).value);
        var marks = [a, b].map(function (p, i) { return p ? '<g transform="translate(' + p.lon + ' ' + (-p.lat) + ')" class="gm ' + (i ? 'other' : 'me') + '"><circle r="2.6"/><circle r="1.1" class="c"/></g>' : ''; }).join('');
        map.innerHTML = _('<svg viewBox="-180 -84 360 144" role="img" aria-label="昼夜分布图">') +
          '<rect x="-180" y="-90" width="360" height="180" class="sea"/>' +
          '<path class="land" id="gland" d="' + w.land + '" stroke-width=".25"/><use href="#gland" xlink:href="#gland" class="land" x="-360"/><use href="#gland" xlink:href="#gland" class="land" x="360"/>' +
          '<path class="night n1" d="' + nightPath(sun, 0) + '"/><path class="night n2" d="' + nightPath(sun, -6) + '"/><path class="night n3" d="' + nightPath(sun, -12) + '"/>' +
          '<path class="term" d="' + nightPath(sun, 0).replace(/^M-180 -?\d+L/, 'M').replace(/L180 -?\d+Z$/, '') + '" stroke-width=".5"/>' +
          '<g transform="translate(' + sun.lon.toFixed(2) + ' ' + (-sun.dec).toFixed(2) + ')" class="sunmark"><circle r="4.2"/><circle r="2"/></g>' +
          '<g transform="translate(' + moonLon.toFixed(2) + ' ' + (-mg.dec).toFixed(2) + ')" class="moonmark"><circle r="3.4"/></g>' + marks + '</svg>';
      } else map.innerHTML = _('<p class="tl-hint">地图加载中…</p>');
      $('[data-r="gtime"]', box).textContent = _('UTC {0} · 直射点 {1}{2}°', [hm(now), sun.dec >= 0 ? _('北纬 ') : _('南纬 '), fixed(Math.abs(sun.dec), 1)]);
      var cards = [[_('我的位置'), $('[name=ga]', box).value], [_('对方'), $('[name=gb]', box).value]].map(function (x) {
        var p = gridBox(x[1]);
        if (!p) return '';
        var t = sunTimes(now, p.lat, p.lon), rows;
        if (t.polar) rows = [outRow(_('全天'), t.polar === 'day' ? _('极昼') : _('极夜'))];
        else {
          var gl = [t.rise, t.set].some(function (d) { return Math.abs(now - d) < 40 * 60000; });
          rows = [outRow(_('日出'), hm(t.rise) + ' UTC', _('本机 {0}', [hm(t.rise, true)])), outRow(_('日落'), hm(t.set) + ' UTC', _('本机 {0}', [hm(t.set, true)])),
            outRow(_('现在'), gl ? _('<b class="good">处于灰线时段</b>') : (now > t.rise && now < t.set ? _('白天') : _('夜间')))];
        }
        return '<div class="tl-card"><h3 class="tl-card-h">' + x[0] + ' · <span class="mono">' + esc(x[1].toUpperCase()) + '</span></h3>' + rows.join('') + '</div>';
      }).join('');
      $('[data-r="gsun"]', box).innerHTML = cards || _('<p class="tl-hint">填写网格后显示当地日出日落时间。</p>');
      drawMoon(now);
    }
    function drawMoon(now) {
      var a = gridBox($('[name=ga]', box).value), b = gridBox($('[name=gb]', box).value), mhz = parseFloat($('[name=gf]', box).value) || 144;
      var minEl = parseFloat($('[name=gm]', box).value); if (!(minEl >= -2 && minEl <= 60)) minEl = 10;
      var mc = $('[data-r="gmoon"]', box), wc = $('[data-r="gwin"]', box);
      if (!a) { mc.innerHTML = _('<p class="tl-hint">填写我的网格后显示月亮方位、仰角和 EME 条件。</p>'); wc.innerHTML = ''; return; }
      var st = QSOCalc.emeState(now, mhz, a, b || null);
      function side(m, title, g) {
        var up = m.el > 0, rows = [outRow(_('方位'), fixed(m.az, 1) + '°'), outRow(_('仰角'), fixed(m.el, 1) + '°', up ? '' : _('在地平线下'))];
        if (up && m.el >= 3 && m.el <= 10) rows.push(outRow(_('低仰角'), _('<b class="good">地面增益</b>'), _('最多约 +6 dB')));
        rows.push(outRow(_('距离'), Math.round(m.km).toLocaleString() + ' km'));
        return _('<div class="tl-card"><h3 class="tl-card-h">月亮 · ') + title + ' <span class="mono">' + esc(g.toUpperCase()) + '</span></h3>' + rows.join('') + '</div>';
      }
      var hz = function (v) { var a2 = Math.abs(v); return (v >= 0 ? '+' : '−') + (a2 >= 1000 ? fixed(a2 / 1000, 2) + ' kHz' : Math.round(a2) + ' Hz'); };
      var dg = st.degrade, dgTxt = dg < 1.5 ? _('很好') : dg < 3 ? _('好') : dg < 5 ? _('一般') : _('较差');
      var path = [outRow(_('路径损耗'), fixed(st.loss, 1) + ' dB', fixed(mhz, mhz < 1000 ? 1 : 0) + ' MHz'),
        outRow(_('近地点差'), '+' + fixed(st.perigeeDb, 1) + ' dB', _('比最近时多的损耗')),
        outRow(_('自己的回波'), hz(st.echoDoppler), _('多普勒'))];
      if (b) path.push(outRow(_('收对方'), hz(st.doppler), _('多普勒')));
      path.push(outRow(_('天空噪声'), _('约 {0} K', [Math.round(st.sky.k)]), Math.abs(st.sky.b) < 10 ? _('月亮在银河附近，背景噪声大') : _('银纬 {0}°', [fixed(st.sky.b, 0)])));
      path.push(outRow(_('日月角距'), fixed(st.sunSep, 0) + '°', st.sunSep < 15 ? _('<span class="bad">离太阳太近，太阳噪声很大</span>') : ''));
      path.push(outRow(_('劣化'), fixed(dg, 1) + ' dB', dgTxt));
      mc.innerHTML = side(st.a, _('我方'), $('[name=ga]', box).value) + (b ? side(st.b, _('对方'), $('[name=gb]', box).value) : '') +
        _('<div class="tl-card"><h3 class="tl-card-h">EME 路径</h3>') + path.join('') + '</div>';
      var win = QSOCalc.moonWindows(now, 24, a, b || null, minEl, 5);
      wc.innerHTML = _('<h3 class="sol-h">未来 24 小时') + (b ? _('双方都能看到月亮') : _('月亮在仰角 {0}° 以上', [minEl])) + _('的时段</h3>') +
        (win.length ? _('<div class="tl-table-wrap" tabindex="0" role="region" aria-label="表格（可左右滚动）"><table class="tl-table"><thead><tr><th>开始（UTC）</th><th>结束（UTC）</th><th>时长</th><th>最佳时刻</th><th>') + (b ? _('较低一方仰角') : _('最高仰角')) + '</th></tr></thead><tbody>' +
          win.map(function (x) {
            var mins = Math.round((x.end - x.start) / 60000);
            return '<tr><td class="mono">' + hm(x.start) + '</td><td class="mono">' + hm(x.end) + '</td><td>' + (mins >= 60 ? _('{0} 小时 ', [Math.floor(mins / 60)]) : '') + (mins % 60) + _(' 分</td><td class="mono">') + hm(x.best) + '</td><td>' + fixed(x.bestEl, 0) + '°</td></tr>';
          }).join('') + '</tbody></table></div>' : _('<p class="tl-hint">未来 24 小时没有') + (b ? _('共同可见') : '') + _('的时段。</p>'));
    }
    if (!App.world) api('GET', '/static/world.json').then(function (w) { App.world = w; draw(); }).catch(function () {});
    box.addEventListener('input', debounce(draw, 200));
    draw();
    Tools.timer = setInterval(draw, 60000);
  }

  // ---------------------------------------------------------------- 太阳与传播
  function bandCond(sfi, k, band, night) { return QSOCalc.bandCond(sfi, k, band, night); }
  function toolSolar(box) {
    box.innerHTML = _('<div data-r="sol"><p class="tl-hint">读取中…</p></div>');
    function render(r, local) {
      var el = $('[data-r="sol"]', box);
      if (!el) return;
      if (!r.enabled && !local) {
        el.innerHTML = '<div class="tl-empty">' + icon('i-spark') + _('<h3>需要联网获取</h3><p>开启后由服务器从 NOAA 空间天气预报中心（SWPC）获取太阳通量、K 指数等公开数据，每 30 分钟最多更新一次。服务器需要能访问外网。</p>') +
          _('<button type="button" class="btn btn-primary" data-solar-on>开启</button></div>');
        return;
      }
      var d = r.data || {}, k = d.kp, sfi = d.sfi;
      var kTxt = k == null ? '—' : k >= 5 ? _('地磁暴') : k >= 4 ? _('活跃') : k >= 3 ? _('不稳定') : _('平静');
      var lvTxt = [_('差'), _('一般'), _('好')];
      var bands = [['low', '80–40 m'], ['mid', '30–20 m'], ['high', '17–15 m'], ['top', '12–10 m']];
      var kbars = (d.kp_recent || []).map(function (x) {
        return '<i class="kb ' + (x.kp >= 5 ? 'storm' : x.kp >= 4 ? 'act' : '') + '" data-h="' + Math.max(4, x.kp / 9 * 100) + '" title="' + esc(x.t + ' UTC · Kp ' + x.kp) + '"></i>';
      }).join('');
      var ageH = d.fetched_at ? (Date.now() / 1000 - d.fetched_at) / 3600 : 0;
      var age = ageH < 1 ? _('{0} 分钟前', [Math.max(1, Math.round(ageH * 60))]) : ageH < 48 ? _('{0} 小时前', [Math.round(ageH)]) : _('{0} 天前', [Math.round(ageH / 24)]);
      el.innerHTML = (local ? _('<p class="tl-warn">连不上服务器，下面是这台设备上次看到的数据（') + age + _('获取）。</p>') :
          r.error ? '<p class="tl-warn">' + (r.offline ? _('暂时无法联网更新') : _('更新失败')) + '：' + esc(r.error) + (d.fetched_at ? _('。下面是 {0}获取的数据{1}。', [age, ageH > 6 ? _('，已经比较旧，只作参考') : '']) : '') + '</p>' : '') +
        (d.fetched_at ? '<div class="sol-kpis">' +
          _('<div class="sol-kpi"><span>太阳通量 SFI</span><b>') + (sfi == null ? '—' : sfi) + '</b><em>' + (sfi == null ? '' : sfi >= 150 ? _('很高') : sfi >= 120 ? _('较高') : sfi >= 90 ? _('中等') : _('偏低')) + '</em></div>' +
          _('<div class="sol-kpi"><span>K 指数（Kp）</span><b>') + (k == null ? '—' : fixed(k, 1)) + '</b><em>' + kTxt + '</em></div>' +
          _('<div class="sol-kpi"><span>A 指数</span><b>') + (d.a == null ? '—' : d.a) + _('</b><em>当日累计</em></div>') +
          _('<div class="sol-kpi"><span>太阳黑子数</span><b>') + (d.ssn == null ? '—' : d.ssn) + '</b><em>' + esc(d.ssn_month || '') + _(' 月均</em></div>') +
          _('<div class="sol-kpi"><span>X 射线</span><b>') + esc(d.xray || '—') + '</b><em>' + (d.xray && /^[MX]/.test(d.xray) ? _('有耀斑，日侧可能短波中断') : '') + '</em></div></div>' +
          (kbars ? _('<div class="kp-chart" aria-label="最近 Kp 变化">') + kbars + _('</div><p class="tl-hint">最近约 2 天的 Kp（每 3 小时）。≥4 活跃，≥5 为地磁暴。</p>') : '') +
          _('<h3 class="sol-h">短波传播估算</h3><div class="tl-table-wrap" tabindex="0" role="region" aria-label="表格（可左右滚动）"><table class="tl-table cond"><thead><tr><th>波段</th><th>白天</th><th>夜间</th></tr></thead><tbody>') +
          bands.map(function (b) {
            var dd = bandCond(sfi, k, b[0], false), nn = bandCond(sfi, k, b[0], true);
            var cell = function (v) { return '<td class="lv' + v + '">' + (v == null ? '—' : '<span class="lvb">' + lvTxt[v] + '</span>') + '</td>'; };
            return '<tr><th scope="row" class="mono">' + b[1] + '</th>' + cell(dd) + cell(nn) + '</tr>';
          }).join('') + '</tbody></table></div>' +
          _('<p class="tl-note">传播估算按太阳通量和 K 指数的经验规律粗略推断，只作参考，实际以收听为准。数据来源：') + esc(d.source || 'NOAA SWPC') + _('，更新于 ') + esc(fmtLocal(new Date(d.fetched_at * 1000).toISOString())) + '。</p>' +
          _('<div class="tl-actions"><button type="button" class="btn btn-ghost btn-sm" data-solar-refresh>立即更新</button><button type="button" class="link-btn" data-solar-off>停止联网获取</button></div>')
          : _('<p class="tl-hint">还没有数据。</p><div class="tl-actions"><button type="button" class="btn btn-ghost btn-sm" data-solar-refresh>立即获取</button><button type="button" class="link-btn" data-solar-off>停止联网获取</button></div>'));
      $$('[data-h]', el).forEach(function (b) { b.style.height = b.getAttribute('data-h') + '%'; });
    }
    function load(refresh) {
      return api('GET', '/api/solar' + (refresh ? '?refresh=1' : '')).then(function (r) {
        if (r.data && r.data.fetched_at) store('solarCache', r.data);   // 浏览器里也留一份，连不上服务器时还能看
        render(r);
      }, function (e) {
        var el = $('[data-r="sol"]', box), c = store('solarCache');
        if (c && c.fetched_at) { render({ enabled: true, data: c }, true); return; }
        if (el) el.innerHTML = '<p class="tl-warn">' + esc(e.message) + '</p>';
      });
    }
    box.addEventListener('click', function (e) {
      if (e.target.closest('[data-solar-on]')) { api('PUT', '/api/solar', { enabled: true }).then(function () { box.querySelector('[data-r="sol"]').innerHTML = _('<p class="tl-hint">正在获取…</p>'); load(true); }); }
      if (e.target.closest('[data-solar-off]')) { api('PUT', '/api/solar', { enabled: false }).then(function () { load(); }); }
      if (e.target.closest('[data-solar-refresh]')) { e.target.closest('button').disabled = true; load(true); }
    });
    load();
  }

  // ---------------------------------------------------------------- Q 简语与缩语
  var QCODES = [
    ['QRA', _('你的电台名称是什么？'), _('我的电台名称是……')], ['QRG', _('我的准确频率是多少？'), _('你的准确频率是……')],
    ['QRH', _('我的频率有变化吗？'), _('你的频率有变化')], ['QRI', _('我的音调怎么样？'), _('你的音调是……（1 好 2 一般 3 差）')],
    ['QRK', _('我的信号可辨度如何？'), _('你的信号可辨度是……（1–5）')], ['QRL', _('你忙吗？这个频率有人用吗？'), _('我正忙 / 这个频率有人在用')],
    ['QRM', _('你受到人为干扰吗？'), _('我受到人为干扰')], ['QRN', _('你受到天电干扰吗？'), _('我受到天电（静电）干扰')],
    ['QRO', _('要我增加发射功率吗？'), _('请增加发射功率')], ['QRP', _('要我降低发射功率吗？'), _('请降低发射功率；也指小功率（CW ≤ 5 W）')],
    ['QRQ', _('要我发快一点吗？'), _('请发快一点')], ['QRS', _('要我发慢一点吗？'), _('请发慢一点')],
    ['QRT', _('要我停止发射吗？'), _('请停止发射 / 我要关机了')], ['QRU', _('你有给我的信息吗？'), _('我没有给你的信息')],
    ['QRV', _('你准备好了吗？'), _('我准备好了')], ['QRX', _('你什么时候再呼叫我？'), _('请稍等，我会在……再呼叫你')],
    ['QRZ', _('谁在呼叫我？'), _('你被……呼叫')], ['QSA', _('我的信号强度如何？'), _('你的信号强度是……（1–5）')],
    ['QSB', _('我的信号有衰落吗？'), _('你的信号有衰落')], ['QSD', _('我的拍发有问题吗？'), _('你的拍发有问题')],
    ['QSK', _('你能在发报间隙收听吗？'), _('我能插入收听（全插入）')], ['QSL', _('你能确认收到吗？'), _('我确认收到；也指通联确认卡')],
    ['QSO', _('你能直接和……联络吗？'), _('我能直接和……联络；也指一次通联')], ['QSP', _('你能替我转告……吗？'), _('我会替你转告……')],
    ['QST', '', _('致所有业余电台的通告')], ['QSX', _('你在收听……吗？'), _('我在收听……频率')],
    ['QSY', _('要我改到别的频率吗？'), _('请改到……频率')], ['QTC', _('你有几份电报要发？'), _('我有……份电报')],
    ['QTH', _('你的位置在哪里？'), _('我的位置是……')], ['QTR', _('现在准确时间是几点？'), _('准确时间是……')]
  ];
  var ABBRS = [
    ['73', _('致以良好祝愿（通联结束常用）')], ['88', _('爱与吻（多用于对女性业余家）')], ['55', _('祝你成功')], ['CQ', _('普遍呼叫，任何电台请回答')],
    ['DE', _('这是……（呼号前）')], ['K', _('请发（邀请任何电台回答）')], ['KN', _('请指定的电台发，其他电台勿插入')], ['BK', _('打断 / 交给你')],
    ['AR', _('本次发报结束')], ['SK', _('通联结束')], ['CL', _('关闭电台')], ['R', _('收到')], ['RR', _('全部收到')], ['TU', _('谢谢')], ['TNX', _('谢谢')], ['TKS', _('谢谢')],
    ['FB', _('很好')], ['GM', _('早上好')], ['GA', _('下午好')], ['GE', _('晚上好')], ['GN', _('晚安')], ['GL', _('祝好运')], ['GD', _('好 / 日安')],
    ['OM', _('老朋友（对男性业余家的称呼）')], ['YL', _('女性业余家')], ['XYL', _('妻子')], ['HI', _('笑声')], ['ES', _('和')], ['UR', _('你的')], ['HR', _('这里')],
    ['NAME', _('名字')], ['OP', _('操作员')], ['RIG', _('电台设备')], ['ANT', _('天线')], ['PWR', _('功率')], ['WX', _('天气')], ['TEMP', _('温度')],
    ['RST', _('信号报告（可读度、强度、音调）')], ['RPT', _('报告；也指中继')], ['PSE', _('请')], ['AGN', _('再一次')], ['NR', _('编号')], ['SRI', _('对不起')],
    ['CFM', _('确认')], ['CUL', _('再见（See you later）')], ['CUAGN', _('再会')], ['DX', _('远距离通联 / 远方电台')], ['ABT', _('大约')], ['ALL', _('全部')],
    ['B4', _('之前')], ['BURO', _('卡片局（QSL 卡转发机构）')], ['DR', _('亲爱的')], ['FER', _('为了')], ['HPE', _('希望')], ['HW', _('怎么样')], ['LID', _('操作不熟练的电台')],
    ['MNI', _('很多')], ['MSG', _('信息')], ['NIL', _('没有')], ['OK', _('好的')], ['PSE QSL', _('请寄 QSL 卡')], ['QSL VIA', _('QSL 卡经由……寄送')], ['SIG', _('信号')],
    ['SOTA', _('山顶通联活动')], ['POTA', _('公园通联活动')], ['IOTA', _('海岛通联活动')], ['TX', _('发射机')], ['RX', _('接收机')], ['TRX', _('收发信机')],
    ['UTC', _('世界协调时')], ['VY', _('非常')], ['WKD', _('已联络')], ['WPM', _('每分钟字数（CW 速度）')], ['5NN', _('CW 中 599 的简写（N = 9）')]
  ];
  var PHONETIC_TABLE = 'Alfa Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey X-ray Yankee Zulu'.split(' ');
  function toolQ(box) {
    box.innerHTML = _('<div class="tl-search"><input class="input" type="search" data-qs placeholder="搜索：QSL、天气、73、谢谢…" aria-label="搜索 Q 简语与缩语" autocomplete="off"></div>') +
      '<div data-r="qlist"></div>';
    function render(f) {
      f = (f || '').trim().toLowerCase();
      var hit = function () { return !f || Array.prototype.some.call(arguments, function (s) { return String(s).toLowerCase().indexOf(f) >= 0; }); };
      var q = QCODES.filter(function (x) { return hit(x[0], x[1], x[2]); }), a = ABBRS.filter(function (x) { return hit(x[0], x[1]); });
      var ph = PHONETIC_TABLE.filter(function (w) { return hit(w, w[0]); });
      $('[data-r="qlist"]', box).innerHTML =
        (q.length ? _('<h3 class="sol-h">Q 简语 <em>加问号为询问，不加为陈述</em></h3><dl class="qlist">') + q.map(function (x) {
          return '<div><dt class="mono">' + x[0] + '</dt><dd>' + (x[1] ? '<span class="qq">' + esc(x[0]) + '?</span> ' + esc(x[1]) + '<br>' : '') + esc(x[2]) + '</dd></div>';
        }).join('') + '</dl>' : '') +
        (a.length ? _('<h3 class="sol-h">常用缩语</h3><dl class="qlist abbr">') + a.map(function (x) { return '<div><dt class="mono">' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd></div>'; }).join('') + '</dl>' : '') +
        (ph.length ? _('<h3 class="sol-h">字母解释法（ICAO）</h3><div class="phon-grid">') + ph.map(function (w) { return '<span><b>' + w[0] + '</b>' + w + '</span>'; }).join('') +
          (!f ? '<span><b>0</b>Zero</span><span><b>1</b>One</span><span><b>2</b>Two</span><span><b>3</b>Tree</span><span><b>4</b>Fower</span><span><b>5</b>Fife</span><span><b>6</b>Six</span><span><b>7</b>Seven</span><span><b>8</b>Eight</span><span><b>9</b>Niner</span><span><b>/</b>Stroke</span>' : '') + '</div>' : '') +
        (!q.length && !a.length && !ph.length ? _('<p class="tl-hint">没有找到“') + esc(f) + '”。</p>' : '');
    }
    $('[data-qs]', box).addEventListener('input', debounce(function () { render(this.value); }, 120));
    render('');
  }

  // ---------------------------------------------------------------- 链路预算
  function toolLink(box) {
    var f0 = Log.form && toolFloat(Log.form.elements.freq.value);
    box.innerHTML =
      _('<section class="tl-sec"><h3>链路</h3><div class="tl-grid tl-4">') +
        toolNum('f', _('频率'), 'MHz', { v: f0 || 145 }) + toolNum('d', _('距离'), 'km', { v: 30 }) + toolNum('p', _('发射功率'), 'W', { v: 5 }) + toolNum('lt', _('发射端馈线损耗'), 'dB', { v: 1 }) +
        toolNum('gt', _('发射天线增益'), 'dBi', { v: 2.15 }) + toolNum('gr', _('接收天线增益'), 'dBi', { v: 2.15 }) + toolNum('lr', _('接收端馈线损耗'), 'dB', { v: 1 }) + toolNum('sens', _('接收灵敏度'), 'dBm', { v: -120 }) +
      '</div><div class="tl-cards" data-r="lk"></div></section>' +
      _('<section class="tl-sec"><h3>天线增益换算</h3><div class="tl-grid">') + toolNum('dbi', _('增益'), 'dBi', { v: 2.15 }) + toolNum('dbd', _('增益'), 'dBd') + '</div>' +
        _('<p class="tl-hint">半波偶极子相对理想点源的增益为 2.15 dB：dBi = dBd + 2.15。比较天线时先统一单位。</p></section>') +
      _('<section class="tl-sec"><h3>视距</h3><div class="tl-grid">') + toolNum('h1', _('我方天线高度'), _('m（海拔差）'), { v: 30 }) + toolNum('h2', _('对方天线高度'), 'm', { v: 10 }) + '</div><div class="tl-result" data-r="los"></div></section>' +
      _('<p class="tl-note">自由空间路径损耗 FSPL = 20·lg d(km) + 20·lg f(MHz) + 32.45，只适用于无遮挡的视距传播；短波靠电离层反射，不能用它估算。视距按地球半径算出的是光学视距（3.57·(√h₁+√h₂)），考虑大气折射（等效地球半径 4/3）的无线电视距要远约 15%（4.12·(√h₁+√h₂)）。月面反射（EME）的路径损耗、月亮位置和共同可见时段见 <a href="#tools/gray">日月与灰线</a>。</p>');
    var q = function (n) { return toolFloat($('[name="' + n + '"]', box).value); };
    function link() {
      var f = q('f'), d = q('d'), p = q('p'), lt = q('lt') || 0, gt = q('gt') || 0, gr = q('gr') || 0, lr = q('lr') || 0, sens = q('sens');
      var out = $('[data-r="lk"]', box);
      if (!f || f <= 0 || !d || d <= 0 || !p || p <= 0) { out.innerHTML = _('<p class="tl-hint">输入频率、距离和发射功率。</p>'); return; }
      var L = QSOCalc.linkBudget({ f: f, d: d, p: p, lt: lt, gt: gt, gr: gr, lr: lr, sens: sens });
      var pdbm = L.pdbm, eirp = L.eirp, erp = L.erp, fspl = L.fspl, rx = L.rx, s = L.s.s;
      var stxt = s > 9 ? L.s.text : s < 1 ? _('低于 S1') : 'S' + Math.round(s);
      var wFmt = function (dbm) { var w = Math.pow(10, dbm / 10) / 1000; return w >= 1 ? fixed(w, 1) + ' W' : fixed(w * 1000, 1) + ' mW'; };
      out.innerHTML =
        _('<div class="tl-card"><h3 class="tl-card-h">发射</h3>') + outRow(_('发射功率'), fixed(pdbm, 1) + ' dBm') + outRow('EIRP', fixed(eirp, 1) + ' dBm', wFmt(eirp)) + outRow('ERP', fixed(erp, 1) + ' dBm', wFmt(erp)) + '</div>' +
        _('<div class="tl-card"><h3 class="tl-card-h">传播</h3>') + outRow(_('自由空间损耗'), fixed(fspl, 1) + ' dB') + outRow(_('接收电平'), fixed(rx, 1) + ' dBm', stxt) +
          (sens != null ? outRow(_('链路余量'), '<b class="' + (rx - sens >= 10 ? 'good' : rx - sens >= 0 ? 'warnc' : 'badc') + '">' + fixed(rx - sens, 1) + ' dB</b>', rx - sens >= 10 ? _('充足') : rx - sens >= 0 ? _('勉强') : _('不足')) : '') + '</div>';
    }
    function gain(src) {
      var v = q(src);
      if (v == null) return;
      $('[name="' + (src === 'dbi' ? 'dbd' : 'dbi') + '"]', box).value = fixed(src === 'dbi' ? QSOCalc.dbiToDbd(v) : QSOCalc.dbdToDbi(v), 2);
    }
    function los() {
      var h1 = q('h1'), h2 = q('h2'), r = $('[data-r="los"]', box), d = q('d');
      if (h1 == null || h2 == null || h1 < 0 || h2 < 0) { r.innerHTML = ''; return; }
      var H = QSOCalc.horizon(h1, h2), opt = H.optical, radio = H.radio;
      r.innerHTML = outRow(_('光学视距'), fixed(opt, 1) + ' km') + outRow(_('无线电视距'), fixed(radio, 1) + ' km', _('等效地球半径 4/3')) +
        (d ? outRow(_('上面的距离'), fixed(d, 1) + ' km', d <= radio ? _('在视距内') : _('超出视距，需要中继、反射或其他传播方式')) : '');
    }
    box.addEventListener('input', debounce(function (e) {
      var n = e.target.name;
      if (n === 'dbi' || n === 'dbd') gain(n);
      link(); los();
    }, 150));
    gain('dbi'); link(); los();
  }

  // ---------------------------------------------------------------- CW 电报：电码与发报、抄收练习、解码
  var CW_RATE = 22050, CW_DEC_RATE = 8000;
  // Koch 法的字符顺序：先学 K、M，再逐个加新字符
  var KOCH = 'KMURESNAPTLWI.JZ=FOY,VG5/Q92H38B?47C1D60X';
  function cwOpts() {
    var o = store('cwOpts') || {};
    return { wpm: o.wpm || 20, eff: o.eff || 0, hz: o.hz || 700, level: o.level || 60 };
  }
  function cwSettingsHtml(o) {
    return '<div class="tl-grid tl-4">' +
      _('<label class="field tl-field"><span class="field-label">速度<em>WPM</em></span><input class="input mono" data-cw="wpm" inputmode="numeric" maxlength="2" value="') + o.wpm + '"></label>' +
      _('<label class="field tl-field" title="Farnsworth：字符按设定的速度发，字符和词之间按较慢的整体速度拉长"><span class="field-label">间隔放慢（Farnsworth）</span><select class="input select" data-cw="eff"><option value="0">不放慢</option>') +
        [5, 8, 10, 12, 15, 18].map(function (v) { return '<option value="' + v + '"' + (o.eff === v ? ' selected' : '') + _('>整体 ') + v + ' WPM</option>'; }).join('') + '</select></label>' +
      _('<label class="field tl-field"><span class="field-label">音调<em>Hz</em></span><input class="input mono" data-cw="hz" inputmode="numeric" maxlength="4" value="') + o.hz + '"></label>' +
      _('<label class="field tl-field"><span class="field-label">音量<em data-cw-lv>') + o.level + '%</em></span><input type="range" data-cw="level" min="5" max="100" value="' + o.level + '"></label>' +
    '</div>';
  }
  function cwReadOpts(box) {
    var g = function (k) { var el = $('[data-cw="' + k + '"]', box); return el ? +el.value : 0; };
    var o = { wpm: Math.max(5, Math.min(50, g('wpm') || 20)), eff: g('eff'), hz: Math.max(300, Math.min(1200, g('hz') || 700)), level: Math.max(5, Math.min(100, g('level') || 60)) };
    if (o.eff >= o.wpm) o.eff = 0;
    store('cwOpts', o);
    return o;
  }
  // 播放一段采样；返回停止函数。onTick(秒) 用于同步显示当前字符
  function cwPlay(samples, rate, level, onTick, onEnd) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { toast(_('这个浏览器不能播放音频'), 'err'); return function () {}; }
    var ctx = new AC(), buf = ctx.createBuffer(1, samples.length, rate), src = ctx.createBufferSource(), gain = ctx.createGain(), timer = null, done = false;
    buf.getChannelData(0).set(samples);
    gain.gain.value = level / 100;
    src.buffer = buf; src.connect(gain); gain.connect(ctx.destination);
    var t0 = ctx.currentTime + 0.05;
    src.start(t0);
    if (onTick) timer = setInterval(function () { onTick(ctx.currentTime - t0); }, 40);
    function stop() {
      if (done) return; done = true;
      clearInterval(timer);
      try { src.stop(); } catch (e) { /* 已停止 */ }
      ctx.close();
      if (onEnd) onEnd();
    }
    src.onended = stop;
    return stop;
  }
  function morseText(code) { return code.replace(/\./g, '·').replace(/-/g, '−'); }

  function toolCw(box) {
    var o = cwOpts(), me = (App.settings && App.settings.me) || {};
    var chars = Object.keys(QSODSP.MORSE);
    var group = function (title, list) {
      return '<h3 class="sol-h">' + title + '</h3><div class="cw-table">' + list.map(function (c) {
        var code = c.charAt(0) === '<' ? QSODSP.PROSIGNS[c.slice(1, -1)] : QSODSP.MORSE[c];
        return '<button type="button" class="cw-key" data-cw-char="' + esc(c) + _('" title="点按播放"><b>') + esc(c) + '</b><span>' + morseText(code) + '</span></button>';
      }).join('') + '</div>';
    };
    box.innerHTML =
      _('<section class="tl-sec"><h3>发报</h3>') +
        _('<label class="field tl-field"><span class="field-label">要发的内容<em>勤务符号写成 &lt;SK&gt;、&lt;AR&gt;、&lt;KN&gt;、&lt;BT&gt;；中文报头 &lt;CH&gt;，和文 &lt;DO&gt; … &lt;SN&gt;，假名直接写</em></span>') +
          '<textarea class="input mono upper cw-text" data-cw-text rows="2" maxlength="500" spellcheck="false" autocapitalize="characters">' + esc('CQ CQ DE ' + (me.call || 'BG1ABC') + ' ' + (me.call || 'BG1ABC') + ' K') + '</textarea></label>' +
        cwSettingsHtml(o) +
        _('<div class="tl-actions cw-tpl"><span class="hint-text">范例：</span><button type="button" class="link-btn" data-cw-tpl="py">中文拼音报文</button><button type="button" class="link-btn" data-cw-tpl="wb">日文和文</button>') +
          _('<button type="button" class="link-btn" data-cw-tpl="hz">把框里的汉字转成拼音报文</button></div>') +
        '<div class="tl-actions"><button type="button" class="btn btn-primary" data-cw-play>' + icon('i-wave') + _('播放</button>') +
          _('<button type="button" class="btn btn-ghost" data-cw-stop>停止</button>') +
          '<button type="button" class="btn btn-ghost" data-cw-wav>' + icon('i-down') + _('下载 WAV</button><span class="tl-hint" data-cw-dur></span></div>') +
        '<div class="cw-show mono" data-cw-show aria-live="off"></div>' +
      '</section>' +
      _('<section class="tl-sec"><h3>速度换算</h3><div class="tl-result" data-cw-calc></div></section>') +
      '<section class="tl-sec">' +
        group(_('字母'), chars.filter(function (c) { return /[A-Z]/.test(c); })) +
        group(_('数字'), chars.filter(function (c) { return /[0-9]/.test(c); })) +
        group(_('标点'), chars.filter(function (c) { return !/[A-Z0-9]/.test(c); })) +
        group(_('勤务符号（连发，中间不留字间隔）'), Object.keys(QSODSP.PROSIGNS).map(function (k) { return '<' + k + '>'; })) +
      '</section>' +
      _('<p class="tl-note">时间按 PARIS 标准：点长 = 1200 ÷ WPM 毫秒，划 = 3 个点长，点划之间 1 个点长，字符之间 3 个，词之间 7 个。') +
        _('Farnsworth：字符按设定的速度发，字符和词之间的间隔按较慢的“整体速度”拉长，适合初学时先记住每个字符的节奏。声音的起落各有 5 毫秒的渐变，听起来不会“咔嗒”响。</p>');
    initControls(box);
    var stopFn = null, text = $('[data-cw-text]', box), show = $('[data-cw-show]', box);
    function build() {
      var p = cwReadOpts(box);
      return { p: p, enc: QSODSP.encodeCW(text.value, { fs: CW_RATE, wpm: p.wpm, eff: p.eff, hz: p.hz, level: 0.9 }) };
    }
    function calc() {
      var p = cwReadOpts(box), T = QSODSP.cwTiming(p.wpm, p.eff), u = QSODSP.cwUnits(text.value);
      $('[data-cw-calc]', box).innerHTML =
        outRow(_('点长'), fixed(T.dit, 0) + ' ms', _('划 {0} ms', [fixed(T.dah, 0)])) +
        outRow(_('字符间隔'), fixed(T.charGap, 0) + ' ms', _('词间隔 {0} ms', [fixed(T.wordGap, 0)])) +
        outRow(_('每分钟'), _('约 {0} 个字符', [p.wpm * 5]), (p.eff ? _('整体约 {0} 个', [p.eff * 5]) : _('按平均 5 个字符一个词')));
      show.innerHTML = u.map(function (x, i) {
        return x.ch === ' ' ? '<span class="cw-sp"></span>' : '<span class="cw-u" data-i="' + i + '"><b>' + esc(x.ch) + '</b><i>' + morseText(x.code) + '</i></span>';
      }).join('');
      $('[data-cw-lv]', box).textContent = p.level + '%';
    }
    function stop() { if (stopFn) { var f = stopFn; stopFn = null; f(); } }
    Tools.cleanup = stop;
    box.addEventListener('input', debounce(calc, 150));
    box.addEventListener('change', calc);
    box.addEventListener('click', function (e) {
      var k = e.target.closest('[data-cw-char]');
      if (k) {
        stop();
        var p = cwReadOpts(box), c = k.getAttribute('data-cw-char');
        stopFn = cwPlay(QSODSP.encodeCW(c, { fs: CW_RATE, wpm: p.wpm, hz: p.hz, level: 0.9, leadMs: 50 }).samples, CW_RATE, p.level);
        return;
      }
      if (e.target.closest('[data-cw-stop]')) { stop(); return; }
      var tp = e.target.closest('[data-cw-tpl]');
      if (tp && tp.getAttribute('data-cw-tpl') === 'hz') {
        // 汉字 → 拼音报文：按常用词定多音字的读音，轻声不写数字，数字字母放进括号，句号处断开
        if (!/[\u4e00-\u9fff]/.test(text.value)) { toast(_('先在“要发的内容”里输入汉字'), 'err'); return; }
        var hzSrc = text.value;
        var getJson = function (u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); };
        Promise.all([toolCw.pyDict ? Promise.resolve(toolCw.pyDict) : getJson('/static/cw_py.json').then(function (j) { return (toolCw.pyDict = new QSOCWLang.PyDict(j)); }),
          // 繁体也能转：先按对照表换成简体（拿不到对照表时照常按简体转）
          toolCw.hant ? Promise.resolve(toolCw.hant) : getJson('/static/cw_hant.json').then(function (j) { return (toolCw.hant = j); }, function () { return null; })])
          .then(function (r) { text.value = r[0].toPinyin(QSOCWLang.toSimp(hzSrc, r[1])); calc(); toast(_('已转成拼音报文，请核对多音字的读音'), 'ok'); }, function (e) { toast(_('拼音词典下载失败：{0}', [e.message]), 'err'); });
        return;
      }
      if (tp) {
        // 中文：按《CW 发送汉字报文的推荐操作规范》——CH 和 = 开头，拼音带声调数字，括号（—·——·—）里是数字，AR 结束
        text.value = tp.getAttribute('data-cw-tpl') === 'py' ? 'UR RST 599 <CH> = NI3 HAO3 HUAN1 YING2 )73) <AR> KN' : '<DO> コチラハ ヤマダ デス <SN> K';
        calc(); return;
      }
      if (e.target.closest('[data-cw-play]')) {
        stop();
        var b = build(), units = $$('.cw-u', show), marks = b.enc.marks, idx = -1;
        if (!marks.length) { toast(_('没有可以发的字符'), 'err'); return; }
        $('[data-cw-dur]', box).textContent = _('时长 {0}', [sstvDur(b.enc.seconds)]);
        stopFn = cwPlay(b.enc.samples, CW_RATE, b.p.level, function (t) {
          var i = 0; while (i + 1 < marks.length && marks[i + 1].t <= t) i++;
          if (i !== idx && t >= marks[0].t) { units.forEach(function (u, j) { u.classList.toggle('on', j === i); }); idx = i; }
        }, function () { units.forEach(function (u) { u.classList.remove('on'); }); });
        return;
      }
      if (e.target.closest('[data-cw-wav]')) {
        var w = build();
        if (!w.enc.marks.length) { toast(_('没有可以发的字符'), 'err'); return; }
        var a = document.createElement('a');
        a.href = URL.createObjectURL(wavBlob(w.enc.samples, CW_RATE, w.p.level / 100));
        a.download = 'cw-' + w.p.wpm + 'wpm.wav';
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      }
    });
    calc();
  }

  // ---- 抄收练习
  var CW_DX_PREFIX = ['JA1', 'JH2', 'HL5', 'DS4', 'BV2', 'VR2', 'W1', 'K6', 'N2', 'VE3', 'DL1', 'G4', 'F5', 'I2', 'EA3', 'UA9', 'VK2', 'ZL1', 'PY2', 'LU1', 'HS0', '9M2', 'YB1', 'DU1', 'OH2', 'SM5'];
  function cwRandom(n) { return Math.floor(Math.random() * n); }
  function cwPick(list) { return list[cwRandom(list.length)]; }
  function cwCall() {
    var L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', suf = function (n) { var s = ''; for (var i = 0; i < n; i++) s += L[cwRandom(26)]; return s; };
    if (Math.random() < 0.55) return 'B' + cwPick('ADGHI'.split('')) + cwRandom(10) + suf(Math.random() < 0.8 ? 3 : 2) + (Math.random() < 0.1 ? '/P' : '');
    var p = cwPick(CW_DX_PREFIX);
    return p + suf(p.length >= 3 ? cwPick([2, 3]) : cwPick([2, 3]));
  }
  function cwPractice(kind, n, koch) {
    var out = [], i, j;
    if (kind === 'koch' || kind === 'letters' || kind === 'digits' || kind === 'mixed') {
      var set = kind === 'koch' ? KOCH.slice(0, Math.max(2, koch)) : kind === 'letters' ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' : kind === 'digits' ? '0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
      for (i = 0; i < n; i++) { var g = ''; for (j = 0; j < 5; j++) g += set[cwRandom(set.length)]; out.push(g); }
    } else if (kind === 'calls') {
      for (i = 0; i < n; i++) out.push(cwCall());
    } else if (kind === 'q') {
      var words = QCODES.map(function (x) { return x[0]; }).concat(ABBRS.map(function (x) { return x[0]; }).filter(function (w) { return /^[A-Z0-9\/]+$/.test(w); }));
      for (i = 0; i < n; i++) out.push(cwPick(words));
    } else {
      // 常用报文：一次简短的 CW 通联
      var a = cwCall(), b = cwCall(), rst = cwPick(['599', '579', '559', '5NN', '449']), name = cwPick(['LI', 'WANG', 'ZHANG', 'TOM', 'BOB', 'KEN', 'HANS']), qth = cwPick(['BEIJING', 'SHANGHAI', 'TOKYO', 'BERLIN', 'BOSTON', 'SYDNEY', 'CHENGDU']);
      var lines = ['CQ CQ DE ' + a + ' ' + a + ' K', b + ' DE ' + a + ' GM UR RST ' + rst + ' ' + rst + ' NAME ' + name + ' QTH ' + qth + ' HW? ' + b + ' DE ' + a + ' KN',
        a + ' DE ' + b + ' R TNX FER CALL UR ' + rst + ' OP ' + name + ' <BK>', 'TU 73 GL ' + b + ' DE ' + a + ' <SK>'];
      out.push(lines.slice(0, Math.max(1, Math.min(4, Math.ceil(n / 3)))).join(' '));
    }
    return out.join(' ');
  }
  // 对照：逐字符对齐（编辑距离），标出抄对、抄错、漏抄、多抄
  // prefix：只发了前面一部分时，按“已发到哪里”对齐，后面还没发的标成 todo（跟着发用）
  function cwCompare(want, got, prefix) {
    var A = QSODSP.cwUnits(want).map(function (u) { return u.ch; }), B = QSODSP.cwUnits(got).map(function (u) { return u.ch; });
    var m = A.length, n = B.length, d = [], i, j;
    for (i = 0; i <= m; i++) { d.push(new Array(n + 1)); d[i][0] = i; }
    for (j = 0; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    var ops = []; i = m; j = n;
    if (prefix) { var bi = 0; for (var k = 0; k <= m; k++) if (d[k][n] <= d[bi][n]) bi = k; for (k = m; k > bi; k--) ops.push(['todo', A[k - 1], '']); i = bi; }
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1)) { ops.push([A[i - 1] === B[j - 1] ? 'ok' : 'bad', A[i - 1], B[j - 1]]); i--; j--; }
      else if (i > 0 && d[i][j] === d[i - 1][j] + 1) { ops.push(['miss', A[i - 1], '']); i--; }
      else { ops.push(['extra', '', B[j - 1]]); j--; }
    }
    ops.reverse();
    var total = A.filter(function (c) { return c !== ' '; }).length, right = ops.filter(function (o) { return o[0] === 'ok' && o[1] !== ' '; }).length;
    return { ops: ops, total: total, right: right, pct: total ? Math.round(right / total * 100) : 0 };
  }
  // 发报与抄收练习：两个标签页
  function toolCwPractice(box) {
    var tab = store('cwPracticeTab') || 'send';
    box.innerHTML = '<div class="seg tl-tabs" role="tablist">' + [['send', _('发报')], ['copy', _('抄收')]].map(function (t) {
      return '<button type="button" role="tab" data-ptab="' + t[0] + '" aria-selected="' + String(tab === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div><div data-ppane></div>';
    function show() {
      if (Tools.cleanup) { var c = Tools.cleanup; Tools.cleanup = null; c(); }
      $$('[data-ptab]', box).forEach(function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-ptab') === tab)); });
      var pane = $('[data-ppane]', box); pane.innerHTML = '';
      (tab === 'send' ? cwSendPractice : cwCopyPractice)(pane);
    }
    $('[role="tablist"]', box).addEventListener('click', function (e) {
      var t = e.target.closest('[data-ptab]'); if (!t || t.getAttribute('data-ptab') === tab) return;
      tab = t.getAttribute('data-ptab'); store('cwPracticeTab', tab); show();
    });
    show();
  }

  // ---- 发报练习：手键 / 双桨（Iambic A、B），鼠标触屏、键盘或 USB 电键、MIDI、声音输入；灯泡 + 侧音、时间条、译码、节奏评估
  var KEY_DEFAULTS = { straight: ['Space'], dit: ['ControlLeft', 'BracketLeft'], dah: ['ControlRight', 'BracketRight'] };
  var KEY_NAMES = { Space: _('空格'), ControlLeft: _('左 Ctrl'), ControlRight: _('右 Ctrl'), BracketLeft: '[', BracketRight: ']', ShiftLeft: _('左 Shift'), ShiftRight: _('右 Shift'), AltLeft: _('左 Alt'), AltRight: _('右 Alt'), Enter: _('回车') };
  function keyName(c) { return KEY_NAMES[c] || c.replace(/^Key/, '').replace(/^Digit/, ''); }
  function cwSendPractice(box) {
    var st = Object.assign({ type: 'straight', wpm: 18, hz: 650, vol: 0.5, what: 'free', keys: null, hint: true, auto: true }, store('cwSend') || {});
    var errs = store('cwSendErr') || {}, sess = { n: 0, right: 0, total: 0 };   // 每个字符：[发过几次, 错几次]；本次练习的累计
    var keys = st.keys || JSON.parse(JSON.stringify(KEY_DEFAULTS));
    box.innerHTML =
      _('<div class="field tl-field ks-type"><span class="field-label">电键</span><div class="seg seg-sm" data-ks="type">') +
        [['straight', _('手键')], ['B', _('双桨 Iambic B')], ['A', _('双桨 Iambic A')]].map(function (x) { return '<button type="button" role="radio" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="tl-grid tl-3 ks-opts">' +
        _('<label class="field tl-field"><span class="field-label" data-ks-wl>速度<em>WPM</em></span><input class="input mono" data-ks="wpm" inputmode="numeric" maxlength="2" value="') + st.wpm + '"></label>' +
        _('<label class="field tl-field"><span class="field-label">侧音<em>Hz</em></span><input class="input mono" data-ks="hz" inputmode="numeric" maxlength="4" value="') + st.hz + '"></label>' +
        _('<label class="field tl-field"><span class="field-label">音量<em data-ks-volv>') + Math.round(st.vol * 100) + '%</em></span><input type="range" data-ks="vol" min="0" max="100" value="' + Math.round(st.vol * 100) + '"></label>' +
      '</div>' +
      '<div class="ks-inputs" data-ks-inputs></div>' +
      '<div class="ks-stage">' +
        '<div class="ks-pads" data-ks-pads></div>' +
        _('<div class="ks-bulb-wrap"><div class="ks-bulb" data-ks-bulb aria-hidden="true"></div><span class="ks-state" data-ks-state>断开</span></div>') +
      '</div>' +
      _('<canvas class="ks-tl" data-ks-tl height="60" role="img" aria-label="最近几秒的点划时间条（节奏评价见下方统计）"></canvas><p class="hint-text ks-tl-hint">最近 6 秒：下面的细灰条是标准长度，长短偏差超过 30% 的点划标成橙色</p>') +
      _('<div class="tl-grid ks-what"><label class="field tl-field"><span class="field-label">练习内容</span><select class="input select" data-ks="what">') +
        [['free', _('自由发报')], ['koch', _('跟着发：Koch 字符组')], ['letters', _('跟着发：字母组')], ['digits', _('跟着发：数字组')], ['calls', _('跟着发：呼号')], ['q', _('跟着发：Q 简语与缩语')], ['qso', _('跟着发：一段通联')], ['weak', _('跟着发：我的易错字')]]
          .map(function (x) { return '<option value="' + x[0] + '"' + (st.what === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>' +
        '<label class="switch" data-ks-follow><input type="checkbox" data-ks="hint"' + (st.hint ? ' checked' : '') + _('><span class="switch-ui"></span><span>显示电码提示<em>当前要发的字符的点划</em></span></label>') +
        '<label class="switch" data-ks-follow><input type="checkbox" data-ks="auto"' + (st.auto ? ' checked' : '') + _('><span class="switch-ui"></span><span>发完自动换题<em>停顿 1.5 秒后出下一题</em></span></label></div>') +
      '<div class="ks-follow" data-ks-follow-box hidden><div class="ks-target mono" data-ks-target></div><div class="ks-hint" data-ks-hint aria-live="polite"></div></div>' +
      '<div class="ks-weak" data-ks-weak></div>' +
      _('<div class="cw-out mono ks-out" data-ks-out role="log" aria-live="polite" aria-label="译出的文字"></div>') +
      _('<div class="tl-actions"><button type="button" class="btn btn-ghost btn-sm" data-ks-clear>清空</button><button type="button" class="btn btn-ghost btn-sm" data-ks-next hidden>换一题</button><span class="hint-text" data-ks-score></span></div>') +
      '<div class="ks-stats" data-ks-stats></div>' +
      _('<details class="tl-note tl-fold"><summary>手法要点与外接电键</summary><p>手键：按住就是发，松开就停，点约 1 个单位、划约 3 个，点划之间停 1 个，字与字之间停 3 个，词之间停 7 个。双桨：左桨（点）、右桨（划）由程序按设定速度自动出点划，两桨同时按会点划交替；Iambic B 在挤压后松开时还会补一个相反的点划，A 不补。') +
        _('外接电键：USB 电键转接器多数模拟键盘（例如 Vail 转接器默认左 Ctrl 发点、右 Ctrl 发划），点“改键”按一下电键就记住；也支持 MIDI 方式。3.5 mm 插头的电键不能直接插电脑：可以用 USB 转接器，或者把练习振荡器 / 电台侧音的声音接进麦克风，用“声音输入”检测。</p></details>');
    var q = function (k) { return $('[data-ks="' + k + '"]', box); };
    var paddle = function () { return st.type !== 'straight'; };
    // ---- 侧音
    var audio = null;
    function sidetone(on) {
      try {
        if (!audio) {
          var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
          var ctx = new AC(), osc = ctx.createOscillator(), g = ctx.createGain();
          osc.type = 'sine'; osc.frequency.value = st.hz; g.gain.value = 0; osc.connect(g); g.connect(ctx.destination); osc.start();
          audio = { ctx: ctx, osc: osc, g: g };
        }
        if (audio.ctx.state === 'suspended') audio.ctx.resume();
        audio.osc.frequency.value = st.hz;
        audio.g.gain.setTargetAtTime(on ? st.vol * 0.5 : 0, audio.ctx.currentTime, 0.004);   // 4 ms 起落，没有咔嗒声
      } catch (e) { /* 没有声音也能练 */ }
    }
    // ---- 键的状态 → 灯泡、侧音、译码
    var dec, keyer, timer = null, keyDown = false, marks = [], target = '', sent = '';
    function setKey(down, t) {
      keyDown = down;
      $('[data-ks-bulb]', box).classList.toggle('on', down);
      $('[data-ks-state]', box).textContent = down ? _('闭合') : _('断开');
      sidetone(down);
      if (down) { dec.down(t); marks.push([t, null]); } else { dec.up(t); if (marks.length && marks[marks.length - 1][1] == null) marks[marks.length - 1][1] = t; }
      if (marks.length > 80) marks.splice(0, marks.length - 80);
    }
    function build() {
      dec = new QSOCWKey.KeyDecoder({ wpm: st.wpm, fixed: paddle(), onChar: onChar });
      keyer = paddle() ? new QSOCWKey.Iambic({ mode: st.type, wpm: st.wpm, onKey: setKey }) : null;
      $('[data-ks-wl]', box).innerHTML = (paddle() ? _('自动键速度') : _('目标速度')) + '<em>WPM</em>';
      $('[data-ks-pads]', box).innerHTML = paddle()
        ? _('<button type="button" class="ks-pad" data-pad="dit">点<em>左桨</em></button><button type="button" class="ks-pad" data-pad="dah">划<em>右桨</em></button>')
        : _('<button type="button" class="ks-pad ks-straight" data-pad="straight">按住发报<em>鼠标、触屏，或键盘 / USB 电键</em></button>');
      $$('[data-ks="type"] [data-v]', box).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-v') === st.type)); });
      inputs();
    }
    // ---- 译码输出、跟着发的核对
    function onChar(c) {
      sent += c;
      // 只往后追加一个文字节点（不整段替换）：读屏的 log 区只念新发的这个字
      var out = $('[data-ks-out]', box);
      if (out.textContent === sent.slice(0, -c.length)) out.appendChild(document.createTextNode(c)); else out.textContent = sent;
      out.scrollTop = out.scrollHeight;
      if (target) check();
      if (c === ' ' || /\S$/.test(sent)) stats();
    }
    // 易错字：发过至少 3 次、错的比例最高的几个
    function weakChars() {
      return Object.keys(errs).filter(function (c) { return errs[c][0] >= 3 && errs[c][1] > 0; })
        .sort(function (a, b) { return errs[b][1] / errs[b][0] - errs[a][1] / errs[a][0] || errs[b][1] - errs[a][1]; }).slice(0, 8);
    }
    function weakGroups() {
      var w = weakChars(), base = w.length >= 2 ? w : (KOCH.slice(0, Math.max(2, (store('cwPractice') || {}).koch || 6))).split(''), out = [];
      for (var i = 0; i < 4; i++) { var g = ''; for (var j = 0; j < 5; j++) g += base[cwRandom(base.length)]; out.push(g); }
      return out.join(' ');
    }
    function showWeak() {
      var w = weakChars(), el = $('[data-ks-weak]', box);
      el.innerHTML = w.length ? _('<span class="muted">容易发错：</span>') + w.map(function (c) { return _('<span class="ks-wc mono" title="发过 ') + errs[c][0] + _(' 次，错 ') + errs[c][1] + _(' 次"><b>') + esc(c) + '</b><i>' + Math.round(errs[c][1] / errs[c][0] * 100) + '%</i></span>'; }).join('') +
        _(' <button type="button" class="link-btn" data-ks-weak-go>专练这些</button> <button type="button" class="link-btn" data-ks-weak-reset>清空记录</button>') : '';
    }
    var tallied = false, autoT = null;
    function tally() {   // 一题结束（发完或换题）时，把已发到的字符计入易错统计
      if (tallied || !target || !sent.trim()) return; tallied = true;
      var r = cwCompare(target, sent.trim(), true), right = 0, total = 0;
      r.ops.forEach(function (o) {
        if (!o[1] || o[0] === 'todo' || o[1] === ' ') return;
        var e = errs[o[1]] || (errs[o[1]] = [0, 0]); e[0]++; total++; if (o[0] === 'ok') right++; else e[1]++;
      });
      sess.n++; sess.right += right; sess.total += total; store('cwSendErr', errs); showWeak();
    }
    function newTarget() {
      clearTimeout(autoT); tally(); tallied = false;
      var follow = st.what !== 'free';
      $$('[data-ks-follow]', box).forEach(function (x) { x.hidden = !follow; });
      if (!follow) { target = ''; $('[data-ks-follow-box]', box).hidden = true; $('[data-ks-next]', box).hidden = true; $('[data-ks-score]', box).textContent = ''; return; }
      target = st.what === 'weak' ? weakGroups() : cwPractice(st.what, st.what === 'qso' ? 3 : 4, (store('cwPractice') || {}).koch || 6);
      sent = ''; $('[data-ks-out]', box).textContent = ''; $('[data-ks-next]', box).hidden = false; $('[data-ks-follow-box]', box).hidden = false;
      check();
    }
    function codeHtml(ch) {
      var u = QSODSP.cwUnits(ch)[0]; if (!u || !u.code) return '';
      return '<span class="ks-code" aria-label="' + esc(u.code.replace(/\./g, '点').replace(/-/g, '划')) + '">' + u.code.split('').map(function (x) { return '<i class="' + (x === '.' ? 'dt' : 'dh') + '"></i>'; }).join('') + '</span>';
    }
    function check() {
      var r = cwCompare(target, sent.trim(), true), html = '', done = r.ops.filter(function (o) { return o[2] && o[2] !== ' '; }).length;
      // 已经发到的部分按对错上色，没发到的灰色；下一个要发的字符高亮
      var cur = null;
      r.ops.forEach(function (o) {
        if (!o[1]) return;
        var cls = o[0] === 'todo' ? 'todo' : o[0] === 'ok' ? 'ok' : 'bad';
        if (cls === 'todo' && cur == null && o[1] !== ' ') { cur = o[1]; cls = 'todo cur'; }
        html += o[1] === ' ' ? ' ' : '<span class="' + cls + '">' + esc(o[1]) + '</span>';
      });
      $('[data-ks-target]', box).innerHTML = html;
      var hint = $('[data-ks-hint]', box);
      hint.hidden = !st.hint || !cur;
      if (st.hint && cur) hint.innerHTML = '<b class="mono">' + esc(cur) + '</b>' + codeHtml(cur);
      var sc = sent.trim() ? _('已发 {0} 字，对 {1} / {2}', [done, r.right, r.total]) : '';
      if (sess.total) sc += _('{0}本次 {1} 题，正确率 {2}%', [sc ? ' · ' : '', sess.n, Math.round(sess.right / sess.total * 100)]);
      $('[data-ks-score]', box).textContent = sc;
      if (!cur && sent.trim()) {   // 这一题发完了
        tally(); var r2 = sess.total ? Math.round(sess.right / sess.total * 100) : 0;
        $('[data-ks-score]', box).textContent = _('这题对 ') + r.right + ' / ' + r.total + _(' · 本次 ') + sess.n + _(' 题，正确率 ') + r2 + '%';
        clearTimeout(autoT); if (st.auto) autoT = setTimeout(function () { if (document.body.contains(box)) newTarget(); }, 1500);
      }
    }
    function stats() {
      var r = dec.stats(), el = $('[data-ks-stats]', box);
      if (!r.ready) { el.innerHTML = '<p class="tl-hint">' + r.advice + '</p>'; return; }
      var cell = function (k, v, good) { return '<div class="ks-stat' + (good === false ? ' off' : '') + '"><span>' + k + '</span><b>' + v + '</b></div>'; };
      el.innerHTML = '<div class="ks-stat-row">' + cell(_('实测速度'), fixed(r.wpm, 0) + ' WPM') + cell(_('点划比'), '1 : ' + fixed(r.ratio, 1), r.ratio >= 2.5 && r.ratio <= 3.6) +
        (r.intra != null ? cell(_('点划之间'), _('{0} 点长', [fixed(r.intra, 1)]), r.intra >= 0.65 && r.intra <= 1.6) : '') +
        (r.charGap != null ? cell(_('字间隔'), _('{0} 单位', [fixed(r.charGap, 1)]), r.charGap >= 2.4 && r.charGap <= 4.5) : '') +
        cell(_('稳定度'), Math.round(r.steady * 100) + '%', r.steady >= 0.75) + '</div><p class="ks-advice">' + esc(r.advice) + '</p>';
    }
    // ---- 时间条：最近约 6 秒，标准长度画成刻度
    function draw() {
      var cv = $('[data-ks-tl]', box); if (!cv) return;
      var w = cv.clientWidth, h = 60, dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = h * dpr; }
      var g = cv.getContext('2d'), now = performance.now(), span = 6000, x = function (t) { return w - (now - t) / span * w; };
      var css = getComputedStyle(box), ink = css.getPropertyValue('--ink').trim() || '#222', acc = css.getPropertyValue('--accent').trim() || '#c50', mut = css.getPropertyValue('--line').trim() || '#ddd';
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      g.fillStyle = mut; g.fillRect(0, 44, w, 1);
      var u = dec.unit();
      dec.elems.forEach(function (e) {
        var x0 = x(e.t0), x1 = x(e.t0 + e.len); if (x1 < 0) return;
        var ideal = e.sym === '.' ? u : 3 * u, ok = Math.abs(e.len / ideal - 1) <= 0.3;
        g.fillStyle = ok ? ink : acc; g.fillRect(x0, e.sym === '.' ? 26 : 14, Math.max(1, x1 - x0), e.sym === '.' ? 18 : 30);
        g.fillStyle = mut; g.fillRect(x0, 50, Math.max(1, x(e.t0 + ideal) - x0), 4);   // 标准长度
      });
      if (keyDown && marks.length) { var m = marks[marks.length - 1]; g.fillStyle = acc; g.fillRect(x(m[0]), 14, Math.max(1, w - x(m[0])), 30); }
    }
    function loop() { var t = performance.now(); if (keyer) keyer.update(t); if (!keyDown) dec.tick(t); draw(); }
    // ---- 输入：鼠标 / 触屏
    var padState = {};
    function press(which, down) {
      if (padState[which] === down) return; padState[which] = down;
      var t = performance.now(), b = $('[data-pad="' + which + '"]', box); if (b) b.classList.toggle('down', down);
      if (which === 'straight') { if (!paddle()) setKey(down, t); }
      else if (keyer) keyer.paddle(which, down, t);
    }
    box.addEventListener('pointerdown', function (e) {
      var p = e.target.closest('[data-pad]'); if (!p) return;
      e.preventDefault(); p.setPointerCapture(e.pointerId);
      // USB 转鼠标的电键：左键当点 / 手键，右键当划
      var which = p.getAttribute('data-pad'); if (paddle() && e.button === 2) which = 'dah';
      p._which = which; press(which, true);
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (ev) { box.addEventListener(ev, function (e) { var p = e.target.closest && e.target.closest('[data-pad]'); if (p && p._which) { press(p._which, false); p._which = null; } }); });
    box.addEventListener('contextmenu', function (e) { if (e.target.closest('[data-pad]')) e.preventDefault(); });
    // ---- 输入：键盘 / USB 电键（模拟键盘）
    var learning = null;
    // 用鼠标点过按钮后焦点还留在按钮上，这时空格仍当电键；只有用 Tab 走到按钮上时才把空格留给按钮
    // （:focus-visible 在按下任意键时也会变成真，所以自己记：最近一次是用 Tab 还是用鼠标 / 触屏换的焦点）
    var tabNav = false;
    function focusVisible() { return tabNav; }
    function onNav(e) { if (e.type === 'pointerdown') tabNav = false; else if (e.key === 'Tab') tabNav = true; }
    document.addEventListener('pointerdown', onNav, true); document.addEventListener('keydown', onNav, true);
    function roleOf(code) { var r = null; ['straight', 'dit', 'dah'].forEach(function (k) { if (keys[k].indexOf(code) >= 0 && !r) r = k; }); return r; }
    function onKey(e) {
      if (!document.body.contains(box)) return;
      if (learning) { e.preventDefault(); keys[learning] = [e.code]; st.keys = keys; store('cwSend', st); learning = null; inputs(); toast(_('已记住：{0}', [keyName(e.code)])); return; }
      var tag = (e.target.tagName || '').toLowerCase(); if ((tag === 'input' || tag === 'textarea' || tag === 'select') && e.code === 'Space') return;
      // 焦点在按钮、链接、开关等控件上时，空格 / 回车留给控件本身（键盘和读屏用户要能按按钮），只有按键区本身例外
      if ((e.code === 'Space' || e.code === 'Enter') && e.target.closest && e.target.closest('button, a[href], summary, [role=radio], [role=tab], [role=button], label') && !e.target.closest('[data-pad]') && focusVisible(e.target)) return;
      var role = roleOf(e.code); if (!role) return;
      if (role === 'straight' && paddle()) role = 'dit';
      if (role !== 'straight' && !paddle()) role = 'straight';
      e.preventDefault(); if (e.repeat) return;
      press(role, e.type === 'keydown');
    }
    document.addEventListener('keydown', onKey, true); document.addEventListener('keyup', onKey, true);
    // ---- 输入：MIDI（Vail 等转接器的 MIDI 方式）
    var midi = { on: false, notes: {} };
    function startMidi() {
      if (!navigator.requestMIDIAccess) { toast(_('这个浏览器不支持 MIDI（可以用 Chrome 或 Edge）'), 'warn'); return; }
      navigator.requestMIDIAccess().then(function (acc) {
        midi.on = true; midi.acc = acc;
        var hook = function () { acc.inputs.forEach(function (inp) { inp.onmidimessage = onMidi; }); midi.names = []; acc.inputs.forEach(function (inp) { midi.names.push(inp.name); }); inputs(); };
        acc.onstatechange = hook; hook();
      }, function () { toast(_('没有得到 MIDI 权限'), 'err'); });
    }
    function onMidi(m) {
      var d = m.data, cmd = d[0] & 0xf0, note = d[1], on = cmd === 0x90 && d[2] > 0, off = cmd === 0x80 || (cmd === 0x90 && d[2] === 0);
      if (!on && !off) return;
      // 第一个出现的音符当点（或手键），第二个当划；“重新识别”可以清掉
      if (!(note in midi.notes)) { var n = Object.keys(midi.notes).length; midi.notes[note] = n === 0 ? 'dit' : 'dah'; inputs(); }
      var role = midi.notes[note]; if (!paddle()) role = 'straight';
      press(role, on);
    }
    // ---- 输入：声音（3.5 mm 电键接练习器 / 电台侧音 → 麦克风或声卡）
    var mic = null;
    function startMic() {
      if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) { toast(_('需要用 HTTPS 打开本页才能使用麦克风'), 'warn'); return; }
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (stream) {
        var AC = window.AudioContext || window.webkitAudioContext, ctx = new AC(), src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(256, 1, 1);
        var noise = 0.002, peak = 0.02, on = false;
        proc.onaudioprocess = function (ev) {
          var x = ev.inputBuffer.getChannelData(0), s2 = 0; for (var i = 0; i < x.length; i++) s2 += x[i] * x[i];
          var r = Math.sqrt(s2 / x.length);
          if (!on) noise += (r - noise) * 0.01; if (r > peak) peak = r; else peak += (r - peak) * 0.0005;
          var th = noise + (peak - noise) * (on ? 0.3 : 0.5), want = r > th && peak > noise * 4;
          if (want !== on) { on = want; press(paddle() ? 'dit' : 'straight', on); }
        };
        src.connect(proc); proc.connect(ctx.destination);
        mic = { ctx: ctx, stream: stream, proc: proc }; inputs();
      }, function (e) { toast(_('无法使用麦克风：{0}', [e.message]), 'err'); });
    }
    function stopMic() { if (!mic) return; try { mic.proc.disconnect(); mic.stream.getTracks().forEach(function (t) { t.stop(); }); mic.ctx.close(); } catch (e) { /* ignore */ } mic = null; }
    function inputs() {
      var kd = paddle() ? _('点 {0} · 划 {1}', [keys.dit.map(keyName).join(' / '), keys.dah.map(keyName).join(' / ')]) : keys.straight.map(keyName).join(' / ');
      $('[data-ks-inputs]', box).innerHTML =
        '<span class="ks-in">' + icon('i-key') + _('键盘 / USB 电键：<b>') + esc(kd) + '</b> ' + (paddle()
          ? _('<button type="button" class="link-btn" data-learn="dit">改点</button><button type="button" class="link-btn" data-learn="dah">改划</button>')
          : _('<button type="button" class="link-btn" data-learn="straight">改键</button>')) + '</span>' +
        '<span class="ks-in">MIDI：' + (midi.on ? '<b>' + esc((midi.names || []).join('、') || _('已开启，未发现设备')) + '</b>' + (Object.keys(midi.notes).length ? _(' <button type="button" class="link-btn" data-midi-reset>重新识别</button>') : '') : _('<button type="button" class="link-btn" data-midi>连接</button>')) + '</span>' +
        _('<span class="ks-in">声音输入：') + (mic ? _('<b>检测中</b> <button type="button" class="link-btn" data-mic-off>关闭</button>') : _('<button type="button" class="link-btn" data-mic>开启</button>')) + '</span>' +
        (learning ? _('<span class="ks-in ks-learn">请按一下要用的键（或电键）…</span>') : '');
    }
    // ---- 设置与按钮
    box.addEventListener('click', function (e) {
      var t;
      if ((t = e.target.closest('[data-ks="type"] [data-v]'))) { st.type = t.getAttribute('data-v'); store('cwSend', st); build(); return; }
      if ((t = e.target.closest('[data-learn]'))) { learning = t.getAttribute('data-learn'); inputs(); return; }
      if (e.target.closest('[data-midi]')) { startMidi(); return; }
      if (e.target.closest('[data-midi-reset]')) { midi.notes = {}; inputs(); toast(_('下一次按下的键当点，再下一个当划')); return; }
      if (e.target.closest('[data-mic]')) { startMic(); return; }
      if (e.target.closest('[data-mic-off]')) { stopMic(); inputs(); return; }
      if (e.target.closest('[data-ks-clear]')) { clearTimeout(autoT); tallied = false; sent = ''; $('[data-ks-out]', box).textContent = ''; dec.reset(st.wpm, paddle()); marks = []; stats(); if (target) check(); return; }
      if (e.target.closest('[data-ks-next]')) { newTarget(); return; }
      if (e.target.closest('[data-ks-weak-go]')) { st.what = 'weak'; q('what').value = 'weak'; store('cwSend', st); newTarget(); return; }
      if (e.target.closest('[data-ks-weak-reset]')) { errs = {}; store('cwSendErr', errs); showWeak(); toast(_('已清空易错字记录')); return; }
    });
    box.addEventListener('change', function (e) {
      var k = e.target.getAttribute('data-ks');
      if (k === 'hint' || k === 'auto') { st[k] = e.target.checked; store('cwSend', st); if (k === 'hint' && target) check(); if (k === 'auto' && !st.auto) clearTimeout(autoT); }
    });
    box.addEventListener('input', debounce(function (e) {
      var k = e.target.getAttribute('data-ks');
      if (k === 'wpm') { var w = +e.target.value; if (w >= 5 && w <= 50) { st.wpm = w; store('cwSend', st); if (keyer) keyer.setWpm(w); else dec.reset(w, false); } }
      if (k === 'hz') { var f = +e.target.value; if (f >= 300 && f <= 1200) { st.hz = f; store('cwSend', st); } }
      if (k === 'vol') { st.vol = +e.target.value / 100; store('cwSend', st); }
    }, 300));
    q('vol').addEventListener('input', function () { $('[data-ks-volv]', box).textContent = q('vol').value + '%'; });
    q('what').addEventListener('change', function () { st.what = q('what').value; store('cwSend', st); newTarget(); });
    initControls(box);
    build(); newTarget(); stats(); showWeak();
    timer = setInterval(loop, 4);
    Tools.cleanup = function () {
      clearInterval(timer); clearTimeout(autoT); tally(); document.removeEventListener('keydown', onKey, true); document.removeEventListener('keyup', onKey, true); document.removeEventListener('pointerdown', onNav, true); document.removeEventListener('keydown', onNav, true);
      stopMic(); if (midi.acc) midi.acc.inputs.forEach(function (inp) { inp.onmidimessage = null; });
      if (audio) { try { audio.ctx.close(); } catch (e) { /* ignore */ } audio = null; }
    };
  }

  function cwCopyPractice(box) {
    var o = cwOpts(), st = store('cwPractice') || {};
    box.innerHTML =
      '<section class="tl-sec"><div class="tl-grid tl-3">' +
        _('<label class="field tl-field"><span class="field-label">练习内容</span><select class="input select" data-p="kind">') +
          [['koch', _('Koch 法（逐步加字符）')], ['letters', _('字母，5 个一组')], ['digits', _('数字，5 个一组')], ['mixed', _('字母数字混合')], ['calls', _('呼号')], ['q', _('Q 简语与缩语')], ['qso', _('常用报文（一次通联）')]]
            .map(function (k) { return '<option value="' + k[0] + '"' + (st.kind === k[0] ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') + '</select></label>' +
        _('<label class="field tl-field" data-p-koch><span class="field-label">Koch 级别<em data-p-kset></em></span><input class="input mono" data-p="koch" type="number" min="2" max="') + KOCH.length + '" value="' + (st.koch || 2) + '"></label>' +
        _('<label class="field tl-field"><span class="field-label">数量<em>组 / 个</em></span><input class="input mono" data-p="n" type="number" min="1" max="50" value="') + (st.n || 10) + '"></label>' +
      '</div>' + cwSettingsHtml(o) +
      '<div class="tl-actions"><button type="button" class="btn btn-primary" data-p-new>' + icon('i-wave') + _('出题并播放</button>') +
        _('<button type="button" class="btn btn-ghost" data-p-again disabled>再听一遍</button><button type="button" class="btn btn-ghost" data-p-stop>停止</button></div></section>') +
      _('<section class="tl-sec"><label class="field tl-field"><span class="field-label">抄下来的内容<em>用空格分组，抄不出的字可以留空</em></span>') +
        _('<textarea class="input mono upper cw-text" data-p-ans rows="3" maxlength="800" spellcheck="false" autocapitalize="characters" autocomplete="off" placeholder="边听边写，播完再核对"></textarea></label>') +
        '<div class="tl-actions"><button type="button" class="btn btn-primary" data-p-check disabled>' + icon('i-check') + _('核对</button><span class="tl-hint" data-p-msg></span></div>') +
        '<div class="cw-diff mono" data-p-diff></div></section>' +
      _('<section class="tl-sec"><h3>最近的成绩</h3><div data-p-hist></div></section>') +
      _('<p class="tl-note">Koch 法：一开始就用目标速度（建议 20 WPM 以上）听两个字符，正确率稳定在 90% 以上再升一级、加一个新字符。速度不变、间隔拉长可以配合 Farnsworth 使用。正确率按字符计（不含空格）。</p>');
    initControls(box);
    var q = function (k) { return $('[data-p="' + k + '"]', box); }, cur = null, stopFn = null;
    function stop() { if (stopFn) { var f = stopFn; stopFn = null; f(); } }
    Tools.cleanup = stop;
    function sync() {
      var kind = q('kind').value, lv = Math.max(2, Math.min(KOCH.length, +q('koch').value || 2));
      $('[data-p-koch]', box).hidden = kind !== 'koch';
      $('[data-p-kset]', box).textContent = KOCH.slice(0, lv).split('').join(' ');
      store('cwPractice', { kind: kind, koch: lv, n: Math.max(1, Math.min(50, +q('n').value || 10)) });
    }
    function hist() {
      var h = store('cwHistory') || [];
      $('[data-p-hist]', box).innerHTML = h.length ? _('<div class="tl-table-wrap" tabindex="0" role="region" aria-label="最近的成绩"><table class="tl-table"><thead><tr><th>时间</th><th>内容</th><th>速度</th><th>正确率</th></tr></thead><tbody>') +
        h.slice().reverse().map(function (r) { return '<tr><td class="mono">' + esc(r.t) + '</td><td>' + esc(r.k) + '</td><td class="mono">' + esc(r.s) + '</td><td class="mono ' + (r.p >= 90 ? 'good-text' : r.p < 60 ? 'bad-text' : '') + '">' + r.p + '%</td></tr>'; }).join('') +
        _('</tbody></table></div><div class="tl-actions"><button type="button" class="linklike" data-p-clear>清空成绩</button></div>') : _('<p class="tl-hint">还没有练习记录。</p>');
    }
    function play() {
      stop();
      var p = cwReadOpts(box);
      stopFn = cwPlay(QSODSP.encodeCW(cur.text, { fs: CW_RATE, wpm: p.wpm, eff: p.eff, hz: p.hz, level: 0.9, leadMs: 400 }).samples, CW_RATE, p.level, null, function () {
        $('[data-p-msg]', box).textContent = _('播完了，写好后点“核对”');
      });
      $('[data-p-msg]', box).textContent = _('正在播放…');
    }
    box.addEventListener('change', sync);
    box.addEventListener('input', function (e) { if (e.target.getAttribute('data-p')) sync(); });
    box.addEventListener('click', function (e) {
      if (e.target.closest('[data-p-new]')) {
        sync();
        var s = store('cwPractice'), p = cwReadOpts(box);
        cur = { text: cwPractice(s.kind, s.n, s.koch), kind: q('kind').options[q('kind').selectedIndex].text + (s.kind === 'koch' ? _(' {0} 级', [s.koch]) : ''), wpm: p.wpm, eff: p.eff };
        $('[data-p-ans]', box).value = ''; $('[data-p-diff]', box).innerHTML = '';
        $('[data-p-again]', box).disabled = false; $('[data-p-check]', box).disabled = false;
        play();
        $('[data-p-ans]', box).focus();
        return;
      }
      if (e.target.closest('[data-p-again]') && cur) { play(); return; }
      if (e.target.closest('[data-p-stop]')) { stop(); return; }
      if (e.target.closest('[data-p-clear]')) { store('cwHistory', []); hist(); return; }
      if (e.target.closest('[data-p-check]') && cur) {
        stop();
        var r = cwCompare(cur.text, $('[data-p-ans]', box).value);
        $('[data-p-diff]', box).innerHTML = _('<div class="cw-row"><span class="cw-lab">原文</span>') + r.ops.map(function (op) {
          return op[1] === ' ' ? '<span class="cw-sp"></span>' : op[0] === 'extra' ? '' : '<span class="cw-c ' + op[0] + '">' + esc(op[1]) + '</span>';
        }).join('') + _('</div><div class="cw-row"><span class="cw-lab">你抄的</span>') + r.ops.map(function (op) {
          return op[2] === ' ' ? '<span class="cw-sp"></span>' : op[0] === 'miss' ? '<span class="cw-c miss">_</span>' : '<span class="cw-c ' + op[0] + '">' + esc(op[2]) + '</span>';
        }).join('') + '</div>';
        $('[data-p-msg]', box).innerHTML = _('正确 <b>') + r.right + ' / ' + r.total + '</b>，<b class="' + (r.pct >= 90 ? 'good-text' : r.pct < 60 ? 'bad-text' : '') + '">' + r.pct + '%</b>' +
          (r.pct >= 90 && q('kind').value === 'koch' ? _('，可以升一级了') : '');
        var h = store('cwHistory') || [];
        h.push({ t: nowUtcInput(), k: cur.kind, s: cur.wpm + (cur.eff ? '/' + cur.eff : '') + ' WPM', p: r.pct });
        store('cwHistory', h.slice(-30));
        hist();
        $('[data-p-check]', box).disabled = true;
      }
    });
    sync(); hist();
  }

  // ---- CW 解码
  function toolCwDec(box) {
    var secure = window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
    box.innerHTML =
      _('<div class="segmented dec-mode" role="radiogroup" aria-label="来源"><button type="button" role="radio" data-src="live" aria-checked="true">实时收听</button><button type="button" role="radio" data-src="file" aria-checked="false">录音文件</button></div>') +
      '<div class="dec-src" data-pane="live">' + (secure ? '<div class="tl-actions"><button type="button" class="btn btn-primary" data-live>' + icon('i-wave') + _('开始收听</button>') +
          _('<span class="hint-text">电台音频接到电脑 / 手机的麦克风输入，或对着扬声器；收 CW 时滤波器开窄一些（500 Hz 左右）效果更好</span></div>')
        : _('<p class="tl-warn">实时收听需要用 HTTPS 打开本页（浏览器只在安全连接下允许使用麦克风）。可以先用“录音文件”。</p>')) + '</div>' +
      '<div class="dec-src" data-pane="file" hidden><div class="tl-actions"><button type="button" class="btn btn-primary" data-pick>' + icon('i-up') + _('选择录音文件</button><span class="hint-text">WAV、MP3、M4A、OGG 都可以</span><input type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac" hidden data-file></div></div>') +
      '<div class="tl-grid tl-3 cw-dec-opts">' +
        _('<label class="field tl-field"><span class="field-label">音调</span><select class="input select" data-d="hz"><option value="0">自动寻找（300–2500 Hz）</option>') +
          [500, 600, 650, 700, 750, 800].map(function (v) { return '<option value="' + v + _('">固定 ') + v + ' Hz</option>'; }).join('') + '</select></label>' +
        _('<label class="field tl-field"><span class="field-label">语种<em>另出译文</em></span><select class="input select" data-d="lang">') +
          [['auto', _('自动（按报头切换）')], ['en', _('只看英文')], ['py', _('中文拼音报文')], ['wb', _('日文和文')], ['ctc', _('四位中文电码（大陆标准电码本）')], ['ctct', _('四位中文电码（港澳台繁体电码本）')]].map(function (k) {
            var cur = store('cwLang') || 'auto'; if (cur === 'ctc' && cwBookPref() === 'tw') cur = 'ctct';
            return '<option value="' + k[0] + '"' + (cur === k[0] ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') + '</select></label>' +
        '<label class="switch cw-fix-sw"><input type="checkbox" data-d-fix' + (store('cwFix') ? ' checked' : '') + _('><span class="switch-ui"></span><span>智能校正<em class="muted">改过的词有底色</em></span></label>') +
        '<label class="switch cw-fix-sw"><input type="checkbox" data-d-prob' + (store('cwProb') ? ' checked' : '') + _('><span class="switch-ui"></span><span>概率解码<em class="muted">实验：手键节奏乱、信号弱时更准，强衰落时可能稍差</em></span></label>') +
      '</div>' +
      _('<div class="cw-meter"><span class="lsn" data-d-led data-st="idle">未开始</span><span>音调 <b data-d-hz>—</b></span><span>速度 <b data-d-wpm>—</b></span><span>信噪比 <b data-d-snr>—</b></span></div>') +
      '<div class="cw-wf-wrap" data-d-wfwrap hidden>' +
        _('<div class="wf-box cw-wf"><canvas class="dec-wf cw-wfc" data-d-wf role="img" aria-label="音频瀑布图（300–2500 Hz）：点一个信号只解那一路"></canvas>') +
          '<div class="wf-scale" aria-hidden="true">' + [500, 1000, 1500, 2000].map(function (f) { return '<span data-style="left:' + ((f - 300) / 2200 * 100).toFixed(1) + '%">' + f + '</span>'; }).join('') + '<span data-style="left:97%">Hz</span></div></div>' +
        _('<div class="cw-pick"><span class="hint-text" data-d-pickhint>点瀑布图上的信号，只解那一路</span><button type="button" class="btn btn-ghost btn-sm" data-d-auto hidden>改回自动</button>') +
          '<label class="switch"><input type="checkbox" data-d-multi' + (store('cwMulti') ? ' checked' : '') + _('><span class="switch-ui"></span><span>同时解其他信号<em>最多 3 路，点一行换成主解码</em></span></label></div>') +
      '</div>' +
      '<div class="cw-multi" data-d-multiout hidden></div>' +
      // 显示区每来一个字都整段重画（智能校正会回头改字），不能做 live 区，否则读屏会反复整段重读；
      // 新内容由下面隐藏的播报区每隔两三秒念一次“刚收完的词”
      _('<div class="cw-out mono" data-d-out tabindex="0" role="region" aria-label="解码结果"></div>') +
      _('<div class="cw-trans" data-d-trans hidden tabindex="0" role="region" aria-label="译文（拼音 / 和文 / 电码）"></div>') +
      '<p class="sr-only" data-d-say aria-live="polite"></p>' +
      _('<div class="tl-actions cw-acts"><button type="button" class="btn btn-ghost btn-sm" data-d-clear>清空</button><button type="button" class="btn btn-ghost btn-sm" data-d-copy>复制</button><span class="cw-calls" data-d-calls></span>') +
        '<label class="switch cw-say-sw"><input type="checkbox" data-d-say-on' + (store('cwSay') === false ? '' : ' checked') + _('><span class="switch-ui"></span><span>读屏播报新词</span></label></div>') +
      _('<details class="tl-note tl-fold"><summary>使用说明</summary><ul>') +
        _('<li>自动找最强的单音，跟踪 5–50 WPM；听不清的字显示为 *，结果只作参考。“DE”后面的呼号点一下就填进记录。</li>') +
        _('<li><b>智能校正</b>：只改本来就听不准的地方，改过的有底色，点一下看原文。</li>') +
        _('<li><b>语种</b>：收到 CH + = 按中文拼音转写并转成汉字，收到 DO 转成日文假名；原文不改。没有报头但很像时只提示，点了才转。</li>') +
        _('<li><b>读屏</b>：打开“读屏播报新词”，每隔两三秒念一次新收完的词。</li>') +
        _('<li>拼音词典、电码表第一次用到时下载，之后断网也能用。</li></ul></details>');
    initControls(box);
    var out = $('[data-d-out]', box), live = null;
    // 文字拼装（原文 + 智能校正后的词）在 cwview.js 里，不依赖页面，可单独测试
    // 四位电码的电码本：大陆标准电码本或中国港澳台地区通用的繁体电码本；繁体界面默认用后者，拼音转出的汉字也显示成繁体
    var uiHant = window.QSOI18n && /^zh-Hant/.test(QSOI18n.locale());
    var cwBook = cwBookPref();
    var cwMode = function (v) { return v === 'ctct' ? 'ctc' : (v || 'auto'); };
    var lang = window.QSOCWLang ? new QSOCWLang.Lang({ mode: cwMode(store('cwLang')), book: cwBook, script: uiHant ? 'hant' : 'hans' }) : null;
    var view = new QSOCWView.View(null, lang), fx = { on: !!store('cwFix') }, trans = $('[data-d-trans]', box);
    // 词典（拼音转汉字、和文常用词、四位电码表）：用到哪个才下载哪个（Service Worker 会缓存，之后断网也能用）
    var dictBusy = {}, dictFail = {};
    function loadDicts() {
      if (!lang) return;
      lang.needs().forEach(function (k) {
        if (dictBusy[k] || dictFail[k]) return;
        dictBusy[k] = true;
        fetch('/static/cw_' + k + '.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(function (t) { lang.setDict(k, t); render(); }, function (e) { dictFail[k] = true; toast(_('{0}下载失败：{1}', [{ py: _('拼音词典'), wb: _('和文词典'), ctc: _('电码表'), ctct: _('繁体电码表'), hant: _('繁体对照表') }[k], e.message]), 'err'); })
          .then(function () { dictBusy[k] = false; });
      });
    }
    $('[data-d="lang"]', box).addEventListener('change', function () {
      var v = this.value;
      if (v === 'ctc' || v === 'ctct') { cwBook = v === 'ctct' ? 'tw' : 'cn'; store('cwBook', cwBook); if (lang) lang.setBook(cwBook); }
      store('cwLang', v === 'ctct' ? 'ctc' : v);
      if (lang) lang.setMode(cwMode(v));
      render();
    });
    // 没有报头但像中文拼音 / 和文 / 电码：只提示，点了才按它显示
    trans.addEventListener('click', function (e) {
      if (!lang) return;
      if (e.target.closest('[data-d-hint-ok]')) { lang.acceptHint(); render(); return; }
      if (e.target.closest('[data-d-hint-no]')) { lang.dismissHint(); render(); }
    });
    function myCalls() {
      var S = App.settings || {}, list = [myCall()];
      (S.profiles || []).forEach(function (p) { list.push(p.call); });
      (S.operators || []).forEach(function (o) { list.push(o.call); });
      return list.filter(Boolean);
    }
    function shown() { return view.shown(fx.on); }
    $('[data-d-fix]', box).addEventListener('change', function (e) { fx.on = e.target.checked; store('cwFix', fx.on); render(); });
    $('[data-d-prob]', box).addEventListener('change', function (e) { store('cwProb', e.target.checked); if (live) live.dec.cb.prob = e.target.checked; });   // 收听中切换：从下一个词起生效
    // 只在内容真的变了时才动页面（实时收听时每 150 ms 刷一次状态，以前每次都整段重画）
    var lastOut = null, lastCalls = null;
    function render(st) {
      var oh = fx.on ? view.fixedHtml() : esc(view.text);
      if (oh !== lastOut) { lastOut = oh; out.innerHTML = oh; out.scrollTop = out.scrollHeight; }
      var hint = lang && lang.hint, hasT = !!(lang && (lang.has() || hint));
      if (trans.hidden === hasT) trans.hidden = !hasT;
      if (hasT) {
        loadDicts();
        var th = (lang.has() ? '<div class="cw-l-line">' + lang.html() + '</div>' : '') + (hint ? '<div class="cw-l-hint">' + icon('i-spark') +
          '<span>' + { py: _('这一段像是中文拼音报文（没收到 CH 报头）'), wb: _('这一段像是日文和文（没收到 DO）'), ctc: _('这一段像是四位中文电码') }[hint.kind] + '</span>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-d-hint-ok>' + { py: _('按拼音显示'), wb: _('按和文显示'), ctc: _('按电码显示') }[hint.kind] + '</button>' +
          _('<button type="button" class="btn btn-ghost btn-sm" data-d-hint-no>不是</button></div>') : '');
        if (trans.getAttribute('data-h') !== th) { trans.innerHTML = th; trans.setAttribute('data-h', th); trans.scrollTop = trans.scrollHeight; }
      }
      if (st) {
        $('[data-d-hz]', box).textContent = st.hz ? st.hz + ' Hz' : '—';
        $('[data-d-wpm]', box).textContent = st.wpm ? st.wpm + ' WPM' : '—';
        $('[data-d-snr]', box).textContent = st.snr ? Math.round(st.snr) + ' dB' : '—';
      }
      // DE 后面的呼号（没变就不重画：键盘焦点停在“记录”按钮上时不会被冲掉）
      var ch = view.calls(fx.on).map(function (c) { return '<button type="button" class="btn btn-ghost btn-sm" data-d-call="' + esc(c) + _('">记录 ') + esc(c) + '</button>'; }).join('');
      if (ch !== lastCalls) { lastCalls = ch; $('[data-d-calls]', box).innerHTML = ch; }
      sayHint();
    }
    // ---- 读屏播报：每隔约 2.5 秒把这段时间里收完的词念一遍（还没收完的词、回头改过的字都不念）
    var say = $('[data-d-say]', box), sayOn = store('cwSay') !== false, saidAt = 0, saidHint = null;
    function sayNow(t) { if (!sayOn || !t) return; say.textContent = ''; setTimeout(function () { say.textContent = t; }, 30); }
    function sayWords() {
      var t = view.text, end = Math.max(t.lastIndexOf(' '), t.lastIndexOf('\n'));
      if (saidAt > t.length) saidAt = Math.max(0, end);   // 原文被改写或截短
      if (end <= saidAt) return;
      var chunk = t.slice(saidAt, end).replace(/\s+/g, ' ').trim();
      saidAt = end;
      if (chunk) sayNow(chunk);
    }
    function sayHint() {
      var h = lang && lang.hint, k = h ? h.kind : null;
      if (k === saidHint) return;
      saidHint = k;
      if (k) sayNow(_('{0}，可以在译文区按它显示', [{ py: _('这一段像是中文拼音报文'), wb: _('这一段像是日文和文'), ctc: _('这一段像是四位中文电码') }[k]]));
    }
    var sayTimer = setInterval(function () { if (!document.body.contains(box)) { clearInterval(sayTimer); return; } if (live) sayWords(); }, 2500);
    $('[data-d-say-on]', box).addEventListener('change', function () { sayOn = this.checked; store('cwSay', sayOn); saidAt = view.text.length; });
    function makeDec() {
      var hz = +$('[data-d="hz"]', box).value || 0;
      view.fixer = window.QSOCWFix ? new QSOCWFix.Fixer({ calls: myCalls() }) : null;
      return new QSODSP.CWDecoder(CW_DEC_RATE, { hz: hz, prob: !!store('cwProb'),
        onChar: function (c, st) { view.onChar(c); render(st); },
        // 解码器改写了末尾的一段（摸清这一段的速度和间隔规律后重断开头、换人另起一行、去掉噪声冒出的字）：
        // rw.cut 是末尾被替换的字数、rw.text 是新内容；这一段之前已经校正好的词保留，这一段里的词按原文显示
        onRewrite: function (t, st, rw) { view.onRewrite(t, rw); render(st); },
        onWord: function (pk) { view.onWord(pk); } });
    }
    function stopLive() {
      if (!live) return;
      try { live.proc.disconnect(); live.src.disconnect(); live.stream.getTracks().forEach(function (t) { t.stop(); }); live.ctx.close(); } catch (e) { /* ignore */ }
      clearInterval(live.timer);
      live.dec.finish();
      live.multi.forEach(function (m) { m.dec.finish(); });
      live = null;
      $('[data-d-wfwrap]', box).hidden = true; $('[data-d-multiout]', box).hidden = true;
      var b = $('[data-live]', box); if (b) { b.innerHTML = _('{0}开始收听', [icon('i-wave')]); b.classList.remove('btn-danger'); }
      stSet($('[data-d-led]', box), 'idle', _('已停止'), true);
      Tools.cleanup = null;
    }
    $$('[data-src]', box).forEach(function (b) {
      b.addEventListener('click', function () {
        $$('[data-src]', box).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
        $$('[data-pane]', box).forEach(function (p) { p.hidden = p.getAttribute('data-pane') !== b.getAttribute('data-src'); });
        if (b.getAttribute('data-src') === 'file') stopLive();
      });
    });
    var lb = $('[data-live]', box);
    if (lb) lb.addEventListener('click', function () {
      if (live) { stopLive(); return; }
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (stream) {
        var AC = window.AudioContext || window.webkitAudioContext, actx = new AC();
        var src = actx.createMediaStreamSource(stream), proc = actx.createScriptProcessor(4096, 1, 1), rs = new QSODSP.Resampler(actx.sampleRate, CW_DEC_RATE), d = makeDec();
        var wrap = $('[data-d-wfwrap]', box); wrap.hidden = false;
        live = { ctx: actx, src: src, proc: proc, stream: stream, dec: d, wf: makeWaterfall($('[data-d-wf]', box), CW_DEC_RATE, 300, 2500, []), multi: [], scan: null, mAt: 0 };
        proc.onaudioprocess = function (ev) {
          if (!live) return;
          var y = rs.process(ev.inputBuffer.getChannelData(0));
          live.dec.push(y); live.wf.push(y);
          if (live.scan) live.scan.push(y);
          live.multi.forEach(function (m) { m.dec.push(y); });
        };
        live.timer = setInterval(function () {
          if (!live) return;
          var st = live.dec.status(), led = $('[data-d-led]', box), now = Date.now();
          if (st.on) live.lastOn = now;
          var want = live.lastOn && now - live.lastOn < 3000 ? 'live' : 'wait';
          if (led.getAttribute('data-st') !== want) stSet(led, want, want === 'live' ? _('正在接收') : _('等待信号'), true);
          render(st);
          multiTick(now);
          // 自动寻找时通带里还有别的键控信号：提示可以点瀑布图只解一路
          if (!live.dec.fixedHz) {
            var others = multiOn ? [] : live.dec.peaks(3).filter(function (p) { return !st.hz || Math.abs(p.hz - st.hz) >= 60; });
            var ph = others.length ? _('附近还有 {0} Hz 的信号，点瀑布图上的信号可以只解那一路', [others.map(function (p) { return p.hz; }).join('、')]) : _('点瀑布图上的信号，只解那一路');
            var phEl = $('[data-d-pickhint]', box); if (phEl.textContent !== ph) phEl.textContent = ph;
          }
          live.wf.setMarks([st.hz].concat(live.multi.map(function (m) { return m.hz; })).filter(Boolean));
        }, 150);
        src.connect(proc); proc.connect(actx.destination);
        lb.innerHTML = _('{0}停止收听', [icon('i-x')]); lb.classList.add('btn-danger');
        stSet($('[data-d-led]', box), 'wait', _('等待信号'), true);
        Tools.cleanup = stopLive;
      }, function (e) { stSet($('[data-d-led]', box), 'bad', _('无法使用麦克风'), true); toast(_('无法使用麦克风：{0}', [e.name === 'NotAllowedError' ? _('没有授权，请在浏览器地址栏允许麦克风') : e.message]), 'err'); });
    });
    var fileIn = $('[data-file]', box);
    $('[data-pick]', box).addEventListener('click', function () { fileIn.click(); });
    fileIn.addEventListener('change', function () {
      var f = fileIn.files[0]; fileIn.value = '';
      if (!f) return;
      if (f.size > 200 * 1024 * 1024) { toast(_('文件过大（上限 200 MB）'), 'err'); return; }
      view.clear(); saidAt = 0; render();
      out.textContent = _('正在读取 {0} …', [f.name]); lastOut = null;
      var led = $('[data-d-led]', box); stSet(led, 'wait', _('正在解码'), true);
      readFileBuffer(f).then(function (ab) { return QSODSP.decodeAudioFile(ab, CW_DEC_RATE); }).then(function (a) {
        var d = makeDec(), pos = 0;
        (function step() {
          if (!document.body.contains(box)) return;
          var t0 = Date.now();
          do { var end = Math.min(a.samples.length, pos + CW_DEC_RATE); d.push(a.samples.subarray(pos, end)); pos = end; } while (pos < a.samples.length && Date.now() - t0 < 25);
          if (pos < a.samples.length) { setTimeout(step, 0); return; }
          d.finish(); render(d.status());
          var got = view.text.trim();
          stSet(led, got ? 'ok' : 'bad', got ? _('解码完成') : _('没有解出电码'), true);
          if (!got) { lastOut = null; out.textContent = _('没有解出电码。试试把“音调”改成固定频率，或换一段信号更清楚的录音。'); }
        })();
      }).catch(function (e) { stSet(led, 'bad', _('读取失败'), true); lastOut = null; out.textContent = e.message; });
    });
    box.addEventListener('click', function (e) {
      if (e.target.closest('[data-d-clear]')) { view.clear(); saidAt = 0; render(); return; }
      if (e.target.closest('[data-d-copy]')) { copyText(shown().trim() + (lang && lang.has() ? '\n\n' + lang.text() : '')).then(function (ok) { toast(ok ? _('已复制') : _('复制失败'), ok ? 'ok' : 'err'); }); return; }
      var mk = e.target.closest('mark.cw-fix');
      if (mk) { var showRaw = mk.textContent === mk.getAttribute('data-out'); mk.textContent = mk.getAttribute(showRaw ? 'data-raw' : 'data-out'); mk.classList.toggle('raw', showRaw); return; }
      var c = e.target.closest('[data-d-call]');
      if (c) {
        var call = c.getAttribute('data-d-call');
        go('log');
        setTimeout(function () {
          var L = Log.form.elements;
          L.call.value = call; L.call.dispatchEvent(new Event('input', { bubbles: true }));
          ensureOption(L.mode, 'CW'); L.mode.value = 'CW'; L.mode.dispatchEvent(new Event('change'));
          L.call.focus();
        }, 60);
      }
    });
    $('[data-d="hz"]', box).addEventListener('change', function () { if (live) { live.dec.setHz(+this.value || 0, this.selectedOptions && this.selectedOptions[0] && this.selectedOptions[0].hasAttribute('data-wf-pick') ? 15 : 60); pickUi(+this.value || 0, false); } });
    // 瀑布图上点一个信号：只解那一路（对准点击处 ±40 Hz 内最强的频率）
    function pickUi(hz, fromWf) {
      $('[data-d-auto]', box).hidden = !hz;
      $('[data-d-pickhint]', box).textContent = hz ? _('只解 {0} Hz 这一路', [hz]) : _('点瀑布图上的信号，只解那一路');
      var sel = $('[data-d="hz"]', box);
      if (fromWf) { var op = $('option[data-wf-pick]', sel); if (!op) { op = document.createElement('option'); op.setAttribute('data-wf-pick', ''); sel.appendChild(op); } op.value = hz; op.textContent = _('瀑布图选的 {0} Hz', [hz]); sel.value = String(hz); }
      else if (!hz) sel.value = '0';
    }
    function setMain(hz) { if (!live) return; live.dec.setHz(hz, 15); pickUi(hz, !!hz); live.multi = live.multi.filter(function (m) { if (hz && Math.abs(m.hz - hz) < 50) { m.dec.finish(); return false; } return true; }); renderMulti(); }
    $('[data-d-wf]', box).addEventListener('click', function (e) { if (live) setMain(live.wf.pick(e.clientX, 40)); });
    $('[data-d-auto]', box).addEventListener('click', function () { setMain(0); });
    var multiOn = !!store('cwMulti');
    $('[data-d-multi]', box).addEventListener('change', function () {
      multiOn = this.checked; store('cwMulti', multiOn);
      if (!multiOn && live) { live.multi.forEach(function (m) { m.dec.finish(); }); live.multi = []; live.scan = null; renderMulti(); }
    });
    // 同时解其他信号：每 2 秒看通带里有哪些正在键控的信号，给主解码以外的每一路开一个解码器（最多 3 路）；安静超过 30 秒的撤掉
    function multiTick(now) {
      if (!live || !multiOn) return;
      var main = live.dec;
      if (main.fixedHz && !live.scan) live.scan = new QSODSP.CWDecoder(CW_DEC_RATE, {});   // 主解码固定了频率：另开一个只找信号、不出字的
      if (!main.fixedHz) live.scan = null;
      if (now - live.mAt >= 2000) {
        live.mAt = now;
        var mh = main.status().hz;
        (live.scan || main).peaks(5).forEach(function (pk) {
          if (live.multi.length >= 3 || (mh && Math.abs(pk.hz - mh) < 50) || live.multi.some(function (m) { return Math.abs(m.hz - pk.hz) < 50; })) return;
          var m = { hz: pk.hz, text: '', good: now };
          m.dec = new QSODSP.CWDecoder(CW_DEC_RATE, { hz: pk.hz, track: 15, onChar: function (c) { m.text = (m.text + c).slice(-300); }, onRewrite: function (t, st, rw) { m.text = rw ? m.text.slice(0, Math.max(0, m.text.length - rw.cut)) + rw.text : t.slice(-300); } });
          live.multi.push(m);
        });
        // 安静超过 30 秒的、和主解码撞在同一个信号上的（主解码改回自动后锁到了它）撤掉
        live.multi = live.multi.filter(function (m) { if (m.dec.lockQ >= 2.5) m.good = now; if (now - m.good > 30000 || (mh && Math.abs(m.hz - mh) < 50)) { m.dec.finish(); return false; } return true; });
      }
      renderMulti();
    }
    function renderMulti() {
      var o = $('[data-d-multiout]', box), ms = live ? live.multi : [];
      o.hidden = !ms.length;
      o.innerHTML = ms.map(function (m) {
        var st = m.dec.status(), t = m.text.replace(/\s+/g, ' ').trim().slice(-90);
        return '<button type="button" class="cw-mrow" data-d-mhz="' + m.hz + _('" title="点一下换成主解码"><b>') + m.hz + ' Hz</b><span>' + (st.wpm ? st.wpm + ' WPM' : '—') + '</span><span class="mono">' + esc(t || '…') + '</span></button>';
      }).join('');
    }
    $('[data-d-multiout]', box).addEventListener('click', function (e) { var b = e.target.closest('[data-d-mhz]'); if (b) setMain(+b.getAttribute('data-d-mhz')); });
  }

  // ---------------------------------------------------------------- 亚音速查
  function toolTones(box) {
    var tones = (App.settings && App.settings.ctcss) || [];
    box.innerHTML = _('<div class="tl-search"><input class="input" type="search" data-ts placeholder="搜索：88.5、023、D754…" aria-label="搜索亚音" autocomplete="off"></div><div data-r="tones"></div>') +
      _('<p class="tl-note">点按即可复制。CTCSS 为模拟亚音（单位 Hz）；DCS 为数字亚音，D023N 为正码、D023I 为反码。不少电台用序号表示亚音，但各品牌的序号顺序不同，写频时请以频率或码值为准，对照电台说明书。</p>');
    function render(f) {
      f = (f || '').trim().toUpperCase().replace(/^D/, '');
      var ct = tones.filter(function (t) { return !f || String(t.toFixed(1)).indexOf(f) >= 0; });
      var dc = DCS_CODES.filter(function (c) { return !f || c.indexOf(f.replace(/[NI]$/, '')) >= 0; });
      $('[data-r="tones"]', box).innerHTML =
        (ct.length ? _('<h3 class="sol-h">CTCSS 模拟亚音 <em>') + ct.length + _(' 个</em></h3><div class="tone-grid">') + ct.map(function (t) {
          return '<button type="button" class="tone-chip" data-copy="' + t.toFixed(1) + '"><b>' + t.toFixed(1) + '</b><span>Hz</span></button>';
        }).join('') + '</div>' : '') +
        (dc.length ? _('<h3 class="sol-h">DCS 数字亚音 <em>') + dc.length + _(' 个</em></h3><div class="tone-grid dcs">') + dc.map(function (c) {
          return '<button type="button" class="tone-chip" data-copy="D' + c + 'N"><b>' + c + '</b><span>D' + c + 'N</span></button>';
        }).join('') + '</div>' : '') +
        (!ct.length && !dc.length ? _('<p class="tl-hint">没有找到“') + esc(f) + '”。</p>' : '');
    }
    $('[data-ts]', box).addEventListener('input', debounce(function () { render(this.value); }, 100));
    render('');
  }

  // ---------------------------------------------------------------- APRS 数据包解码（本地解析，不联网）
  var APRS_EXAMPLES = [
    [_('位置（汽车）'), 'BG1ABC-9>APDW16,WIDE1-1,WIDE2-1,qAR,BG1XYZ-10:!3954.12N/11623.45E>088/036/A=000150 Mobile in Beijing'],
    ['Mic-E', 'BG1ABC-7>S32UVT,WIDE1-1,qAR,BG1XYZ-10:`(_fn"Oj/]"4-}=TM-D710 on the road'],
    [_('压缩位置'), 'BG1ABC-9>APRS,WIDE2-1:=/5L!!<*e7>7P[Compressed'],
    [_('气象'), 'BG1ABC-13>APRS,TCPIP*,qAC,T2CHINA:@092345z3954.12N/11623.45E_220/004g005t077r000p000P000h50b09900'],
    [_('遥测'), 'BG1ABC-11>APRS,TCPIP*:T#005,199,000,255,073,123,01101001'],
    [_('对象'), 'BG1ABC>APRS,WIDE2-1:;REPEATER *092345z3954.12N/11623.45Er439.460MHz T088 -500'],
    [_('消息'), 'BG1ABC-9>APRS,WIDE1-1::BG1XYZ-7 :Hello from QSO Log{12'],
    [_('第三方转发'), 'BG1XYZ-10>APRS,TCPIP*:}BG1ABC-7>APRS,TCPIP,BG1XYZ-10*:>Status via gateway']
  ];
  // APRS 惯用的 SSID 含义（WB4APR 建议，仅供参考，并非强制）
  var APRS_SSID = { 0: _('固定台（不带 SSID）'), 1: _('其他固定台 / 数字中继'), 2: _('其他 / 数字中继'), 3: _('其他 / 数字中继'), 4: _('其他 / 数字中继'),
    5: _('其他网络（D-STAR、手机 App 等）'), 6: _('特别活动、卫星'), 7: _('手台'), 8: _('船、房车、第二台车'), 9: _('车载台'), 10: _('互联网、iGate、EchoLink'),
    11: _('气球、飞机'), 12: _('APRStt / 单向追踪器'), 13: _('气象站'), 14: _('货车'), 15: _('其他') };
  // 用户自己导入的符号图集（例如 aprs.fi 使用的 OH7LZB 图集）：不随程序分发，存在这台设备的浏览器里
  var AprsSprite = { sheets: null, cache: {}, ready: false };
  function aprsSpriteLoad() {
    var saved = store('aprsSprite');
    AprsSprite.cache = {}; AprsSprite.ready = false; AprsSprite.sheets = null;
    if (!saved || !saved[0] || !saved[1] || store('aprsSpriteOff')) return Promise.resolve(false);
    return Promise.all([0, 1, 2].map(function (k) {
      return new Promise(function (ok) { if (!saved[k]) return ok(null); var im = new Image(); im.onload = function () { ok(im); }; im.onerror = function () { ok(null); }; im.src = saved[k]; });
    })).then(function (ims) { if (!ims[0] || !ims[1]) return false; AprsSprite.sheets = ims; AprsSprite.ready = true; return true; });
  }
  function aprsSprite(table, code) {
    if (!AprsSprite.ready) return null;
    var key = table + code;
    if (AprsSprite.cache[key] !== undefined) return AprsSprite.cache[key];
    var sh = AprsSprite.sheets, base = sh[table === '/' ? 0 : 1], idx = code.charCodeAt(0) - 33;
    if (idx < 0 || idx > 93) return (AprsSprite.cache[key] = null);
    var cell = base.naturalWidth / 16, cv = document.createElement('canvas'), cx = cv.getContext('2d');
    cv.width = cv.height = cell;
    cx.drawImage(base, (idx % 16) * cell, Math.floor(idx / 16) * cell, cell, cell, 0, 0, cell, cell);
    var ov = table !== '/' && table !== '\\' ? table.charCodeAt(0) - 33 : -1;
    if (ov >= 0 && sh[2]) cx.drawImage(sh[2], (ov % 16) * cell, Math.floor(ov / 16) * cell, cell, cell, 0, 0, cell, cell);
    return (AprsSprite.cache[key] = cv.toDataURL('image/png'));
  }
  function aprsSym(table, code, size) { return QSOAPRS.symbolHtml(table, code, size, aprsSprite); }

  function aprsDm(v, isLat) {
    var a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60;
    return d + '° ' + m.toFixed(3) + '′ ' + (isLat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : 'W'));
  }
  function toolAprs(box) {
    box.innerHTML =
      _('<label class="field"><span class="field-label">数据包（TNC2 格式，可一次粘贴多行）</span>') +
        '<textarea class="input mono aprs-in" rows="3" spellcheck="false" autocomplete="off" placeholder="BG1ABC-9>APRS,WIDE1-1,WIDE2-1:!3954.12N/11623.45E>Mobile"></textarea></label>' +
      _('<div class="aprs-try"><span>试试：</span>') + APRS_EXAMPLES.map(function (e, i) { return '<button type="button" class="chip" data-ex="' + i + '">' + esc(e[0]) + '</button>'; }).join('') + '</div>' +
      '<div data-r="aprs"></div>' +
      '<details class="aprs-syms aprs-gen"><summary>' + icon('i-wave') + _('生成信标</summary>') +
        _('<p class="tl-hint">填好呼号、位置和符号，生成标准的 APRS 位置报告，可以复制到 Dire Wolf、APRSdroid 或支持 APRS 的电台里当信标。</p>') +
        '<div class="tl-form aprs-gen-f">' +
          _('<label class="field"><span class="field-label">呼号</span><input class="input mono upper" data-g="call" maxlength="9" autocomplete="off" spellcheck="false" placeholder="BG1ABC-9"></label>') +
          _('<label class="field"><span class="field-label">纬度<em>度，北正南负</em></span><input class="input mono" data-g="lat" inputmode="decimal" autocomplete="off" placeholder="39.9020"></label>') +
          _('<label class="field"><span class="field-label">经度<em>度，东正西负</em></span><input class="input mono" data-g="lon" inputmode="decimal" autocomplete="off" placeholder="116.3908"></label>') +
          _('<label class="field"><span class="field-label">或网格</span><input class="input mono" data-g="grid" maxlength="8" autocomplete="off" spellcheck="false" placeholder="OM89ev"></label>') +
          _('<label class="field"><span class="field-label">符号<em>表 + 代码，如 /> 、/-、/[</em></span><input class="input mono" data-g="sym" maxlength="2" autocomplete="off" spellcheck="false" value="/-"></label>') +
          _('<label class="field"><span class="field-label">路径</span><select class="input select" data-g="path"><option value="WIDE1-1,WIDE2-1">WIDE1-1,WIDE2-1（移动台常用）</option><option value="WIDE2-1">WIDE2-1（固定台常用）</option><option value="WIDE1-1">WIDE1-1</option><option value="">不经中继</option></select></label>') +
          _('<label class="field"><span class="field-label">位置精度</span><select class="input select" data-g="amb"><option value="0">精确</option><option value="1">约 0.1′（约 180 米）</option><option value="2">约 1′（约 1.8 公里）</option><option value="3">约 10′（约 18 公里）</option><option value="4">约 1°（约 110 公里）</option></select></label>') +
          _('<label class="field"><span class="field-label">海拔<em>米，可空</em></span><input class="input mono" data-g="alt" inputmode="decimal" autocomplete="off"></label>') +
          _('<label class="field span-all"><span class="field-label">注释</span><input class="input" data-g="comment" maxlength="43" autocomplete="off" placeholder="例如 QTH、设备、联系频率"></label>') +
          _('<label class="switch span-all"><input type="checkbox" data-g="msg" checked><span class="switch-ui"></span><span>可以接收消息（报告类型 =，不勾为 !）</span></label>') +
        '</div>' +
        '<div class="btn-row"><button type="button" class="btn btn-ghost btn-sm" data-g-me>' + icon('i-pin') + _('用我的网格</button>') +
          '<button type="button" class="btn btn-ghost btn-sm" data-g-geo>' + icon('i-globe') + _('用当前位置</button></div>') +
        '<div data-r="gen"></div>' +
        _('<p class="tl-hint">发射信标需要有效的操作证和电台执照，并在当地规定的 APRS 频率上发射（国内常用 144.640 MHz，以当地无线电管理机构和频率规划为准）。APRS 数据会被公开显示在网上地图上，在意隐私时请调低位置精度。</p>') +
      '</details>' +
      '<details class="aprs-syms"><summary>' + icon('i-aprs') + _('符号图标与对照表</summary>') +
        _('<p class="tl-hint">图标默认用系统自带的 emoji 和自绘的几何图形（数字中继的星形、网关的菱形、数字圆等），不同系统的 emoji 外观略有差别。叠加字符显示在图标右下角或图形中间。点按符号可复制代码。</p>') +
        '<div class="aprs-sprite" data-sprite></div>' +
        _('<div class="tl-search"><input class="input" type="search" data-sym-q placeholder="搜索：汽车、气象、>、#…" aria-label="搜索 APRS 符号" autocomplete="off"></div>') +
        '<div data-r="syms"></div>' +
      '</details>' +
      _('<p class="tl-note">全部在浏览器里解析，不联网、不发送任何数据。支持位置（含压缩格式、位置模糊、DAO 精度扩展）、Mic-E、对象、物品、消息与确认、公告、状态、气象、遥测、原始 NMEA、第三方转发等。格式依据 APRS 协议规范 1.0.1 及 1.1/1.2 补充。</p>');
    initControls(box);
    var ta = $('.aprs-in', box), out = $('[data-r="aprs"]', box), sel = 0, list = [];
    function renderSprite() {
      var has = store('aprsSprite'), off = store('aprsSpriteOff');
      $('[data-sprite]', box).innerHTML = _('<div class="aprs-sp-h"><b>使用 aprs.fi 的符号图集（可选）</b><span class="muted">') +
        (has ? (off ? _('已导入，当前未启用') : _('已导入并启用')) : _('未导入')) + '</span></div>' +
        _('<p class="tl-hint">想要和 aprs.fi 一模一样的图标，可以自己下载 OH7LZB 的 aprs-symbols 图集（github.com/hessu/aprs-symbols 的 png 目录），选择 <code>aprs-symbols-24-0@2x.png</code>、<code>-1@2x.png</code>、<code>-2@2x.png</code> 三个文件导入（分别是主表、备用表和叠加字符，其他尺寸也可以）。图集只保存在这台设备的浏览器里，不会上传；图集的版权归其作者，QSO Log 不附带这套图片。</p>') +
        '<div class="btn-row"><label class="btn btn-ghost btn-sm">' + icon('i-up') + _('选择图集文件<input type="file" accept="image/png" multiple hidden data-sprite-file></label>') +
        (has ? '<button type="button" class="btn btn-ghost btn-sm" data-sprite-toggle>' + (off ? _('启用图集') : _('改用内置图标')) + _('</button><button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-sprite-clear>删除图集</button>') : '') + '</div>';
    }
    function renderSyms() {
      var q = ($('[data-sym-q]', box).value || '').trim().toLowerCase();
      var all = QSOAPRS.symbolList().filter(function (x) { return !q || (x.table + x.code).toLowerCase().indexOf(q) >= 0 || x.name.toLowerCase().indexOf(q) >= 0; });
      var grp = function (t, title) {
        var items = all.filter(function (x) { return x.table === t; });
        return items.length ? '<h3 class="sol-h">' + title + ' <em>' + items.length + _(' 个</em></h3><div class="aprs-sym-grid">') + items.map(function (x) {
          return '<button type="button" class="aprs-sym" data-copy="' + esc(x.table + x.code) + '">' + aprsSym(x.table, x.code, 'lg') + '<b class="mono">' + esc(x.table + x.code) + '</b><span>' + esc(x.name) + '</span></button>';
        }).join('') + '</div>' : '';
      };
      $('[data-r="syms"]', box).innerHTML = grp('/', _('主符号表（/）')) + grp('\\', _('备用符号表（\\，可叠加字符）')) +
        (all.length ? '' : _('<p class="tl-hint">没有找到“') + esc(q) + '”。</p>');
    }
    function rerenderAll() { renderSprite(); renderSyms(); render(); renderGen(); }
    var gq = function (k) { return $('[data-g="' + k + '"]', box); };
    function renderGen() {
      var outEl = $('[data-r="gen"]', box), call = gq('call').value.trim().toUpperCase(), sym = gq('sym').value;
      var lat = toolFloat(gq('lat').value), lon = toolFloat(gq('lon').value), g = gq('grid').value.trim();
      if ((lat == null || lon == null) && g) { var gb = gridBox(g); if (gb) { lat = gb.lat; lon = gb.lon; } }
      var err = !/^[A-Z0-9]{3,7}(-([0-9]|1[0-5]))?$/.test(call) ? _('呼号格式不对（如 BG1ABC 或 BG1ABC-9，SSID 0–15）')
        : lat == null || lon == null || lat < -90 || lat > 90 || lon < -180 || lon > 180 ? _('请填写有效的经纬度，或网格（如 OM89ev）')
        : !/^[\/\\0-9A-Z][!-~]$/.test(sym) ? _('符号应为 2 个字符：符号表（/ 或 \\ 或叠加字符）+ 代码') : '';
      // 内容没变就不重画：输入框失去焦点时的 change 事件若重画，会把正要点击的按钮换掉，导致点击丢失
      var put = function (h) { if (outEl._h !== h) { outEl.innerHTML = h; outEl._h = h; } };
      if (err) { put('<p class="tl-warn">' + esc(err) + '</p>'); return; }
      var alt = toolFloat(gq('alt').value);
      var o = { call: call, path: gq('path').value, lat: lat, lon: lon, table: sym[0], code: sym[1], comment: gq('comment').value.replace(/[|~]/g, '').trim(),
        messaging: gq('msg').checked, ambiguity: +gq('amb').value, altitude_m: alt };
      var line = QSOAPRS.encodePosition(o), info = line.slice(line.indexOf(':') + 1), chk = QSOAPRS.parse(line);
      var dw = 'CBEACON every=30 ' + (o.path ? 'via=' + o.path + ' ' : '') + 'info="' + info.replace(/"/g, "'") + '"';
      put(_('<div class="aprs-out"><div class="aprs-out-h"><b>数据包（TNC2）</b><button type="button" class="icon-btn" data-copy="') + esc(line) + _('" aria-label="复制数据包">') + icon('i-copy') + '</button></div><code class="mono">' + esc(line) + '</code></div>' +
        _('<div class="aprs-out"><div class="aprs-out-h"><b>Dire Wolf 配置（每 30 分钟发一次）</b><button type="button" class="icon-btn" data-copy="') + esc(dw) + _('" aria-label="复制 Dire Wolf 配置">') + icon('i-copy') + '</button></div><code class="mono">' + esc(dw) + '</code></div>' +
        '<p class="tl-hint">' + (chk.error ? _('<span class="bad-text">自检失败：') + esc(chk.error) + '</span>' :
          _('自检：') + aprsSym(o.table, o.code, 'sm') + _(' 解码得到 ') + chk.lat.toFixed(4) + '°, ' + chk.lon.toFixed(4) + '°（' + latLonToGrid(chk.lat, chk.lon, 6) + '）' +
          (o.ambiguity ? _('，位置模糊 {0} 位', [o.ambiguity]) : '') + _(' · <button type="button" class="linklike" data-g-try>放到上面解码看看</button>')) + '</p>');
    }
    box.addEventListener('input', function (e) { if (e.target.closest('.aprs-gen')) renderGen(); });
    box.addEventListener('change', function (e) { if (e.target.closest('.aprs-gen')) renderGen(); });
    $('[data-sym-q]', box).addEventListener('input', debounce(renderSyms, 120));
    box.addEventListener('change', function (e) {
      if (!e.target.matches('[data-sprite-file]')) return;
      var files = Array.prototype.slice.call(e.target.files || []);
      if (!files.length) return;
      // 按文件名里的 -0 / -1 / -2 判断主表、备用表、叠加字符；没有编号时按选择顺序
      var slots = {};
      files.forEach(function (f, i) { var m = /-([012])(@\dx)?\.png$/i.exec(f.name); slots[m ? +m[1] : i] = f; });
      if (!slots[0] || !slots[1]) { toast(_('至少需要主表（-0）和备用表（-1）两个文件'), 'err'); return; }
      Promise.all([0, 1, 2].map(function (k) {
        var f = slots[k];
        if (!f) return Promise.resolve(null);
        if (f.size > 4 * 1024 * 1024) return Promise.reject(new Error(_('{0} 太大', [f.name])));
        return new Promise(function (ok, no) {
          var fr = new FileReader();
          fr.onload = function () {
            var im = new Image();
            im.onload = function () {
              if (im.naturalWidth % 16 || im.naturalHeight * 16 !== im.naturalWidth * 6) no(new Error(_('{0} 不是 16×6 排列的符号图集', [f.name])));
              else ok(fr.result);
            };
            im.onerror = function () { no(new Error(_('{0} 不是有效的 PNG 图片', [f.name]))); };
            im.src = fr.result;
          };
          fr.onerror = function () { no(new Error(_('读取失败'))); };
          fr.readAsDataURL(f);
        });
      })).then(function (urls) {
        store('aprsSprite', urls);
        var back = store('aprsSprite');
        if (!back || back[0] !== urls[0]) { store('aprsSprite', null); toast(_('浏览器存储空间不足，换小一点的尺寸（例如 aprs-symbols-24-0.png）'), 'err'); return; }
        store('aprsSpriteOff', false);
        return aprsSpriteLoad().then(function (ok) { toast(ok ? _('已导入符号图集') : _('图集加载失败'), ok ? 'ok' : 'err'); rerenderAll(); });
      }, function (er) { toast(er.message, 'err'); });
    });
    ta.value = store('aprsInput') || APRS_EXAMPLES[0][1];
    function row(k, v) { return v === '' || v == null ? '' : '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>'; }
    function card(icn, title, body) { return body ? '<section class="aprs-card"><h4>' + icon(icn) + title + '</h4><dl>' + body + '</dl></section>' : ''; }
    function colored(r) {
      var raw = r.raw, gt = raw.indexOf('>'), colon = raw.indexOf(':');
      if (gt < 0 || colon < 0 || r.from == null) return '<span class="ap-bad">' + esc(raw) + '</span>';
      var head = raw.slice(gt + 1, colon).split(','), path = head.slice(1).map(function (p) {
        var c = /^qA/.test(p) ? 'ap-q' : (r.igate && p.replace('*', '') === r.igate ? 'ap-q' : 'ap-path');
        return '<span class="' + c + '">' + esc(p) + '</span>';
      });
      var info = raw.slice(colon + 1);
      return '<span class="ap-src">' + esc(raw.slice(0, gt)) + '</span>&gt;<span class="ap-dst">' + esc(head[0]) + '</span>' +
        (path.length ? ',' + path.join(',') : '') + ':<span class="ap-dti">' + esc(info.slice(0, 1)) + '</span><span class="ap-pay">' + esc(info.slice(1)) + '</span>';
    }
    function detail(r, nested) {
      var h = '';
      if (!nested) h += '<section class="aprs-card aprs-raw"><h4 role="heading" aria-level="3">' + icon('i-wave') + _('数据包</h4><div class="mono ap-line">') + colored(r) + '</div>' +
        _('<div class="ap-legend"><i class="ap-src">源呼号</i><i class="ap-dst">目的地址（tocall）</i><i class="ap-path">路径</i><i class="ap-q">q 标记 / iGate</i><i class="ap-dti">数据类型与内容</i></div></section>');
      if (r.error) h += '<div class="cert-warn">' + icon('i-alert') + '<span>' + esc(r.error) + '</span></div>';
      if (r.from == null) return h;
      var ssid = +(r.from.split('-')[1] || 0);
      h += card('i-tower', _('报头'),
        row(_('源呼号'), '<b class="mono ap-src">' + esc(r.from) + '</b> <span class="muted">SSID ' + ssid + (APRS_SSID[ssid] ? _(' · 常用于{0}', [esc(APRS_SSID[ssid])]) : '') + '</span>') +
        row(_('目的地址'), '<b class="mono ap-dst">' + esc(r.to) + '</b> <span class="muted">' + (r.type === 'mice' ? _('这里的 6 位字符编码了纬度和 Mic-E 消息，不是收件人') : _('标识发送的软件或设备（tocall），不是收件人{0}', [r.tocall ? '：' + esc(r.tocall) : ''])) + '</span>') +
        row(_('数据类型'), '<b class="mono ap-dti">' + esc(r.dti === '\x1c' || r.dti === '\x1d' ? 'Mic-E' : r.dti) + '</b> ' + esc(r.typeName || '') +
          (r.messaging != null ? '<span class="muted">（' + (r.messaging ? _('支持') : _('不支持')) + _('收消息') + (r.timestamp ? _('，带时间戳') : '') + '）</span>' : '')) +
        row(_('时间'), r.timestamp ? esc(r.timestamp.text) : '') +
        row(_('接收时间'), r.received ? esc(r.received) + _(' <span class="muted">（复制来源的行首时间）</span>') : '') +
        row(_('接收标记'), r.prefixTags && r.prefixTags.length ? '<span class="mono">' + esc(r.prefixTags.join(' ')) + _('</span> <span class="muted">（Dire Wolf 等软件的通道 / 电平标记）</span>') : ''));
      if (r.path && r.path.length) h += card('i-link', _('路径与来源'), r.path.map(function (p, i) {
        return row(p.q ? _('q 标记') : (r.igate === p.call ? _('iGate / 服务器') : _('第 {0}{1} 跳', [i, 1])), '<b class="mono ' + (p.q || r.igate === p.call ? 'ap-q' : 'ap-path') + '">' + esc(p.call) + (p.used ? '*' : '') + '</b> <span class="muted">' + esc(p.note) + '</span>');
      }).join(''));
      if (r.lat != null) {
        var mine = gridBox(myGrid()), pi = mine ? pathInfo(mine, r) : null;
        h += card('i-pin', _('位置'),
          row(_('纬度'), '<span class="mono">' + r.lat.toFixed(5) + '°</span> <span class="muted">' + aprsDm(r.lat, true) + '</span>') +
          row(_('经度'), '<span class="mono">' + r.lon.toFixed(5) + '°</span> <span class="muted">' + aprsDm(r.lon, false) + '</span>') +
          row(_('网格'), '<span class="mono">' + latLonToGrid(r.lat, r.lon, 6) + '</span>') +
          row(_('格式'), { uncompressed: _('非压缩'), compressed: _('压缩（Base91）'), mice: 'Mic-E', nmea: 'NMEA' }[r.format] + (r.ambiguity ? _('，位置模糊 {0} 位（只精确到约 {1}）', [r.ambiguity, ['', '0.1′', '1′', '10′', '1°'][r.ambiguity]]) : '') + (r.dao ? '，DAO ' + esc(r.dao) : '')) +
          row(_('符号'), r.symbol ? '<span class="aps-row">' + aprsSym(r.symbol.table, r.symbol.code, 'lg') + '<span><b class="mono">' + esc(r.symbol.table + r.symbol.code) + '</b> ' + esc(r.symbol.name) + (r.symbol.overlay ? _('（叠加字符 {0}）', [esc(r.symbol.overlay)]) : '') + '</span></span>' : '') +
          row(_('距离'), pi ? Math.round(pi.km) + _(' km · 方位 ') + Math.round(pi.bearing) + '°（' + compass(pi.bearing) + _('）<span class="muted">（相对我的网格 ') + esc(myGrid()) + '）</span>' : '') +
          row(_('记录'), '<button type="button" class="btn btn-ghost btn-sm" data-aprs-log="' + esc(r.from.split('-')[0]) + '|' + latLonToGrid(r.lat, r.lon, 6) + '">' + icon('i-plus') + _('用 ') + esc(r.from.split('-')[0]) + _(' 和网格 ') + latLonToGrid(r.lat, r.lon, 6) + _(' 新建记录</button>')) +
          row(_('地图'), '<a href="https://www.openstreetmap.org/?mlat=' + r.lat + '&amp;mlon=' + r.lon + '#map=13/' + r.lat + '/' + r.lon + _('" target="_blank" rel="noopener noreferrer">在 OpenStreetMap 上打开 ') + icon('i-ext') + '</a>'));
      }
      var mv = row(_('航向'), r.course != null ? r.course + '°（' + compass(r.course) + '）' : '') +
        row(_('速度'), r.speed_kmh != null ? r.speed_kmh + ' km/h <span class="muted">（' + round1(r.speed_kn) + _(' 节）</span>') : '') +
        row(_('海拔'), r.altitude_m != null ? _('{0} 米{1}', [Math.round(r.altitude_m), r.altitude_ft != null ? ' <span class="muted">' + _('（{0} 英尺）', [r.altitude_ft]) + '</span>' : '']) : '') +
        row(_('作用范围'), r.range_km != null ? r.range_km + ' km' : '') +
        row('PHG', r.phg ? _('功率 ') + r.phg.power_w + _(' W · 天线高 ') + r.phg.height_m + _(' 米 · 增益 ') + r.phg.gain_dbi + ' dBi · ' + r.phg.dir : '');
      h += card('i-gauge', _('运动与电台'), mv);
      if (r.mice) h += card('i-tower', 'Mic-E', row(_('状态消息'), esc(r.mice.message)) + row(_('设备'), esc(r.mice.device || '')) + row(_('数据'), r.mice.current ? _('当前 GPS 数据') : _('旧数据')));
      if (r.weather) {
        var w = r.weather;
        h += card('i-sun', _('气象'), row(_('风'), (w.wind_dir != null ? w.wind_dir + '°（' + compass(w.wind_dir) + '） ' : '') + (w.wind_kmh != null ? w.wind_kmh + ' km/h' : '')) +
          row(_('阵风'), w.gust_kmh != null ? w.gust_kmh + ' km/h' : '') + row(_('温度'), w.temp_c != null ? w.temp_c + ' °C' : '') +
          row(_('湿度'), w.humidity != null ? w.humidity + '%' : '') + row(_('气压'), w.pressure_hpa != null ? w.pressure_hpa + ' hPa' : '') +
          row(_('雨量'), [w.rain_1h_mm != null ? _('1 小时 {0} mm', [w.rain_1h_mm]) : '', w.rain_24h_mm != null ? _('24 小时 {0} mm', [w.rain_24h_mm]) : '', w.rain_midnight_mm != null ? _('零点以来 {0} mm', [w.rain_midnight_mm]) : ''].filter(Boolean).join(' · ')) +
          row(_('光照'), w.lum_wm2 != null ? w.lum_wm2 + ' W/m²' : '') + row(_('积雪'), w.snow_cm != null ? w.snow_cm + ' cm' : ''));
      }
      if (r.telemetry) h += card('i-chart', _('遥测'), row(_('序号'), esc(r.telemetry.seq)) + r.telemetry.analog.map(function (v, i) { return row(_('模拟量 {0}{1}', [i, 1]), v == null ? '' : String(v)); }).join('') +
        row(_('开关量'), r.telemetry.bits ? '<span class="mono">' + esc(r.telemetry.bits) + '</span>' : '') + row(_('附注'), esc(r.telemetry.comment)));
      if (r.object) h += card('i-flag', r.type === 'item' ? _('物品') : _('对象'), row(_('名称'), '<b>' + esc(r.object.name) + '</b>') + row(_('状态'), r.object.live ? _('有效') : _('已删除')));
      if (r.message) h += card('i-book', r.type === 'bulletin' ? _('公告') : _('消息'), row(_('收件人'), '<b class="mono">' + esc(r.message.to) + '</b>') + row(_('类型'), esc(r.message.kind || '')) +
        row(_('内容'), esc(r.message.text)) + row(_('消息编号'), esc(r.message.id || r.message.ref || '')));
      if (r.capabilities) h += card('i-tower', _('站点能力'), row(_('能力'), esc(r.capabilities.join('、'))));
      if (r.query != null) h += card('i-search', _('查询'), row(_('内容'), '<span class="mono">' + esc(r.query) + '</span>'));
      var extra = row(_('注释'), esc(r.comment || '')) + row(_('状态'), esc(r.status || '')) + row('NMEA', esc(r.nmea || '')) + row(_('前缀'), esc(r.prefix || '')) +
        (r.warnings.length ? row(_('提示'), esc(r.warnings.join('；'))) : '');
      h += card('i-edit', _('注释与其他'), extra);
      if (r.inner) h += '<section class="aprs-card aprs-inner"><h4>' + icon('i-link') + _('内层数据包（由 ') + esc(r.from) + _(' 代为转发）</h4><div class="mono ap-line">') + colored(r.inner) + '</div>' + detail(r.inner, true) + '</section>';
      return h;
    }
    function round1(v) { return Math.round(v * 10) / 10; }
    function render() {
      store('aprsInput', ta.value.slice(0, 20000));
      list = QSOAPRS.parseLines(ta.value);
      if (!list.length) { out.innerHTML = _('<p class="tl-hint">粘贴一行 APRS 数据包，例如从 aprs.fi 的原始数据、APRS-IS、Dire Wolf 的输出里复制。</p>'); return; }
      if (sel >= list.length) sel = 0;
      var many = list.length > 1 ? _('<div class="tl-table-wrap aprs-list" tabindex="0" role="region" aria-label="数据包列表"><table class="tl-table"><thead><tr><th>#</th><th></th><th>呼号</th><th>类型</th><th>位置</th><th>内容</th></tr></thead><tbody>') +
        list.slice(0, 500).map(function (r, i) {
          var pt = QSOAPRS.toPoint(r), w = r.weather;
          var wsum = w ? [w.temp_c != null ? w.temp_c + ' °C' : '', w.wind_dir != null || w.wind_kmh != null ? _('风 {0}{1}', [w.wind_dir != null ? w.wind_dir + '° ' : '', w.wind_kmh != null ? w.wind_kmh + ' km/h' : '']) : '', w.humidity != null ? _('湿度 {0}%', [w.humidity]) : ''].filter(Boolean).join(' · ') : '';
          var sy = (r.inner && r.inner.symbol) || r.symbol;
          return '<tr data-i="' + i + '"' + (i === sel ? ' class="on"' : '') + '><td>' + (i + 1) + '</td><td class="aps-cell">' + (sy ? aprsSym(sy.table, sy.code, 'sm') : '') + '</td><td class="mono">' + esc(r.from || '—') + '</td><td>' + esc(r.error ? '⚠ ' + (r.typeName || _('无法解析')) : r.typeName || '') + '</td>' +
            '<td class="mono">' + (pt ? latLonToGrid(pt.lat, pt.lon, 6) : '') + '</td><td class="note">' + esc(wsum || (pt && pt.comment) || (r.message && r.message.text) || r.comment || r.status || '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' + (list.length > 500 ? _('<p class="tl-hint">只列出前 500 行。</p>') : '') : '';
      out.innerHTML = many + detail(list[sel], false);
    }
    ta.addEventListener('input', debounce(function () { sel = 0; render(); }, 150));
    box.addEventListener('click', function (e) {
      var ex = e.target.closest('[data-ex]');
      if (ex) { ta.value = APRS_EXAMPLES[+ex.getAttribute('data-ex')][1]; sel = 0; render(); return; }
      var lg = e.target.closest('[data-aprs-log]');
      if (lg) {
        var parts = lg.getAttribute('data-aprs-log').split('|'), f = Log.form;
        if (f) {
          f.elements.call.value = parts[0]; f.elements.call.dispatchEvent(new Event('input', { bubbles: true }));
          if (f.elements.grid) f.elements.grid.value = parts[1];
          go('log'); toast(_('已填入呼号 {0} 和网格 {1}，请补全其他内容', [parts[0], parts[1]]));
        }
        return;
      }
      if (e.target.closest('[data-g-me]')) { var mg = myGrid(); if (!mg) { toast(_('还没有设置固定台网格（设置 → 常用地址）'), 'err'); return; } gq('grid').value = mg; gq('lat').value = ''; gq('lon').value = ''; renderGen(); return; }
      if (e.target.closest('[data-g-geo]')) {
        if (!navigator.geolocation) { toast(_('这个浏览器不支持定位'), 'err'); return; }
        navigator.geolocation.getCurrentPosition(function (pos) { gq('lat').value = pos.coords.latitude.toFixed(5); gq('lon').value = pos.coords.longitude.toFixed(5); gq('grid').value = ''; renderGen(); },
          function () { toast(_('定位失败：需要用 HTTPS 打开并允许定位'), 'err'); }, { timeout: 10000 });
        return;
      }
      if (e.target.closest('[data-g-try]')) { var ln = $('.aprs-gen code', box); if (ln) { ta.value = ln.textContent; sel = 0; render(); scrollIntoViewSoft(ta, 'center', true); } return; }
      if (e.target.closest('[data-sprite-toggle]')) { store('aprsSpriteOff', !store('aprsSpriteOff')); aprsSpriteLoad().then(rerenderAll); return; }
      if (e.target.closest('[data-sprite-clear]')) { store('aprsSprite', null); store('aprsSpriteOff', false); aprsSpriteLoad().then(rerenderAll); toast(_('已删除图集')); return; }
      var tr = e.target.closest('.aprs-list tr[data-i]');
      if (tr) { sel = +tr.getAttribute('data-i'); render(); }
    });
    var me = (App.settings && App.settings.me) || {};
    gq('call').value = me.call ? me.call + '-9' : '';
    var mg0 = myGrid(); if (mg0) gq('grid').value = mg0;
    render(); renderSprite(); renderSyms(); renderGen();
    aprsSpriteLoad().then(function (ok) { if (ok) rerenderAll(); });
  }

  var TOOL_FN = { grid: toolGrid, antenna: toolAntenna, swr: toolSwr, link: toolLink, bands: toolBands, gray: toolGray, solar: toolSolar, tones: toolTones, q: toolQ, sstv: toolSstv, sstvtx: toolSstvTx, cw: toolCw, cwpractice: toolCwPractice, cwdec: toolCwDec, fax: toolFax, apt: toolApt, aprs: toolAprs, gallery: toolGallery };
  function toolMatch(t, q) {
    if (!q) return true;
    var hay = (t.name + ' ' + t.desc + ' ' + t.kw + ' ' + t.id).toLowerCase();
    return q.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
  }
  // 工具列表：分组显示，可按名称、说明或关键词筛选；每个工具有独立地址 #tools/<id>
  function renderToolNav(cur) {
    var q = ($('#tool-search') ? $('#tool-search').value : '').trim().toLowerCase();
    var html = TOOL_GROUPS.map(function (g) {
      var items = TOOLS.filter(function (t) { return t.g === g[0] && toolMatch(t, q); });
      if (!items.length) return '';
      return '<div class="tool-group" role="group" aria-label="' + g[1] + '"><p class="tool-gh" aria-hidden="true">' + g[1] + '</p>' + items.map(function (t) {
        return '<a class="tool-item" href="#tools/' + t.id + '" data-tool="' + t.id + '"' + (t.id === cur ? ' aria-current="page"' : '') + '>' + icon(t.icon) +
          '<span><b>' + t.name + '</b><em>' + t.desc + '</em></span></a>';
      }).join('') + '</div>';
    }).join('');
    $('#tool-nav').innerHTML = html || _('<p class="tool-none">没有找到匹配的工具</p>');
  }
  function renderTools() {
    var cur = store('tool') || 'grid';
    if (!TOOL_FN[cur]) cur = 'grid';
    if (location.hash !== '#tools/' + cur && history.replaceState) history.replaceState(null, '', '#tools/' + cur);
    renderToolNav(cur);
    var t = TOOLS.filter(function (x) { return x.id === cur; })[0];
    clearInterval(Tools.timer);
    if (Tools.cleanup) { Tools.cleanup(); Tools.cleanup = null; }
    var panel = $('#tool-panel');
    // 换工具时先撑住原来的高度：否则清空的一瞬间页面变短，浏览器把滚动位置压到顶部，看起来就是“跳一下”
    panel.style.minHeight = panel.offsetHeight ? panel.offsetHeight + 'px' : '';
    panel.innerHTML = '<header class="tool-head"><h2>' + t.name + '</h2><p>' + t.desc + '</p></header><div class="tool-body"></div>';
    panel.setAttribute('aria-label', t.name);
    TOOL_FN[cur]($('.tool-body', panel));
    requestAnimationFrame(function () { panel.style.minHeight = ''; });
    var nav = $('#tool-nav'), sel = $('#tool-nav [data-tool="' + cur + '"]');
    if (Tools.focusId) {   // 从列表切换工具后，焦点留在列表里刚选的那一项（不让页面跟着滚）
      var f = $('#tool-nav [data-tool="' + Tools.focusId + '"]'); Tools.focusId = null;
      if (f) f.focus({ preventScroll: true });
    }
    // 手机上工具列表是一排横向标签：只在这一排里横向滚动，把选中的移到可见处
    if (sel && nav.scrollWidth > nav.clientWidth + 4) {
      var left = sel.offsetLeft - nav.offsetLeft, right = left + sel.offsetWidth;
      if (left < nav.scrollLeft || right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = Math.max(0, left - 16);
    }
    if (Tools.scrollPanel) {
      // 手机：工具内容的开头已经在屏幕上就不动；不在才直接定位到顶栏下方（不做滑动动画）
      Tools.scrollPanel = false;
      var top = panel.getBoundingClientRect().top, bar = $('.topbar'), barH = bar && bar.offsetHeight ? bar.offsetHeight : 0;
      if (top < barH || top > window.innerHeight * 0.6) window.scrollTo(0, window.pageYOffset + top - barH - 8);
    }
  }
  function openTool(id, fromNav) {
    if (!TOOL_FN[id]) return;
    store('tool', id);
    if (fromNav) { Tools.focusId = id; Tools.scrollPanel = window.matchMedia('(max-width: 720px)').matches; }
    if (location.hash === '#tools/' + id) renderTools(); else location.hash = 'tools/' + id;
  }
  function initTools() {
    $('#tool-nav').addEventListener('click', function (e) {
      var b = e.target.closest('[data-tool]');
      if (!b || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;   // 允许在新标签页打开
      e.preventDefault();
      openTool(b.getAttribute('data-tool'), true);
    });
    $('#tool-nav').addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var items = $$('[data-tool]', this), i = items.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      var n = items[(i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length];
      openTool(n.getAttribute('data-tool'), true);
    });
    var search = $('#tool-search');
    search.addEventListener('input', function () { renderToolNav(store('tool') || 'grid'); });
    search.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); var first = $('#tool-nav [data-tool]'); if (first) openTool(first.getAttribute('data-tool'), true); }
      if (e.key === 'Escape' && search.value) { e.preventDefault(); search.value = ''; renderToolNav(store('tool') || 'grid'); }
    });
  }

  // ================================================================== 统一的“监听 / 等待信号”状态
  // 状态：idle 未开始（灰）、wait 等待信号 / 处理中（橙色、缓慢呼吸）、live 收到信号正在接收（绿色、呼吸）、ok 完成（绿）、bad 出错（红）
  function stSet(el, st, html, isText) { if (!el) return; el.setAttribute('data-st', st); if (isText) el.textContent = html; else el.innerHTML = html; }
  function lsn(st, html) { return '<span class="lsn" data-st="' + st + '">' + html + '</span>'; }

  // ================================================================== 图像解码与图片库
  var Img = { session: [] };
  function nowUtcInput() { var u = utcParts(); return u.date + ' ' + u.time.slice(0, 5); }

  // 保存表单：解码结果或导入的图片都用它
  function saveFormHtml(def) {
    return '<form class="img-save" novalidate>' +
      '<div class="tl-grid tl-4">' +
        _('<label class="field tl-field"><span class="field-label">标题</span><input class="input" name="title" maxlength="80" value="') + esc(def.title || '') + '"></label>' +
        _('<label class="field tl-field"><span class="field-label">对方呼号</span><input class="input mono upper" name="call" maxlength="20" autocapitalize="characters" spellcheck="false" value="') + esc(def.call || '') + '"></label>' +
        _('<label class="field tl-field"><span class="field-label">频率</span><input class="input mono" name="freq" inputmode="decimal" maxlength="12" placeholder="MHz" value="') + esc(def.freq || '') + '"></label>' +
        _('<label class="field tl-field"><span class="field-label">时间（UTC）</span><input class="input mono" name="ts" maxlength="16" placeholder="YYYY-MM-DD HH:MM" value="') + esc(def.ts || nowUtcInput()) + '"></label>' +
      '</div>' +
      '<div class="tl-grid">' +
        _('<label class="field tl-field"><span class="field-label">关联通联记录</span><select class="input select" name="qso_id"><option value="">不关联</option></select></label>') +
        _('<label class="field tl-field"><span class="field-label">备注</span><input class="input" name="note" maxlength="500" value="') + esc(def.note || '') + '"></label>' +
      '</div><p class="form-error" role="alert"></p>' +
      '<div class="tl-actions"><button type="submit" class="btn btn-primary btn-sm">' + icon('i-check') + (def.id ? _('保存修改') : _('保存到图片库')) + '</button>' + (def.extra || '') + '</div></form>';
  }
  // 按呼号列出可关联的通联记录
  function fillQsoOptions(form, selected) {
    var sel = form.elements.qso_id, call = normCall(form.elements.call.value);
    var p = call.length >= 3 ? api('GET', '/api/qso?limit=30&q=' + encodeURIComponent(call)) : api('GET', '/api/qso?limit=15');
    return p.then(function (r) {
      var items = r.items.slice();
      if (selected && !items.some(function (q) { return q.id === selected; })) items.unshift({ id: selected, call: '#' + selected, ts: '', band: '', mode: '' });
      sel.innerHTML = _('<option value="">不关联</option>') + items.map(function (q) {
        return '<option value="' + q.id + '"' + (q.id === selected ? ' selected' : '') + '>' + esc([q.ts.slice(0, 16), q.call, q.band, q.mode].filter(Boolean).join(' · ')) + '</option>';
      }).join('');
      sel.value = selected ? String(selected) : '';
      sel.dispatchEvent(new Event('change'));
    }).catch(function () {});
  }
  function readSaveForm(form) {
    var e = form.elements;
    return { title: e.title.value.trim(), call: normCall(e.call.value), freq: e.freq.value.trim(), ts: e.ts.value.trim(), qso_id: e.qso_id.value, note: e.note.value.trim() };
  }
  function wireSaveForm(form, onSubmit, selected) {
    initControls(form);
    fillQsoOptions(form, selected);
    form.elements.call.addEventListener('change', function () { fillQsoOptions(form, +form.elements.qso_id.value || null); });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var err = $('.form-error', form); clearFieldErrors(form); err.textContent = '';
      var data = readSaveForm(form);
      if (data.ts && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(data.ts)) { markFieldError(form, form.elements.ts, _('时间格式应为 YYYY-MM-DD HH:MM（UTC）')); return; }
      onSubmit(data).catch(function (e2) { err.textContent = e2.message; });
    });
  }
  function canvasBlob(canvas) { return new Promise(function (res) { canvas.toBlob(res, 'image/png'); }); }
  function uploadImage(blob, meta) {
    var qs = Object.keys(meta).filter(function (k) { return meta[k] !== '' && meta[k] != null; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(meta[k]); }).join('&');
    return api('POST', '/api/images?' + qs, blob, true);
  }
  function downloadCanvas(canvas, name) {
    canvas.toBlob(function (b) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name;
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }, 'image/png');
  }
  // ---------------------------------------------------------------- 放大查看图片（SSTV、传真、云图、图片库）
  // src：画布（接收中可以跟着刷新）或图片地址。滚轮 / 双指缩放、拖动平移、双击在“适应”和 2 倍之间切换；
  // 键盘：+ / - 缩放、0 适应、1 原始大小、方向键平移、Esc 关闭
  function openImageViewer(o) {
    var prevFocus = document.activeElement, crisp = !!o.crisp, live = !!o.live;
    var wrap = document.createElement('div');
    wrap.className = 'iv'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', _('放大查看：{0}', [o.title || _('图片')]));
    wrap.innerHTML = '<div class="iv-bar"><b class="iv-title">' + esc(o.title || '') + '</b><span class="iv-sub" data-iv-sub></span>' +
      _('<div class="iv-tools"><button type="button" class="iv-btn" data-iv="out" aria-label="缩小" title="缩小（-）">') + icon('i-minus') + '</button>' +
      _('<button type="button" class="iv-btn iv-pct" data-iv="fit" title="适应窗口（0）"><span data-iv-pct>适应</span></button>') +
      _('<button type="button" class="iv-btn" data-iv="in" aria-label="放大" title="放大（+）">') + icon('i-plus') + '</button>' +
      _('<button type="button" class="iv-btn iv-txt" data-iv="one" title="原始大小，一个像素对一个像素（1）">1:1</button>') +
      '<button type="button" class="iv-btn iv-txt" data-iv="crisp" aria-pressed="' + crisp + _('" title="原始像素：放大时不做平滑，看得清每个像素">像素</button>') +
      _('<button type="button" class="iv-btn" data-iv="close" aria-label="关闭" title="关闭（Esc）">') + icon('i-x') + '</button></div></div>' +
      '<div class="iv-stage" data-iv-stage><canvas class="iv-img" data-iv-img></canvas></div>' +
      _('<p class="iv-hint">滚轮或双指缩放 · 拖动平移 · 双击放大 / 还原</p>');
    document.body.appendChild(wrap); document.body.classList.add('iv-open');
    var stage = $('[data-iv-stage]', wrap), cv = $('[data-iv-img]', wrap), cx = cv.getContext('2d'), W = 0, H = 0, s = 1, tx = 0, ty = 0, fitS = 1, timer = 0;
    function copy() {
      if (o.canvas) { var c = o.canvas; if (cv.width !== c.width || cv.height !== c.height) { cv.width = c.width; cv.height = c.height; } cx.drawImage(c, 0, 0); }
      var nw = cv.width, nh = cv.height; if (nw !== W || nh !== H) { W = nw; H = nh; fit(); }
    }
    function sub() { $('[data-iv-sub]', wrap).textContent = W + ' × ' + H + (o.sub ? ' · ' + o.sub() : ''); }
    function apply() {
      // 平移不让图完全移出画面
      var sw = stage.clientWidth, sh = stage.clientHeight, iw = W * s, ih = H * s;
      tx = iw <= sw ? (sw - iw) / 2 : Math.min(0, Math.max(sw - iw, tx));
      ty = ih <= sh ? (sh - ih) / 2 : Math.min(0, Math.max(sh - ih, ty));
      cv.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
      cv.classList.toggle('crisp', crisp || s >= 3);
      $('[data-iv-pct]', wrap).textContent = Math.abs(s - fitS) < 1e-3 ? _('适应') : Math.round(s * 100) + '%';
    }
    function fit() { var sw = stage.clientWidth, sh = stage.clientHeight; fitS = W && H ? Math.min(sw / W, sh / H) * 0.98 : 1; s = fitS; tx = 0; ty = 0; apply(); sub(); }
    function zoomAt(ns, px, py) {   // 以画面上的 (px, py) 为中心缩放
      ns = Math.max(Math.min(fitS, 1) * 0.5, Math.min(32, ns));
      if (px == null) { px = stage.clientWidth / 2; py = stage.clientHeight / 2; }
      tx = px - (px - tx) * ns / s; ty = py - (py - ty) * ns / s; s = ns; apply();
    }
    function close() {
      clearInterval(timer); document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onResize);
      wrap.remove(); document.body.classList.remove('iv-open');
      if (prevFocus && prevFocus.focus) prevFocus.focus();
    }
    function onResize() { var keep = Math.abs(s - fitS) < 1e-3; if (keep) fit(); else apply(); }
    function onKey(e) {
      var k = e.key, step = 60;
      if (k === 'Escape') { e.preventDefault(); close(); }
      else if (k === '+' || k === '=') { e.preventDefault(); zoomAt(s * 1.25); }
      else if (k === '-' || k === '_') { e.preventDefault(); zoomAt(s / 1.25); }
      else if (k === '0') { e.preventDefault(); fit(); }
      else if (k === '1') { e.preventDefault(); zoomAt(1); }
      else if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
        e.preventDefault(); if (k === 'ArrowLeft') tx += step; if (k === 'ArrowRight') tx -= step; if (k === 'ArrowUp') ty += step; if (k === 'ArrowDown') ty -= step; apply();
      } else if (k === 'Tab') {   // 焦点留在查看器里
        var fs = $$('button', wrap), i = fs.indexOf(document.activeElement);
        e.preventDefault(); fs[(i + (e.shiftKey ? fs.length - 1 : 1)) % fs.length].focus();
      }
    }
    document.addEventListener('keydown', onKey, true); window.addEventListener('resize', onResize);
    $('.iv-tools', wrap).addEventListener('click', function (e) {
      var b = e.target.closest('[data-iv]'); if (!b) return;
      var a = b.getAttribute('data-iv');
      if (a === 'close') close(); else if (a === 'fit') fit(); else if (a === 'one') zoomAt(1);
      else if (a === 'in') zoomAt(s * 1.5); else if (a === 'out') zoomAt(s / 1.5);
      else if (a === 'crisp') { crisp = !crisp; b.setAttribute('aria-pressed', String(crisp)); apply(); }
    });
    // 鼠标滚轮：以光标为中心缩放（触控板的双指缩放也走这里，带 ctrlKey）
    stage.addEventListener('wheel', function (e) {
      e.preventDefault();
      var r = stage.getBoundingClientRect(), d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(s * Math.pow(1.0015, -d * (e.ctrlKey ? 4 : 1)), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    // 拖动平移、双指缩放（Pointer Events）
    var pts = {}, last = null, pinch = null, tapAt = 0;
    stage.addEventListener('pointerdown', function (e) {
      stage.setPointerCapture(e.pointerId); pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pts);
      if (ids.length === 2) { var a = pts[ids[0]], b = pts[ids[1]]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: s }; last = null; }
      else { last = { x: e.clientX, y: e.clientY };
        var now = Date.now(), r = stage.getBoundingClientRect();
        if (now - tapAt < 300) { if (s > fitS * 1.5) fit(); else zoomAt(fitS * 2.5, e.clientX - r.left, e.clientY - r.top); tapAt = 0; } else tapAt = now;
      }
    });
    stage.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pts), r = stage.getBoundingClientRect();
      if (ids.length === 2 && pinch) { var a = pts[ids[0]], b = pts[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y); zoomAt(pinch.s * d / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top); }
      else if (last) { tx += e.clientX - last.x; ty += e.clientY - last.y; last = { x: e.clientX, y: e.clientY }; apply(); stage.classList.add('dragging'); }
    });
    function up(e) { delete pts[e.pointerId]; if (Object.keys(pts).length < 2) pinch = null; if (!Object.keys(pts).length) { last = null; stage.classList.remove('dragging'); } }
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    if (o.src) { var im = new Image(); im.onload = function () { cv.width = im.naturalWidth; cv.height = im.naturalHeight; cx.drawImage(im, 0, 0); copy(); }; im.src = o.src; }
    else copy();
    if (live) timer = setInterval(function () { if (!document.body.contains(wrap)) { clearInterval(timer); return; } copy(); sub(); }, 250);   // 接收中：跟着刷新
    $('[data-iv="close"]', wrap).focus();
    return { close: close };
  }
  function drawRGBA(canvas, w, h, data, denoise, clean) {
    canvas.width = w; canvas.height = h;
    var px = denoise ? (clean || QSODSP.cleanImage(data, w, h, 1)) : data;   // 自适应：干净的图几乎不动，雪花、彩色波纹压下去；后台线程已算好时直接用
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
  }

  // ---------------------------------------------------------------- SSTV
  var SSTV_RATE = 12000;
  // SSTV 解码放进后台线程（Web Worker）：页面只管声音输入、瀑布图和画图，解码、反射消除、降噪不再卡界面。
  // 不支持 Worker 或后台线程出错时，退回页面里解码（与以前相同）。
  // ui：onStart(mode)、onLine({ mode, n, y0, rows, data, off })、onDone(r)、onFskId(call)、onError(msg)、onAck(已处理采样数)、onLite(级别)
  // 设备跟不上实时（积压超过 3 秒 / 8 秒）时自动减负：先关掉反射消除，再只留一路解调。
  function sstvRunner(opts, ui) {
    var posted = 0, acked = 0, lite = 0, doneCb = null, w = null, local = null, ready = false, queue = [];
    function startLocal() {
      var dec = new QSODSP.SSTVDecoder(SSTV_RATE, {
        file: opts.file, mode: opts.mode,
        onStart: function (m) { ui.onStart(m); },
        onLine: function (d, n) {
          var m = d.mode, r = QSODSP.sstvRows(m, n);
          ui.onLine({ mode: m, n: n, y0: r[0], rows: r[1] - r[0] + 1, data: d.img.slice(r[0] * m.w * 4, (r[1] + 1) * m.w * 4), off: d.off });
        },
        onDone: function (r) { ui.onDone(r); },
        onFskId: function (c) { if (ui.onFskId) ui.onFskId(c); },
        onDigital: function (r) { if (ui.onDigital) ui.onDigital(r); },
        onError: function (msg) { if (ui.onError) ui.onError(msg); }
      });
      return dec;
    }
    if (window.Worker && !sstvRunner.broken) {
      try {
        w = new Worker('/static/dspworker.js');
        var mode = null;
        // 后台线程回“ready”之前先把声音攒着；回的是旧版脚本（离线缓存里新旧不配）就改在页面里解码，攒着的一起补上
        var toLocal = function () {
          sstvRunner.broken = true;
          try { w.terminate(); } catch (x) { /* ignore */ }
          w = null; local = startLocal();
          queue.forEach(function (c) { local.push(c); }); acked = posted; queue = [];
          if (doneCb) { var cb = doneCb; doneCb = null; local.finish(); cb(); }
        };
        w.onmessage = function (e) {
          var m = e.data;
          if (!m.sstv) { if (m.error) toLocal(); return; }
          if (m.sstv === 'ready') { ready = true; queue.forEach(function (c) { w.postMessage({ sstv: 'push', samples: c }, [c.buffer]); }); queue = []; if (doneCb) w.postMessage({ sstv: 'finish' }); }
          else if (m.sstv === 'start') { mode = QSODSP.MODES[m.vis]; ui.onStart(mode); }
          else if (m.sstv === 'line' && mode) ui.onLine({ mode: mode, n: m.n, y0: m.y0, rows: m.rows, data: m.data, off: m.off });
          else if (m.sstv === 'done') { var r = m.r; r.mode = QSODSP.MODES[r.vis]; ui.onDone(r); }
          else if (m.sstv === 'fsk') { if (ui.onFskId) ui.onFskId(m.call); }
          else if (m.sstv === 'digital') { if (ui.onDigital) ui.onDigital(m.r); }
          else if (m.sstv === 'error') { if (ui.onError) ui.onError(m.src ? _(m.src[0], m.src[1]) : _(m.msg)); }
          else if (m.sstv === 'ack') { acked = m.n; if (ui.onAck) ui.onAck(acked); }
          else if (m.sstv === 'finished') { acked = m.n; if (doneCb) { var cb = doneCb; doneCb = null; cb(); } try { w.terminate(); } catch (x) { /* ignore */ } w = null; }
        };
        w.onerror = function (e) {
          // 后台线程出错：以后都在页面里解码（还没交出去的声音接着解；已交出去的那一段丢掉）
          if (e && e.preventDefault) e.preventDefault();
          toLocal();
        };
        w.postMessage({ sstv: 'init', rate: SSTV_RATE, opts: { file: opts.file, mode: opts.mode } });
      } catch (e) { sstvRunner.broken = true; w = null; }
    }
    if (!w) local = startLocal();
    return {
      worker: !!w,
      push: function (x) {
        if (local) { local.push(x); posted = acked = posted + x.length; if (ui.onAck) ui.onAck(acked); return; }
        if (!w) return;
        var c = new Float32Array(x); posted += c.length;
        if (!ready) { queue.push(c); return; }
        w.postMessage({ sstv: 'push', samples: c }, [c.buffer]);
        if (!opts.file) {
          var lag = (posted - acked) / SSTV_RATE, want = lag > 8 ? 2 : lag > 3 ? 1 : 0;
          if (want > lite) { lite = want; w.postMessage({ sstv: 'lite', level: lite }); if (ui.onLite) ui.onLite(lite); }
        }
      },
      lag: function () { return (posted - acked) / SSTV_RATE; },
      finish: function (cb) {
        if (local) { local.finish(); if (cb) cb(); return; }
        if (!w) { if (cb) cb(); return; }
        doneCb = cb || function () {};
        if (ready) w.postMessage({ sstv: 'finish' });
      },
      // 立即停掉（离开页面时），不再等结果
      kill: function () { if (w) { try { w.terminate(); } catch (x) { /* ignore */ } w = null; } local = null; }
    };
  }
  // 直接取另一个标签页（或整个屏幕）的声音：在同一台电脑上放视频时，不经过扬声器和麦克风，没有回声、房间噪声和扬声器音色
  function canTabAudio() { return !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent); }
  function getTabAudio() {
    return navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, systemAudio: 'include', selfBrowserSurface: 'exclude' }).then(function (st) {
      st.getVideoTracks().forEach(function (t) { t.stop(); });
      if (!st.getAudioTracks().length) throw new Error(_('没有取到声音：选择标签页时请勾选“同时分享标签页音频”'));
      return new MediaStream(st.getAudioTracks());
    });
  }
  // 瀑布图：按屏幕实际像素画（高分屏不糊）；加汉宁窗（频率分得清）；按分贝显示并自动定上下限（信号强弱都看得清）；
  // 颜色从黑到紫、橙、黄白，亮的就是有信号；关键频率画细竖线
  function makeWaterfall(cv, rate, lo, hi, marks) {
    var ctx = cv.getContext('2d'), N = 512, win = new Float32Array(N), floor = null, top = null, tab = null, W = 0, H = 0, dpr = 1, avg = null;
    for (var i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
    var stops = [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]];
    function color(v) { v = Math.max(0, Math.min(1, v)) * (stops.length - 1); var k = Math.min(stops.length - 2, Math.floor(v)), f = v - k, a = stops[k], b = stops[k + 1]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; }
    function setup() {
      dpr = Math.min(3, window.devicePixelRatio || 1);
      var w = Math.max(60, Math.round((cv.clientWidth || 300) * dpr)), h = Math.max(20, Math.round((cv.clientHeight || 64) * dpr));
      if (w === W && h === H) return;
      W = w; H = h; cv.width = W; cv.height = H; ctx.fillStyle = '#000004'; ctx.fillRect(0, 0, W, H);
      tab = []; for (var c = 0; c < W; c++) { var f = lo + (c + 0.5) / W * (hi - lo), w0 = 2 * Math.PI * f / rate; tab.push([2 * Math.cos(w0), Math.cos(w0), Math.sin(w0)]); }
    }
    return {
      push: function (y) {
        if (!y || y.length < 64) return;
        setup();
        var n = Math.min(N, y.length), x = new Float32Array(n), off = y.length - n;
        for (var i = 0; i < n; i++) x[i] = y[off + i] * win[Math.floor(i * N / n)];
        var db = new Float32Array(W), sorted;
        for (var c = 0; c < W; c++) {   // Goertzel：每一列一个频率
          var k = tab[c][0], s1 = 0, s2 = 0;
          for (var j = 0; j < n; j++) { var s0 = x[j] + k * s1 - s2; s2 = s1; s1 = s0; }
          var re = s1 - s2 * tab[c][1], im = s2 * tab[c][2];
          db[c] = 10 * Math.log10(re * re + im * im + 1e-9);
        }
        sorted = Array.prototype.slice.call(db).sort(function (a, b) { return a - b; });
        var f0 = sorted[Math.floor(W * 0.2)], t0 = sorted[W - 1];
        floor = floor == null ? f0 : floor + (f0 - floor) * 0.05;
        top = top == null ? t0 : Math.max(t0, top + (t0 - top) * 0.02);
        var range = Math.max(30, top - floor), rh = Math.max(1, Math.round(dpr));
        ctx.drawImage(cv, 0, rh, W, H - rh, 0, 0, W, H - rh);   // 往上滚一行
        var row = ctx.createImageData(W, rh);
        for (c = 0; c < W; c++) {
          var rgb = color((db[c] - floor - 3) / range);
          for (var r = 0; r < rh; r++) { var o = (r * W + c) * 4; row.data[o] = rgb[0]; row.data[o + 1] = rgb[1]; row.data[o + 2] = rgb[2]; row.data[o + 3] = 255; }
        }
        (marks || []).forEach(function (m) { var cx = Math.round((m - lo) / (hi - lo) * W); for (var r = 0; r < rh; r++) { var o = (r * W + cx) * 4; if (cx >= 0 && cx < W && row.data[o] + row.data[o + 1] < 120) { row.data[o] = 70; row.data[o + 1] = 80; row.data[o + 2] = 110; } } });
        ctx.putImageData(row, 0, H - rh);
        if (!avg || avg.length !== W) avg = new Float32Array(db); else for (c = 0; c < W; c++) avg[c] += (db[c] - avg[c]) * 0.15;   // 最近约 1 秒的平均：点选时对准最强的那一列
      },
      setMarks: function (m) { marks = m; },
      // 点在画布上的位置 → 频率；span 内取最近一段时间最强的频率（点得稍偏也能对准信号）
      pick: function (clientX, span) {
        var rc = cv.getBoundingClientRect(), f = lo + Math.max(0, Math.min(1, (clientX - rc.left) / rc.width)) * (hi - lo);
        if (!avg) return Math.round(f);
        var c0 = Math.max(0, Math.round((f - span - lo) / (hi - lo) * W)), c1 = Math.min(W - 1, Math.round((f + span - lo) / (hi - lo) * W)), best = c0;
        for (var c = c0; c <= c1; c++) if (avg[c] > avg[best]) best = c;
        return Math.round(lo + (best + 0.5) / W * (hi - lo));
      }
    };
  }
  function toolSstv(box) {
    var FAMS = ['Robot', 'Martin', 'Scottie', 'PD', 'Wraase', 'Pasokon', 'MMSSTV'];
    var modes = Object.keys(QSODSP.MODES).map(function (k) { return QSODSP.MODES[k]; })
      .sort(function (a, b) { return (FAMS.indexOf(a.family) - FAMS.indexOf(b.family)) || (a.line * a.rows - b.line * b.rows); });
    var secure = window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
    var curFreq = Log.form ? Log.form.elements.freq.value : '';
    box.innerHTML =
      '<div class="dec-bar">' +
        _('<div class="seg" role="radiogroup" aria-label="输入方式" data-src>') +
          '<button type="button" role="radio" data-v="live" aria-checked="' + String(store('sstvSrc') !== 'file') + '">' + icon('i-wave') + _('实时收听</button>') +
          '<button type="button" role="radio" data-v="file" aria-checked="' + String(store('sstvSrc') === 'file') + '">' + icon('i-up') + _('录音文件</button></div>') +
        _('<label class="field dec-mode"><span class="field-label">模式</span><select class="input select" name="mode"><option value="0">自动识别（VIS）</option>') +
          FAMS.map(function (f) {
            var list = modes.filter(function (m) { return m.family === f; });
            return list.length ? '<optgroup label="' + esc(f) + '">' + list.map(function (m) {
              return '<option value="' + m.vis + '">' + esc(m.name) + '（' + m.w + '×' + m.h + (m.color === 'bw' ? _('，黑白') : '') + '）</option>';
            }).join('') + '</optgroup>' : '';
          }).join('') + '</select></label>' +
        '<label class="switch dec-dn"><input type="checkbox" name="denoise"' + (store('sstvDenoise') !== false ? ' checked' : '') + _('><span class="switch-ui"></span><span>自动降噪<em>雪花、彩色波纹</em></span></label>') +
        '<label class="switch dec-dn"><input type="checkbox" name="crisp"' + (store('sstvCrisp') ? ' checked' : '') + _('><span class="switch-ui"></span><span>原始像素<em>放大时不模糊</em></span></label>') +
      '</div>' +
      '<div class="dec-src" data-pane="live">' +
        (secure ? '<div class="dec-live"><button type="button" class="btn btn-primary" data-live-start>' + icon('i-wave') + _('开始收听</button>') +
          (canTabAudio() ? _('<button type="button" class="btn btn-ghost" data-live-tab title="在这台电脑上用浏览器放视频时：直接取那个标签页的声音，不经过扬声器和麦克风，没有回声">') + icon('i-wave') + _('从标签页取声音</button>') : '') +
          '<div class="dec-meter" aria-hidden="true"><i data-level></i></div>' +
          _('<div class="wf-box"><canvas class="dec-wf" data-wf role="img" aria-label="音频瀑布图（1000–2500 Hz）"></canvas>') +
          _('<div class="wf-scale" aria-hidden="true"><span data-style="left:13.33%">1200<em>同步</em></span><span data-style="left:33.33%">1500<em>黑</em></span><span data-style="left:60%">1900</span><span data-style="left:86.67%">2300<em>白</em></span></div></div></div>') +
          _('<p class="tl-hint">把电台的音频接到电脑或手机的麦克风 / 声卡输入，音量调到电平条在中间偏右。收到 VIS 码后自动开始，一幅图结束后继续等下一幅；没收到 VIS（从图像中间开始）时，认出连续的同步脉冲也会自动开始。') + (canTabAudio() ? _('在这台电脑上用浏览器看视频时，点“从标签页取声音”，选中视频所在的标签页并勾选分享音频——不经过扬声器和麦克风，没有回声，图像最清楚。') : _('用扬声器对着麦克风时，尽量靠近、调小房间回声（关窗帘、离开墙面），音量适中。')) + '</p>'
          : '<div class="tl-empty slim">' + icon('i-alert') + _('<h3>实时收听需要用 HTTPS 打开</h3><p>浏览器只允许 HTTPS 或本机页面使用麦克风，你现在是用 http 地址打开的。请用反向代理或 Tailscale 为 QSO Log 提供 HTTPS（例如在服务器上运行 <code>sudo tailscale serve --bg ') + esc(location.port || '80') + _('</code>），再用 https 地址打开本页，详见 README。录音文件解码不受影响。</p></div>')) +
      '</div>' +
      '<div class="dec-src" data-pane="file" hidden><div class="tl-actions"><button type="button" class="btn btn-primary" data-pick>' + icon('i-up') + _('选择录音文件</button><span class="hint-text">WAV、MP3、M4A、OGG 都可以；一个文件里有多幅图会依次解出</span><input type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac" hidden data-file></div>') +
        '<div class="dec-progress" hidden><i data-prog></i></div></div>' +
      _('<div class="dec-stage"><div class="dec-status" data-status data-st="idle">点“开始收听”或选择录音文件</div>') +
        _('<button type="button" class="dec-rxbar" data-rxbar hidden><span class="lsn" data-st="live"></span><span data-rxbar-t>正在接收</span><b>回到接收画面</b></button>') +
        _('<div class="dec-view"><canvas class="dec-canvas" data-rxcanvas width="320" height="256" role="img" aria-label="正在接收的 SSTV 图像（进度见上方状态）"></canvas>') +
        _('<canvas class="dec-canvas" data-canvas width="320" height="256" role="img" aria-label="收到的 SSTV 图像" hidden></canvas>') +
        _('<button type="button" class="dec-zoom" data-zoom title="放大查看（也可以直接点图）" aria-label="放大查看">') + icon('i-expand') + '</button></div></div>' +
      '<div class="dec-list" data-list></div>' +
      '<div data-save></div>' +
      _('<details class="tl-note tl-fold"><summary>支持的模式与使用说明</summary><p>支持 28 种模式：Robot 24/36/72 与黑白 B/W 8/12/24、Martin M1/M2、Scottie S1/S2/DX、PD 50/90/120/160/180/240/290、Wraase SC2-60/120/180、Pasokon P3/P5/P7，以及 MMSSTV 的 MP73/115/140/175。自动识别 VIS 码（含 MMSSTV 扩展 VIS），自动校正收发双方声卡时钟偏差造成的图像倾斜，并按 VIS 引导音自动校正 SSB 调谐偏差（约 ±140 Hz 以内）。国际空间站（ISS）的 SSTV 活动通常在 145.800 MHz FM，用 PD 120 或 PD 180。</p></details>');
    // 两块画布：rxc 专门画正在接收的图，canvas 显示已收到的图。接收中也可以点开别的图看、保存，两边互不覆盖
    var canvas = $('[data-canvas]', box), rxc = $('[data-rxcanvas]', box), ctx = rxc.getContext('2d'), status = $('[data-status]', box);
    var mode = $('[name=mode]', box), dn = $('[name=denoise]', box), rxbar = $('[data-rxbar]', box);
    var view = 'rx', rx = null, pinned = false;   // view：'rx' 看接收画面，数字是在看第几幅收到的图；rx：正在接收的 { m, n, off }；pinned：用户自己点开了某幅图（新图开始接收时不切走）
    function rxText() { return rx ? '<b>' + esc(rx.m.name) + _('</b> · 第 ') + (rx.n + 1) + ' / ' + rx.m.rows + _(' 行') + (rx.off ? _(' · 频偏 {0}{1} Hz', [rx.off > 0 ? '+' : '', Math.round(rx.off)]) : '') : ''; }
    function showRx() {
      view = 'rx'; Img.cur = -1; pinned = false; rxc.hidden = false; canvas.hidden = true; rxbar.hidden = true;
      if (rx) stSet(status, 'live', rxText());
      var sv = $('[data-save]', box); if (sv) sv.innerHTML = rx ? _('<p class="tl-hint">收完这幅图后可以保存。</p>') : '';
      renderList();
    }
    function updRxbar() { rxbar.hidden = !(rx && view !== 'rx'); if (!rxbar.hidden) $('[data-rxbar-t]', box).innerHTML = _('正在接收 {0}', [rxText()]); }
    rxbar.addEventListener('click', showRx);
    // 放大查看：点图或右下角的按钮
    function zoomCur() {
      if (view === 'rx') openImageViewer({ canvas: rxc, live: !!rx, title: rx ? _('{0} · 接收中', [rx.m.name]) : 'SSTV', crisp: crisp.checked, sub: function () { return rx ? _('第 {0}{1} / {2} 行', [rx.n, 1, rx.m.rows]) : ''; } });
      else { var it = Img.session[view]; if (it) openImageViewer({ canvas: canvas, title: it.r.mode.name + ' · ' + it.time + ' UTC', crisp: crisp.checked }); }
    }
    $('[data-zoom]', box).addEventListener('click', zoomCur);
    rxc.addEventListener('click', zoomCur); canvas.addEventListener('click', zoomCur);
    initControls(box);
    function setSrc(v) {
      store('sstvSrc', v);
      $$('[data-src] [data-v]', box).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-v') === v)); });
      $$('[data-pane]', box).forEach(function (p) { p.hidden = p.getAttribute('data-pane') !== v; });
    }
    setSrc(store('sstvSrc') === 'file' ? 'file' : 'live');
    $('[data-src]', box).addEventListener('click', function (e) { var b = e.target.closest('[data-v]'); if (b) { stopLive(); setSrc(b.getAttribute('data-v')); } });
    var crisp = $('[name=crisp]', box);
    dn.addEventListener('change', function () { store('sstvDenoise', dn.checked); if (view !== 'rx' && Img.session[view]) showResult(view); });
    function applyCrisp() { box.classList.toggle('px-crisp', crisp.checked); }
    crisp.addEventListener('change', function () { store('sstvCrisp', crisp.checked); applyCrisp(); }); applyCrisp();

    var pending = false, dec = null;
    function makeDecoder(file, extra) {
      return sstvRunner({ file: file, mode: +mode.value || 0 }, {
        onAck: extra && extra.onAck,
        onLite: function (lv) { toast(lv >= 2 ? _('设备处理不过来：已简化解调，画质会差一点') : _('设备处理不过来：已关闭回声消除'), 'warn'); },
        onStart: function (m) {
          rxc.width = m.w; rxc.height = m.h; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, m.w, m.h);
          rx = { m: m, n: 0, off: 0 };
          rxc.classList.add('active');
          if (view !== 'rx' && !pinned) { showRx(); }   // 刚收完一幅、用户没去点别的：跟到新的一幅
          if (view === 'rx') stSet(status, 'live', '<b>' + esc(m.name) + _('</b> · 正在接收…'));
          updRxbar(); renderList();
        },
        onLine: function (L) {
          var m = L.mode;
          if (rxc.width !== m.w || rxc.height !== m.h) { rxc.width = m.w; rxc.height = m.h; }
          ctx.putImageData(new ImageData(L.data, m.w, L.rows), 0, L.y0);
          if (!rx || rx.m !== m) rx = { m: m, n: 0, off: 0 };
          rx.n = L.n; rx.off = L.off;
          if (!pending) { pending = true; requestAnimationFrame(function () {
            pending = false;
            if (view === 'rx') status.innerHTML = rxText(); else updRxbar();
            var th = $('[data-rx-thumb]', box); if (th) { th.width = rxc.width; th.height = rxc.height; th.getContext('2d').drawImage(rxc, 0, 0); }
          }); }
        },
        onDone: function (r) {
          rxc.classList.remove('active'); rx = null; updRxbar();
          if (r.rows < 16) { if (view === 'rx') stSet(status, 'bad', _('信号中断，图像太短，已丢弃'), true); renderList(); return; }
          Img.session.unshift({ r: r, time: nowUtcInput(), freq: curFreq });
          var msg = r.stacked ? _('同一幅图重复收到，已叠加 {0} 次（噪声更小）', [r.stacked]) : _('收到一幅 {0} 图像', [r.mode.name]);
          if (view === 'rx') { showResult(0); renderList(); toast(msg); }
          else { view++; Img.cur = view; renderList(); toast(msg, 'ok', { label: _('查看'), fn: function () { showResult(0); renderList(); } }); }   // 正在看别的图：不打断，提示一下
        },
        // 图像后面的 FSK ID：对方呼号，自动填进保存表单
        onFskId: function (call) {
          var it = Img.session[0];
          if (!it || it.fsk) return;
          it.fsk = call;
          if (view === 0) {
            status.insertAdjacentHTML('beforeend', ' · FSK ID <b>' + esc(call) + '</b>');
            var f = $('[data-save] form', box);
            if (f && !f.elements.call.value) { f.elements.call.value = call; f.elements.call.dispatchEvent(new Event('change')); }
          }
          renderList();
          toast(_('收到 FSK ID：{0}', [call]));
        },
        // 数字 SSTV（HamDRM）：本应用不解码，提示用别的软件（一段信号只提示一次）
        onDigital: function () {
          var msg = _('检测到数字 SSTV（HamDRM，EasyPal / QSSTV 的数字模式）。本应用暂不支持解码，请用 QSSTV（Linux）或 EasyPal（Windows）接收；模拟 SSTV 来了会照常自动开始。');
          if (view === 'rx' && !rx) stSet(status, 'warn', msg, true);
          toast(_('检测到数字 SSTV，本应用暂不支持解码，请用 QSSTV 或 EasyPal 接收'), 'warn', { keep: true });
        },
        onError: function (msg) { stSet(status, 'bad', msg, true); }
      });
    }
    // 这幅图按当前设置（自动降噪）画出来的样子：保存、下载都用它，不取屏幕上的画布
    function resultCanvas(it) { var c = document.createElement('canvas'), r = it.r; drawRGBA(c, r.width, r.height, r.data, dn.checked, r.clean); return c; }
    function showResult(i) {
      var it = Img.session[i];
      if (!it) return;
      Img.cur = i; view = i;
      var r = it.r;
      drawRGBA(canvas, r.width, r.height, r.data, dn.checked, r.clean);
      canvas.hidden = false; rxc.hidden = true; updRxbar();
      status.setAttribute('data-st', 'ok'); status.innerHTML = '<b>' + esc(r.mode.name) + '</b> · ' + (r.stacked ? _('叠加 {0} 次（同一幅图重复发送，按各自噪声加权平均）· ', [r.stacked]) : '') + (r.noVis ? _('从中途开始（没收到 VIS，上方缺 {0} 行）', [r.missingTop]) : _('{0} 行', [r.rows])) + ' · ' + esc(it.time) + ' UTC' +
        (r.offset ? _(' · 频偏 {0}{1} Hz', [r.offset > 0 ? '+' : '', r.offset]) : '') + _(' · 时钟校正 ') + ((r.slant - 1) * 1e6).toFixed(0) + ' ppm' +
        (it.fsk ? ' · FSK ID <b>' + esc(it.fsk) + '</b>' : '');
      var sv = $('[data-save]', box);
      sv.innerHTML = _('<h3 class="sol-h">保存这幅图</h3>') + saveFormHtml({ title: r.mode.name, ts: it.time, freq: it.freq,
        call: it.fsk || (Log.form ? Log.form.elements.call.value : ''), extra: '<button type="button" class="btn btn-ghost btn-sm" data-dl>' + icon('i-down') + _('下载 PNG</button>') });
      var form = $('form', sv);
      wireSaveForm(form, function (data) {
        data.kind = 'sstv'; data.mode = r.mode.name;
        return canvasBlob(resultCanvas(it)).then(function (b) { return uploadImage(b, data); }).then(function (img) {
          it.saved = img.id; renderList();
          if (!data.qso_id) toast(_('已保存到图片库'), 'ok', { keep: true, label: _('记一条 SSTV 通联'), fn: function () { logSstvQso(r.mode.name, it.time, img, data.call || it.fsk || ''); } });
          else toast(_('已保存到图片库'));
          sv.innerHTML = _('<p class="tl-hint">已保存为图片库 #') + img.id + '。</p>';
        });
      });
      $('[data-dl]', sv).addEventListener('click', function () { downloadCanvas(resultCanvas(it), 'sstv-' + it.time.replace(/[^0-9]/g, '') + '.png'); });
    }
    function renderList() {
      var list = $('[data-list]', box);
      var rxThumb = rx ? '<button type="button" class="dec-thumb rx' + (view === 'rx' ? ' on' : '') + '" data-pick-rx><canvas data-rx-thumb width="' + rxc.width + '" height="' + rxc.height + '"></canvas><span><i class="lsn" data-st="live"></i>' + esc(rx.m.name) + _(' · 接收中</span></button>') : '';
      list.innerHTML = Img.session.length || rx ? _('<h3 class="sol-h">本次收到 <em>') + Img.session.length + _(' 幅，刷新页面前请保存</em></h3><div class="dec-thumbs">') + rxThumb + Img.session.map(function (it, i) {
        return '<button type="button" class="dec-thumb' + (i === view ? ' on' : '') + '" data-pick-img="' + i + '"><canvas width="' + it.r.width + '" height="' + it.r.height + '"></canvas><span>' + esc(it.r.mode.name) + (it.r.stacked ? _(' · 叠加×{0}', [it.r.stacked]) : '') + (it.saved ? _(' · 已保存') : '') + '</span></button>';
      }).join('') + '</div>' : '';
      var rb = $('[data-pick-rx]', list);
      if (rb) { rb.querySelector('canvas').getContext('2d').drawImage(rxc, 0, 0); rb.addEventListener('click', showRx); }
      $$('[data-pick-img]', list).forEach(function (b) {
        var it = Img.session[+b.getAttribute('data-pick-img')];
        b.querySelector('canvas').getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(it.r.data), it.r.width, it.r.height), 0, 0);
        b.addEventListener('click', function () { pinned = true; showResult(+b.getAttribute('data-pick-img')); renderList(); });
      });
    }
    renderList();
    if (Img.session.length) showResult(0);

    // ---- 录音文件
    var fileIn = $('[data-file]', box);
    $('[data-pick]', box).addEventListener('click', function () { fileIn.click(); });
    fileIn.addEventListener('change', function () {
      var f = fileIn.files[0]; fileIn.value = '';
      if (!f) return;
      if (f.size > 200 * 1024 * 1024) { toast(_('文件过大（上限 200 MB）'), 'err'); return; }
      var prog = $('.dec-progress', box), bar = $('[data-prog]', box);
      prog.hidden = false; bar.style.width = '0%';
      stSet(status, 'wait', _('正在读取 {0} …', [f.name]), true);
      readFileBuffer(f).then(function (ab) { return QSODSP.decodeAudioFile(ab, SSTV_RATE); }).then(function (a) {
        stSet(status, 'wait', _('正在解码（{0} 秒录音）…', [Math.round(a.duration)]), true);
        var total = a.samples.length, before = Img.session.length;
        var d = makeDecoder(true, { onAck: function (k) { bar.style.width = (k / total * 100).toFixed(1) + '%'; } }), pos = 0, chunk = SSTV_RATE * 2;
        (function step() {
          if (!document.body.contains(box)) { d.kill(); return; }
          // 后台线程：一次多发几块，积压不超过 20 秒；页面里解码：每块之间让出一下，进度条能动
          var ahead = d.worker ? 20 * SSTV_RATE : 0;
          do { var end = Math.min(total, pos + chunk); d.push(a.samples.subarray(pos, end)); pos = end; } while (pos < total && d.lag() * SSTV_RATE < ahead);
          if (pos < total) { setTimeout(step, d.worker ? 50 : 0); return; }
          d.finish(function () {
            prog.hidden = true;
            if (Img.session.length === before) stSet(status, 'bad', _('没有找到 SSTV 图像。如果录音里没有 VIS 码（开头的“嘀嘟”声），请手动选择模式后重试。'), true);
          });
        })();
      }).catch(function (e) { prog.hidden = true; stSet(status, 'bad', e.message, true); });
    });

    // ---- 实时收听
    var live = null;
    function stopLive() {
      if (!live) return;
      try { live.proc.disconnect(); live.src.disconnect(); live.stream.getTracks().forEach(function (t) { t.stop(); }); live.ctx.close(); } catch (e) { /* ignore */ }
      if (live.dec) live.dec.finish();
      live = null;
      var b = $('[data-live-start]', box);
      if (b) { b.innerHTML = _('{0}开始收听', [icon('i-wave')]); b.classList.remove('btn-danger'); }
      if (status.textContent.indexOf('正在收听') === 0) stSet(status, 'idle', _('已停止'), true);
      Tools.cleanup = null;
    }
    var startBtn = $('[data-live-start]', box), tabBtn = $('[data-live-tab]', box);
    if (tabBtn) tabBtn.addEventListener('click', function () { if (live) { stopLive(); return; } startLive(true); });
    if (startBtn) startBtn.addEventListener('click', function () { if (live) { stopLive(); return; } startLive(false); });
    function startLive(fromTab) {
      // 隐藏选项（默认关，界面上没有开关）：localStorage 里 qsolog.sstvAgc 设为 true 时，请浏览器做自动增益（只对麦克风；回声消除、降噪仍关）。
      // 调频信号的图像在频率里，音量被调整不影响解码；有的浏览器 / 系统会因此调低麦克风音量、减少削波，有的只做数字增益、没有效果。
      // 这只是“理想值”约束：浏览器不支持就忽略，不会报错
      var agc = store('sstvAgc') === true;
      (fromTab ? getTabAudio() : navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: agc } })).then(function (stream) {
        var AC = window.AudioContext || window.webkitAudioContext, actx = new AC();
        var src = actx.createMediaStreamSource(stream), proc = actx.createScriptProcessor(4096, 1, 1);
        var rs = new QSODSP.Resampler(actx.sampleRate, SSTV_RATE), d = makeDecoder(false); var clipHist = [], clipWarned = false;
        var wfall = makeWaterfall($('[data-wf]', box), SSTV_RATE, 1000, 2500, [1200, 1500, 1900, 2300]), level = $('[data-level]', box);
        live = { ctx: actx, src: src, proc: proc, stream: stream, dec: d };
        proc.onaudioprocess = function (ev) {
          var x = ev.inputBuffer.getChannelData(0), y = rs.process(x);
          d.push(y);
          // 电平条
          var pk = 0; for (var i = 0; i < x.length; i += 4) { var a2 = Math.abs(x[i]); if (a2 > pk) pk = a2; }
          level.style.width = Math.min(100, pk * 100).toFixed(0) + '%';
          level.className = pk > 0.95 ? 'clip' : pk < 0.05 ? 'low' : '';
          // 持续削波（最近约 3 秒里一半以上的音频块到顶）：提醒一次调小音量。轻度削波解码仍正常，严重时图上会出现细密的斜纹
          clipHist.push(pk > 0.98 ? 1 : 0); if (clipHist.length > 36) clipHist.shift();
          if (!clipWarned && clipHist.length >= 36 && clipHist.reduce(function (s2, v) { return s2 + v; }, 0) > 18) { clipWarned = true; toast(_('输入音量过大（削波），把电台或电脑的音量调小一点，电平条停在中间偏右最好'), 'warn'); }
          wfall.push(y);   // 瀑布图：1000–2500 Hz
        };
        src.connect(proc); proc.connect(actx.destination);
        startBtn.innerHTML = _('{0}停止收听', [icon('i-x')]); startBtn.classList.add('btn-danger');
        stSet(status, 'wait', _('正在收听，等待 VIS 码…'), true);
        Tools.cleanup = stopLive;
      }, function (e) { stSet(status, 'bad', fromTab ? (e.name === 'NotAllowedError' ? _('已取消共享') : _('无法取得标签页声音：{0}', [e.message])) : _('无法使用麦克风：{0}', [e.name === 'NotAllowedError' ? _('没有授权，请在浏览器地址栏允许麦克风') : e.message]), true); });
    }
  }

  // ---------------------------------------------------------------- SSTV 发图
  var SSTV_TX_RATE = 22050;
  function sstvSeconds(m, voxMs) { return (m.line * m.rows + 660 + (m.vis > 255 ? 240 : 0) + (voxMs || 0)) / 1000; }
  function sstvDur(s) { s = Math.round(s); return s >= 60 ? _('{0} 分 {1} 秒', [Math.floor(s / 60), s % 60]) : _('{0} 秒', [s]); }
  function wavBlob(samples, rate, gain) {
    var n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    var w = function (o, str) { for (var i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(samples[i] * gain * 32767))), true);
    return new Blob([buf], { type: 'audio/wav' });
  }
  function toolSstvTx(box) {
    var FAMS = ['Robot', 'Martin', 'Scottie', 'PD', 'Wraase', 'Pasokon', 'MMSSTV'];
    var modes = Object.keys(QSODSP.MODES).map(function (k) { return QSODSP.MODES[k]; })
      .sort(function (a, b) { return (FAMS.indexOf(a.family) - FAMS.indexOf(b.family)) || (a.line * a.rows - b.line * b.rows); });
    var me = (App.settings && App.settings.me) || {}, cur = +(store('sstvTxMode') || 8);
    if (!QSODSP.MODES[cur]) cur = 8;
    box.innerHTML =
      '<div class="tl-caution" role="note">' + icon('i-alert') + _('<div><b>发射与图片合规提示</b><ul>') +
        _('<li>发射需要持有有效的业余无线电台<b>操作证和电台执照</b>，只能在执照核准的频率范围和功率内发射，并遵守《业余无线电台管理办法》等规定。</li>') +
        _('<li>按当地频率规划选择 SSTV 频率（短波常用 14.230 MHz USB 等；V/U 段按当地的话音 / 图像频率），<b>不要占用中继台和卫星频率</b>（例如 145.800 MHz 是国际空间站的下行频率，只能接收）。发射前先守听，确认频率空闲。</li>') +
        _('<li>每次发射都要表明本台呼号：图片上带呼号，结尾可加 CW 呼号。</li>') +
        _('<li>图片内容只限业余无线电相关（本台呼号、信号报告、设备、风景等）。<b>不得</b>含广告或商业信息，不得含违法、淫秽、暴力或虚假内容，不得加密或隐藏信息。</li>') +
        _('<li>使用他人的照片或作品须有权使用，注意肖像权和著作权；不要发送身份证、住址、车牌等个人隐私。</li>') +
      '</ul></div></div>' +
      '<div class="tx-grid">' +
        '<div class="tx-left">' +
          _('<div class="tx-preview" data-stage tabindex="0" role="group" aria-roledescription="图片编辑区" aria-label="图片预览。键盘：回车或空格依次选中文字和图片，方向键移动（加 Shift 移动更快），加号、减号调大小，Delete 删除附加文字，Esc 取消选中" aria-describedby="tx-sel-say"><canvas data-pv aria-hidden="true"></canvas><div class="tx-sel" data-sel hidden><i class="tx-h" data-handle aria-hidden="true"></i></div></div>') +
          '<div class="tx-lbar" data-lbar></div>' + '<p class="sr-only" id="tx-sel-say" aria-live="polite"></p>' +
          '<div class="btn-row"><label class="btn btn-ghost btn-sm">' + icon('i-image') + _('选择图片<input type="file" accept="image/*" hidden data-pick></label>') +
            '<button type="button" class="btn btn-ghost btn-sm" data-testimg>' + icon('i-spark') + _('测试图</button>') +
            '<button type="button" class="btn btn-ghost btn-sm" data-addtext>' + icon('i-plus') + _('加一行文字</button>') +
            _('<button type="button" class="btn btn-ghost btn-sm" data-relayout>复位布局</button></div>') +
          _('<p class="tl-hint">点选图上的文字或图片可以拖动；拖右下角的小方块改大小；选中后可换颜色、加描边，方向键微调。</p>') +
        '</div>' +
        '<div class="tx-right">' +
          _('<label class="field"><span class="field-label">模式</span><select class="input select" data-tx="mode">') + FAMS.map(function (f) {
            var list = modes.filter(function (m) { return m.family === f; });
            return list.length ? '<optgroup label="' + esc(f) + '">' + list.map(function (m) {
              return '<option value="' + m.vis + '"' + (m.vis === cur ? ' selected' : '') + '>' + esc(m.name) + '（' + m.w + '×' + m.h + (m.color === 'bw' ? _('，黑白') : '') + _('，约 ') + sstvDur(sstvSeconds(m)) + '）</option>';
            }).join('') + '</optgroup>' : '';
          }).join('') + '</select></label>' +
          _('<p class="tl-hint">FM 手台常用 <b>Robot 36</b>（36 秒）、PD 90、Martin M2；短波 SSB 常用 Martin M1、Scottie S1、PD 120。</p>') +
          _('<div class="tx-row"><label class="field"><span class="field-label">第一行（呼号）</span><input class="input mono upper" data-tx="t1" maxlength="20" value="') + esc(me.call || '') + '"></label>' +
            _('<label class="field"><span class="field-label">第二行</span><input class="input" data-tx="t2" maxlength="32" placeholder="例如 UR 595、OM89、73"></label></div>') +
          '<div class="tx-extra" data-extra></div>' +
          _('<div class="tx-row"><label class="field"><span class="field-label">文字位置</span><select class="input select" data-tx="pos"><option value="top">顶部</option><option value="bottom">底部</option><option value="none">不加文字</option></select></label>') +
            _('<label class="field"><span class="field-label">图片适配</span><select class="input select" data-tx="fit"><option value="cover">裁剪铺满</option><option value="contain">完整显示（留黑边）</option></select></label></div>') +
          _('<h3 class="sol-h">发射设置</h3>') +
          _('<label class="field tl-field"><span class="field-label">音量<em data-lvl-v></em></span><input type="range" data-tx="level" min="10" max="100" step="1" value="') + (store('sstvTxLevel') || 60) + '"></label>' +
          _('<div class="tx-row"><label class="field"><span class="field-label">VOX 前导</span><select class="input select" data-tx="vox"><option value="0">不加（手动按 PTT）</option><option value="500">0.5 秒</option><option value="1000">1 秒（声控启动慢时）</option></select></label>') +
            _('<label class="field"><span class="field-label">开始前倒计时</span><select class="input select" data-tx="cd"><option value="3">3 秒（留时间按 PTT）</option><option value="5">5 秒</option><option value="0">不倒计时</option></select></label></div>') +
          '<label class="switch"><input type="checkbox" data-tx="fsk"' + (store('sstvTx_fsk') === false ? '' : ' checked') + _('><span class="switch-ui"></span><span>图像后发 FSK ID（MMSSTV、QSSTV 和本程序会自动显示呼号）</span></label>') +
          _('<label class="switch"><input type="checkbox" data-tx="cw" checked><span class="switch-ui"></span><span>结尾发 CW 呼号（DE ') + esc(me.call || _('本台呼号')) + '）</span></label>' +
          '<label class="switch"><input type="checkbox" data-tx="keep"' + (store('sstvTx_keep') === false ? '' : ' checked') + _('><span class="switch-ui"></span><span>发射完成后把这幅图存进图片库</span></label>') +
        '</div>' +
      '</div>' +
      '<div class="btn-row tx-actions"><button type="button" class="btn btn-primary" data-gen>' + icon('i-check') + _('生成并自检</button>') +
        '<button type="button" class="btn btn-ghost" data-tone>' + icon('i-tone') + _('测试音（调音量）</button></div>') +
      '<div data-r="tx"></div>' +
      '<details class="aprs-syms"><summary>' + icon('i-tower') + _('用手台麦克风发射的要点</summary><ul class="tx-tips">') +
        _('<li><b>最好用音频线</b>：电脑 / 手机耳机口接电台的麦克风输入（或数据口），比外放对着麦克风清晰得多，也不受环境噪音影响。</li>') +
        _('<li><b>外放对着手台麦克风时</b>：扬声器距离麦克风 2–5 厘米、正对；环境安静；关掉手机的音效增强、降噪和“音量平衡”。</li>') +
        _('<li><b>音量</b>：先用“测试音”，让对方（或另一台电台）听起来响亮但<b>不失真</b>。太大会削波，画面出现条纹；太小会噪点多。一般 50%–70% 合适。</li>') +
        _('<li><b>按 PTT</b>：点“播放”后有倒计时，在倒计时内按住 PTT，播完再松开。用声控（VOX）时打开“VOX 前导”，让电台先启动再开始发图。</li>') +
        _('<li><b>发射超时</b>：很多手台默认 60–180 秒自动断开（TOT），请选时长更短的模式，或在电台菜单里调整。</li>') +
        _('<li><b>接收方</b>：对方用 QSO Log 的“SSTV 解码”、MMSSTV、Robot36 App 等都能自动识别模式。</li>') +
      '</ul></details>';
    initControls(box);
    var q = function (k) { return $('[data-tx="' + k + '"]', box); }, pv = $('[data-pv]', box), out = $('[data-r="tx"]', box);
    var src = null, built = null, player = null;
    ['pos', 'fit', 'vox', 'cd'].forEach(function (k) { var v = store('sstvTx_' + k); if (v != null) q(k).value = v; });
    function mode() { return QSODSP.MODES[+q('mode').value]; }
    function drawTest(cx, w, h) {
      var bars = ['#fff', '#ff0', '#0ff', '#0f0', '#f0f', '#f00', '#00f', '#000'];
      for (var i = 0; i < 8; i++) { cx.fillStyle = bars[i]; cx.fillRect(Math.floor(i * w / 8), 0, Math.ceil(w / 8), Math.round(h * 0.62)); }
      var g = cx.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#000'); g.addColorStop(1, '#fff');
      cx.fillStyle = g; cx.fillRect(0, Math.round(h * 0.62), w, h);
    }
    // ---- 图层：背景图（位置、缩放）+ 若干行文字（位置、大小、颜色、描边），坐标都按画面比例存，换模式（分辨率）布局不变
    var lay = { img: { cx: 0.5, cy: 0.5, s: 1 }, texts: [], sel: null, n: 0 };
    var COLORS = [['#ffffff', _('白')], ['#ffd400', _('黄')], ['#ff3b30', _('红')], ['#34c759', _('绿')], ['#3ad1ff', _('青')], ['#000000', _('黑')]];
    function textOf(t) { return t.id === 't1' ? q('t1').value.trim().toUpperCase() : t.id === 't2' ? q('t2').value.trim() : t.text; }
    function relayout() {
      var pos = q('pos').value, pad = 0.04;
      if (!lay.texts.length) lay.texts = [{ id: 't1', size: 0.13, color: '#ffffff', stroke: true }, { id: 't2', size: 0.075, color: '#ffffff', stroke: true }];
      var y = pos === 'bottom' ? 1 - pad - lay.texts.reduce(function (a, t) { return a + (textOf(t) ? t.size * 1.15 : 0); }, 0) : pad;
      lay.texts.forEach(function (t) { t.x = pad; t.y = y; t.hide = pos === 'none'; if (textOf(t)) y += t.size * 1.15; t.fitted = false; });
      lay.img = { cx: 0.5, cy: 0.5, s: 1 };
    }
    function fontOf(t, h) { return '700 ' + Math.max(6, Math.round(t.size * h)) + 'px system-ui, -apple-system, "Segoe UI", sans-serif'; }
    function compose() {
      var m = mode(); pv.width = m.w; pv.height = m.h;
      var cx = pv.getContext('2d'), w = m.w, h = m.h;
      cx.fillStyle = '#000'; cx.fillRect(0, 0, w, h);
      lay.imgBox = null;
      if (src) {
        var sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height, cover = q('fit').value === 'cover';
        var sc = (cover ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh)) * lay.img.s, dw = sw * sc, dh = sh * sc, x0 = lay.img.cx * w - dw / 2, y0 = lay.img.cy * h - dh / 2;
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(src, x0, y0, dw, dh);
        lay.imgBox = { x: x0, y: y0, w: dw, h: dh };
      } else drawTest(cx, w, h);
      cx.textBaseline = 'top'; cx.lineJoin = 'round';
      lay.texts.forEach(function (t) {
        var str = textOf(t); t.box = null;
        if (!str || t.hide) return;
        cx.font = fontOf(t, h);
        var tw = cx.measureText(str).width;
        if (!t.fitted && tw > w * (1 - 2 * t.x)) { t.size *= w * (1 - 2 * t.x) / tw; cx.font = fontOf(t, h); tw = cx.measureText(str).width; }   // 第一次放不下就缩到一行放得下
        t.fitted = true;
        var px = t.x * w, py = t.y * h, fs = t.size * h;
        if (t.stroke) { cx.lineWidth = Math.max(2, fs * 0.16); cx.strokeStyle = t.color === '#000000' ? '#fff' : '#000'; cx.strokeText(str, px, py); }
        cx.fillStyle = t.color; cx.fillText(str, px, py);
        t.box = { x: px, y: py, w: tw, h: fs * 1.05 };
      });
      updateSel();
      built = null; stop(); out.innerHTML = '';
    }
    // ---- 选中框（叠在画布上面的元素，不会画进发射的图像）
    function selObj() { return lay.sel === 'img' ? (lay.imgBox ? { box: lay.imgBox, img: true } : null) : lay.texts.filter(function (t) { return t.id === lay.sel && t.box; })[0] || null; }
    function updateSel() {
      var el = $('[data-sel]', box), o = selObj(), bar = $('[data-lbar]', box);
      var say = $('#tx-sel-say', box);
      if (say) { var nm = !o ? '' : o.img ? _('已选中：图片') : _('已选中文字：{0}', [textOf(lay.texts.filter(function (t) { return t.id === lay.sel; })[0] || {})]); if (say.textContent !== nm) say.textContent = nm; }
      if (!o) { el.hidden = true; bar.innerHTML = ''; return; }
      var r = pv.clientWidth / pv.width, b = o.box, pad = 4;
      el.hidden = false;
      el.style.left = (b.x * r - pad) + 'px'; el.style.top = (b.y * r - pad) + 'px'; el.style.width = (b.w * r + 2 * pad) + 'px'; el.style.height = (b.h * r + 2 * pad) + 'px';
      if (o.img) bar.innerHTML = _('<span class="tx-lname">图片</span><button type="button" class="btn btn-ghost btn-sm" data-l="zout">缩小</button><button type="button" class="btn btn-ghost btn-sm" data-l="zin">放大</button>') +
        _('<button type="button" class="btn btn-ghost btn-sm" data-l="center">居中</button><button type="button" class="btn btn-ghost btn-sm" data-l="fill">铺满</button>');
      else bar.innerHTML = '<span class="tx-lname">' + esc(o.id === 't1' ? _('第一行') : o.id === 't2' ? _('第二行') : _('文字')) + '</span>' +
        _('<button type="button" class="btn btn-ghost btn-sm" data-l="smaller" aria-label="字小一点">A−</button><button type="button" class="btn btn-ghost btn-sm" data-l="bigger" aria-label="字大一点">A+</button>') +
        COLORS.map(function (c) { return '<button type="button" class="tx-color' + (o.color === c[0] ? ' on' : '') + '" data-l="color" data-c="' + c[0] + '" data-style="--c:' + c[0] + '" aria-label="' + c[1] + _('色" title="') + c[1] + '"></button>'; }).join('') +
        '<button type="button" class="btn btn-ghost btn-sm' + (o.stroke ? ' on' : '') + '" data-l="stroke" aria-pressed="' + String(!!o.stroke) + _('">描边</button>') +
        _('<button type="button" class="btn btn-ghost btn-sm" data-l="hcenter">水平居中</button>') +
        (/^x/.test(o.id) ? _('<button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-l="del">删除</button>') : '');
    }
    function toCanvas(e) { var r = pv.getBoundingClientRect(); return { x: (e.clientX - r.left) * pv.width / r.width, y: (e.clientY - r.top) * pv.height / r.height }; }
    function hit(p) {
      var tol = 6;
      for (var i = lay.texts.length - 1; i >= 0; i--) { var b = lay.texts[i].box; if (b && p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol) return lay.texts[i].id; }
      var ib = lay.imgBox; if (ib && p.x >= ib.x && p.x <= ib.x + ib.w && p.y >= ib.y && p.y <= ib.y + ib.h) return 'img';
      return null;
    }
    var drag = null, raf = 0;
    function redraw() { if (raf) return; raf = requestAnimationFrame(function () { raf = 0; compose(); }); }
    var stage = $('[data-stage]', box);
    stage.addEventListener('pointerdown', function (e) {
      var p = toCanvas(e), onHandle = !!e.target.closest('[data-handle]');
      if (!onHandle) { lay.sel = hit(p); updateSel(); }
      var o = selObj(); if (!o) return;
      e.preventDefault(); stage.setPointerCapture(e.pointerId); stage.focus({ preventScroll: true });
      drag = { p: p, resize: onHandle, start: lay.sel === 'img' ? { cx: lay.img.cx, cy: lay.img.cy, s: lay.img.s, w: o.box.w } : { x: o.x, y: o.y, size: o.size, w: o.box.w } };
    });
    stage.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var p = toCanvas(e), dx = p.x - drag.p.x, dy = p.y - drag.p.y, W = pv.width, H = pv.height, s0 = drag.start;
      if (lay.sel === 'img') {
        if (drag.resize) lay.img.s = Math.max(0.2, Math.min(8, s0.s * Math.max(20, s0.w + dx * 2) / s0.w));   // 以中心缩放：右下角拖出去的距离算两倍
        else { lay.img.cx = s0.cx + dx / W; lay.img.cy = s0.cy + dy / H; }
      } else {
        var t = selObj();
        if (drag.resize) t.size = Math.max(0.03, Math.min(0.6, s0.size * Math.max(10, s0.w + dx) / s0.w));
        else { t.x = Math.max(-0.5, Math.min(1, s0.x + dx / W)); t.y = Math.max(-0.1, Math.min(1, s0.y + dy / H)); }
      }
      redraw();
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) { stage.addEventListener(ev, function () { drag = null; }); });
    stage.addEventListener('keydown', function (e) {
      if (e.target !== stage) return;
      // 回车 / 空格：在图片和各行文字之间轮流选中
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        var ids = (lay.imgBox ? ['img'] : []).concat(lay.texts.filter(function (t) { return t.box && textOf(t); }).map(function (t) { return t.id; }));
        if (!ids.length) return;
        var i = ids.indexOf(lay.sel); lay.sel = ids[(i + 1) % ids.length]; updateSel(); return;
      }
      var o0 = selObj();
      if (o0 && (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_')) {
        e.preventDefault(); var up = e.key === '+' || e.key === '=';
        var bt = $('[data-lbar] [data-l="' + (lay.sel === 'img' ? (up ? 'zin' : 'zout') : (up ? 'bigger' : 'smaller')) + '"]', box); if (bt) bt.click(); return;
      }
      if (o0 && lay.sel !== 'img' && (e.key === 'Delete' || e.key === 'Backspace') && /^x/.test(lay.sel)) {
        e.preventDefault(); var db = $('[data-lbar] [data-l="del"]', box); if (db) db.click(); return;
      }
      var o = selObj(), d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!o || !d) { if (e.key === 'Escape') { lay.sel = null; updateSel(); } return; }
      e.preventDefault();
      var step = e.shiftKey ? 10 : 2;
      if (lay.sel === 'img') { lay.img.cx += d[0] * step / pv.width; lay.img.cy += d[1] * step / pv.height; }
      else { o.x += d[0] * step / pv.width; o.y += d[1] * step / pv.height; }
      compose();
    });
    window.addEventListener('resize', updateSel);
    $('[data-lbar]', box).addEventListener('click', function (e) {
      var b = e.target.closest('[data-l]'); if (!b) return;
      var k = b.getAttribute('data-l'), o = selObj(); if (!o) return;
      if (lay.sel === 'img') {
        if (k === 'zin') lay.img.s = Math.min(8, lay.img.s * 1.15);
        if (k === 'zout') lay.img.s = Math.max(0.2, lay.img.s / 1.15);
        if (k === 'center') { lay.img.cx = 0.5; lay.img.cy = 0.5; }
        if (k === 'fill') { lay.img = { cx: 0.5, cy: 0.5, s: 1 }; q('fit').value = 'cover'; }
      } else {
        if (k === 'bigger') o.size = Math.min(0.6, o.size * 1.12);
        if (k === 'smaller') o.size = Math.max(0.03, o.size / 1.12);
        if (k === 'color') o.color = b.getAttribute('data-c');
        if (k === 'stroke') o.stroke = !o.stroke;
        if (k === 'hcenter' && o.box) o.x = (1 - o.box.w / pv.width) / 2;
        if (k === 'del') { lay.texts = lay.texts.filter(function (t) { return t !== o; }); lay.sel = null; renderExtra(); }
      }
      compose();
    });
    // ---- 附加文字行
    function renderExtra() {
      $('[data-extra]', box).innerHTML = lay.texts.filter(function (t) { return /^x/.test(t.id); }).map(function (t) {
        return _('<div class="tx-xrow"><label class="field"><span class="field-label">文字</span><input class="input" data-xt="') + t.id + '" maxlength="40" value="' + esc(t.text || '') + '"></label>' +
          '<button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-xdel="' + t.id + _('">删除</button></div>');
      }).join('');
    }
    $('[data-extra]', box).addEventListener('input', function (e) { var id = e.target.getAttribute('data-xt'); if (!id) return; lay.texts.forEach(function (t) { if (t.id === id) { t.text = e.target.value; t.fitted = false; } }); compose(); });
    $('[data-extra]', box).addEventListener('click', function (e) { var id = e.target.closest('[data-xdel]'); if (!id) return; id = id.getAttribute('data-xdel'); lay.texts = lay.texts.filter(function (t) { return t.id !== id; }); if (lay.sel === id) lay.sel = null; renderExtra(); compose(); });
    relayout();
    function stop() {
      if (player) { try { player.src.stop(); } catch (e) { /* 已停止 */ } clearInterval(player.timer); clearInterval(player.cd); player.ctx.close(); player = null; }
      var pb = $('[data-play]', box); if (pb) pb.disabled = false;
    }
    Tools.cleanup = stop;
    function grade(mae) { return mae < 12 ? [_('优秀'), 'good-text'] : mae < 25 ? [_('良好'), 'good-text'] : mae < 40 ? [_('可以辨认'), ''] : [_('较差'), 'bad-text']; }
    function generate() {
      var m = mode(), btn = $('[data-gen]', box);
      btn.disabled = true; out.innerHTML = _('<p class="tl-hint">正在生成音频并模拟手台信道自检…') + (sstvSeconds(m) > 150 ? _('（长模式需要几秒钟）') : '') + '</p>';
      var img = pv.getContext('2d').getImageData(0, 0, m.w, m.h), call = q('t1').value.trim().toUpperCase();
      var cwOk = q('cw').checked && /^[A-Z0-9\/]{3,12}$/.test(call);
      var fskOk = q('fsk').checked && /^[A-Z0-9\/-]{3,16}$/.test(call);
      // 自检：模拟“外放 → 手台麦克风 → FM 信道”，再用本程序的解码器解一遍（在后台线程里算）
      dspTask('sstvtx', { img: { width: img.width, height: img.height, data: img.data }, vis: m.vis,
        opts: { fs: SSTV_TX_RATE, level: 0.9, voxMs: +q('vox').value, cwId: cwOk ? 'DE ' + call : '', fskId: fskOk ? call : '' }, checkRate: SSTV_RATE }).then(function (t) {
        if (!document.body.contains(box)) return;
        try {
          var enc = { samples: t.samples, fs: t.fs, seconds: t.seconds }, res = t.res, vis = t.vis;
          var err = 0, n = 0;
          if (res) for (var y = 2; y < Math.min(res.rows, m.h) - 2; y += 2) for (var x = 2; x < m.w - 2; x += 2) {
            var o = (y * m.w + x) * 4;
            if (m.color === 'bw') { err += Math.abs(0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2] - res.data[o]); n++; }
            else for (var c = 0; c < 3; c++) { err += Math.abs(img.data[o + c] - res.data[o + c]); n++; }
          }
          var mae = n ? err / n : 999, g = grade(mae), visOk = vis === m.vis;
          built = { enc: enc, mode: m, call: call };
          var tot = enc.seconds;
          out.innerHTML = '<div class="tx-result">' +
            _('<div class="tx-check"><canvas data-chk></canvas><div><b>自检</b><p>模式识别（VIS）：<span class="') + (visOk ? _('good-text">通过') : _('bad-text">未通过')) + '</span></p>' +
              _('<p>画面还原：<span class="') + g[1] + '">' + g[0] + _('</span> <span class="muted">（模拟手台麦克风、话音带通、过载、噪声和时钟偏差后解码）</span></p>') +
              (fskOk ? '<p>FSK ID：' + (t.fsk === call ? '<span class="good-text">' + esc(call) + _('，解码正确</span>') : _('<span class="bad-text">未能解出</span>')) + '</p>' : '') +
              _('<p>时长 ') + sstvDur(tot) + (tot > 60 ? _(' · <span class="bad-text">超过 60 秒，注意手台发射超时（TOT）</span>') : '') + (cwOk ? _(' · 结尾 CW：DE {0}', [esc(call)]) : '') + '</p></div></div>' +
            '<label class="switch tx-ack"><input type="checkbox" data-ack' + (store('sstvTxAck') ? ' checked' : '') + _('><span class="switch-ui"></span><span>我持有有效的操作证和电台执照，发射频率、功率和图片内容符合上面的提示</span></label>') +
            '<div class="btn-row"><button type="button" class="btn btn-primary" data-play' + (store('sstvTxAck') ? '' : ' disabled') + '>' + icon('i-wave') + _('播放（发射）</button>') +
              _('<button type="button" class="btn btn-ghost" data-stop>停止</button>') +
              '<button type="button" class="btn btn-ghost" data-wav>' + icon('i-down') + _('下载 WAV</button></div>') +
            '<div class="tx-progress" hidden><div class="tx-bar"><i data-bar></i></div><span data-ptext></span></div></div>';
          if (res) {
            var cc = $('[data-chk]', out); cc.width = res.width; cc.height = Math.min(res.rows, res.height);
            cc.getContext('2d').putImageData(new ImageData(res.data.slice(0, cc.width * cc.height * 4), cc.width, cc.height), 0, 0);
          }
        } catch (e) { out.innerHTML = '<p class="tl-warn">' + esc(e.message) + '</p>'; }
        btn.disabled = false;
      }, function (e) { out.innerHTML = '<p class="tl-warn">' + esc(e.message) + '</p>'; btn.disabled = false; });
    }
    // 发射完成：把发出的图存进图片库，并提示记一条 SSTV 通联（之后保存的通联会自动关联这幅图）
    function afterTx(job) {
      var startTs = new Date(Date.now() - job.enc.seconds * 1000).toISOString().slice(0, 16).replace('T', ' ');
      var keep = q('keep') && q('keep').checked;
      var save = keep ? canvasBlob(pv).then(function (blob) {
        return uploadImage(blob, { kind: 'sstv', title: _('发出 · {0}', [job.mode.name]), mode: job.mode.name, ts: startTs, note: _('本台发射{0}', [job.call ? '（' + job.call + '）' : '']) });
      }) : Promise.resolve(null);
      save.then(function (img) {
        toast(img ? _('发射完成，已存进图片库') : _('发射完成'), 'ok', { keep: true, label: _('记一条 SSTV 通联'), fn: function () { logSstvQso(job.mode.name, startTs, img); } });
      }, function (e) {
        toast(_('发射完成，但图片没能存进图片库：{0}', [e.message]), 'warn', { keep: true, label: _('记一条 SSTV 通联'), fn: function () { logSstvQso(job.mode.name, startTs, null); } });
      });
    }
    function play(samples, rate, label, onEnd) {
      stop();
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { toast(_('这个浏览器不能播放音频'), 'err'); return; }
      var ctx = new AC(), buf = ctx.createBuffer(1, samples.length, rate);
      buf.getChannelData(0).set(samples);
      var s2 = ctx.createBufferSource(), gain = ctx.createGain();
      gain.gain.value = +q('level').value / 100;
      s2.buffer = buf; s2.connect(gain); gain.connect(ctx.destination);
      player = { ctx: ctx, src: s2, gain: gain };
      var bar = $('[data-bar]', box), ptext = $('[data-ptext]', box), prog = $('.tx-progress', box), total = samples.length / rate;
      var begin = function () {
        var t0 = ctx.currentTime; s2.start();
        if (prog) prog.hidden = false;
        player.timer = setInterval(function () {
          var e = ctx.currentTime - t0;
          if (bar) bar.style.width = Math.min(100, e / total * 100) + '%';
          if (ptext) ptext.textContent = label + ' ' + sstvDur(e) + ' / ' + sstvDur(total);
        }, 250);
        s2.onended = function () { stop(); if (ptext) ptext.textContent = _('{0}结束', [label]); if (onEnd) onEnd(); };
      };
      var cd = +q('cd').value;
      if (label === '发射' && cd > 0) {
        if (prog) prog.hidden = false;
        var left = cd;
        if (ptext) ptext.textContent = _('{0} 秒后开始，请按住 PTT…', [left]);
        player.cd = setInterval(function () { left--; if (left <= 0) { clearInterval(player.cd); begin(); } else if (ptext) ptext.textContent = _('{0} 秒后开始，请按住 PTT…', [left]); }, 1000);
      } else begin();
    }
    box.addEventListener('change', function (e) {
      var t = e.target;
      if (t.matches('[data-pick]') && t.files[0]) {
        var f = t.files[0];
        if (!/^image\//.test(f.type)) { toast(_('请选择图片文件'), 'err'); return; }
        if (f.size > 30 * 1024 * 1024) { toast(_('图片太大（上限 30 MB）'), 'err'); return; }
        // 内容安全策略只允许 data: 图片（不允许 blob:），所以用 FileReader 读成 data URL
        var fr = new FileReader();
        fr.onload = function () {
          var im = new Image();
          im.onload = function () { src = im; lay.img = { cx: 0.5, cy: 0.5, s: 1 }; compose(); };
          im.onerror = function () { toast(_('图片无法读取（支持 JPG、PNG、WebP 等常见格式）'), 'err'); };
          im.src = fr.result;
        };
        fr.onerror = function () { toast(_('图片无法读取'), 'err'); };
        fr.readAsDataURL(f);
        return;
      }
      if (t.matches('[data-ack]')) { store('sstvTxAck', t.checked); var pb = $('[data-play]', box); if (pb) pb.disabled = !t.checked; return; }
      var k = t.getAttribute('data-tx');
      if (k === 'mode') { store('sstvTxMode', +t.value); compose(); }
      else if (k === 'pos') { store('sstvTx_pos', t.value); relayout(); compose(); }
      else if (k === 'fit') { store('sstvTx_fit', t.value); lay.img = { cx: 0.5, cy: 0.5, s: 1 }; compose(); }
      else if (k === 'vox' || k === 'cd') { store('sstvTx_' + k, t.value); if (k === 'vox') { built = null; out.innerHTML = ''; } }
      else if (k === 'cw' || k === 'fsk') { if (k === 'fsk') store('sstvTx_fsk', t.checked); built = null; out.innerHTML = ''; }
      else if (k === 'keep') store('sstvTx_keep', t.checked);
    });
    box.addEventListener('input', function (e) {
      var k = e.target.getAttribute('data-tx');
      if (k === 't1' || k === 't2') { lay.texts.forEach(function (x) { if (x.id === k) x.fitted = false; }); compose(); }
      if (k === 'level') { $('[data-lvl-v]', box).textContent = e.target.value + '%'; store('sstvTxLevel', +e.target.value); if (player) player.gain.gain.value = +e.target.value / 100; }
    });
    box.addEventListener('click', function (e) {
      if (e.target.closest('[data-testimg]')) { src = null; lay.img = { cx: 0.5, cy: 0.5, s: 1 }; compose(); return; }
      if (e.target.closest('[data-addtext]')) {
        var id = 'x' + (++lay.n), last = lay.texts[lay.texts.length - 1];
        lay.texts.push({ id: id, text: '73', size: 0.075, color: '#ffffff', stroke: true, x: 0.04, y: Math.min(0.85, last && last.box ? (last.box.y + last.box.h) / pv.height + 0.01 : 0.5) });
        lay.sel = id; renderExtra(); compose();
        var inp = $('[data-xt="' + id + '"]', box); if (inp) { inp.focus(); inp.select(); }
        return;
      }
      if (e.target.closest('[data-relayout]')) { relayout(); lay.sel = null; compose(); return; }
      if (e.target.closest('[data-gen]')) { generate(); return; }
      if (e.target.closest('[data-tone]')) { play(QSODSP.testTone(SSTV_TX_RATE, 6, 0.9), SSTV_TX_RATE, _('测试音')); var pr = $('.tx-progress', box); if (!pr) toast(_('播放测试音：1500 / 1900 / 2300 Hz 各 1 秒，循环 6 秒')); return; }
      if (e.target.closest('[data-stop]')) { stop(); return; }
      if (e.target.closest('[data-play]') && built) {
        if (!$('[data-ack]', box).checked) { toast(_('请先确认合规提示'), 'err'); return; }
        $('[data-play]', box).disabled = true;
        var job = built;
        play(built.enc.samples, built.enc.fs, _('发射'), function () { afterTx(job); }); return;
      }
      if (e.target.closest('[data-wav]') && built) {
        var b = wavBlob(built.enc.samples, built.enc.fs, +q('level').value / 100), a = document.createElement('a');
        a.href = URL.createObjectURL(b); a.download = 'sstv-' + built.mode.name.replace(/\s+/g, '') + (built.call ? '-' + built.call.replace(/\//g, '_') : '') + '.wav';
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      }
    });
    $('[data-lvl-v]', box).textContent = q('level').value + '%';
    compose();
  }

  // ---------------------------------------------------------------- 气象传真（WEFAX）
  var FAX_RATE = 6000;
  var FAX_STATIONS = [
    [_('JMH 东京（日本气象厅）'), '3622.5 / 7795 / 13988.5 kHz', _('天气图、海浪、海温、台风')],
    [_('XSG 上海海岸电台'), '4170 / 8302 / 12382 / 16559 kHz', _('中国东南沿海、北太平洋')],
    [_('XSQ 广州海岸电台'), '4199.75 / 8412.5 / 12629.25 / 16826.25 kHz', _('南海（广东省气象台南海预报中心）')],
    [_('DDH/DDK 汉堡（德国气象局）'), '3855 / 7880 / 13882.5 kHz', _('北大西洋、欧洲天气图')],
    [_('NMC 旧金山 / NMG 新奥尔良 / NOJ 阿拉斯加（美国）'), _('多个频率'), _('太平洋、墨西哥湾、阿拉斯加')]
  ];
  // 气象传真的参数下拉：记住上次的选择
  function faxSelect(name, label, opts) {
    var cur = String(store('fax_' + name) || '0');
    return '<label class="field dec-mode sm"><span class="field-label">' + label + '</span><select class="input select" name="' + name + '" data-fax-opt>' +
      opts.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
  }
  function toolFax(box) {
    var secure = window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
    box.innerHTML =
      '<div class="tl-caution" role="note">' + icon('i-alert') + _('<div><b>注意</b><ul>') +
        _('<li>气象传真属于非业余业务，只用于个人收听和学习研究。收到的天气图<b>不要公开转发或发布</b>（朋友圈、群聊、论坛、网站等）：《业余无线电台管理办法》规定，业余无线电台不得传播、公布无意接收的非业余业务信息。</li>') +
        _('<li>天气图的著作权归发布的气象、海事部门所有；图上的海岸线和界线仅为示意，不能当作地图使用或发布。</li>') +
        _('<li>只接收面向所有船舶播发的气象传真，不要用来收听船舶与海岸电台之间的通信。</li>') +
        _('<li>解码结果仅供参考，航行与出海安全请以官方发布的天气预报和航行警告为准。</li>') +
      '</ul></div></div>' +
      '<div class="dec-bar">' +
        _('<div class="seg" role="radiogroup" aria-label="输入方式" data-src>') +
          '<button type="button" role="radio" data-v="live" aria-checked="' + String(store('faxSrc') !== 'file') + '">' + icon('i-wave') + _('实时收听</button>') +
          '<button type="button" role="radio" data-v="file" aria-checked="' + String(store('faxSrc') === 'file') + '">' + icon('i-up') + _('录音文件</button></div>') +
        faxSelect('lpm', _('行速（旋转速度）'), [['0', _('自动识别')], ['120', _('120 行/分（rpm）· 常用')], ['60', _('60 行/分（rpm）')], ['90', _('90 行/分（rpm）')], ['100', _('100 行/分（rpm）')], ['180', _('180 行/分（rpm）')], ['240', _('240 行/分（rpm）')]]) +
        faxSelect('ioc', _('IOC（合作指数）'), [['0', _('自动识别')], ['576', _('576 · 常用')], ['288', '288']]) +
        faxSelect('pulse', _('同步信号长度'), [['0', _('自动测量')], ['10', '10 ms'], ['15', '15 ms'], ['20', '20 ms'], ['25', '25 ms'], ['30', '30 ms'], ['40', '40 ms']]) +
        _('<label class="switch dec-dn"><input type="checkbox" name="manual"><span class="switch-ui"></span><span>不等开始信号</span></label>') +
      '</div>' +
      '<div class="dec-src" data-pane="live">' +
        (secure ? '<div class="dec-live"><button type="button" class="btn btn-primary" data-live-start>' + icon('i-wave') + _('开始收听</button><div class="dec-meter" aria-hidden="true"><i data-level></i></div></div>') +
          _('<p class="tl-hint">电台用 USB，调到公布频率减 1.9 kHz（例如 JMH 7795 kHz 调 7793.1 kHz），关掉降噪和窄滤波。收到开始信号后自动开始，收到结束信号自动结束。</p>')
          : '<div class="tl-empty slim">' + icon('i-alert') + _('<h3>实时收听需要用 HTTPS 打开</h3><p>浏览器只允许 HTTPS 或本机页面使用麦克风。请用反向代理或 Tailscale 为 QSO Log 提供 HTTPS（例如在服务器上运行 <code>sudo tailscale serve --bg ') + esc(location.port || '80') + _('</code>），再用 https 地址打开本页。录音文件解码不受影响。</p></div>')) +
      '</div>' +
      '<div class="dec-src" data-pane="file" hidden><div class="tl-actions"><button type="button" class="btn btn-primary" data-pick>' + icon('i-up') + _('选择录音文件</button><span class="hint-text">一幅图约 10–20 分钟；录音没有从开始信号录起时，打开“不等开始信号”</span><input type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac" hidden data-file></div>') +
        '<div class="dec-progress" hidden><i data-prog></i></div></div>' +
      _('<div class="dec-stage"><div class="dec-status" data-status data-st="idle">点“开始收听”或选择录音文件</div><canvas class="dec-canvas fax idle" data-canvas width="1810" height="60" role="img" aria-label="正在解码的气象传真图像（进度见上方状态）"></canvas></div>') +
      '<div class="fax-adjust" hidden>' +
        _('<label class="field tl-field"><span class="field-label">倾斜校正<em data-ppm-v></em></span><input type="range" name="ppm" min="-3000" max="3000" step="5"></label>') +
        _('<label class="field tl-field"><span class="field-label">左右平移<em data-shift-v></em></span><input type="range" name="shift" min="0" max="999" step="1" value="0"></label>') +
        _('<div class="fax-sw"><label class="switch"><input type="checkbox" name="invert"><span class="switch-ui"></span><span>反色</span></label>') +
        _('<label class="switch"><input type="checkbox" name="rot"><span class="switch-ui"></span><span>旋转 180°</span></label></div>') +
      '</div>' +
      '<div data-save></div>' +
      _('<h3 class="sol-h">常见气象传真台</h3><div class="tl-table-wrap" tabindex="0" role="region" aria-label="常见气象传真台"><table class="tl-table fax-st"><thead><tr><th>电台</th><th>频率（公布频率）</th><th>内容</th></tr></thead><tbody>') +
        FAX_STATIONS.map(function (s) { return '<tr><td>' + esc(s[0]) + '</td><td class="mono">' + esc(s[1]) + '</td><td class="note">' + esc(s[2]) + '</td></tr>'; }).join('') + '</tbody></table></div>' +
      _('<h3 class="sol-h">参数说明</h3><dl class="fax-params">') +
        _('<div><dt>行速（旋转速度）</dt><dd>每分钟扫描的行数，也就是传真机转鼓每分钟的转数（行/分 = rpm）。绝大多数台用 <b>120</b>。设错时图会严重倾斜、模糊；保持“自动识别”或选 120 即可。</dd></div>') +
        _('<div><dt>IOC（合作指数）</dt><dd>决定每行的像素数和图的宽高比（每行约 π × IOC 个像素）。几乎都是 <b>576</b>；开始信号 300 Hz 表示 576、675 Hz 表示 288。设错时图会被横向拉长或压扁。</dd></div>') +
        _('<div><dt>同步信号长度</dt><dd>定相信号里每行行首那一小段脉冲的宽度，用来对齐每行的起点。各台不完全相同，常见 15–25 ms。“自动测量”会量出实际宽度并显示在上方；如果图像左右错位，可以换成 15 ms、20 ms 等再解一次。</dd></div>') +
      '</dl>' +
      _('<p class="tl-note">频率与节目表会调整，收听前请查看各气象机构公布的最新节目表。制式：副载波调频，1500 Hz 黑、2300 Hz 白；开始信号 300 Hz（IOC 576）/ 675 Hz（IOC 288），结束信号 450 Hz。没有收到定相信号时，用上面的“左右平移”滑块手动拉正。</p>');
    var canvas = $('[data-canvas]', box), ctx = canvas.getContext('2d'), status = $('[data-status]', box), adj = $('.fax-adjust', box);
    canvas.classList.add('zoomable'); canvas.addEventListener('click', function () { openImageViewer({ canvas: canvas, title: _('气象传真'), live: canvas.classList.contains('active') }); });   // 点图放大查看（接收中也跟着刷新）
    var q = function (n) { return $('[name="' + n + '"]', box); };
    initControls(box);
    function setSrc(v) {
      store('faxSrc', v);
      $$('[data-src] [data-v]', box).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-v') === v)); });
      $$('[data-pane]', box).forEach(function (p) { p.hidden = p.getAttribute('data-pane') !== v; });
    }
    setSrc(store('faxSrc') === 'file' ? 'file' : 'live');
    $('[data-src]', box).addEventListener('click', function (e) { var b = e.target.closest('[data-v]'); if (b) { stop(); setSrc(b.getAttribute('data-v')); } });

    var res = null, info = null, live = null;
    function faxParams(lpm, ioc, pulse) {
      return _('行速 {0} 行/分（rpm）· IOC {1}{2}', [lpm, ioc, pulse ? _(' · 同步信号 ') + pulse + ' ms' : '']);
    }
    box.addEventListener('change', function (e) { if (e.target.matches('[data-fax-opt]')) store('fax_' + e.target.name, e.target.value); });
    function makeDecoder(file) {
      return new QSODSP.WefaxDecoder(FAX_RATE, {
        file: file, lpm: +q('lpm').value || 0, ioc: +q('ioc').value || 0, pulseMs: +q('pulse').value || 0, manual: q('manual').checked,
        onTone: function (ioc) { stSet(status, 'live', _('收到开始信号（IOC {0}）…', [ioc])); },
        onStart: function (i) {
          // 新的一幅开始：清空画布和上一幅的调整项
          adj.hidden = true; $('[data-save]', box).innerHTML = ''; res = null; clearTimeout(pend.t); pend.t = 0; pend.rows = [];
          info = i; canvas.classList.remove('idle'); canvas.width = i.width; canvas.height = 60; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          stSet(status, 'live', '<b>WEFAX</b> · IOC ' + i.ioc + (i.manual ? _(' · 手动开始') : _(' · 正在定相…')));
        },
        onPhase: function (p) { status.innerHTML = '<b>WEFAX</b> · ' + faxParams(p.lpm, info.ioc, p.pulseMs) + _(' · 时钟偏差 ') + Math.round(p.ppm) + _(' ppm · 正在接收…'); },
        onLine: function (d, n, row) {
          // 先攒起来，每 0.2 秒一次画到画布上：大画布每次重绘都很费时，逐行画会让页面卡顿
          if (!pend.rows.length) pend.start = n;
          if (n !== pend.start + pend.rows.length) { flushLines(); pend.start = n; }
          pend.rows.push(row.slice ? row.slice() : Array.prototype.slice.call(row));
          pend.d = d;
          if (!pend.t) pend.t = setTimeout(flushLines, 200);
        },
        onDone: function (r) {
          flushLines();
          if (r.height < 20) { stSet(status, 'bad', _('图像太短，已丢弃'), true); return; }
          res = r;
          q('ppm').value = r.ppm; q('shift').value = 0; q('invert').checked = false; q('rot').checked = false;
          adj.hidden = false; redraw(); saveForm();
          status.setAttribute('data-st', 'ok'); status.innerHTML = '<b>WEFAX</b> · ' + faxParams(r.lpm, r.ioc, r.pulseMs) + ' · ' + r.height + _(' 行 · 时钟偏差 ') + r.ppm + ' ppm' + (r.phased ? '' : _(' · 未找到定相信号，请用“左右平移”拉正，或换一个“同步信号长度”重新解码'));
          toast(_('收到一幅气象传真图'));
        }
      });
    }
    var pend = { rows: [], start: 0, t: 0, d: null };
    function flushLines() {
      clearTimeout(pend.t); pend.t = 0;
      var rows = pend.rows, d = pend.d;
      if (!rows.length || !document.body.contains(box)) { pend.rows = []; return; }
      pend.rows = [];
      var last = pend.start + rows.length;
      if (last > canvas.height) {   // 画布按需加高（只在加高时读回，次数很少）
        var keep = ctx.getImageData(0, 0, canvas.width, canvas.height), h = canvas.height;
        while (h < last) h *= 2;
        canvas.height = h; ctx.putImageData(keep, 0, 0);
      }
      var w = d.width, img = ctx.createImageData(w, rows.length), px = img.data;
      for (var y = 0; y < rows.length; y++) {
        var row = rows[y], o = y * w * 4;
        for (var x = 0; x < w; x++, o += 4) { px[o] = px[o + 1] = px[o + 2] = row[x]; px[o + 3] = 255; }
      }
      ctx.putImageData(img, 0, pend.start);
      status.innerHTML = '<b>WEFAX</b> · ' + faxParams(d.lpm, d.ioc, d.phased ? d.pulseMs : 0) + _(' · 第 ') + last + _(' 行');
    }
    function redraw() {
      if (!res) return;
      var ppm = +q('ppm').value, shift = +q('shift').value / 1000;
      $('[data-ppm-v]', box).textContent = (ppm > 0 ? '+' : '') + ppm + ' ppm';
      $('[data-shift-v]', box).textContent = Math.round(shift * 100) + '%';
      var im = res.render(ppm, shift, q('invert').checked);
      if (q('rot').checked) {
        var d = im.data, n = d.length / 4;
        for (var i = 0; i < n / 2; i++) for (var c = 0; c < 4; c++) { var a = i * 4 + c, b2 = (n - 1 - i) * 4 + c, t = d[a]; d[a] = d[b2]; d[b2] = t; }
      }
      drawRGBA(canvas, im.width, im.height, im.data, false);
    }
    var redrawSoon = debounce(redraw, 120);
    ['ppm', 'shift'].forEach(function (n) { q(n).addEventListener('input', redrawSoon); });
    ['invert', 'rot'].forEach(function (n) { q(n).addEventListener('change', redraw); });
    function saveForm() {
      var sv = $('[data-save]', box), freq = Log.form ? Log.form.elements.freq.value : '';
      sv.innerHTML = _('<h3 class="sol-h">保存</h3>') + saveFormHtml({ title: _('JMH 天气图'), freq: freq, extra: '<button type="button" class="btn btn-ghost btn-sm" data-dl>' + icon('i-down') + _('下载 PNG</button>') });
      var form = $('form', sv);
      wireSaveForm(form, function (data) {
        data.kind = 'fax'; data.mode = 'WEFAX ' + res.lpm + '/' + res.ioc;
        return canvasBlob(canvas).then(function (b) { return uploadImage(b, data); }).then(function (img) { toast(_('已保存到图片库')); sv.innerHTML = _('<p class="tl-hint">已保存为图片库 #') + img.id + '。</p>'; });
      });
      $('[data-dl]', sv).addEventListener('click', function () { downloadCanvas(canvas, 'wefax-' + nowUtcInput().replace(/[^0-9]/g, '') + '.png'); });
    }

    var fileIn = $('[data-file]', box);
    $('[data-pick]', box).addEventListener('click', function () { fileIn.click(); });
    fileIn.addEventListener('change', function () {
      var f = fileIn.files[0]; fileIn.value = '';
      if (!f) return;
      if (f.size > 400 * 1024 * 1024) { toast(_('文件过大（上限 400 MB）'), 'err'); return; }
      var prog = $('.dec-progress', box), bar = $('[data-prog]', box);
      prog.hidden = false; bar.style.width = '0%';
      stSet(status, 'wait', _('正在读取 {0} …', [f.name]), true);
      readFileBuffer(f).then(function (ab) { return QSODSP.decodeAudioFile(ab, FAX_RATE); }).then(function (a) {
        stSet(status, 'wait', _('正在解码（{0} 分钟录音）…', [Math.round(a.duration / 60)]), true);
        var d = makeDecoder(true), pos = 0, chunk = FAX_RATE;
        (function step() {
          if (!document.body.contains(box)) return;
          var t0 = Date.now();
          do {
            var end = Math.min(a.samples.length, pos + chunk);
            d.push(a.samples.subarray(pos, end)); pos = end;
          } while (pos < a.samples.length && Date.now() - t0 < 25);
          bar.style.width = (pos / a.samples.length * 100).toFixed(1) + '%';
          if (pos < a.samples.length) { setTimeout(step, 0); return; }
          d.finish(); prog.hidden = true;
          if (!res) stSet(status, d.state === 'search' ? 'bad' : 'ok', d.state === 'search' ? _('没有找到开始信号。如果录音是从中途开始的，打开“不等开始信号”后重试。') : _('解码结束'), true);
        })();
      }).catch(function (e) { prog.hidden = true; stSet(status, 'bad', e.message, true); });
    });

    function stop() {
      if (!live) return;
      try { live.proc.disconnect(); live.src.disconnect(); live.stream.getTracks().forEach(function (t) { t.stop(); }); live.ctx.close(); } catch (e) { /* ignore */ }
      if (live.dec) live.dec.finish();
      live = null;
      var b = $('[data-live-start]', box);
      if (b) { b.innerHTML = _('{0}开始收听', [icon('i-wave')]); b.classList.remove('btn-danger'); }
      Tools.cleanup = null;
    }
    var startBtn = $('[data-live-start]', box);
    if (startBtn) startBtn.addEventListener('click', function () {
      if (live) { stop(); return; }
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (stream) {
        var AC = window.AudioContext || window.webkitAudioContext, actx = new AC();
        var src = actx.createMediaStreamSource(stream), proc = actx.createScriptProcessor(4096, 1, 1);
        var rs = new QSODSP.Resampler(actx.sampleRate, FAX_RATE), d = makeDecoder(false), level = $('[data-level]', box);
        live = { ctx: actx, src: src, proc: proc, stream: stream, dec: d };
        proc.onaudioprocess = function (ev) {
          var x = ev.inputBuffer.getChannelData(0);
          var cur = live && live.dec;
          if (!cur) return;
          cur.push(rs.process(x));
          if (cur.state === 'done') { live.dec = makeDecoder(false); status.setAttribute('data-st', 'wait'); status.innerHTML += _(' · 等待下一幅…'); }
          var pk = 0; for (var i = 0; i < x.length; i += 4) { var a2 = Math.abs(x[i]); if (a2 > pk) pk = a2; }
          level.style.width = Math.min(100, pk * 100).toFixed(0) + '%';
          level.className = pk > 0.95 ? 'clip' : pk < 0.05 ? 'low' : '';
        };
        src.connect(proc); proc.connect(actx.destination);
        startBtn.innerHTML = _('{0}停止收听', [icon('i-x')]); startBtn.classList.add('btn-danger');
        stSet(status, q('manual').checked ? 'live' : 'wait', q('manual').checked ? _('正在接收…') : _('正在收听，等待开始信号…'), true);
        Tools.cleanup = stop;
      }, function (e) { stSet(status, 'bad', _('无法使用麦克风：{0}', [e.name === 'NotAllowedError' ? _('没有授权，请在浏览器地址栏允许麦克风') : e.message]), true); });
    });
  }

  // ---------------------------------------------------------------- NOAA APT
  function toolApt(box) {
    box.innerHTML =
      '<div class="tl-empty slim note-warn">' + icon('i-alert') + _('<p>NOAA-15/18/19 已于 2025 年先后退役，137 MHz 的 APT 广播已停止。这个工具用来解码以前录下的 APT 录音。现役的 Meteor-M 系列使用 LRPT 数字信号，需要 SDR 和 <b>SatDump</b> 软件解码；解出的云图可以在“图片库”里导入保存。</p></div>') +
      '<div class="tl-actions"><button type="button" class="btn btn-primary" data-pick>' + icon('i-up') + _('选择 APT 录音</button><span class="hint-text">建议 11025 Hz 以上采样率的 WAV；一次过境约 10–15 分钟</span><input type="file" accept="audio/*,.wav,.mp3,.flac,.ogg" hidden data-file></div>') +
      '<div class="dec-progress" hidden><i data-prog></i></div>' +
      '<div class="dec-bar apt-opts" hidden>' +
        _('<div class="seg" role="radiogroup" aria-label="通道" data-ch>') +
          _('<button type="button" role="radio" data-v="all" aria-checked="true">完整</button><button type="button" role="radio" data-v="a" aria-checked="false">通道 A</button><button type="button" role="radio" data-v="b" aria-checked="false">通道 B（红外）</button></div>') +
        _('<label class="switch"><input type="checkbox" name="flip"><span class="switch-ui"></span><span>旋转 180°（北向过境）</span></label>') +
      '</div>' +
      _('<div class="dec-stage"><div class="dec-status" data-status data-st="idle">选择录音文件开始</div><canvas class="dec-canvas apt" data-canvas width="1040" height="200" role="img" aria-label="解码出的 NOAA 卫星云图（结果见上方状态）"></canvas></div>') +
      '<div data-save></div>' +
      _('<p class="tl-note">APT 每秒 2 行、每行 2080 像素，左半为通道 A（通常是可见光或近红外），右半为通道 B（热红外）。程序按同步 A 信号逐行对齐，可自动跟踪多普勒和声卡时钟偏差。</p>');
    var canvas = $('[data-canvas]', box), status = $('[data-status]', box), res = null;
    canvas.classList.add('zoomable'); canvas.addEventListener('click', function () { if (res) openImageViewer({ canvas: canvas, title: _('NOAA APT 云图') }); });
    var opts = $('.apt-opts', box), flip = $('[name=flip]', box);
    function render() {
      if (!res) return;
      var ch = $('[data-ch] [aria-checked="true"]', box).getAttribute('data-v'), x0 = ch === 'a' ? 86 : ch === 'b' ? 1126 : 0, w = ch === 'all' ? 2080 : 909;
      var out = new Uint8ClampedArray(w * res.height * 4);
      for (var y = 0; y < res.height; y++) {
        var sy = flip.checked ? res.height - 1 - y : y;
        for (var x = 0; x < w; x++) {
          var sx = flip.checked ? x0 + w - 1 - x : x0 + x, si = (sy * 2080 + sx) * 4, di = (y * w + x) * 4;
          out[di] = res.data[si]; out[di + 1] = res.data[si + 1]; out[di + 2] = res.data[si + 2]; out[di + 3] = 255;
        }
      }
      drawRGBA(canvas, w, res.height, out, false);
    }
    $('[data-ch]', box).addEventListener('click', function (e) {
      var b = e.target.closest('[data-v]'); if (!b) return;
      $$('[data-ch] [data-v]', box).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
      render();
    });
    flip.addEventListener('change', render);
    var fileIn = $('[data-file]', box);
    $('[data-pick]', box).addEventListener('click', function () { fileIn.click(); });
    fileIn.addEventListener('change', function () {
      var f = fileIn.files[0]; fileIn.value = '';
      if (!f) return;
      var prog = $('.dec-progress', box), bar = $('[data-prog]', box);
      prog.hidden = false; bar.style.width = '5%';
      stSet(status, 'wait', _('正在读取 {0} …', [f.name]), true);
      readFileBuffer(f).then(function (ab) { return QSODSP.decodeAudioFile(ab, QSODSP.APT_RATE); }).then(function (a) {
        stSet(status, 'wait', _('正在解码 {0} 秒录音，请稍候…', [Math.round(a.duration)]), true);
        bar.style.width = '30%';
        return dspTask('apt', { samples: a.samples }, [a.samples.buffer]);
      }).then(function (r) {
        prog.hidden = true;
        if (r.height < 10) { stSet(status, 'bad', _('没有解出图像：录音太短或不是 APT 信号'), true); return; }
        res = r; opts.hidden = false; render();
        status.setAttribute('data-st', 'ok'); status.innerHTML = '<b>NOAA APT</b> · ' + r.height + _(' 行（约 ') + Math.round(r.height / 2 / 60) + _(' 分钟）');
        var sv = $('[data-save]', box);
        sv.innerHTML = _('<h3 class="sol-h">保存云图</h3>') + saveFormHtml({ title: 'NOAA APT', freq: '137.1', extra: '<button type="button" class="btn btn-ghost btn-sm" data-dl>' + icon('i-down') + _('下载 PNG</button>') });
        var form = $('form', sv);
        wireSaveForm(form, function (data) {
          data.kind = 'apt'; data.mode = 'APT';
          return canvasBlob(canvas).then(function (b) { return uploadImage(b, data); }).then(function (img) { toast(_('已保存到图片库')); sv.innerHTML = _('<p class="tl-hint">已保存为图片库 #') + img.id + '。</p>'; });
        });
        $('[data-dl]', sv).addEventListener('click', function () { downloadCanvas(canvas, 'apt-' + f.name.replace(/\.[^.]+$/, '') + '.png'); });
      }).catch(function (e) { prog.hidden = true; stSet(status, 'bad', e.message, true); });
    });
  }

  // ---------------------------------------------------------------- 图片库
  function toolGallery(box) {
    var kind = store('galKind') || '';
    box.innerHTML =
      _('<div class="dec-bar"><div class="seg" role="radiogroup" aria-label="类型" data-kind>') +
        [['', _('全部')], ['sstv', 'SSTV'], ['fax', _('气象传真')], ['apt', 'NOAA APT'], ['weather', _('气象卫星')], ['other', _('其他')]].map(function (k) {
          return '<button type="button" role="radio" data-v="' + k[0] + '" aria-checked="' + String(kind === k[0]) + '">' + k[1] + '</button>';
        }).join('') + '</div>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-import>' + icon('i-up') + _('导入图片</button><input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden data-file></div>') +
      _('<div class="gal-grid" data-grid><p class="tl-hint">读取中…</p></div><div data-detail></div>') +
      _('<p class="tl-note">可以导入 SatDump 等软件解出的气象卫星云图，或其他软件收到的 SSTV 图片（PNG / JPEG / WebP，每张不超过 20 MB）。图片保存在服务器数据目录的 images 文件夹里。</p>');
    var grid = $('[data-grid]', box), detail = $('[data-detail]', box), home = detail.parentNode, items = [], openId = null, seq = 0;
    // 手机：详情放进从底部弹出的面板，页面不滚动、不跳；关闭后回到原来点的那张
    var narrow = window.matchMedia('(max-width: 720px)'), sheet = null, lastCard = null;
    function sheetOpen() { return sheet && !sheet.hidden; }
    function openSheet(title) {
      if (!sheet) {
        sheet = document.createElement('div'); sheet.className = 'modal gal-sheet'; sheet.hidden = true;
        sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'gal-sheet-title');
        sheet.innerHTML = '<div class="modal-backdrop" data-gal-close></div><div class="modal-panel"><div class="modal-head"><h2 class="modal-title" id="gal-sheet-title"></h2>' +
          _('<button type="button" class="icon-btn" data-gal-close aria-label="关闭">') + icon('i-x') + '</button></div><div class="modal-body" data-gal-body></div></div>';
        document.body.appendChild(sheet);
        sheet.addEventListener('click', function (e) { if (e.target.closest('[data-gal-close]')) closeSheet(); });
        sheet.addEventListener('keydown', function (e) {
          if (e.key === 'Escape' && $('#dialog').hidden) { e.preventDefault(); e.stopPropagation(); closeSheet(); return; }
          if (e.key !== 'Tab') return;
          var f = $$('a[href], input, select, textarea, button', sheet).filter(function (el) { return !el.disabled && el.offsetParent !== null; });
          if (!f.length) return;
          if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
        });
      }
      $('#gal-sheet-title', sheet).textContent = title;
      if (detail.parentNode !== $('[data-gal-body]', sheet)) $('[data-gal-body]', sheet).appendChild(detail);
      if (sheet.hidden) { sheet.hidden = false; document.body.style.overflow = 'hidden'; $('[data-gal-close].icon-btn', sheet).focus({ preventScroll: true }); }
    }
    function closeSheet() {
      if (!sheetOpen()) return;
      sheet.hidden = true; document.body.style.overflow = '';
      home.insertBefore(detail, grid.nextSibling); detail.innerHTML = ''; openId = null;
      $$('.gal-card', grid).forEach(function (c) { c.classList.remove('on'); });
      if (lastCard && document.body.contains(lastCard)) lastCard.focus({ preventScroll: true });
    }
    var oldCleanup = Tools.cleanup;
    Tools.cleanup = function () { if (sheet) { sheet.remove(); document.body.style.overflow = ''; } if (oldCleanup) oldCleanup(); };
    // 图片载入后淡入，载入前是浅色底而不是黑块
    function markLoaded(img) { if (img.complete && img.naturalWidth) img.classList.add('ld'); }
    box.addEventListener('load', function (e) { if (e.target.tagName === 'IMG') e.target.classList.add('ld'); }, true);
    function metaHtml(it) {
      return '<b>' + esc(it.title || it.kind_name) + '</b><em>' + esc([it.ts ? it.ts.slice(0, 16) : it.created_at.slice(0, 10), it.call].filter(Boolean).join(' · ')) + '</em>' +
        (it.qso ? _('<i class="mini-tag">已关联</i>') : '');
    }
    function imgAttrs(it) { return ' src="' + esc(it.url) + '"' + (it.width && it.height ? ' width="' + it.width + '" height="' + it.height + '"' : ''); }
    // 重新读取列表时只改动变了的卡片：已有的缩略图节点原样保留，不会整片重载、闪一下
    function load() {
      var my = ++seq;
      return api('GET', '/api/images' + (kind ? '?kind=' + kind : '')).then(function (r) {
        if (my !== seq) return;
        items = r.items;
        if (!items.length) { grid.innerHTML = '<div class="tl-empty slim">' + icon('i-image') + _('<h3>还没有图片</h3><p>在“SSTV 解码”或“气象卫星 APT”里解码后保存，或者点“导入图片”。</p></div>'); return; }
        var old = {}; $$('.gal-card', grid).forEach(function (c) { old[c.getAttribute('data-id')] = c; });
        var frag = document.createDocumentFragment();
        items.forEach(function (it) {
          var c = old[it.id];
          if (!c || c.getAttribute('data-src') !== it.url) {
            c = document.createElement('button'); c.type = 'button'; c.className = 'gal-card'; c.setAttribute('data-id', it.id); c.setAttribute('data-src', it.url);
            c.innerHTML = '<img' + imgAttrs(it) + ' alt="" loading="lazy" decoding="async"><span class="gal-meta"></span>';
          }
          var m = metaHtml(it), meta = $('.gal-meta', c); if (meta.innerHTML !== m) meta.innerHTML = m;
          $('img', c).alt = it.title || it.kind_name;
          c.classList.toggle('on', it.id === openId);
          frag.appendChild(c);
        });
        grid.textContent = ''; grid.appendChild(frag);
        $$('.gal-card img', grid).forEach(markLoaded);
      }).catch(function (e) { grid.innerHTML = '<p class="tl-warn">' + esc(e.message) + '</p>'; });
    }
    // 先在后台把大图解码好再换上，换图时不会先变空白
    function preload(url) {
      return new Promise(function (res) {
        var im = new Image(), done = false, fin = function () { if (!done) { done = true; res(); } };
        im.onload = im.onerror = fin; im.src = url;
        if (im.decode) im.decode().then(fin, fin);
        setTimeout(fin, 600);
      });
    }
    function open(id, keepScroll) {
      var it = items.filter(function (x) { return x.id === id; })[0];
      if (!it) return;
      openId = id;
      $$('.gal-card', grid).forEach(function (c) { c.classList.toggle('on', +c.getAttribute('data-id') === id); });
      var oldBig = $('.gal-big img', detail);
      var ready = oldBig && oldBig.getAttribute('src') === it.url ? Promise.resolve() : preload(it.url);
      ready.then(function () { if (openId === id && document.body.contains(detail)) render(it, oldBig, keepScroll); });
    }
    function render(it, oldBig, keepScroll) {
      if (narrow.matches) openSheet(it.title || it.kind_name);
      detail.innerHTML = '<div class="gal-detail"><a class="gal-big" href="' + esc(it.url) + '" target="_blank" rel="noopener"><img' + imgAttrs(it) + ' alt=""></a>' +
        '<div><p class="gal-info">' + esc(it.kind_name + (it.mode ? ' · ' + it.mode : '') + (it.width ? ' · ' + it.width + '×' + it.height : '') + ' · ' + Math.round(it.size / 1024) + ' KB') + '</p>' +
        _('<label class="field tl-field"><span class="field-label">类型</span><select class="input select" name="kind_sel">') + Object.keys({ sstv: 1, fax: 1, apt: 1, weather: 1, other: 1 }).map(function (k) {
          return '<option value="' + k + '"' + (k === it.kind ? ' selected' : '') + '>' + ({ sstv: 'SSTV', fax: _('气象传真'), apt: 'NOAA APT', weather: _('气象卫星'), other: _('其他') })[k] + '</option>';
        }).join('') + '</select></label>' +
        saveFormHtml({ id: it.id, title: it.title, call: it.call, freq: it.freq || '', ts: it.ts ? it.ts.slice(0, 16) : '', note: it.note,
          extra: '<a class="btn btn-ghost btn-sm" href="' + esc(it.url + (it.url.indexOf('?') < 0 ? '?' : '&') + 'download=1') + '" download>' + icon('i-down') + _('下载</a><button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-del>删除</button>') }) + '</div></div>';
      var newBig = $('.gal-big img', detail);
      if (oldBig && oldBig.getAttribute('src') === it.url) newBig.parentNode.replaceChild(oldBig, newBig); else markLoaded(newBig);
      // 点大图：在页面里放大查看（按住 Ctrl / ⌘ 或中键点仍在新标签页打开原图）
      $('.gal-big', detail).addEventListener('click', function (e) { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); openImageViewer({ src: it.url, title: it.title || it.kind_name, crisp: box.classList.contains('px-crisp') || document.body.classList.contains('px-crisp') }); });
      var form = $('form', detail), kindSel = $('[name=kind_sel]', detail);
      initControls(detail);
      wireSaveForm(form, function (data) {
        data.kind = kindSel.value;
        return api('PUT', '/api/images/' + it.id, data).then(function () { toast(_('已保存')); return load().then(function () { open(it.id, true); }); });
      }, it.qso_id);
      $('[data-del]', detail).addEventListener('click', function () {
        ask(_('删除这张图片？'), _('图片文件会从服务器上删除，无法恢复。'), _('删除'), true).then(function (ok) {
          if (ok) api('DELETE', '/api/images/' + it.id).then(function () { closeSheet(); openId = null; detail.innerHTML = ''; toast(_('已删除')); load(); });
        });
      });
      if (keepScroll) { var sb = $('button[type=submit]', detail); if (sb) sb.focus({ preventScroll: true }); }   // 保存后焦点留在保存按钮上，读屏不会跳到页首
      // 只有详情不在屏幕上时才滚过去；保存后原地刷新，不滚动
      if (!keepScroll && !sheetOpen()) {
        var r = detail.getBoundingClientRect();
        if (r.top > innerHeight - 120 || r.bottom < 80) scrollIntoViewSoft(detail, 'nearest');
      }
    }
    grid.addEventListener('click', function (e) { var c = e.target.closest('[data-id]'); if (c) { lastCard = c; open(+c.getAttribute('data-id')); } });
    $('[data-kind]', box).addEventListener('click', function (e) {
      var b = e.target.closest('[data-v]'); if (!b) return;
      kind = b.getAttribute('data-v'); store('galKind', kind);
      $$('[data-kind] [data-v]', box).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
      openId = null; detail.innerHTML = ''; load();
    });
    var fileIn = $('[data-file]', box);
    $('[data-import]', box).addEventListener('click', function () { fileIn.click(); });
    fileIn.addEventListener('change', function () {
      var files = Array.prototype.slice.call(fileIn.files); fileIn.value = '';
      var k = kind || 'weather', done = 0;
      files.reduce(function (p, f) {
        return p.then(function () {
          if (f.size > 20 * 1024 * 1024) { toast(_('{0} 超过 20 MB，已跳过', [f.name]), 'warn'); return; }
          var ts = new Date(f.lastModified).toISOString().slice(0, 16).replace('T', ' ');
          return uploadImage(f, { kind: k, title: f.name.replace(/\.[^.]+$/, '').slice(0, 80), ts: ts }).then(function () { done++; }, function (e) { toast(f.name + '：' + e.message, 'err'); });
        });
      }, Promise.resolve()).then(function () { if (done) toast(_('已导入 {0} 张图片', [done])); load(); });
    });
    load();
  }

  // 编辑通联记录时显示关联的图片
  function showLinkedImages(qid) {
    var box = $('#edit-images');
    if (!box) return;
    box.hidden = true;
    api('GET', '/api/images?qso=' + qid).then(function (r) {
      if (Edit.id !== qid || !r.items.length) return;
      box.hidden = false;
      box.innerHTML = _('<div class="group-label">关联图片 <em>') + r.items.length + _(' 张</em></div><div class="edit-thumbs">') + r.items.map(function (it) {
        return '<a href="' + it.url + '" target="_blank" rel="noopener" title="' + esc(it.title || it.kind_name) + '"><img src="' + it.url + '" alt="' + esc(it.title || it.kind_name) + '" loading="lazy"><span>' + esc(it.mode || it.kind_name) + '</span></a>';
      }).join('') + '</div>';
    }).catch(function () {});
  }

  // ================================================================== 呼号输入：兼容中文输入法 + 手机专用呼号键盘
  // 全角字母数字转半角、转大写，只保留 A–Z、0–9 和 /
  function normCall(v) {
    return String(v || '').replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .toUpperCase().replace(/[^A-Z0-9\/]/g, '');
  }
  // 输入法组字（拼音）期间不改写输入框，组字结束后再统一整理，避免吞字、重复或光标乱跳
  function bindCallInput(input, onChange) {
    var composing = false;
    function tidy() {
      var v = input.value, n = normCall(v);
      if (n !== v) {
        var pos = input.selectionStart == null ? n.length : normCall(v.slice(0, input.selectionStart)).length;
        input.value = n;
        try { input.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
      }
      if (onChange) onChange();
    }
    input.addEventListener('compositionstart', function () { composing = true; });
    input.addEventListener('compositionend', function () { composing = false; setTimeout(tidy, 0); });
    input.addEventListener('input', function (e) { if (composing || e.isComposing) return; tidy(); });
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'characters');
    input.setAttribute('spellcheck', 'false');
  }

  // 手机：点呼号框时弹出只有字母、数字和 / 的键盘，不经过系统输入法
  var Pad = { el: null, input: null, next: null };
  function padWanted() {
    var v = store('callpad');
    return v === null ? window.matchMedia('(pointer: coarse)').matches : !!v;
  }
  function initCallpad(input, next) {
    var rows = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL/', 'ZXCVBNM'];
    var el = document.createElement('div');
    el.className = 'callpad';
    el.id = 'callpad';
    el.hidden = true;
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', _('呼号键盘'));
    el.innerHTML = '<div class="cp-keys">' + rows.map(function (r, i) {
      return '<div class="cp-row">' + (i === 3 ? _('<button type="button" class="cp-k cp-fn" data-cp="sys" aria-label="改用系统键盘">') + icon('i-kbd') + '</button>' : '') +
        r.split('').map(function (c) { return '<button type="button" class="cp-k" data-cp="' + c + '">' + c + '</button>'; }).join('') +
        (i === 3 ? _('<button type="button" class="cp-k cp-fn" data-cp="del" aria-label="退格">') + icon('i-back') + '</button>' : '') + '</div>';
    }).join('') + _('</div><div class="cp-bar"><button type="button" class="cp-k cp-wide" data-cp="hide">收起</button>') +
      _('<button type="button" class="cp-k cp-wide cp-go" data-cp="next">下一项 →</button></div><p class="sr-only cp-say" aria-live="polite"></p>');
    document.body.appendChild(el);
    Pad.el = el; Pad.input = input; Pad.next = next;
    // 按键时不让呼号框失去焦点
    el.addEventListener('pointerdown', function (e) { e.preventDefault(); });
    el.addEventListener('mousedown', function (e) { e.preventDefault(); });
    var repeat = null;
    function press(k) {
      var s = input.selectionStart == null ? input.value.length : input.selectionStart;
      var t = input.selectionEnd == null ? s : input.selectionEnd, v = input.value;
      if (k === 'del') {
        if (s === t && s > 0) s--;
        input.value = v.slice(0, s) + v.slice(t);
        input.setSelectionRange(s, s);
      } else if (input.value.length < 26 || s !== t) {
        input.value = v.slice(0, s) + k + v.slice(t);
        input.setSelectionRange(s + 1, s + 1);
      }
      input.dispatchEvent(new Event('input', { bubbles: true }));
      var say = $('.cp-say', el); if (say) say.textContent = input.value ? input.value.split('').join(' ') : _('空');
    }
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-cp]');
      if (!b) return;
      var k = b.getAttribute('data-cp');
      if (k === 'del' && b._held) { b._held = false; return; }
      if (k === 'hide') { showPad(false); input.blur(); return; }
      if (k === 'next') { showPad(false); if (Pad.next) Pad.next(); return; }
      if (k === 'sys') { store('callpad', false); showPad(false); input.removeAttribute('inputmode'); input.blur(); setTimeout(function () { input.focus(); }, 60); toast(_('已改用系统键盘，可在呼号框右侧的键盘按钮切回')); return; }
      if (navigator.vibrate) { try { navigator.vibrate(8); } catch (e2) { /* ignore */ } }
      press(k);
    });
    // 长按退格连续删除
    el.addEventListener('pointerdown', function (e) {
      var b = e.target.closest('[data-cp="del"]');
      if (!b) return;
      clearInterval(repeat);
      var start = Date.now();
      repeat = setInterval(function () { if (Date.now() - start > 400) { b._held = true; press('del'); } }, 80);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (t) { el.addEventListener(t, function () { clearInterval(repeat); }); });

    // 呼号框右侧的切换按钮（仅触屏显示）
    var tg = document.createElement('button');
    tg.type = 'button';
    tg.className = 'cp-toggle';
    tg.setAttribute('aria-label', _('切换呼号键盘 / 系统键盘'));
    tg.innerHTML = icon('i-kbd');
    input.parentNode.appendChild(tg);
    tg.addEventListener('pointerdown', function (e) { e.preventDefault(); });
    tg.addEventListener('click', function () {
      store('callpad', !padWanted());
      applyPadMode();
      input.blur();
      setTimeout(function () { input.focus(); }, 60);
    });
    function applyPadMode() {
      var on = padWanted();
      tg.classList.toggle('on', on);
      tg.title = on ? _('正在使用呼号键盘，点按改用系统键盘') : _('正在使用系统键盘，点按改用呼号键盘');
      if (on) input.setAttribute('inputmode', 'none'); else input.setAttribute('inputmode', 'text');
    }
    applyPadMode();
    input.addEventListener('focus', function () { if (padWanted()) showPad(true); });
    input.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== input) showPad(false); }, 120); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') showPad(false); });
  }
  function showPad(on) {
    if (!Pad.el) return;
    Pad.el.hidden = !on;
    document.body.classList.toggle('pad-open', on);
    if (on) setTimeout(function () { scrollIntoViewSoft(Pad.input, 'center'); }, 50);
  }

  // ================================================================== 比赛模式：流水号、比赛内查重、Cabrillo
  var Contest = { info: null, worked: null };
  function contestState() {
    return Object.assign({ on: false, id: '', exch: 'serial', fixed: '', dupe: 'band' }, store('contest') || {});
  }
  function saveContest(c) { store('contest', c); }
  function padSerial(n) { return n < 100 ? ('00' + n).slice(-3) : String(n); }

  function contestFootHtml(c, info) {
    var same = c.id && info.id === c.id.toUpperCase();
    var stat = !c.id ? _('先填写比赛名称') : !same ? _('读取中…')
      : _('已记录 <b>') + (info.count || 0) + _('</b> 条') + (c.exch === 'serial' ? _(' · 下一个流水号 <b class="mono">') + padSerial(info.next_serial || 1) + '</b>' : '');
    return '<span class="cs-stat">' + stat + '</span><span class="cs-actions">' +
      (same && info.count ? '<a class="link-btn" href="/api/export?format=cabrillo&contest=' + encodeURIComponent(info.id) + _('" download>导出 Cabrillo</a>') : '') +
      _('<button type="button" class="link-btn" data-cs-end>结束比赛</button></span>');
  }

  function renderContest() {
    var c = contestState(), strip = $('#contest-strip'), btn = $('[data-contest-toggle]', Log.form);
    btn.setAttribute('aria-pressed', String(c.on));
    btn.classList.toggle('on', c.on);
    strip.hidden = !c.on;
    moveExchangeFields(c.on);
    applyState(Log.form);   // “更多信息”里的“比赛”小类跟着显示 / 隐藏
    if (!c.on) return;
    var info = Contest.info || {};
    strip.innerHTML =
      '<div class="cs-row">' +
        _('<label class="field cs-id"><span class="field-label">比赛</span><input class="input mono upper" data-cs="id" data-combo="contest" maxlength="40" autocomplete="off" spellcheck="false" placeholder="例如 CQ-WW-CW" value="') + esc(c.id) + '"></label>' +
        _('<div class="field"><span class="field-label">发出交换</span><div class="seg seg-sm">') +
          '<button type="button" role="radio" data-cs-exch="serial" aria-checked="' + String(c.exch === 'serial') + _('">流水号</button>') +
          '<button type="button" role="radio" data-cs-exch="fixed" aria-checked="' + String(c.exch === 'fixed') + _('">固定内容</button></div></div>') +
        (c.exch === 'fixed' ? _('<label class="field cs-fixed"><span class="field-label">固定内容</span><input class="input mono upper" data-cs="fixed" maxlength="40" placeholder="例如 24 或 BJ" value="') + esc(c.fixed) + '"></label>' : '') +
        _('<div class="field"><span class="field-label">查重</span><div class="seg seg-sm">') +
          '<button type="button" role="radio" data-cs-dupe="band" aria-checked="' + String(c.dupe === 'band') + _('">同波段</button>') +
          '<button type="button" role="radio" data-cs-dupe="bandmode" aria-checked="' + String(c.dupe === 'bandmode') + _('">同波段同模式</button>') +
          '<button type="button" role="radio" data-cs-dupe="once" aria-checked="' + String(c.dupe === 'once') + _('">全程一次</button></div></div>') +
      '</div><div class="cs-foot">' + contestFootHtml(c, info) + '</div>';
    initCombos(strip);
  }

  function renderContestFoot() {
    var foot = $('.cs-foot', $('#contest-strip'));
    if (foot) foot.innerHTML = contestFootHtml(contestState(), Contest.info || {});
  }

  // 比赛时把“发出交换 / 收到交换”移到信号报告旁边，结束后放回“更多信息”
  function moveExchangeFields(on) {
    var form = Log.form, stx = $('[data-f="stx"]', form), srx = $('[data-f="srx"]', form);
    if (!stx || !srx) return;
    var report = $('[data-sec="report"] .form-fields', form), group = $('[data-f="contest_id"]', form);
    if (on && stx.parentNode !== report) {
      var after = $('[data-f="rst_rcvd"]', form);
      after.parentNode.insertBefore(srx, after.nextSibling);
      after.parentNode.insertBefore(stx, after.nextSibling);
    } else if (!on && stx.parentNode === report) {
      group.parentNode.insertBefore(srx, group.nextSibling);
      group.parentNode.insertBefore(stx, group.nextSibling);
    }
    stx.classList.toggle('cs-field', on); srx.classList.toggle('cs-field', on);
  }

  function refreshContest(footOnly) {
    var c = contestState();
    if (!c.on) { renderContest(); return Promise.resolve(); }
    if (!footOnly) renderContest();
    return api('GET', '/api/contest?id=' + encodeURIComponent(c.id)).then(function (r) {
      if (r.id !== contestState().id.toUpperCase()) return;
      Contest.info = r;
      applyContestToForm();
      renderContestFoot();
    }).catch(function () {});
  }

  function applyContestToForm() {
    var c = contestState(), els = Log.form.elements, info = Contest.info || {};
    if (!c.on) return;
    els.contest_id.value = c.id.toUpperCase();
    if (c.exch === 'serial') els.stx.value = padSerial(info.id === c.id.toUpperCase() ? (info.next_serial || 1) : 1);
    else els.stx.value = (c.fixed || '').toUpperCase();
  }

  function contestDupe(r) {
    var c = contestState();
    if (!c.on || !c.id || !r || !r.worked) return false;
    var els = Log.form.elements, band = els.band.value, mode = els.mode.value;
    return r.worked.some(function (w) { return c.dupe === 'once' || (w[0] === band && (c.dupe === 'band' || w[1] === mode)); });
  }

  function checkContestDupe(call) {
    var c = contestState();
    Contest.worked = null;
    if (!c.on || !c.id || call.length < 3) return;
    api('GET', '/api/contest?id=' + encodeURIComponent(c.id) + '&call=' + encodeURIComponent(call)).then(function (r) {
      if (Log.form.elements.call.value.trim().toUpperCase() !== call.toUpperCase()) return;
      Contest.worked = r;
      var meta = $('.meta-line', $('#call-meta'));
      var old = $('.badge-cdupe', $('#call-meta'));
      if (old) old.remove();
      if (meta && contestDupe(r)) meta.insertAdjacentHTML('beforeend', '<span class="badge badge-dupe badge-cdupe">' + icon('i-alert') + _('比赛重复</span>'));
    }).catch(function () {});
  }

  function initContest() {
    var form = Log.form;
    form.addEventListener('click', function (e) {
      var c = contestState(), t;
      if (e.target.closest('[data-contest-toggle]')) {
        c.on = !c.on; saveContest(c);
        if (c.on && netState().on) { var nn = netState(); nn.on = false; saveNet(nn); form.elements.net.value = ''; renderNet(); }   // 比赛和点名不同时开
        if (c.on && beaconState().on) beaconOff();
        if (!c.on) { form.elements.contest_id.value = ''; form.elements.stx.value = ''; form.elements.srx.value = ''; }
        refreshContest();
        if (c.on && !c.id) setTimeout(function () { var i = $('[data-cs="id"]'); if (i) i.focus(); }, 30);
        return;
      }
      if ((t = e.target.closest('[data-cs-exch]'))) { c.exch = t.getAttribute('data-cs-exch'); saveContest(c); applyContestToForm(); renderContest(); return; }
      if ((t = e.target.closest('[data-cs-dupe]'))) { c.dupe = t.getAttribute('data-cs-dupe'); saveContest(c); renderContest(); return; }
      if (e.target.closest('[data-cs-end]')) {
        ask(_('结束比赛？'), _('之后记录的通联不再带比赛名称和交换。已记录的不受影响，可以随时再次打开导出 Cabrillo。'), _('结束')).then(function (ok) {
          if (!ok) return;
          c.on = false; saveContest(c);
          form.elements.contest_id.value = ''; form.elements.stx.value = ''; form.elements.srx.value = '';
          renderContest();
        });
      }
    });
    var onInput = debounce(function (e) {
      var k = e.target.getAttribute('data-cs'), c = contestState();
      c[k] = e.target.value.trim().toUpperCase(); saveContest(c);
      if (k === 'id') refreshContest(true);
      else applyContestToForm();
    }, 350);
    form.addEventListener('input', function (e) { if (e.target.hasAttribute && e.target.hasAttribute('data-cs')) onInput(e); });
    form.elements.band.addEventListener('change', function () { if (Contest.worked) checkContestDupe(form.elements.call.value.trim()); });
    form.elements.mode.addEventListener('change', function () { if (Contest.worked) checkContestDupe(form.elements.call.value.trim()); });
    refreshContest();
  }

  // ================================================================== 中继点名：主控连续登记报到台 / 自己去报到
  var Net = { info: null };
  function netState() { return Object.assign({ on: false, name: '', role: 'ctrl', ctrl: '' }, store('net') || {}); }
  function saveNet(n) { store('net', n); }
  // “本场”：本机时间今天 0 点以后（点名多在晚上，按本地日期分场）；用 UTC 表示传给服务器
  function netSince() { var d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString().slice(0, 19).replace('T', ' '); }
  function netFootHtml(n, info) {
    var same = n.name && info.name === n.name, list = same ? (info.checkins || []) : [];
    var stat = !n.name ? _('先填写点名名称（例如“北京周三晚点名”），同一名称当天的记录算一场')
      : !same ? _('读取中…')
        : n.role === 'ctrl' ? _('本场已登记 <b>') + list.length + _('</b> 台') : (list.length ? _('本场已记录 {0} 条', [list.length]) : _('还没有记录'));
    return '<div class="net-calls">' + list.map(function (q, i) {
      return '<span class="net-chip" title="' + esc(q.ts.slice(11, 16) + ' UTC' + (q.name ? ' · ' + q.name : '')) + '"><i>' + (i + 1) + '</i>' + esc(q.call) + '</span>';
    }).join('') + '</div>' +
      '<div class="cs-foot"><span class="cs-stat">' + stat + '</span><span class="cs-actions">' +
      (list.length ? _('<button type="button" class="link-btn" data-net-copy>复制名单</button>') : '') +
      _('<button type="button" class="link-btn" data-net-end>结束点名</button></span></div>');
  }
  function renderNet() {
    var n = netState(), strip = $('#net-strip'), btn = $('[data-net-toggle]', Log.form);
    if (!strip || !btn) return;
    btn.setAttribute('aria-pressed', String(n.on)); btn.classList.toggle('on', n.on);
    strip.hidden = !n.on;
    if (!n.on) return;
    strip.innerHTML = '<div class="cs-row">' +
      _('<label class="field cs-id"><span class="field-label">点名名称</span><input class="input" data-net="name" data-combo="net" maxlength="60" autocomplete="off" placeholder="例如 北京周三晚点名" value="') + esc(n.name) + '"></label>' +
      _('<div class="field"><span class="field-label">我是</span><div class="seg seg-sm">') +
        '<button type="button" role="radio" data-net-role="ctrl" aria-checked="' + String(n.role === 'ctrl') + _('">主控（登记报到的台）</button>') +
        '<button type="button" role="radio" data-net-role="join" aria-checked="' + String(n.role === 'join') + _('">报到</button></div></div>') +
      (n.role === 'join' ? _('<label class="field cs-fixed"><span class="field-label">主控呼号</span><input class="input mono upper" data-net="ctrl" maxlength="20" autocomplete="off" spellcheck="false" placeholder="例如 BG1XXX" value="') + esc(n.ctrl) + '"></label>' : '') +
      '</div>' + netFootHtml(n, Net.info || {}) +
      '<p class="net-hint">' + (n.role === 'ctrl' ? _('每有一个台报到，填呼号（需要时加信号报告、姓名、地区）后保存，频率、中继、模式会保留，接着登记下一个；同一场重复报到会提示。') :
        _('记录与主控的这次通联；呼号已按主控填好。通过中继点名时，上面的方式选“中继”并选好中继台。')) + '</p>';
    initCombos(strip);
  }
  function renderNetFoot() {
    var strip = $('#net-strip'); if (!strip || strip.hidden) return;
    var old = $('.net-calls', strip), foot = $('.cs-foot', strip);
    if (old) old.remove(); if (foot) foot.remove();
    var hint = $('.net-hint', strip); hint.insertAdjacentHTML('beforebegin', netFootHtml(netState(), Net.info || {}));
  }
  function refreshNet(footOnly) {
    var n = netState();
    if (!n.on) { renderNet(); return Promise.resolve(); }
    if (!footOnly) renderNet();
    return api('GET', '/api/net?name=' + encodeURIComponent(n.name) + '&since=' + encodeURIComponent(netSince())).then(function (r) {
      if (r.name !== netState().name) return;
      Net.info = r;
      applyNetToForm();
      renderNetFoot();
    }).catch(function () {});
  }
  function applyNetToForm() {
    var n = netState(), els = Log.form.elements;
    if (!n.on) return;
    els.net.value = n.name;
    if (els.qso_type.value === 'SWL') { var q = $('[data-seg="qso_type"] [data-v=""]', Log.form); if (q) q.click(); }   // 点名是双向通联，不是守听
    if (n.role === 'join' && n.ctrl && !els.call.value.trim()) { els.call.value = n.ctrl; els.call.dispatchEvent(new Event('input', { bubbles: true })); }
  }
  function checkNetDupe(call) {
    var n = netState();
    if (!n.on || !n.name || n.role !== 'ctrl' || call.length < 3) return;
    api('GET', '/api/net?name=' + encodeURIComponent(n.name) + '&since=' + encodeURIComponent(netSince()) + '&call=' + encodeURIComponent(call)).then(function (r) {
      if (Log.form.elements.call.value.trim().toUpperCase() !== call.toUpperCase()) return;
      var meta = $('.meta-line', $('#call-meta')), old = $('.badge-ndupe', $('#call-meta'));
      if (old) old.remove();
      if (meta && r.dupe) meta.insertAdjacentHTML('beforeend', '<span class="badge badge-dupe badge-ndupe">' + icon('i-alert') + _('本场已报到</span>'));
    }).catch(function () {});
  }
  function netListText() {
    var n = netState(), info = Net.info || {}, list = info.checkins || [];
    var d = new Date(), date = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    var rpt = list.map(function (q) { return q.rpt_name; }).filter(Boolean)[0] || '';
    var me = (currentProfile().call || myCall());
    return date + ' ' + n.name + (rpt ? '（' + rpt + '）' : '') + _('\n主控 ') + me + _('，报到 ') + list.length + _(' 台：\n') + list.map(function (q, i) {
      var where = [q.city, q.district].filter(Boolean).join(' ') || q.qth || '';
      return (i + 1) + '. ' + q.call + (q.name ? ' ' + q.name : '') + (where ? ' ' + where : '') + (q.rst_rcvd ? ' ' + q.rst_rcvd : '') + ' ' + q.ts.slice(11, 16) + 'Z';
    }).join('\n');
  }
  function initNet() {
    var form = Log.form;
    form.addEventListener('click', function (e) {
      var n = netState(), t;
      if (e.target.closest('[data-net-toggle]')) {
        n.on = !n.on; saveNet(n);
        if (n.on && contestState().on) { var c = contestState(); c.on = false; saveContest(c); form.elements.contest_id.value = ''; form.elements.stx.value = ''; form.elements.srx.value = ''; renderContest(); }
        if (n.on && beaconState().on) beaconOff();
        if (!n.on) form.elements.net.value = '';
        refreshNet();
        if (n.on && !n.name) setTimeout(function () { var i = $('[data-net="name"]'); if (i) i.focus(); }, 30);
        return;
      }
      if ((t = e.target.closest('[data-net-role]'))) { n.role = t.getAttribute('data-net-role'); saveNet(n); renderNet(); refreshNet(true); return; }
      if (e.target.closest('[data-net-copy]')) {
        var txt = netListText();
        copyText(txt).then(function (ok) { toast(ok ? _('已复制点名名单') : _('复制失败'), ok ? 'ok' : 'err'); });
        return;
      }
      if (e.target.closest('[data-net-end]')) {
        ask(_('结束点名？'), _('之后记录的通联不再带点名名称。已记录的不受影响，在日志里可以按点名名称筛选。'), _('结束')).then(function (ok) {
          if (!ok) return;
          n.on = false; saveNet(n); form.elements.net.value = ''; renderNet();
        });
      }
    });
    var onInput = debounce(function (e) {
      var k = e.target.getAttribute('data-net'), n = netState();
      n[k] = k === 'ctrl' ? e.target.value.trim().toUpperCase() : e.target.value.trim(); saveNet(n);
      if (k === 'name') refreshNet(true); else applyNetToForm();
    }, 350);
    form.addEventListener('input', function (e) { if (e.target.hasAttribute && e.target.hasAttribute('data-net')) onInput(e); });
    refreshNet();
  }

  // ================================================================== 信标模式：NCDXF/IARU 国际信标（时刻表在 calc.js，有测试）
  // 记录页顶部的“信标”：实时显示 5 个频点正在发的信标；点一个就把呼号、频率、模式、网格填进表单（守听），
  // 再点最低听到的功率档写进备注；下面可展开各信标各波段的收听记录
  var Bcn = { heard: null, timer: null, step: '' };
  function beaconState() { return Object.assign({ on: false, grid: false }, store('beacon') || {}); }
  function saveBeacon(b) { store('beacon', b); }
  function beaconOff() { var b = beaconState(); b.on = false; saveBeacon(b); renderBeacon(); }
  function bcnKey(call, band) { return call + '|' + band; }
  function loadBeaconHeard() {
    return api('GET', '/api/beacons').then(function (r) { Bcn.heard = {}; (r.heard || []).forEach(function (h) { Bcn.heard[bcnKey(h.call, h.band)] = h; }); drawBeaconGrid(); }).catch(function () {});
  }
  function renderBeacon() {
    var b = beaconState(), strip = $('#beacon-strip'), btn = $('[data-beacon-toggle]', Log.form);
    if (!strip || !btn) return;
    btn.setAttribute('aria-pressed', String(b.on)); btn.classList.toggle('on', b.on);
    strip.hidden = !b.on;
    clearInterval(Bcn.timer);
    if (!b.on) return;
    strip.innerHTML = '<div class="bcn-now" data-bcn-now></div>' +
      _('<div class="bcn-steps"><span class="field-label">最低听到</span><div class="seg seg-sm" role="radiogroup" aria-label="最低听到的功率档">') +
        [['call', _('只听到呼号')], ['100', '100 W'], ['10', '10 W'], ['1', '1 W'], ['0.1', '0.1 W']].map(function (x) {
          return '<button type="button" role="radio" data-bcn-step="' + x[0] + '" aria-checked="' + String(Bcn.step === x[0]) + '">' + x[1] + '</button>';
        }).join('') + '</div></div>' +
      '<details class="bcn-more"' + (b.grid ? ' open' : '') + _('><summary>收听记录（各信标 × 波段）</summary><div class="tl-table-wrap" tabindex="0" role="region" aria-label="表格（可左右滚动）"><table class="tl-table bcn-grid" data-bcn-grid></table></div></details>') +
      _('<p class="net-hint">点正在发的信标，把它填进下面的表单（记为守听，CW），再选最低听到的功率档、填收听报告后保存。每个台 10 秒：22 WPM 的呼号，然后 100 W、10 W、1 W、0.1 W 四个 1 秒长划；') +
        _('3 分钟轮一遍，从 UTC 整 3 分钟开始。按本机时钟计算，系统时间要准；部分信标可能停播。</p>');
    drawBeaconNow(); drawBeaconGrid();
    if (!Bcn.heard) loadBeaconHeard();
    Bcn.timer = setInterval(function () { if (!document.body.contains(strip) || strip.hidden || $('#view-log').hidden) return; drawBeaconNow(); }, 1000);
  }
  function drawBeaconNow() {
    var el = $('[data-bcn-now]'); if (!el) return;
    var now = new Date(), list = QSOCalc.beaconsNow(now), me = gridBox(Log.form.elements.my_grid.value || myGrid()), cur = Log.form.elements.call.value.trim().toUpperCase();
    el.innerHTML = '<div class="bcn-clock">UTC ' + hm(now) + ':' + ('0' + now.getUTCSeconds()).slice(-2) + '</div>' + list.map(function (x) {
      var b = x.beacon, p = me ? QSOCalc.pathInfo(me, gridBox(b.grid)) : null;
      return '<button type="button" class="bcn-row' + (cur === b.call ? ' sel' : '') + '" data-bcn-pick="' + b.call + '" data-band="' + x.band.idx + '">' +
        '<span class="bcn-f mono">' + x.band.mhz.toFixed(3) + '</span><span class="bcn-b">' + x.band.band + '</span>' +
        '<b class="bcn-c mono">' + b.call + '</b><span class="bcn-p">' + esc(b.place) + (p ? ' · ' + fmtKm(p.km) + ' · ' + Math.round(p.bearing) + '°' : '') + '</span>' +
        '<span class="bcn-t"><i data-style="--w:' + (x.sec * 10) + '%"></i>' + (10 - x.sec) + _(' 秒</span></button>');
    }).join('');
    $$('[data-bcn-cell]').forEach(function (c) { c.classList.remove('now'); });
    list.forEach(function (x) { var c = $('[data-bcn-cell="' + bcnKey(x.beacon.call, x.band.band) + '"]'); if (c) c.classList.add('now'); });
  }
  function drawBeaconGrid() {
    var t = $('[data-bcn-grid]'); if (!t) return;
    var bands = QSOCalc.BEACON_BANDS, heard = Bcn.heard || {};
    t.innerHTML = _('<thead><tr><th>信标</th>') + bands.map(function (b) { return '<th>' + b.band + '</th>'; }).join('') + '</tr></thead><tbody>' +
      QSOCalc.BEACONS.map(function (b) {
        return '<tr><th><b class="mono">' + b.call + '</b><span>' + esc(b.place) + '</span></th>' + bands.map(function (bd) {
          var h = heard[bcnKey(b.call, bd.band)];
          return '<td><button type="button" class="bcn-cell' + (h ? ' heard' : '') + '" data-bcn-cell="' + bcnKey(b.call, bd.band) + '" data-bcn-pick="' + b.call + '" data-band="' + bd.idx + '" title="' +
            (h ? _('听到 {0} 次，最近 {1} UTC', [h.n, h.last.slice(0, 16)]) : _('还没听到')) + '">' + (h ? '✓' + (h.n > 1 ? '<i>' + h.n + '</i>' : '') : '') + '</button></td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody>';
  }
  function beaconNote() {
    return _('NCDXF/IARU 信标{0}', [Bcn.step ? ' · ' + (Bcn.step === 'call' ? _('只听到呼号') : _('最低听到 ') + Bcn.step + _(' W 档')) : '']);
  }
  // 把信标填进表单（守听、CW、频率、网格、备注）
  function fillBeacon(call, bandIdx) {
    var form = Log.form, L = form.elements, b = QSOCalc.beaconByCall(call), bd = QSOCalc.BEACON_BANDS[bandIdx];
    if (!b) return;
    if (L.qso_type.value !== 'SWL') { var sw = $('[data-seg="qso_type"] [data-v="SWL"]', form); if (sw) sw.click(); }
    if (L.via.value) { var dv = $('[data-seg="via"] [data-v=""]', form); if (dv) dv.click(); }
    L.call.value = b.call; L.call.dispatchEvent(new Event('input', { bubbles: true }));
    if (bd) { L.freq.value = fmtFreq(bd.mhz); L.freq.dispatchEvent(new Event('input', { bubbles: true })); L.band.value = bd.band; }
    ensureOption(L.mode, 'CW'); L.mode.value = 'CW'; L.mode.dispatchEvent(new Event('change'));
    L.grid.value = b.grid;
    L.comment.value = beaconNote();
    applyState(form); drawBeaconNow();
  }
  function initBeacon() {
    var form = Log.form;
    form.addEventListener('click', function (e) {
      var t, b = beaconState();
      if (e.target.closest('[data-beacon-toggle]')) {
        b.on = !b.on; saveBeacon(b);
        if (b.on) {
          if (contestState().on) { var c = contestState(); c.on = false; saveContest(c); form.elements.contest_id.value = ''; form.elements.stx.value = ''; form.elements.srx.value = ''; renderContest(); }
          if (netState().on) { var n = netState(); n.on = false; saveNet(n); form.elements.net.value = ''; renderNet(); }
          var sw = $('[data-seg="qso_type"] [data-v="SWL"]', form); if (sw && form.elements.qso_type.value !== 'SWL') sw.click();
          ensureOption(form.elements.mode, 'CW'); form.elements.mode.value = 'CW'; form.elements.mode.dispatchEvent(new Event('change'));
        }
        renderBeacon();
        return;
      }
      if ((t = e.target.closest('[data-bcn-pick]'))) { fillBeacon(t.getAttribute('data-bcn-pick'), +t.getAttribute('data-band')); return; }
      if ((t = e.target.closest('[data-bcn-step]'))) {
        Bcn.step = Bcn.step === t.getAttribute('data-bcn-step') ? '' : t.getAttribute('data-bcn-step');
        $$('[data-bcn-step]', form).forEach(function (x) { x.setAttribute('aria-checked', String(x.getAttribute('data-bcn-step') === Bcn.step)); });
        if (QSOCalc.beaconByCall(form.elements.call.value.trim())) form.elements.comment.value = beaconNote();
        return;
      }
    });
    form.addEventListener('toggle', function (e) { if (e.target.classList && e.target.classList.contains('bcn-more')) { var b = beaconState(); b.grid = e.target.open; saveBeacon(b); } }, true);
    renderBeacon();
  }

  // ================================================================== 只能守听的台：NCDXF/IARU 国际信标、国家授时中心（BPM / BPL / BPC）
  // 输入这些呼号时：自动改为守听并锁定（不能切回“通联”），补全模式、频率、对方位置和设备；你手动改过的栏目不会被覆盖。
  // 授时台资料只写有把握的部分：地点、频率、发播方式；功率、天线、播发时段以国家授时中心公布为准。
  var TIME_STATIONS = {
    BPM: { name: _('国家授时中心 BPM 短波授时台'), province: '陕西省', city: '渭南市', district: '蒲城县', grid: 'OM44', mode: 'AM', freqs: [2.5, 5, 10, 15], def: 10,
      rig: _('短波授时发射机'), note: _('国家授时中心 BPM 短波授时：秒信号与 UTC / UT1 时号，整点前后有呼号和语音报时') },
    BPL: { name: _('国家授时中心 BPL 长波授时台'), province: '陕西省', city: '渭南市', district: '蒲城县', grid: 'OM44', mode: '', freqs: [0.1], def: 0.1,
      rig: _('长波授时发射机'), note: _('国家授时中心 BPL 长波授时：100 kHz，罗兰 C 制式脉冲') },
    BPC: { name: _('国家授时中心 BPC 低频时码台'), province: '河南省', city: '商丘市', district: '', grid: 'OM94', mode: 'AM', freqs: [0.0685], def: 0.0685,
      rig: _('低频时码发射机'), note: _('国家授时中心 BPC 低频时码：68.5 kHz 调幅时间码（电波钟用）') }
  };
  // 4U1UN 既是联合国总部电台又是 NCDXF 信标：只有在信标频点上才按信标处理
  function beaconCall(call) {
    var bc = window.QSOCalc && QSOCalc.beaconByCall(call);
    if (bc && bc.call === '4U1UN' && !(Log.form && QSOCalc.beaconBand(Log.form.elements.freq.value))) return null;
    return bc;
  }
  function swlStation(call) {
    var c = String(call || '').trim().toUpperCase();
    var bc = beaconCall(c);
    if (bc) return { kind: 'beacon', call: bc.call, name: _('NCDXF / IARU 国际信标 · {0}', [bc.place]), landmark: bc.place, grid: bc.grid, mode: 'CW',
      freqs: QSOCalc.BEACON_BANDS.map(function (b) { return b.mhz; }), def: 14.1, rig: _('NCDXF / IARU 信标发射机'), antenna: _('多波段垂直天线'), pwr: '100',
      note: _('NCDXF/IARU 信标'), beacon: bc };
    var t = TIME_STATIONS[c];
    if (t) return Object.assign({ kind: 'time', call: c, landmark: t.name }, t);
    return null;
  }
  // 现在应该填的频率：当前频率已经是它的频点就不动；否则按当前波段找最近的频点；都没有就用默认频点
  function swlFreq(sp, els) {
    var f = toolFloat(els.freq.value);
    if (f != null && sp.freqs.some(function (x) { return Math.abs(x - f) < 0.0015; })) return null;
    if (f != null && f > 0) { var near = sp.freqs.slice().sort(function (a, b) { return Math.abs(a - f) - Math.abs(b - f); })[0]; if (Math.abs(near - f) / f < 0.25) return near; }
    return sp.def;
  }
  function applySwlStation() {
    var form = Log.form, els = form.elements, sp = swlStation(els.call.value), prev = Log.swlSt;
    var qbtn = $('[data-seg="qso_type"] [data-v=""]', form);
    if (!sp) {
      if (!prev) return;
      // 换成了普通呼号：解锁；当初是自动改成守听的就改回通联；自动填的栏目如果没被改过就清掉
      Log.swlSt = null; if (qbtn) { qbtn.disabled = false; qbtn.title = ''; }
      Object.keys(prev.filled).forEach(function (k) { if (els[k] && els[k].value === prev.filled[k]) els[k].value = ''; });
      if (prev.autoType && els.qso_type.value === 'SWL' && qbtn) qbtn.click();
      if (prev.prevMode != null && els.mode.value === prev.setMode) { ensureOption(els.mode, prev.prevMode); els.mode.value = prev.prevMode; els.mode.dispatchEvent(new Event('change')); }
      applyState(form);
      return;
    }
    if (prev && prev.call === sp.call) return;
    // 从一个特殊台直接换到另一个：“原来是不是通联”“原来的模式”沿用最早的
    var st = { call: sp.call, filled: {}, autoType: prev ? prev.autoType : els.qso_type.value !== 'SWL', prevMode: prev ? prev.prevMode : els.mode.value, setMode: '' };
    if (prev) Object.keys(prev.filled).forEach(function (k) { if (els[k] && els[k].value === prev.filled[k]) els[k].value = ''; });   // 从一个特殊台换到另一个
    Log.swlSt = st;
    if (els.qso_type.value !== 'SWL') { var sw = $('[data-seg="qso_type"] [data-v="SWL"]', form); if (sw) sw.click(); }
    if (els.via.value) { var dv = $('[data-seg="via"] [data-v=""]', form); if (dv) dv.click(); }
    if (qbtn) { qbtn.disabled = true; qbtn.title = sp.kind === 'beacon' ? _('信标只发不收，只能记为守听') : _('授时台只发不收，只能记为守听'); }
    var fill = function (k, v) { if (v == null || v === '' || !els[k]) return; if (!els[k].value || (prev && prev.filled[k] === els[k].value)) { els[k].value = v; st.filled[k] = v; } };
    if (sp.mode) { ensureOption(els.mode, sp.mode); if (els.mode.value !== sp.mode) { els.mode.value = sp.mode; els.mode.dispatchEvent(new Event('change')); } st.setMode = sp.mode; }
    else st.setMode = els.mode.value;
    var nf = swlFreq(sp, els);
    if (nf != null) { els.freq.value = fmtFreq(nf); els.freq.dispatchEvent(new Event('input', { bubbles: true })); st.filled.freq = els.freq.value; var b = bandFromFreq(els.freq.value); els.band.value = b || ''; }
    fill('grid', sp.grid); fill('rig', sp.rig); fill('antenna', sp.antenna); fill('rx_pwr', sp.pwr);
    if (sp.province) { fill('province', sp.province); fill('city', sp.city); fill('district', sp.district); }
    fill('landmark', sp.landmark);
    if (!new RegExp(sp.note.split(' ')[0]).test(els.comment.value)) { var c0 = els.comment.value; els.comment.value = (sp.note + (c0 ? ' ' + c0 : '')).trim(); st.filled.comment = els.comment.value; }
    applyState(form); applyPlace(form); updatePlaceSummary(form);
  }

  // ================================================================== 特殊呼号：NCDXF/IARU 国际信标、BR 中继台
  function specialCallCard(r) {
    var els = Log.form.elements, call = r.call || '', st = formState(Log.form);
    var bc = beaconCall(call), fame = fameCard(r);
    if (bc) return beaconCard(bc, st) + fame;
    var ts = TIME_STATIONS[call];
    if (ts) return timeCard(ts);
    if (/^BR\d[A-Z]{1,4}$/.test(call)) return brCard(call, st);
    return fame;
  }
  function beaconCard(bc, st) {
    {
      var swl = st.type === 'SWL';
      return '<div class="special-card">' + icon('i-wave') + _('<div><b>NCDXF / IARU 国际信标</b> · ') + esc(bc.place) + ' · <span class="mono">' + bc.grid + '</span>' +
        _('<p>信标只发不收，不能通联。听到了请记为“守听”：14.100 / 18.110 / 21.150 / 24.930 / 28.200 MHz 每 3 分钟轮一遍，每个台 10 秒——呼号后面是 100 W、10 W、1 W、0.1 W 四个长划，') +
        _('能听到最低哪一档就是很好的传播参考。</p>') +
        _('<p class="special-lock">已自动改为守听并锁定；模式、频率、对方位置和设备已补全（手动改过的不会被覆盖）。</p>') +
        _('<button type="button" class="link-btn" data-beacon-open>打开信标模式（看现在谁在发）</button></div></div>');
    }
  }
  function timeCard(ts) {
    {
      return '<div class="special-card">' + icon('i-clock') + '<div><b>' + esc(ts.name) + '</b> · ' + esc([ts.province, ts.city, ts.district].join(' ').trim()) +
        _('<p>授时台只发不收，不能通联，听到了记为“守听”。频率：') + ts.freqs.map(function (f) { return f < 1 ? fixed(f * 1000, f * 1000 % 1 ? 1 : 0) + ' kHz' : fixed(f, f % 1 ? 1 : 0) + ' MHz'; }).join('、') + '。' + esc(ts.note) + '。</p>' +
        _('<p class="special-lock">已自动改为守听并锁定，频率、位置已补全。播发时段、功率以国家授时中心公布为准。</p></div></div>');
    }
  }
  // BR + 区号 + 后缀：国内绝大多数是中继台
  function brCard(call, st) {
    {
      return '<div class="special-card">' + icon('i-tower') + '<div><b>' + esc(call) + _(' 多半是中继台</b>') +
        _('<p>BR 开头的呼号在国内绝大多数分配给中继台。通过中继通联时，呼号栏填<em>对方台</em>的呼号，中继台填在“中继名称”里') +
        (st.via === 'RPT' ? '。' : _('，方式选“中继”。')) + _('如果确实是和这个台本身通联（例如它是普通台），忽略这条提示即可。</p>') +
        '<button type="button" class="btn btn-ghost btn-sm" data-br-move="' + esc(call) + '">' + (st.via === 'RPT' ? _('移到中继名称') : _('改为通过 {0} 中继', [esc(call)])) + '</button></div></div>';
    }
  }

  // ================================================================== 著名呼号、稀有实体、卫星（资料在 famous.js）
  var FAME_TAG = { space: 't-space', dx: 't-dx', hist: 't-hist', org: 't-org', hq: 't-org' };
  function fameEntry(call) { return window.QSOFamous ? QSOFamous.byCall(call) : null; }
  function fameRare(dxcc) { return window.QSOFamous && dxcc ? QSOFamous.rare(dxcc) : null; }
  function formTs() { var e = Log.form.elements; return (e.date.value || '') + ' ' + (e.time.value || ''); }
  function fameKv(kv) { return kv && kv.length ? '<dl class="fame-kv">' + kv.map(function (x) { return '<dt>' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd>'; }).join('') + '</dl>' : ''; }
  function fameWarn(msg) { return msg ? '<p class="fame-warn">' + icon('i-alert') + '<span>' + esc(msg) + '</span></p>' : ''; }
  function fameCard(r) {
    var f = fameEntry(r.call), rare = fameRare(r.dxcc), html = '';
    if (!f && !rare) return '';
    var seen = r.dxcc_count ? _('已通联过这个实体 {0} 次。', [r.dxcc_count]) : _('你还没有通联过这个实体。');
    if (f) {
      var chk = QSOFamous.checkDate(f, formTs()), kv = (f.kv || []).slice();
      if (f.kind === 'hq') { var nx = QSOFamous.nextIaru(); kv.push([Date.now() >= nx[0] ? _('本次') : _('下一次'), _('{0} UTC 起', [new Date(nx[0]).toISOString().slice(0, 16).replace('T', ' ')])]); }
      var m = f.more || {}, more = fameKv(m.kv) +
        (m.tl ? '<ul class="fame-tl">' + m.tl.map(function (x) { return '<li><time>' + esc(x[0]) + '</time>' + esc(x[1]) + '</li>'; }).join('') + '</ul>' : '') +
        (m.p || []).map(function (x) { return '<p>' + esc(x) + '</p>'; }).join('') +
        (f.mem ? '<p class="fame-mem">' + icon('i-book') + _('部分内容据爱好者回忆，尚无公开档案佐证</p>') : '') +
        _('<p class="fame-src">资料：') + esc(f.src) + '</p>';
      html = '<div class="fame-h"><b>' + esc(f.title) + '</b>' + f.tags.map(function (t, i) { return '<span class="fame-tag' + (i ? '' : ' ' + FAME_TAG[f.kind]) + '">' + esc(t) + '</span>'; }).join('') + '</div>' +
        '<p class="fame-one">' + esc(f.one) + (rare ? ' ' + seen : '') + '</p>' + fameKv(kv) + fameWarn(chk && !chk.ok && chk.msg) +
        (f.sat ? '<button type="button" class="link-btn" data-fame-sat="' + esc(f.sat) + _('">按卫星通联填写（') + esc(f.sat) + '）</button>' : '') +
        '<details class="fame-more"><summary>' + (f.kind === 'space' ? _('更多频率与说明') : _('历史与资料')) + '</summary>' + more + '</details>';
      return '<div class="special-card fame" data-fame>' + icon(f.icon) + '<div>' + html + '</div></div>';
    }
    return '<div class="special-card fame" data-fame>' + icon('i-flag') + _('<div><div class="fame-h"><b>稀有 DXCC 实体</b><span class="fame-tag t-dx">稀有</span></div>') +
      '<p class="fame-one">' + esc(r.country || rare.name) + _('长期少有电台活动，通联机会难得。') + seen + '</p></div></div>';
  }
  // 改日期、时间后只更新卡片里的核对结果
  function refreshFameCard() {
    var el = $('#lookup [data-fame]');
    if (!el || !Log.lookup) return;
    var open = !!$('details[open]', el), w = document.createElement('div');
    w.innerHTML = fameCard(Log.lookup);
    if (!w.firstElementChild) return;
    if (w.firstElementChild.innerHTML === el.innerHTML.replace(/ open=""/g, '')) return;   // 内容没变就不换（换了会吃掉正在进行的点击）
    if (open) { var d = $('details', w); if (d) d.open = true; }
    el.parentNode.replaceChild(w.firstElementChild, el);
  }
  function fameBadge(q) {
    var f = fameEntry(q.call), out = '';
    if (f) {
      out = '<span class="mini-tag fame ' + FAME_TAG[f.kind] + '" title="' + esc(f.title) + '">' + esc(f.badge) + '</span>';
      var c = QSOFamous.checkDate(f, q.ts);
      if (c && !c.ok) out += '<span class="mini-tag bad" title="' + esc(c.msg) + _('">待核实</span>');
    } else if (fameRare(q.dxcc)) out = _('<span class="mini-tag fame t-dx" title="稀有 DXCC 实体">稀有</span>');
    return out;
  }

  // ---- 卫星：选了已知卫星就写卡、补频率，并锁定能用的模式
  function satCardHtml(sat, F, mode) {
    var lin = sat.type === 'lin', md = F.satModes(sat);
    var rng = function (v) { return Array.isArray(v) ? fmtFreq(v[0]) + '–' + fmtFreq(v[1]) : fmtFreq(v); };
    var up = rng(sat.up) + (lin ? (sat.inv ? ' LSB' : ' USB') : ' FM') + (sat.tone ? _(' · 亚音 {0}', [sat.tone]) : '');
    var down = rng(sat.down) + (lin ? ' USB' : ' FM');
    return '<div class="special-card fame sat-card">' + icon('i-sat') + '<div><div class="fame-h"><b>' + esc(sat.name) + '</b>' +
      '<span class="fame-tag t-space">' + (lin ? _('线性转发{0}', [sat.inv ? _('（反相）') : '']) : _('FM 中继')) + '</span><span class="fame-tag">' + esc(sat.mode) + '</span>' +
      '<span class="fame-tag ' + (sat.st === 'ok' ? 't-hist' : 't-dx') + '">' + (sat.st === 'ok' ? _('正常') : _('不稳定')) + '</span></div>' +
      fameKv([[_('上行'), up], [_('下行'), down]]) + (sat.note ? '<p class="fame-one">' + esc(sat.note) + '</p>' : '') +
      (mode && !md.ok(mode) ? '<p class="fame-warn">' + icon('i-alert') + '<span>' + esc(sat.name) + _(' 通常用 ') + esc(md.text) + '，' + esc(mode) + _(' 不常见，请确认</span></p>') : '') +
      _('<p class="special-lock">已按这颗卫星填好模式和') + (lin ? _('通带中点') : '') + _('频率，请按多普勒实际收发修改；用其他模式也可以照记。卫星状态变化快，以 AMSAT 状态页为准（') + esc(F.SATS_CHECKED) + _(' 核对）。</p></div></div>');
  }
  function applySatellite() {
    var form = Log.form, els = form.elements, F = window.QSOFamous, slot = $('[data-satcard]', form);
    if (!F || !slot) return;
    var on = formState(form).via === 'SAT', name = els.sat_name.value.trim().toUpperCase(), sat = on ? F.sat(name) : null, prev = Log.satSt;
    if (!sat) {
      Log.satSt = null;
      if (prev) Object.keys(prev.filled).forEach(function (k) { if (els[k] && els[k].value === prev.filled[k]) els[k].value = ''; });
      slot.innerHTML = on && name && F.OLD_SATS.indexOf(name) >= 0
        ? '<div class="special-card fame sat-card">' + icon('i-sat') + '<div><div class="fame-h"><b>' + esc(name) + _('</b><span class="fame-tag">已失效</span></div><p class="fame-one">这颗卫星已不在 AMSAT 在用列表上，只用于补记旧通联。</p></div></div>') : '';
      return;
    }
    var md = F.satModes(sat);
    if (!prev || prev.name !== sat.name) {
      var st = { name: sat.name, md: md, filled: {} };
      if (prev) Object.keys(prev.filled).forEach(function (k) { if (els[k] && els[k].value === prev.filled[k]) els[k].value = ''; });
      var fill = function (k, v) { if (v == null || v === '' || !els[k]) return; if (!els[k].value) { els[k].value = v; st.filled[k] = els[k].value; } };
      fill('sat_mode', sat.mode); fill('freq', fmtFreq(F.mid(sat.up))); fill('freq_rx', fmtFreq(F.mid(sat.down))); fill('ctcss', sat.tone);
      if (st.filled.freq) { var b = bandFromFreq(els.freq.value); if (b) els.band.value = b; }
      Log.satSt = st;
      // 刚选中这颗卫星时按它的常用模式填一次；之后用户换模式只提醒
      if (!md.ok(els.mode.value)) { ensureOption(els.mode, md.def); els.mode.value = md.def; els.mode.dispatchEvent(new Event('change')); }
    }
    Log.satSt.md = md;
    slot.innerHTML = satCardHtml(sat, F, els.mode.value);
  }
  function initSpecialCalls() {
    var form = Log.form, E = form.elements;
    E.call.addEventListener('input', debounce(applySwlStation, 200));
    // 4U1UN：调到信标频点才按信标处理
    E.freq.addEventListener('input', debounce(function () {
      if (/^4U1UN$/.test(E.call.value.trim().toUpperCase())) { applySwlStation(); if (Log.lookup) renderLookup(Log.lookup); }
    }, 250));
    var sat = debounce(applySatellite, 150);
    E.sat_name.addEventListener('input', sat); E.sat_name.addEventListener('change', sat); E.sat_name.addEventListener('combopick', sat);
    form.addEventListener('statechange', applySatellite);
    // 卫星：换成不常见的模式时提醒一句（不拦），卡片上也标出来
    E.mode.addEventListener('change', function () {
      var st = Log.satSt;
      if (!st) return;
      applySatellite();
      if (!st.md.ok(E.mode.value)) toast(_('{0} 通常用 {1}，{2} 不常见，请确认', [st.name, st.md.text, E.mode.value]), 'warn');
    });
    ['date', 'time'].forEach(function (k) { E[k].addEventListener('change', refreshFameCard); E[k].addEventListener('input', debounce(refreshFameCard, 300)); });
    form.addEventListener('click', function (e) {
      if (Log.swlSt && e.target.closest('[data-seg="qso_type"] [data-v=""]')) { e.preventDefault(); e.stopPropagation(); toast(_('这个台只发不收，只能记为守听'), 'warn'); }
    }, true);
    $('#lookup').addEventListener('click', function (e) {
      var t;
      if (e.target.closest('[data-beacon-open]')) { if (!beaconState().on) { var tg = $('[data-beacon-toggle]', form); if (tg) tg.click(); } return; }
      if ((t = e.target.closest('[data-fame-sat]'))) {
        if (formState(form).via !== 'SAT') { var sb = $('[data-seg="via"] [data-v="SAT"]', form); if (sb) sb.click(); }
        form.elements.sat_name.value = t.getAttribute('data-fame-sat');
        applySatellite();
        toast(_('已改为卫星通联：{0}', [t.getAttribute('data-fame-sat')]));
        return;
      }
      if (e.target.closest('[data-beacon-swl]')) {
        var els = form.elements, bc = QSOCalc.beaconByCall(els.call.value.trim());
        if (!bc) return;
        var sw = $('[data-seg="qso_type"] [data-v="SWL"]', form); if (sw) sw.click();
        ensureOption(els.mode, 'CW'); els.mode.value = 'CW'; els.mode.dispatchEvent(new Event('change'));
        // 已经在某个信标频点（或波段）上就对准它；否则留给自己填
        var fb = QSOCalc.beaconBand(els.freq.value) || QSOCalc.BEACON_BANDS.filter(function (b) { return b.band === els.band.value; })[0];
        if (fb) { els.freq.value = fmtFreq(fb.mhz); els.freq.dispatchEvent(new Event('input', { bubbles: true })); els.band.value = fb.band; }
        if (!els.grid.value) els.grid.value = bc.grid;
        if (!/NCDXF/.test(els.comment.value)) els.comment.value = (_('NCDXF/IARU 信标 {0}', [els.comment.value])).trim();
        applyState(form); refreshDupe();
        toast(_('已改为守听；记下收听报告，备注里可写听到的最低功率档'));
        return;
      }
      if ((t = e.target.closest('[data-br-move]'))) {
        var call = t.getAttribute('data-br-move'), els2 = form.elements;
        if (formState(form).via !== 'RPT') { var rb = $('[data-seg="via"] [data-v="RPT"]', form); if (rb) rb.click(); }
        var hit = matchRepeater(call);
        els2.rpt_name.value = hit ? call + (hit.place ? ' ' + hit.place.split(' ').slice(-1)[0] : '') : call;
        if (hit) fillRepeater(form, hit);
        els2.call.value = ''; els2.call.dispatchEvent(new Event('input', { bubbles: true }));
        els2.call.focus();
        toast(hit ? _('已填入中继 {0} 的频率和亚音；请填对方呼号', [call]) : _('已填入中继名称；请填对方呼号（频率、亚音按实际填）'));
      }
    });
  }

  // ================================================================== 电台联动：WSJT-X 自动记录 / CAT
  var Live = { seq: null, timer: null, lastRig: '', link: null };

  // 电台 / WSJT-X 报告的模式 -> 本程序的模式
  function rigMode(m, current) {
    var u = String(m || '').toUpperCase().replace(/\s+/g, '');
    var digital = MODE_GROUPS[2][1].indexOf(current) >= 0;
    if (MODE_NAMES[u] && u !== 'USB' && u !== 'LSB') return u;           // WSJT-X：FT8、FT4、Q65…
    if (/^(PKT|DATA|DIG)|-D$|^D-?[UL]$|USB-?D|LSB-?D/.test(u)) return digital ? current : 'FT8';
    if (/^(USB|LSB)$/.test(u)) return 'SSB';
    if (/^CW/.test(u)) return 'CW';
    if (/^(RTTY|FSK)/.test(u)) return 'RTTY';
    if (/^(W?FM|FMN|FM-N|NFM)/.test(u)) return 'FM';
    if (/^AM/.test(u)) return 'AM';
    return '';
  }

  function applyRig(rig) {
    var chip = Log.form && $('[data-rig-chip]', Log.form);
    if (!chip) return;
    if (!rig) { chip.hidden = true; return; }
    var follow = store('followRig') !== false;
    chip.hidden = false;
    chip.classList.toggle('off', !follow);
    chip.title = follow ? _('正在跟随电台频率与模式，点击暂停') : _('已暂停跟随电台，点击恢复');
    chip.innerHTML = '<i class="dot"></i><span class="src">' + esc(rig.source === 'rigctld' || rig.source === 'flrig' ? _('电台') : rig.source) + '</span>' +
      '<b>' + esc(Number(rig.freq).toFixed(rig.freq < 30 ? 3 : 4)) + '</b><span>' + esc(rig.mode || '') + '</span>' + (follow ? '' : _('<em>已暂停</em>'));
    var key = rig.freq + '|' + rig.mode;
    if (!follow || key === Live.lastRig) return;
    Live.lastRig = key;                         // 电台没变化时不覆盖手动修改
    var els = Log.form.elements;
    if (els.via.value === 'RPT' || els.via.value === 'SAT') return;  // 异频时不自动改
    els.freq.value = String(Number(rig.freq.toFixed(6)));
    els.freq.dispatchEvent(new Event('input', { bubbles: true }));
    var m = rigMode(rig.mode, els.mode.value);
    if (m && m !== els.mode.value) { els.mode.value = m; els.mode.dispatchEvent(new Event('change', { bubbles: true })); }
  }

  function pollLive() {
    clearTimeout(Live.timer);
    if ($('#shell').hidden) return;
    var busy = App.view === 'log' && !document.hidden;
    api('GET', '/api/live' + (Live.seq != null ? '?since=' + Live.seq : '')).then(function (r) {
      if (App.offline) { setOffline(false); syncOutbox(); }
      var first = Live.seq == null;
      Live.seq = r.seq;
      Live.link = r;
      if (!first && r.events.length) {
        var added = r.events.filter(function (e) { return e.status === 'added'; });
        added.slice().reverse().forEach(function (e) { toast(_('{0} 已记录 {1} {2}', [e.source, e.call, [e.band, e.mode].filter(Boolean).join(' ')])); });
        r.events.filter(function (e) { return e.status === 'duplicate'; }).forEach(function (e) { toast(_('{0} 重复，已跳过', [e.call]), 'warn'); });
        r.events.filter(function (e) { return e.status === 'error'; }).forEach(function (e) { toast(_('自动记录失败：{0}', [e.message || e.call]), 'err'); });
        if (added.length) { if (App.view === 'log') loadRecent(); if (App.view === 'book') loadBook(true); }
      }
      if (Log.form) applyRig(Log.live ? r.rig : null);
      Live.timer = setTimeout(pollLive, (r.wsjtx || r.cat) ? (busy ? 2000 : 6000) : 20000);
    }, function () { Live.timer = setTimeout(pollLive, 10000); });
  }

  function loadLinkage() {
    return api('GET', '/api/linkage').then(function (r) { App.linkage = r; renderLinkage(); return r; });
  }

  function agoText(sec) { return sec < 60 ? _('{0} 秒前', [sec]) : sec < 3600 ? _('{0} 分钟前', [Math.round(sec / 60)]) : _('{0} 小时前', [Math.round(sec / 3600)]); }

  function renderLinkage() {
    var L = App.linkage;
    if (!L || !$('#wsjtx-form')) return;
    var w = L.wsjtx, st = L.wsjtx_status, c = L.cat;
    var wf = $('#wsjtx-form'), cf = $('#cat-form');
    wf.elements.enabled.checked = !!w.enabled;
    wf.elements.skip_dupes.checked = w.skip_dupes !== false;
    wf.elements.allow.value = w.allow || '';
    var sel = wf.elements.profile;
    sel.innerHTML = _('<option value="">跟随第一个台站配置</option>') + (App.settings.profiles || []).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(dn(p.name)) + '</option>';
    }).join('');
    sel.value = w.profile || '';
    var stat;
    if (!w.enabled) stat = lsn('idle', _('未启用'));
    else if (st.error) stat = lsn('bad', esc(st.error));
    else if (st.client && st.client.ago < 90) stat = lsn('live', _('已连接 ') + esc(st.client.id) + (st.client.version ? ' ' + esc(st.client.version) : '') + '（' + esc(st.client.addr) + '，' + agoText(st.client.ago) + '）');
    else stat = lsn('wait', _('正在监听 UDP {0}，等待 WSJT-X / JTDX 发来数据', [st.port]));
    $('#wsjtx-status').innerHTML = stat;
    $('#wsjtx-port').textContent = st.port;
    $('#wsjtx-events').innerHTML = st.events.length ? st.events.slice(0, 8).map(function (e) {
      var t = { added: _('已记录'), duplicate: _('重复跳过'), error: _('失败') }[e.status];
      return '<li class="' + e.status + '"><span class="c">' + esc(e.call || '—') + '</span><span>' + esc([e.band, e.mode].filter(Boolean).join(' ')) + '</span><span class="s">' + t + '</span><span class="t">' + fmtLocal(new Date(e.at * 1000).toISOString()).slice(11) + '</span></li>';
    }).join('') : _('<li class="none">还没有自动记录</li>');

    cf.elements.enabled.checked = !!c.enabled;
    $$('[data-cat-type]', cf).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-cat-type') === c.type)); });
    cf.elements.host.value = c.host || '';
    cf.elements.port.value = c.port || '';
    var cs = L.cat_status, rs;
    if (!c.enabled) rs = lsn('idle', _('未启用'));
    else if (cs.state) rs = lsn('live', esc(Number(cs.state.freq).toFixed(6)) + ' MHz · ' + esc(cs.state.mode || '—'));
    else rs = cs.error ? lsn('bad', esc(cs.error)) : lsn('wait', _('正在连接…'));
    $('#cat-status').innerHTML = rs;
  }

  function initLinkage() {
    var wf = $('#wsjtx-form'), cf = $('#cat-form');
    if (!wf) return;
    wf.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('.form-error', wf); err.textContent = '';
      api('PUT', '/api/linkage', { wsjtx: { enabled: wf.elements.enabled.checked, skip_dupes: wf.elements.skip_dupes.checked,
        profile: wf.elements.profile.value, allow: wf.elements.allow.value } }).then(function (r) {
        App.linkage = r; renderLinkage(); toast(_('已保存 WSJT-X 设置')); pollLive();
      }, function (e2) { err.textContent = e2.message; });
    });
    function catData() {
      var t = $('[data-cat-type][aria-checked="true"]', cf);
      return { enabled: cf.elements.enabled.checked, type: t ? t.getAttribute('data-cat-type') : 'rigctld',
        host: cf.elements.host.value.trim(), port: cf.elements.port.value.trim() };
    }
    $$('[data-cat-type]', cf).forEach(function (b) {
      b.addEventListener('click', function () {
        $$('[data-cat-type]', cf).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
        var p = cf.elements.port;
        if (!p.value || p.value === '4532' || p.value === '12345') p.value = b.getAttribute('data-cat-type') === 'flrig' ? '12345' : '4532';
      });
    });
    cf.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('.form-error', cf); err.textContent = '';
      api('PUT', '/api/linkage', { cat: catData() }).then(function (r) {
        App.linkage = r; renderLinkage(); toast(_('已保存电台联动设置')); pollLive();
        setTimeout(loadLinkage, 2500);
      }, function (e2) { err.textContent = e2.message; });
    });
    $('#cat-test').addEventListener('click', function () {
      var b = this, err = $('.form-error', cf); err.textContent = '';
      b.disabled = true;
      api('POST', '/api/linkage/test/cat', catData()).then(function (r) {
        b.disabled = false; toast(_('连接成功：{0} MHz {1}', [r.freq.toFixed(6), r.mode || '']));
      }, function (e2) { b.disabled = false; err.textContent = e2.message; });
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('[data-rig-chip]')) return;
      store('followRig', store('followRig') === false);
      Live.lastRig = '';
      if (Live.link) applyRig(Live.link.rig);
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) pollLive(); });
  }

  // ================================================================== 在线服务
  var Online = { cfg: null, cache: {} };
  var ONLINE_SPEC = [
    { k: 'hamqth', desc: _('免费呼号查询（需 HamQTH 账号）'), fields: [['user', _('用户名')], ['password', _('密码')]],
      flags: [['auto', _('输入呼号时自动查询')]], test: true },
    { k: 'eqsl', desc: _('下载收件箱里的电子 QSL 确认'), fields: [['user', _('用户名')], ['password', _('密码')], ['nickname', _('QTH 昵称（可选）')]],
      sync: true, test: true },
    { k: 'lotw', desc: _('下载 LoTW 确认（上传仍用 TQSL）'), fields: [['user', _('用户名')], ['password', _('密码')]],
      sync: true, test: true }
  ];

  function loadOnline() {
    return api('GET', '/api/online').then(function (c) { Online.cfg = c; renderOnline(); return c; }).catch(function () {});
  }

  function fmtLocal(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return iso;
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function renderOnline() {
    var box = $('#online-services');
    if (!box || !Online.cfg) return;
    box.innerHTML = ONLINE_SPEC.map(function (sp) {
      var c = Online.cfg[sp.k] || {}, on = !!c.enabled;
      var last = c.last_sync ? _('上次同步 {0}{1}', [fmtLocal(c.last_sync), c.last_result ? _(' · 新确认 ') + c.last_result.updated + _(' 条') : '']) : (sp.sync ? _('尚未同步') : '');
      return '<section class="svc' + (on ? ' on' : '') + '" data-svc="' + sp.k + '">' +
        '<header class="svc-head"><div><h3>' + esc(c.label || sp.k) + '</h3><p>' + esc(sp.desc) + '</p></div>' +
        '<label class="switch"><input type="checkbox" data-o="enabled"' + (on ? ' checked' : '') + ' aria-label="' + esc(_('启用 {0}', [c.label || sp.k])) + '"><span class="switch-ui"></span></label></header>' +
        '<div class="svc-body">' + sp.fields.map(function (f) {
          var secret = f[0] === 'password', has = secret && c.has_password;
          return '<label class="field"><span class="field-label">' + f[1] + (has ? _('<span class="saved-chip">已保存</span>') : '') + '</span>' +
            '<input class="input' + (secret ? '' : ' mono') + '" data-o="' + f[0] + '" type="' + (secret ? 'password' : 'text') + '" maxlength="' + (secret ? 100 : 60) + '"' +
            ' autocomplete="' + (secret ? 'new-password' : 'off') + '" spellcheck="false" autocapitalize="off"' +
            (secret ? ' placeholder="' + (has ? _('留空则不修改') : '') + '"' : ' value="' + esc(c[f[0]] || '') + '"') + '></label>';
        }).join('') +
        (sp.flags || []).map(function (f) {
          return '<label class="switch"><input type="checkbox" data-o="' + f[0] + '"' + (c[f[0]] !== false ? ' checked' : '') + '><span class="switch-ui"></span><span>' + f[1] + '</span></label>';
        }).join('') + '</div>' +
        '<footer class="svc-foot"><span class="svc-last">' + esc(last) + '</span><div class="btn-row">' +
        (sp.test ? '<button type="button" class="btn btn-ghost btn-sm" data-online-test="' + sp.k + '"' + (c.has_password ? '' : _(' disabled title="先保存用户名和密码"')) + _('>测试</button>') : '') +
        (sp.sync ? '<button type="button" class="btn btn-ghost btn-sm" data-online-sync="' + sp.k + '"' + (on ? '' : _(' disabled title="先启用并保存"')) + '>' + icon('i-down') + _('同步确认</button>') : '') +
        '</div></footer></section>';
    }).join('');
    $$('[data-o="enabled"]', box).forEach(function (cb) {
      cb.addEventListener('change', function () { cb.closest('.svc').classList.toggle('on', cb.checked); });
    });
  }

  function readOnline() {
    var out = {};
    $$('.svc', $('#online-services')).forEach(function (sec) {
      var o = {};
      $$('[data-o]', sec).forEach(function (el) { o[el.getAttribute('data-o')] = el.type === 'checkbox' ? el.checked : el.value.trim(); });
      if (!o.password) o.password = undefined;
      out[sec.getAttribute('data-svc')] = o;
    });
    return out;
  }

  function initOnline() {
    var form = $('#online-form');
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('.form-error', form);
      err.textContent = '';
      api('PUT', '/api/online', readOnline()).then(function (c) {
        Online.cfg = c; Online.cache = {}; renderOnline(); toast(_('已保存在线服务设置'));
      }, function (e2) { err.textContent = e2.message; });
    });
    form.addEventListener('click', function (e) {
      var t = e.target.closest('[data-online-test]'), sy = e.target.closest('[data-online-sync]');
      if (!t && !sy) return;
      var btn = t || sy, svc = btn.getAttribute(t ? 'data-online-test' : 'data-online-sync');
      var label = (Online.cfg[svc] || {}).label || svc, text = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = t ? _('测试中…') : _('同步中…');
      var done = function () { btn.disabled = false; btn.innerHTML = text; };
      if (t) {
        api('POST', '/api/online/test/' + svc).then(function (r) { done(); toast(r.message); }, function (e2) { done(); toast(e2.message, 'err'); });
        return;
      }
      api('POST', '/api/online/sync/' + svc).then(function (r) {
        var box = $('#sync-result');
        box.hidden = false;
        box.innerHTML = '<strong>' + esc(label) + '</strong>' + (r.since ? _('（{0} 以来）', [esc(r.since)]) : _('（全部）')) +
          _('：下载 <strong>') + r.total + _('</strong> 条确认，匹配 <strong>') + r.matched + _('</strong>，新确认 <strong>') + r.updated +
          _('</strong>，此前已确认 ') + r.already + _('，未匹配 ') + (r.unmatched_count || 0) +
          (r.unmatched.length ? _('<details><summary>查看未匹配</summary><ul>') + r.unmatched.map(function (u) { return '<li>' + esc(u) + '</li>'; }).join('') + '</ul></details>' : '');
        toast(_('{0} 同步完成：新确认 {1} 条', [label, r.updated]));
        loadOnline();
      }, function (e2) { done(); toast(e2.message, 'err'); });
    });
  }

  // 记录页：HamQTH 查询，只填空白字段
  function callbookEnabled() {
    var c = Online.cfg && Online.cfg.hamqth;
    return !!(c && c.enabled && c.auto !== false);
  }

  function callbook(call, seq, force) {
    if (!force && !callbookEnabled()) return;
    var key = call.toUpperCase();
    var p = Online.cache[key] || (Online.cache[key] = api('GET', '/api/callbook?call=' + encodeURIComponent(key)));
    p.then(function (r) {
      if (seq !== Log.lookupSeq || !Log.lookup) return;
      renderCallbook(r);
    }, function (err) {
      Online.cache[key] = null;
      if (seq !== Log.lookupSeq) return;
      var el = $('#callbook');
      if (el) el.innerHTML = '<p class="cb-err">' + icon('i-alert') + '<span>' + esc(err.message) + '</span></p>';
    });
  }

  function renderCallbook(r) {
    var el = $('#callbook'), els = Log.form.elements;
    if (!el) return;
    if (!r.found) { el.innerHTML = _('<p class="cb-none">HamQTH 未收录 ') + esc(r.call) + '</p>'; return; }
    var d = r.data, filled = [];
    var cn = /^中国/.test(Log.lookup.country || '') || /^中国/.test(d.country || '');
    var fill = { name: d.name, grid: d.grid, qsl_via: d.qsl_via };
    if (!cn) fill.city = d.city;
    Object.keys(fill).forEach(function (k) {
      if (!fill[k] || !els[k] || els[k].value) return;
      els[k].value = fill[k];
      Log.prefilled[k] = fill[k];
      filled.push(k);
    });
    updatePlaceSummary(Log.form);
    var tags = [];
    if (d.lotw) tags.push('LoTW');
    if (d.eqsl) tags.push('eQSL');
    if (d.qsl_bureau) tags.push(_('卡片局'));
    if (d.qsl_direct) tags.push(_('直邮'));
    el.innerHTML = '<div class="cb-head"><span class="cb-src">HamQTH' + (r.cached ? _(' · 缓存') : '') + '</span>' +
      (tags.length ? '<span class="cb-tags">' + tags.map(function (t) { return '<i>' + esc(t) + '</i>'; }).join('') + '</span>' : '') + '</div>' +
      '<dl class="cb-facts">' +
      (d.name ? _('<dt>姓名</dt><dd>') + esc(d.name) + (d.nick && d.nick !== d.name ? ' <span class="cb-nick">(' + esc(d.nick) + ')</span>' : '') + '</dd>' : '') +
      (d.qth ? '<dt>QTH</dt><dd>' + esc(d.qth) + '</dd>' : '') +
      (d.grid ? _('<dt>网格</dt><dd class="mono">') + esc(d.grid) + '</dd>' : '') +
      (d.qsl_via ? _('<dt>QSL 经由</dt><dd class="mono">') + esc(d.qsl_via) + '</dd>' : '') +
      (d.iota ? '<dt>IOTA</dt><dd class="mono">' + esc(d.iota) + '</dd>' : '') +
      '</dl>' + (filled.length ? _('<p class="prefill-note">已从 HamQTH 填入空白的') + filled.map(function (k) {
        return { name: _('姓名'), grid: _('网格'), qsl_via: _('QSL 经由'), city: _('城市') }[k];
      }).join('、') + '</p>' : '');
  }

  function initRestore() {
    var pick = $('#restore-pick'), file = $('#restore-file');
    if (!pick) return;
    pick.addEventListener('click', function () { file.click(); });
    file.addEventListener('change', function () {
      var f = file.files[0]; file.value = '';
      if (!f) return;
      if (f.size > 2 * 1024 * 1024 * 1024) { toast(_('备份文件过大（上限 2 GB）'), 'err'); return; }
      ask(_('从备份恢复？'), _('将用“{0}”替换当前全部记录和设置{1}。当前数据会先另存到 data/backups/。恢复后可能需要用备份里的密码重新登录。', [f.name, /\.zip$/i.test(f.name) ? _('以及图片库') : '']), _('恢复'), true).then(function (ok) {
        if (!ok) return;
        var prog = $('#restore-progress'), bar = $('i', prog), xhr = new XMLHttpRequest();
        prog.hidden = false; bar.style.width = '0%';
        xhr.open('POST', '/api/restore');
        xhr.setRequestHeader('X-Requested-With', 'QSOLog');
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.upload.onprogress = function (e) { if (e.lengthComputable) bar.style.width = (e.loaded / e.total * 90).toFixed(0) + '%'; };
        xhr.onload = function () {
          prog.hidden = true;
          var r = {}; try { r = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
          if (xhr.status !== 200) { toast(r.error || _('恢复失败（{0}）', [xhr.status]), 'err'); return; }
          toast(_('已恢复 {0} 条记录{1}，原数据已另存为 {2}。请用备份里的密码重新登录', [r.qsos, r.images ? _('和图片库') : '', r.saved_as]));
          setTimeout(function () { location.reload(); }, 2600);
        };
        xhr.onerror = function () { prog.hidden = true; toast(_('上传失败，请检查网络'), 'err'); };
        xhr.send(f);
      });
    });
  }

  // 没有电池时钟的设备（如树莓派）断网开机时系统时间可能不准：和本机时间差超过 2 分钟就提示
  // ================================================================== 系统提示（数据库自检、供电、空间）与“关于”
  function showSysWarn(list) {
    var box = $('#sys-warn');
    if (!box) return;
    var day = utcParts().date, muted = store('sysWarnMute') || {};
    box.innerHTML = (list || []).filter(function (w) { return w.level === 'err' || muted[w.key] !== day; }).map(function (w) {
      return '<div class="clock-warn' + (w.level === 'err' ? ' is-err' : '') + '" role="alert">' + icon('i-alert') + '<span>' + esc(w.text) + '</span>' +
        (w.level === 'err' ? '' : '<button type="button" class="link-btn" data-warn-mute="' + esc(w.key) + _('">今天不再提示</button>')) + '</div>';
    }).join('');
    $$('[data-warn-mute]', box).forEach(function (b) {
      b.addEventListener('click', function () { var m = store('sysWarnMute') || {}; m[b.getAttribute('data-warn-mute')] = day; store('sysWarnMute', m); b.parentNode.remove(); });
    });
  }
  function fmtBytes(n) {
    if (n == null) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(1) + ' GB';
  }
  function fmtDur(s) {
    if (s < 3600) return _('{0} 分钟', [Math.max(1, Math.round(s / 60))]);
    if (s < 86400) return _('{0} 小时', [(s / 3600).toFixed(1)]);
    return _('{0} 天 {1} 小时', [Math.floor(s / 86400), Math.round((s % 86400) / 3600)]);
  }
  function fmtEpoch(t) { return t ? new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '—'; }
  function loadAbout() {
    var grid = $('#about-grid');
    if (!grid) return;
    var t0 = Date.now();
    api('GET', '/api/about').then(function (a) { App.about = a; renderAbout(a, (t0 + Date.now()) / 2000); showSysWarn(a.warnings); },
      function (e) { grid.innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; });
  }
  function renderAbout(a, clientNow) {
    var R = a.runtime, D = a.db, M = a.memory, P = a.power, S = a.security, B = a.backup;
    $('#about-sub').textContent = _('QSO Log · 版本 {0}', [a.version]);
    var chk = P.check || {}, sup = P.supply, disk = P.disk;
    var lowDisk = disk && disk.free < P.low_disk;
    var pState = !chk.ok ? 'err' : (sup && (sup.now || sup.since_boot)) || lowDisk ? 'warn' : 'ok';
    var pLabel = { ok: _('正常'), warn: _('需要注意'), err: _('发现问题') }[pState];
    var pLines = [];
    pLines.push(_('WAL 日志 · 每次保存立即写入（{0}）', [P.synchronous]));
    pLines.push(chk.ok ? _('启动{0}自检通过{1}', [chk.kind === 'full' ? _('完整') : _('快速'), chk.ms != null ? _('（{0} ms）', [chk.ms]) : '']) : _('自检发现问题：{0}', [(chk.detail || '').slice(0, 60)]));
    if (P.unclean) pLines.push(_('本次启动前检测到异常关机（可能是断电），数据已检查'));
    else if (P.events && P.events.length) pLines.push(_('最近一次异常关机：{0}', [fmtEpoch(P.events[0].at)]));
    else pLines.push(_('上次为正常关机'));
    var supply = !sup ? '' : sup.now ? _('正在欠压！请检查电源') : sup.since_boot ? _('开机以来出现过欠压，建议更换电源') : _('供电正常，未检测到欠压');
    var drift = Math.round(a.now - clientNow), driftText = Math.abs(drift) < 120 ? _('与这台设备一致') : _('比这台设备{0}{1}', [drift > 0 ? _('快 ') : _('慢 '), fmtDur(Math.abs(drift))]);
    var host = [R.model, R.cpus ? _('{0} 核', [R.cpus]) : '', R.docker ? 'Docker · ' + R.os : R.os].filter(Boolean).join(' · ');
    var cells = [
      [_('已运行'), fmtDur(a.now - a.started), _('自 {0}', [fmtEpoch(a.started)])],
      [_('运行环境'), 'Python ' + R.python + ' · ' + R.arch, host],
      [_('数据库'), fmtBytes(D.size + D.wal), 'SQLite ' + D.sqlite + (D.wal ? _(' · 日志 {0}', [fmtBytes(D.wal)]) : '')],
      [_('数据量'), _('{0} 条通联', [D.qsos.toLocaleString()]), (D.swl ? _('守听 {0} · ', [D.swl]) : '') + D.calls.toLocaleString() + _(' 个呼号 · ') + D.images + _(' 张图片') + (D.images ? '（' + fmtBytes(D.image_bytes) + '）' : '')],
      [_('内存'), fmtBytes(M.rss), _('{0}主机共 {1}{2}', [M.limit ? _('上限 {0} · ', [fmtBytes(M.limit)]) : '', fmtBytes(M.host_total), M.host_available ? _('，可用 {0}', [fmtBytes(M.host_available)]) : ''])],
      [_('数据库结构'), _('第 {0} 版', [D.schema]), _('{0} · 升级前自动备份', [D.schema >= D.schema_latest ? _('已是最新') : _('待升级')])],
      [_('断电保护'), '<span class="about-pill ' + pState + '">' + icon(pState === 'ok' ? 'i-check' : 'i-alert') + pLabel + '</span>', pLines.join('<br>'), true],
      [_('服务器时间'), fmtEpoch(a.now).replace(' UTC', '') + ' UTC', _('{0} · 记录以这台设备的时间为准', [driftText])],
      [_('安全'), _('{0} · 登录保护', [S.https ? 'HTTPS' : _('HTTP（未加密）')]), _('登录有效 ') + S.cookie_days + _(' 天 · ') + _(S.login_limit) + _(' · 当前 ') + D.sessions + _(' 个登录<br>单次上传 ≤ ') + fmtBytes(S.max_upload) + (S.allowed_hosts.length ? _(' · 允许域名 {0}', [esc(S.allowed_hosts.join('、'))]) : ''), true],
      [_('最近备份'), B.latest ? B.latest.time + ' UTC' : _('还没有'), _('共 ') + B.count + _(' 份，保留 ') + B.keep + _(' 份 · 每天自动备份<br>完整备份（含图片）请在“数据”页下载'), true],
      [_('存储空间'), disk ? _('{0} 可用', [fmtBytes(disk.free)]) : '—', disk ? _('共 {0}{1}', [fmtBytes(disk.total), lowDisk ? _(' · <b class="bad-text">空间不足</b>') : _(' · 充足')]) : '', true],
      [_('硬件'), R.temp != null ? 'CPU ' + R.temp + ' °C' : '—', [esc(supply), R.temp != null ? (R.temp >= 80 ? _('温度过高，会降频') : R.temp >= 70 ? _('温度偏高，建议加散热') : _('温度正常')) : ''].filter(Boolean).join(' · ') || _('这台设备没有提供温度与供电信息'), true]
    ];
    $('#about-grid').innerHTML = cells.map(function (c) {
      var isHtml = c[3], val = c[0] === '断电保护' ? c[1] : esc(c[1]);
      return '<div class="about-cell"><div class="about-k">' + esc(c[0]) + '</div><div class="about-v">' + val + '</div><div class="about-s">' + (isHtml ? c[2] : esc(c[2])) + '</div></div>';
    }).join('');
  }

  // ================================================================== MCP（让 AI 助手读写日志）
  var Mcp = { data: null, guide: 'start', client: 'json' };
  var MCP_KEY_PH = _('qsolog_你的密钥');
  function mcpUrl(sse) { return location.origin + (sse ? '/mcp/sse' : '/mcp'); }
  function fmtDay(t) { return t ? new Date(t * 1000).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '-') : ''; }
  function fmtAgo(t) {
    if (!t) return _('从未使用');
    var s = Date.now() / 1000 - t;
    if (s < 60) return _('刚刚');
    if (s < 3600) return _('{0} 分钟前', [Math.floor(s / 60)]);
    if (s < 86400) return _('{0} 小时前', [Math.floor(s / 3600)]);
    if (s < 86400 * 30) return _('{0} 天前', [Math.floor(s / 86400)]);
    return fmtDay(t);
  }
  function loadMcp() {
    api('GET', '/api/mcp').then(function (d) { Mcp.data = d; renderMcpKeys(); renderMcpGuide(); },
      function (e) { $('#mcp-keys').innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; });
  }
  function renderMcpKeys() {
    var keys = Mcp.data.keys, box = $('#mcp-keys');
    if (!keys.length) {
      box.innerHTML = '<div class="mcp-empty">' + icon('i-link') + _('<p>还没有密钥。点右上角“生成新密钥”，再按下面的指南把它填进 AI 客户端。</p></div>');
      return;
    }
    box.innerHTML = _('<table class="mcp-table"><thead><tr><th>名称</th><th>权限</th><th>到期</th><th>最近使用</th><th>状态</th><th><span class="sr-only">操作</span></th></tr></thead><tbody>') +
      keys.map(function (k) {
        return '<tr><td><b>' + esc(k.name) + '</b><code>' + esc(k.prefix) + '…</code></td>' +
          '<td><span class="mcp-chip ' + (k.scope === 'write' ? 'w' : 'r') + '">' + (k.scope === 'write' ? _('读写') : _('只读')) + '</span></td>' +
          '<td>' + (k.expires ? esc(fmtDay(k.expires)) : _('永不过期')) + '</td>' +
          '<td>' + esc(fmtAgo(k.last_used)) + (k.last_used && k.last_ip ? '<small>' + esc(k.last_ip) + _(' · 共 ') + k.uses + _(' 次</small>') : '') + '</td>' +
          '<td><span class="mcp-state ' + k.status + '">' + (k.status === 'active' ? _('有效') : _('已过期')) + '</span></td>' +
          '<td class="mcp-act"><button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-mcp-revoke="' + k.id + _('">吊销</button></td></tr>');
      }).join('') + '</tbody></table>';
  }
  function mcpSnippet(client, key) {
    var k = key || MCP_KEY_PH, url = mcpUrl(), hdr = { Authorization: 'Bearer ' + k };
    var J = function (o) { return JSON.stringify(o, null, 2); };
    switch (client) {
      case 'claude': return { label: _('命令行'), code: 'claude mcp add --transport http qso-log ' + url + ' \\\n  --header "Authorization: Bearer ' + k + '"',
        notes: [_('在终端里运行。加上 <code>--scope user</code> 对所有项目生效。'), _('运行 <code>claude mcp list</code> 可以看到 qso-log 已连接。')] };
      case 'codex': return { label: '~/.codex/config.toml', code: '[mcp_servers.qso-log]\nurl = "' + url + '"\nhttp_headers = { "Authorization" = "Bearer ' + k + '" }',
        notes: [_('需要支持 Streamable HTTP 的较新版本 Codex。')] };
      case 'cursor': return { label: '~/.cursor/mcp.json', code: J({ mcpServers: { 'qso-log': { url: url, headers: hdr } } }),
        notes: [_('也可以放在项目目录的 <code>.cursor/mcp.json</code> 里，只对这个项目生效。')] };
      case 'vscode': return { label: '.vscode/mcp.json', code: J({ servers: { 'qso-log': { type: 'http', url: url, headers: hdr } } }),
        notes: [_('在 Copilot Chat 的 Agent 模式下使用。')] };
      case 'cherry': return { label: _('在设置里填写'), code: _('类型：可流式传输的 HTTP（streamableHttp）\nURL：') + url + _('\n请求头：Authorization=Bearer ') + k,
        notes: [_('Cherry Studio：设置 → MCP 服务器 → 添加服务器，按上面三项填写，保存后启用。')] };
      case 'sse': return { label: _('mcpServers 格式'), code: J({ mcpServers: { 'qso-log': { type: 'sse', url: mcpUrl(true), headers: hdr } } }),
        notes: [_('仅用于不支持 Streamable HTTP 的旧客户端；客户端向 <code>') + esc(location.origin) + _('/mcp/messages</code> 发送消息。')] };
      default: return { label: _('mcpServers 格式'), code: J({ mcpServers: { 'qso-log': { type: 'http', url: url, headers: hdr } } }),
        notes: [_('适用于大多数支持 mcpServers 配置的客户端。有的客户端把 type 写作 <code>streamableHttp</code> 或 <code>streamable-http</code>。')] };
    }
  }
  var MCP_CLIENTS = [['json', _('通用 JSON')], ['claude', 'Claude Code'], ['codex', 'Codex'], ['cursor', 'Cursor'], ['vscode', 'VS Code'], ['cherry', 'Cherry Studio'], ['sse', _('SSE（旧版）')]];
  function codeBlock(label, code) {
    return '<div class="code-block"><div class="code-head"><span>' + esc(label) + '</span><button type="button" class="btn btn-ghost btn-sm" data-copy="' + esc(code) + '">' + icon('i-copy') + _('复制</button></div><pre>') + esc(code) + '</pre></div>';
  }
  function renderMcpGuide() {
    var box = $('#mcp-guide'), t = Mcp.guide;
    $$('[data-mg]').forEach(function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-mg') === t)); });
    var tools = (Mcp.data && Mcp.data.tools) || [];
    $('[data-mg="tools"]').textContent = _('工具列表（{0}）', [tools.length || 13]);
    if (t === 'tools') {
      box.innerHTML = _('<p class="muted mcp-lead">只读密钥只能使用查询类工具；读写密钥还可以新增、修改和删除通联记录。</p><div class="mcp-tools">') + tools.map(function (x) {
        return '<div class="mcp-tool"><div class="mcp-tool-h"><code>' + esc(x.name) + '</code><b>' + esc(x.title) + '</b><span class="mcp-chip ' + (x.scope === 'write' ? 'w' : 'r') + '">' +
          (x.scope === 'write' ? (x.destructive ? _('读写 · 会删除') : _('读写')) : _('只读')) + '</span></div><p>' + esc(x.description) + '</p></div>';
      }).join('') + '</div>';
      return;
    }
    if (t === 'examples') {
      var ex = [
        [_('查询'), [_('JA1ABC 以前和我联络过吗？用过哪些波段？'), _('我上个月一共通联了多少个国家？哪个波段最多？'), _('全国 34 个省级行政区里，我还差哪几个没通联？'), _('列出 11 月所有还没收到确认的 FT8 通联。')]],
        [_('计算与检查'), [_('从我家到 PM95 有多远？天线该朝哪个方向？'), _('我用 50 W 在 14.2 MHz 发射，合规吗？'), _('现在太阳通量和 K 指数怎么样，适合上短波吗？')]],
        [_('记录（需要读写密钥）'), [_('刚和 BG7ABC 在 145.500 FM 通联，互报 59，对方叫小王，在深圳，帮我记一下。'), _('把刚才那条记录的功率改成 5 W。'), _('导出 2026 年 11 月的 ADIF，我要上传到 LoTW。')]]
      ];
      box.innerHTML = _('<p class="muted mcp-lead">接入后直接用中文对 AI 说就行。下面是一些例子：</p>') + ex.map(function (g) {
        return '<h3 class="mcp-sub">' + esc(g[0]) + '</h3><ul class="mcp-ex">' + g[1].map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
      }).join('') + _('<p class="hint-text">AI 新增、修改、删除记录前，通常会先把内容给你确认；请看清再同意。</p>');
      return;
    }
    if (t === 'security') {
      var notes = [
        [_('密钥等同于密码'), _('只读密钥能看到全部通联记录；读写密钥还能新增、修改、删除记录。只给需要的权限，设置有效期，不用的及时吊销。')],
        [_('数据会发给 AI 服务'), _('AI 客户端会把查询到的日志内容交给它使用的大模型处理。如果用的是云端模型，这些内容会发送到模型提供商；不希望数据离开本机，请使用本地模型。')],
        [_('尽量在内网或 HTTPS 下使用'), _('用 http 地址时，密钥在网络中是明文传输的。建议只在内网或 VPN（如 Tailscale）中使用，或者为 QSO Log 配置 HTTPS。')],
        [_('删除无法撤销'), _('通过 MCP 删除的记录不能在网页里撤销，只能从每日自动备份恢复。')],
        [_('密钥只显示一次'), _('服务器只保存密钥的哈希值，丢了只能重新生成。备份文件里不含 MCP 密钥，从备份恢复后需要重新生成。')],
        [_('MCP 能做的事有限'), _('只能查询和读写通联记录、查看台站概况（不含证件编号）；不能修改密码、设置、在线服务账号，也不能下载备份。')],
        [_('异常时立即吊销'), _('每个密钥都记录最近使用时间和来源 IP；连续用错密钥会被暂时锁定。发现可疑使用，立即在上面吊销。')]
      ];
      box.innerHTML = '<div class="mcp-sec">' + notes.map(function (n) { return '<div><h3>' + esc(n[0]) + '</h3><p>' + esc(n[1]) + '</p></div>'; }).join('') + '</div>';
      return;
    }
    var sn = mcpSnippet(Mcp.client), local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
    box.innerHTML =
      '<ol class="mcp-steps">' +
        _('<li><h3>生成密钥</h3><p>点右上角“生成新密钥”。只查询选“只读”；需要 AI 帮你记录、修改通联时选“读写”。密钥只显示一次，请立即保存。</p></li>') +
        _('<li><h3>填入 AI 客户端</h3>') +
          _('<div class="mcp-kv"><span>服务地址</span><code>') + esc(mcpUrl()) + '</code><button type="button" class="btn btn-ghost btn-sm" data-copy="' + esc(mcpUrl()) + '">' + icon('i-copy') + _('复制</button></div>') +
          _('<div class="mcp-kv"><span>认证请求头</span><code>Authorization: Bearer ') + esc(MCP_KEY_PH) + '</code></div>' +
          (local ? _('<p class="hint-text">AI 客户端在别的电脑上时，请把地址里的 ') + esc(location.hostname) + _(' 换成服务器的局域网 IP。</p>') : '') +
          _('<div class="seg seg-sm mcp-clients" role="tablist" aria-label="客户端">') + MCP_CLIENTS.map(function (c) {
            return '<button type="button" role="tab" data-mcp-client="' + c[0] + '" aria-selected="' + String(Mcp.client === c[0]) + '">' + c[1] + '</button>';
          }).join('') + '</div>' + codeBlock(sn.label, sn.code) +
          '<ul class="mcp-notes">' + sn.notes.map(function (n) { return '<li>' + n + '</li>'; }).join('') +
          _('<li>把 <code>') + esc(MCP_KEY_PH) + _('</code> 换成第 1 步生成的完整密钥。</li></ul></li>') +
        _('<li><h3>试一试</h3><p>重启或刷新 AI 客户端后，对它说：“用 qso-log 查一下我最近 5 条通联”。更多说法见“对话示例”。</p></li>') +
      '</ol>';
  }
  function openMcpCreate() {
    var box = $('#mcpbox');
    $('#mcpbox-title').textContent = _('生成 MCP 密钥');
    $('#mcpbox-body').innerHTML =
      _('<label class="field"><span class="field-label">名称</span><input class="input" id="mcp-name" maxlength="40" placeholder="例如：笔记本上的 Claude"></label>') +
      _('<div class="field"><span class="field-label">权限</span><div class="mcp-choice" role="radiogroup" aria-label="权限" id="mcp-scope">') +
        _('<button type="button" role="radio" data-v="read" aria-checked="true"><b>只读</b><span>只能查询日志和统计</span></button>') +
        _('<button type="button" role="radio" data-v="write" aria-checked="false"><b>读写</b><span>还可以新增、修改、删除记录</span></button></div></div>') +
      _('<div class="field"><span class="field-label">有效期</span><div class="seg" role="radiogroup" aria-label="有效期" id="mcp-days">') +
        [[30, _('30 天')], [90, _('90 天')], [365, _('1 年')], [0, _('永不过期')]].map(function (x) {
          return '<button type="button" role="radio" data-v="' + x[0] + '" aria-checked="' + String(x[0] === 90) + '">' + x[1] + '</button>';
        }).join('') + '</div></div>';
    $('#mcpbox-foot').innerHTML = _('<button type="button" class="btn btn-ghost" data-close>取消</button><button type="button" class="btn btn-primary" id="mcp-create">生成</button>');
    box.hidden = false;
    setTimeout(function () { $('#mcp-name').focus(); }, 30);
  }
  function showMcpKey(r) {
    $('#mcpbox-title').textContent = _('密钥已生成');
    var sn = mcpSnippet('json', r.key), cc = mcpSnippet('claude', r.key);
    $('#mcpbox-body').innerHTML =
      '<div class="mcp-warn">' + icon('i-alert') + _('<span>密钥<b>只显示这一次</b>，关闭后无法再查看。请现在复制保存（例如粘贴进 AI 客户端的配置）。</span></div>') +
      '<div class="mcp-key"><code id="mcp-key-text">' + esc(r.key) + '</code><button type="button" class="btn btn-primary btn-sm" data-copy="' + esc(r.key) + '">' + icon('i-copy') + _('复制密钥</button></div>') +
      '<p class="muted">' + esc(r.name) + ' · ' + (r.scope === 'write' ? _('读写') : _('只读')) + ' · ' + (r.expires ? _('有效期至 {0}', [esc(fmtDay(r.expires))]) : _('永不过期')) + '</p>' +
      _('<p class="mcp-sub">已填好密钥的配置</p>') + codeBlock(_('Claude Code 命令行'), cc.code) + codeBlock(_('通用 JSON（mcpServers）'), sn.code);
    $('#mcpbox-foot').innerHTML = _('<button type="button" class="btn btn-primary" data-close>我已保存</button>');
  }
  function initMcp() {
    var box = $('#mcpbox');
    if (!box) return;
    $('#mcp-new').addEventListener('click', openMcpCreate);
    var close = function () { box.hidden = true; $('#mcpbox-body').innerHTML = ''; };
    box.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) { close(); return; }
      var opt = e.target.closest('#mcp-scope [data-v], #mcp-days [data-v]');
      if (opt) { $$('[data-v]', opt.parentNode).forEach(function (x) { x.setAttribute('aria-checked', String(x === opt)); }); return; }
      if (e.target.closest('#mcp-create')) {
        var btn = $('#mcp-create');
        btn.disabled = true;
        api('POST', '/api/mcp/keys', { name: $('#mcp-name').value.trim(), scope: $('#mcp-scope [aria-checked="true"]').getAttribute('data-v'),
          days: +$('#mcp-days [aria-checked="true"]').getAttribute('data-v') }).then(function (r) { showMcpKey(r); loadMcp(); },
          function (err) { btn.disabled = false; toast(err.message, 'err'); });
      }
    });
    box.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    $('#mcp-guide-tabs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-mg]');
      if (b) { Mcp.guide = b.getAttribute('data-mg'); renderMcpGuide(); }
    });
    document.addEventListener('click', function (e) {
      var c = e.target.closest('[data-mcp-client]');
      if (c) { Mcp.client = c.getAttribute('data-mcp-client'); renderMcpGuide(); return; }
      var cp = e.target.closest('[data-copy]');
      if (cp) {
        var text = cp.getAttribute('data-copy');
        copyText(text).then(function (ok) {
          if (ok) { toast(_('已复制{0}', [text.length <= 24 && !/\n/.test(text) ? ' ' + text : ''])); return; }
          $('#jsonbox-text').value = text; $('#jsonbox').hidden = false;
          setTimeout(function () { $('#jsonbox-text').select(); }, 30);
        });
        return;
      }
      var rv = e.target.closest('[data-mcp-revoke]');
      if (rv) {
        var k = (Mcp.data.keys || []).filter(function (x) { return String(x.id) === rv.getAttribute('data-mcp-revoke'); })[0];
        ask(_('吊销密钥“{0}”？', [k ? k.name : '']), _('吊销后立即失效，使用这个密钥的 AI 客户端将无法再访问日志。'), _('吊销'), true).then(function (ok) {
          if (!ok) return;
          api('DELETE', '/api/mcp/keys/' + rv.getAttribute('data-mcp-revoke')).then(function () { toast(_('已吊销')); loadMcp(); }, function (err) { toast(err.message, 'err'); });
        });
      }
    });
  }

  // ================================================================== 账号与安全
  var Acct = { data: null };
  function loadAccount() {
    api('GET', '/api/passkeys').then(function (d) { Acct.data = d; renderAccount(); }, function () {});
  }
  function renderAccount() {
    var d = Acct.data;
    $('#acct-admin').textContent = d.admin === '管理员' ? _('管理员') : d.admin;   // 服务器在没有姓名和呼号时给的默认称呼
    $('#acct-sub').textContent = _('网页需要登录才能使用；登录保持 {0} 天，每次使用自动续期', [d.session_days]);
    var here = d.items.filter(function (k) { return k.current; }), others = d.items.length - here.length;
    var supported = window.PublicKeyCredential && window.isSecureContext && !d.unavailable;
    $('#pk-title').textContent = here.length ? _('这个地址已添加 {0} 把通行密钥', [here.length]) : _('用通行密钥登录');
    $('#pk-desc').textContent = !window.PublicKeyCredential ? _('这个浏览器不支持通行密钥。')
      : d.unavailable ? _('{0}。', [d.unavailable])
      : _('用指纹、面容或设备密码登录，不用输密码，也不怕钓鱼网站。苹果、安卓、Windows 都支持，同一账号的设备之间还能自动同步。');
    $('#pk-add').disabled = !supported;
    var list = d.items.slice().sort(function (a, b) { return (b.current - a.current) || (a.created - b.created); });
    $('#pk-list').innerHTML = list.length ? '<ul class="pk-list">' + list.map(function (k) {
      return '<li data-pk="' + esc(k.id) + '"><span class="pk-key">' + icon('i-key') + '</span><div class="pk-main"><div class="pk-name"><b>' + esc(k.name) + '</b>' +
        _('<button type="button" class="icon-btn pk-rename" data-pk-rename aria-label="重命名">') + icon('i-edit') + '</button>' +
        '<span class="pk-tag ' + (k.synced ? 'sync' : '') + '">' + (k.synced ? _('已同步') : _('仅此设备')) + '</span>' +
        (k.current ? '' : '<span class="pk-tag other">' + esc(k.rp_id) + '</span>') + '</div>' +
        _('<p>添加于 ') + esc(fmtDay(k.created)) + ' · ' + (k.last_used ? _('最近使用 {0}', [esc(fmtAgo(k.last_used))]) : _('还没用过')) + '</p></div>' +
        _('<button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-pk-del>删除</button></li>');
    }).join('') + '</ul>' + (others ? _('<p class="hint-text">另有 ') + others + _(' 把属于其他地址（只能在添加时的地址上使用）。</p>') : '') : '';
  }
  function addPasskey() {
    api('POST', '/api/passkeys/options', {}).then(function (o) {
      o.challenge = b64uToBuf(o.challenge);
      o.user.id = b64uToBuf(o.user.id);
      o.excludeCredentials = o.excludeCredentials.map(function (c) { return { type: c.type, id: b64uToBuf(c.id) }; });
      return navigator.credentials.create({ publicKey: o });
    }).then(function (c) { return api('POST', '/api/passkeys', { credential: credJson(c) }); })
      .then(function (k) { toast(_('已添加通行密钥：{0}', [k.name])); loadAccount(); }, function (e) { toast(passkeyErr(e), 'err'); });
  }
  function initAccount() {
    $('#pk-add').addEventListener('click', addPasskey);
    $('#pk-list').addEventListener('click', function (e) {
      var li = e.target.closest('[data-pk]');
      if (!li) return;
      var id = li.getAttribute('data-pk'), k = (Acct.data.items || []).filter(function (x) { return x.id === id; })[0];
      if (e.target.closest('[data-pk-del]')) {
        ask(_('删除通行密钥“{0}”？', [k ? k.name : '']), _('删除后这把通行密钥不能再登录 QSO Log。设备里保存的通行密钥需要在设备的密码管理里另行删除。'), _('删除'), true).then(function (ok) {
          if (ok) api('DELETE', '/api/passkeys/' + encodeURIComponent(id)).then(function () { toast(_('已删除')); loadAccount(); }, function (er) { toast(er.message, 'err'); });
        });
      } else if (e.target.closest('[data-pk-rename]')) {
        var nameEl = $('.pk-name b', li), input = document.createElement('input');
        input.className = 'input pk-input'; input.maxLength = 40; input.value = k ? k.name : '';
        nameEl.replaceWith(input); input.focus(); input.select();
        var done = false, save = function (ok) {
          if (done) return; done = true;
          var v = input.value.trim();
          if (!ok || !v || (k && v === k.name)) { renderAccount(); return; }
          api('PUT', '/api/passkeys/' + encodeURIComponent(id), { name: v }).then(loadAccount, function (er) { toast(er.message, 'err'); renderAccount(); });
        };
        input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); save(true); } if (ev.key === 'Escape') { ev.stopPropagation(); save(false); } });
        input.addEventListener('blur', function () { save(true); });
      }
    });
    $('#password-form').addEventListener('click', function (e) {
      var eye = e.target.closest('[data-pw-eye]');
      if (!eye) return;
      var inp = eye.parentNode.querySelector('input'), show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      eye.setAttribute('aria-label', show ? _('隐藏密码') : _('显示密码'));
      eye.innerHTML = icon(show ? 'i-eye' : 'i-eye-off');
    });
    $('#https-body').addEventListener('click', httpsClick);
    $('#https-body').addEventListener('change', httpsChange);
  }

  // ================================================================== 网页 HTTPS
  var Https = { data: null, tab: 'gen' };
  function loadHttps() { api('GET', '/api/https').then(function (d) { Https.data = d; renderHttps(); }, function () {}); }
  function certCard(c) {
    var role = { leaf: _('网站证书'), intermediate: _('中间证书'), root: _('根证书') }[c.role];
    var chips = function (a) { return a.map(function (x) { return '<code>' + esc(x) + '</code>'; }).join(''); };
    return '<div class="cert-card"><div class="cert-h"><b>' + esc(c.subject.CN || c.subject.O || _('（无名称）')) + '</b><span class="pk-tag">' + role + '</span>' +
      (c.self_signed ? _('<span class="pk-tag warn">自签名</span>') : '') + '</div><dl>' +
      _('<div><dt>签发者（CA）</dt><dd><b>') + esc(c.issuer.CN || '—') + '</b>' + (c.issuer.O ? ' · ' + esc(c.issuer.O) : '') + '</dd></div>' +
      _('<div><dt>有效期</dt><dd><b>') + esc(c.not_before) + _(' 至 ') + esc(c.not_after) + '</b> <span class="' + (c.days_left < 30 ? 'bad-text' : 'muted') + '">（' + (c.days_left >= 0 ? _('还剩 {0} 天', [c.days_left]) : _('已过期')) + '）</span></dd></div>' +
      (c.dns.length ? '<div><dt>SAN · DNS</dt><dd class="chips">' + chips(c.dns) + '</dd></div>' : '') +
      (c.ips.length ? '<div><dt>SAN · IP</dt><dd class="chips">' + chips(c.ips) + '</dd></div>' : '') +
      _('<div><dt>SHA-256 指纹</dt><dd class="chips"><code class="fp">') + esc(c.fingerprint).replace(/:/g, ':<wbr>') + '</code></dd></div></dl></div>';
  }
  function renderHttps() {
    var d = Https.data, box = $('#https-body'), https = 'https://' + d.host;
    var sw = function (key, on, title, desc, disabled) {
      return '<div class="https-row"><div><b>' + title + '</b><p>' + desc + '</p></div><label class="switch"><input type="checkbox" data-https="' + key + '"' + (on ? ' checked' : '') + (disabled ? ' disabled' : '') +
        ' aria-label="' + esc(title) + '"><span class="switch-ui"></span></label></div>';
    };
    var html = sw('enabled', d.enabled, _('开启 HTTPS'), _('HTTP 和 HTTPS 共用当前端口：把地址里的 http 换成 https 就行'), !d.chain.length) +
      (d.enabled && d.active ? '<p class="https-link"><a href="' + esc(https) + '">' + icon('i-link') + _('用 HTTPS 打开：') + esc(https) + '</a>' +
        (d.is_https ? _('<span class="good-text">（你现在就是用 HTTPS 打开的）</span>') : '') + '</p>' : '') +
      (d.error ? '<p class="bad-text">' + esc(d.error) + '</p>' : '') +
      sw('force', d.force, _('强制跳转 HTTPS'), _('用 HTTP 打开页面时自动跳到 HTTPS（本机访问不跳转，方便救急；MCP 接口不跳转）'), !d.enabled) +
      _('<h3 class="acct-h">证书</h3><div class="seg cert-tabs" role="tablist"><button type="button" role="tab" data-https-tab="gen" aria-selected="') + (Https.tab === 'gen') + '">' + icon('i-spark') + _('生成证书</button>') +
      '<button type="button" role="tab" data-https-tab="paste" aria-selected="' + (Https.tab === 'paste') + '">' + icon('i-copy') + _('粘贴证书</button></div>');
    if (Https.tab === 'gen') {
      html += _('<div class="cert-pane"><p class="muted">由“QSO Log 本地 CA”签发，有效期 825 天（iPhone 也认）。在手机、电脑上<b>信任一次本地 CA</b>，以后重新签发、加内网地址都不用再导入。</p>') +
        '<input class="input mono" id="https-names" value="' + esc(d.suggested.join(', ')) + _('" aria-label="证书包含的地址">') +
        _('<p class="hint-text">填你平时在浏览器里输入的地址（主机名或 IP），用逗号分隔。只有写进证书的地址才能用 HTTPS 正常打开。通行密钥需要用主机名（如 xxx.local）访问。</p>') +
        '<button type="button" class="btn btn-primary btn-block" id="https-gen">' + (d.source === 'generated' ? _('重新签发证书') : _('生成本地 CA 和证书')) + '</button>' +
        (d.ca ? '<div class="ca-trust"><a class="btn btn-ghost btn-sm" href="/api/https/ca" download>' + icon('i-down') + _('下载 CA 证书</a>') +
          _('<details><summary>怎样在手机、电脑上信任本地 CA</summary><ul>') +
          _('<li><b>iPhone / iPad</b>：用 Safari 打开本页，点“下载 CA 证书”并允许；到“设置 → 已下载描述文件”安装；再到“设置 → 通用 → 关于本机 → 证书信任设置”，打开“QSO Log 本地 CA”的完全信任。</li>') +
          _('<li><b>Android</b>：下载后到“设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书”，选择下载的文件（各品牌菜单名称略有不同）。</li>') +
          _('<li><b>Windows</b>：双击证书 → 安装证书 → 本地计算机 → 将所有证书放入下列存储 → 受信任的根证书颁发机构。</li>') +
          _('<li><b>macOS</b>：双击证书加入“钥匙串访问”的“系统”钥匙串，再双击它 → 信任 → 使用此证书时选“始终信任”。</li>') +
          _('<li><b>Firefox</b> 用自己的证书库：设置 → 隐私与安全 → 证书 → 查看证书 → 证书颁发机构 → 导入。</li></ul>') +
          _('<p class="hint-text">这个本地 CA 带名称约束：只能给内网地址（.local、.lan、私有 IP、Tailscale 等）和你填写的域名签发证书，就算 CA 私钥泄露，也无法冒充银行等其他网站。以后添加新的公网域名时会自动换一个新的 CA，需要重新信任一次。</p></details></div>') : '') +
        '</div>';
    } else {
      html += _('<div class="cert-pane"><p class="muted">粘贴你自己的证书（例如其他 CA 签发的），证书链按“网站证书 → 中间证书 → 根证书”的顺序。</p>') +
        _('<label class="field"><span class="field-label">证书链（PEM）</span><textarea class="input mono" id="https-cert" rows="6" placeholder="-----BEGIN CERTIFICATE-----"></textarea></label>') +
        _('<label class="field"><span class="field-label">私钥（PEM，不带密码）</span><textarea class="input mono" id="https-key" rows="5" placeholder="-----BEGIN PRIVATE KEY-----" autocomplete="off" spellcheck="false"></textarea></label>') +
        _('<button type="button" class="btn btn-primary btn-block" id="https-paste">使用这个证书</button></div>');
    }
    html += _('<h3 class="acct-h">当前证书</h3>');
    if (!d.chain.length) html += _('<p class="muted">还没有证书。</p>');
    else {
      html += d.covers ? '<div class="cert-ok">' + icon('i-check') + _('<span>你现在用“') + esc(d.hostname) + _('”访问：在证书里，可以直接用 HTTPS 打开</span></div>')
        : '<div class="cert-warn">' + icon('i-alert') + _('<span>你现在用“') + esc(d.hostname) + _('”访问：<b>不在证书里</b>，用 HTTPS 打开时浏览器会报错。请把它加进上面的地址里重新签发。</span></div>');
      html += d.chain.map(certCard).join('');
    }
    box.innerHTML = html;
  }
  function httpsChange(e) {
    var k = e.target.getAttribute('data-https');
    if (!k) return;
    var body = {}; body[k] = e.target.checked;
    var leaving = k === 'enabled' && !e.target.checked && location.protocol === 'https:';
    api('PUT', '/api/https', body).then(function (d) {
      Https.data = d; renderHttps();
      toast(k === 'enabled' ? (d.enabled ? _('HTTPS 已开启') : _('HTTPS 已关闭')) : (d.force ? _('已开启强制跳转') : _('已关闭强制跳转')));
      if (leaving) setTimeout(function () { location.href = 'http://' + location.host + location.pathname + location.hash; }, 800);
    }, function (er) { toast(er.message, 'err'); loadHttps(); });
  }
  function httpsClick(e) {
    var t = e.target.closest('[data-https-tab]');
    if (t) { Https.tab = t.getAttribute('data-https-tab'); renderHttps(); return; }
    var gen = e.target.closest('#https-gen'), paste = e.target.closest('#https-paste');
    if (!gen && !paste) return;
    var btn = gen || paste, label = btn.textContent;
    btn.disabled = true; btn.textContent = gen ? _('正在生成（树莓派上可能要十几秒）…') : _('正在检查…');
    var req = gen ? api('POST', '/api/https/generate', { names: $('#https-names').value.split(/[\s,，、]+/).filter(Boolean) })
      : api('POST', '/api/https/paste', { cert: $('#https-cert').value, key: $('#https-key').value });
    req.then(function (d) {
      Https.data = d; renderHttps();
      toast(gen ? _('证书已生成{0}', [d.enabled ? _('，已立即生效') : _('，打开上面的“开启 HTTPS”即可使用')]) : _('证书已更换{0}', [d.enabled ? _('，已立即生效') : '']));
    }, function (er) { btn.disabled = false; btn.textContent = label; toast(er.message, 'err'); });
  }

  // ================================================================== 开源许可与声明
  var LICENSES = [
    [_('语言与运行环境'), [
      ['Python', 'py', _('后端使用的编程语言及其标准库（本程序不依赖任何第三方 Python 包）'), 'PSF-2.0', 'https://docs.python.org/3/license.html'],
      ['SQLite', 'sqlite', _('保存通联记录、设置和图片索引的数据库（随 Python 提供）'), 'Public Domain', 'https://www.sqlite.org/copyright.html'],
      [_('python:3.12-alpine 镜像'), '', _('Docker 运行环境，基于 Alpine Linux，所含系统软件各按其许可发布'), _('各组件许可不同'), 'https://hub.docker.com/_/python'],
      [_('前端界面'), '', _('原生 JavaScript、HTML 与 CSS，没有使用第三方前端库；图标为本项目自绘，字体使用设备自带字体'), _('本项目原创'), '']
    ]],
    [_('内置数据'), [
      ['AD1C Country Files', '2026-05-30', _('DXCC 实体、CQ / ITU 分区、大洲与特殊呼号数据，由 Jim Reisert AD1C 整理维护'), _('见官网条款'), 'https://www.country-files.com/'],
      ['@ham2k/lib-country-files', '1.1.20260530', _('把 AD1C 数据转换为程序可用的格式'), 'MIT', 'https://github.com/ham2k/ham-js-libs/tree/main/packages/lib-country-files'],
      ['Natural Earth', '1:110m', _('离线地图的陆地轮廓'), 'Public Domain', 'https://www.naturalearthdata.com/about/terms-of-use/'],
      ['world-atlas', '2.0.2', _('把 Natural Earth 数据转换为 TopoJSON'), 'ISC', 'https://github.com/topojson/world-atlas'],
      ['china-division', '2.7.0', _('省、市、区县区划数据，源自国家统计局区划代码'), 'MIT', 'https://github.com/modood/Administrative-divisions-of-China'],
      ['i18n-iso-countries', '7.14.0', _('国家与地区中文名、ISO 代码'), 'MIT', 'https://github.com/michaelwittig/node-i18n-iso-countries'],
      ['pypinyin', '', _('国家与地区的拼音检索数据（打包时生成，运行时不需要）'), 'MIT', 'https://github.com/mozillazg/python-pinyin'],
      ['OpenCC', '', _('CW 解码拼音报文转出汉字的繁体字形对照（打包时生成）'), 'Apache-2.0', 'https://github.com/BYVoid/OpenCC'],
      ['cn-repeater-index', '', _('内置中继目录，由 bei（BG5FSN）从 CRAC、深圳市工业和信息化局等公开信息整理；本程序统一了字段写法'), 'MIT', 'https://github.com/Tbe1998/cn-repeater-index'],
      ['Unicode Unihan Database', '2026-07-31', _('CW 解码的四位中文电码表（大陆标准电码本、港澳台繁体电码本）和汉语拼音音节表（打包时生成）。Copyright © 1991-2026 Unicode, Inc.'), 'Unicode License v3', 'https://www.unicode.org/license.txt'],
      ['phrase-pinyin-data', '', _('CW 解码拼音转汉字词典里多音词的读音（打包时生成）。Copyright (c) 2017 mozillazg'), 'MIT', 'https://github.com/mozillazg/phrase-pinyin-data'],
      ['jieba', '', _('CW 解码拼音转汉字词典的常用词与词频（打包时生成）。Copyright (c) 2013 Sun Junyi'), 'MIT', 'https://github.com/fxsjy/jieba']
    ]],
    [_('在线服务（可选，默认关闭）'), [
      ['NOAA SWPC', '', _('太阳与地磁指数，开启后由服务器联网获取'), 'Public Domain', 'https://www.swpc.noaa.gov/'],
      ['HamQTH', '', _('呼号查询，需要自备账号'), _('在线服务'), 'https://www.hamqth.com/'],
      ['eQSL', '', _('下载电子 QSL 确认，需要自备账号'), _('在线服务'), 'https://www.eqsl.cc/'],
      ['ARRL LoTW', '', _('下载 LoTW 确认，需要自备账号'), _('在线服务'), 'https://lotw.arrl.org/']
    ]],
    [_('协议与格式（只按公开协议通信，不包含其代码）'), [
      ['WSJT-X', '', _('自动记录：接收其 UDP 广播的通联记录'), 'GPL-3.0', 'https://wsjt.sourceforge.io/'],
      ['JTDX', '', _('自动记录：与 WSJT-X 相同的 UDP 协议'), 'GPL-3.0', 'https://www.jtdx.tech/'],
      ['Hamlib（rigctld）', '', _('电台联动：读取频率与模式'), 'LGPL-2.1', 'https://hamlib.github.io/'],
      ['flrig', '', _('电台联动：通过 XML-RPC 读取频率与模式'), 'GPL-3.0', 'http://www.w1hkj.com/'],
      ['ADIF', '3.1', _('日志交换格式规范'), _('公开规范'), 'https://adif.org/'],
      ['Cabrillo', '3.0', _('比赛日志提交格式'), _('公开规范'), 'https://wwrof.org/cabrillo/'],
      ['SSTV · WEFAX · NOAA APT', '', _('解码器按公开的模式规范、WMO 气象传真标准与 NOAA APT 格式说明自行实现'), _('原创实现'), '']
    ]],
    [_('开发与测试（不随程序运行）'), [
      ['Node.js', '', _('运行解码器回归测试与浏览器测试'), 'MIT', 'https://nodejs.org/'],
      ['Playwright', '', _('浏览器自动化测试'), 'Apache-2.0', 'https://playwright.dev/']
    ]]
  ];
  var NOTICES = [
    [_('本程序的许可'), _('QSO Log 以 MIT 许可证开源，Copyright (c) 2026 Akari。可以自由使用、修改和再分发，再分发时请保留版权和许可声明。')],
    [_('用途'), _('本程序是供业余无线电爱好者自行部署使用的通联日志工具，与工业和信息化部、各级无线电管理机构、中国无线电协会、ARRL、QRZ、HamQTH、eQSL 等任何机构均无隶属或合作关系。文中提到的名称与商标归各自所有者。')],
    [_('合规提示仅供参考'), _('功率上限、操作证等级、执照有效期等检查依据《业余无线电台管理办法》（工业和信息化部令第 67 号）整理，可能不完整或随法规修订而变化，一切以官方文本以及你的操作证书、电台执照上的内容为准。遵守法规是使用者自己的责任。')],
    [_('日志打印'), _('打印 / PDF 的版式参照管理办法第三十六条和国内外纸质日志惯例。如果当地无线电管理机构对日志格式另有要求，请以其要求为准。')],
    [_('自动识别可能有误'), _('国家 / 地区、DXCC 实体、分区、省份、距离等由呼号前缀和网格推算；太阳与传播指数来自外部数据源。结果仅供参考，可以手动更正。')],
    [_('数据与隐私'), _('通联记录、设置和图片保存在部署 QSO Log 的服务器上（数据目录 data/）；断网时新记录会暂存在当前浏览器里，同步后删除。程序本身不收集、不上报使用数据，不含统计或广告代码。服务器只在你开启相应功能后访问外部网站：在线服务（HamQTH、eQSL、LoTW）和太阳指数（NOAA SWPC）；电台联动只连接你填写的地址。在线服务的账号密码保存在服务器的数据库里，数据库备份中也包含这些密码。数据的安全、访问控制与备份由部署者负责。')],
    [_('接收的图像'), _('SSTV、气象传真、卫星云图等图像的版权归发送方所有（例如日本气象厅、中国各海岸电台），仅供个人接收、学习与研究使用。气象传真属于非业余业务，《业余无线电台管理办法》要求业余无线电台不得传播、公布无意接收的非业余业务信息，请不要把收到的天气图公开转发或发布。')],
    [_('无担保'), _('本程序按“原样”提供，不附带任何明示或默示的担保，作者不对使用中出现的数据丢失、误判或其他损失承担责任。请定期下载完整备份，并另存一份到其他设备。')],
    [_('CRAC 徽标'), _('打印日志时可选的 CRAC 徽标著作权归中国无线电协会业余无线电分会（CRAC）所有。CRAC 在其网站问答中答复（2013-05-13），业余电台的 QSL 卡片可以印制 CRAC 徽标；本程序参照这一答复，在业余电台自己的通信日志上提供该选项。')],
    [_('借鉴说明'), _('部分小工具的选题参考了 xiaoshen17 的 HAM 计算器页面，只借鉴思路，没有使用其代码。')]
  ];
  function renderLicenses(about) {
    var ver = { py: about ? about.runtime.python : '', sqlite: about ? about.db.sqlite : '' };
    $('#lic-oss').innerHTML = _('<p class="lic-intro">QSO Log 用到了下面这些开源项目、公开数据和服务，感谢它们的作者。程序本身不依赖任何第三方运行库：后端只用 Python 标准库，前端是原生 JavaScript。各项目的许可证全文见对应链接。</p>') +
      LICENSES.map(function (g) {
        return '<h3 class="lic-group">' + esc(g[0]) + '</h3><ul class="lic-list">' + g[1].map(function (it) {
          var v = ver[it[1]] !== undefined ? ver[it[1]] : it[1];
          var inner = '<span class="lic-main"><span class="lic-name">' + esc(it[0]) + (v ? '<small>' + esc(v) + '</small>' : '') + '</span>' +
            '<span class="lic-desc">' + esc(it[2]) + '</span></span><span class="lic-badge">' + esc(it[3]) + '</span>' +
            (it[4] ? '<svg class="lic-ext" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-ext" xlink:href="#i-ext"/></svg>' : '<span class="lic-ext"></span>');
          return '<li>' + (it[4] ? '<a class="lic-item" href="' + esc(it[4]) + '" target="_blank" rel="noopener noreferrer" aria-label="' + esc(_('{0}，{1}，在新窗口打开', [it[0], it[3]])) + '">' + inner + '</a>' : '<div class="lic-item">' + inner + '</div>') + '</li>';
        }).join('') + '</ul>';
      }).join('');
    $('#lic-note').innerHTML = NOTICES.map(function (n) { return '<section class="lic-notice"><h3>' + esc(n[0]) + '</h3><p>' + esc(n[1]) + '</p></section>'; }).join('');
  }
  function openLicenses() {
    var box = $('#licbox');
    renderLicenses(App.about);
    setLicTab('oss');
    box.hidden = false;
    $('.lic-body', box).scrollTop = 0;
    $('[data-lic-tab="oss"]', box).focus();
  }
  function setLicTab(t) {
    $$('[data-lic-tab]').forEach(function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-lic-tab') === t)); });
    $('#lic-oss').hidden = t !== 'oss';
    $('#lic-note').hidden = t !== 'note';
    $('.lic-body').scrollTop = 0;
  }
  function initLicenses() {
    var box = $('#licbox'), open = $('#lic-open');
    if (!box || !open) return;
    open.addEventListener('click', openLicenses);
    var close = function () { box.hidden = true; open.focus(); };
    $$('[data-close]', box).forEach(function (el) { el.addEventListener('click', close); });
    $$('[data-lic-tab]', box).forEach(function (b) { b.addEventListener('click', function () { setLicTab(b.getAttribute('data-lic-tab')); }); });
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target.hasAttribute('data-lic-tab')) {
        var t = e.target.getAttribute('data-lic-tab') === 'oss' ? 'note' : 'oss';
        setLicTab(t); $('[data-lic-tab="' + t + '"]', box).focus();
      }
    });
  }

  function checkClock(serverTime) {
    var box = $('#clock-warn');
    if (!box || !serverTime) return;
    var diff = Math.round(serverTime - Date.now() / 1000);
    if (Math.abs(diff) < 120 || store('clockMute') === Math.round(diff / 600)) { box.hidden = true; return; }
    var mins = Math.round(Math.abs(diff) / 60);
    box.hidden = false;
    var amt = mins >= 120 ? _('{0} 小时', [Math.round(mins / 60)]) : _('{0} 分钟', [mins]);
    box.innerHTML = icon('i-alert') + '<span>' + _(diff > 0 ? N_('服务器的时间比这台设备快约 {0}。') : N_('服务器的时间比这台设备慢约 {0}。'), ['<b>' + amt + '</b>']) +
      _('记录时间以这台设备为准，不受影响；但自动备份、WSJT-X 自动记录、图片时间等以服务器时间为准。请让服务器联网同步时间（没有电池时钟的设备如树莓派，断网开机后常会这样），或在服务器上运行 {0}。', ['<code>sudo date -s "' + new Date().toISOString().slice(0, 19).replace('T', ' ') + 'Z"</code>']) + '</span>' +
      _('<button type="button" class="link-btn" data-clock-mute>知道了</button>');
    $('[data-clock-mute]', box).addEventListener('click', function () { store('clockMute', Math.round(diff / 600)); box.hidden = true; });
  }

  // ================================================================== 日志打印 / 导出 PDF
  // 依据《业余无线电台管理办法》第三十六条：如实记录通信时间、频率、模式、通信对象等，日志保存不少于两年。
  // 版式参照国内外纸质日志惯例：台站信息、逐页表头与页码、数据摘要、签名栏。
  var Print = { data: null };
  function utcMonthRange(offset) {
    var d = new Date(), y = d.getUTCFullYear(), m = d.getUTCMonth() + offset;
    var a = new Date(Date.UTC(y, m, 1)), b = new Date(Date.UTC(y, m + 1, 0));
    return [a.toISOString().slice(0, 10), b.toISOString().slice(0, 10)];
  }
  function printPresets() {
    var y = new Date().getUTCFullYear(), today = utcParts().date;
    return [['thism', _('本月'), utcMonthRange(0)], ['lastm', _('上月'), utcMonthRange(-1)], ['thisy', _('今年'), [y + '-01-01', today]],
      ['lasty', _('去年'), [(y - 1) + '-01-01', (y - 1) + '-12-31']], ['2y', _('近两年'), [new Date(Date.now() - 730 * 864e5).toISOString().slice(0, 10), today]],
      ['all', _('全部'), ['', '']], ['custom', _('自定义'), null]];
  }
  function openPrint() {
    var box = $('#print-view');
    var pr = Object.assign({ preset: 'thism', from: '', to: '', swl: true, orient: 'landscape', summary: true, remarks: true, mask: false, blankStyle: 'diag', logoMode: 'crac' }, store('printOpts') || {});
    delete pr.logo;
    if (pr.blank === false) pr.blankStyle = 'none';
    if (['none', 'diag', 'text'].indexOf(pr.blankStyle) < 0) pr.blankStyle = 'diag';
    delete pr.blank;
    box.innerHTML =
      _('<div class="pv-bar no-print" role="toolbar" aria-label="打印选项">') +
        _('<div class="pv-title"><b>打印日志 / 导出 PDF</b><span>浏览器打印时选择“另存为 PDF”即可得到 PDF 文件</span></div>') +
        '<div class="pv-opts">' +
          _('<div class="seg seg-sm" role="radiogroup" aria-label="期间" data-pv-preset>') + printPresets().map(function (p) {
            return '<button type="button" role="radio" data-v="' + p[0] + '" aria-checked="' + String(pr.preset === p[0]) + '">' + p[1] + '</button>';
          }).join('') + '</div>' +
          '<span class="pv-range" data-pv-range' + (pr.preset === 'custom' ? '' : ' hidden') + '><input class="input mono" type="date" data-pv-from value="' + esc(pr.from) + _('" aria-label="开始日期"><span>至</span><input class="input mono" type="date" data-pv-to value="') + esc(pr.to) + _('" aria-label="结束日期"></span>') +
          _('<div class="seg seg-sm" role="radiogroup" aria-label="纸张方向" data-pv-orient><button type="button" role="radio" data-v="landscape" aria-checked="') + String(pr.orient !== 'portrait') + _('">A4 横向</button><button type="button" role="radio" data-v="portrait" aria-checked="') + String(pr.orient === 'portrait') + _('">A4 纵向</button></div>') +
          '<label class="switch"><input type="checkbox" data-pv-swl' + (pr.swl ? ' checked' : '') + _('><span class="switch-ui"></span><span>包含守听</span></label>') +
          '<label class="switch"><input type="checkbox" data-pv-summary' + (pr.summary ? ' checked' : '') + _('><span class="switch-ui"></span><span>附统计页</span></label>') +
          _('<span class="pv-logo"><span class="pv-label">以下空白</span><div class="seg seg-sm" role="radiogroup" aria-label="以下空白的样式" data-pv-blankstyle>') +
            [['none', _('不标')], ['diag', _('斜线')], ['text', _('仅文字')]].map(function (x) {
              return '<button type="button" role="radio" data-v="' + x[0] + '" aria-checked="' + String(pr.blankStyle === x[0]) + '">' + x[1] + '</button>';
            }).join('') + '</div></span>' +
          '<label class="switch"><input type="checkbox" data-pv-mask' + (pr.mask ? ' checked' : '') + _('><span class="switch-ui"></span><span>隐藏执照与操作证编号</span></label>') +
          _('<span class="pv-logo"><span class="pv-label">标志</span><div class="seg seg-sm" role="radiogroup" aria-label="标题前的标志" data-pv-logomode>') +
            [['none', _('不加')], ['crac', _('CRAC 徽标')], ['custom', _('自定义')]].map(function (x) {
              return '<button type="button" role="radio" data-v="' + x[0] + '" aria-checked="' + String(pr.logoMode === x[0]) + '">' + x[1] + '</button>';
            }).join('') + '</div>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-pv-logo-pick' + (pr.logoMode === 'custom' ? '' : ' hidden') + '>' + (store('printLogo') ? _('更换图片') : _('选择图片')) + '</button>' +
            '<input type="file" accept="image/png,image/jpeg,image/webp" data-pv-logo-file hidden><span class="pv-hint" data-pv-logo-hint hidden></span></span>' +
        '</div>' +
        '<div class="pv-actions"><button type="button" class="btn btn-ghost" data-pv-close>' + icon('i-x') + _('关闭</button><button type="button" class="btn btn-primary" data-pv-print>') + icon('i-down') + _('打印 / 存为 PDF</button></div>') +
      _('</div><div class="pv-pages" data-pv-pages><p class="pv-loading">正在生成…</p></div>');
    box.hidden = false;
    document.body.classList.add('printing-view');
    initControls(box);
    function opts() {
      var cur = $('[data-pv-preset] [aria-checked="true"]', box).getAttribute('data-v');
      var o = { preset: cur, from: $('[data-pv-from]', box).value, to: $('[data-pv-to]', box).value, swl: $('[data-pv-swl]', box).checked,
        orient: $('[data-pv-orient] [aria-checked="true"]', box).getAttribute('data-v'), summary: $('[data-pv-summary]', box).checked, remarks: true,
        blankStyle: $('[data-pv-blankstyle] [aria-checked="true"]', box).getAttribute('data-v'), mask: $('[data-pv-mask]', box).checked,
        logoMode: $('[data-pv-logomode] [aria-checked="true"]', box).getAttribute('data-v') };
      store('printOpts', o);
      return o;
    }
    function load() {
      var o = opts(), p = printPresets().filter(function (x) { return x[0] === o.preset; })[0], range = p[2] || [o.from, o.to];
      $('[data-pv-range]', box).hidden = o.preset !== 'custom';
      var qs = 'from=' + encodeURIComponent(range[0] || '') + '&to=' + encodeURIComponent(range[1] || '') + (o.swl ? '' : '&type=qso');
      $('[data-pv-pages]', box).innerHTML = _('<p class="pv-loading">正在生成…</p>');
      api('GET', '/api/print?' + qs).then(function (d) { Print.data = d; Print.range = range; renderPrint(o); }, function (e) { $('[data-pv-pages]', box).innerHTML = '<p class="pv-loading">' + esc(e.message) + '</p>'; });
    }
    box.onclick = function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      var seg = b.closest('[data-pv-preset], [data-pv-orient], [data-pv-logomode], [data-pv-blankstyle]');
      if (seg && b.hasAttribute('data-v')) {
        $$('[data-v]', seg).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
        if (seg.hasAttribute('data-pv-logomode')) {
          var mode = b.getAttribute('data-v');
          $('[data-pv-logo-pick]', box).hidden = mode !== 'custom';
          if (mode === 'custom' && !store('printLogo')) { $('[data-pv-logo-file]', box).click(); }
          renderPrint(opts());
        } else if (seg.hasAttribute('data-pv-orient') || seg.hasAttribute('data-pv-blankstyle')) renderPrint(opts()); else load();
        return;
      }
      if (b.hasAttribute('data-pv-logo-pick')) { $('[data-pv-logo-file]', box).click(); return; }
      if (b.hasAttribute('data-pv-close')) closePrint();
      if (b.hasAttribute('data-pv-print')) window.print();
    };
    box.onchange = function (e) {
      if (e.target.matches('[data-pv-swl]')) load();
      else if (e.target.matches('[data-pv-summary], [data-pv-mask]')) renderPrint(opts());
      else if (e.target.matches('[data-pv-logo-file]')) {
        var f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (f) loadLogo(f).then(function () {
          $('[data-pv-logo-pick]', box).textContent = _('更换图片');
          renderPrint(opts());
        }, function (err) { toast(err.message, 'err'); });
      }
      else if (e.target.matches('[data-pv-from], [data-pv-to]')) load();
    };
    // CRAC 徽标：官方图片文件放在 app/static/logo-crac.png 时才可用
    if (Print.crac == null) {
      var probe = new Image();
      probe.onload = function () { Print.crac = true; renderPrint(opts()); };
      probe.onerror = function () { Print.crac = false; renderPrint(opts()); };
      probe.src = '/static/logo-crac.png';
    }
    load();
  }
  // 标志：在浏览器里重新绘制成 PNG（只保留像素，去掉文件里的其他内容），存在本机
  function loadLogo(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error(_('请选择 PNG、JPEG 或 WebP 图片')));
      if (file.size > 5 * 1024 * 1024) return reject(new Error(_('图片不能超过 5 MB')));
      var fr = new FileReader(), img = new Image();
      fr.onload = function () { img.src = fr.result; };
      fr.onerror = function () { reject(new Error(_('无法读取这张图片'))); };
      img.onload = function () {
        var max = 480, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        try { store('printLogo', c.toDataURL('image/png')); } catch (e) { return reject(new Error(_('保存标志失败'))); }
        resolve();
      };
      img.onerror = function () { reject(new Error(_('无法读取这张图片'))); };
      fr.readAsDataURL(file);
    });
  }
  // 隐藏编号：保留前 2 位和后 2 位，中间的字母数字换成 *
  function maskNo(s) {
    s = String(s || '');
    var idx = [];
    for (var i = 0; i < s.length; i++) if (/[A-Za-z0-9]/.test(s.charAt(i))) idx.push(i);
    if (idx.length <= 4) return s.replace(/[A-Za-z0-9]/g, '*');
    var keep = {}; [idx[0], idx[1], idx[idx.length - 2], idx[idx.length - 1]].forEach(function (k) { keep[k] = 1; });
    return s.split('').map(function (ch, i) { return /[A-Za-z0-9]/.test(ch) && !keep[i] ? '*' : ch; }).join('');
  }
  function closePrint() { $('#print-view').hidden = true; document.body.classList.remove('printing-view'); var ol = document.getElementById('pv-orient-css'); if (ol) ol.parentNode.removeChild(ol); }

  function certText(c, hide) {
    if (!c || !c['class']) return '';
    var names = { A: _('A 类'), B: _('B 类'), B_OLD: _('B 类（旧）'), C: _('C 类') };
    return names[c['class']] + (c.number && !hide ? ' · ' + c.number : '') + (c.version === 'old' ? _('（旧版证书）') : '');
  }
  function remarksOf(q) {
    var r = [];
    if (q.qso_type === 'SWL') r.push(_('守听{0}', [q.heard_with ? _('（与 {0}）', [q.heard_with]) : '']));
    if (q.via === 'RPT') r.push(_('中继{0}{1}{2}', [q.rpt_name ? ' ' + q.rpt_name : '', q.freq_rx ? _(' 收 ') + fmtFreq(q.freq_rx) : '', q.ctcss ? _(' 亚音 ') + q.ctcss : '']));
    if (q.via === 'SAT') r.push(_('卫星{0}{1}{2}', [q.sat_name ? ' ' + q.sat_name : '', q.sat_mode ? ' ' + q.sat_mode : '', q.freq_rx ? _(' 下行 ') + fmtFreq(q.freq_rx) : '']));
    if (q.via === 'NET') r.push(_('网络{0}', [q.rpt_name ? ' ' + q.rpt_name : '']));
    if (q.contest_id) r.push(q.contest_id + (q.stx || q.srx ? ' ' + (q.stx || '') + '/' + (q.srx || '') : ''));
    if (q.net) r.push(_('点名 {0}', [q.net]));
    var qsl = [q.qsl_sent === 'Y' ? _('卡发') : '', q.qsl_rcvd === 'Y' ? _('卡收') : '', q.lotw_rcvd === 'Y' ? 'LoTW' : '', q.eqsl_rcvd === 'Y' ? 'eQSL' : ''].filter(Boolean);
    if (qsl.length) r.push('QSL ' + qsl.join('/'));
    if (q.comment) r.push(q.comment);
    return r.join('；');
  }

  function renderPrint(o, extra, tries) {
    extra = extra || 0; tries = tries || 0;
    var d = Print.data, pv = $('#print-view'), box = $('[data-pv-pages]', pv);
    if (!d) return;
    var land = o.orient !== 'portrait', S = d.station;
    pv.setAttribute('data-orient', land ? 'landscape' : 'portrait');
    // 纸张方向：纵向时加载一个只写 @page { size: A4 portrait } 的样式表（Safari 不认按页面命名的纸张方向，整页规则各浏览器都认）
    var ol = document.getElementById('pv-orient-css');
    if (!land && !ol) { ol = document.createElement('link'); ol.id = 'pv-orient-css'; ol.rel = 'stylesheet'; ol.href = '/static/print-portrait.css'; document.head.appendChild(ol); }
    else if (land && ol) ol.parentNode.removeChild(ol);
    // 有他人操作或用了其他呼号时，才显示“使用呼号 / 操作员”列
    var multi = d.items.some(function (q) { return (q.operator || q.operator_name) || (q.station_call && q.station_call !== S.call); });
    var ncol = multi ? 12 : 11;
    var period = _('{0} 至 {1}', [Print.range[0] || d.first.slice(0, 10) || '—', Print.range[1] || d.last.slice(0, 10) || '—']);
    var logo = o.logoMode === 'custom' ? store('printLogo') : o.logoMode === 'crac' && Print.crac ? '/static/logo-crac.png' : '';
    var hint = $('[data-pv-logo-hint]', pv);
    if (hint) {
      hint.hidden = !(o.logoMode === 'crac' && Print.crac === false);
      hint.textContent = _('未找到 CRAC 徽标文件，请把官方徽标放到 app/static/logo-crac.png');
    }
    var head = function (n, total) {
      return '<header class="pg-head"><div class="pg-brand">' + (logo ? '<img class="pg-logo" src="' + esc(logo) + '" alt="' + (o.logoMode === 'crac' ? 'CRAC' : '') + '">' : '') +
        _('<div><b>业余无线电台通信日志</b><span>Amateur Radio Station Log</span></div></div>') +
        '<div class="pg-call">' + esc(S.call || '') + _('</div><div class="pg-no">第 ') + n + ' / ' + total + _(' 页</div></header>');
    };
    var sign = _('<div class="pg-final"><p class="pg-digest">数据摘要（SHA-256）：<span class="mono">') + d.digest + _('</span>。摘要按本期全部记录的编号、时间、呼号、频率、波段、模式、功率、信号报告、使用呼号与操作员计算；日后用同一期间重新打印，摘要不变即说明这些记录没有被改动。</p>') +
      _('<div class="pg-sign"><span>本日志如实记录，以上内容无误。</span><span>操作员签名：<i></i></span><span>日期：<i></i></span></div></div>');
    var foot = function (n, total, last) {
      return '<footer class="pg-foot">' + (last ? sign : '') +
        _('<div class="pg-meta"><span>数据摘要 SHA-256：') + d.digest.slice(0, 16) + '…' + d.digest.slice(-8) + '</span><span>QSO Log ' + esc(d.version) + _(' 生成于 ') + esc(d.generated) + _(' UTC</span><span>第 ') + n + ' / ' + total + _(' 页</span></div></footer>');
    };
    var lics = (S.licenses || []).map(function (l) {
      if (o.mask) return '';   // 隐藏编号：执照编号与有效期都不打印
      return esc((l.number || '') + (l.call && l.call !== S.call ? '（' + l.call + '）' : '') + (l.expires ? _('，有效期至 {0}', [l.expires]) : ''));
    }).filter(Boolean);
    var site = (S.licenses || []).map(function (l) { return l.site; }).filter(Boolean)[0] ||
      (S.home ? [S.home.province, S.home.city, S.home.district, S.home.landmark].filter(Boolean).join(' ') + (S.home.grid ? '（' + S.home.grid + '）' : '') : '');
    var others = (S.calls || []).filter(function (c) { return c !== S.call; });
    var opText = [[S.call, S.name].filter(Boolean).join(' '), certText(S.cert, o.mask)].filter(Boolean).join(' · ');
    var item = function (dt, dd, cls, extra) {
      return dd || extra ? '<div><dt>' + dt + '</dt><dd' + (cls ? ' class="' + cls + '"' : '') + '>' + (dd || '') + (extra || '') + '</dd></div>' : '';
    };
    var info = '<section class="pg-info"><dl>' +
      item(_('台站呼号'), esc(S.call || ''), 'mono', others.length ? _('<em>另用：') + esc(others.join('、')) + '</em>' : '') +
      item(_('电台执照'), lics.join('<br>'), 'mono') +
      item(_('设台地点'), esc(site || '')) +
      item(_('操作员'), esc(opText), '', S.operators.length ? _('<em>其他操作员：') + esc(S.operators.join('、')) + '</em>' : '') +
      item(_('日志期间（UTC）'), esc(period), 'mono') +
      item(_('记录'), _('通联 {0} 条{1}', [d.qsos, d.swl ? _('，守听 ') + d.swl + _(' 条') : ''])) +
      _('</dl><p class="pg-note">时间均为 UTC。频率为发射频率（中继、卫星的接收频率见备注）。依据《业余无线电台管理办法》第三十六条记录，日志保存不少于两年。</p></section>');
    var table = function (body) {
      return '<table class="pg-table"><colgroup><col class="c-no"><col class="c-date"><col class="c-time"><col class="c-freq"><col class="c-band"><col class="c-mode"><col class="c-pwr"><col class="c-call"><col class="c-rst"><col class="c-qth">' +
        (multi ? '<col class="c-op">' : '') + '<col class="c-rem"></colgroup>' +
        _('<thead><tr><th>序号</th><th>日期</th><th>时间</th><th>频率 MHz</th><th>波段</th><th>模式</th><th>功率 W</th><th>对方呼号</th><th>RST 发/收</th><th class="l">对方 QTH · 网格</th>') +
        (multi ? _('<th>使用呼号</th>') : '') + _('<th class="l">备注</th></tr></thead><tbody>') + body + '</tbody></table>';
    };
    var rows = d.items.map(function (q, i) {
      var qth = [q.country && q.country !== '中国' ? q.country : '', q.province, q.city, q.district].filter(Boolean).join(' ') || q.qth || '';
      var swl = q.qso_type === 'SWL';
      return '<tr><td class="num">' + (i + 1) + '</td><td class="mono">' + esc(q.ts.slice(0, 10)) + '</td>' +
        '<td class="mono tm"><span>' + esc(q.ts.slice(11, 16)) + '</span>' + (q.time_off ? '<span>–' + esc(q.time_off.slice(0, 5)) + '</span>' : '') + '</td>' +
        '<td class="mono">' + esc(q.freq ? fmtFreq(q.freq) : '') + '</td><td class="mono">' + esc(q.band || '') + '</td><td>' + esc(q.mode || '') + '</td>' +
        '<td class="num">' + esc(swl ? '—' : (q.power || '')) + '</td><td class="mono call">' + esc(q.call) + '</td>' +
        '<td class="mono">' + esc(swl || !(q.rst_sent || q.rst_rcvd) ? (q.rst_sent || '') : (q.rst_sent || '—') + '/' + (q.rst_rcvd || '—')) + '</td>' +
        '<td class="qth">' + esc(qth) + (q.grid ? ' <span class="mono">' + esc(q.grid) + '</span>' : '') + '</td>' +
        (multi ? '<td class="mono">' + esc(q.station_call || '') + '<small>' + esc(q.operator_name || q.operator || '') + '</small></td>' : '') +
        '<td class="rem">' + esc(remarksOf(q)) + '</td></tr>';
    });

    // 按实际排版尺寸量出每行高度，再分页：页码与打印结果一致
    var m = document.createElement('div');
    m.className = 'pv-measure';
    m.setAttribute('aria-hidden', 'true');
    m.innerHTML = '<article class="pg">' + head(1, 1) + info + table(rows.join('')) + foot(1, 1, true) + '</article>';
    pv.appendChild(m);
    var pg = $('.pg', m), cs = getComputedStyle(pg);
    var outer = function (el) { var s = getComputedStyle(el); return el.getBoundingClientRect().height + parseFloat(s.marginTop) + parseFloat(s.marginBottom); };
    var inner = pg.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 4 - extra;   // 留 4px 余量
    // 页脚用 margin-top:auto 贴底，测量时只取它自身的高度，不能把自动外边距（剩余空白）算进去
    var footH = $('.pg-foot', pg).getBoundingClientRect().height;
    var fixed = outer($('.pg-head', pg)) + $('thead', pg).getBoundingClientRect().height + footH - outer($('.pg-final', pg)) + 6;
    var signH = outer($('.pg-final', pg)), infoH = outer($('.pg-info', pg));
    var heights = $$('tbody tr', pg).map(function (tr) { return tr.getBoundingClientRect().height; });
    pv.removeChild(m);
    var pages = [], cur = [], used = 0, cap = inner - fixed - infoH;
    heights.forEach(function (h, i) {
      if (cur.length && used + h > cap) { pages.push(cur); cur = []; used = 0; cap = inner - fixed; }
      cur.push(i); used += h;
    });
    var summary = o.summary && d.count;
    // 没有统计页时签名栏在最后一页，放不下就把末尾几行挪到新的一页
    if (!summary && cur.length && used + signH > cap) {
      var moved = [];
      while (cur.length > 1 && used + signH > cap) { var k = cur.pop(); used -= heights[k]; moved.unshift(k); }
      pages.push(cur); cur = moved;
    }
    pages.push(cur);
    var total = pages.length + (summary ? 1 : 0);

    var html = pages.map(function (idx, pi) {
      var last = pi === pages.length - 1 && !summary;
      return '<article class="pg">' + head(pi + 1, total) + (pi === 0 ? info : '') +
        table(idx.length ? idx.map(function (i) { return rows[i]; }).join('') : '<tr><td colspan="' + ncol + _('" class="empty">这个期间没有记录</td></tr>')) +
        (o.blankStyle && o.blankStyle !== 'none' && idx.length ? '<div class="pg-void" data-s="' + o.blankStyle + '" data-p="' + (pi + 1) + '/' + total + _('" aria-hidden="true"><span>以下空白</span></div>') : '') +
        foot(pi + 1, total, last) + '</article>';
    }).join('');
    if (summary) {
      var by = function (key) { var c = {}; d.items.forEach(function (q) { if (q[key]) c[q[key]] = (c[q[key]] || 0) + 1; }); return Object.keys(c).sort(function (a, b) { return c[b] - c[a]; }).map(function (k) { return [k, c[k]]; }); };
      var tbl = function (title, list) { return '<div class="sum-box"><h3>' + title + '</h3><table>' + list.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td class="num">' + r[1] + '</td></tr>'; }).join('') + '</table></div>'; };
      var viaName = { '': _('直频'), RPT: _('中继'), SAT: _('卫星'), NET: _('网络') }, via = {};
      d.items.forEach(function (q) { var k = viaName[q.via || ''] || q.via; via[k] = (via[k] || 0) + 1; });
      var bands = by('band').sort(function (a, b) { return (BAND_LOW[a[0]] || 0) - (BAND_LOW[b[0]] || 0); });
      html += '<article class="pg">' + head(total, total) + _('<section class="pg-sum"><h2>统计汇总</h2><p>') + esc(period) + _('，共 ') + d.count + _(' 条记录（通联 ') + d.qsos + _('、守听 ') + d.swl + _('），涉及 ') +
        new Set(d.items.map(function (q) { return q.call; })).size + _(' 个呼号、') + by('country').length + _(' 个国家 / 地区。</p><div class="sum-grid">') +
        tbl(_('波段'), bands) + tbl(_('模式'), by('mode')) + tbl(_('通联方式'), Object.keys(via).map(function (k) { return [k, via[k]]; })) + tbl(_('国家 / 地区（前 15）'), by('country').slice(0, 15)) + '</div>' +
        '</section>' +
        foot(total, total, true) + '</article>';
    }
    box.innerHTML = html;
    // 自检：用排版尺寸（不受预览缩放影响）检查每页内容是否挤到页脚，挤到就加余量重排
    var over = 0;
    $$('.pg', box).forEach(function (p) {
      var ft = $('.pg-foot', p), last = ft && ft.previousElementSibling;
      while (last && last.classList.contains('pg-void')) last = last.previousElementSibling;
      if (last) over = Math.max(over, last.offsetTop + last.offsetHeight - ft.offsetTop);
    });
    if (over > 0 && tries < 3) return renderPrint(o, extra + over + 4, tries + 1);
    // 空白太小（不到约 12 mm）时不标注；其余把高度固定下来：打印时页面高度由内容决定，不能靠“撑满整页”
    $$('.pg-void', box).forEach(function (v) {
      if (v.offsetHeight < 45) { v.remove(); return; }
      v.style.flex = 'none'; v.style.height = v.offsetHeight + 'px';
      if (v.getAttribute('data-s') !== 'diag') return;
      // 斜线用 SVG 矢量绘制（打印和 PDF 里都是笔直、粗细均匀的实线）。
      // 线旁平行一行微缩文字：呼号、数据摘要前 16 位、页码，肉眼看是一条细线，放大可核对。
      var W = v.clientWidth, H = v.clientHeight, k = 10, X = W * k, Y = H * k, L = Math.sqrt(X * X + Y * Y);
      var nx = -Y / L, ny = -X / L, off = 26;
      var micro = (S.call || 'QSOLOG') + ' ' + d.digest.slice(0, 16) + ' ' + v.getAttribute('data-p') + ' · ';
      var fs = 13, reps = Math.ceil(L / (micro.length * fs * 0.62)) + 1;
      var ns = 'http://www.w3.org/2000/svg';
      v.insertAdjacentHTML('afterbegin',
        '<svg class="pg-diag" xmlns="' + ns + '" viewBox="0 0 ' + X + ' ' + Y + '" preserveAspectRatio="none" aria-hidden="true">' +
          '<defs><path id="pgd-' + v.getAttribute('data-p').replace('/', '-') + '" d="M' + (nx * off).toFixed(1) + ' ' + (Y + ny * off).toFixed(1) + ' L' + (X + nx * off).toFixed(1) + ' ' + (ny * off).toFixed(1) + '"/></defs>' +
          '<line x1="0" y1="' + Y + '" x2="' + X + '" y2="0" stroke="#6b6b6b" stroke-width="8" stroke-linecap="butt" shape-rendering="geometricPrecision"/>' +
          '<text font-family="ui-monospace, Menlo, Consolas, monospace" font-size="' + fs + '" fill="#8c8c8c" letter-spacing="0.4">' +
            '<textPath href="#pgd-' + v.getAttribute('data-p').replace('/', '-') + '">' + esc(new Array(reps + 1).join(micro)) + '</textPath></text>' +
        '</svg>');
    });
  }

  // ================================================================== 断网记录：待同步队列
  function newClientId() {
    if (window.crypto && crypto.getRandomValues) {
      var b = new Uint8Array(16); crypto.getRandomValues(b);
      return Array.prototype.map.call(b, function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
    }
    return Date.now().toString(16) + Math.random().toString(16).slice(2);
  }
  function outbox() { return store('outbox') || []; }
  function outboxSave(list) { store('outbox', list); renderOutbox(); }
  function outboxAdd(data) { var l = outbox(); l.push({ id: data.client_id, data: data, at: new Date().toISOString(), error: '' }); outboxSave(l); }

  var Sync = { busy: false, timer: null };
  function setOffline(on) {
    if (!!App.offline === !!on) { if (on) renderOutbox(); return; }
    App.offline = !!on;
    document.body.classList.toggle('is-offline', !!on);
    renderOutbox();
    if (on) toast(_('连不上服务器，进入离线记录模式'), 'warn');
  }
  function syncOutbox(manual) {
    var list = outbox();
    if (Sync.busy || !list.length) { renderOutbox(); return Promise.resolve(); }
    Sync.busy = true;
    var ok = 0;
    function next(i) {
      var cur = outbox();
      if (i >= cur.length) return Promise.resolve();
      var it = cur[i];
      if (it.error && !manual) return next(i + 1);     // 出过校验错误的等用户处理
      return api('POST', '/api/qso', it.data).then(function () {
        ok++;
        outboxSave(outbox().filter(function (x) { return x.id !== it.id; }));
        return next(i);
      }, function (err) {
        if (err.offline) { setOffline(true); return; }
        if (err.status === 401) return;               // 需要重新登录，登录后再同步
        cur = outbox();
        cur.forEach(function (x) { if (x.id === it.id) x.error = err.message; });
        outboxSave(cur);
        return next(i + 1);
      });
    }
    return next(0).then(function () {
      Sync.busy = false;
      if (ok) { setOffline(false); toast(_('已同步 {0} 条离线记录', [ok])); loadRecent(); if (App.view === 'book') loadBook(true); }
      renderOutbox();
    }, function () { Sync.busy = false; });
  }
  function renderOutbox() {
    var box = $('#outbox');
    if (!box) return;
    var list = outbox();
    if (!list.length && !App.offline) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<div class="ob-head">' + icon(App.offline ? 'i-alert' : 'i-up') + '<b>' + (App.offline ? _('离线记录模式') : _('待同步')) + '</b>' +
      '<span>' + (list.length ? _('{0} 条记录保存在这台设备上，{1}', [list.length, App.offline ? _('恢复连接后自动同步') : _('正在同步')]) : _('新记录会先保存在这台设备上')) + '</span>' +
      (list.length ? _('<button type="button" class="link-btn" data-ob-sync>立即同步</button>') : '') + '</div>' +
      (list.length ? '<ul class="ob-list">' + list.map(function (it) {
        var d = it.data;
        return '<li class="' + (it.error ? 'err' : '') + '"><span class="c">' + esc(d.call) + '</span><span class="t">' + esc(String(d.ts || '').slice(5, 16)) + '</span>' +
          '<span class="m">' + esc([d.band, d.mode].filter(Boolean).join(' ')) + '</span>' +
          (it.error ? '<span class="e" title="' + esc(it.error) + '">' + esc(it.error) + '</span>' : '') +
          '<button type="button" class="link-btn" data-ob-edit="' + esc(it.id) + _('">改</button><button type="button" class="link-btn danger" data-ob-del="') + esc(it.id) + _('">删</button></li>');
      }).join('') + '</ul>' : '');
  }
  function initOutbox() {
    var box = $('#outbox');
    if (!box) return;
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-ob-sync')) { syncOutbox(true); return; }
      var id = b.getAttribute('data-ob-del') || b.getAttribute('data-ob-edit'), it = outbox().filter(function (x) { return x.id === id; })[0];
      if (!it) return;
      if (b.hasAttribute('data-ob-del')) {
        ask(_('删除这条离线记录？'), _('{0} 还没有同步到服务器，删除后无法找回。', [it.data.call]), _('删除'), true).then(function (ok) {
          if (ok) outboxSave(outbox().filter(function (x) { return x.id !== id; }));
        });
        return;
      }
      // 改：把这条记录放回表单，修改后重新保存（会生成新的 client_id）
      outboxSave(outbox().filter(function (x) { return x.id !== id; }));
      go('log');
      fillForm(Log.form, it.data);
      Log.live = false; var lv = $('[data-live]', Log.form); if (lv) lv.checked = false;
      applyState(Log.form);
      toast(_('已放回表单，修改后点“保存”'));
    });
    window.addEventListener('online', function () { syncOutbox(); });
    window.addEventListener('offline', function () { setOffline(true); });
    setInterval(function () { if (outbox().length) syncOutbox(); }, 20000);
    renderOutbox();
    if (outbox().length) setTimeout(syncOutbox, 1500);
  }

  function recompute() {
    api('POST', '/api/recompute').then(function (r) { toast(_('已重新识别，更新了 {0} 条记录', [r.changed])); }, function (err) { toast(err.message, 'err'); });
  }

  function doImport(f) {
    var box = $('#import-result');
    if (f.size > 32 * 1024 * 1024) { toast(_('文件过大（上限 32 MB）'), 'err'); return; }
    box.hidden = false;
    box.textContent = _('正在导入 {0} …', [f.name]);
    api('POST', '/api/import?skip_dupes=' + ($('#import-skip').checked ? '1' : '0') + '&fill_my=' + ($('#import-fillmy').checked ? '1' : '0'), f, true).then(function (r) {
      box.innerHTML = _('共 <strong>') + r.total + _('</strong> 条：新增 <strong>') + r.added + _('</strong>，重复跳过 <strong>') +
        r.duplicates + _('</strong>，失败 <strong>') + r.failed + '</strong>' +
        (r.filled_my ? _('；其中 <strong>') + r.filled_my + _('</strong> 条补上了我方网格') : '') +
        (r.errors.length ? '<ul>' + r.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>' : '');
      toast(_('导入完成：新增 {0} 条{1}{2}', [r.added, r.duplicates ? _('，跳过重复 ') + r.duplicates + _(' 条') : '', r.failed ? _('，失败 ') + r.failed + _(' 条') : '']), r.failed ? 'err' : undefined);
    }, function (err) { box.textContent = err.message; toast(err.message, 'err'); });
  }

  // ================================================================== 记录页
  // 按台站配置填入：使用呼号、操作员、设备、天线、地址；功率随设备与模式自动
  function applyProfile(force) {
    var S = App.settings, p = currentProfile(), els = Log.form.elements;
    var rig = byId(S.rigs, p.rig), ant = byId(S.antennas, p.antenna), op = byId(S.operators, p.operator);
    var addr = byId(S.addresses, p.address) || ((p.type || 'fixed') === 'fixed' ? homeAddress() : null);
    var vals = {
      station_call: p.call || myCall(), operator: op ? op.call : '', operator_name: op ? (op.name || op.call) : '',
      license_no: (function () { var l = byId(S.licenses, p.license) || primaryLicense(); return l ? (l.number || l.call) : ''; })(),
      my_rig: rig ? rig.name : '', my_antenna: ant ? ant.name : '',
      my_province: addr ? addr.province : '', my_city: addr ? addr.city : '', my_district: addr ? addr.district : '',
      my_landmark: addr ? addr.landmark : '', my_grid: addr ? addr.grid : ''
    };
    Object.keys(vals).forEach(function (k) { if (force || !els[k].value) els[k].value = vals[k] || ''; });
    els._address.value = addr ? addr.name : '';
    if (force) Log.powerManual = false;
    autoPower();
    applyPlace(Log.form);
    updateSummary();
  }

  function modeGroup(m) {
    if (m === 'SSB' || m === 'USB' || m === 'LSB' || m === 'FREEDV') return 'SSB';
    if (m === 'CW') return 'CW';
    if (m === 'AM') return 'AM';
    if (m === 'FM' || m === 'DMR' || m === 'C4FM' || m === 'D-STAR' || m === 'M17') return 'FM';
    return m ? 'DIGI' : '';
  }
  // 根据所选设备、模式、频段带出发射功率（手动改过功率后不再覆盖）
  function autoPower() {
    var els = Log.form.elements;
    Log.powerSrc = '';
    var rig = (App.settings.rigs || []).filter(function (r) { return r.name === els.my_rig.value.trim(); })[0];
    var g = modeGroup(els.mode.value);
    if (rig && g) {
      var mhz = num(els.freq.value);
      if (mhz === null) mhz = BAND_LOW[els.band.value];
      var col = mhz != null && mhz >= 30 ? 'vhf' : 'hf';
      var v = ((rig.power || {})[g] || {})[col];
      if (v) {
        Log.powerSrc = _('按 {0} {1}{2}', [rig.name, g, col === 'hf' ? _(' 短波') : _(' 超短波')]);
        if (!Log.powerManual) els.power.value = v;
      }
    }
    updatePowerHint(Log.form);
  }

  // 呼号读法：按 ICAO / ITU 字母解释法（字母与数字）
  var PHONETIC = { A: 'Alfa', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel',
    I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec',
    R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu' };
  // ICAO / ITU 数字读法
  var DIGIT_READ = ['Zero', 'One', 'Two', 'Tree', 'Fower', 'Fife', 'Six', 'Seven', 'Eight', 'Niner'];
  // 斜杠的读法没有统一标准：ITU / ICAO 用 Stroke，美国常说 Slash，国内也有人读 Portable。点斜杠切换，并记住选择。
  // /P、/M、/MM、/AM 有固定的说法，整体读出来，不逐字母读。
  var SLASH_WORDS = ['Stroke', 'Slash', 'Portable'];
  var SUFFIX_READ = { P: 'Portable', M: 'Mobile', MM: 'Maritime Mobile', AM: 'Aeronautical Mobile' };
  function slashWord() { var w = store('slashWord'); return SLASH_WORDS.indexOf(w) >= 0 ? w : 'Stroke'; }
  // 呼号的读法（一串词），用于整串朗读
  function phoneticWords(call) {
    var parts = String(call || '').toUpperCase().split('/'), out = [];
    parts.forEach(function (seg, i) {
      if (i && i === parts.length - 1 && SUFFIX_READ[seg]) { out.push(SUFFIX_READ[seg]); return; }
      if (i) out.push(slashWord());
      seg.split('').forEach(function (c) { if (PHONETIC[c]) out.push(PHONETIC[c]); else if (/[0-9]/.test(c)) out.push(DIGIT_READ[+c]); });
    });
    return out;
  }
  function phoneticHtml(call) {
    var parts = String(call || '').toUpperCase().split('/');
    function chip(cls, label, word) {
      return '<button type="button" class="ph' + cls + '" data-say="' + esc(word) + _('" aria-label="念 ') + esc(word) + '"><b>' + label + '</b>' + esc(word.slice(label.length)) + '</button>';
    }
    function chars(seg) {
      return seg.split('').map(function (c) {
        if (PHONETIC[c]) return chip('', c, PHONETIC[c]);
        if (/[0-9]/.test(c)) return '<button type="button" class="ph ph-d" data-say="' + DIGIT_READ[+c] + _('" aria-label="念 ') + DIGIT_READ[+c] + '"><b>' + c + '</b>' + DIGIT_READ[+c] + '</button>';
        return '';
      }).join('');
    }
    var speak = Speech.ok() ? _('<button type="button" class="ph ph-say" data-say-all title="完整念一遍" aria-label="完整念一遍呼号的读法">') + icon('i-speaker') + '</button>' : '';
    return speak + parts.map(function (seg, i) {
      if (i === 0) return chars(seg);
      if (i === parts.length - 1 && SUFFIX_READ[seg]) return '<button type="button" class="ph ph-s" data-say="' + SUFFIX_READ[seg] + '"><b>/' + seg + '</b>' + SUFFIX_READ[seg] + '</button>';
      return _('<button type="button" class="ph ph-s ph-slash" data-slash title="斜杠的读法：点按在 Stroke / Slash / Portable 之间切换"><b>/</b>') + slashWord() + '</button>' + chars(seg);
    }).join('');
  }
  // 朗读：用浏览器自带的语音（离线也能用，取决于系统装了哪些英语语音）
  var Speech = {
    ok: function () { return typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined'; },
    voice: function () {
      var vs = window.speechSynthesis.getVoices() || [];
      return vs.filter(function (v) { return /^en[-_](US|GB)/i.test(v.lang); })[0] || vs.filter(function (v) { return /^en/i.test(v.lang); })[0] || null;
    },
    // 字母解释法里几个词按标准读音拼写给语音引擎（Tree、Fower、Fife、Niner 照字面读会怪）
    fix: { Tree: 'tree', Fower: 'fow er', Fife: 'fife', Niner: 'niner', Juliett: 'Juliet', Alfa: 'Alpha', 'X-ray': 'X ray' },
    say: function (words, btns) {
      if (!Speech.ok()) { toast(_('这个浏览器不支持朗读'), 'warn'); return; }
      var synth = window.speechSynthesis, v = Speech.voice();
      synth.cancel();
      $$('.ph.speaking').forEach(function (b) { b.classList.remove('speaking'); });
      words.forEach(function (w, i) {
        var u = new SpeechSynthesisUtterance(Speech.fix[w] || w);
        u.lang = v ? v.lang : 'en-US'; if (v) u.voice = v; u.rate = 0.9;
        var b = btns && btns[i];
        if (b) { u.onstart = function () { b.classList.add('speaking'); }; u.onend = u.onerror = function () { b.classList.remove('speaking'); }; }
        synth.speak(u);
      });
    }
  };
  function updatePhonetic() {
    var call = Log.form.elements.call.value.trim();
    $('#call-phonetic').innerHTML = call ? phoneticHtml(call) : '';
  }
  document.addEventListener('click', function (e) {
    var t;
    if ((t = e.target.closest('[data-say-all]'))) {
      var box = t.closest('.phonetic') || $('#call-phonetic'), call = Log.form.elements.call.value.trim();
      Speech.say(phoneticWords(call), $$('.ph:not(.ph-say)', box));
      return;
    }
    if ((t = e.target.closest('[data-say]'))) { Speech.say([t.getAttribute('data-say')], [t]); return; }
    if (!e.target.closest('[data-slash]')) return;
    var w = SLASH_WORDS[(SLASH_WORDS.indexOf(slashWord()) + 1) % SLASH_WORDS.length];
    store('slashWord', w);
    updatePhonetic();
    toast(_('斜杠读作 {0}', [w]));
    Speech.say([w]);
  });

  function initLog() {
    var form = Log.form = $('#log-form');
    buildBar($('[data-bar="log"]', form));
    buildForm($('[data-form="log"]', form), 'log');
    var els = form.elements;
    wireForm(form);

    var live = $('[data-live]', form);
    live.addEventListener('change', function () { Log.live = live.checked; tickClocks(); Live.lastRig = ''; if (Live.link) applyRig(Log.live ? Live.link.rig : null); });
    ['date', 'time'].forEach(function (k) {
      els[k].addEventListener('input', function () { Log.live = false; live.checked = false; });
    });
    els.mode.addEventListener('change', function () { setRstDefaults(false); updateChips(); refreshDupe(); });
    els.band.addEventListener('change', refreshDupe);
    els.freq.addEventListener('input', debounce(refreshDupe, 200));
    form.addEventListener('statechange', function () { setRstDefaults(false); refreshDupe(); store('last', lastPrefs()); });
    $$('[data-mode-chip]', form).forEach(function (c) {
      c.addEventListener('click', function () {
        els.mode.value = c.getAttribute('data-mode-chip');
        els.mode.dispatchEvent(new Event('change'));
      });
    });
    $('[data-profile]', form).addEventListener('change', function () {
      store('profile', this.value);
      applyProfile(true);
      if (Log.lookup) lookup();
    });
    els.power.addEventListener('input', function (e) { if (e.isTrusted) { Log.powerManual = true; updatePowerHint(form); } });
    els.mode.addEventListener('change', autoPower);
    els.band.addEventListener('change', autoPower);
    els.freq.addEventListener('input', debounce(autoPower, 150));
    els.my_rig.addEventListener('change', autoPower);
    els.my_rig.addEventListener('combopick', function () { Log.powerManual = false; autoPower(); });
    els.my_grid.addEventListener('change', function () { if (Log.lookup) lookup(); });

    var doLookup = debounce(lookup, 280);
    bindCallInput(els.call, function () {
      unmarkField(els.call);
      updatePhonetic();
      doLookup();
    });
    initCallpad(els.call, function () { els.rst_sent.focus(); els.rst_sent.select(); });
    els.call.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        els.rst_sent.focus();
        els.rst_sent.select();
      }
    });
    ['name', 'grid', 'province', 'city', 'district', 'rig', 'antenna'].forEach(function (k) {
      els[k].addEventListener('input', function () { delete Log.prefilled[k]; });
    });
    var more = $('details.more', form);
    more.open = !!store('moreOpen');
    more.addEventListener('toggle', function () { store('moreOpen', more.open); });

    var sum = debounce(function () { updateSummary(); updatePlaceSummary(form); }, 60);
    form.addEventListener('input', sum);
    form.addEventListener('change', sum);
    form.addEventListener('click', function (e) {
      var b = e.target.closest('[data-place-toggle]');
      if (!b) return;
      store('placeOpen', !placeOpen());
      applyState(form);
      if (placeOpen()) { var c = form.elements.country; setTimeout(function () { scrollIntoViewSoft(c, 'nearest'); }, 30); }
    });
    form.addEventListener('submit', function (e) { e.preventDefault(); saveLog(); });
    form.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveLog(); }
      if (e.key === 'Escape' && $('#dialog').hidden) { e.preventDefault(); resetLog(); }
    });
    $('#log-reset').addEventListener('click', function () { resetLog(); applyContestToForm(); });
    initContest();
    initNet();
    initBeacon();
    initSpecialCalls();
  }

  function lastPrefs() {
    var els = Log.form.elements;
    return { freq: els.freq.value, band: els.band.value, mode: els.mode.value, via: els.via.value, qso_type: els.qso_type.value };
  }

  function setRstDefaults(force) {
    var els = Log.form.elements;
    var def = defaultRst(els.mode.value);
    ['rst_sent', 'rst_rcvd'].forEach(function (k) {
      if (force || !els[k].value || els[k].value === Log.lastRst) els[k].value = def;
      els[k].placeholder = def || (els.mode.value && !PHONE[els.mode.value] ? '-10' : '');
    });
    Log.lastRst = def;
  }

  function updateChips() {
    var m = Log.form.elements.mode.value;
    $$('[data-mode-chip]', Log.form).forEach(function (c) { c.classList.toggle('on', c.getAttribute('data-mode-chip') === m); });
  }

  // 保存后清空：保留频率、模式、方式、中继/卫星信息、比赛与我方信息，方便连续记录
  var KEEP_AFTER_SAVE = { freq: 1, band: 1, mode: 1, power: 1, rpt_name: 1, freq_rx: 1, ctcss: 1, ctcss_rx: 1, _offset: 1,
    sat_name: 1, sat_mode: 1, contest_id: 1, stx: 1, prop_mode: 1, net: 1 };
  PROFILE_KEYS.forEach(function (k) { KEEP_AFTER_SAVE[k] = 1; });

  function resetLog(first) {
    setTimeout(applySatellite, 0);
    if (Log.swlSt) { Log.swlSt = null; var qb = $('[data-seg="qso_type"] [data-v=""]', Log.form); if (qb) { qb.disabled = false; qb.title = ''; } }   // 只能守听的台：保存后解锁
    var form = Log.form, els = form.elements;
    Log.linkImage = null;   // 清空表单时不再把图片关联到下一条记录
    if (first) {
      var last = store('last') || {};
      DATA_FIELDS.forEach(function (f) { if (els[f.k]) els[f.k].value = ''; });
      els.freq.value = last.freq || '';
      els.band.value = last.band || '';
      els.mode.value = last.mode || 'SSB';
      els.qso_type.value = last.qso_type || '';
      els.via.value = last.via || '';
      applyProfile(true);
    } else {
      DATA_FIELDS.forEach(function (f) { if (!KEEP_AFTER_SAVE[f.k] && els[f.k]) els[f.k].value = ''; });
      if (!els.power.value) els.power.value = currentProfile().power || '';
    }
    AUTO_KEYS.forEach(function (k) { if (els[k].tagName !== 'SELECT') clearAuto(els[k]); });
    setRstDefaults(true);
    updateChips();
    Log.prefilled = {};
    Log.live = true;
    $('[data-live]', form).checked = true;
    clearFieldErrors(form);
    $('#log-error').textContent = '';
    Log.powerManual = false;
    if (!first) autoPower();
    updatePhonetic();
    applyState(form);
    renderLookup(null);
    tickClocks();
    if (!first) els.call.focus();
  }

  function saveLog() {
    var form = Log.form;
    if (Log.live) tickClocks();
    var data = readForm(form);
    var msg = validate(form, data);
    $('#log-error').textContent = msg;
    if (msg) return;
    var issue = data.qso_type === 'SWL' ? null : updatePowerHint(form);
    var confirmIt = Promise.resolve(true);
    if (!data.freq || !data.mode) {
      confirmIt = ask(_('缺少{0}', [!data.freq ? _('通信频率') : _('通信模式')]), _('《业余无线电台管理办法》第三十六条要求日志如实记入通信时间、频率、模式和对象。{0}仍要保存吗？', [!data.freq && data.band ? _('目前只填了波段。') : '']), _('仍然保存'));
    }
    if (contestDupe(Contest.worked) && Contest.worked.id === (data.contest_id || '').toUpperCase()) {
      confirmIt = confirmIt.then(function (ok) {
        return ok ? ask(_('比赛内重复'), _('{0} 在本比赛中{1}已经联络过，通常不计分。仍要保存吗？', [data.call, { band: _('本波段'), bandmode: _('本波段本模式'), once: '' }[contestState().dupe]]), _('仍然保存')) : false;
      });
    }
    // 同一种超限在本次打开页面期间只确认一次；功率框下方的红字提示一直保留
    if (issue && !Log.powerOk[issue]) {
      confirmIt = confirmIt.then(function (ok) {
        return ok ? ask(_('功率可能不合规'), _('{0}。请核对实际发射功率；如果确实如此，仍可如实保存。本次打开页面期间同样的情况不再询问。', [issue]), _('仍然保存'), true)
          .then(function (yes) { if (yes) Log.powerOk[issue] = true; return yes; }) : false;
      });
    }
    confirmIt.then(function (ok) {
      if (!ok) { form.elements.power.focus(); return; }
      var btn = $('#log-save');
      btn.disabled = true;
      data.client_id = newClientId();
      api('POST', '/api/qso', data).then(function (q) {
        setOffline(false);
        store('last', lastPrefs());
        if (data.via === 'RPT' && data.band && parseOff(form.elements._offset.value) !== null) {
          var mem = store('offsets') || {};
          mem[data.band] = fmtOff(parseOff(form.elements._offset.value));
          store('offsets', mem);
        }
        toast((q.qso_type === 'SWL' ? _('已保存守听 ') : _('已保存 ')) + q.call, 'ok', {
          label: _('撤销'), fn: function () { api('DELETE', '/api/qso/' + q.id).then(function () { toast(_('已撤销')); loadRecent(); }); }
        });
        if (Log.linkImage) {
          var imgId = Log.linkImage;
          Log.linkImage = null;
          api('PUT', '/api/images/' + imgId, { qso_id: q.id, call: q.call }).catch(function (e) { toast(_('图片没能关联到这条通联：{0}', [e.message]), 'err'); });
        }
        resetLog();
        loadRecent();
        if (contestState().on) refreshContest();
        if (netState().on) refreshNet(true);
        if (beaconState().on) { Bcn.step = ''; renderBeacon(); loadBeaconHeard(); }
      }, function (err) {
        if (!err.offline) { $('#log-error').textContent = err.message; return; }
        // 连不上服务器：先存在这台设备上，恢复连接后自动补传
        outboxAdd(data);
        setOffline(true);
        store('last', lastPrefs());
        toast(_('已离线保存 {0}，恢复连接后自动同步', [data.call]), 'warn');
        resetLog();
        if (contestState().on) { var c = Contest.info; if (c) { c.next_serial = (c.next_serial || 1) + 1; c.count = (c.count || 0) + 1; } applyContestToForm(); renderContestFoot(); }
      })
        .then(function () { btn.disabled = false; });
    });
  }

  function lookup() {
    var call = Log.form.elements.call.value.trim();
    var seq = ++Log.lookupSeq;
    if (call.length < 3) { renderLookup(null); return; }
    var mygrid = Log.form.elements.my_grid.value.trim();
    api('GET', '/api/lookup?call=' + encodeURIComponent(call) + (mygrid ? '&mygrid=' + encodeURIComponent(mygrid) : ''))
      .then(function (r) { if (seq === Log.lookupSeq) { renderLookup(r); callbook(call, seq); checkContestDupe(call); checkNetDupe(call); } }).catch(function () {});
  }

  function refreshDupe() { if (Log.lookup) renderLookup(Log.lookup); }

  function renderLookup(r) {
    Log.lookup = r;
    var box = $('#lookup'), meta = $('#call-meta'), els = Log.form.elements;
    Object.keys(Log.prefilled).forEach(function (k) { if (els[k].value === Log.prefilled[k]) els[k].value = ''; });
    Log.prefilled = {};
    AUTO_KEYS.forEach(function (k) { if (els[k].tagName !== 'SELECT') clearAuto(els[k]); });
    if (!r) {
      box.innerHTML = '<div class="lookup-empty">' + icon('i-search') + _('<p>输入呼号后，这里会显示该电台的历史通联、所在地区与距离。</p></div>');
      meta.innerHTML = '';
      applyState(Log.form);
      return;
    }
    var autoVals = { country: r.country, province: r.province, dxcc: r.dxcc, cqz: r.cqz, ituz: r.ituz };
    Object.keys(autoVals).forEach(function (k) { if (autoVals[k]) { els[k].placeholder = P(String(autoVals[k])); els[k].setAttribute('data-auto', '1'); els[k].setAttribute('data-auto-v', autoVals[k]); } });
    applyPlace(Log.form);

    var band = els.band.value, mode = els.mode.value, swl = els.qso_type.value === 'SWL';
    var dupe = !swl && r.worked.some(function (w) { return w[0] === band && w[1] === mode; });
    var badge = r.count === 0
      ? '<span class="badge badge-new">' + (swl ? _('首次守听') : _('首次通联')) + '</span>'
      : dupe ? '<span class="badge badge-dupe">' + icon('i-alert') + _('本波段模式已联络</span>')
        : _('<span class="badge badge-worked">已通联 ') + r.count + _(' 次</span>');
    var region = r.mobile ? _('{0}（不属于任何国家/地区）', [r.mobile === 'MM' ? _('海上移动') : _('航空移动')]) : [r.country, r.province].filter(Boolean).join(' · ');
    var mini = r.count === 0 ? '<span class="badge badge-new">' + (swl ? _('首次守听') : _('首次')) + '</span>'
      : dupe ? '<span class="badge badge-dupe">' + icon('i-alert') + _('重复</span>')
        : _('<span class="badge badge-worked">联过 ') + r.count + _(' 次</span>');
    var fe = fameEntry(r.call);
    var special = beaconCall(r.call) ? _('<span class="badge badge-special">信标</span>') : fe ? '<span class="badge badge-special">' + esc(fe.badge) + '</span>' : fameRare(r.dxcc) ? _('<span class="badge badge-special">稀有实体</span>') : TIME_STATIONS[r.call] ? _('<span class="badge badge-special">授时台</span>') : /^BR\d[A-Z]{1,4}$/.test(r.call) ? _('<span class="badge badge-special">中继台？</span>') : '';
    meta.innerHTML = '<div class="meta-line">' + (region ? '<span class="country">' + esc(region) + '</span>' : '') + special + mini + '</div>' +
      (region && !r.mobile ? '<div class="country-sub">' + (r.zone_hint ? _('在 {0} 区操作：{1} · ', [r.zone_hint.area, r.zone_hint.provinces.join(' / ')]) : '') +
        (r.cty_source === 'builtin' ? _('前缀估算') : 'DXCC ' + (r.dxcc || '—') + ' · CQ ' + (r.cqz || '—') + ' · ITU ' + (r.ituz || '—')) +
        (dupe ? _(' · 本波段模式已联络') : '') + '</div>' : '');

    var facts = [];
    if (r.cqz) facts.push('CQ ' + r.cqz);
    if (r.ituz) facts.push('ITU ' + r.ituz);
    if (r.cont_name) facts.push(r.cont_name);
    if (r.distance != null) facts.push(fmtKm(r.distance));
    var html = specialCallCard(r) + '<div class="lookup-top"><p class="lookup-call">' + esc(r.call) + '</p>' + badge + '</div>' +
      '<div class="lookup-country">' + esc(region || _('未知地区')) + (facts.length ? '<span class="facts">' + esc(facts.join(' · ')) + '</span>' : '') + '</div>' +
      // 带前缀 / 后缀时说明主呼号：首次、重复、历史都按主呼号算
      (r.parts && r.parts.base && r.parts.base !== r.call ? _('<p class="lookup-parts">主呼号 <b class="mono">') + esc(r.parts.base) + '</b>' +
        (r.parts.notes.length ? ' · ' + esc(r.parts.notes.join(' · ')) : '') + '</p>' : '') +
      (r.variants && r.variants.length ? _('<p class="lookup-parts">也用过：') + r.variants.slice(0, 6).map(function (v) { return '<span class="mono">' + esc(v) + '</span>'; }).join('、') + '</p>' : '');
    if (r.count || r.swl_count) {
      if (r.worked.length) {
        html += '<div class="worked">' + r.worked.map(function (w) {
          var hit = w[0] === band && w[1] === mode;
          return '<span class="' + (hit ? 'hit' : '') + '">' + esc((w[0] || '?') + ' ' + (w[1] || '')) + '</span>';
        }).join('') + '</div>';
      }
      html += '<ul class="mini-list">' + r.recent.map(function (q) {
        return '<li><span class="d">' + esc(q.ts.slice(0, 16)) + '</span><span class="m">' +
          esc([q.call !== r.call ? q.call : '', q.qso_type === 'SWL' ? _('守听') : '', q.via ? VIA_NAME[q.via] : '', q.band, q.mode].filter(Boolean).join(' ')) + '</span></li>';
      }).join('') + '</ul>';
      var filled = [];
      ['name', 'grid', 'province', 'city', 'district', 'rig', 'antenna'].forEach(function (k) {
        if (!els[k].value && r.latest[k] && !(k === 'province' && r.latest[k] === r.province)) {
          els[k].value = r.latest[k]; Log.prefilled[k] = r.latest[k]; filled.push(k);
        }
      });
      if (filled.length) html += _('<p class="prefill-note">已从历史记录带出姓名、位置等信息</p>');
    }
    updatePlaceSummary(Log.form);
    var hq = Online.cfg && Online.cfg.hamqth;
    if (callbookEnabled()) html += _('<div class="callbook" id="callbook"><p class="cb-none">正在查询 HamQTH…</p></div>');
    else if (hq && hq.enabled) html += _('<div class="callbook" id="callbook"><button type="button" class="link-btn" id="cb-manual">查询 HamQTH</button></div>');
    box.innerHTML = html;
    var mb = $('#cb-manual');
    if (mb) mb.addEventListener('click', function () { $('#callbook').innerHTML = _('<p class="cb-none">正在查询 HamQTH…</p>'); callbook(r.call, Log.lookupSeq, true); });
    applyState(Log.form);
  }

  function loadRecent() {
    api('GET', '/api/qso?limit=8').then(function (r) {
      var list = $('#recent-list');
      if (!r.items.length) { list.innerHTML = _('<li class="recent-empty">还没有记录。</li>'); return; }
      list.innerHTML = r.items.map(function (q) {
        var tag = q.qso_type === 'SWL' ? _('守听') : q.via ? VIA_NAME[q.via] : '';
        return '<li><button type="button" data-edit="' + q.id + '">' +
          '<span class="c">' + esc(q.call) + (tag ? '<i class="mini-tag">' + tag + '</i>' : '') + '</span><span class="t">' + esc(q.ts.slice(5, 16)) + '</span>' +
          '<span class="s">' + esc(q.name || place(q) || P(q.country || '')) + '</span>' +
          '<span class="b">' + esc([q.band, q.mode].filter(Boolean).join(' · ')) + '</span></button></li>';
      }).join('');
    }).catch(function () {});
  }

  // ================================================================== 单条记录导出为格式化 JSON
  function recordJson(q) {
    function prune(o) {
      var r = {};
      Object.keys(o).forEach(function (k) {
        var v = o[k];
        if (v === '' || v === null || v === undefined) return;
        if (typeof v === 'object' && !Array.isArray(v)) { v = prune(v); if (!Object.keys(v).length) return; }
        r[k] = v;
      });
      return r;
    }
    function n(v) { var f = num(v); return f === null ? null : f; }
    function iso(t) { return t ? String(t).replace(' ', 'T') + 'Z' : null; }
    var obj = {
      format: 'qsolog-record@1',
      id: q.id, call: q.call, type: q.qso_type === 'SWL' ? 'SWL' : 'QSO',
      time_utc: q.ts ? q.ts.slice(0, 16).replace(' ', 'T') + 'Z' : null, time_off_utc: q.time_off ? q.time_off.slice(0, 5) : null,
      via: { '': 'direct', RPT: 'repeater', SAT: 'satellite', NET: 'internet' }[q.via || ''],
      radio: {
        band: q.band, mode: q.mode, freq_mhz: n(q.freq), freq_rx_mhz: n(q.freq_rx),
        offset_mhz: q.via === 'RPT' && q.freq && q.freq_rx ? Math.round((q.freq - q.freq_rx) * 1e6) / 1e6 : null,
        tx_power_w: n(q.power), ctcss_tx: q.ctcss, ctcss_rx: q.ctcss_rx, repeater: q.rpt_name,
        satellite: q.sat_name, sat_mode: q.sat_mode, propagation: q.prop_mode
      },
      report: { rst_sent: q.rst_sent, rst_rcvd: q.rst_rcvd, heard_with: q.heard_with },
      contact: {
        name: q.name, country: q.country, province: q.province, city: q.city, district: q.district, landmark: q.landmark,
        qth: q.qth, grid: q.grid, dxcc: n(q.dxcc), continent: q.cont, cq_zone: n(q.cqz), itu_zone: n(q.ituz),
        rig: q.rig, antenna: q.antenna, power_w: n(q.rx_pwr)
      },
      station: {
        callsign: q.station_call, operator: q.operator, operator_name: q.operator_name, license_no: q.license_no, grid: q.my_grid,
        province: q.my_province, city: q.my_city, district: q.my_district, landmark: q.my_landmark,
        rig: q.my_rig, antenna: q.my_antenna, sota_ref: q.my_sota_ref, pota_ref: q.my_pota_ref
      },
      activity: { contest_id: q.contest_id, stx: q.stx, srx: q.srx, sota_ref: q.sota_ref, pota_ref: q.pota_ref, iota: q.iota },
      qsl: { sent: q.qsl_sent, rcvd: q.qsl_rcvd, via: q.qsl_via, sent_via: q.qsl_sent_via, ref: q.qsl_ref, lotw_sent: q.lotw_sent,
        lotw_rcvd: q.lotw_rcvd, eqsl_sent: q.eqsl_sent, eqsl_rcvd: q.eqsl_rcvd },
      distance_km: q.distance, comment: q.comment, created_at: iso(q.created_at), updated_at: iso(q.updated_at)
    };
    return JSON.stringify(prune(obj), null, 2);
  }
  // http 局域网访问时浏览器不提供 clipboard API，退回 execCommand；仍失败则弹出文本框手动复制
  // 读取用户选中的本地文件为 ArrayBuffer：新浏览器用 file.arrayBuffer()，旧版 Edge 没有它，退回 FileReader
  function readFileBuffer(f) {
    if (f.arrayBuffer) return f.arrayBuffer();
    return new Promise(function (ok, no) {
      var r = new FileReader();
      r.onload = function () { ok(r.result); };
      r.onerror = function () { no(r.error || new Error(_('读取文件失败'))); };
      r.readAsArrayBuffer(f);
    });
  }
  function copyText(text) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return ok;
    }
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
    }
    return Promise.resolve(fallback());
  }
  function copyRecord(q) {
    var text = recordJson(q);
    copyText(text).then(function (ok) {
      if (ok) { toast(_('已复制 {0} 的 JSON', [q.call])); return; }
      $('#jsonbox-text').value = text;
      $('#jsonbox').hidden = false;
      setTimeout(function () { $('#jsonbox-text').select(); }, 30);
    });
  }
  function initJsonBox() {
    $$('[data-close]', $('#jsonbox')).forEach(function (el) { el.addEventListener('click', function () { $('#jsonbox').hidden = true; }); });
    $('#jsonbox-select').addEventListener('click', function () { $('#jsonbox-text').select(); });
    $('#jsonbox').addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); $('#jsonbox').hidden = true; } });
  }

  // ================================================================== 日志页
  var FILTERS = ['q', 'band', 'mode', 'type', 'via', 'province', 'qsl', 'issue', 'from', 'to'];
  function filterParams() {
    var p = {};
    FILTERS.forEach(function (k) { p[k] = $('#flt-' + k).value.trim(); });
    return p;
  }
  function exportUrl(fmt, withFilters) {
    var p = withFilters ? filterParams() : {};
    delete p.issue;
    p.format = fmt;
    return '/api/export?' + Object.keys(p).filter(function (k) { return p[k]; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(p[k]); }).join('&');
  }

  function initBook() {
    $('#flt-band').insertAdjacentHTML('beforeend', bandOptions(true));
    $('#flt-mode').insertAdjacentHTML('beforeend', modeOptions());
    var reload = debounce(function () { loadBook(true); }, 250);
    $('#flt-q').addEventListener('input', reload);
    FILTERS.slice(1).forEach(function (k) { $('#flt-' + k).addEventListener('change', reload); });
    $('#flt-clear').addEventListener('click', function () { FILTERS.forEach(function (k) { $('#flt-' + k).value = ''; }); loadBook(true); });
    $('#flt-toggle').addEventListener('click', function () {
      var f = $('.filters');
      f.classList.toggle('open');
      this.setAttribute('aria-expanded', String(f.classList.contains('open')));
    });
    $('#book-more').addEventListener('click', function () { loadBook(false); });
    $('#book-body').addEventListener('click', function (e) {
      var j = e.target.closest('[data-json]');
      if (j) {
        e.stopPropagation();
        var q = Book.items.filter(function (x) { return x.id === +j.getAttribute('data-json'); })[0];
        if (q) copyRecord(q);
        return;
      }
      var tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      if (Book.selMode) {
        var cb = $('[data-sel]', tr);
        if (e.target !== cb) cb.checked = !cb.checked;
        selectRow(+tr.getAttribute('data-id'), cb.checked, tr);
        return;
      }
      openEdit(+tr.getAttribute('data-id'));
    });
    $('#book-body').addEventListener('keydown', function (e) {
      var tr = e.target.closest('tr[data-id]');
      if (!tr || e.target.matches('[data-sel]') || !(e.key === 'Enter' || e.key === ' ')) return;
      e.preventDefault();
      if (Book.selMode) { var cb = $('[data-sel]', tr); cb.checked = !cb.checked; selectRow(+tr.getAttribute('data-id'), cb.checked, tr); }
      else openEdit(+tr.getAttribute('data-id'));
    });
    initBatch();
    $$('[data-export]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = document.createElement('a');
        a.href = exportUrl(b.getAttribute('data-export'), !!b.closest('#view-book'));
        a.download = '';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      });
    });
  }

  function qslCell(q) {
    function s(v, label, title) {
      var c = v === 'Y' ? 'y' : (v === 'R' || v === 'Q') ? 'r' : '';
      return '<span class="' + c + '" title="' + title + '">' + label + '</span>';
    }
    var lotw = q.lotw_rcvd === 'Y' ? _('<span class="y" title="LoTW 已确认">L</span>') : '';
    var eqsl = q.eqsl_rcvd === 'Y' ? _('<span class="y" title="eQSL 已确认">E</span>') : '';
    return '<span class="qsl">' + s(q.qsl_sent, _('发'), _('QSL 卡已发')) + s(q.qsl_rcvd, _('收'), _('QSL 卡已收')) + lotw + eqsl + '</span>';
  }

  function shortPlaceholders() {
    var q = $('#flt-q');
    if (q && window.matchMedia('(max-width: 720px)').matches) q.placeholder = _('搜索呼号、姓名…');
  }

  function rowHtml(q) {
    var swl = q.qso_type === 'SWL';
    var rst = swl ? (q.rst_sent ? esc(q.rst_sent) : '<span class="dim">—</span>')
      : (q.rst_sent || q.rst_rcvd ? esc(q.rst_sent || '—') + '<i>/</i>' + esc(q.rst_rcvd || '—') : '<span class="dim">—</span>');
    var loc = place(q);
    var whoParts = [q.name, loc, q.grid].filter(Boolean);
    var who = whoParts.length
      ? '<span class="n">' + esc(whoParts[0]) + '</span>' + (whoParts.length > 1 ? '<span class="q">' + esc(whoParts.slice(1).join(' · ')) + '</span>' : '')
      : '<span class="dim">—</span>';
    var tags = '';
    if (swl) tags += _('<span class="mini-tag swl">守听</span>');
    if (q.via) tags += '<span class="mini-tag">' + VIA_NAME[q.via] + '</span>';
    if (q.power_issue) tags += '<span class="mini-tag bad" title="' + esc(q.power_issue) + _('">功率</span>');
    tags += fameBadge(q);
    var freqHtml = q.freq ? esc(fmtFreq(q.freq)) : '<span class="dim">—</span>';
    if ((q.via === 'RPT' || q.via === 'SAT') && q.freq_rx) {
      freqHtml = _('<span class="fx" title="接收（下行）">') + esc(fmtFreq(q.freq_rx)) + '</span>' +
        '<span class="q">' + (q.freq ? _('<span class="nw">发 ') + esc(fmtFreq(q.freq)) + '</span>' : '') + (q.freq && q.via === 'RPT' ? '<span class="nw">（' + fmtOff(q.freq - q.freq_rx) + '）</span>' : '') +
        (q.ctcss ? ' <span class="nw">· ' + esc(q.ctcss) + '</span>' : '') + '</span>';
    }
    var on = Book.selMode && Book.sel[q.id];
    var box = Book.selMode ? '<input type="checkbox" class="row-sel" data-sel="' + q.id + '"' + (on ? ' checked' : '') + _(' aria-label="选择 ') + esc(q.call) + ' ' + esc(q.ts.slice(0, 16)) + '">' : '';
    return '<tr data-id="' + q.id + '" tabindex="0"' + (on ? ' class="sel"' : '') + '>' +
      '<td class="td-date"><span class="d">' + esc(q.ts.slice(0, 10)) + '</span><span class="t">' + esc(q.ts.slice(11, 16)) + '</span></td>' +
      '<td class="td-call">' + box + '<span class="cs">' + esc(q.call) + '</span>' + tags + '</td>' +
      '<td class="td-freq num">' + freqHtml + '</td>' +
      '<td class="td-band">' + (q.band ? '<span class="tag">' + esc(q.band) + '</span>' : '<span class="dim">—</span>') + '</td>' +
      '<td class="td-mode">' + (q.band ? '<span class="tag mobile-band">' + esc(q.band) + '</span>' : '') +
        (q.mode ? '<span class="tag tag-mode">' + esc(q.mode) + '</span>' : '<span class="dim">—</span>') + '</td>' +
      '<td class="td-rst">' + rst + '</td>' +
      '<td class="td-who">' + who + '</td>' +
      '<td class="td-country">' + esc(P(q.country || '')) + '</td>' +
      '<td class="td-qsl">' + qslCell(q) + '</td>' +
      '<td class="td-act"><button type="button" class="icon-btn" data-json="' + q.id + _('" title="复制 JSON" aria-label="复制 JSON">') + icon('i-copy') + '</button></td></tr>';
  }

  // ---- 批量操作：多选后统一修改 QSL / LoTW / eQSL 状态、导出、补我方网格或删除
  function selCount() { return Object.keys(Book.sel).length; }
  function selIds() { return Object.keys(Book.sel).map(Number); }
  function selectRow(id, on, tr) {
    if (on) Book.sel[id] = true; else delete Book.sel[id];
    if (tr) tr.classList.toggle('sel', !!on);
    updateBatch();
  }
  function updateBatch() {
    var n = selCount(), page = Book.items.length && Book.items.every(function (q) { return Book.sel[q.id]; });
    $('#batch-count').textContent = n ? _('已选 {0} 条', [n.toLocaleString()]) : _('未选择');
    var pg = $('#batch-page');
    pg.checked = !!page;
    pg.indeterminate = !page && Book.items.some(function (q) { return Book.sel[q.id]; });
    $('#batch-all').hidden = !(Book.total > Book.items.length) || n >= Book.total;
    $('#batch-all').textContent = _('选择全部 {0} 条筛选结果', [Book.total.toLocaleString()]);
    ['batch-apply', 'batch-export', 'batch-fillmy', 'batch-delete'].forEach(function (id) { $('#' + id).disabled = !n; });
  }
  function setSelMode(on) {
    Book.selMode = on;
    if (!on) Book.sel = {};
    $('#batch-bar').hidden = !on;
    $('#book-select').setAttribute('aria-pressed', String(on));
    $('#view-book').classList.toggle('selecting', on);
    $('#book-body').innerHTML = Book.items.map(rowHtml).join('');
    updateBatch();
  }
  function batchValues() {
    var f = $('#batch-field').value, sel = $('#batch-value');
    var opts = f === 'qsl_sent_via' ? QSL_VIA_OPTS : QSL_OPTS;
    sel.innerHTML = opts.map(function (o) { return '<option value="' + o[0] + '">' + (o[0] ? esc(o[1]) : _('清空')) + '</option>'; }).join('');
    sel.value = f === 'qsl_sent_via' ? 'B' : 'Y';
  }
  function batchCall(body) {
    body.ids = selIds();
    return api('POST', '/api/qsobatch', body);
  }
  function initBatch() {
    $('#book-select').addEventListener('click', function () { setSelMode(!Book.selMode); });
    $('#batch-done').addEventListener('click', function () { setSelMode(false); });
    $('#batch-page').addEventListener('change', function () {
      var on = this.checked;
      Book.items.forEach(function (q) { if (on) Book.sel[q.id] = true; else delete Book.sel[q.id]; });
      $$('#book-body tr[data-id]').forEach(function (tr) { tr.classList.toggle('sel', on); $('[data-sel]', tr).checked = on; });
      updateBatch();
    });
    $('#batch-all').addEventListener('click', function () {
      var p = filterParams();
      p.ids_only = '1';
      var qs = Object.keys(p).filter(function (k) { return p[k]; }).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(p[k]); }).join('&');
      api('GET', '/api/qso?' + qs).then(function (r) {
        r.ids.forEach(function (id) { Book.sel[id] = true; });
        $$('#book-body tr[data-id]').forEach(function (tr) { tr.classList.add('sel'); $('[data-sel]', tr).checked = true; });
        updateBatch();
        if (r.more) toast(_('一次最多选择 5000 条，已选前 5000 条'), 'err');
      }, function (err) { toast(err.message, 'err'); });
    });
    $('#batch-field').addEventListener('change', batchValues);
    batchValues();
    $('#batch-apply').addEventListener('click', function () {
      var f = $('#batch-field'), v = $('#batch-value'), n = selCount(), set = {};
      set[f.value] = v.value;
      var what = _('{0}设为“{1}”', [f.options[f.selectedIndex].text, v.options[v.selectedIndex].text]);
      ask(_('批量修改 {0} 条记录？', [n]), _('把所选 {0} 条记录的{1}。', [n, what]), _('修改')).then(function (ok) {
        if (!ok) return;
        batchCall({ action: 'set', set: set }).then(function (r) { toast(_('已修改 {0} 条：{1}', [r.changed, what])); loadBook(true); },
          function (err) { toast(err.message, 'err'); });
      });
    });
    $('#batch-fillmy').addEventListener('click', function () {
      batchCall({ action: 'fill_my' }).then(function (r) { toast(r.changed ? _('已为 {0} 条记录补上我方网格', [r.changed]) : _('所选记录都已有我方网格')); loadBook(true); },
        function (err) { toast(err.message, 'err'); });
    });
    $('#batch-export').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      fetch('/api/qsobatch', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'QSOLog', 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'export', ids: selIds() }) }).then(function (res) {
        if (!res.ok) return res.json().then(function (j) { throw new Error((j && j.error) || _('导出失败')); });
        var name = ((res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || 'qsolog-selected.adi';
        return res.blob().then(function (b) {
          var a = document.createElement('a');
          a.href = URL.createObjectURL(b); a.download = name;
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
          toast(_('已导出 {0} 条记录', [selCount()]));
        });
      }).catch(function (err) { toast(err.message, 'err'); }).then(function () { btn.disabled = !selCount(); });
    });
    $('#batch-delete').addEventListener('click', function () {
      var n = selCount();
      var young = Book.items.some(function (q) { return Book.sel[q.id] && daysUntil(q.ts.slice(0, 10)) > -730; });
      ask(_('删除 {0} 条记录？', [n]), _('所选 {0} 条记录将被删除，无法撤销（建议先在“设置 → 备份”里下载完整备份）。{1}', [n, young ? _('注意：《业余无线电台管理办法》第三十六条要求电台日志保留 2 年以上，其中有不满 2 年的记录。') : '']), _('删除 {0} 条', [n]), true).then(function (ok) {
        if (!ok) return;
        batchCall({ action: 'delete' }).then(function (r) { toast(_('已删除 {0} 条记录', [r.changed])); Book.sel = {}; loadBook(true); },
          function (err) { toast(err.message, 'err'); });
      });
    });
  }

  var bookSeq = 0;
  function loadBook(reset) {
    if (reset) Book.offset = 0;
    var p = filterParams();
    p.limit = Book.limit;
    p.offset = Book.offset;
    var qs = Object.keys(p).filter(function (k) { return p[k] !== '' && p[k] != null; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(p[k]); }).join('&');
    var seq = ++bookSeq;
    api('GET', '/api/qso?' + qs).then(function (r) {
      if (seq !== bookSeq) return;
      Book.items = reset ? r.items : Book.items.concat(r.items);
      Book.total = r.total;
      Book.offset = Book.items.length;
      var body = $('#book-body');
      if (reset) body.innerHTML = r.items.map(rowHtml).join('');
      else body.insertAdjacentHTML('beforeend', r.items.map(rowHtml).join(''));
      $('#book-count').textContent = r.total ? r.total.toLocaleString() : '';
      if (Book.selMode) updateBatch();
      $('#book-empty').hidden = Book.items.length > 0;
      $('.qso-table thead').hidden = Book.items.length === 0;
      var more = $('#book-more');
      more.hidden = Book.items.length >= r.total;
      more.textContent = _('加载更多（剩余 {0} 条）', [r.total - Book.items.length]);
      var filtered = FILTERS.some(function (k) { return p[k]; });
      var nf = FILTERS.slice(1).filter(function (k) { return p[k]; }).length;
      $('#flt-badge').textContent = nf ? String(nf) : '';
      if (nf && !$('.filters').classList.contains('open') && p.issue) $('.filters').classList.add('open');
      $('.empty-title', $('#book-empty')).textContent = filtered ? _('没有符合条件的记录') : _('暂无通联记录');
      $('.empty-desc', $('#book-empty')).textContent = filtered ? _('试试调整或重置筛选条件。') : _('去“记录”页添加第一条，或在“设置”中导入 ADIF。');
    }).catch(function (err) { if (err.status !== 401) toast(err.message, 'err'); });
  }

  // ================================================================== 编辑弹窗
  var Edit = { id: null, lastFocus: null, form: null };
  function initEdit() {
    var form = Edit.form = $('#edit-form');
    buildBar($('[data-bar="edit"]', form));
    buildForm($('[data-form="edit"]', form), 'edit');
    wireForm(form);
    bindCallInput(form.elements.call);
    $$('[data-close]', $('#modal')).forEach(function (el) { el.addEventListener('click', closeEdit); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var data = readForm(form), err = $('.form-error', form);
      var msg = validate(form, data);
      err.textContent = msg;
      if (msg) return;
      var issue = data.qso_type === 'SWL' ? null : updatePowerHint(form);
      (issue && !Log.powerOk[issue] ? ask(_('功率可能不合规'), _('{0}。仍要保存吗？', [issue]), _('仍然保存'), true).then(function (yes) { if (yes) Log.powerOk[issue] = true; return yes; }) : Promise.resolve(true)).then(function (ok) {
        if (!ok) return;
        api('PUT', '/api/qso/' + Edit.id, data).then(function () {
          toast(_('已更新 {0}', [data.call]));
          closeEdit();
          refreshAfterChange();
        }, function (e2) { err.textContent = e2.message; });
      });
    });
    form.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });
    $('#edit-json').addEventListener('click', function () { if (Edit.data) copyRecord(Edit.data); });
    $('#edit-template').addEventListener('click', function () {
      var q = readForm(form), L = Log.form.elements;
      ['freq', 'freq_rx', 'band', 'mode', 'power', 'rpt_name', 'ctcss', 'ctcss_rx', 'sat_name', 'sat_mode', 'contest_id', 'prop_mode']
        .forEach(function (k) { if (L[k].tagName === 'SELECT') ensureOption(L[k], q[k]); L[k].value = q[k] || ''; });
      L.qso_type.value = q.qso_type;
      L.via.value = q.via;
      closeEdit();
      go('log');
      setRstDefaults(true);
      updateChips();
      applyState(Log.form);
      L.call.value = '';
      renderLookup(null);
      setTimeout(function () { L.call.focus(); }, 50);
      toast(_('已把频率、模式和{0}信息带到记录页', [q.via ? VIA_NAME[q.via] : '']));
    });
    $('#edit-delete').addEventListener('click', function () {
      var call = form.elements.call.value, snapshot = Edit.data;
      var young = snapshot && snapshot.ts && daysUntil(snapshot.ts.slice(0, 10)) > -730;
      ask(_('删除这条记录？'), _('与 {0} 的这条记录将被删除。{1}', [call, young ? _('注意：《业余无线电台管理办法》第三十六条要求电台日志保留 2 年以上，这条记录还不满 2 年。') : '']), _('删除'), true).then(function (ok) {
        if (!ok) return;
        api('DELETE', '/api/qso/' + Edit.id).then(function () {
          toast(_('已删除 {0}', [call]), 'ok', snapshot ? { label: _('撤销'), fn: function () {
            api('POST', '/api/qso', snapshot).then(function () { toast(_('已恢复 {0}', [call])); refreshAfterChange(); }, function (e3) { toast(e3.message, 'err'); });
          } } : null);
          closeEdit();
          refreshAfterChange();
        }, function (e2) { toast(e2.message, 'err'); });
      });
    });
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-edit]');
      if (b) openEdit(+b.getAttribute('data-edit'));
      var g = e.target.closest('[data-goto]');
      if (g) {
        var issue = g.getAttribute('data-issue');
        if (issue) { FILTERS.forEach(function (k) { $('#flt-' + k).value = ''; }); $('#flt-issue').value = issue; }
        go(g.getAttribute('data-goto'));
      }
    });
    $('#modal').addEventListener('keydown', function (e) {
      if (!$('#dialog').hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); closeEdit(); return; }
      if (e.key !== 'Tab') return;
      var f = $$('input, select, textarea, button, summary', form).filter(function (el) { return !el.disabled && el.offsetParent !== null; });
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    });
  }

  function refreshAfterChange() {
    if (App.view === 'book') loadBook(true);
    if (App.view === 'log') loadRecent();
    if (App.view === 'stats') loadStats();
  }

  function openEdit(id) {
    Edit.lastFocus = document.activeElement;
    api('GET', '/api/qso/' + id).then(function (q) {
      Edit.id = id;
      Edit.data = q;
      var form = Edit.form;
      clearFieldErrors(form);
      $('.form-error', form).textContent = '';
      fillForm(form, q);
      $('#edit-title').textContent = q.call;
      $('#edit-sub').textContent = (q.qso_type === 'SWL' ? _('编辑守听') : _('编辑通联')) + ' · #' + q.id;
      showLinkedImages(id);
      $('#modal').hidden = false;
      document.body.style.overflow = 'hidden';
      $('.modal-body', $('#modal')).scrollTop = 0;
      setTimeout(function () { form.elements.call.focus(); }, 30);
    }, function (err) { toast(err.message, 'err'); });
  }

  function closeEdit() {
    $('#modal').hidden = true;
    document.body.style.overflow = '';
    if (Edit.lastFocus && Edit.lastFocus.focus) Edit.lastFocus.focus();
  }

  // ================================================================== 统计
  function loadStats() {
    api('GET', '/api/stats').then(renderStats).catch(function (err) { if (err.status !== 401) toast(err.message, 'err'); });
    api('GET', '/api/awards').then(function (a) { App.awards = a; renderMap(); renderAwards(); }).catch(function () {});
    if (!App.world) api('GET', '/static/world.json').then(function (w) { App.world = w; renderMap(); }).catch(function () {});
  }

  // ================================================================== 地图（等距圆柱投影，离线陆地轮廓）
  var MAP_VIEWS = { world: [-180, -84, 360, 144], asia: [55, -58, 100, 63], china: [72, -55, 66, 40] };
  function renderMap() {
    var box = $('#map'), a = App.awards, w = App.world;
    if (!box || !a || !w) return;
    var view = store('mapView') || 'world', vb = MAP_VIEWS[view] || MAP_VIEWS.world, m = a.map;
    $$('[data-map]').forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-map') === view)); });
    var k = vb[2] / 360;                       // 缩放后圆点保持合适大小
    var grat = '';
    for (var lon = -150; lon < 180; lon += 30) grat += 'M' + lon + ' -90V90';
    for (var lat = -60; lat <= 80; lat += 20) grat += 'M-180 ' + (-lat) + 'H180';
    var maxN = m.points.reduce(function (x, p) { return Math.max(x, p.n); }, 1);
    var lines = '', dots = '';
    m.points.forEach(function (p, i) {
      var r = (1.1 + 2.6 * Math.sqrt(p.n / maxN)) * k;
      if (m.home && view === 'world') lines += '<path d="M' + m.home.lon + ' ' + (-m.home.lat) + 'L' + p.lon + ' ' + (-p.lat) + '"/>';
      dots += '<circle data-pt="' + i + '" cx="' + p.lon + '" cy="' + (-p.lat) + '" r="' + r.toFixed(2) + '" class="' +
        (p.ok ? 'ok' : 'no') + (p.kind === 'grid' ? '' : ' est') + '" stroke-width="' + (0.35 * k).toFixed(2) + '"><title>' +
        esc(_('{0} · {1} 次', [p.g, p.n])) + '</title></circle>';
    });
    var home = m.home ? '<g class="home" transform="translate(' + m.home.lon + ' ' + (-m.home.lat) + ') scale(' + k + ')"><circle r="3.2"/><circle r="1.3" class="c"/></g>' : '';
    box.innerHTML = '<svg viewBox="' + vb.join(' ') + _('" preserveAspectRatio="xMidYMid meet" role="img" aria-label="通联地图">') +
      '<rect x="-180" y="-90" width="360" height="180" class="sea"/><path class="grat" d="' + grat + '" stroke-width="' + (0.15 * k) + '"/>' +
      '<path class="land" id="land" d="' + w.land + '" stroke-width="' + (0.25 * k) + '"/>' +
      '<use href="#land" xlink:href="#land" class="land" x="-360"/><use href="#land" xlink:href="#land" class="land" x="360"/>' +
      '<g class="arcs" stroke-width="' + (0.18 * k) + '">' + lines + '</g><g class="dots">' + dots + '</g>' + home + '</svg>';
    $('#map-info').textContent = m.points.length
      ? _('共 {0} 个位置。点按圆点查看详情{1}。示意图，只画陆地轮廓，不含国界。', [m.points.length, m.unplaced ? _('；另有 ') + m.unplaced + _(' 条无法定位') : ''])
      : _('还没有可以在地图上显示的通联。填写对方网格后位置最准确。');
  }

  function mapInfo(i) {
    var p = App.awards.map.points[i];
    if (!p) return;
    var kind = { grid: _('网格 {0}', [p.g]), prov: _('{0}（按省会估算）', [P(p.g)]), country: _('{0}（按国家中心估算）', [P(p.g)]) }[p.kind];
    $('#map-info').innerHTML = '<b>' + esc(kind) + '</b> · ' + p.n + _(' 次通联') + (p.ok ? _(' · 有确认') : '') + ' · ' +
      esc(p.calls.join('、') + (p.n > p.calls.length ? _(' 等') : '')) + (p.bands.length ? ' · ' + esc(p.bands.join(' ')) : '') +
      _(' · 最近 ') + esc(p.last.slice(0, 10));
    $$('#map circle.sel').forEach(function (c) { c.classList.remove('sel'); });
    var c = $('#map [data-pt="' + i + '"]');
    if (c) c.classList.add('sel');
  }

  // ================================================================== 奖状进度
  var AWARD_NOTES = {
    provinces: _('按对方所在的省级行政区统计：全国共 34 个，即 23 个省、5 个自治区、4 个直辖市、2 个特别行政区。'),
    dxcc: _('按国家 / 地区统计；上传 AD1C cty.dat 后按 DXCC 实体统计更准确。'),
    waz: _('CQ 分区（WAZ）共 40 个。'),
    wac: _('六大洲（WAC）。没有 cty.dat 时按国家估算大洲。'),
    grids: _('按对方网格前 4 位统计；VUCC 只计 6m 及以上波段，基础奖为 100 个网格。')
  };
  function renderAwards() {
    var box = $('#awards'), a = App.awards;
    if (!box || !a) return;
    var tab = store('awardTab') || 'provinces', d = a[tab];
    $$('[data-award]').forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-award') === tab)); });
    function bar(label, x, total) {
      var w = total ? Math.min(100, x.worked / total * 100) : 0, c = total ? Math.min(100, x.confirmed / total * 100) : 0;
      return '<div class="aw-head"><div class="aw-nums"><b>' + x.worked + '</b>' + (total ? '<span>/ ' + total + '</span>' : '') +
        '<em>' + esc(label) + _(' · 已确认 ') + x.confirmed + '</em></div>' +
        (total ? '<div class="aw-bar"><i class="w" data-w="' + w + '"></i><i class="c" data-w="' + c + '"></i></div>' : '') + '</div>';
    }
    function chip(text, n, ok, sub) {
      return '<span class="aw-chip' + (n ? (ok ? ' ok' : ' w') : '') + '" title="' + esc(text + (n ? _('：{0} 次{1}', [n, ok ? _('，已确认') : '']) : _('：未通联'))) + '">' +
        esc(text) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span>';
    }
    var html = '';
    if (tab === 'provinces') {
      html = bar(_('个省级行政区'), d, 34) + '<div class="aw-grid">' + d.all.map(function (p) { return chip(P(p.s), p.n, p.ok, p.n ? String(p.n) : ''); }).join('') + '</div>';
    } else if (tab === 'waz') {
      html = bar(_('个 CQ 分区'), d, 40);
      html += !d.worked && a.cty_source === 'builtin'
        ? _('<p class="aw-empty">需要 CQ 分区数据：到“设置 → 数据 → 国家 / 地区数据”上传 AD1C 的 cty.dat，然后点“重新识别已有记录”。</p>')
        : '<div class="aw-grid zones">' + d.all.map(function (z) { return chip(String(z.k), z.n, z.ok); }).join('') + '</div>';
    } else if (tab === 'wac') {
      html = bar(_('个大洲'), d, 6) + '<div class="aw-grid conts">' + d.all.map(function (c) { return chip(P(c.label), c.n, c.ok, c.n ? String(c.n) : ''); }).join('') + '</div>';
    } else if (tab === 'dxcc') {
      html = bar(_('个国家 / 地区'), d, null) + (d.items.length ? '<div class="aw-grid list">' + d.items.map(function (x) { return chip(P(x.label), x.n, x.ok, String(x.n)); }).join('') + '</div>' : _('<p class="aw-empty">还没有通联。</p>'));
      html += _('<p class="aw-sub">DXCC 奖起点为 100 个实体（已确认）：当前已确认 <b>') + d.confirmed + '</b> / 100</p>';
    } else {
      var v = a.vucc;
      html = bar(_('个网格（全部波段）'), d, null) +
        _('<p class="aw-sub">VUCC（6m 及以上）：已通联 <b>') + v.worked + _('</b>，已确认 <b>') + v.confirmed + '</b> / 100</p>' +
        (d.items.length ? '<div class="aw-grid list mono">' + d.items.map(function (x) { return chip(x.k, x.n, x.ok, String(x.n)); }).join('') + '</div>' : _('<p class="aw-empty">还没有填写网格的通联。</p>'));
    }
    box.innerHTML = html + '<p class="aw-note">' + esc(AWARD_NOTES[tab]) + _(' 确认指纸质 QSL、LoTW 或 eQSL 任一收到。</p>');
    $$('[data-w]', box).forEach(function (el) { el.style.width = el.getAttribute('data-w') + '%'; });
  }

  function initStatsExtras() {
    document.addEventListener('click', function (e) {
      var fm = e.target.closest('[data-fillmy]');
      if (fm) {
        ask(_('补上我方网格'), _('导入的旧日志常常没有我方网格，因而算不出距离。将用“设置 → 台站配置”里本台常用地址的网格和台址，补到所有缺少我方网格的记录上（已填写的不动）。'), _('补上')).then(function (ok) {
          if (!ok) return;
          api('POST', '/api/fillmy', {}).then(function (r) { toast(_('已为 {0} 条记录补上我方网格 {1}', [r.changed, r.grid])); loadStats(); },
            function (err) { toast(err.message, 'err'); });
        });
        return;
      }
      var mv = e.target.closest('[data-map]');
      if (mv) { store('mapView', mv.getAttribute('data-map')); renderMap(); return; }
      var at = e.target.closest('[data-award]');
      if (at) { store('awardTab', at.getAttribute('data-award')); renderAwards(); return; }
      var pt = e.target.closest('#map [data-pt]');
      if (pt) mapInfo(+pt.getAttribute('data-pt'));
    });
  }

  function renderStats(s) {
    var pct = s.total ? Math.round(s.confirmed / s.total * 100) : 0;
    var useDxcc = s.dxcc > 0;
    var kpis = [
      [_('通联'), s.total, _('{0} 本月{1}', [s.this_month, s.swl ? _(' · 守听 ') + s.swl : ''])],
      [_('独立呼号'), s.calls, s.total ? _('{0} 次 / 呼号', [(s.total / Math.max(s.calls, 1)).toFixed(1)]) : '—'],
      [useDxcc ? _('DXCC 实体') : _('国家 / 地区'), useDxcc ? s.dxcc : s.countries, s.cty_source === 'builtin' ? _('按呼号前缀估算') : _('按 AD1C 数据识别')],
      [_('省级行政区'), s.provinces_worked, _('全国共 {0} 个（省、自治区、直辖市、特别行政区）', [(s.provinces || []).length])],
      [_('QSL 确认'), s.confirmed, _('{0}% · 含 LoTW/eQSL', [pct])],
      [_('最远距离'), s.farthest ? Math.round(s.farthest.distance) : 0, s.farthest ? 'km · ' + s.farthest.call : _('填写双方网格后计算'),
        s.no_my_grid ? '<button type="button" class="linklike kpi-fix" data-fillmy>' + s.no_my_grid + _(' 条缺少我方网格，用本台网格补上</button>') : '']
    ];
    $('#kpis').innerHTML = kpis.map(function (k) {
      return '<div class="card kpi"><div class="kpi-label">' + k[0] + '</div><div class="kpi-value">' +
        Number(k[1] || 0).toLocaleString() + '</div><div class="kpi-sub">' + esc(k[2]) + '</div>' + (k[3] || '') + '</div>';
    }).join('');
    $('#stats-range').textContent = s.first ? (s.first.slice(0, 10) + ' — ' + s.last.slice(0, 10)) : '';
    bandGroups($('#chart-bands'), s.bands);
    barList($('#chart-modes'), s.modes.map(function (m) { return { k: modeLabel(m.k), n: m.n }; }), true);
    barList($('#chart-countries'), s.countries_top.map(function (r) { return { k: P(r.k), n: r.n }; }), true);
    barList($('#chart-via'), s.via.map(function (r) { return { k: _(r.k), n: r.n }; }), true);   // 服务器给的是简体名称（直频 / 中继 / 卫星 / 网络）
    colChart($('#chart-months'), s.months.map(function (m) { return { k: m.k.slice(5) === '01' ? _('{0}年', [m.k.slice(2, 4)]) : _('{0}月', [String(+m.k.slice(5))]), n: m.n, t: m.k }; }));
    colChart($('#chart-hours'), s.hours.map(function (h) { return { k: pad(h.k), n: h.n, t: pad(h.k) + ':00 UTC' }; }));
    $('#prov-note').textContent = _('已通联 {0} / {1} 个省级行政区', [s.provinces_worked, s.provinces.length]);
    $('#chart-provinces').innerHTML = s.provinces.map(function (p) {
      return '<div class="prov' + (p.n ? ' on' : '') + '" title="' + esc(P(p.k)) + '：' + p.n + _(' 次"><span class="pk">') + esc(P(p.s || provShort(p.k))) +
        '</span><span class="pn">' + (p.n || '—') + '</span></div>';
    }).join('');
    var c = $('#compliance');
    if (regRegion() !== 'CN') {
      c.innerHTML = '<p class="muted">' + _('当前法规地区没有内置功率规定，未做检查。') + '</p>';
    } else if (!s.license_set) {
      c.innerHTML = _('<p class="muted">还没有设置操作证类别或执照功率。</p><button class="btn btn-ghost btn-sm" data-goto="settings">去设置</button>');
    } else if (!s.power_issues) {
      c.innerHTML = '<div class="ok-line">' + icon('i-check') + _('所有填写了功率的记录都在上限之内</div>');
    } else {
      c.innerHTML = '<div class="kpi-value bad-text">' + s.power_issues + _('</div><p class="muted">条记录的功率超出了当前执照的上限</p>') +
        _('<button class="btn btn-ghost btn-sm" data-goto="book" data-issue="power">查看这些记录</button>');
    }
  }

  // 波段按 ITU 频段归类（长中波 / 短波 / VHF / UHF / 微波），点开看具体波段
  var BAND_CLASSES = [
    ['lf', _('长波 / 中波'), 'LF · MF', 0, 3], ['hf', _('短波'), 'HF', 3, 30], ['vhf', _('甚高频 V 段'), 'VHF', 30, 300],
    ['uhf', _('特高频 U 段'), 'UHF', 300, 3000], ['shf', _('微波'), _('SHF 及以上'), 3000, 1e9]
  ];
  function bandGroupOf(band) {
    var lo = BAND_LOW[band];
    if (lo == null) return 'other';
    for (var i = 0; i < BAND_CLASSES.length; i++) if (lo >= BAND_CLASSES[i][3] && lo < BAND_CLASSES[i][4]) return BAND_CLASSES[i][0];
    return 'other';
  }
  function bandGroups(el, rows) {
    if (!rows.length) { el.innerHTML = _('<div class="chart-empty">暂无数据</div>'); return; }
    var defs = BAND_CLASSES.concat([['other', _('其他'), _('未识别'), 0, 0]]), groups = {};
    rows.forEach(function (r) { var g = bandGroupOf(r.k); (groups[g] = groups[g] || []).push(r); });
    var list = defs.filter(function (d) { return groups[d[0]]; }).map(function (d) {
      var items = groups[d[0]].sort(function (a, b) { return (BAND_LOW[a.k] || 0) - (BAND_LOW[b.k] || 0); });
      return { id: d[0], name: d[1], tag: d[2], n: items.reduce(function (s, r) { return s + r.n; }, 0), items: items };
    });
    var open = store('bandGroupOpen') || {}, max = Math.max.apply(null, list.map(function (g) { return g.n; }));
    var total = list.reduce(function (s, g) { return s + g.n; }, 0);
    el.innerHTML = list.map(function (g) {
      var isOpen = !!open[g.id], subMax = Math.max.apply(null, g.items.map(function (r) { return r.n; }));
      return '<div class="bg-group' + (isOpen ? ' open' : '') + '">' +
        '<button type="button" class="bar-row bg-head" data-bgroup="' + g.id + '" aria-expanded="' + isOpen + '" aria-controls="bg-' + g.id + '" title="' + esc(g.name) + '：' + g.n + _(' 次，') + g.items.length + _(' 个波段">') +
          '<span class="k"><svg class="bg-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
          '<b>' + esc(g.name) + '</b><small>' + esc(g.tag) + '</small></span>' +
          '<span class="bar-track"><span class="bar-fill" data-w="' + (g.n / max * 100).toFixed(1) + '"></span></span>' +
          '<span class="v">' + g.n.toLocaleString() + '<small>' + Math.round(g.n / total * 100) + '%</small></span></button>' +
        '<div class="bg-sub" id="bg-' + g.id + '"' + (isOpen ? '' : ' hidden') + '>' + g.items.map(function (r) {
          return '<div class="bar-row" title="' + esc(r.k) + '：' + r.n + _(' 次"><span class="k">') + esc(r.k) + '</span>' +
            '<span class="bar-track"><span class="bar-fill sub" data-w="' + (r.n / subMax * 100).toFixed(1) + '"></span></span>' +
            '<span class="v">' + r.n.toLocaleString() + '</span></div>';
        }).join('') + '</div></div>';
    }).join('');
    function grow(scope) {
      $$('.bar-fill', scope).forEach(function (b) {
        b.style.setProperty('--w', '0%');
        requestAnimationFrame(function () { b.style.setProperty('--w', b.getAttribute('data-w') + '%'); });
      });
    }
    grow(el);
    el.onclick = function (e) {
      var b = e.target.closest('[data-bgroup]');
      if (!b) return;
      var id = b.getAttribute('data-bgroup'), st = store('bandGroupOpen') || {}, now = !st[id];
      st[id] = now; store('bandGroupOpen', st);
      b.setAttribute('aria-expanded', String(now));
      b.parentNode.classList.toggle('open', now);
      var sub = $('#bg-' + id);
      sub.hidden = !now;
      if (now) grow(sub);
    };
  }

  function barList(el, rows, textKey) {
    if (!rows.length) { el.innerHTML = _('<div class="chart-empty">暂无数据</div>'); return; }
    var max = Math.max.apply(null, rows.map(function (r) { return r.n; }));
    el.innerHTML = rows.map(function (r) {
      return '<div class="bar-row' + (textKey ? ' text-k' : '') + '" title="' + esc(r.k) + '：' + r.n + _(' 次">') +
        '<span class="k">' + esc(r.k) + '</span><span class="bar-track"><span class="bar-fill"></span></span>' +
        '<span class="v">' + r.n.toLocaleString() + '</span></div>';
    }).join('');
    $$('.bar-fill', el).forEach(function (b, i) {
      b.style.setProperty('--w', '0%');
      requestAnimationFrame(function () { b.style.setProperty('--w', (rows[i].n / max * 100).toFixed(1) + '%'); });
    });
  }

  function colChart(el, rows) {
    var max = Math.max.apply(null, rows.map(function (r) { return r.n; }).concat([1]));
    var peak = rows.reduce(function (a, r, i) { return r.n > rows[a].n ? i : a; }, 0);
    el.innerHTML = rows.map(function (r, i) {
      return '<div class="col' + (i === peak && r.n ? ' peak' : '') + '" title="' + esc(r.t) + '：' + r.n + _(' 次">') +
        '<span class="col-v">' + r.n + '</span><span class="col-bar' + (r.n ? '' : ' zero') + '"></span>' +
        '<span class="col-k">' + esc(r.k) + '</span></div>';
    }).join('');
    $$('.col', el).forEach(function (c, i) {
      var h = (rows[i].n / max * 100).toFixed(1) + '%';
      var bar = $('.col-bar', c), v = $('.col-v', c);
      bar.style.setProperty('--h', '0%');
      v.style.setProperty('--h', h);
      requestAnimationFrame(function () { bar.style.setProperty('--h', h); });
    });
  }

  // ================================================================== 键盘
  function initKeys() {
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && $('#dialog').hidden) {
        if (openCombo) { openCombo.close(); return; }
        if (!$('#jsonbox').hidden) { $('#jsonbox').hidden = true; return; }
        if (!$('#sheet').hidden) { closeSheet(); return; }
        if (!$('#modal').hidden) { closeEdit(); return; }
      }
      if ($('#shell').hidden || !$('#modal').hidden || !$('#sheet').hidden || !$('#dialog').hidden) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTyping(e)) {
        if (e.key === 'Escape' && e.target.id === 'flt-q') e.target.blur();
        return;
      }
      var k = e.key.toLowerCase();
      if (k === 'n') { e.preventDefault(); go('log'); }
      else if (k === 'l') { e.preventDefault(); go('book'); }
      else if (k === 's') { e.preventDefault(); go('stats'); }
      else if (k === 't') { e.preventDefault(); go('tools'); }
      else if (e.key === '/') { e.preventDefault(); if (App.view !== 'book') go('book'); setTimeout(function () { $('#flt-q').focus(); }, 30); }
    });
  }

  // ================================================================== 启动
  // ================================================================== 返回顶部（可拖动，松手吸附到左右边，记住位置）
  function initToTop() {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'to-top'; b.id = 'to-top'; b.hidden = true;
    b.setAttribute('aria-label', _('回到顶部')); b.title = _('回到顶部（可拖动）');
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-top" xlink:href="#i-top"/></svg>';
    document.body.appendChild(b);
    var pos = Object.assign({ side: 'r', y: 1 }, store('toTop') || {}), S = 44, M = 14, drag = null;
    // 能放的范围：避开顶栏、手机底部标签栏、记录页吸底的保存栏、侧栏
    function bounds() {
      var top = M, bottom = innerHeight - M, left = M, right = innerWidth - M;
      var tb = $('.topbar'); if (tb && tb.offsetHeight) top = Math.max(top, tb.getBoundingClientRect().bottom + 8);
      [$('.tabbar')].concat($$('.form-actions')).forEach(function (el) {
        if (!el || !el.offsetHeight || !/sticky|fixed/.test(getComputedStyle(el).position)) return; var r = el.getBoundingClientRect();
        if (r.top < innerHeight && r.bottom > innerHeight - 160 && r.top > innerHeight * 0.5) bottom = Math.min(bottom, r.top - 10);
      });
      var mn = $('.main'); if (mn) left = Math.max(left, mn.getBoundingClientRect().left + M);
      return { top: top, bottom: bottom, left: left, right: right };
    }
    function place(x, y, anim) {
      var bd = bounds();
      if (x == null) x = pos.side === 'l' ? bd.left : bd.right - S;
      if (y == null) y = bd.top + (bd.bottom - S - bd.top) * pos.y;
      x = Math.max(bd.left, Math.min(bd.right - S, x)); y = Math.max(bd.top, Math.min(bd.bottom - S, y));
      b.classList.toggle('snap', !!anim);
      b.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)';
    }
    function update() {
      var show = window.scrollY > Math.max(400, innerHeight * 0.9) && !document.body.classList.contains('pad-open');
      if (show !== !b.hidden) { b.hidden = !show; }
      if (show && !drag) place(null, null, false);
    }
    b.addEventListener('pointerdown', function (e) {
      if (e.button) return;
      var r = b.getBoundingClientRect();
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
      b.setPointerCapture(e.pointerId);
    });
    b.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
      drag.moved = true; b.classList.add('dragging');
      place(e.clientX - drag.dx, e.clientY - drag.dy, false);
    });
    function end(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag; drag = null; b.classList.remove('dragging');
      if (!d.moved) return;
      var bd = bounds(), x = e.clientX - d.dx, y = Math.max(bd.top, Math.min(bd.bottom - S, e.clientY - d.dy));
      pos.side = x + S / 2 < (bd.left + bd.right) / 2 ? 'l' : 'r';
      pos.y = bd.bottom - S - bd.top > 0 ? (y - bd.top) / (bd.bottom - S - bd.top) : 1;
      store('toTop', pos); place(null, null, true);
      b._noClick = true; setTimeout(function () { b._noClick = false; }, 0);
    }
    b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
    b.addEventListener('click', function () {
      if (b._noClick) return;
      var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (SMOOTH_OK) window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' }); else window.scrollTo(0, 0);   // 旧版 Edge 不认参数对象
      var h = $('.view:not([hidden]) h1, .view:not([hidden]) .view-title'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
    });
    var raf = 0, kick = function () { if (!raf) raf = requestAnimationFrame(function () { raf = 0; update(); }); };
    window.addEventListener('scroll', kick, { passive: true });
    window.addEventListener('resize', kick);
    window.addEventListener('hashchange', function () { setTimeout(update, 60); });
  }

  // ================================================================== 键盘：单选组与标签页用方向键
  function initArrowKeys() {
    function items(el, role) {
      var g = el.closest(role === 'radio' ? '[role=radiogroup]' : '[role=tablist]');
      return g ? $$('[role=' + role + ']', g).filter(function (x) { return !x.disabled && x.offsetParent !== null && x.closest(role === 'radio' ? '[role=radiogroup]' : '[role=tablist]') === g; }) : [];
    }
    function current(x, role) { return x.getAttribute(role === 'radio' ? 'aria-checked' : 'aria-selected') === 'true'; }
    function rove(el, role) {   // 组里只有选中的那个能用 Tab 进入
      var list = items(el, role); if (!list.length) return;
      var on = list.filter(function (x) { return current(x, role); })[0] || list[0];
      list.forEach(function (x) { x.tabIndex = x === on ? 0 : -1; });
    }
    document.addEventListener('focusin', function (e) {
      var t = e.target; if (!t.getAttribute) return;
      var r = t.getAttribute('role'); if (r === 'radio' || r === 'tab') rove(t, r);
    });
    document.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[role=radio], [role=tab]'); if (t) setTimeout(function () { rove(t, t.getAttribute('role')); }, 0);
    });
    document.addEventListener('keydown', function (e) {
      var t = e.target; if (!t.getAttribute) return;
      var r = t.getAttribute('role'); if (r !== 'radio' && r !== 'tab') return;
      var d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: 'first', End: 'last' }[e.key]; if (!d) return;
      var list = items(t, r); if (list.length < 2) return;
      e.preventDefault();
      var i = list.indexOf(t), n = d === 'first' ? 0 : d === 'last' ? list.length - 1 : (i + d + list.length) % list.length;
      list[n].focus(); list[n].click();
    });
  }

  // ---- 设置 → 系统 → 语言与地区
  function initLangCard() {
    var I = window.QSOI18n, sel = $('#locale-select'), reg = $('#reg-select');
    if (!sel || !I) return;
    var cur = I.chosen(), auto = I.LOCALES.filter(function (l) { return l.id === I.locale(); })[0];
    if (cur === 'en-GB') cur = 'en';   // 英式、美式合在一个 English 里
    sel.innerHTML = '<option value="auto">' + esc(_('跟随浏览器')) + (auto ? '（' + esc(auto.name) + '）' : '') + '</option>' +
      I.LOCALES.filter(function (l) { return l.menu !== false; }).map(function (l) { return '<option value="' + l.id + '" lang="' + l.lang + '">' + esc(l.name) + '</option>'; }).join('');
    sel.value = cur;
    sel.addEventListener('change', function () { store('locale', sel.value); location.reload(); });
    if (reg) {
      reg.addEventListener('change', function () {
        var v = reg.value;
        api('PUT', '/api/settings', { reg_region: v }).then(function (s) { App.settings = s; store('settingsCache', s); onSettingsChanged(); toast(_('已保存')); },
          function (e) { toast(e.message, 'err'); reg.value = regRegion(); });
      });
    }
  }
  function boot() {
    initToTop();
    initArrowKeys();
    loadGeo();
    initJsonBox();
    applyTheme();
    initDialog();
    initAuth();
    initLog();
    initBook();
    initEdit();
    initSheet();
    initSettings();
    initOnline();
    initOnboard();
    initLinkage();
    initRestore();
    initOutbox();
    var ar = $('#about-refresh');
    if (ar) ar.addEventListener('click', loadAbout);
    initLicenses();
    initMcp();
    initRepDir();
    initAccount();
    initLangCard();
    // 图片文件缺失（例如只恢复了数据库）时显示占位
    document.addEventListener('error', function (e) {
      var t = e.target;
      if (t && t.tagName === 'IMG' && t.parentNode && !t.classList.contains('pg-logo')) t.parentNode.classList.add('img-missing');
    }, true);
    var pb = $('#print-open');
    if (pb) pb.addEventListener('click', openPrint);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#print-view').hidden) closePrint(); });
    // 内容安全策略（style-src 'self'）不允许 HTML 里写 style="…"：需要按数值定位、着色的元素写成 data-style="…"，
    // 页面上出现时由脚本设置（CSSOM 不受限制），刻度位置、颜色块、进度条等才能正确显示
    var applyStyles = function (root) {
      if (root.nodeType !== 1) return;
      var list = root.hasAttribute('data-style') ? [root] : [];
      list.push.apply(list, root.querySelectorAll('[data-style]'));
      list.forEach(function (el) { el.style.cssText += ';' + el.getAttribute('data-style'); el.removeAttribute('data-style'); });
    };
    new MutationObserver(function (ms) { ms.forEach(function (m) { m.addedNodes.forEach(applyStyles); }); }).observe(document.body, { childList: true, subtree: true });
    applyStyles(document.body);
    initStatsExtras();
    initTools();
    initKeys();
    initControls(document);
    $$('[data-view]').forEach(function (b) { b.addEventListener('click', function () { go(b.getAttribute('data-view')); }); });
    window.addEventListener('hashchange', route);
    tickClocks();
    setInterval(tickClocks, 1000);
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () { applyTheme(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
    }
    api('GET', '/api/state').then(function (s) {
      App.serverTime = s.server_time; App.setupCode = !!s.setup_code;
      if (s.setup_needed) showAuth(true);
      else if (!s.authenticated) showAuth(false);
      else enterApp();
    }, function (err) {
      if (err.offline && store('settingsCache')) { setOffline(true); enterApp(); return; }
      $('#boot').innerHTML = '<p class="noscript">' + esc(err.message) + '</p>';
    });
    // HTTPS 或本机访问时注册 Service Worker，断网也能打开页面
    if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
});
