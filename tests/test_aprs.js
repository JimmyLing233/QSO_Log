// APRS 数据包解析测试：以 APRS 1.0.1 规范里的示例为主，外加按规范规则手工推算的 Mic-E、DAO 等。
// 用法：node tests/test_aprs.js
'use strict';
const path = require('path');
require(path.join(__dirname, '..', 'app', 'static', 'aprs.js'));
const A = globalThis.QSOAPRS;

const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
}
const near = (a, b, eps) => a != null && Math.abs(a - b) <= (eps || 1e-4);
const P = (info, head) => A.parse((head || 'BG1ABC-9>APRS,WIDE1-1,WIDE2-1') + ':' + info);

// ---- 报头与路径
let r = A.parse('BG1ABC-9>APDW16,BG1XYZ-3*,WIDE2-1,qAR,BG2IGT-10:!3954.12N/11623.45E>Driving');
check('报头：源、目的、路径', r.from === 'BG1ABC-9' && r.to === 'APDW16' && r.path.length === 4 && r.path[0].used && r.igate === 'BG2IGT-10', r);
check('路径：q 标记与 iGate', r.qconstruct && r.qconstruct.code === 'qAR' && r.path[3].note.indexOf('iGate') >= 0, r.path);
check('路径：WIDE2-1 说明', /2 跳/.test(r.path[1].note + r.path[2].note), r.path);
check('目的地址识别软件（Dire Wolf）', r.tocall === 'Dire Wolf', r.tocall);
check('不是 TNC2 格式时给出说明', /TNC2/.test(A.parse('hello world').error));

// ---- 非压缩位置（规范示例）
r = P('!4903.50N/07201.75W-Test 001234');
check('非压缩位置：纬度', near(r.lat, 49.058333), r.lat);
check('非压缩位置：经度（西经为负）', near(r.lon, -72.029167), r.lon);
check('非压缩位置：符号（房屋）', r.symbol.table === '/' && r.symbol.code === '-' && /房屋/.test(r.symbol.name), r.symbol);
check('非压缩位置：注释', r.comment === 'Test 001234', r.comment);
check('! 表示不支持消息，= 表示支持', r.messaging === false && P('=4903.50N/07201.75W-').messaging === true);
r = P('!4903.50S/07201.75E-');
check('南纬、东经的符号', r.lat < 0 && r.lon > 0, [r.lat, r.lon]);

// ---- 位置模糊（规范示例：2 位模糊）
r = P('!4903.  N/07201.  W-');
check('位置模糊：识别 2 位', r.ambiguity === 2, r.ambiguity);
check('位置模糊：取范围中心', near(r.lat, 49 + 3.5 / 60, 1e-3), r.lat);

// ---- 带时间戳
r = P('@092345z4903.50N/07201.75W>088/036');
check('时间戳 DHM（UTC）', r.timestamp && r.timestamp.kind === 'DHM-UTC' && /09 日 23:45/.test(r.timestamp.text), r.timestamp);
check('航向 / 速度', r.course === 88 && r.speed_kn === 36 && near(r.speed_kmh, 66.7, 0.1), [r.course, r.speed_kn, r.speed_kmh]);
r = P('/234517h4903.50N/07201.75W>');
check('时间戳 HMS', r.timestamp && r.timestamp.kind === 'HMS' && r.timestamp.text === '23:45:17 UTC', r.timestamp);

