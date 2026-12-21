'use strict';
const {solve} = require('../../app/static/cwreview.js');
const input = require('readline').createInterface({
    input: process.stdin
});
input.on('line', l => {
    const [name, tracks, seconds, duration] = JSON.parse(l)
    const start = performance.now();
    let txt = '',
        hz = 0
    if (tracks.length && tracks[0][0] > .68) {
        let [, h, , q] = tracks[0];
        hz = h
        let best = [-Infinity, '']
        for (let d = 5; d <= 52; d *= 1.12) {
            let out = solve(q, d)
            if (out[0] > best[0]) best = out
        }
        txt = best[0] > 0 ? best[1] : ''
    }
    console.log(name + '\t' + ((seconds + (performance.now() - start) / 1000) / duration).toFixed(5) + '\t' + hz + ':' + txt)
})
