/* Independent 8 kHz CW review worker. No history edits, no language model.
 * A request owns one bounded window. Node tests use the same functions. */
'use strict';
if (typeof importScripts === 'function') importScripts('dsp.js');
else require('./dsp.js');
const rev = Object.fromEntries(Object.entries(QSODSP.MORSE).map(([k, v]) => [v, k]));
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

function mean(x, width) {
    const out = new Float64Array(x.length),
        half = width >> 1;
    let s = 0;
    for (let i = -half; i < x.length; i++) {
        if (i + half < x.length) s += x[i + half];
        if (i > half) s -= x[i - half - 1];
        if (i >= 0) out[i] = s / width;
    }
    return out;
}

// Score both mark and gap durations. Regular 1:3 timing is stronger evidence
// than a narrow spectral peak alone, which could also be music or a carrier.
function rhythm(q) {
    const lengths = [];
    let prev = 0,
        last = -1;
    for (let i = 1; i < q.length - 1; i++) {
        const on = q[i - 1] + 2 * q[i] + q[i + 1] > 0;
        if (on !== prev) {
            if (last > 0) lengths.push(i - last);
            last = i;
        }
        prev = on;
    }
    if (lengths.length < 7) return 0;
    lengths.shift();
    const bell = x => Math.exp(-0.5 * x * x);
    let best = 0;
    for (let u = 4; u < 52; u += .5) {
        let sum = 0;
        for (const n of lengths) {
            const r = n / u;
            sum += Math.max(bell((r - 1) / .25), bell((r - 3) / .65)) - .8 * bell((r - 2) / .31);
        }
        best = Math.max(best, sum / lengths.length);
    }
    return best;
}

function demod(x, hz, drift, mid, power) {
    const n = Math.floor(x.length / 40);
    let re = new Float64Array(n),
        im = new Float64Array(n);
    for (let i = 0; i < n * 40; i++) {
        const t = i / 8000,
            ph = 2 * Math.PI * t * (hz + drift * (t / 2 - mid));
        re[Math.floor(i / 40)] += x[i] * Math.cos(ph);
        im[Math.floor(i / 40)] -= x[i] * Math.sin(ph);
    }
    re = mean(re, 5);
    im = mean(im, 5);
    const a = mean(re, 49),
        b = mean(im, 49),
        amp = re.map((v, i) => Math.hypot(v, im[i]));
    const gain = mean(amp, 121),
        floor = .4 * gain.slice().sort()[n >> 1] + 1e-10;
    let coherent = 0,
        total = 0;
    const env = re.map((v, i) => {
        const z = Math.hypot(a[i], b[i]);
        coherent += z;
        total += amp[i];
        return (v * a[i] + im[i] * b[i]) / (z + 1e-10) / (gain[i] + floor);
    });
    const sorted = env.slice().sort(),
        lo = sorted[Math.floor(n * .15)],
        hi = sorted[Math.floor(n * .85)];
    if (hi <= 0 || hi - lo < .01) return null;
    const q = env.map(v => Math.min(2, Math.max(-2, 4 * (v - (lo + hi) / 2) / (hi - lo))));
    const score = rhythm(q) * coherent / (total + 1e-10) * Math.min(power, 4) * Math.min(1, (hi - lo) / hi);
    return {
        hz,
        drift,
        q,
        score
    };
}

function review(x, fixed = 0, live = false, sliding = false) {
    const N = 4096,
        bin = 8000 / N,
        rows = [],
        re = new Float64Array(N),
        im = new Float64Array(N);
    if (x.length < 8000 || x.length > 960000) return null;
    const window = re.slice(0, 2400).map((_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / 2399));
    for (let pos = 0; pos + 2400 <= x.length; pos += 800) {
        re.fill(0);
        im.fill(0);
        for (let i = 0; i < 2400; i++) re[i] = x[pos + i] * window[i];
        QSODSP.fftMag(re, im);
        const mag = re.slice(0, 1800).map((v, i) => Math.hypot(v, im[i]));
        const base = mag.slice(154, 820).sort()[333] + 1e-6;
        rows.push(mag.map(v => Math.log1p(v / base)));
    }
    const mid = (rows.length - 1) * .05 + .15;
    const low = Math.max(160, Math.ceil((fixed ? fixed - 15 : 320) / bin));
    const high = Math.min(1500, Math.floor((fixed ? fixed + 15 : 2100) / bin));
    if (low > high) return null;
    const peaks = new Float64Array(high + 1),
        slopes = peaks.slice();
    for (let d = -5; d <= 5; d += .25) {
        const sums = new Float64Array(high + 1);
        for (let j = 0; j < rows.length; j++) {
            const off = Math.round((j * .1 + .15 - mid) * d / bin),
                row = rows[j];
            for (let k = low; k <= high; k++) sums[k] += row[k + off];
        }
        for (let k = low; k <= high; k++)
            if (sums[k] > peaks[k]) {
                peaks[k] = sums[k];
                slopes[k] = d;
            }
    }
    let best = null;
    for (let trial = 0; trial < 4; trial++) {
        let k = low;
        for (let j = low + 1; j <= high; j++)
            if (peaks[j] > peaks[k]) k = j;
        const power = peaks[k] / rows.length;
        if (power < 1.28) break;
        const c = demod(x, k * bin, slopes[k], mid, power);
        if (c && (!best || c.score > best.score)) best = c;
        peaks.fill(0, Math.max(0, k - 16), k + 17);
    }
    if (!best) return null;
    let top = 0,
        text = '',
        unit = 0;
    for (let u = 5; u <= 52; u *= 1.12) {
        const [score, raw] = solve(best.q, u);
        if (score > top) {
            top = score;
            text = raw;
            unit = u;
        }
    }
    if (!text) return null;
    // A live window can cut a mark in half. Never present those edges as complete characters.
    if (live) {
        const margin = Math.ceil(1.8 * unit);
        if (sliding && best.q.subarray(0, margin).some(v => v > 0)) text = '…' + text.slice(1);
        if (best.q.subarray(-margin).some(v => v > 0)) text = text.slice(0, -1) + '…';
        if (!text.replace(/[ …]/g, '')) return null;
    }
    return {
        hz: Math.round(best.hz),
        drift: best.drift,
        wpm: Math.round(240 / unit),
        text,
        score: best.score
    };
}
// Require more evidence until at least eight seconds are available.
const threshold = samples => samples < 64000 ? 1.2 : 1;
if (typeof module !== 'undefined') module.exports = {
    review,
    solve,
    threshold
};
else self.onmessage = function(e) {
    const r = review(e.data.samples, e.data.fixed, e.data.live, e.data.sliding);
    self.postMessage(r && r.score >= threshold(e.data.samples.length) ? r : null);
};
