// 第 3 步上限实验：整段 HSMM（离线、整文件一次解）vs 现在的硬判决，同一条包络
// node xb_hsmm.js DIR auto|fixed [OUT.tsv]
// 包络：解码器内部每毫秒的包络 e（按解码器时间戳记，回放时覆盖成最新的）。
// 帧似然：帧长 = 点长 / 8，对数包络两类高斯 EM（不用真值），对数似然比截到 ±6。
// 状态：摩尔斯前缀树节点 × {刚结束间隔, 刚结束点划}；点、划、字内间隔、字间隔按对数正态时长打分；
// 词间隔（≥ 4.5 点长、任意长，输出空格）和根节点的空闲自环吸收长静音
if (process.env.NO_OTSU) globalThis.QSODSP_NO_OTSU = 1;
const fs = require('fs'), path = require('path');
require(process.env.DSP || path.join(__dirname, '..', '..', 'app', 'static', 'dsp.js'));
const D = globalThis.QSODSP;
const [dir, mode, outF] = process.argv.slice(2);
const norm = s => s.toUpperCase().replace(/<([A-Z]+)>/g, ' $1 ').replace(/\s+/g, ' ').trim();
function lev(a, b) { const m = a.length, n = b.length; let p = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }

// 摩尔斯前缀树
const REV = {}; for (const [c, code] of Object.entries(D.MORSE)) if (/^[A-Z0-9\/?=.,]$/.test(c)) REV[code] = c;
const kid = [[-1, -1]], chr = [null];
for (const code of Object.keys(REV)) { let n = 0; for (const b of code) { const k = b === '.' ? 0 : 1; if (kid[n][k] < 0) { kid[n][k] = kid.length; kid.push([-1, -1]); chr.push(null); } n = kid[n][k]; } chr[n] = REV[code]; }
const NN = kid.length;

function em2(x) {   // 两类一维高斯 EM
  const s = Array.from(x).sort((a, b) => a - b), q = p => s[Math.floor(p * (s.length - 1))];
  let m0 = q(0.3), m1 = q(0.95), v0 = 0.25, v1 = 0.25, w1 = 0.2;
  for (let it = 0; it < 30; it++) {
    let a0 = 0, a1 = 0, s0 = 0, s1 = 0, q0 = 0, q1 = 0;
    for (const v of x) {
      const l0 = (1 - w1) * Math.exp(-((v - m0) ** 2) / (2 * v0)) / Math.sqrt(v0), l1 = w1 * Math.exp(-((v - m1) ** 2) / (2 * v1)) / Math.sqrt(v1), r = l1 / (l0 + l1 + 1e-300);
      a1 += r; a0 += 1 - r; s1 += r * v; s0 += (1 - r) * v; q1 += r * v * v; q0 += (1 - r) * v * v;
    }
    m0 = s0 / a0; m1 = s1 / a1; v0 = Math.max(0.01, q0 / a0 - m0 * m0); v1 = Math.max(0.01, q1 / a1 - m1 * m1); w1 = a1 / (a0 + a1);
  }
  return { m0, m1, v0, v1, w1 };
}

