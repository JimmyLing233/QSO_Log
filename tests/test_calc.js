// 计算工具的数值测试：网格、距离方位、天线尺寸、驻波、功率单位、馈线、S 表、链路预算、视距、传播估算。
// 参考值取自公认的换算关系或公开的标准数据。用法：node tests/test_calc.js
'use strict';
const path = require('path');
require(path.join(__dirname, '..', 'app', 'static', 'calc.js'));
const K = globalThis.QSOCalc;
const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  ' + detail : ''));
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
function approx(name, got, want, tol) { check(name, near(got, want, tol), got.toFixed ? got.toFixed(4) + '（应为 ' + want + ' ± ' + tol + '）' : got); }

// ---- 网格
check('网格：北京天安门 39.9042N 116.4074E → OM89ev', K.latLonToGrid(39.9042, 116.4074) === 'OM89ev', K.latLonToGrid(39.9042, 116.4074));
check('网格：W1AW 41.7148N 72.7273W → FN31pr', K.latLonToGrid(41.714775, -72.727260) === 'FN31pr', K.latLonToGrid(41.714775, -72.727260));
check('网格：悉尼 33.8688S 151.2093E → QF56od', K.latLonToGrid(-33.8688, 151.2093) === 'QF56od', K.latLonToGrid(-33.8688, 151.2093));
check('网格：8 位精度', K.latLonToGrid(39.9042, 116.4074, 8) === 'OM89ev87', K.latLonToGrid(39.9042, 116.4074, 8));
check('网格：边界 90N 180E 不越界', K.latLonToGrid(90, 180) === 'RR99xx', K.latLonToGrid(90, 180));
check('网格：边界 90S 180W → AA00aa', K.latLonToGrid(-90, -180) === 'AA00aa', K.latLonToGrid(-90, -180));
check('网格：经纬度越界返回空', K.latLonToGrid(91, 0) === '' && K.latLonToGrid(0, 181) === '');
const om89 = K.gridBox('OM89');
check('网格：OM89 范围 116–118E、39–40N', om89.w === 116 && om89.e === 118 && om89.s === 39 && om89.n === 40 && om89.lat === 39.5 && om89.lon === 117);
const ev = K.gridBox('om89ev');
approx('网格：OM89ev 中心纬度（小写也可）', ev.lat, 39.8958, 0.0001);
approx('网格：OM89ev 中心经度', ev.lon, 116.375, 0.0001);
check('网格：格式不对返回 null', K.gridBox('ZZ99') === null && K.gridBox('OM8') === null && K.gridBox('OM89YY') === null && K.gridBox('') === null);
for (const g of ['JN58td', 'PM95vq', 'FN31pr', 'QF56od', 'OL72bt']) {
  const b = K.gridBox(g);
  check('网格：' + g + ' 中心点换回同一格', K.latLonToGrid(b.lat, b.lon) === g.slice(0, 4).toUpperCase() + g.slice(4).toLowerCase());
}

// ---- 距离与方位（球面，R = 6371 km）
const lon = { lat: 51.5074, lon: -0.1278 }, par = { lat: 48.8566, lon: 2.3522 };
const lp = K.pathInfo(lon, par);
approx('距离：伦敦—巴黎约 343.6 km', lp.km, 343.56, 0.5);
approx('方位：伦敦→巴黎约 148.1°', lp.bearing, 148.1, 0.3);
approx('长径：40030 − 短径', lp.long_km, 40030 - lp.km, 1e-9);
approx('长径方位：短径方位 + 180°', lp.long_bearing, (lp.bearing + 180) % 360, 1e-9);
const bj = { lat: 39.9042, lon: 116.4074 }, sh = { lat: 31.2304, lon: 121.4737 };
approx('距离：北京—上海约 1067 km', K.pathInfo(bj, sh).km, 1067, 5);
approx('方位：正东 90°（赤道上）', K.pathInfo({ lat: 0, lon: 0 }, { lat: 0, lon: 10 }).bearing, 90, 1e-9);
approx('方位：正北 0°', K.pathInfo({ lat: 10, lon: 20 }, { lat: 30, lon: 20 }).bearing, 0, 1e-9);
approx('距离：赤道上 1° 约 111.19 km', K.pathInfo({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }).km, 111.19, 0.01);
approx('距离：对跖点约 20015 km', K.pathInfo({ lat: 0, lon: 0 }, { lat: 0, lon: 180 }).km, 20015.1, 0.5);
check('距离：同一点为 0', K.pathInfo(bj, bj).km === 0);
check('方位：方向文字', K.compass(0) === '北' && K.compass(90) === '东' && K.compass(180) === '南' && K.compass(270) === '西' && K.compass(45) === '东北' && K.compass(359) === '北');

