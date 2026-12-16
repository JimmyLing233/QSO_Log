// 用真实录音当背景（接收机噪声起伏、别的台、电子设备声），叠加带精确标签的合成 CW。
// node xb_realbed.js OUTDIR dev|test
// dev：每段录音的前半；test：后半（两者时间上不重叠）
const fs = require('fs'), path = require('path');
require(path.join(__dirname, '..', '..', 'app', 'static', 'dsp.js'));
const D = globalThis.QSODSP, FS = 8000;
const [OUT, PART] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
function readWav(f) { const b = fs.readFileSync(f); const n = (b.length - 44) / 2, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(44 + i * 2) / 32768; return x; }
const BEDS = ['train1', 'train2'].map(n => { const w = path.join(__dirname, 'real', n + '.wav'); if (!fs.existsSync(w)) require('child_process').execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(__dirname, 'real', n + '.m4a'), '-ac', '1', '-ar', '8000', '-c:a', 'pcm_s16le', w]); return { n, x: readWav(w) }; });
// 原录音里已有的台（避开 ±50 Hz）
const BUSY = { train1: [680, 700, 800, 850, 1200], train2: [680, 700, 830] };
const TEXTS = ['CQ CQ DE BG1UX BG1UX K', 'BG1UX DE JA1XYZ UR 599 NAME TARO QTH TOKYO BK', 'R TNX FER CALL UR RST 579 HR NAME LI QTH BEIJING HW',
  'VK2DEF DE BG7IJK GM OM TNX RPRT 559 WX SUNNY', 'CQ TEST BY1PK BY1PK TEST', 'TU 73 ES GL DE BA4QRS SK', 'DL1MN DE BD8XYZ RIG IC7300 ANT DIPOLE PWR 100W', 'QRZ DE BH4ABC K'];
let sd = PART === 'test' ? 777 : 111; const r = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return (sd + 0.5) / 4294967296; };
// 某频率附近 ±250 Hz 的背景功率（用来按“500 Hz 带内信噪比”定 CW 电平）
function bandPow(x, hz) {   // 500 Hz 带内（中心 hz、±250 Hz）的背景功率：下变频 + 4 阶低通
  const a = 1 - Math.exp(-2 * Math.PI * 250 / FS), w = 2 * Math.PI * hz / FS; let r1 = 0, i1 = 0, r2 = 0, i2 = 0, r3 = 0, i3 = 0, r4 = 0, i4 = 0, p = 0;
  for (let i = 0; i < x.length; i++) { const re = x[i] * Math.cos(w * i), im = -x[i] * Math.sin(w * i); r1 += a * (re - r1); i1 += a * (im - i1); r2 += a * (r1 - r2); i2 += a * (i1 - i2); r3 += a * (r2 - r3); i3 += a * (i2 - i3); r4 += a * (r3 - r4); i4 += a * (i3 - i4); p += 4 * (r4 * r4 + i4 * i4); }
  return p / x.length;   // 实信号功率（复基带 ×4 还原两侧）
}
let man = 'file\tgroup\tcond\tfreq\twpm\tsecs\ttext\n', k = 0;
const FREQS = [560, 610, 760, 920, 980], SNRS = [6, 0, -4], FISTS = [['机器', { jitter: 0.02 }], ['手键', { jitter: 0.12 }]];
for (const bed of BEDS) {
  const half = Math.floor(bed.x.length / 2), lo = PART === 'test' ? half : 0, hi = PART === 'test' ? bed.x.length : half;
  for (const hz of FREQS) {
    if (BUSY[bed.n].some(b => Math.abs(b - hz) < 50)) continue;
    for (const snr of SNRS) for (const [fn, fo] of FISTS) {
      const text = TEXTS[k % TEXTS.length], wpm = 16 + Math.floor(r() * 14);
      const e = D.encodeCW(text, { fs: FS, wpm, hz, level: 1, jitter: fo.jitter, seed: 1000 + k, leadMs: 1500, tailMs: 2000 });
      const L = e.samples.length; if (L > hi - lo) continue;
      const at = lo + Math.floor(r() * (hi - lo - L)), seg = bed.x.subarray(at, at + L);
      // CW 键按下时的功率 = 背景带内功率 × 10^(snr/10) × 带宽换算（500 Hz 内），幅度 A：A²/2
      const pb = bandPow(seg, hz);
      const A = Math.sqrt(2 * pb * Math.pow(10, snr / 10)) / 1;
      const y = new Float32Array(L); for (let i = 0; i < L; i++) y[i] = seg[i] + e.samples[i] * A;
      let pk = 1e-9; for (const v of y) pk = Math.max(pk, Math.abs(v));
      const h = Buffer.alloc(44 + L * 2);
      h.write('RIFF', 0); h.writeUInt32LE(36 + L * 2, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(FS, 24); h.writeUInt32LE(FS * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(L * 2, 40);
      for (let i = 0; i < L; i++) h.writeInt16LE(Math.round(y[i] / pk * 30000), 44 + i * 2);
      const name = `${String(k).padStart(4, '0')}_${bed.n}_${hz}Hz_${snr}dB_${fn}.wav`;
      fs.writeFileSync(path.join(OUT, name), h);
      { const K = Buffer.alloc(Math.ceil(L / 8)); for (let m = 0; m < K.length; m++) { let mx = 0; for (let q = m * 8; q < Math.min(L, m * 8 + 8); q++) mx = Math.max(mx, Math.abs(e.samples[q])); K[m] = mx > 0.3 ? 1 : 0; } fs.writeFileSync(path.join(OUT, name.replace(/\.wav$/, '.key')), K); }
      man += `${name}\t真实背景_${bed.n}\t${snr}dB_${fn}\t${hz}\t${wpm}\t${(L / FS).toFixed(1)}\t${text}\n`;
      k++;
    }
  }
}
fs.writeFileSync(path.join(OUT, 'manifest.tsv'), man);
console.log('wrote', k);
