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
  assert.equal(r.text,message);
  assert.equal(r.characters.map(c=>c.value).join(''), message.replace(/ /g,''));
  assert.ok(r.characters.every(c=>c.matchScore>=0 && c.matchScore<=1 &&
    c.index>=0 && r.text[c.index]===c.value && c.endFrame>c.startFrame));
  assert.ok(Number.isFinite(r.sigmaHz) && Number.isFinite(r.sigmaWpm));
  if(eff) assert.ok(r.spacing>1.5);
  console.log('PASS primary and review', wpm, hz, eff);
}
assert.equal(review(new Float32Array(48000)), null);
const carrier = Float32Array.from({length:48000}, (_,i)=> Math.sin(i*2*Math.PI*700/8000));
const result = review(carrier);
assert.ok(!result || result.score < threshold(carrier.length));
console.log('PASS silence and unkeyed carrier');
const {smoothState, estimateTiming} = require('../app/static/cwreview.js');
// A high-variance outlier must have negligible influence on the track.
const fit = smoothState([1,1,100,1,1],[.01,.01,1e6,.01,.01],1,.1,.01);
assert.ok(fit.state.every(v=>Math.abs(v-1)<.001));
assert.ok(fit.variance.every(v=>v>0 && Number.isFinite(v)));
assert.ok(fit.variance[2] > fit.variance[1]);
const ramp = Array.from({length:48},(_,i)=>{
  const dit = 16 - i/5;
  return {mark: dit*(i%2 ? 3 : 1), gap:i ? dit*(i%2 ? 1 : 3) : 0};
});
const timing=estimateTiming(ramp,12);
assert.ok(timing.unit<9 && timing.unit>6);
assert.equal(timing.text,'A'.repeat(24));
assert.equal(estimateTiming([],10),null);
console.log('PASS timing drift and uncertainty');

// Two independently keyed random carriers. A high-scoring alternative
// must never silently replace the normal answer or override a manual tune.
{
  let seed = 3;
  const gates = Array.from({length: 400}, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 31;
  });
  const x = Float32Array.from({length: 48000}, (_, i) =>
    gates[Math.floor(i / 320)] * Math.sin(i * 2 * Math.PI * 700 / 8000) +
    gates[200 + Math.floor(i / 240)] * Math.sin(i * 2 * Math.PI * 900 / 8000));
  const alt = {};
  const normal = review(x);
  assert.deepEqual(review(x, 0, false, false, null, alt), normal);
  assert.ok(alt.frequency && alt.speed);
  for (const [fixed, live] of [[700, false], [0, true]]) {
    const ignored = {};
    assert.deepEqual(review(x, fixed, live, false, null, ignored), review(x, fixed, live));
    assert.deepEqual(ignored, {});
  }
  console.log('PASS offline alternatives isolated from live and manual tuning');
}