// ---- 天线
approx('波长：14.2 MHz 约 21.112 m', K.wavelength(14.2), 21.112, 0.001);
approx('波长：145 MHz 约 2.0675 m', K.wavelength(145), 2.0675, 0.0001);
const a20 = K.antenna(14.2, 0.95, 0.66);
approx('偶极子：14.2 MHz 缩短 0.95 总长约 10.03 m（经验公式 142.5/f）', a20.dipole, 142.5 / 14.2, 0.01);
approx('偶极子：每臂为总长一半', a20.dipoleArm, a20.dipole / 2, 1e-12);
approx('1/4 λ 垂直：14.2 MHz 约 5.01 m', a20.quarterVertical, 5.014, 0.005);
const a2 = K.antenna(145, 0.95, 0.66);
{
  const A = K.antenna(7.1, 0.95, 0.66);
  check('天线：40 m 端馈半波约 20.07 m、全波环周长约 43.1 m、倒 V 比偶极子长约 3%', near(A.efhw, 20.06, 0.05) && near(A.loop, 43.07, 0.05) && near(A.invV / A.dipole, 1.03, 1e-9),
    A.efhw.toFixed(2) + ' ' + A.loop.toFixed(2));
  approx('天线修剪：在 13.9 MHz 谐振、想要 14.2 MHz → 按比例剪短', K.trim(10, 13.9, 14.2), 10 * 13.9 / 14.2, 1e-12);
}
approx('同轴 λ/4（VF 0.66）：145 MHz 约 34.1 cm', a2.coaxQuarter, 0.3412, 0.0005);
approx('同轴 λ/2（VF 0.66）：145 MHz 约 68.2 cm', a2.coaxHalf, 0.6824, 0.001);
approx('5/8 λ：145 MHz 约 1.228 m', a2.fiveEighths, 1.2276, 0.001);
check('八木：反射器 > 振子 > 引向器', a2.yagi.reflector > a2.yagi.driven && a2.yagi.driven > a2.yagi.director);
approx('八木：反射器—振子间距 0.2 λ', a2.yagi.spacingRD, 0.2 * K.wavelength(145), 1e-12);

// ---- 驻波
approx('驻波 1.5 → |Γ| 0.2', K.swrToGamma(1.5), 0.2, 1e-12);
approx('驻波 2 → |Γ| 1/3', K.swrToGamma(2), 1 / 3, 1e-12);
check('驻波 < 1 无效', K.swrToGamma(0.9) === null);
const r15 = K.fromGamma(0.2);
approx('驻波 1.5：回波损耗 13.98 dB', r15.rl, 13.979, 0.001);
approx('驻波 1.5：反射功率 4%', r15.refl, 4, 1e-9);
approx('驻波 1.5：失配损耗 0.177 dB', r15.mismatch, 0.1773, 0.0005);
approx('驻波 1.5：到达负载 96%', r15.delivered, 96, 1e-9);
const r2 = K.fromGamma(1 / 3);
approx('驻波 2：回波损耗 9.54 dB', r2.rl, 9.542, 0.001);
approx('驻波 2：失配损耗 0.512 dB', r2.mismatch, 0.5115, 0.0005);
approx('驻波 3：回波损耗 6.02 dB', K.fromGamma(K.swrToGamma(3)).rl, 6.0206, 0.001);
approx('回波损耗 20 dB → 驻波 1.22', K.fromGamma(K.rlToGamma(20)).swr, 1.2222, 0.0005);
approx('反射 10% → 驻波 1.92', K.fromGamma(K.reflToGamma(10)).swr, 1.9245, 0.0005);
check('全反射：驻波无穷大', K.fromGamma(1).swr === Infinity && K.fromGamma(1).mismatch === Infinity);
check('完全匹配：驻波 1、回波损耗无穷大', K.fromGamma(0).swr === 1 && K.fromGamma(0).rl === Infinity);
const pw = K.swrFromPower(100, 4);
approx('正向 100 W 反向 4 W → 驻波 1.5', pw.swr, 1.5, 1e-9);
approx('正向 100 W 反向 4 W → 净功率 96 W', pw.net, 96, 1e-9);
check('反向功率不小于正向时无效', K.swrFromPower(10, 10) === null && K.swrFromPower(0, 0) === null && K.swrFromPower(10, -1) === null);

