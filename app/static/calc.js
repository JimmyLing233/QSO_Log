/* QSO Log 计算工具用到的公式：网格、距离方位、天线尺寸、驻波、功率单位、馈线损耗、S 表、链路预算、视距。
 * 纯函数，不依赖页面；浏览器里是 window.QSOCalc，tests/test_calc.js 用它核对数值。 */
(function (root) {
  'use strict';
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
    var dirs = ['北', '北偏东', '东北', '东偏北', '东', '东偏南', '东南', '南偏东', '南', '南偏西', '西南', '西偏南', '西', '西偏北', '西北', '北偏西'];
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
      coaxQuarter: lam / 4 * vf, coaxHalf: lam / 2 * vf
    };
  }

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
  var CABLES = [
    { n: 'RG-58 / SYV-50-3', a: 1.25, b: 0.0083 }, { n: 'RG-8X / SYV-50-5', a: 0.85, b: 0.0060 },
    { n: 'RG-213 / SYV-50-7', a: 0.58, b: 0.0042 }, { n: 'LMR-400 / 50-7 发泡', a: 0.39, b: 0.0012 }, { n: '1/2 英寸馈管', a: 0.22, b: 0.0010 }
  ];
  function cableLoss(c, len, f, pin) {
    var per = c.a * Math.sqrt(f) + c.b * f, loss = per * len / 100;
    return { per100: per, loss: loss, lostPct: (1 - Math.pow(10, -loss / 10)) * 100, out: pin ? pin * Math.pow(10, -loss / 10) : null };
  }

  // ---- S 表：短波 S9 = −73 dBm（50 µV / 50 Ω），超短波 S9 = −93 dBm，每级 6 dB
  function sMeter(dbm, hf) {
    var s9 = hf ? -73 : -93, s = 9 + (dbm - s9) / 6;
    var text = s > 9 ? 'S9 + ' + Math.round(dbm - s9) + ' dB' : s < 0 ? '低于 S0' : 'S' + (Math.round(Math.max(0, s) * 10) / 10).toFixed(1);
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

  root.QSOCalc = {
    latLonToGrid: latLonToGrid, gridBox: gridBox, pathInfo: pathInfo, compass: compass,
    wavelength: wavelength, antenna: antenna,
    swrToGamma: swrToGamma, rlToGamma: rlToGamma, reflToGamma: reflToGamma, fromGamma: fromGamma, swrFromPower: swrFromPower,
    wToDbm: wToDbm, dbmToW: dbmToW, dbiToDbd: dbiToDbd, dbdToDbi: dbdToDbi,
    CABLES: CABLES, cableLoss: cableLoss, sMeter: sMeter, fspl: fspl, linkBudget: linkBudget, horizon: horizon, bandCond: bandCond
  };
})(typeof window !== 'undefined' ? window : globalThis);
