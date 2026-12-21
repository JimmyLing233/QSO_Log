'use strict';
const assert = require('node:assert/strict');
const {
    Receiver
} = require('../app/static/cwreview.js');
const {
    decode
} = require('../app/static/cwhsmm.js');
const D = globalThis.QSODSP;
const timing = {
    spacing: 1,
    ratio: 3,
    units: [8],
    centers: [10]
};
const q = Float64Array.from({
        length: 105
    }, (_, i) =>
    (i >= 16 && i < 24 || i >= 32 && i < 56) ? 2 : -2);
const run = () => decode(q, timing, {
    '.-': 'A'
});
const r = run();
assert.equal(r.text, 'A');
assert.equal(r.characters.length, 1);
assert.equal(r.characters[0].value, 'A');
assert.equal(r.characters[0].index, 0);
assert.ok(r.characters[0].confidence > .95 && r.characters[0].confidence <= 1);
assert.equal(decode(q, timing, {}).characters[0].confidence, 0);
assert.ok(Math.abs(r.logZ - r.reverseZ) < 1e-8);
assert.ok(r.viterbi <= r.logZ);
assert.ok(r.posterior[20] > .99 && r.posterior[28] < .01);
// Derivative of log evidence w.r.t. a frame log likelihood ratio equals
// its marginal probability of being inside a mark.
for (const i of [0, 15, 16, 22, 24, 31, 33, 56, 104]) {
    const eps = 1e-4;
    q[i] += eps;
    const plus = run().logZ;
    q[i] -= 2 * eps;
    const minus = run().logZ;
    q[i] += eps;
    assert.ok(Math.abs((plus - minus) / (2 * eps) - r.posterior[i]) < 1e-6);
}
q.fill(-2);
assert.equal(run().text, '');
assert.deepEqual(run().characters, []);
assert.ok(run().idleProbability > .99);
console.log('PASS HSMM forward/backward, path and posterior derivatives');

const encode = (text, hz, wpm, level) => D.encodeCW(text.repeat(5), {
    fs: 8000,
    hz,
    wpm,
    level,
    leadMs: 200,
    jitter: .08,
    seed: 3
}).samples;
for (const offset of [95, -60, 42]) {
    const target = encode('CQ TEST DE BA4QRS BA4QRS K ', 700, 19, .24);
    const other = encode('VVV CQ DE JA3ABC TEST ', 700 + offset, 26, .69);
    const rx = new Receiver();
    for (let i = 48000; i < 192000; i++) target[i] += other[i - 48000] || 0;
    for (let end = 32000; end <= 192000; end += 16000) {
        const out = rx.push(target.slice(Math.max(0, end - 96000), end), end);
        assert.ok(out && Math.abs(out.hz - 700) < 5, offset + ' Hz, sample ' + end);
    }
    assert.ok(rx.lock);
    // Previously decoded audio still in the overlap is not fresh evidence.
    const quiet = target.slice(112000, 208000);
    quiet.fill(0, 80000);
    assert.equal(rx.push(quiet, 208000), null);
    assert.equal(rx.push(new Float32Array(96000), 304000), null);
    assert.equal(rx.lock, null);
    rx.reset();
    assert.equal(rx.tracks.length, 0);
    const retuned = rx.push(other.slice(0, 48000), 48000, 700 + offset);
    assert.ok(retuned && Math.abs(retuned.hz - 700 - offset) < 5);
}
console.log('PASS rolling lock, quiet tail, expiry, reset and manual retune');
// Sidelobe tracks must not capture a clean tone when their fitted slopes
// cross the target at just one endpoint of the window.
const direct = D.encodeCW('TU 73 ES GL DE BA4QRS SK', {
    fs: 8000,
    wpm: 20,
    hz: 700,
    level: .4,
    leadMs: 1500,
    tailMs: 2500
}).samples;
const clean = new Receiver();
for (let t = 4; t <= 14; t += 2) {
    const r = clean.push(direct.slice(Math.max(0, t - 12) * 8000, t * 8000), t * 8000);
    assert.ok(r && Math.abs(r.hz - 700) < 3, 'clean carrier at ' + t);
}
console.log('PASS clean carrier across window boundaries');

// Previously decoded as short code by the uncalibrated octave model.
const N = require('../tools/cwbench/xb_noise.js');
for (const seed of [21006, 21014]) {
    const music = N.music(8 * 48000, seed);
    const gain = .1 / N.rms(music);
    const clip = new N.D.Resampler(48000, 8000).process(music.map(v => v * gain));
    const engine = require('../app/static/cwreview.js');
    const r = engine.review(clip);
    assert.ok(!r || r.score < engine.threshold(clip.length), 'music ' + seed);
}
console.log('PASS two harmonic interference regressions');
