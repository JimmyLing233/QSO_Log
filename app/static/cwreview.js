/* Independent 8 kHz CW review worker. No history edits, no language model.
 * A request owns one bounded window. Node tests use the same functions. */
'use strict';
if (typeof importScripts === 'function') importScripts('dsp.js', 'cwhsmm.js');
else require('./dsp.js');
const hsmm = typeof module !== 'undefined' ? require('./cwhsmm.js') : globalThis.CWSemiMarkov;
const rev = Object.fromEntries(Object.entries(QSODSP.MORSE).map(([k, v]) => [v, k]));
// Viterbi search over alternating marks and gaps. One frame = 5 ms.
function solve(q, u, trace) {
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
    // An arbitrary pause can follow any mark, even when another path
    // temporarily wins at the same frame. Retain the best long pause.
    let idle = 0,
        stop = -1;
    const pause = Math.ceil(4 * u);
    for (let i = 1; i <= n; i++) {
        if (i >= pause && m[i - pause] - costs[pause] > idle) {
            idle = m[i - pause] - costs[pause];
            stop = i - pause;
        }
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
        if (g[i] < idle) {
            g[i] = idle;
            b[i] = stop;
        }
    }
    let i = m[n] > g[n] ? n : b[n],
        s = ''
    while (i > 0) {
        let j = a[i];
        if (trace) trace.push({
            mark: i - j,
            center: (i + j) / 2,
            gap: b[j] > 0 ? j - b[j] : 0
        });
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

// Scalar random-walk filter and backward smoother. Observation variances
// are in the same units as the state (Hz or log duration), squared.
function smoothState(values, variances, prior, initial, process) {
    const n = values.length,
        state = new Float64Array(n),
        variance = new Float64Array(n);
    let x = prior,
        p = initial;
    for (let i = 0; i < n; i++) {
        p += process;
        const k = p / (p + variances[i]);
        x += k * (values[i] - x);
        p *= 1 - k;
        state[i] = x;
        variance[i] = p;
    }
    for (let i = n - 2; i >= 0; i--) {
        const k = variance[i] / (variance[i] + process);
        state[i] += k * (state[i + 1] - state[i]);
        variance[i] += k * k * (variance[i + 1] - variance[i] - process);
    }
    return {
        state,
        variance
    };
}

// Estimate residual carrier motion from the complex autocorrelation over
// 20 ms. Phase becomes unreliable during gaps and deep fades.
function trackCarrier(re, im) {
    const n = re.length,
        lag = 4,
        scale = 200 / (2 * Math.PI * lag);
    const dot = new Float64Array(n),
        cross = dot.slice(),
        energy = dot.slice();
    for (let i = lag; i < n; i++) {
        const j = i - lag;
        dot[i] = re[j] * re[i] + im[j] * im[i];
        cross[i] = re[j] * im[i] - im[j] * re[i];
        energy[i] = (re[j] ** 2 + im[j] ** 2 + re[i] ** 2 + im[i] ** 2) / 2;
    }
    const a = mean(dot, 41),
        b = mean(cross, 41),
        e = mean(energy, 41);
    const floor = e.slice().sort()[n >> 1] * .08 + 1e-15;
    const freq = [],
        noise = [];
    for (let i = 0; i < n; i += 20) {
        const r = Math.min(1, Math.hypot(a[i], b[i]) / (e[i] + floor));
        const f = Math.atan2(b[i], a[i]) * scale;
        freq.push(f);
        noise.push((.04 + 8 * (1 - r) ** 2 + f ** 4 / 16) / (r * r + 1e-6));
    }
    const {
        state,
        variance
    } = smoothState(freq, noise, 0, .8, .012);
    let phase = 0;
    for (let i = 0; i < n; i++) {
        const k = Math.floor(i / 20),
            w = (i % 20) / 20;
        const f = state[k] * (1 - w) + state[Math.min(k + 1, state.length - 1)] * w;
        phase += f * 2 * Math.PI / 200;
        const c = Math.cos(phase),
            s = Math.sin(phase),
            v = re[i];
        re[i] = v * c + im[i] * s;
        im[i] = im[i] * c - v * s;
    }
    return {
        offset: state[state.length >> 1],
        sigma: Math.sqrt(variance[variance.length >> 1])
    };
}

// Soft duration assignments for dots/dashes and intra/letter/word gaps.
// Estimate log element length separately from the spacing stretch. No
// dictionary or callsign priors enter the path.
function estimateTiming(events, unit, prior) {
    if (!events.length) return null;
    const marks = events.map(e => e.mark);
    const gaps = events.slice(1).map(e => e.gap);
    const n = marks.length;
    let local = new Float64Array(n).fill(Math.log(unit)),
        stretch = 0,
        bias = 0,
        fit;

    function classify(len, centers, width) {
        const z = Math.log(len);
        const weights = centers.map(c => Math.exp(-.5 * ((z - c) / width) ** 2));
        const sum = weights.reduce((a, b) => a + b, 0) + .025;
        return weights.map(w => w / sum);
    }
    const log3 = Math.log(3),
        log7 = Math.log(7);
    // Seed spacing from the lower half of non-element gaps. Farnsworth
    // sends characters at normal speed with longer inter-character gaps.
    const long = gaps.filter(g => g > 2 * unit).sort((a, b) => a - b);
    if (long.length) stretch = Math.max(0, Math.log(long[Math.floor(.3 * long.length)] / (3 * unit))) * long.length / (long.length + 3);
    for (let iteration = 0; iteration < 3; iteration++) {
        let gapSum = 0,
            gapWeight = 2,
            dashSum = 0,
            dashWeight = 8;
        const obs = [],
            noise = [];
        for (let i = 0; i < n; i++) {
            const m = local[i],
                z = Math.log(marks[i]);
            const [dot, dash] = classify(marks[i], [m, m + log3 + bias], .29);
            let weight = dot + dash,
                total = dot * z + dash * (z - log3 - bias);
            dashSum += dash * (z - m - log3);
            dashWeight += dash;
            if (i > 0) {
                const g = Math.log(events[i].gap);
                const [inner, letter, word] = classify(events[i].gap, [m, m + log3 + stretch, m + log7 + stretch], .28);
                total += inner * g;
                weight += inner;
                gapSum += letter * (g - m - log3) + word * (g - m - log7);
                gapWeight += letter + word;
            }
            obs.push(total / (weight + 1e-10));
            noise.push(.06 / (weight + 1e-10));
        }
        fit = smoothState(obs, noise, Math.log(unit), .025, .0018);
        local = fit.state;
        if (prior && prior.unit) {
            const weight = .15 * (1 - prior.uncertainty);
            for (let k = 0; k < n; k++) local[k] += weight * Math.exp(-(n - k) / 6) * (Math.log(prior.unit) - local[k]);
        }
        stretch = Math.max(0, gapSum / gapWeight);
        bias = dashSum / dashWeight;
    }
    let code = '',
        text = '';
    const flush = () => {
        text += rev[code] || '?';
        code = '';
    };
    for (let i = 0; i < n; i++) {
        const u = Math.exp(local[i]);
        if (i > 0 && events[i].gap > u * Math.sqrt(3 * Math.exp(stretch))) {
            flush();
            if (events[i].gap > u * Math.sqrt(21) * Math.exp(stretch)) text += ' ';
        }
        code += marks[i] > u * Math.sqrt(3 * Math.exp(bias)) ? '-' : '.';
    }
    flush();
    return {
        text,
        unit: Math.exp(local[n - 1]),
        sigma: Math.sqrt(fit.variance[n - 1]),
        units: local.map(Math.exp),
        centers: events.map(e => e.center),
        ratio: 3 * Math.exp(bias),
        spacing: Math.exp(stretch)
    };
}

function demod(x, hz, drift, mid, power, bandwidth = 0, beat = 0, model = null) {
    const n = Math.floor(x.length / 40);
    let re = new Float64Array(n),
        im = new Float64Array(n);
    for (let i = 0; i < n * 40; i++) {
        const t = i / 8000,
            ph = 2 * Math.PI * t * (hz + drift * (t / 2 - mid));
        re[Math.floor(i / 40)] += x[i] * Math.cos(ph);
        im[Math.floor(i / 40)] -= x[i] * Math.sin(ph);
    }
    // Trade noise rejection against temporal resolution using the estimated
    // dot duration. Interpolate two low-pass filters without a mode switch.
    function integrate(v) {
        const slow = mean(v, 5),
            fast = mean(v, 3);
        return slow.map((s, i) => s + (fast[i] - s) * bandwidth);
    }
    if (beat) {
        model.cancelAdjacent(re, im, beat, mean);
        re = mean(re, 7);
        im = mean(im, 7);
    }
    re = integrate(re);
    im = integrate(im);
    const carrier = trackCarrier(re, im);
    const a = mean(re, 49),
        b = mean(im, 49),
        amp = re.map((v, i) => Math.hypot(v, im[i]));
    // Estimate incoherent energy in the quadrature perpendicular to the
    // local carrier. Reduce the weight of uncertain measurements smoothly.
    const quadrature = mean(re.map((v, i) => {
        const z = Math.hypot(a[i], b[i]);
        return ((im[i] * a[i] - v * b[i]) / (z + 1e-10)) ** 2;
    }), 41);
    const gain = mean(amp, 121),
        floor = .4 * gain.slice().sort()[n >> 1] + 1e-10;
    let coherent = 0,
        total = 0;
    const env = re.map((v, i) => {
        const z = Math.hypot(a[i], b[i]);
        coherent += z;
        total += amp[i];
        const confidence = z / Math.sqrt(z * z + (.04 + .14 * bandwidth) * Math.max(0, quadrature[i]) + 1e-18);
        return confidence * (v * a[i] + im[i] * b[i]) / (z + 1e-10) / (gain[i] + floor);
    });
    const sorted = env.slice().sort(),
        lo = sorted[Math.floor(n * .15)],
        hi = sorted[Math.floor(n * .85)];
    if (hi <= 0 || hi - lo < .01) return null;
    const q = env.map(v => Math.min(2, Math.max(-2, 4 * (v - (lo + hi) / 2) / (hi - lo))));
    const score = rhythm(q) * coherent / (total + 1e-10) * Math.min(power, 4) * Math.min(1, (hi - lo) / hi);
    return {
        beat,
        center: hz,
        power,
        hz: hz + carrier.offset,
        sigmaHz: carrier.sigma,
        drift,
        q,
        score
    };
}

// Fraction of the candidate line explained by a simultaneous octave.
// Use local spectral contrast so broadband gain changes do not count as
// harmonic evidence. No frequency blacklist or language-dependent veto.
function octaveEvidence(rows, tone, mid, bin) {
    function line(row, hz) {
        const k = Math.round(hz / bin);
        if (k < 12 || k + 12 >= row.length) return 0;
        return Math.max(0, row[k] - .5 * (row[k - 12] + row[k + 12]));
    }
    let strongest = 0;
    for (const ratio of [.5, 2]) {
        let a = 0,
            b = 0,
            aa = 0,
            bb = 0,
            ab = 0;
        for (let i = 0; i < rows.length; i++) {
            const hz = tone.hz + tone.drift * (.1 * i + .15 - mid);
            const x = line(rows[i], hz),
                y = line(rows[i], hz * ratio);
            a += x;
            b += y;
            aa += x * x;
            bb += y * y;
            ab += x * y;
        }
        const n = rows.length,
            vx = aa - a * a / n,
            vy = bb - b * b / n;
        const corr = Math.max(0, ab - a * b / n) / Math.sqrt((vx + n * .25) * (vy + n * .25));
        strongest = Math.max(strongest, corr * corr);
    }
    return strongest;
}
// Timing residuals distinguish a keyed station from a fluctuating carrier.
// Logistic calibration on simulated mixed channels. This score ranks
// target presence, not the probability that the reported text is correct.
function confidence([rhythmScore, uncertainty, residual], octave) {
    const logit = 1.25419717 + 1.48915064 * rhythmScore + .10407969 * uncertainty - 47.07168063 * residual - 2 * octave;
    return 1 / (1 + Math.exp(-logit));
}

function quality(best, decoded, timing) {
    const means = {
        '.': 1,
        '-': timing.ratio,
        '': 1,
        ' ': 3 * timing.spacing,
        '/': 7 * timing.spacing
    };
    let loss = 0,
        count = 0,
        k = 0;
    for (const e of decoded.path) {
        if (e.type === 'pause') continue;
        while (k + 1 < timing.centers.length && e.start + e.end > timing.centers[k] + timing.centers[k + 1]) k++;
        const r = Math.log((e.end - e.start) / (timing.units[k] * means[e.type]));
        loss += Math.min(1, r * r);
        count++;

    }
    return [best.score, decoded.uncertainty, loss / Math.max(1, count)];
}

// One instance per live receiver. Times are audio sample offsets, not wall
// clock time. Only spectra in the new suffix update track persistence.
class Receiver {
    constructor() {
        this.reset();
    }
    reset() {
        this.tracks = [];
        this.lock = null;
        this.end = 0;
        this.fixed = 0;
    }
    push(samples, end, fixed = 0) {
        if (!Number.isSafeInteger(end) || end < samples.length) throw new RangeError('invalid audio position');
        if (this.fixed !== fixed || end - this.end > samples.length || end <= this.end) this.reset();
        this.fixed = fixed;
        this.fresh = (end - this.end) / 8000;
        this.end = end;
        const now = end / 8000;
        this.tracks = this.tracks.filter(t => now - t.seen <= 6);
        if (!this.tracks.includes(this.lock)) this.lock = null;
        const result = review(samples, fixed, true, end > samples.length, this);
        if (!result || result.score < threshold(samples.length)) return null;
        const track = this.selected;
        if (!track) return null;
        this.lock = track;
        // The next overlapping window receives only a weak boundary prior.
        // Do not multiply full-window posteriors across successive updates.
        track.unit = 240 / result.wpm;
        track.uncertainty = result.uncertainty;
        return result;
    }
    choose(candidates, rows, mid, bin, n) {
        this.selected = null;
        const now = this.end / 8000,
            duration = n / 8000;
        const used = new Set();
        let winner = null,
            top = 0;
        for (const c of candidates.sort((a, b) => Number(!!b.beat) - Number(!!a.beat) || b.score - a.score)) {
            const hz = c.hz + c.drift * (duration - mid);
            let t = null,
                dist = 18;
            for (const item of this.tracks) {
                if (used.has(item)) continue;
                // A sidelobe with a spurious slope can intersect the wanted
                // track at the right edge. Match both center and endpoint.
                const residual = hz - item.hz - item.drift * (now - item.seen);
                const centerError = residual - (c.drift - item.drift) * (duration - mid);
                const delta = Math.hypot(residual, centerError) / Math.SQRT2;
                if (delta < dist) {
                    t = item;
                    dist = delta;
                }
            }
            let sum = 0,
                count = 0;
            for (let i = 0; i < rows.length; i++) {
                if (i * .1 + 1e-6 < duration - this.fresh) continue;
                const f = c.hz + c.drift * (i * .1 + .15 - mid);
                sum += rows[i][Math.round(f / bin)] || 0;
                count++;
            }
            const activity = sum / Math.max(1, count);
            if (activity < 1.15) continue;
            if (!t) {
                t = {
                    hz,
                    drift: c.drift,
                    seen: now,
                    weight: 0,
                    variance: 4
                };
                this.tracks.push(t);
            }
            used.add(t);
            c.track = t;
            const dt = now - t.seen,
                prediction = t.hz + dt * t.drift;
            const p = t.variance + dt * dt,
                k = p / (p + (1 + c.sigmaHz ** 2) * duration / this.fresh);
            t.hz = prediction + k * (hz - prediction);
            t.variance = (1 - k) * p;
            t.drift += k * (c.drift - t.drift);
            const decay = Math.exp(-this.fresh / 4);
            t.weight = decay * t.weight + (1 - decay) * Math.min(3, activity);
            t.seen = now;
            const persistence = t === this.lock ? Math.exp(-dist * dist / 128) * t.weight : 0;
            const rank = c.score * (1 + persistence);
            if (rank > top) {
                winner = c;
                top = rank;
                this.selected = t;
            }
        }
        // During a short fade keep the existing station identity. A stronger
        // new station alone cannot overwrite it in the very next window.
        if (this.lock && this.selected !== this.lock && now - this.lock.seen < 4) {
            if (!used.has(this.lock)) return null;
            this.selected = this.lock;
            return candidates.find(c => c.track === this.lock) || null;
        }
        return winner;
    }
}

function review(x, fixed = 0, live = false, sliding = false, receiver = null, alternatives = null) {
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
    const candidates = [];
    let best = null;
    // Optional bench-only estimator. The browser worker does not install it.
    const model = receiver && receiver.adjacent;
    if (model && receiver.lock) {
        const p = model.predict(receiver.lock, receiver, rows, peaks, bin, mid, x.length / 8000);
        if (p) {
            const c = demod(x, p.center, p.drift, mid, p.power, 0, p.beat, model);
            if (c) candidates.push(c);
        }
    }
    for (let trial = candidates.length; trial < 4; trial++) {
        let k = low;
        for (let j = low + 1; j <= high; j++)
            if (peaks[j] > peaks[k]) k = j;
        const power = peaks[k] / rows.length;
        if (power < 1.28) break;
        const c = demod(x, k * bin, slopes[k], mid, power);
        if (c) candidates.push(c);
        if (c && (!best || c.score > best.score)) best = c;
        peaks.fill(0, Math.max(0, k - 16), k + 17);
    }
    if (receiver) best = receiver.choose(candidates, rows, mid, bin, x.length);
    if (!best) return null;
    const prior = receiver && receiver.selected;
    const context = {x, mid, rows, bin, prior, model, live, sliding};
    const result = decodeCandidate(best, context);
    // Offline evaluation only. Never override a live lock or a manual tune.
    if (alternatives && !receiver && !live && !fixed && (!result || result.score < threshold(x.length))) {
        const second = candidates.filter(c => c !== best).sort((a,b) => b.score - a.score)[0];
        alternatives.frequency = second ? decodeCandidate(second, context) : null;
        alternatives.speed = decodeCandidate(best, context, true);
    }
    return result;
}

function decodeCandidate(best, context, alternateSpeed = false) {
    const {x, mid, rows, bin, prior, model, live, sliding} = context;
    const hypotheses = alternateSpeed ? [] : null;
    let top = 0,
        text = '',
        unit = 0;
    for (let u = 5; u <= 52; u *= 1.12) {
        const [score, raw] = solve(best.q, u);
        const merit = score - (prior && prior.unit ? 4 * Math.log(u / prior.unit) ** 2 : 0);
        if (hypotheses) hypotheses.push({u, merit});
        if (merit > top) {
            top = merit;
            text = raw;
            unit = u;
        }
    }
    if (!text) return null;
    if (hypotheses) {
        const other = hypotheses.filter(h => Math.abs(Math.log(h.u / unit)) > Math.log(1.3))
            .sort((a,b) => b.merit - a.merit)[0];
        if (!other) return null;
        unit = other.u;
    }
    const bandwidth = 1 / (1 + (unit / 8) ** 6);
    const refined = demod(x, best.center, best.drift, mid, best.power, bandwidth, best.beat, model);
    if (!refined) return null;
    best = refined;
    const events = [];
    solve(best.q, unit, events);
    const timing = estimateTiming(events.reverse(), unit, prior);
    if (!timing) return null;
    const decoded = hsmm.decode(best.q, timing, rev);
    text = decoded.text;
    if (!text) return null;
    const features = quality(best, decoded, timing);
    unit = timing.unit;
    // A live window can cut a mark in half. Never present those edges as complete characters.
    if (live) {
        const margin = Math.ceil(3 * unit);
        if (sliding && best.q.subarray(0, margin).some(v => v > 0)) text = '…' + text.slice(1);
        if (best.q.subarray(-margin).some(v => v > 0)) text = text.slice(0, -1) + '…';
        if (!text.replace(/[ …]/g, '')) return null;
    }
    const score = confidence(features, octaveEvidence(rows, best, mid, bin));
    // Calibrated for character identity AND temporal overlap on mixed clips.
    // Keep this separate from signal detection and the displayed text.
    const characters = decoded.characters.filter(c => text.slice(c.index, c.index + c.value.length) === c.value);
    for (const c of characters) {
        const logit = -6.3508684 + score * (4.00844002 + 3.74539767 * c.confidence);
        c.matchScore = c.confidence > 0 ? 1 / (1 + Math.exp(-logit)) : 0;
    }
    return {
        hz: Math.round(best.hz),
        drift: best.drift,
        wpm: Math.round(240 / unit),
        text,
        // Omit partial characters replaced by ellipses at a window edge.
        characters,
        sigmaHz: best.sigmaHz,
        sigmaWpm: 240 / unit * timing.sigma,
        spacing: timing.spacing,
        features,
        uncertainty: decoded.uncertainty,
        score
    };
}
// Require more evidence until at least eight seconds are available.
const threshold = samples => samples < 64000 ? .72 : .60;
if (typeof module !== 'undefined') module.exports = {
    review,
    Receiver,
    smoothState,
    estimateTiming,
    solve,
    threshold
};
else {
    const receiver = new Receiver();
    self.onmessage = function({
        data
    }) {
        if (data.live) return self.postMessage(receiver.push(data.samples, data.end, data.fixed));
        receiver.reset();
        const r = review(data.samples, data.fixed);
        self.postMessage(r && r.score >= threshold(data.samples.length) ? r : null);
    };
}
