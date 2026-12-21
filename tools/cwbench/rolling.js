'use strict';
// node tools/cwbench/rolling.js [firstSeed] [seedCount]
// Clean-window agreement is a stability measure, not transcription accuracy.
const { Receiver } = require('../../app/static/cwreview.js');
const adjacent = require('./adjacent.js');
const { encodeCW } = globalThis.QSODSP;
const varied = process.argv.includes("--varied");
const first = Number(process.argv[2] || 0), count = Number(process.argv[3] || 3);
if (![first, count].every(Number.isSafeInteger) || first < 0 || count < 1) throw Error('invalid range');

function stream(x, experimental) {
    const rx = new Receiver(), out = [];
    if (experimental) rx.adjacent = adjacent;
    if (experimental === 'persistent') {
        let prior;
        rx.adjacent = {
            cancelAdjacent: adjacent.cancelAdjacent,
            predict(lock, ...args) {
                // Keep the first acquired carrier as a stationary alternative.
                if (!prior) prior = {hz:lock.hz, drift:0, seen:lock.seen};
                return adjacent.predict(prior, ...args) || adjacent.predict(lock, ...args);
            }
        };
    }
    for (let end = 32000; end <= 192000; end += 16000) {
        const r = rx.push(x.slice(Math.max(0, end - 96000), end), end);
        if (end === 48000) out.anchor = r;
        if (end > 48000) out.push(r);
    }
    return out;
}

// Compete two independent paths without feeding labels or the winning text
// back to either tracker. Predict the right edge of the next window.
function combine(base, cancelled, allowIdle = false) {
    let anchor = base.anchor && {hz:base.anchor.hz + 3 * base.anchor.drift, drift:base.anchor.drift}, age = 0;
    return base.map((r, i) => {
        age += 2;
        const width = Math.min(6, 4 + i);
        function merit(c) {
            if (!c) return -Infinity;
            const quality = c.characters.reduce((s, v) => s + v.matchScore, 0) /
                Math.max(1, c.characters.length);
            if (!anchor || age > 6) return c.score * quality;
            const residual = c.hz + c.drift * width - anchor.hz - anchor.drift * age;
            const variance = 4 + age * age + c.sigmaHz ** 2;
            const likelihood = Math.exp(-.5 * residual * residual / variance);
            if (!allowIdle) return c.score * quality * likelihood;
            // Equal prior odds: predicted carrier vs. unrelated energy
            // spread across the two 32 Hz neighbourhoods searched above.
            const density = likelihood / Math.sqrt(2 * Math.PI * variance);
            const reliability = c.score * quality;
            return reliability * density - (1 - reliability) / 64;
        }
        const other = cancelled[i];
        const a = merit(r), b = merit(other);
        const winner = allowIdle && Math.max(a, b) <= 0 ? null : (b > a ? other : r);
        if (winner) {
            const observed = winner.hz + winner.drift * width;
            if (!anchor || age > 6) {
                anchor = {hz: observed, drift: winner.drift};
            } else {
                // A single high-power competitor must not relocate the prior.
                const prediction = anchor.hz + age * anchor.drift;
                const innovation = observed - prediction;
                const gain = .5 / (1 + innovation ** 2 / (4 + age ** 2));
                anchor.hz = prediction + gain * innovation;
                anchor.drift += gain * (winner.drift - anchor.drift);
            }
            age = 0;
        }
        return winner;
    });
}

for (let seed = first; seed < first + count; seed++) {
    const hz = varied ? 480 + (seed * 79 % 510) : [700, 537, 823][seed % 3];
    const tone = (text, freq, wpm, level) => encodeCW(text.repeat(8), {
        fs: 8000, hz: freq, wpm, level, leadMs: 200, jitter: varied ? .12 : .08, seed: seed + 3
    }).samples;
    const target = tone(varied ? "TEST DE N4KX 73 K " : ['CQ TEST DE BA4QRS BA4QRS K ', 'CQ DE W7KX TEST 73 ', 'DE JA2XYZ 599 TU K '][seed % 3],
        hz, varied ? 14 + seed % 12 : [19, 23, 15][seed % 3], .24);
    const reference = stream(target, false);
    for (const offset of (varied ? [0,14,-14,19,-19,23,-23,28,-28,38,-38] : [0,16,-16,20,-20,24,-24,30,-30,36,-36,42,-60,95])) {
        const mix = target.slice(0, 192000);
        const other = tone('VVV CQ DE JA3ABC TEST ', hz + offset, varied ? 15 + (7*seed)%16 : [26, 17, 22][seed % 3], varied ? .36 + .08*(seed%6) : [.69,.55,.63][seed % 3]);
        if (offset) for (let i = 48000; i < mix.length; i++) mix[i] += other[i-48000];
        const base = stream(mix, false), cancelled = stream(mix, true);
        for (const [mode, rows] of [['base',base], ['cancelled',cancelled], ['combined',combine(base,cancelled)], ['identity',combine(base,cancelled,true)], ['persistent',stream(mix,'persistent')]]) {
            const locked = rows.filter(r => r && Math.abs(r.hz - hz) < 5).length;
            const exact = rows.filter((r,i) => r && reference[i] && r.text === reference[i].text).length;
            const captured = rows.filter(r => offset && r && Math.abs(r.hz - hz - offset) < 5).length;
            const missing = rows.filter(r => !r).length;
            // Ground truth is available only here, after all paths have run.
            let unavailable = 0, rejected = 0, misselected = 0;
            rows.forEach((r, i) => {
                const onTarget = c => c && Math.abs(c.hz - hz) < 5;
                if (onTarget(r)) return;
                if (![base[i], cancelled[i]].some(onTarget)) unavailable++;
                else if (!r) rejected++;
                else misselected++;
            });
            console.log(JSON.stringify({seed, offset, mode, windows: rows.length,
                locked, exact, missing, captured, unavailable, rejected, misselected}));
        }
    }
}
