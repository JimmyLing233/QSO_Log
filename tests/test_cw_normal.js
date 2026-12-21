'use strict';
const assert = require('node:assert/strict');
const now = require('../app/static/cwreview.js');
let seed = 91236;
const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296)

for (let i = 0; i < 96; i++) {
    const wpm = [10, 13, 16, 18, 20, 23, 26, 30][i % 8],
        hz = Math.round(420 + rnd() * 680);
    const text = ['CQ TEST DE BG1UX K', 'R 599 TU 73', 'E E EE T T TEST', 'DE JA1XYZ 5NN', 'CQ CQ DE W1AW', 'TNX 73 SK'][Math.floor(i / 8) % 6]
    const x = QSODSP.encodeCW(text, {
        fs: 8000,
        hz,
        wpm,
        jitter: rnd() * .1,
        seed: i + 1,
        leadMs: 500,
        tailMs: 900,
        drift: rnd() * .6 - .3,
        level: .45
    }).samples;
    for (let j = 0; j < x.length; j++) x[j] += (rnd() + rnd() + rnd() - 1.5) * (i < 48 ? .014 : .20)

    function run(engine) {
        let r = engine.review(x);
        return r && r.score >= engine.threshold(x.length) ? r.text : ''
    }
    assert.equal(run(now), text, JSON.stringify({
        i,
        wpm,
        hz,
        text
    }));
}
console.log('PASS 96 ordinary CW cases');
