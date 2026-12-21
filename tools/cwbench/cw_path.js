'use strict'
require('../../app/static/dsp.js')
const rev = Object.fromEntries(Object.entries(QSODSP.MORSE).map(([k, v]) => [v, k]))
// Viterbi search over alternating marks and gaps. One frame = 5 ms.
function solve(q, u) {
    const n = q.length,
        S = new Float64Array(n + 1),
        m = new Float64Array(n + 1).fill(-1e9),
        g = new Float64Array(n + 1),
        a = [],
        b = []
    for (let i = 1; i <= n; i++) S[i] = S[i - 1] + q[i - 1]
    const costs = Array.from({
        length: Math.ceil(5 * u) + 1
    }, (_, k) => Math.min(10, 4 * Math.log(k / u) ** 2, 4 * Math.log(k / u / 3) ** 2))
    for (let i = 1; i <= n; i++) {
        g[i] = -1e9
        for (let k = Math.max(2, Math.floor(u * .4)); k < costs.length && k <= i; k++) {
            let j = i - k,
                c = costs[k],
                v = g[j] + S[i] - S[j] - c - 3.6
            if (v > m[i]) {
                m[i] = v;
                a[i] = j
            }
            v = m[j] - c
            if (v > g[i]) {
                g[i] = v;
                b[i] = j
            }
        }
        if (g[i] < 0) {
            g[i] = 0;
            b[i] = -1
        }
        if (i > 4 * u && g[i - 1] > g[i] && i - b[i - 1] > 4 * u) {
            g[i] = g[i - 1];
            b[i] = b[i - 1]
        }
    }
    let i = m[n] > g[n] ? n : b[n],
        s = ''
    while (i > 0) {
        let j = a[i];
        s = (i - j > 1.8 * u ? '-' : '.') + s;
        i = b[j];
        if (i > 0 && j - i > 1.8 * u) s = (j - i > 5 * u ? ' / ' : ' ') + s
    }
    return [Math.max(g[n], m[n]), s.split(' ').map(c => c === '/' ? ' ' : rev[c] || '?').join('')]
}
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