// ---- 数据扩展
r = P('!4903.50N/07201.75W#PHG5132');
check('PHG：功率 25 W、增益 3 dBi、方向 90°', r.phg && r.phg.power_w === 25 && r.phg.gain_dbi === 3 && r.phg.dir === '90°', r.phg);
check('PHG：天线高度 20 英尺 ≈ 6.1 米', r.phg && near(r.phg.height_m, 6.1, 0.05), r.phg);
r = P('!4903.50N/07201.75W>Comment /A=001234 more');
check('海拔 /A=001234 英尺 ≈ 376.1 米', near(r.altitude_m, 376.1, 0.1) && r.comment === 'Comment  more', [r.altitude_m, r.comment]);
r = P('!4903.50N/07201.75W-Comment!W12!');
check('DAO 精度扩展（人工可读）', near(r.lat, 49 + 3.501 / 60, 1e-6) && near(r.lon, -(72 + 1.752 / 60), 1e-6) && r.comment === 'Comment', [r.lat, r.lon, r.comment]);

// ---- 压缩位置（规范示例）
r = P('=/5L!!<*e7>7P[');
check('压缩位置：纬度 49.5', near(r.lat, 49.5), r.lat);
check('压缩位置：经度 -72.75', near(r.lon, -72.75), r.lon);
check('压缩位置：符号汽车', r.symbol.code === '>' && r.format === 'compressed', r.symbol);
check('压缩位置：航向 88°、速度 36.2 节', r.course === 88 && near(r.speed_kn, 36.2, 0.1), [r.course, r.speed_kn]);

// ---- Mic-E（按规范规则推算：33°25.64'N、112°07.74'W、20 节、251°、吉普车、Returning）
r = A.parse('BG1ABC>S32UVT,WIDE1-1:`(_fn"Oj/');
check('Mic-E：纬度 33°25.64\'N', near(r.lat, 33 + 25.64 / 60), r.lat);
check('Mic-E：经度 112°07.74\'W', near(r.lon, -(112 + 7.74 / 60)), r.lon);
check('Mic-E：速度 20 节、航向 251°', r.speed_kn === 20 && r.course === 251, [r.speed_kn, r.course]);
check('Mic-E：符号吉普车', r.symbol && r.symbol.code === 'j' && r.symbol.table === '/', r.symbol);
check('Mic-E：消息“返回中”', r.mice && /Returning/.test(r.mice.message), r.mice);
r = A.parse('BG1ABC>S32UVT,WIDE1-1:`(_fn"Oj/]"4-}=');
check('Mic-E：Kenwood TM-D710 与海拔', r.mice.device === 'Kenwood TM-D710' && r.altitude_m === 22, [r.mice.device, r.altitude_m]);
check('Mic-E：目的地址不合法时给出说明', !!A.parse('BG1ABC>APRS:`(_fn"Oj/').error);

// ---- 对象与物品（规范示例）
r = P(';LEADER   *092345z4903.50N/07201.75W>088/036');
check('对象：名称、存活、位置', r.type === 'object' && r.object.name === 'LEADER' && r.object.live && near(r.lat, 49.058333) && r.course === 88, r);
check('对象：地图点用对象名', A.toPoint(r).call === 'LEADER');
r = P(')AID #2!4903.50N/07201.75WA');
check('物品：名称与符号', r.type === 'item' && r.object.name === 'AID #2' && r.symbol.code === 'A', r);
r = P(';LEADER   _092345z4903.50N/07201.75W>');
check('对象：已删除', r.object.live === false && A.toPoint(r).killed === true);

// ---- 消息
r = P(':WU2Z     :Testing{003');
check('消息：收件人、内容、编号', r.type === 'message' && r.message.to === 'WU2Z' && r.message.text === 'Testing' && r.message.id === '003', r.message);
r = P(':BG1ABC-9 :ack003');
check('消息：确认 ack', r.message.kind && /ack/.test(r.message.kind) && r.message.ref === '003', r.message);
r = P(':BLN1     :Net tonight 20:00');
check('公告 BLN', r.type === 'bulletin' && /公告/.test(r.message.kind), r);
r = P(':BG1ABC-9 :PARM.Volt,Temp');
check('遥测定义 PARM', /遥测通道名称/.test(r.message.kind), r.message);

// ---- 状态
r = P('>092345zNet Control Center');
check('状态：时间戳与内容', r.type === 'status' && r.status === 'Net Control Center' && r.timestamp.kind === 'DHM-UTC', r);

