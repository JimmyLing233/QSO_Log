'use strict';
const assert = require('node:assert/strict');
const next = require('../app/static/cwreview.js')
let seed = 872113;
const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296)
const msg = 'CQ DE BA4QRS 599 TU 73 K'

function make(i) {
    const tone = 480 + 18 * i,
        runs = []
    for (const [j, ch] of [...msg].entries()) {
        if (ch === ' ') continue
        const u = (i % 2 ? 13 + 18 * j / msg.length : 31 - 18 * j / msg.length) * (1 + .1 * Math.sin(j / 2))
        const jitter = [.03, .10, .18, .25][Math.floor(i / 6)]
        const put = (on, k) => runs.push([on, Math.round(9600 / u * k * (1 + jitter * (2 * rnd() - 1)))])
        const code = QSODSP.MORSE[ch]
        for (const [k, m] of [...code].entries()) {
            put(true, m === '.' ? 1 : 3);
            put(false, k < code.length - 1 ? 1 : msg[j + 1] === ' ' ? 7 : 3)
        }
    }
    let x = new Float32Array(runs.reduce((a, b) => a + b[1], 9600)),
        t = 4000
    for (let [on, n] of runs)
        for (let k = 0; k < n; k++, t++) x[t] = on ? .45 * Math.sin(2 * Math.PI * t * tone / 8000) : 0
    for (let k = 0; k < x.length; k++) x[k] += (rnd() + rnd() + rnd() - 1.5) * .13
    return x
}
let correct = 0;
for (let i = 0; i < 24; i++) {
    let x = make(i)
    let run = m => {
        let r = m.review(x);
        return r && r.score >= m.threshold(x.length) ? r.text : ''
    }
    const actual = run(next);
    if (actual === msg) correct++;
    if (i < 18) assert.equal(actual, msg, 'ramp ' + i);
}

assert.ok(correct >= 23, correct + ' / 24');
console.log('PASS variable-speed hand key', correct, '/ 24');