// ---- 功率单位
approx('100 W = 50 dBm', K.wToDbm(100), 50, 1e-9);
approx('1 mW = 0 dBm', K.wToDbm(0.001), 0, 1e-9);
approx('5 W = 36.99 dBm', K.wToDbm(5), 36.9897, 0.0001);
approx('30 dBm = 1 W', K.dbmToW(30), 1, 1e-12);
approx('−73 dBm = 50.1 pW', K.dbmToW(-73) * 1e12, 50.12, 0.01);
approx('0 dBd = 2.15 dBi', K.dbdToDbi(0), 2.15, 1e-12);
approx('dBi → dBd', K.dbiToDbd(5.15), 3, 1e-12);

// ---- 馈线损耗（典型值，与常见规格书比较，允许 ±15%）
const cab = n => K.CABLES.find(c => c.n.startsWith(n));
for (const [n, f, spec] of [['RG-58', 10, 4.6], ['RG-58', 144, 17.5], ['RG-213', 144, 8.2], ['RG-213', 30, 3.6], ['LMR-400', 150, 5.0], ['LMR-400', 450, 8.9]]) {
  const v = K.cableLoss(cab(n), 100, f).per100;
  check('馈线：' + n + ' ' + f + ' MHz 约 ' + spec + ' dB/100m', Math.abs(v - spec) / spec <= 0.15, v.toFixed(2));
}
const cl = K.cableLoss(cab('RG-213'), 20, 145, 50);
approx('馈线：总损耗 = 每百米 × 长度', cl.loss, cl.per100 * 0.2, 1e-12);
approx('馈线：到达天线功率', cl.out, 50 * Math.pow(10, -cl.loss / 10), 1e-9);
check('馈线：3 dB 约损失一半功率', near(K.cableLoss({ a: 0, b: 0.03 }, 100, 100, 100).out, 50.12, 0.01));
for (const [n, f, spec] of [['LMR-240', 150, 11.2], ['LMR-240', 450, 20], ['LMR-600', 150, 3.1], ['LMR-600', 450, 5.6], ['7/8"', 150, 1.4], ['7/8"', 450, 2.6],
  ['1/2"', 450, 4.4], ['RG-6', 55, 5.2], ['RG-6', 450, 14.8]]) {
  const c = cab(n), v = c && K.cableLoss(c, 100, f).per100;
  check('馈线：' + n + ' ' + f + ' MHz 约 ' + spec + ' dB/100m', c && Math.abs(v - spec) / spec <= 0.15, v && v.toFixed(2));
}
check('馈线：每种电缆都有阻抗、速度因子和分组', K.CABLES.length >= 18 && K.CABLES.every(c => c.z > 0 && c.vf > 0.5 && c.vf < 1 && c.g));
{
  const r = K.cableLoss({ a: 0, b: 0.03 }, 100, 100, 100, 3);   // 匹配损耗 3 dB、天线端驻波 3
  approx('馈线 + 驻波：总损耗（ARRL 公式）3 dB、SWR 3 → 约 3.98 dB', r.total, 10 * Math.log10((Math.pow(10, 0.6) - 0.25) / (Math.pow(10, 0.3) * 0.75)), 1e-9);
  check('馈线 + 驻波：额外损耗约 1 dB，电台端驻波约 1.67（被馈线“美化”）', near(r.extra, 0.98, 0.02) && near(r.swrRig, 1.67, 0.02), r.extra.toFixed(3) + ' ' + r.swrRig.toFixed(3));
  const m = K.cableLoss({ a: 0, b: 0.03 }, 100, 100, 100);
  check('馈线：不填驻波时总损耗 = 匹配损耗', m.total === m.loss && m.swrRig === null);
}

// ---- S 表
const s9 = K.sMeter(-73, true);
check('S 表：短波 −73 dBm = S9', s9.text === 'S9.0', s9.text);
approx('S 表：S9 对应 50 µV（50 Ω）', s9.microvolts, 50.1, 0.1);
check('S 表：短波 −79 dBm = S8', K.sMeter(-79, true).text === 'S8.0');
check('S 表：短波 −53 dBm = S9 + 20 dB', K.sMeter(-53, true).text === 'S9 + 20 dB');
check('S 表：超短波 −93 dBm = S9', K.sMeter(-93, false).text === 'S9.0');
check('S 表：很弱时低于 S0', K.sMeter(-140, true).text === '低于 S0');

