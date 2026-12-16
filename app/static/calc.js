/* QSO Log 计算工具用到的公式：网格、距离方位、天线尺寸、驻波、功率单位、馈线损耗、S 表、链路预算、视距。
 * 纯函数，不依赖页面；浏览器里是 window.QSOCalc，tests/test_calc.js 用它核对数值。 */
// 界面语言就绪后再建表（表里的说明文字要用 _() 翻译）
(function (go, root) { if (root.QSOI18n && root.QSOI18n.ready) root.QSOI18n.ready.then(function () { go(root); }, function () { go(root); }); else go(root); })(function (root) {
  'use strict';
  // 界面文字：_('简体原文', { 占位符 })，见 i18n.js
  var _ = function (s, v) { var I = root.QSOI18n; return I ? I.t(s, v) : (v ? String(s).replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; }) : s); };
  var C = 299.792458;   // 光速，单位取 m·MHz，使 λ(m) = C / f(MHz)

  // ---- 梅登黑德网格（Maidenhead locator）
  function latLonToGrid(lat, lon, len) {
    if (lat == null || lon == null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return '';
    var x = Math.min(lon + 180, 359.999999), y = Math.min(lat + 90, 179.999999), g = '';
    g += String.fromCharCode(65 + Math.floor(x / 20)) + String.fromCharCode(65 + Math.floor(y / 10));
    x %= 20; y %= 10;
    g += Math.floor(x / 2) + '' + Math.floor(y);
    x %= 2; y %= 1;
    g += String.fromCharCode(97 + Math.floor(x * 12)) + String.fromCharCode(97 + Math.floor(y * 24));
    x = (x * 12) % 1; y = (y * 24) % 1;
    g += Math.floor(x * 10) + '' + Math.floor(y * 10);
    return g.slice(0, len || 6);
  }
  // 网格的范围与中心点；格式不对时返回 null
  function gridBox(g) {
    g = String(g || '').trim();
    if (!/^[A-Ra-r]{2}(\d{2}([A-Xa-x]{2}(\d{2})?)?)?$/.test(g)) return null;
    var G = g.toUpperCase(), lon = (G.charCodeAt(0) - 65) * 20 - 180, lat = (G.charCodeAt(1) - 65) * 10 - 90, w = 20, h = 10;
    if (G.length >= 4) { lon += +G[2] * 2; lat += +G[3]; w = 2; h = 1; }
    if (G.length >= 6) { lon += (G.charCodeAt(4) - 65) * 2 / 24; lat += (G.charCodeAt(5) - 65) / 24; w = 2 / 24; h = 1 / 24; }
    if (G.length >= 8) { lon += +G[6] * w / 10; lat += +G[7] * h / 10; w /= 10; h /= 10; }
    return { lat: lat + h / 2, lon: lon + w / 2, s: lat, n: lat + h, w: lon, e: lon + w };
  }

  // ---- 大圆距离与方位（球面，地球半径 6371 km）
  function rad(d) { return d * Math.PI / 180; }
  function deg(r) { return r * 180 / Math.PI; }
  function pathInfo(a, b) {
    var p1 = rad(a.lat), p2 = rad(b.lat), dl = rad(b.lon - a.lon);
    var c = Math.acos(Math.max(-1, Math.min(1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl))));
    var km = 6371 * c;
    var br = (deg(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl))) + 360) % 360;
    return { km: km, bearing: br, long_km: 40030 - km, long_bearing: (br + 180) % 360 };
  }
  function compass(br) {
    var dirs = [_('北'), _('北偏东'), _('东北'), _('东偏北'), _('东'), _('东偏南'), _('东南'), _('南偏东'), _('南'), _('南偏西'), _('西南'), _('西偏南'), _('西'), _('西偏北'), _('西北'), _('北偏西')];
    return dirs[Math.round(br / 22.5) % 16];
  }

  // ---- 天线起始尺寸（米）。k：导线缩短系数；vf：同轴线速度因子
  function wavelength(f) { return C / f; }
  function antenna(f, k, vf) {
    var lam = C / f;
    return {
      lambda: lam, l34: lam * 0.75, l58: lam * 0.625, l12: lam / 2, l38: lam * 0.375, l14: lam / 4,
      dipole: lam / 2 * k, dipoleArm: lam / 4 * k,
      quarterVertical: lam / 4 * k, radial: lam / 4 * 1.03,
      fiveEighths: lam * 0.625 * k,
      yagi: { reflector: lam * 0.495 * k, driven: lam * 0.473 * k, director: lam * 0.440 * k, spacingRD: lam * 0.2, spacingDD: lam * 0.15 },
      coaxQuarter: lam / 4 * vf, coaxHalf: lam / 2 * vf,
      invV: lam / 2 * k * 1.03,                    // 倒 V：两臂下垂，谐振频率升高，约加长 3%
      efhw: lam / 2 * k, efhwCounter: lam * 0.05,   // 端馈半波：辐射体约半波长，配 49:1（或 64:1）变压器；平衡线 / 地线约 0.05 λ
      loop: lam * 1.02                             // 全波环（方框、三角）：周长约 1.02 λ
    };
  }
  // 修剪：实测谐振在 fm，想要在 ft——长度与频率成反比
  function trim(len, fm, ft) { return len * fm / ft; }

  // ---- 驻波比、反射系数、回波损耗
  function swrToGamma(swr) { return swr >= 1 ? (swr - 1) / (swr + 1) : null; }
  function rlToGamma(rl) { return rl >= 0 ? Math.pow(10, -rl / 20) : null; }
  function reflToGamma(pct) { return pct >= 0 && pct <= 100 ? Math.sqrt(pct / 100) : null; }
  // 由 |Γ| 得到其余各量；Γ = 1 时驻波与回波损耗为无穷
  function fromGamma(g) {
    return {
      gamma: g,
      swr: g >= 1 ? Infinity : (1 + g) / (1 - g),
      rl: g <= 0 ? Infinity : -20 * Math.log10(g),
      refl: g * g * 100,
      mismatch: g >= 1 ? Infinity : -10 * Math.log10(1 - g * g),   // 失配损耗 dB
      delivered: (1 - g * g) * 100                               // 到达负载的功率 %
    };
  }
  // 正向 / 反向功率 → 驻波；反向不小于正向时无意义
  function swrFromPower(pf, pr) {
    if (!(pf > 0) || !(pr >= 0) || pr >= pf) return null;
    var r = fromGamma(Math.sqrt(pr / pf));
    r.net = pf - pr;
    return r;
  }

  // ---- 功率单位
  function wToDbm(w) { return 10 * Math.log10(w * 1000); }
  function dbmToW(dbm) { return Math.pow(10, dbm / 10) / 1000; }
  function dbiToDbd(dbi) { return dbi - 2.15; }
  function dbdToDbi(dbd) { return dbd + 2.15; }

  // ---- 馈线损耗：典型衰减（dB/100m）按 a·√f + b·f 拟合，以厂家数据为准
  // 匹配损耗（dB/100 m）≈ a·√f + b·f（f 为 MHz）：a 主要是导体损耗、b 是介质损耗。系数按各厂家典型数据拟合，
  // 只作估算，以实际电缆规格书为准。z：特性阻抗，vf：速度因子，g：分组
  var CABLES = [
    { n: 'RG-58 / SYV-50-3', a: 1.25, b: 0.0083, z: 50, vf: 0.66, g: _('常用 50 Ω') },
    { n: 'RG-8X / SYWV-50-5', a: 0.85, b: 0.0060, z: 50, vf: 0.78, g: _('常用 50 Ω') },
    { n: 'RG-213 / SYV-50-7', a: 0.58, b: 0.0042, z: 50, vf: 0.66, g: _('常用 50 Ω') },
    { n: _('RG-174（细线）'), a: 2.75, b: 0.0200, z: 50, vf: 0.66, g: _('常用 50 Ω') },
    { n: _('RG-316（细线、耐温）'), a: 2.60, b: 0.0200, z: 50, vf: 0.69, g: _('常用 50 Ω') },
    { n: 'LMR-195', a: 1.08, b: 0.0050, z: 50, vf: 0.80, g: _('低损耗 50 Ω') },
    { n: 'LMR-240', a: 0.87, b: 0.0033, z: 50, vf: 0.84, g: _('低损耗 50 Ω') },
    { n: _('LMR-400 / SYWV-50-7 发泡'), a: 0.373, b: 0.0022, z: 50, vf: 0.85, g: _('低损耗 50 Ω') },
    { n: 'LMR-600', a: 0.238, b: 0.0012, z: 50, vf: 0.87, g: _('低损耗 50 Ω') },
    { n: 'LMR-900', a: 0.165, b: 0.0010, z: 50, vf: 0.87, g: _('低损耗 50 Ω') },
    { n: '1/2" Heliax（LDF4-50A）', a: 0.199, b: 0.0004, z: 50, vf: 0.88, g: _('硬馈管 50 Ω') },
    { n: '7/8" Heliax（LDF5-50A）', a: 0.103, b: 0.0009, z: 50, vf: 0.89, g: _('硬馈管 50 Ω') },
    { n: '1-5/8" Heliax（LDF7-50A）', a: 0.060, b: 0.0006, z: 50, vf: 0.88, g: _('硬馈管 50 Ω') },
    { n: _('RG-6（有线电视线）'), a: 0.70, b: 0.0, z: 75, vf: 0.85, g: '75 Ω' },
    { n: 'RG-59', a: 1.05, b: 0.0040, z: 75, vf: 0.66, g: '75 Ω' },
    { n: 'RG-11', a: 0.45, b: 0.0010, z: 75, vf: 0.82, g: '75 Ω' },
    { n: _('300 Ω 扁馈线'), a: 0.25, b: 0.0020, z: 300, vf: 0.82, g: _('平衡馈线') },
    { n: _('450 Ω 梯形线（窗口线）'), a: 0.08, b: 0.0010, z: 450, vf: 0.91, g: _('平衡馈线') }
  ];
  // 馈线损耗。swr：天线端的驻波（可省略）——驻波带来额外损耗，电台端看到的驻波也比天线端小（ARRL 公式）
  function cableLoss(c, len, f, pin, swr) {
    var per = c.a * Math.sqrt(f) + c.b * f, loss = per * len / 100, out = { per100: per, loss: loss };
    var total = loss, swrRig = null;
    if (swr > 1) {
      var g = (swr - 1) / (swr + 1), A = Math.pow(10, loss / 10);
      total = 10 * Math.log10((A * A - g * g) / (A * (1 - g * g)));
      var gr = g / A; swrRig = (1 + gr) / (1 - gr);
    }
    out.total = total; out.extra = total - loss; out.swrRig = swrRig;
    out.lostPct = (1 - Math.pow(10, -total / 10)) * 100;
    out.out = pin ? pin * Math.pow(10, -total / 10) : null;
    return out;
  }

  // ---- S 表：短波 S9 = −73 dBm（50 µV / 50 Ω），超短波 S9 = −93 dBm，每级 6 dB
  function sMeter(dbm, hf) {
    var s9 = hf ? -73 : -93, s = 9 + (dbm - s9) / 6;
    var text = s > 9 ? 'S9 + ' + Math.round(dbm - s9) + ' dB' : s < 0 ? _('低于 S0') : 'S' + (Math.round(Math.max(0, s) * 10) / 10).toFixed(1);
    return { s: s, s9: s9, text: text, microvolts: Math.sqrt(dbmToW(dbm) * 50) * 1e6 };
  }

  // ---- 链路预算（视距传播）
  function fspl(km, mhz) { return 20 * Math.log10(km) + 20 * Math.log10(mhz) + 32.45; }
  function linkBudget(o) {
    var pdbm = wToDbm(o.p), eirp = pdbm - (o.lt || 0) + (o.gt || 0), loss = fspl(o.d, o.f);
    var rx = eirp - loss + (o.gr || 0) - (o.lr || 0);
    return { pdbm: pdbm, eirp: eirp, erp: eirp - 2.15, fspl: loss, rx: rx, margin: o.sens == null ? null : rx - o.sens, s: sMeter(rx, o.f < 30) };
  }
  // 视距：光学 3.57·(√h₁+√h₂)，考虑大气折射（等效地球半径 4/3）的无线电视距 4.12·(√h₁+√h₂)，单位 km
  function horizon(h1, h2) {
    var s = Math.sqrt(h1) + Math.sqrt(h2);
    return { optical: 3.57 * s, radio: 4.12 * s };
  }

  // ---- 短波传播粗估（0 差、1 一般、2 好）
  function bandCond(sfi, k, band, night) {
    if (sfi == null) return null;
    var lv;
    if (band === 'low') lv = night ? 2 : 1;
    else if (band === 'mid') lv = night ? (sfi >= 120 ? 1 : 0) : (sfi >= 80 ? 2 : 1);
    else if (band === 'high') lv = night ? (sfi >= 180 ? 1 : 0) : (sfi >= 120 ? 2 : sfi >= 90 ? 1 : 0);
    else lv = night ? 0 : (sfi >= 150 ? 2 : sfi >= 110 ? 1 : 0);
    if (k != null && k >= 5) lv = Math.max(0, lv - 2); else if (k != null && k >= 4) lv = Math.max(0, lv - 1);
    return lv;
  }


  // ================================================================== 月亮与 EME（月面反射）
  // 月历：低精度解析公式（平均轨道根数 + 主要摄动项），方位误差约 0.2°、距离误差约数百公里，足够指天线和估算 EME 条件。
  var ER = 6378.14;              // 地球赤道半径 km
  var MOON_R = 1737.4;           // 月球半径 km
  var C_KMS = 299792.458;
  function norm360(x) { x %= 360; return x < 0 ? x + 360 : x; }
  function jd(date) { return date.getTime() / 864e5 + 2440587.5; }
  function gmst(date) { return norm360(280.46061837 + 360.98564736629 * (jd(date) - 2451545)); }
  // 太阳的地心赤道坐标（度）
  function sunRaDec(date) {
    var n = jd(date) - 2451545, L = norm360(280.460 + 0.9856474 * n), g = rad(norm360(357.528 + 0.9856003 * n));
    var lam = rad(L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)), eps = rad(23.439 - 0.0000004 * n);
    return { ra: norm360(deg(Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)))), dec: deg(Math.asin(Math.sin(eps) * Math.sin(lam))) };
  }
  // 月亮的地心位置：黄经、黄纬（度）、距离（km）、赤道直角坐标（地球半径为单位）
  function moonGeo(date) {
    var d = jd(date) - 2451543.5, r2 = Math.PI / 180;
    var N = norm360(125.1228 - 0.0529538083 * d), i = 5.1454, w = norm360(318.0634 + 0.1643573223 * d);
    var a = 60.2666, e = 0.0549, M = norm360(115.3654 + 13.0649929509 * d);
    var ws = norm360(282.9404 + 4.70935e-5 * d), Ms = norm360(356.0470 + 0.9856002585 * d);
    var E = M + deg(e * Math.sin(M * r2) * (1 + e * Math.cos(M * r2)));
    for (var k = 0; k < 8; k++) E = E - (E - deg(e * Math.sin(E * r2)) - M) / (1 - e * Math.cos(E * r2));
    var xv = a * (Math.cos(E * r2) - e), yv = a * Math.sqrt(1 - e * e) * Math.sin(E * r2);
    var v = deg(Math.atan2(yv, xv)), r = Math.sqrt(xv * xv + yv * yv);
    var vw = (v + w) * r2, Nr = N * r2, ir = i * r2;
    var xh = r * (Math.cos(Nr) * Math.cos(vw) - Math.sin(Nr) * Math.sin(vw) * Math.cos(ir));
    var yh = r * (Math.sin(Nr) * Math.cos(vw) + Math.cos(Nr) * Math.sin(vw) * Math.cos(ir));
    var zh = r * Math.sin(vw) * Math.sin(ir);
    var lon = deg(Math.atan2(yh, xh)), lat = deg(Math.atan2(zh, Math.sqrt(xh * xh + yh * yh)));
    // 主要摄动项
    var Ls = norm360(ws + Ms), Lm = norm360(N + w + M), D = norm360(Lm - Ls), F = norm360(Lm - N);
    var s = function (x) { return Math.sin(x * r2); }, c = function (x) { return Math.cos(x * r2); };
    lon += -1.274 * s(M - 2 * D) + 0.658 * s(2 * D) - 0.186 * s(Ms) - 0.059 * s(2 * M - 2 * D) - 0.057 * s(M - 2 * D + Ms) +
      0.053 * s(M + 2 * D) + 0.046 * s(2 * D - Ms) + 0.041 * s(M - Ms) - 0.035 * s(D) - 0.031 * s(M + Ms) - 0.015 * s(2 * F - 2 * D) + 0.011 * s(M - 4 * D);
    lat += -0.173 * s(F - 2 * D) - 0.055 * s(M - F - 2 * D) - 0.046 * s(M + F - 2 * D) + 0.033 * s(F + 2 * D) + 0.017 * s(2 * M + F);
    r += -0.58 * c(M - 2 * D) - 0.46 * c(2 * D);
    var eps = (23.4393 - 3.563e-7 * d) * r2, lo = lon * r2, la = lat * r2;
    var x = r * Math.cos(lo) * Math.cos(la), y = r * Math.sin(lo) * Math.cos(la), z = r * Math.sin(la);
    var ye = y * Math.cos(eps) - z * Math.sin(eps), ze = y * Math.sin(eps) + z * Math.cos(eps);
    return { lon: norm360(lon), lat: lat, km: r * ER, x: x, y: ye, z: ze,
      ra: norm360(deg(Math.atan2(ye, x))), dec: deg(Math.atan2(ze, Math.sqrt(x * x + ye * ye))) };
  }
  // 某地看月亮：方位（正北为 0，顺时针）、仰角（度）、站心距离（km），已含视差修正
  function moonTopo(date, lat, lon) {
    var g = moonGeo(date), lst = rad(gmst(date) + lon), ph = rad(lat);
    var ox = Math.cos(ph) * Math.cos(lst), oy = Math.cos(ph) * Math.sin(lst), oz = Math.sin(ph);   // 测站（地球半径为单位）
    var x = g.x - ox, y = g.y - oy, z = g.z - oz, rr = Math.sqrt(x * x + y * y + z * z);
    var ra = Math.atan2(y, x), dec = Math.asin(z / rr), H = lst - ra;
    var el = Math.asin(Math.sin(ph) * Math.sin(dec) + Math.cos(ph) * Math.cos(dec) * Math.cos(H));
    var az = Math.atan2(-Math.sin(H) * Math.cos(dec), Math.cos(ph) * Math.sin(dec) - Math.sin(ph) * Math.cos(dec) * Math.cos(H));
    return { az: norm360(deg(az)), el: deg(el), km: rr * ER, ra: norm360(deg(ra)), dec: deg(dec), geo: g };
  }
  // 两个方向的夹角（度）
  function angSep(ra1, dec1, ra2, dec2) {
    var a = rad(ra1), b = rad(dec1), c2 = rad(ra2), d = rad(dec2);
    return deg(Math.acos(Math.max(-1, Math.min(1, Math.sin(b) * Math.sin(d) + Math.cos(b) * Math.cos(d) * Math.cos(a - c2)))));
  }
  // 赤道坐标 → 银道坐标（J2000），用于估计月亮背后的银河噪声
  function galactic(ra, dec) {
    var a = rad(ra), d = rad(dec), aG = rad(192.85948), dG = rad(27.12825), lN = rad(122.93192);
    var sb = Math.sin(d) * Math.sin(dG) + Math.cos(d) * Math.cos(dG) * Math.cos(a - aG);
    var y = Math.cos(d) * Math.sin(a - aG), x = Math.sin(d) * Math.cos(dG) - Math.cos(d) * Math.sin(dG) * Math.cos(a - aG);
    return { l: norm360(deg(lN - Math.atan2(y, x))), b: deg(Math.asin(sb)) };
  }
  // 月亮背后的天空噪声温度粗估（K）：在 144 MHz 按银河纬度和离银心的远近估算，其他频率按 f^-2.55 缩放
  function skyTemp(ra, dec, mhz) {
    var g = galactic(ra, dec), l = g.l > 180 ? g.l - 360 : g.l;
    var gc = deg(Math.acos(Math.cos(rad(g.b)) * Math.cos(rad(l))));   // 离银心的角距
    var t144 = 180 + 1200 * Math.exp(-Math.pow(g.b / 10, 2)) * (0.4 + 2.6 * Math.exp(-Math.pow(gc / 35, 2)));
    return { k: t144 * Math.pow((mhz || 144) / 144, -2.55), b: g.b, l: g.l, center: gc };
  }
  // EME 往返路径损耗（dB），雷达方程：L = 10·lg[(4π)³·R1²·R2² / (λ²·σ)]，σ = 0.065·π·r²（月面平均反射率）
  function emePathLoss(mhz, km1, km2) {
    var lam = C_KMS * 1000 / (mhz * 1e6), R1 = km1 * 1000, R2 = (km2 || km1) * 1000, sig = 0.065 * Math.PI * Math.pow(MOON_R * 1000, 2);
    return 10 * Math.log10(Math.pow(4 * Math.PI, 3) * R1 * R1 * R2 * R2 / (lam * lam * sig));
  }
  // 某一时刻的 EME 条件。a、b 为双方 {lat, lon}；b 可省略（只看自己的回波）
  function emeState(date, mhz, a, b) {
    var dt = 30, t2 = new Date(date.getTime() + dt * 1000);
    var ma = moonTopo(date, a.lat, a.lon), ma2 = moonTopo(t2, a.lat, a.lon);
    var rdA = (ma2.km - ma.km) / dt;                       // 距离变化率 km/s（正为远离）
    var out = { a: ma, rateA: rdA, dist: ma.geo.km };
    out.echoDoppler = -2 * mhz * 1e6 * rdA / C_KMS;      // 自己的回波多普勒（Hz）
    if (b) {
      var mb = moonTopo(date, b.lat, b.lon), mb2 = moonTopo(t2, b.lat, b.lon), rdB = (mb2.km - mb.km) / dt;
      out.b = mb; out.rateB = rdB;
      out.doppler = -mhz * 1e6 * (rdA + rdB) / C_KMS;    // 对方发、本台收（或反之）的多普勒（Hz）
      out.loss = emePathLoss(mhz, ma.km, mb.km);
    } else out.loss = emePathLoss(mhz, ma.km, ma.km);
    var sun = sunRaDec(date);
    out.sunSep = angSep(ma.geo.ra, ma.geo.dec, sun.ra, sun.dec);   // 日月角距：小于约 15° 时太阳噪声大
    out.sky = skyTemp(ma.geo.ra, ma.geo.dec, mhz);
    out.perigeeDb = 40 * Math.log10(ma.geo.km / 356400);          // 比最好的近地点多出的损耗（dB）
    // 劣化：路径损耗相对近地点的增加 + 天空噪声相对最冷天区（144 MHz 约 200 K）的增加（以 100 K 系统温度粗算）
    var tCold = 200 * Math.pow(mhz / 144, -2.55), tSys = 100;
    out.degrade = out.perigeeDb + 10 * Math.log10((tSys + out.sky.k) / (tSys + tCold));
    return out;
  }
  // 未来若干小时里，双方都能看到月亮（仰角不低于 minEl）的时段
  function moonWindows(start, hours, a, b, minEl, stepMin) {
    var step = (stepMin || 5) * 60000, out = [], cur = null;
    for (var t = start.getTime(); t <= start.getTime() + hours * 3600000; t += step) {
      var d = new Date(t), ea = moonTopo(d, a.lat, a.lon).el, eb = b ? moonTopo(d, b.lat, b.lon).el : ea, ok = ea >= minEl && eb >= minEl;
      if (ok) {
        if (!cur) cur = { start: d, end: d, best: d, bestEl: Math.min(ea, eb) };
        cur.end = d;
        if (Math.min(ea, eb) > cur.bestEl) { cur.bestEl = Math.min(ea, eb); cur.best = d; }
      } else if (cur) { out.push(cur); cur = null; }
    }
    if (cur) out.push(cur);
    return out;
  }

  // ---------------------------------------------------------------- NCDXF / IARU 国际信标
  // 18 个信标在 14.100、18.110、21.150、24.930、28.200 MHz 轮流发射：每个时隙 10 秒，3 分钟一轮，
  // 每轮从 UTC 整 3 分钟开始；同一个信标在下一个波段晚 10 秒出现。每次发射：22 WPM 的呼号，
  // 然后 4 个 1 秒的长划，功率依次 100 W、10 W、1 W、0.1 W。位置为 4 位网格（大致位置）。
  var BEACONS = [
    ['4U1UN', _('联合国总部（纽约）'), 'FN30'], ['VE8AT', _('加拿大 努纳武特'), 'EQ79'], ['W6WX', _('美国 加利福尼亚'), 'CM97'],
    ['KH6RS', _('美国 夏威夷'), 'BL10'], ['ZL6B', '新西兰', 'RE78'], ['VK6RBP', _('澳大利亚 西澳'), 'OF87'],
    ['JA2IGY', _('日本 三重'), 'PM84'], ['RR9O', _('俄罗斯 新西伯利亚'), 'NO14'], ['VR2B', '中国香港', 'OL72'],
    ['4S7B', '斯里兰卡', 'NJ06'], ['ZS6DN', '南非', 'KG44'], ['5Z4B', '肯尼亚', 'KI88'],
    ['4X6TU', '以色列', 'KM72'], ['OH2B', '芬兰', 'KP20'], ['CS3B', _('葡萄牙 马德拉'), 'IM12'],
    ['LU4AA', '阿根廷', 'GF05'], ['OA4B', '秘鲁', 'FH17'], ['YV5B', '委内瑞拉', 'FJ69']
  ].map(function (b, i) { return { call: b[0], place: b[1], grid: b[2], idx: i }; });
  var BEACON_BANDS = [[14.100, '20m'], [18.110, '17m'], [21.150, '15m'], [24.930, '12m'], [28.200, '10m']].map(function (b, i) { return { mhz: b[0], band: b[1], idx: i }; });
  // 某个时刻：一轮里的第几个时隙、时隙里过了几秒
  function beaconSlot(date) {
    var s = Math.floor(date.getTime() / 1000) % 180;   // 每 3 分钟（UTC 整除）一轮
    return { slot: Math.floor(s / 10), sec: s % 10 };
  }
  // 某个时刻每个波段正在发的信标
  function beaconsNow(date) {
    var sl = beaconSlot(date);
    return BEACON_BANDS.map(function (b) { return { band: b, beacon: BEACONS[((sl.slot - b.idx) % 18 + 18) % 18], sec: sl.sec }; });
  }
  // 某个信标下一次在某个波段发射的开始时刻（正在发就返回本次的开始）
  function beaconNext(call, bandIdx, date) {
    var b = beaconByCall(call); if (!b) return null;
    var t = Math.floor(date.getTime() / 1000), cycle = t - t % 180, start = cycle + ((b.idx + bandIdx) % 18) * 10;
    if (start + 10 <= t) start += 180;
    return new Date(start * 1000);
  }
  // 按呼号找信标（允许带 /B 之类后缀）
  function beaconByCall(call) {
    var c = String(call || '').toUpperCase().replace(/\/B$|\/BCN$/, '');
    for (var i = 0; i < BEACONS.length; i++) if (BEACONS[i].call === c) return BEACONS[i];
    return null;
  }
  // 频率是不是某个信标频点（±1.5 kHz）
  function beaconBand(mhz) {
    var f = parseFloat(mhz);
    for (var i = 0; i < BEACON_BANDS.length; i++) if (Math.abs(f - BEACON_BANDS[i].mhz) <= 0.0015) return BEACON_BANDS[i];
    return null;
  }

  root.QSOCalc = {
    latLonToGrid: latLonToGrid, gridBox: gridBox, pathInfo: pathInfo, compass: compass,
    wavelength: wavelength, antenna: antenna,
    swrToGamma: swrToGamma, rlToGamma: rlToGamma, reflToGamma: reflToGamma, fromGamma: fromGamma, swrFromPower: swrFromPower,
    wToDbm: wToDbm, dbmToW: dbmToW, dbiToDbd: dbiToDbd, dbdToDbi: dbdToDbi,
    CABLES: CABLES, cableLoss: cableLoss, trim: trim, sMeter: sMeter, fspl: fspl, linkBudget: linkBudget, horizon: horizon, bandCond: bandCond,
    BEACONS: BEACONS, BEACON_BANDS: BEACON_BANDS, beaconSlot: beaconSlot, beaconsNow: beaconsNow, beaconNext: beaconNext, beaconByCall: beaconByCall, beaconBand: beaconBand,
    gmst: gmst, moonGeo: moonGeo, moonTopo: moonTopo, sunRaDec: sunRaDec, angSep: angSep, galactic: galactic, skyTemp: skyTemp, emePathLoss: emePathLoss, emeState: emeState, moonWindows: moonWindows
  };
}, typeof window !== 'undefined' ? window : globalThis);
