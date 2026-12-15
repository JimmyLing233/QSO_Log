/* QSO Log 内置资料：著名呼号、稀有 DXCC 实体、业余卫星。
 * 只收录有名的电台和公认难通联的实体；资料来源写在每一条的 src 里。
 * 浏览器里是 window.QSOFamous，tests/test_famous.js 用它核对。 */
// 界面语言就绪后再建表（表里的说明文字要用 _() 翻译）
(function (go, root) { if (root.QSOI18n && root.QSOI18n.ready) root.QSOI18n.ready.then(function () { go(root); }, function () { go(root); }); else go(root); })(function (root) {
  'use strict';
  // 界面文字：_('简体原文', { 占位符 })，见 i18n.js
  var _ = function (s, v) { var I = root.QSOI18n; return I ? I.t(s, v) : (v ? String(s).replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; }) : s); };

  // ---- 著名呼号
  // kind：space 空间站 / dx 远征 / hist 历史电台 / org 组织与总部 / hq 比赛总部台
  // periods：远征台的已知活动期（[起, 止]，UTC 日期，含两端）；不在期内的记录会提示核实
  // mem：部分内容只见于爱好者回忆
  var CALLS = [
    { calls: ['NA1SS', 'RS0ISS', 'DP0ISS', 'OR4ISS', 'IR0ISS', 'GB1SS'], kind: 'space', badge: 'ISS', icon: 'i-sat',
      title: _('国际空间站 ISS'), tags: [_('空间站')], sat: 'ISS',
      one: _('在轨宇航员操作的 ARISS 电台，同一套设备轮流用 NA1SS、RS0ISS、DP0ISS、OR4ISS、IR0ISS 等呼号。'),
      kv: [[_('语音'), _('下 145.800 · 上 144.490 FM')], ['APRS', '145.825']],
      more: { kv: [[_('中继'), _('上 145.990（亚音 67.0）/ 下 437.800')], ['SSTV', _('按 ARISS 每次活动的公告')]],
        p: [_('宇航员一般 07:30–19:30 UTC 醒着，周末更常上线。我国在 ITU 第 3 区，语音上行用 144.490；欧洲（第 1 区）用 145.200。')] },
      src: 'ARISS「Contact the ISS」；AMSAT-UK（GB1SS）' },

    { calls: ['BS7H'], kind: 'dx', badge: _('黄岩岛'), icon: 'i-flag',
      title: _('中国黄岩岛远征'), tags: [_('远征'), _('DXCC 实体')],
      one: _('最近一次活动 2007-04-29 至 05-06。DXCC 单列实体仅为奖状统计，与领土归属无关。'),
      periods: [['1994-01-01', '1994-12-31'], ['1995-01-01', '1995-12-31'], ['1997-01-01', '1997-12-31'], ['2007-04-29', '2007-05-06']],
      more: { tl: [['1994.06', _('中国无线电运动协会组织首次 BS7H 远征')], ['1996.01', _('ARRL 理事会表决将黄岩岛列入 DXCC 实体表')], ['2007.04', _('最近一次活动，曾是北美最想通联的实体之一')]],
        p: [_('黄岩岛是中国领土，位于南海中沙群岛。DXCC 把它单列为一个实体，只是奖状统计的地理规则。')] },
      src: _('中国无线电协会《中国业余无线电大事纪要》；Wikipedia「BS7H Scarborough Reef DXpedition」') },

    { calls: ['3Y0J'], kind: 'dx', badge: '布韦岛', icon: 'i-flag',
      title: _('布韦岛远征 2023'), tags: [_('远征'), _('稀有实体')],
      one: _('2023 年 2 月 6 日至 13 日在布韦岛活动，因天气恶劣提前结束，约 7000 次通联。'),
      periods: [['2023-02-06', '2023-02-13']],
      more: { p: [_('布韦岛是挪威的南大西洋属地，被认为是地球上最偏远的无人岛之一。')] },
      src: 'Wikipedia「3Y0J」' },

    { calls: ['3Y0K'], kind: 'dx', badge: '布韦岛', icon: 'i-flag',
      title: _('布韦岛远征 2026'), tags: [_('远征'), _('稀有实体')],
      one: _('2026 年 3 月在布韦岛活动（首个通联 3 月 1 日），已结束。'),
      periods: [['2026-02-25', '2026-03-31']],
      src: _('3Y0K 远征官网') },

    { calls: ['K1N'], kind: 'dx', badge: _('纳弗沙岛'), icon: 'i-flag',
      title: _('纳弗沙岛远征 2015'), tags: [_('远征'), _('稀有实体')],
      one: _('2015 年 2 月获准登岛两周，共约 13.8 万次通联。'),
      periods: [['2015-01-25', '2015-02-28']],
      more: { p: [_('纳弗沙岛是加勒比海上的美国无人岛，进入需要特别许可。')] },
      src: 'Wikipedia「Navassa Island」' },

    { calls: ['BY1PK'], kind: 'hist', badge: _('历史电台'), icon: 'i-tower',
      title: _('新中国第一个集体业余电台'), tags: [_('历史电台'), _('北京')],
      one: _('1958 年设立，1982 年恢复开台，开启了国内集体台时代。'),
      more: { tl: [['1958.11', _('为来京参加国际快速收发报友谊赛的保加利亚队临时设立，邮电部长王铮命名')], ['1959.05', _('开始对外呼叫，只用 CW，只能联络社会主义国家电台')],
        ['1982.03', _('在北京天坛东里恢复开台')], ['1985', _('首次参加 CQ WW 比赛')]], p: [_('长期担任台长兼教练的是童效勇。')] },
      src: _('中国无线电协会《中国业余无线电大事纪要》；BA5CW《中国业余无线电竞赛历史》') },

    { calls: ['BY4AA'], kind: 'hist', badge: _('历史电台'), icon: 'i-tower', mem: true,
      title: _('上海集体台'), tags: [_('历史电台'), _('上海')],
      one: _('上海第一座集体业余电台，1985 年与 BY1PK 同一场比赛首次参加 CQ WW SSB。'),
      more: { tl: [['1983.10', _('上海第一座集体业余电台开台')], ['1985', _('首次参加 CQ WW SSB，带队的是解放前从事过上海地下电台工作的谢棣华老先生')]],
        p: [_('BA4AA 徐儒老师也出自这个台。')] },
      src: _('上海市无线电运动协会；爱好者回忆') },

    { calls: ['BY1SK'], kind: 'hist', badge: _('历史电台'), icon: 'i-tower', mem: true,
      title: _('中国第一个青少年集体台'), tags: [_('历史电台'), _('北京')],
      one: _('设在北京宣武青少年科技馆，后来还帮助其他学校建台，培养了不少学生火腿。'),
      more: { tl: [['1987', _('与 BY5RT、BY4WNG 先后和 BV5ML 通联，一度被看作 1949 年后两岸首次直接通联；事后得知 BV5ML 呼号系私造，不被承认')],
        ['1989.06', _('真正的两岸首次直通是 BY1PK/QRP 与 BV2FA')]] },
      src: _('中国无线电协会《中国业余无线电大事纪要》；爱好者回忆') },

    { re: /^B\dHQ$/, kind: 'hq', badge: 'IARU HQ', icon: 'i-flag',
      title: _('中国总部电台 BxHQ'), tags: ['IARU HQ'],
      one: _('IARU 短波锦标赛中代表中国协会的总部台，2003 年起每年参赛（2014 年除外）。'),
      kv: [[_('比赛'), _('7 月第二个完整周末，周六 12:00 UTC 起 24 小时')], [_('交换'), 'RST + CRAC']],
      more: { p: [_('2003 年南京首次参赛（B4HQ），2005 年扩展到北京、沈阳、天津、上海、东莞等地，由各地竞赛台分别承担。2003–2013 年以 CRSA 名义参赛，2014 年因协会更替空缺一年，2015 年起由中国无线电协会（CRAC）代表。')] },
      src: _('BA5CW《IARU HF HQ 在中国——BxHQ》') },

    { calls: ['4U1ITU'], kind: 'org', badge: 'ITU', icon: 'i-globe',
      title: _('国际电信联盟总部电台'), tags: [_('国际组织'), _('DXCC 实体')],
      one: _('设在瑞士日内瓦 ITU 总部，由国际业余无线电俱乐部（IARC）运营；DXCC 算作单独实体。'),
      more: { p: [_('重大会议期间也用 4U1WRC 等特别呼号。QSL 只由 IARC 签发。')] },
      src: _('4U1ITU / IARC 官网') },

    { calls: ['4U1UN'], kind: 'org', badge: _('联合国'), icon: 'i-globe',
      title: _('联合国总部电台'), tags: [_('国际组织'), _('DXCC 实体')],
      one: _('设在纽约联合国总部，1978 年获批，2010 年大楼翻修时拆除，之后恢复上线；DXCC 算作单独实体。'),
      more: { p: [_('它同时是 NCDXF/IARU 信标之一：在 14.100、18.110、21.150、24.930、28.200 MHz 信标频点上听到的是信标，只能记为守听。')] },
      src: 'ARRL News' },

    { calls: ['W1AW'], kind: 'org', badge: 'ARRL', icon: 'i-tower',
      title: _('ARRL 总部纪念电台'), tags: [_('协会总部'), '美国'],
      one: _('美国康涅狄格州纽因顿，1938 年落成，定时播发 CW 练习和公告。'),
      more: { p: [_('Hiram Percy Maxim 纪念电台，位于 ARRL 总部院内。紧急通信期间每小时播发一次公告。听它的 CW 练习很适合练抄收。')] },
      src: 'ARRL；Wikipedia「W1AW」' }
  ];

  var BY_CALL = {};
  CALLS.forEach(function (c) { (c.calls || []).forEach(function (k) { BY_CALL[k] = c; }); });

  // 呼号（可带 /P 之类的前后缀）→ 条目
  function byCall(call) {
    var c = String(call || '').trim().toUpperCase();
    if (!c) return null;
    var parts = c.split('/'), cands = [c].concat(parts.filter(function (p) { return p.length >= 3; }));
    for (var i = 0; i < cands.length; i++) {
      if (BY_CALL[cands[i]]) return BY_CALL[cands[i]];
      for (var j = 0; j < CALLS.length; j++) if (CALLS[j].re && CALLS[j].re.test(cands[i])) return CALLS[j];
    }
    return null;
  }

  // IARU 短波锦标赛：7 月第二个完整周末，周六 12:00 UTC 至周日 12:00 UTC
  function iaruWindow(year) {
    var d = new Date(Date.UTC(year, 6, 1)), dow = d.getUTCDay();
    var sat = 1 + ((6 - dow + 7) % 7) + 7;
    return [Date.UTC(year, 6, sat, 12), Date.UTC(year, 6, sat + 1, 12)];
  }
  function nextIaru(now) {
    var t = now == null ? Date.now() : +now, y = new Date(t).getUTCFullYear(), w = iaruWindow(y);
    return w[1] > t ? w : iaruWindow(y + 1);
  }

  // 这一条记录的时间对不对得上：远征看活动期，总部台看比赛时间。
  // ts：'YYYY-MM-DD' 或 'YYYY-MM-DD HH:MM' / ISO（UTC）。返回 null 表示无从判断或不需要判断
  function checkDate(entry, ts) {
    if (!entry || !ts) return null;
    var m = String(ts).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (!m) return null;
    var day = m[1] + '-' + m[2] + '-' + m[3];
    if (entry.periods) {
      var ok = entry.periods.some(function (p) { return day >= p[0] && day <= p[1]; });
      return { ok: ok, msg: ok ? '' : _('这个日期不在已知活动期内，可能是盗用呼号，建议核实后再记') };
    }
    if (entry.kind === 'hq') {
      var y = +m[1], t = Date.UTC(y, +m[2] - 1, +m[3], m[4] ? +m[4] : 12, m[5] ? +m[5] : 0);
      if (y < 2003) return { ok: false, msg: _('中国 HQ 台 2003 年才开始参赛') };
      if (y === 2014) return { ok: false, msg: _('2014 年中国没有 HQ 台参赛') };
      var w = iaruWindow(y), ok2 = t >= w[0] && t <= w[1];
      return { ok: ok2, msg: ok2 ? '' : _('HQ 台只在 IARU 短波锦标赛期间出现，这个时间不在比赛内') };
    }
    return null;
  }

  // ---- 稀有 DXCC 实体（按 DXCC 编号）：长期没人去或很难进入的地方
  // 南沙群岛（247）不列入：别国在那里的“远征”不推荐
  var RARE = {
    344: '朝鲜', 24: '布韦岛', 41: _('克罗泽群岛'), 506: _('黄岩岛'), 217: _('圣费利克斯岛'), 505: _('东沙群岛'), 138: _('库雷岛'), 123: _('约翰斯顿岛'),
    131: _('凯尔盖朗群岛'), 153: _('麦夸里岛'), 199: _('彼得一世岛'), 17: _('阿维斯岛'), 182: _('纳弗沙岛'), 99: _('格洛里厄斯群岛'), 235: _('南乔治亚岛'),
    240: _('南桑威奇群岛'), 111: _('赫德岛'), 201: _('爱德华王子岛和马里恩岛'), 197: _('巴尔米拉和贾维斯'), 20: _('贝克和豪兰岛'), 280: '土库曼斯坦',
    492: '也门', 124: _('新胡安岛和欧罗巴岛'), 252: _('圣保罗岛（加拿大）'), 177: _('南鸟岛'), 174: _('中途岛'), 489: _('康韦礁'), 51: '厄立特里亚',
    3: '阿富汗', 16: _('新西兰亚南极群岛'), 238: _('南奥克尼群岛'), 490: _('巴纳巴岛'), 276: _('特罗姆林岛'), 507: _('泰莫图省'), 180: _('阿索斯山'),
    195: _('安诺本岛'), 303: _('威利斯岛'), 515: _('斯温斯岛'), 36: _('克利珀顿岛'), 297: _('威克岛'), 43: _('德塞切奥岛'), 513: _('迪西岛'), 61: _('法兰士约瑟夫地群岛')
  };
  function rare(dxcc) { var n = +dxcc; return n && RARE[n] ? { dxcc: n, name: RARE[n] } : null; }

  // ---- 业余卫星（AMSAT 频率汇总，2026 年 12 月核对）
  // type：fm FM 中继 / lin 线性转发（SSB、CW）；up/down MHz（线性为通带）；tone 上行亚音；inv 反相；st 状态 ok / weak（不稳定、按计划开）
  var SATS = [
    { name: 'ISS', type: 'fm', mode: 'V/U', up: 145.990, down: 437.800, tone: '67.0', st: 'ok', note: _('FM 中继；宇航员语音 下 145.800 · 上 144.490；APRS 145.825') },
    { name: 'SO-50', alias: ['SAUDISAT-1C'], type: 'fm', mode: 'V/U', up: 145.850, down: 436.795, tone: '67.0', st: 'ok', note: _('先发 2 秒带 74.4 Hz 亚音的载波激活，开 10 分钟') },
    { name: 'AO-91', alias: ['FOX-1B', 'RADFXSAT'], type: 'fm', mode: 'U/V', up: 435.250, down: 145.960, tone: '67.0', st: 'weak', note: _('电池老化，进入地影后请勿使用') },
    { name: 'AO-123', alias: ['ASRTU-1'], type: 'fm', mode: 'V/U', up: 145.850, down: 435.400, tone: '67.0', st: 'ok', note: '' },
    { name: 'SO-131', alias: ['UNNE-1B'], type: 'fm', mode: 'V/U', up: 145.925, down: 436.888, tone: '', st: 'ok', note: _('200 bps 遥测会盖过下行，打断通联') },
    { name: 'SO-132', alias: ['HADES-L'], type: 'fm', mode: 'H/U', up: 29.472, down: 436.665, tone: '', st: 'ok', note: _('10 米上行') },
    { name: 'IO-86', alias: ['LAPAN-A2'], type: 'fm', mode: 'V/U', up: 145.880, down: 435.880, tone: '88.5', st: 'weak', note: _('低倾角轨道（南北纬 30° 以内），我国南方才看得到；按计划开') },
    { name: 'CAS-3H', alias: ['LILACSAT-2'], type: 'fm', mode: 'V/U', up: 144.350, down: 437.200, tone: '', st: 'weak', note: _('FM 转发没有固定时间，不开时 437.200 是遥测信标') },
    { name: 'PO-101', alias: ['DIWATA-2'], type: 'fm', mode: 'U/V', up: 437.500, down: 145.900, tone: '141.3', st: 'weak', note: _('按计划开，卫星状态在变差') },
    { name: 'RS95S', alias: ['QMR-KWT-2'], type: 'fm', mode: 'V/U', up: 145.920, down: 436.950, tone: '67.0', st: 'weak', note: _('测试期间开，也发 SSTV') },
    { name: 'TEVEL2', alias: ['TEVEL', 'TEVEL2-1', 'TEVEL2-9'], type: 'fm', mode: 'V/U', up: 145.970, down: 436.400, tone: '', st: 'weak', note: _('软件问题导致随机重启，转发器不稳定') },
    { name: 'AO-7', alias: ['AO-7A', 'AO-7B'], type: 'lin', mode: 'V/A', up: [145.850, 145.950], down: [29.400, 29.500], inv: false, st: 'weak',
      note: _('只在日照中工作。另有 B 模式：上 432.125–432.175 LSB / 下 145.925–145.975 USB（反相），信标 29.502') },
    { name: 'AO-73', alias: ['FUNCUBE-1'], type: 'lin', mode: 'U/V', up: [435.130, 435.150], down: [145.950, 145.970], inv: true, st: 'weak', note: _('地影中开转发器') },
    { name: 'FO-29', alias: ['JAS-2'], type: 'lin', mode: 'V/U', up: [145.900, 146.000], down: [435.800, 435.900], inv: true, st: 'weak', note: _('按计划开，电压低于安全值时关闭；CW 信标 435.795') },
    { name: 'JO-97', alias: ['JY1SAT'], type: 'lin', mode: 'U/V', up: [435.100, 435.120], down: [145.855, 145.875], inv: true, st: 'ok', note: '' },
    { name: 'RS-44', type: 'lin', mode: 'V/U', up: [145.935, 145.995], down: [435.610, 435.670], inv: true, st: 'ok', note: _('CW 信标 435.605') },
    { name: 'TO-108', alias: ['CAS-6'], type: 'lin', mode: 'U/V', up: [435.270, 435.290], down: [145.915, 145.935], inv: true, st: 'weak', note: _('转发器时断时续（约开 2 秒停 5 秒）；CW 信标 145.910') },
    { name: 'QO-100', alias: ['ES\'HAIL-2', 'P4A'], type: 'lin', mode: 'S/X', up: [2400.000, 2400.500], down: [10489.500, 10490.000], inv: false, st: 'ok',
      note: _('地球静止卫星，在东经 25.9°，我国西部可见，东部大多看不到') }
  ];
  // 已失效、再入或不再列入 AMSAT 在用表的卫星：补记旧通联时仍可选
  var OLD_SATS = ['AO-27', 'AO-51', 'CAS-4A', 'CAS-4B', 'CAS-5A', 'XW-2A', 'XW-2B', 'IO-117', 'SO-67', 'VO-52'];

  var SAT_BY = {};
  SATS.forEach(function (s) { [s.name].concat(s.alias || []).forEach(function (k) { SAT_BY[k.replace(/\s+/g, '')] = s; }); });
  function sat(name) { return SAT_BY[String(name || '').trim().toUpperCase().replace(/\s+/g, '')] || null; }
  // 线性转发：通带中点；FM：频点
  function mid(v) { return Array.isArray(v) ? Math.round((v[0] + v[1]) / 2 * 1000) / 1000 : v; }
  // 这颗卫星通常用的模式（填表和提醒用，不强制）：FM 中继用 FM（ISS 另有 SSTV、APRS 数据包）；线性转发器不用 FM、AM 和数字话音
  var LIN_NO = { FM: 1, AM: 1, DMR: 1, C4FM: 1, 'D-STAR': 1, M17: 1 };
  function satModes(s) {
    if (!s) return null;
    if (s.type === 'fm') { var list = s.name === 'ISS' ? ['FM', 'SSTV', 'PKT'] : ['FM']; return { def: 'FM', text: list.join(' / '), ok: function (m) { return list.indexOf(m) >= 0; } }; }
    return { def: 'SSB', text: _('SSB / CW / 数字'), ok: function (m) { return !!m && !LIN_NO[m]; } };
  }

  var api = { CALLS: CALLS, RARE: RARE, SATS: SATS, OLD_SATS: OLD_SATS, byCall: byCall, checkDate: checkDate, iaruWindow: iaruWindow, nextIaru: nextIaru,
    rare: rare, sat: sat, satModes: satModes, mid: mid, SATS_CHECKED: '2026-12' };
  root.QSOFamous = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
}, typeof window !== 'undefined' ? window : globalThis);
