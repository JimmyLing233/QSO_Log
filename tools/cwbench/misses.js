'use strict';
// node misses.js PREFIX [samplesPerClip] > diagnostics.csv
// PREFIX.pcm: mono 8 kHz signed 16-bit LE. PREFIX.jsonl: [text,hz,...] per clip.
// The labelled frequency is used only for the diagnostic second pass.
const fs = require('fs');
const {review, threshold} = require('../../app/static/cwreview.js');
const prefix = process.argv[2];
const n = Number(process.argv[3] || 96000);
if (!prefix || !Number.isSafeInteger(n) || n < 8000 || n > 960000) throw Error('invalid prefix or clip length');
const labels = fs.readFileSync(prefix + '.jsonl', 'utf8').trim().split(/\r?\n/).map(JSON.parse);
const path = prefix + '.pcm';
if (fs.statSync(path).size !== labels.length * n * 2) throw Error('PCM length mismatch');

function distance(a, b) {
    let prev = Array.from({length: b.length + 1}, (_, i) => i);
    for (let i = 0; i < a.length; i++) {
        const row = [i + 1];
        for (let j = 0; j < b.length; j++)
            row.push(Math.min(row[j] + 1, prev[j+1] + 1, prev[j] + Number(a[i] !== b[j])));
        prev = row;
    }
    return prev[b.length];
}

const fd = fs.openSync(path, 'r');
try {
    const buffer = Buffer.alloc(n * 2);
    console.log('index,chars,reference_hz,estimated_hz,score,threshold,state,candidate_chars,candidate_errors,fixed_score,frequency_score,frequency_errors,speed_score,speed_errors');
    for (const [i, [text, hz]] of labels.entries()) {
        if (fs.readSync(fd, buffer, 0, buffer.length, i * buffer.length) !== buffer.length)
            throw Error('short read at ' + i);
        const x = Float32Array.from({length:n}, (_, j) => buffer.readInt16LE(j * 2) / 32768);
        const truth = text.replace(/\s/g, '');
        const alt = {};
        const r = review(x, 0, false, false, null, alt);
        const state = !r ? 'empty' : r.score < threshold(n) ? 'rejected' : 'accepted';
        const fixed = truth && state !== 'accepted' ? review(x, hz) : null;
        const candidate = r ? r.text.replace(/\s/g, '') : '';
        console.log([i, truth.length, hz, r?.hz, r?.score, threshold(n), state,
            candidate.length, distance(truth, candidate), fixed?.score,
            ...[alt.frequency, alt.speed].flatMap(a => a ? [a.score, distance(truth, a.text.replace(/\s/g, ''))] : ['', ''])
        ].join(','));
    }
} finally {
    fs.closeSync(fd);
}
