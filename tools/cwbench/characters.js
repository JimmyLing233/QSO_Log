'use strict';
// node characters.js PREFIX [framesPerClip] > scores.csv
// Input is mono 8 kHz PCM16LE with [text,hz,wpm,source,markSpans] JSONL labels.
// Count a match only once and only with at least half temporal overlap (IoU).
const fs = require('fs');
const {review, threshold} = require('../../app/static/cwreview.js');
const prefix = process.argv[2], n = Number(process.argv[3] || 96000);
if (!prefix || !Number.isSafeInteger(n) || n<8000 || n>960000) throw Error('invalid clip size');
const labels = fs.readFileSync(prefix+'.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse);
const fd = fs.openSync(prefix+'.pcm','r');
try {
    if (fs.fstatSync(fd).size !== labels.length*n*2) throw Error('PCM size mismatch');
    const buf = Buffer.alloc(n*2);
    console.log('clip,accepted,reference_chars,index,confidence,match,score');
    for (const [i,[text,,,source,marks]] of labels.entries()) {
        let k = 0;
        const truth = [...text].map(value => {
            const start = marks[k][0];
            k += QSODSP.MORSE[value].length;
            return {value,start,end:marks[k-1][1]};
        });
        if (k !== marks.length) throw Error('mark count mismatch: '+i);
        if (fs.readSync(fd,buf,0,buf.length,i*buf.length) !== buf.length) throw Error('short read');
        const x = Float32Array.from({length:n},(_,j)=>buf.readInt16LE(j*2)/32768);
        const r = review(x);
        if (!r) continue;
        for (const c of r.characters) {
            const a=c.startFrame*40, b=c.endFrame*40;
            const hit = truth.find(t=>!t.used && t.value===c.value &&
                2*(Math.min(t.end,b)-Math.max(t.start,a)) >= Math.max(t.end,b)-Math.min(t.start,a));
            if (hit) hit.used=true;
            console.log([i,Number(r.score>=threshold(n)),truth.length,c.index,c.confidence,Number(!!hit),r.score].join(','));
        }
    }
} finally { fs.closeSync(fd); }