// ---- 链路预算
approx('FSPL：1 km、100 MHz = 72.45 dB', K.fspl(1, 100), 72.45, 1e-9);
approx('FSPL：距离加倍增加 6.02 dB', K.fspl(20, 145) - K.fspl(10, 145), 6.0206, 0.0001);
const L = K.linkBudget({ f: 145, d: 30, p: 5, lt: 1, gt: 2.15, gr: 2.15, lr: 1, sens: -120 });
approx('链路：5 W = 36.99 dBm', L.pdbm, 36.99, 0.01);
approx('链路：EIRP = 功率 − 馈线 + 增益', L.eirp, 36.99 - 1 + 2.15, 0.01);
approx('链路：ERP = EIRP − 2.15', L.erp, L.eirp - 2.15, 1e-9);
approx('链路：30 km 145 MHz 路径损耗 105.22 dB', L.fspl, 105.22, 0.01);
approx('链路：接收电平', L.rx, L.eirp - L.fspl + 2.15 - 1, 1e-9);
approx('链路：余量 = 接收电平 − 灵敏度', L.margin, L.rx + 120, 1e-9);
check('链路：超短波按 S9 = −93 dBm 折算 S 表', L.s.s9 === -93);

// ---- 视距
const H = K.horizon(30, 10);
approx('视距：30 m 与 10 m 光学视距 30.8 km', H.optical, 30.84, 0.01);
approx('视距：无线电视距 35.6 km', H.radio, 35.59, 0.01);
approx('视距：无线电视距比光学远约 15%', H.radio / H.optical, 1.154, 0.001);

// ---- 短波传播粗估
check('传播：没有太阳通量时不估算', K.bandCond(null, 2, 'mid', false) === null);
check('传播：高通量白天 10 m 好', K.bandCond(160, 1, 'top', false) === 2);
check('传播：低通量白天 10 m 差', K.bandCond(80, 1, 'top', false) === 0);
check('传播：夜间 40 m 好', K.bandCond(100, 1, 'low', true) === 2);
check('传播：地磁暴（K ≥ 5）降两级', K.bandCond(160, 6, 'top', false) === 0);
check('传播：K = 4 降一级', K.bandCond(160, 4, 'top', false) === 1);

// ---- 月亮与 EME
const mg = K.moonGeo(new Date(Date.UTC(1992, 3, 12, 0, 0, 0) - 59000));   // Meeus《天文算法》例 47.a（1992-04-12 0h TD）
approx('月历：Meeus 47.a 黄经 133.163°', mg.lon, 133.163, 0.1);
approx('月历：Meeus 47.a 黄纬 -3.229°', mg.lat, -3.229, 0.05);
approx('月历：Meeus 47.a 距离 368410 km', mg.km, 368410, 600);
approx('月历：Meeus 47.a 赤经 134.688°', mg.ra, 134.688, 0.1);
approx('月历：Meeus 47.a 赤纬 13.768°', mg.dec, 13.768, 0.05);
// 2020 年近地点 / 远地点（Astropixels 表）：距离与出现时刻
for (const [t, km, kind] of [[Date.UTC(2020, 3, 7, 18, 8), 356909, -1], [Date.UTC(2020, 2, 24, 15, 23), 406690, 1], [Date.UTC(2020, 11, 12, 20, 42), 361777, -1], [Date.UTC(2020, 11, 24, 16, 32), 405010, 1]]) {
  let best = null;
  for (let h = -48; h <= 48; h++) { const k = K.moonGeo(new Date(t + h * 3600e3)).km; if (!best || (kind < 0 ? k < best.k : k > best.k)) best = { h, k }; }
  check('月历：' + new Date(t).toISOString().slice(0, 10) + (kind < 0 ? ' 近地点 ' : ' 远地点 ') + km + ' km', Math.abs(best.k - km) < 600 && Math.abs(best.h) <= 4, best.k.toFixed(0) + ' km，时刻差 ' + best.h + ' h');
}
// 月亮正下方的地点：经度 = 赤经 − 格林尼治恒星时，纬度 ≈ 赤纬。那里月亮接近天顶，站心距离约少一个地球半径
const t0 = new Date(Date.UTC(1992, 3, 12, 0, 0, 0)), gm = (280.46061837 + 360.98564736629 * (t0.getTime() / 864e5 + 2440587.5 - 2451545)) % 360;
const top = K.moonTopo(t0, mg.dec, ((mg.ra - gm) % 360 + 540) % 360 - 180);
check('月历：天顶附近站心距离约少 6378 km', Math.abs(mg.km - top.km - 6378) < 400 && top.el > 75, (mg.km - top.km).toFixed(0) + ' km，仰角 ' + top.el.toFixed(1));
approx('EME 路径损耗：144 MHz 约 252.1 dB', K.emePathLoss(144, 384400), 252.1, 0.2);
approx('EME 路径损耗：432 MHz 约 261.6 dB', K.emePathLoss(432, 384400), 261.6, 0.2);
approx('EME 路径损耗：1296 MHz 约 271.1 dB', K.emePathLoss(1296, 384400), 271.1, 0.2);
approx('EME 路径损耗：近地点比远地点少约 2.3 dB', K.emePathLoss(144, 406700) - K.emePathLoss(144, 356400), 2.29, 0.05);
const st = K.emeState(new Date(Date.UTC(2026, 11, 13, 12)), 1296, { lat: 39.9, lon: 116.4 });
check('EME：1296 MHz 回波多普勒在 ±4 kHz 以内', Math.abs(st.echoDoppler) < 4000, st.echoDoppler.toFixed(0) + ' Hz');
check('EME：多普勒与频率成正比', Math.abs(K.emeState(new Date(Date.UTC(2026, 11, 13, 12)), 144, { lat: 39.9, lon: 116.4 }).echoDoppler * 9 - st.echoDoppler) < 5);
check('银河：银心方向银纬约 0°', Math.abs(K.galactic(266.405, -28.936).b) < 0.2 && (K.galactic(266.405, -28.936).l < 0.3 || K.galactic(266.405, -28.936).l > 359.7));
check('天空噪声：银心方向远高于银极方向', K.skyTemp(266.4, -28.9, 144).k > 5 * K.skyTemp(192.86, 27.13, 144).k);
const win = K.moonWindows(new Date(Date.UTC(2026, 11, 13, 0)), 48, { lat: 39.9, lon: 116.4 }, { lat: 35.7, lon: 139.7 }, 5, 10);
check('月球窗口：北京与东京 48 小时内有两段共同可见', win.length >= 2 && win.every(w => w.bestEl >= 5), win.map(w => w.start.toISOString().slice(5, 16) + '~' + w.end.toISOString().slice(11, 16)).join(' '));