function hsmm(llr, prm, insP) {
  const T = llr.length, C = new Float64Array(T + 1);
  for (let i = 0; i < T; i++) C[i + 1] = C[i] + llr[i];
  const S2 = 2 * 0.3 * 0.3, dur = (L, m) => { const r = Math.log(L / m); return -r * r / S2; };
  const u = prm.dit, dah = prm.dah, ig = prm.ig, cg = prm.cg, wg = prm.wg, wMin = Math.max(Math.round(Math.max(1.6 * cg, (cg + wg) / 2 * 0.8)), Math.round(2.5 * u));
  const maxM = Math.ceil(Math.max(5 * u, dah * 1.7)), maxG = Math.ceil(Math.max(5 * u, cg * 1.6, wMin + 1)), W = NN * 2, NEG = -1e18;
  const best = new Float64Array((T + 1) * W).fill(NEG), bp = new Int32Array((T + 1) * W), bs = new Int32Array((T + 1) * W), bk = new Int8Array((T + 1) * W);
  const IDLE = -0.05;   // 空闲每帧的小代价（不然一切都被当成空闲）
  best[0] = 0; bp[0] = -1;
  const relax = (to, sc, t, st, kind) => { if (sc > best[to]) { best[to] = sc; bp[to] = t; bs[to] = st; bk[to] = kind; } };
  for (let t = 0; t < T; t++) {
    const base = t * W;
    // 根节点空闲自环（发报前后、停顿）
    if (best[base] > NEG / 2) relax((t + 1) * W, best[base] - llr[t] + IDLE, t, 0, 3);
    for (let st = 0; st < W; st++) {
      const b0 = best[base + st]; if (b0 <= NEG / 2) continue;
      const node = st >> 1;
      if ((st & 1) === 0) {
        for (let bit = 0; bit < 2; bit++) {
          const nx = kid[node][bit]; if (nx < 0) continue; const mu = bit ? dah : u;
          for (let L = Math.max(1, Math.floor(mu * 0.35)); L <= Math.min(maxM, T - t); L++) relax((t + L) * W + nx * 2 + 1, b0 + C[t + L] - C[t] + dur(L, mu), t, st, 0);
        }
      } else {
        for (let L = Math.max(1, Math.floor(ig * 0.35)); L <= Math.min(maxG, T - t); L++) {
          const g = -(C[t + L] - C[t]);
          relax((t + L) * W + node * 2, b0 + g + dur(L, ig), t, st, 0);
          if (chr[node]) {
            relax((t + L) * W, b0 + g + dur(L, cg) - insP, t, st, 1);
            if (L >= wMin) relax((t + L) * W, b0 + g + dur(Math.min(L, wg), wg) - insP, t, st, 2);
          }
        }
      }
    }
  }
  // 结尾：在根节点（字结束）或刚结束一个完整字的点划之后，余下当静音
  let bsc = NEG, bst = 0, btt = T;
  for (let t = 0; t <= T; t++) {
    const tail = -(C[T] - C[t]);
    if (best[t * W] > NEG / 2 && best[t * W] + tail > bsc) { bsc = best[t * W] + tail; bst = 0; btt = t; }
    for (let n = 1; n < NN; n++) if (chr[n]) { const v = best[t * W + n * 2 + 1]; if (v > NEG / 2 && v + tail > bsc) { bsc = v + tail; bst = n * 2 + 1; btt = t; } }
  }
  const out = [], seg = { dit: [], dah: [], ig: [], cg: [], wg: [] }; if (bst) out.push(chr[bst >> 1]);
  let t = btt, st = bst;
  while (t > 0) {
    const k = t * W + st, pt = bp[k], ps = bs[k], kind = bk[k];
    if (pt < 0) break;
    const L = t - pt;
    if ((ps & 1) === 0 && (st & 1) === 1 && kind === 0) seg[kid[ps >> 1][1] === (st >> 1) ? 'dah' : 'dit'].push(L);
    else if ((ps & 1) === 1 && kind === 0) seg.ig.push(L);
    if (kind === 1) { out.push(chr[ps >> 1]); seg.cg.push(L); }
    if (kind === 2) { out.push(' '); out.push(chr[ps >> 1]); seg.wg.push(L); }
    t = pt; st = ps;
  }
  return { text: out.reverse().join('').replace(/\s+/g, ' ').trim(), score: bsc, seg };
}

