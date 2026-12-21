'use strict';
// node tools/cwbench/rolling.js [firstSeed] [seedCount]
// Clean-window agreement is a stability measure, not transcription accuracy.
const { Receiver } = require('../../app/static/cwreview.js');
const adjacent = require('./adjacent.js');
const { encodeCW } = globalThis.QSODSP;
const first = Number(process.argv[2] || 0), count = Number(process.argv[3] || 3);
if (![first, count].every(Number.isSafeInteger) || first < 0 || count < 1) throw Error('invalid range');

function stream(x, experimental) {
    const rx = new Receiver(), out = [];
    if (experimental) rx.adjacent = adjacent;
    for (let end = 32000; end <= 192000; end += 16000) {
        const r = rx.push(x.slice(Math.max(0, end - 96000), end), end);
        if (end > 48000) out.push(r);
    }
    return out;
}

for (let seed = first; seed < first + count; seed++) {
    const hz = [700, 537, 823][seed % 3];
    const tone = (text, freq, wpm, level) => encodeCW(text.repeat(8), {
        fs: 8000, hz: freq, wpm, level, leadMs: 200, jitter: .08, seed: seed + 3
    }).samples;
    const target = tone(['CQ TEST DE BA4QRS BA4QRS K ', 'CQ DE W7KX TEST 73 ', 'DE JA2XYZ 599 TU K '][seed % 3],
        hz, [19, 23, 15][seed % 3], .24);
    const reference = stream(target, false);
    for (const offset of [0,16,-16,20,-20,24,-24,30,-30,36,-36,42,-60,95]) {
        const mix = target.slice(0, 192000);
        const other = tone('VVV CQ DE JA3ABC TEST ', hz + offset, [26, 17, 22][seed % 3], [.69,.55,.63][seed % 3]);
        if (offset) for (let i = 48000; i < mix.length; i++) mix[i] += other[i-48000];
        for (const experimental of [false, true]) {
            const rows = stream(mix, experimental);
            const locked = rows.filter(r => r && Math.abs(r.hz - hz) < 5).length;
            const exact = rows.filter((r,i) => r && reference[i] && r.text === reference[i].text).length;
            const missing = rows.filter(r => !r).length;
            console.log(JSON.stringify({seed, offset, experimental, windows: rows.length, locked, exact, missing}));
        }
    }
}
