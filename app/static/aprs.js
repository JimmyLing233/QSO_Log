/* QSO Log APRS 数据包解析：把 TNC2 格式的 APRS 数据包（如 APRS-IS 上的一行）解析成结构化信息。
 * 纯 JavaScript，在浏览器本地运行，不联网、不依赖外部库。
 * 依据：APRS Protocol Reference 1.0.1（1.1 / 1.2 补充：DAO 精度扩展、Mic-E 海拔等）。
 *
 * 接口（供以后的 APRS 地图等功能使用）：
 *   QSOAPRS.parse(line)      解析一行，返回对象（字段见下方 result）；解析失败时 result.error 有说明
 *   QSOAPRS.parseLines(text) 逐行解析，忽略空行和 # 开头的服务器注释
 *   QSOAPRS.toPoint(result)  取出地图用的点：{ call, lat, lon, symbol, course, speed_kmh, altitude_m, comment, time }，没有位置时为 null
 */
(function (root) {
  'use strict';

  var KNOT_KMH = 1.852, MPH_KMH = 1.609344, FT_M = 0.3048;

  // ---------------------------------------------------------------- 符号（主符号表 /）
  var PRIMARY = {
    '!': '警察局', '#': '数字中继', '$': '电话', '%': 'DX Cluster', '&': '短波网关', "'": '小型飞机', '(': '移动卫星站',
    ')': '轮椅（无障碍）', '*': '雪地摩托', '+': '红十字', ',': '童子军', '-': '房屋（固定台）', '.': '叉号', '/': '红点',
    ':': '火情', ';': '营地 / 便携操作', '<': '摩托车', '=': '火车', '>': '汽车', '?': '文件服务器', '@': '台风预测路径',
    A: '救护站', B: 'BBS', C: '独木舟', E: '目击 / 观察点', F: '拖拉机 / 农用车', G: '网格方块', H: '酒店', I: 'TCP/IP',
    K: '学校', L: '电脑用户', M: 'MacAPRS', N: 'NTS 电台', O: '气球', P: '警察', R: '房车', S: '航天飞机', T: 'SSTV',
    U: '公交车', V: 'ATV（业余电视）', W: '国家气象站点', X: '直升机', Y: '帆船', Z: 'WinAPRS', '[': '行人', '\\': '三角（测向站）',
    ']': '邮局', '^': '大型飞机', _: '气象站', '`': '碟形天线', a: '救护车', b: '自行车', c: '事故指挥所', d: '消防局',
    e: '马匹', f: '消防车', g: '滑翔机', h: '医院', i: 'IOTA 岛屿', j: '吉普车', k: '卡车', l: '笔记本电脑',
    m: 'Mic-E 中继', n: '节点', o: '应急指挥中心', p: '狗', q: '网格方块（128 米以上）', r: '中继台', s: '船（机动）',
    t: '卡车停靠站', u: '大货车', v: '面包车', w: '水站', x: 'xAPRS（Unix）', y: '八木天线（固定台）'
  };
  for (var d = 0; d <= 9; d++) PRIMARY[String(d)] = '数字 ' + d;
  // 备用符号表（\ 或叠加字符）里较常见、含义明确的几个
  var ALTERNATE = { '#': '数字中继（叠加）', '&': '网关（叠加字母表示类型，I 为 iGate）', '-': '房屋（短波）', '>': '汽车（叠加）',
    _: '气象站（叠加）', '^': '飞机（叠加）' };

  function symbolInfo(table, code) {
    if (table == null || code == null) return null;
    var primary = table === '/', overlay = /^[0-9A-Z]$/.test(table) ? table : (/^[a-j]$/.test(table) ? String.fromCharCode(table.charCodeAt(0) - 49) : '');
    var name = primary ? PRIMARY[code] : ALTERNATE[code];
    return { table: table, code: code, overlay: overlay, primary: primary,
      name: name || (primary ? '主符号表 ' : '备用符号表 ') + code };
  }

  // ---------------------------------------------------------------- 目的地址（tocall）：常见软件 / 设备
  var TOCALLS = [
    ['APDW', 'Dire Wolf'], ['APDR', 'APRSdroid'], ['APRX', 'aprx'], ['APX', 'Xastir'], ['APU25N', 'UI-View32'], ['APAGW', 'AGWtracker'],
    ['APK0', 'Kenwood 手台 / 车台'], ['APK1', 'Kenwood TM-D700'], ['APY', 'Yaesu'], ['APWW', 'APRSIS32'], ['APRS', '通用（未注明软件）'],
    ['APZ', '实验性软件']
  ];
  function tocallInfo(to) {
    var base = to.split('-')[0];
    for (var i = 0; i < TOCALLS.length; i++) if (base.indexOf(TOCALLS[i][0]) === 0) return TOCALLS[i][1];
    return /^AP/.test(base) ? '软件标识 ' + base : '';
  }

  // ---------------------------------------------------------------- 路径
  var QCONS = {
    qAC: '客户端直接登录服务器发来（已校验）', qAX: '客户端未校验', qAU: '经 UDP 发来', qAo: '由未校验的 iGate 从无线电转发',
    qAO: '由 iGate 从无线电转发（非标准）', qAS: '服务器生成', qAr: '由 iGate 从无线电转发（路径已裁剪）', qAR: '由 iGate 从无线电接收后转发',
    qAZ: '服务器不再转发', qAI: '带路由追踪', qAc: '客户端直连'
  };
  function parsePath(parts) {
    var out = [], q = null, igate = null;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i], used = /\*$/.test(p), call = p.replace(/\*$/, '');
      if (/^qA[A-Za-z]$/.test(call)) { q = { code: call, note: QCONS[call] || 'APRS-IS q 标记' }; igate = parts[i + 1] || null; out.push({ call: call, used: false, note: q.note, q: true }); continue; }
      var note = '';
      var m = /^WIDE(\d)-(\d)$/.exec(call);
      if (m) note = '通用中继：最多 ' + m[1] + ' 跳，还剩 ' + m[2] + ' 跳';
      else if (/^WIDE\d$/.test(call) || call === 'WIDE') note = '通用中继（已用完）';
      else if (call === 'TCPIP' || call === 'TCPXX') note = '经互联网（APRS-IS）发出';
      else if (call === 'NOGATE' || call === 'RFONLY') note = '要求 iGate 不要转发到互联网';
      else if (/^(TRACE|RELAY|ECHO|GATE)/.test(call)) note = '旧式中继别名';
      else if (igate === call) note = '把这个包转到互联网的 iGate';
      else if (used) note = '经此中继转发';
      out.push({ call: call, used: used, note: note });
    }
    return { path: out, q: q, igate: igate };
  }

  // ---------------------------------------------------------------- 数字工具
  function b91(s) { var v = 0; for (var i = 0; i < s.length; i++) v = v * 91 + (s.charCodeAt(i) - 33); return v; }
  function round(v, n) { var k = Math.pow(10, n); return Math.round(v * k) / k; }

  // 时间戳：DDHHMMz（UTC）/ DDHHMM/（当地时间）/ HHMMSSh（UTC）
  function parseTimestamp(s) {
    var m = /^(\d{2})(\d{2})(\d{2})([zh/])$/.exec(s);
    if (!m) return null;
    if (m[4] === 'h') return { raw: s, kind: 'HMS', text: m[1] + ':' + m[2] + ':' + m[3] + ' UTC' };
    return { raw: s, kind: m[4] === 'z' ? 'DHM-UTC' : 'DHM-local', text: m[1] + ' 日 ' + m[2] + ':' + m[3] + (m[4] === 'z' ? ' UTC' : '（当地时间）') };
  }

  // ---------------------------------------------------------------- 位置
  // 非压缩：DDMM.hhN/DDDMM.hhW，空格表示位置模糊
  function parseUncompressed(s) {
    var m = /^(\d{2})([0-9 ]{2}\.[0-9 ]{2})([NnSs])(.)(\d{3})([0-9 ]{2}\.[0-9 ]{2})([EeWw])(.)/.exec(s);
    if (!m) return null;
    var latMin = m[2], amb = (latMin.match(/ /g) || []).length;
    function center(str) {
      var blanks = (str.match(/ /g) || []).length;
      if (!blanks) return parseFloat(str);
      var lo = parseFloat(str.replace(/ /g, '0')), step = [0, 0.1, 1, 10, 60][blanks];   // 每多一位空格，范围扩大到 0.1′、1′、10′、1°
      return lo + step / 2;
    }
    var lat = +m[1] + center(latMin) / 60, lon = +m[5] + center(m[6]) / 60;
    if (/[Ss]/.test(m[3])) lat = -lat;
    if (/[Ww]/.test(m[7])) lon = -lon;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return { lat: lat, lon: lon, ambiguity: amb, table: m[4], code: m[8], len: 19, format: 'uncompressed',
      latMin: parseFloat(latMin.replace(/ /g, '0')), lonMin: parseFloat(m[6].replace(/ /g, '0')) };
  }
  // 压缩：表 + 4 位 Base91 纬度 + 4 位经度 + 符号 + cs + T
  function parseCompressed(s) {
    if (s.length < 13 || !/^[\/\\A-Za-j]/.test(s) || !/^[!-{]{8}$/.test(s.slice(1, 9))) return null;
    var lat = 90 - b91(s.slice(1, 5)) / 380926, lon = -180 + b91(s.slice(5, 9)) / 190463;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    var out = { lat: lat, lon: lon, ambiguity: 0, table: s[0], code: s[9], len: 13, format: 'compressed' };
    var c = s[10], sp = s[11], T = s.charCodeAt(12) - 33;
    if (c !== ' ' && s.length >= 13) {
      var cv = c.charCodeAt(0) - 33, sv = sp.charCodeAt(0) - 33;
      if ((T & 0x18) === 0x10) out.altitude_ft = Math.pow(1.002, cv * 91 + sv);   // GGA 来源：cs 是海拔
      else if (cv >= 0 && cv <= 89) { out.course = cv * 4; out.speed_kn = Math.pow(1.08, sv) - 1; }
      else if (c === '{') out.range_mi = 2 * Math.pow(1.08, sv);
      out.gps = ['旧数据（非当前定位）', '当前定位'][(T >> 5) & 1];
    }
    return out;
  }
  // !DAO! 精度扩展（APRS 1.2）：纬度、经度各多一位分
  function applyDao(r) {
    var m = /!([Ww])(.)(.)!/.exec(r.comment || '');
    if (!m || r.lat == null || r.format !== 'uncompressed') return;
    var dl, dn;
    if (m[1] === 'W') { if (!/\d/.test(m[2]) || !/\d/.test(m[3])) return; dl = +m[2] / 1000; dn = +m[3] / 1000; }
    else { dl = (m[2].charCodeAt(0) - 33) / 91 * 0.01; dn = (m[3].charCodeAt(0) - 33) / 91 * 0.01; }
    r.lat += (r.lat < 0 ? -1 : 1) * dl / 60; r.lon += (r.lon < 0 ? -1 : 1) * dn / 60;
    r.dao = m[1] === 'W' ? '人工可读（精确到 0.001 分）' : 'Base91（精确到约 0.0001 分）';
    r.comment = r.comment.replace(m[0], '').trim();
  }

  // 位置后的数据扩展（7 字符）与注释里的海拔
  function parseExtension(r, s) {
    var m;
    if ((m = /^(\d{3})\/(\d{3})/.exec(s)) && r.symbol && !(r.symbol.code === '_' )) {
      var c = +m[1], sp = +m[2];
      if (c >= 1 && c <= 360) r.course = c % 360;
      r.speed_kn = sp; s = s.slice(7);
    } else if ((m = /^PHG(\d)(.)(\d)(\d)/.exec(s))) {
      var p = +m[1], h = m[2].charCodeAt(0) - 48;
      r.phg = { power_w: p * p, height_m: round(10 * Math.pow(2, h) * FT_M, 1), gain_dbi: +m[3], dir: +m[4] ? (+m[4] * 45) + '°' : '全向' };
      s = s.slice(7);
    } else if ((m = /^RNG(\d{4})/.exec(s))) { r.range_mi = +m[1]; s = s.slice(7); }
    else if ((m = /^DFS(\d)(\d)(\d)(\d)/.exec(s))) { r.dfs = { strength_s: +m[1], height_m: round(10 * Math.pow(2, +m[2]) * FT_M, 1), gain_dbi: +m[3] }; s = s.slice(7); }
    var a = /\/A=(-?\d{5,6})/.exec(s);
    if (a) { r.altitude_ft = +a[1]; s = s.replace(a[0], ''); }
    r.comment = s.trim();
  }

  // 气象数据：位置包（符号 _）后接 ccc/sss，或无位置气象包
  var WX = { g: ['gust_mph', 3], t: ['temp_f', 3], r: ['rain_1h_in100', 3], p: ['rain_24h_in100', 3], P: ['rain_midnight_in100', 3],
    h: ['humidity', 2], b: ['pressure_dmb', 5], L: ['lum_wm2', 3], l: ['lum_wm2_1000', 3], s: ['snow_in', 3], '#': ['rain_raw', 3], c: ['wind_dir', 3] };
  function parseWeather(s, positionless) {
    var w = {}, i = 0, m;
    if (!positionless && (m = /^(\d{3}|\.{3}| {3})\/(\d{3}|\.{3}| {3})/.exec(s))) {
      if (/\d/.test(m[1])) w.wind_dir = +m[1];
      if (/\d/.test(m[2])) w.wind_mph = +m[2];
      i = 7;
    }
    while (i < s.length) {
      var k = s[i];
      if (positionless && k === 's' && w.wind_mph == null && /^[\d. ]{3}/.test(s.slice(i + 1))) { var v0 = s.substr(i + 1, 3); if (/^\d+$/.test(v0)) w.wind_mph = +v0; i += 4; continue; }
      var def = WX[k];
      if (!def) break;
      var raw = s.substr(i + 1, def[1]);
      if (!/^-?[\d. ]+$/.test(raw) || raw.length < def[1]) break;
      if (/\d/.test(raw) && !/\./.test(raw) || /^-?\d+$/.test(raw)) w[def[0]] = parseInt(raw, 10);
      i += 1 + def[1];
    }
    var rest = s.slice(i);
    // 统一换算成公制
    var out = {};
    if (w.wind_dir != null) out.wind_dir = w.wind_dir;
    if (w.wind_mph != null) out.wind_kmh = round(w.wind_mph * MPH_KMH, 1);
    if (w.gust_mph != null) out.gust_kmh = round(w.gust_mph * MPH_KMH, 1);
    if (w.temp_f != null) out.temp_c = round((w.temp_f - 32) * 5 / 9, 1);
    if (w.rain_1h_in100 != null) out.rain_1h_mm = round(w.rain_1h_in100 * 0.254, 1);
    if (w.rain_24h_in100 != null) out.rain_24h_mm = round(w.rain_24h_in100 * 0.254, 1);
    if (w.rain_midnight_in100 != null) out.rain_midnight_mm = round(w.rain_midnight_in100 * 0.254, 1);
    if (w.humidity != null) out.humidity = w.humidity === 0 ? 100 : w.humidity;
    if (w.pressure_dmb != null) out.pressure_hpa = round(w.pressure_dmb / 10, 1);
    if (w.lum_wm2 != null) out.lum_wm2 = w.lum_wm2;
    if (w.lum_wm2_1000 != null) out.lum_wm2 = w.lum_wm2_1000 + 1000;
    if (w.snow_in != null) out.snow_cm = round(w.snow_in * 2.54, 1);
    return { wx: out, rest: rest, any: Object.keys(out).length > 0 };
  }

  // ---------------------------------------------------------------- Mic-E
  var MICE_STD = ['紧急（Emergency）', '优先（Priority）', '特别（Special）', '已承诺（Committed）', '返回中（Returning）', '执勤中（In Service）', '途中（En Route）', '下班（Off Duty）'];
  function miceDigit(c) {
    if (/[0-9]/.test(c)) return { d: c, bit: 0, custom: false, south: true, offset: 0, west: false };
    if (/[A-J]/.test(c)) return { d: String(c.charCodeAt(0) - 65), bit: 1, custom: true };
    if (c === 'K') return { d: ' ', bit: 1, custom: true };
    if (c === 'L') return { d: ' ', bit: 0, custom: false, south: true, offset: 0, west: false };
    if (/[P-Y]/.test(c)) return { d: String(c.charCodeAt(0) - 80), bit: 1, custom: false, south: false, offset: 100, west: true };
    if (c === 'Z') return { d: ' ', bit: 1, custom: false, south: false, offset: 100, west: true };
    return null;
  }
  function parseMicE(r, dest, info) {
    var dst = dest.split('-')[0];
    if (dst.length !== 6 || info.length < 9) return '目的地址或信息字段长度不对，不是有效的 Mic-E';
    var ds = [];
    for (var i = 0; i < 6; i++) { var x = miceDigit(dst[i]); if (!x) return '目的地址里有 Mic-E 不允许的字符：' + dst[i]; ds.push(x); }
    if (ds[3].south === undefined || ds[4].offset === undefined || ds[5].west === undefined) return '目的地址第 4–6 位不符合 Mic-E 规则';
    var latStr = ds.map(function (x) { return x.d; }).join(''), amb = (latStr.match(/ /g) || []).length;
    var lat = +latStr.slice(0, 2).replace(/ /g, '0') + parseFloat((latStr.slice(2, 4) + '.' + latStr.slice(4, 6)).replace(/ /g, '0')) / 60;
    if (ds[3].south) lat = -lat;
    var lonD = info.charCodeAt(1) - 28 + ds[4].offset;
    if (lonD >= 180 && lonD <= 189) lonD -= 80; else if (lonD >= 190 && lonD <= 199) lonD -= 190;
    var lonM = info.charCodeAt(2) - 28; if (lonM >= 60) lonM -= 60;
    var lonH = info.charCodeAt(3) - 28;
    var lon = lonD + (lonM + lonH / 100) / 60;
    if (ds[5].west) lon = -lon;
    var sp = info.charCodeAt(4) - 28, dc = info.charCodeAt(5) - 28, se = info.charCodeAt(6) - 28;
    var speed = sp * 10 + Math.floor(dc / 10), course = (dc % 10) * 100 + se;
    if (speed >= 800) speed -= 800;
    if (course >= 400) course -= 400;
    var bits = ds[0].bit * 4 + ds[1].bit * 2 + ds[2].bit, custom = ds[0].custom || ds[1].custom || ds[2].custom;
    r.lat = lat; r.lon = lon; r.ambiguity = amb; r.format = 'mice';
    r.speed_kn = speed; if (course > 0 && course <= 360) r.course = course % 360;
    r.symbol = symbolInfo(info[8], info[7]);
    r.mice = { message: bits === 0 && !custom ? MICE_STD[0] : (custom ? '自定义消息 C' + (7 - bits) : MICE_STD[bits]), raw_bits: String(ds[0].bit) + ds[1].bit + ds[2].bit,
      current: info[0] === '`' };
    var rest = info.slice(9);
    // 设备类型前缀（Kenwood）
    if (rest[0] === '>' || rest[0] === ']') {
      var tail = rest.slice(-1);
      r.mice.device = rest[0] === '>' ? (tail === '=' ? 'Kenwood TH-D72' : tail === '^' ? 'Kenwood TH-D74' : 'Kenwood TH-D7') : (tail === '=' ? 'Kenwood TM-D710' : 'Kenwood TM-D700');
      rest = rest.slice(1); if (/[=^]$/.test(rest)) rest = rest.slice(0, -1);
    } else if (rest[0] === '`' || rest[0] === "'") { r.mice.device = rest[0] === '`' ? 'Mic-E 设备（带短信功能）' : 'Mic-E 设备（追踪器）'; rest = rest.slice(1); }
    // 海拔：3 位 Base91 + '}'，单位米，减 10000
    var a = /^(.{0,8}?)([!-{]{3})\}/.exec(rest);
    if (a) { r.altitude_m = b91(a[2]) - 10000; rest = rest.slice(0, a.index) + a[1] + rest.slice(a.index + a[0].length); }
    r.comment = rest.trim();
    return null;
  }

  // ---------------------------------------------------------------- NMEA
  function nmeaCoord(v, hemi, degLen) {
    if (!v) return null;
    var d = +v.slice(0, degLen), m = parseFloat(v.slice(degLen));
    var x = d + m / 60;
    return /[SW]/.test(hemi) ? -x : x;
  }
  function parseNmea(r, info) {
    var f = info.split('*')[0].split(',');
    r.nmea = f[0].slice(1);
    if (/RMC$/.test(f[0])) {
      if (f[2] !== 'A') r.warnings.push('GPS 未定位（RMC 状态不是 A）');
      r.lat = nmeaCoord(f[3], f[4], 2); r.lon = nmeaCoord(f[5], f[6], 3);
      if (f[7]) r.speed_kn = parseFloat(f[7]);
      if (f[8]) r.course = parseFloat(f[8]);
    } else if (/GGA$/.test(f[0])) {
      r.lat = nmeaCoord(f[2], f[3], 2); r.lon = nmeaCoord(f[4], f[5], 3);
      if (f[9]) r.altitude_m = parseFloat(f[9]);
    } else if (/GLL$/.test(f[0])) {
      r.lat = nmeaCoord(f[1], f[2], 2); r.lon = nmeaCoord(f[3], f[4], 3);
    } else r.warnings.push('暂不解析这种 NMEA 语句');
    if (r.lat != null) r.format = 'nmea';
  }

  // ---------------------------------------------------------------- 主解析
  var TYPE_NAME = {
    position: '位置报告', mice: 'Mic-E 位置', object: '对象（Object）', item: '物品（Item）', message: '消息', bulletin: '公告',
    status: '状态', weather: '气象报告', telemetry: '遥测', nmea: '原始 GPS（NMEA）', thirdparty: '第三方转发', capabilities: '站点能力',
    query: '查询', userdefined: '自定义格式', other: '其他 / 未识别'
  };

  function finishPosition(r, rest) {
    var cut = 0, pos = parseCompressed(rest);
    if (!pos) pos = parseUncompressed(rest);
    if (!pos) return '没有识别出位置（既不是 4903.50N/07201.75W 这样的格式，也不是压缩格式）';
    r.lat = pos.lat; r.lon = pos.lon; r.ambiguity = pos.ambiguity; r.format = pos.format;
    r.symbol = symbolInfo(pos.table, pos.code);
    ['course', 'speed_kn', 'altitude_ft', 'range_mi', 'gps'].forEach(function (k) { if (pos[k] != null) r[k] = pos[k]; });
    cut = pos.len;
    var tail = rest.slice(cut);
    if (r.symbol && r.symbol.code === '_') {
      var w = parseWeather(tail, false);
      if (w.any) { r.weather = w.wx; r.type = 'weather'; tail = w.rest; }
    }
    if (pos.format === 'uncompressed') parseExtension(r, tail);
    else { var a = /\/A=(-?\d{5,6})/.exec(tail); if (a) { r.altitude_ft = +a[1]; tail = tail.replace(a[0], ''); } r.comment = tail.trim(); }
    applyDao(r);
    return null;
  }

  function parseInfo(r, info) {
    var t = info[0], err = null, m;
    r.dti = t;
    switch (t) {
      case '!': case '=': {
        r.type = 'position'; r.messaging = t === '=';
        // 少数设备在 ! 前放了别的内容，这里只处理标准格式
        err = finishPosition(r, info.slice(1));
        break;
      }
      case '/': case '@': {
        r.type = 'position'; r.messaging = t === '@';
        r.timestamp = parseTimestamp(info.slice(1, 8));
        if (!r.timestamp) { err = '时间戳格式不对（应为 7 位，如 092345z）'; break; }
        err = finishPosition(r, info.slice(8));
        break;
      }
      case '`': case "'": case '\x1c': case '\x1d': {
        r.type = 'mice';
        err = parseMicE(r, r.to, info);
        break;
      }
      case ';': {
        r.type = 'object';
        m = /^;(.{9})([*_])(.{7})/.exec(info);
        if (!m) { err = '对象格式不对：应为 ;名称（9 位）*时间戳位置'; break; }
        r.object = { name: m[1].trim(), live: m[2] === '*' };
        r.timestamp = parseTimestamp(m[3]);
        err = finishPosition(r, info.slice(18));
        break;
      }
      case ')': {
        r.type = 'item';
        m = /^\)([^!_]{3,9})([!_])/.exec(info);
        if (!m) { err = '物品格式不对：应为 )名称!位置'; break; }
        r.object = { name: m[1].trim(), live: m[2] === '!' };
        err = finishPosition(r, info.slice(m[0].length));
        break;
      }
      case ':': {
        m = /^:(.{9}):(.*)$/.exec(info);
        if (!m) { err = '消息格式不对：收件人应补足 9 位'; r.type = 'message'; break; }
        var to = m[1].trim(), text = m[2];
        r.type = /^BLN/.test(to) ? 'bulletin' : 'message';
        r.message = { to: to, text: text };
        var ack = /^(ack|rej)([A-Za-z0-9}]{1,5})$/.exec(text);
        if (ack) { r.message.kind = ack[1] === 'ack' ? '确认（ack）' : '拒收（rej）'; r.message.ref = ack[2]; r.message.text = ''; }
        else {
          var id = /\{([A-Za-z0-9]{1,5})(\}.*)?$/.exec(text);
          if (id) { r.message.id = id[1]; r.message.text = text.slice(0, id.index); }
          var tdef = /^(PARM|UNIT|EQNS|BITS)\.(.*)$/.exec(r.message.text);
          if (tdef) r.message.kind = { PARM: '遥测通道名称', UNIT: '遥测单位', EQNS: '遥测换算公式', BITS: '遥测开关量定义' }[tdef[1]];
          if (r.type === 'bulletin') r.message.kind = '公告 ' + to.slice(3);
        }
        break;
      }
      case '>': {
        r.type = 'status';
        var s = info.slice(1), ts = parseTimestamp(s.slice(0, 7));
        if (ts && ts.kind !== 'HMS') { r.timestamp = ts; s = s.slice(7); }
        r.status = s;
        break;
      }
      case 'T': {
        r.type = 'telemetry';
        m = /^T#(\d{1,3}|MIC),?([^,]*),([^,]*),([^,]*),([^,]*),([^,]*),?([01]{8})?(.*)$/.exec(info);
        if (!m) { err = '遥测格式不对：应为 T#序号,模拟1,…,模拟5,8 位开关量'; break; }
        r.telemetry = { seq: m[1], analog: [m[2], m[3], m[4], m[5], m[6]].map(function (x) { return x === '' ? null : +x; }), bits: m[7] || '', comment: (m[8] || '').trim() };
        break;
      }
      case '_': {
        r.type = 'weather';
        if (!/^\d{8}/.test(info.slice(1))) { err = '无位置气象报告应以 8 位时间（月日时分）开头'; break; }
        var mdhm = info.slice(1, 9);
        r.timestamp = { raw: mdhm, kind: 'MDHM', text: mdhm.slice(0, 2) + ' 月 ' + mdhm.slice(2, 4) + ' 日 ' + mdhm.slice(4, 6) + ':' + mdhm.slice(6, 8) };
        var w = parseWeather(info.slice(9), true);
        r.weather = w.wx; r.comment = w.rest.trim();
        if (!w.any) err = '没有识别出气象数据';
        break;
      }
      case '$': {
        r.type = 'nmea';
        if (/^\$(GP|GN|GL|BD|GB)[A-Z]{3},/.test(info)) parseNmea(r, info);
        else err = '不是可识别的 NMEA 语句';
        break;
      }
      case '}': {
        r.type = 'thirdparty';
        var inner = parse(info.slice(1));
        r.inner = inner;
        if (inner.error) err = '内层数据包：' + inner.error;
        break;
      }
      case '<': r.type = 'capabilities'; r.capabilities = info.slice(1).split(',').map(function (x) { return x.trim(); }).filter(Boolean); break;
      case '?': r.type = 'query'; r.query = info.slice(1); break;
      case '{': r.type = 'userdefined'; r.comment = info.slice(1); break;
      default: {
        r.type = 'other';
        // 规范允许位置报告的 ! 出现在前 40 个字符内的任意位置（老式设备）
        var bang = info.indexOf('!');
        if (bang > 0 && bang < 40) { r.type = 'position'; r.prefix = info.slice(0, bang); err = finishPosition(r, info.slice(bang + 1)); }
        else r.comment = info;
      }
    }
    return err;
  }

  function parse(line) {
    var raw = String(line == null ? '' : line).replace(/[\r\n]+$/, '');
    var r = { raw: raw, warnings: [] };
    var m = /^([A-Za-z0-9-]{1,9})>([A-Za-z0-9-]{1,9})((?:,[^,:]+)*):(.*)$/.exec(raw.trim());
    if (!m) { r.error = '不是 TNC2 格式。应为“源呼号>目的地址,路径:信息”，例如 BG1ABC-9>APRS,WIDE1-1:!3954.12N/11623.45E>'; return r; }
    r.from = m[1].toUpperCase(); r.to = m[2].toUpperCase();
    var pp = parsePath(m[3] ? m[3].slice(1).split(',') : []);
    r.path = pp.path; r.qconstruct = pp.q; r.igate = pp.igate;
    r.tocall = tocallInfo(r.to);
    var info = m[4];
    r.info = info;
    if (!info) { r.error = '信息字段为空'; return r; }
    var err = parseInfo(r, info);
    if (err) r.error = err;
    r.typeName = TYPE_NAME[r.type] || r.type;
    // 统一换算
    if (r.speed_kn != null) r.speed_kmh = round(r.speed_kn * KNOT_KMH, 1);
    if (r.altitude_ft != null && r.altitude_m == null) r.altitude_m = round(r.altitude_ft * FT_M, 1);
    if (r.range_mi != null) r.range_km = round(r.range_mi * MPH_KMH, 1);
    if (r.lat != null) { r.lat = round(r.lat, 6); r.lon = round(r.lon, 6); }
    return r;
  }

  function parseLines(text) {
    return String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); })
      .filter(function (l) { return l && l[0] !== '#'; }).map(parse);
  }

  // 地图用的点（以后的 APRS 地图直接用这个）
  function toPoint(r) {
    if (!r) return null;
    if (r.type === 'thirdparty' && r.inner) return toPoint(r.inner);
    if (r.lat == null || r.lon == null) return null;
    return { call: r.object ? r.object.name : r.from, from: r.from, lat: r.lat, lon: r.lon, ambiguity: r.ambiguity || 0,
      symbol: r.symbol ? r.symbol.table + r.symbol.code : '', symbol_name: r.symbol ? r.symbol.name : '',
      course: r.course == null ? null : r.course, speed_kmh: r.speed_kmh == null ? null : r.speed_kmh,
      altitude_m: r.altitude_m == null ? null : r.altitude_m, comment: r.comment || r.status || '',
      time: r.timestamp ? r.timestamp.text : '', weather: r.weather || null, killed: r.object ? !r.object.live : false };
  }

  root.QSOAPRS = { parse: parse, parseLines: parseLines, toPoint: toPoint, symbolInfo: symbolInfo, TYPE_NAME: TYPE_NAME };
})(typeof window !== 'undefined' ? window : globalThis);