// ---- NCDXF / IARU 国际信标时刻表
{
  const t0 = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
  let n = K.beaconsNow(t0);
  check('信标：UTC 整 3 分钟时 14.100 是 4U1UN', n[0].beacon.call === '4U1UN' && n[0].sec === 0);
  check('信标：同一时刻五个频点依次是 4U1UN、YV5B、OA4B、LU4AA、CS3B（官方时刻表）', n.map(x => x.beacon.call).join(' ') === '4U1UN YV5B OA4B LU4AA CS3B', n.map(x => x.beacon.call).join(' '));
  n = K.beaconsNow(new Date(t0.getTime() + 10000));
  check('信标：10 秒后 14.100 是 VE8AT、18.110 是 4U1UN', n[0].beacon.call === 'VE8AT' && n[1].beacon.call === '4U1UN');
  n = K.beaconsNow(new Date(Date.UTC(2026, 0, 1, 12, 34, 57)));   // 12:34 → 一轮从 12:33 开始，过了 117 秒 → 第 11 个时隙
  check('信标：12:34:57 时 14.100 是 5Z4B、21.150 是 4S7B', n[0].beacon.call === '5Z4B' && n[2].beacon.call === '4S7B' && n[0].sec === 7, n.map(x => x.beacon.call).join(' '));
  const nx = K.beaconNext('JA2IGY', 0, t0);
  check('信标：JA2IGY 下一次在 14.100 是 00:01:00', nx.toISOString() === '2026-01-01T00:01:00.000Z', nx.toISOString());
  const nx2 = K.beaconNext('JA2IGY', 4, new Date(Date.UTC(2026, 0, 1, 0, 1, 45))), nx3 = K.beaconNext('JA2IGY', 4, new Date(Date.UTC(2026, 0, 1, 0, 1, 55)));
  check('信标：JA2IGY 在 28.200 比 14.100 晚 40 秒：00:01:45 正在发（返回 00:01:40），00:01:55 已过（下一轮 00:04:40）',
    nx2.toISOString() === '2026-01-01T00:01:40.000Z' && nx3.toISOString() === '2026-01-01T00:04:40.000Z', nx2.toISOString() + ' ' + nx3.toISOString());
  check('信标：认得 VR2B 和 4X6TU/B，不认 BG1UX', K.beaconByCall('VR2B') && K.beaconByCall('4x6tu/b') && !K.beaconByCall('BG1UX'));
  check('信标：频点识别 14.1005 → 20m，14.105 不是', K.beaconBand('14.1005').band === '20m' && !K.beaconBand('14.105'));
  check('信标：18 个信标、5 个频点', K.BEACONS.length === 18 && K.BEACON_BANDS.length === 5);
}

const pass = results.filter(Boolean).length;
console.log('\n' + pass + ' / ' + results.length + ' 通过');
process.exit(pass === results.length ? 0 : 1);