// ---- 气象（规范示例）
r = P('_10090556c220s004g005t077r000p000P000h50b09900wRSW');
check('无位置气象：风向 220°', r.type === 'weather' && r.weather.wind_dir === 220, r.weather);
check('无位置气象：风速 4 mph ≈ 6.4 km/h，阵风 ≈ 8 km/h', near(r.weather.wind_kmh, 6.4, 0.1) && near(r.weather.gust_kmh, 8, 0.1), r.weather);
check('无位置气象：77°F = 25°C，湿度 50%，气压 990 hPa', r.weather.temp_c === 25 && r.weather.humidity === 50 && r.weather.pressure_hpa === 990, r.weather);
r = P('@092345z4903.50N/07201.75W_220/004g005t077r000p000P000h50b09900wRSW');
check('带位置气象：识别为气象并有位置', r.type === 'weather' && near(r.lat, 49.058333) && r.weather.wind_dir === 220 && r.weather.temp_c === 25, r.weather);
r = P('!4903.50N/07201.75W_.../...g...t045h00b10132');
check('气象缺测值（...）跳过，湿度 00 = 100%', r.weather.wind_dir == null && near(r.weather.temp_c, 7.2, 0.1) && r.weather.humidity === 100 && r.weather.pressure_hpa === 1013.2, r.weather);

// ---- 遥测
r = P('T#005,199,000,255,073,123,01101001');
check('遥测：序号、5 路模拟量、8 位开关量', r.type === 'telemetry' && r.telemetry.seq === '005' && r.telemetry.analog[0] === 199 && r.telemetry.analog[4] === 123 && r.telemetry.bits === '01101001', r.telemetry);

// ---- NMEA
r = P('$GPRMC,063909,A,3349.4302,N,11700.3721,W,43.022,89.3,291099,13.6,E*52');
check('NMEA RMC：位置、速度、航向', near(r.lat, 33 + 49.4302 / 60) && near(r.lon, -(117 + 0.3721 / 60)) && near(r.speed_kn, 43.022, 1e-3) && near(r.course, 89.3, 1e-3), r);
r = P('$GPGGA,102705,5157.9762,N,00029.3256,W,1,04,2.0,75.7,M,47.6,M,,*62');
check('NMEA GGA：位置与海拔', near(r.lat, 51 + 57.9762 / 60) && near(r.lon, -(29.3256 / 60)) && r.altitude_m === 75.7, r);

// ---- 第三方转发
r = P('}W1AW>APRS,TCPIP,BG1XYZ*:!4903.50N/07201.75W-Test', 'BG1XYZ>APRS');
check('第三方：解析内层数据包', r.type === 'thirdparty' && r.inner.from === 'W1AW' && near(r.inner.lat, 49.058333), r.inner);
check('第三方：地图点取内层', A.toPoint(r).call === 'W1AW');

// ---- 其他
check('能力 <IGATE', P('<IGATE,MSG_CNT=10,LOC_CNT=25').capabilities[0] === 'IGATE');
check('查询 ?APRS?', P('?APRS?').type === 'query');
check('逐行解析：跳过空行和 # 注释', A.parseLines('# aprsc 2.1\n\nBG1ABC>APRS:>hi\n').length === 1);
check('没有位置时地图点为 null', A.toPoint(P('>just status')) === null);
check('坏数据不抛异常', (() => { try { ['', ':', 'A>B:', 'A>B:!', 'A>B:@1', 'A>B:;x', 'A>B:`', 'A>B:_', 'A>B:T#', 'A>B:}', 'A>B:$GPRMC,'].forEach(A.parse); return true; } catch (e) { return false; } })());