const man = fs.readFileSync(path.join(dir, 'manifest.tsv'), 'utf8').split('\n').slice(1).filter(Boolean).map(l => { const f = l.split('\t'); return { file: f[0], group: f[1], cond: f[2], freq: +f[3], text: f[6] || '' }; });
const lines = [];
const P = D.CWDecoder.prototype, otick = P.tick;
for (const e of man) {
  if (!e.text) continue;
  const b = fs.readFileSync(path.join(dir, e.file)); const n = (b.length - 44) / 2, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(44 + i * 2) / 32768;
  let o = '', t0 = null, t1 = null; const env = new Float32Array(Math.ceil(n / 8) + 2000);
  P.tick = function (ev, ref) { const r = otick.call(this, ev, ref); if (!this.prime) { const k = Math.round(this.tms); if (k >= 0 && k < env.length) env[k] = ev; } return r; };
  const d = new D.CWDecoder(8000, Object.assign({ onChar: c => { o += c; if (/\S/.test(c)) { if (t0 == null) t0 = d.tms; t1 = d.tms; } }, onRewrite: t => o = t }, mode === 'fixed' ? { hz: e.freq } : {}));
  for (let i = 0; i < n; i += 800) d.push(x.subarray(i, i + 800));
  d.finish(); P.tick = otick;
  const dit = d.dit || 60, step = Math.max(2, Math.round(dit / 8));
  // 只解硬判决出字的区段（第一个字前 1 秒到最后一个字后 1 秒）：集成时也只在锁定后跑
  const ms0 = t0 == null ? 0 : Math.max(0, t0 - 1000 - 8 * dit), ms1 = t1 == null ? n / 8 : Math.min(n / 8, t1 + 1000);
  const T = Math.max(1, Math.floor((ms1 - ms0) / step)), fr = new Float32Array(T);
  for (let i = 0; i < T; i++) { let s = 0; for (let j = 0; j < step; j++) s += env[Math.round(ms0) + i * step + j]; fr[i] = s > 0 ? Math.log(s / step) : NaN; }   // 没记到包络的帧：缺失
  const g = em2(fr.filter(v => v === v)), llr = new Float32Array(T);
  for (let i = 0; i < T; i++) { const v = fr[i]; if (v !== v) { llr[i] = 0; continue; } const a = -((v - g.m1) ** 2) / (2 * g.v1) - 0.5 * Math.log(g.v1), c = -((v - g.m0) ** 2) / (2 * g.v0) - 0.5 * Math.log(g.v0); llr[i] = Math.max(-6, Math.min(6, a - c)); }
  const cgU = d.cgap ? Math.max(2.2, Math.min(6, d.cgap / dit)) : 3, INS = +(process.env.INS || 3);
  let h = null;
  const P0 = u => ({ dit: u, dah: 3 * u, ig: u, cg: cgU * u, wg: 7 * u });
  if (g.m1 - g.m0 >= 1.0 && g.w1 > 0.05 && g.w1 < 0.7) {
    for (const k of [0.7, 0.85, 1, 1.2, 1.4]) { const r = hsmm(llr, P0(k * dit / step), INS); if (!h || r.score > h.score) { h = r; h.u = k * dit / step; } }
    // Viterbi 重估：按上一遍路径上五种时长的中位数重解（Farnsworth、回声拉长点划、各人的间隔习惯）
    for (let it = 0; it < +(process.env.REEST || 2); it++) {
      const med = (a, d) => { if (a.length < 3) return d; const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; }, sg = h.seg, u = med(sg.dit, h.u);
      const prm = { dit: u, dah: Math.max(2 * u, med(sg.dah, 3 * u)), ig: Math.max(0.4 * u, med(sg.ig, u)), cg: Math.max(1.8 * u, med(sg.cg, cgU * u)), wg: 0 };
      prm.wg = Math.max(prm.cg * 1.8, med(sg.wg, 7 * u));
      const r = hsmm(llr, prm, INS); r.u = u; h = r;
    }
  }
  h = h ? h.text : norm(o);   // 两类分不开：退回硬判决
  const want = norm(e.text), ch = Math.min(1, lev(norm(o), want) / want.length), cm = Math.min(1, lev(norm(h), want) / want.length);
  lines.push([e.file, e.group + '/' + e.cond, ch.toFixed(4), cm.toFixed(4), norm(o), h].join('\t'));
  process.stderr.write('.');
}
if (outF) fs.writeFileSync(outF, lines.join('\n') + '\n');
const G = {}; for (const l of lines) { const f = l.split('\t'), k = f[1].split('/')[0]; (G[k] = G[k] || []).push([+f[2], +f[3]]); }
console.log('\n场景'.padEnd(20) + '段数  硬判决CER  HSMM CER');
let all = [];
for (const [k, a] of Object.entries(G)) { all = all.concat(a); console.log(k.padEnd(18) + String(a.length).padStart(4) + (100 * a.reduce((s, r) => s + r[0], 0) / a.length).toFixed(1).padStart(10) + (100 * a.reduce((s, r) => s + r[1], 0) / a.length).toFixed(1).padStart(10)); }
console.log('合计'.padEnd(18) + String(all.length).padStart(4) + (100 * all.reduce((s, r) => s + r[0], 0) / all.length).toFixed(1).padStart(10) + (100 * all.reduce((s, r) => s + r[1], 0) / all.length).toFixed(1).padStart(10));
