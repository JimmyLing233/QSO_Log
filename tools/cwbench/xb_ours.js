// 同题对比：用我们的解码器解一个目录下的 WAV（16 位 PCM 或 32 位浮点），输出与 xbench dec 同格式
// node xb_ours.js DIR OUT.tsv MODE   MODE = auto | fixed | fix（auto + 智能校正）
if (process.env.NO_OTSU) globalThis.QSODSP_NO_OTSU = 1;
const fs = require('fs'), path = require('path');
const DSPF = process.env.DSP || path.join(__dirname, '..', '..', 'app', 'static', 'dsp.js');
require(DSPF); require(path.join(__dirname, '..', '..', 'app', 'static', 'cwfix.js'));
const D = globalThis.QSODSP, F = globalThis.QSOCWFix, RATE = 8000;
const [dir, out, mode] = process.argv.slice(2);

function readWav(f) {
  const b = fs.readFileSync(f); let p = 12, fmt = null, data = null;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4), n = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(p + 8), ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') data = b.subarray(p + 8, p + 8 + n);
    p += 8 + n + (n & 1);
  }
  const bps = fmt.bits / 8, n = Math.floor(data.length / bps / fmt.ch), x = new Float32Array(n);
  for (let i = 0; i < n; i++) { const o = i * fmt.ch * bps; x[i] = fmt.tag === 3 ? data.readFloatLE(o) : fmt.bits === 16 ? data.readInt16LE(o) / 32768 : data.readInt32LE(o) / 2147483648; }
  return { sr: fmt.sr, x };
}
function resample(x, from) {   // 线性插值 + 先做简单低通（只在不是 8 kHz 时用）
  if (from === RATE) return x;
  const r = from / RATE, y = new Float32Array(Math.floor(x.length / r)), k = Math.max(1, Math.round(r));
  for (let i = 0; i < y.length; i++) { const t = i * r, j = Math.floor(t); let s = 0; for (let q = 0; q < k; q++) s += x[Math.min(x.length - 1, j + q)] || 0; y[i] = s / k; }
  return y;
}
const man = {};
const mf = path.join(dir, 'manifest.tsv');
if (fs.existsSync(mf)) fs.readFileSync(mf, 'utf8').split('\n').slice(1).filter(Boolean).forEach(l => { const f = l.split('\t'); man[f[0]] = { freq: +f[3] }; });

const names = fs.readdirSync(dir).filter(n => n.endsWith('.wav')).sort();
let s = '';
for (const name of names) {
  const w = readWav(path.join(dir, name)), x = resample(w.x, w.sr);
  const hz = mode === 'fixed' && man[name] && man[name].freq > 0 ? man[name].freq : undefined;
  let raw = ''; const words = []; const fx = mode === 'fix' ? new F.Fixer({ calls: [] }) : null;
  const opts = { noNotchX: 0, hz: hz, track: process.env.TRACK != null ? +process.env.TRACK : undefined, onChar: c => { raw += c; }, onRewrite: t => { raw = t; } };
  if (fx) opts.onWord = pk => { const r = fx.word(pk); for (let k = 0; k < (r.mergePrev || 0) && words.length; k++) words.pop(); words.push(r); };
  const t0 = process.hrtime.bigint();
  const d = new D.CWDecoder(RATE, opts);
  for (let i = 0; i < x.length; i += 512) d.push(x.subarray(i, i + 512));
  d.finish();
  const rt = Number(process.hrtime.bigint() - t0) / 1e9 / (x.length / RATE);
  let txt = fx ? words.map(w => w.out).join(' ') : raw;
  txt = txt.replace(/\s+/g, ' ').trim();
  const st = d.status ? d.status() : {};
  s += `${name}\t${rt.toFixed(4)}\t${(st.hz || hz || 0).toFixed ? (st.hz || hz || 0).toFixed(1) : st.hz}:${txt.replace(/\|/g, ' ')}\n`;
}
fs.writeFileSync(out, s);
console.log('wrote', names.length, out);