// ---- 复制来源的行首
r = A.parse('2026-12-12 16:00:00 CST: BG1ABC-9>APRS:!3954.12N/11623.45E>x');
check('去掉 aprs.fi 原始数据页的时间前缀', !r.error && r.from === 'BG1ABC-9' && r.received === '2026-12-12 16:00:00 CST', r);
r = A.parse('[0.3] BG1ABC>APRS:>hello');
check('去掉 Dire Wolf 的通道标记', !r.error && r.status === 'hello' && r.prefixTags[0] === '0.3', r);
check('Dire Wolf 发射标记 [0L]', !A.parse('[0L] BG1ABC>APRS:>tx').error);

// ---- 生成信标（编码后再解码，必须一致）
for (const [name, o] of [
  ['北半球东经，带航向速度海拔', { call: 'BG1ABC-9', path: 'WIDE1-1,WIDE2-1', lat: 39.902, lon: 116.390833, table: '/', code: '>', course: 88, speed_kmh: 66.7, altitude_m: 46, comment: 'Hi', messaging: true }],
  ['南半球西经', { call: 'VK2ABC', lat: -33.8675, lon: -151.207, table: '/', code: '-' }],
  ['接近 60 分进位', { call: 'BG1ABC', lat: 39.99999, lon: 116.99999 }],
  ['叠加字符符号', { call: 'BG1ABC-10', lat: 31.2, lon: 121.5, table: 'I', code: '&', comment: 'iGate' }]
]) {
  const line = A.encodePosition(o), d = A.parse(line);
  check('信标：' + name, !d.error && near(d.lat, o.lat, 1 / 6000) && near(d.lon, o.lon, 1 / 6000) && (o.code ? d.symbol.code === o.code : true) &&
    (o.course != null ? d.course === o.course : true) && (o.altitude_m != null ? Math.abs(d.altitude_m - o.altitude_m) < 0.5 : true) && d.messaging === !!o.messaging, [line, d.lat, d.lon]);
}
let amb = A.parse(A.encodePosition({ call: 'BG1ABC', lat: 39.902, lon: 116.39, ambiguity: 3 }));
check('信标：位置模糊 3 位', amb.ambiguity === 3 && Math.abs(amb.lat - 39.902) < 0.2, amb);

// ---- 符号图标（emoji / 自绘几何图形 / 文字徽章；不附带任何第三方图片）
check('图标：/> 汽车用 emoji', /aps-emoji/.test(A.symbolHtml('/', '>')) && A.symbolHtml('/', '>').indexOf('🚗') >= 0);
check('图标：/# 数字中继画星形', /aps-shape/.test(A.symbolHtml('/', '#')) && /<svg/.test(A.symbolHtml('/', '#')));
check('图标：I& iGate 菱形中间是叠加字母 I', /aps-shape/.test(A.symbolHtml('I', '&')) && />I<\/text>/.test(A.symbolHtml('I', '&')));
check('图标：叠加字符画在 emoji 右下角', /aps-ov">3</.test(A.symbolHtml('3', '>')));
check('图标：商标类符号只显示文字（/M）', /aps-badge/.test(A.symbolHtml('/', 'M')) && A.symbolHtml('/', 'M').indexOf('Mac') >= 0);
check('图标：未定义的符号显示通用徽章', /aps-unknown/.test(A.symbolHtml('\\', 'q')));
check('图标：用户导入的图集优先', /aps-img/.test(A.symbolHtml('/', '>', 'md', () => 'data:image/png;base64,AAAA')));
check('图标：对照表覆盖主表和备用表', A.symbolList().filter(x => x.table === '/').length >= 80 && A.symbolList().filter(x => x.table === '\\').length >= 70, A.symbolList().length);
check('图标：每个符号都有中文名称', A.symbolList().every(x => x.name && !/^主符号表|^备用符号表/.test(x.name)));

const pass = results.filter(Boolean).length;
console.log('\n' + pass + ' / ' + results.length + ' 通过');
process.exit(pass === results.length ? 0 : 1);
