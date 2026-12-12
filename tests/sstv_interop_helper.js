// test_sstv_interop.py 的辅助脚本：用 QSO Log 的编码器生成 WAV，或用 QSO Log 的解码器解第三方生成的 WAV。
//   node tests/sstv_interop_helper.js encode <目录> [ht]
//   node tests/sstv_interop_helper.js decode <目录> [ht]
'use strict';
const path = require('path'), fs = require('fs');
require(path.join(__dirname, '..', 'app', 'static', 'dsp.js'));
const D = globalThis.QSODSP;
const VIS = [60, 56, 76, 44, 40, 8, 12, 55, 113, 114, 115, 93, 99, 95, 98, 96, 97, 94];
const [, , cmd, dir, chan] = process.argv;
function pattern(w, h) {
  const d = new Uint8ClampedArray(w * h * 4), bars = [[255, 255, 255], [255, 255, 0], [0, 255, 255], [0, 255, 0], [255, 0, 255], [255, 0, 0], [0, 0, 255], [0, 0, 0]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4; let c;
    if (y < h / 3) c = bars[Math.floor(x / w * 8)];
    else if (y < 2 * h / 3) { const g = Math.round(x / (w - 1) * 255); c = [g, g, g]; }
    else c = [Math.round(x / w * 255), Math.round((y - 2 * h / 3) / (h / 3) * 255), 128];
    d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
  }
  return { width: w, height: h, data: d };
}
function writeWav(file, s, rate) {
  let peak = 0; for (const x of s) peak = Math.max(peak, Math.abs(x));
  const b = Buffer.alloc(44 + s.length * 2), k = 32767 / Math.max(1, peak);
  b.write('RIFF', 0); b.writeUInt32LE(36 + s.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(s.length * 2, 40);
  for (let i = 0; i < s.length; i++) b.writeInt16LE(Math.round(s[i] * k), 44 + i * 2);
  fs.writeFileSync(file, b);
}
function readWav(file) {
  const b = fs.readFileSync(file); let p = 12, rate = 0, ch = 1, bits = 16, data = null;
  while (p < b.length) { const id = b.toString('ascii', p, p + 4), sz = b.readUInt32LE(p + 4);
    if (id === 'fmt ') { ch = b.readUInt16LE(p + 10); rate = b.readUInt32LE(p + 12); bits = b.readUInt16LE(p + 22); }
    if (id === 'data') data = b.subarray(p + 8, p + 8 + sz); p += 8 + sz + (sz & 1); }
  const n = data.length / (bits / 8) / ch, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = bits === 16 ? data.readInt16LE(i * 2 * ch) / 32768 : data.readFloatLE(i * 4 * ch);
  return { s: out, rate };
}
if (cmd === 'encode') {
  for (const v of VIS) {
    const m = D.MODES[v], img = pattern(m.w, m.h), enc = D.encodeSSTV(img, v, { fs: 22050, voxMs: 500, cwId: 'DE BG1TST', level: 0.9 });
    writeWav(path.join(dir, 'ours_' + v + '.wav'), chan === 'ht' ? D.simulateRadio(enc.samples, enc.fs, {}) : enc.samples, enc.fs);
    fs.writeFileSync(path.join(dir, 'ours_' + v + '.rgba'), Buffer.from(img.data));
  }
} else if (cmd === 'decode') {
  const out = {};
  for (const v of VIS) {
    const file = path.join(dir, 'theirs_' + v + '.wav');
    if (!fs.existsSync(file)) continue;
    const w = readWav(file), m = D.MODES[v], src = pattern(m.w, m.h).data;
    const a = new D.Resampler(w.rate, 12000).process(chan === 'ht' ? D.simulateRadio(w.s, w.rate, {}) : w.s);
    let res = null, started = null;
    const dec = new D.SSTVDecoder(12000, { file: true, onStart: (mm, c) => { started = c; }, onDone: r => { res = res || r; } });
    for (let i = 0; i < a.length; i += 4096) dec.push(a.subarray(i, i + 4096));
    dec.finish();
    let err = 0, n = 0;
    if (res) for (let y = 4; y < Math.min(res.rows, m.h) - 2; y++) for (let x = 4; x < m.w - 4; x++) { const o = (y * m.w + x) * 4; for (let c = 0; c < 3; c++) { err += Math.abs(src[o + c] - res.data[o + c]); n++; } }
    out[v] = { name: m.name, vis: started === v, mae: n ? err / n : 999 };
  }
  process.stdout.write(JSON.stringify(out));
}
