'use strict';
const assert = require('node:assert/strict');
const {review, threshold} = require('../app/static/cwreview.js');
const D = globalThis.QSODSP;
function decode(engine, samples, dual) {
  let text = '';
  const d = new engine.CWDecoder(8000, {onChar: c => text += c, onRewrite: t => text = t});
  for (let i = 0; i < samples.length; i += 512) {
    d.push(samples.subarray(i, i + 512));
    if (dual && i === 32768) review(samples.slice(0, i), 0, true);
  }
  d.finish();
  return text.trim();
}
let baseline = D;
if (process.env.CW_BASE) {
  require(process.env.CW_BASE);
  baseline = globalThis.QSODSP;
  globalThis.QSODSP = D;
}
const message = 'CQ TEST DE BG1UX K';
for (const [wpm, hz, eff] of [[12,550],[20,700],[30,900],[18,700,8],[25,650],[16,800]]) {
  const samples = D.encodeCW(message, {fs:8000, hz, wpm, eff, leadMs:600, tailMs:900}).samples;
  const saved = samples.slice();
  const primary = decode(baseline, samples, false);
  assert.equal(decode(D, samples, true), primary);
  assert.equal(primary.replace(/\s/g, ''), message.replace(/\s/g, ''));
  const r = review(samples);
  assert.deepEqual(samples, saved);
  assert.ok(r && r.score >= threshold(samples.length) && Math.abs(r.hz-hz)<5);
  if (!eff) assert.equal(r.text.replace(/\s/g,''), message.replace(/\s/g,''));
  console.log('PASS primary and review', wpm, hz, eff);
}
assert.equal(review(new Float32Array(48000)), null);
const carrier = Float32Array.from({length:48000}, (_,i)=> Math.sin(i*2*Math.PI*700/8000));
const result = review(carrier);
assert.ok(!result || result.score < threshold(carrier.length));
console.log('PASS silence and unkeyed carrier');
