/* Explicit-duration semi-Markov decoder. Boundary states are ready-to-key,
 * mark-ended and idle. Each edge emits a dot, dash, intra-character gap,
 * letter gap, word gap or an idle frame. Equal rows of the segment transition
 * matrix share a boundary, so inference needs just three cells per frame.
 * Scores are relative to key-up. Time is in 5 ms frames. */
'use strict';
(function(root) {
    const names = ['.', '-', '', ' ', '/', 'idle', 'start', 'pause'];
    const logAdd = (a, b) => a === -Infinity ? b : b === -Infinity ? a : Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b)));

    function distribution(mean, width, mass) {
        // Discrete lognormal, truncated and normalized before applying the state prior.
        const low = Math.max(1, Math.floor(mean * .36)),
            high = Math.ceil(mean * 2.1);
        const logs = new Float64Array(high + 1);
        let sum = 0;
        for (let d = low; d <= high; d++) {
            const z = Math.log(d / mean) / width;
            logs[d] = -.5 * z * z - Math.log(d);
            sum += Math.exp(logs[d]);
        }
        const offset = Math.log(mass / sum);
        for (let d = low; d <= high; d++) logs[d] += offset;
        return {
            low,
            high,
            logs
        };
    }

    function decode(q, timing, rev) {
        const n = q.length,
            size = 3 * (n + 1),
            integral = new Float64Array(n + 1);
        for (let t = 0; t < n; t++) integral[t + 1] = integral[t] + q[t];
        // Quantize only the duration cache, never the observations.
        const cache = new Map(),
            kernels = [];
        const ratio = Math.min(4.5, Math.max(2, timing.ratio)),
            spacing = Math.min(5, timing.spacing);
        let j = 0;
        for (let t = 0; t < n; t++) {
            while (j + 1 < timing.centers.length && 2 * t > timing.centers[j] + timing.centers[j + 1]) j++;
            const unit = Math.min(56, Math.max(4, Math.round(timing.units[j] * 2) / 2));
            if (!cache.has(unit)) cache.set(unit, [
                distribution(unit, .29, .55), distribution(unit * ratio, .29, .45),
                distribution(unit, .29, .63), distribution(3 * unit * spacing, .27, .175),
                distribution(7 * unit * spacing, .27, .175)
            ]);
            kernels.push(cache.get(unit));
        }
        const make = () => new Float64Array(size).fill(-Infinity);
        const alpha = make(),
            beta = make(),
            best = make(),
            parent = new Int32Array(size).fill(-1),
            kind = new Uint8Array(size);
        // Order at each time: mark-ended -> idle -> ready. No epsilon cycles.
        const start = 1,
            end = 3 * n + 1;
        alpha[start] = best[start] = 0;
        const idle = Math.log(.99),
            begin = Math.log(.01),
            pause = Math.log(.02);
        const occupancy = new Float64Array(n + 1);
        // Difference arrays for the marginal type at each frame. Dash is
        // occupancy minus dot, and a boundary is neither a mark nor an intra gap.
        const dot = new Float64Array(n + 1), intra = new Float64Array(n + 1);
        let backward = false,
            logZ;

        function edge(from, to, k, w) {
            if (!backward) {
                alpha[to] = logAdd(alpha[to], alpha[from] + w);
                if (best[from] + w > best[to]) {
                    best[to] = best[from] + w;
                    parent[to] = from;
                    kind[to] = k;
                }
            } else {
                const v = beta[to] + w;
                beta[from] = logAdd(beta[from], v);
                if (k <= 2) {
                    const prob = Math.exp(alpha[from] + v - logZ);
                    const left = Math.floor(from / 3), right = Math.floor(to / 3);
                    const channel = k === 2 ? intra : occupancy;
                    channel[left] += prob;
                    channel[right] -= prob;
                    if (k === 0) {
                        dot[left] += prob;
                        dot[right] -= prob;
                    }
                }
            }
        }

        function segments(t, k) {
            const model = kernels[t][k],
                last = Math.min(n - t, model.high);
            const mark = k < 2,
                from = t * 3 + (mark ? 2 : 0);
            for (let d = model.low; d <= last; d++) {
                const ll = mark ? integral[t + d] - integral[t] : 0;
                edge(from, (t + d) * 3 + (mark ? 0 : 2), k, model.logs[d] + ll);
            }
        }

        function visit(t) {
            const i = 3 * t;

            if (t < n) {
                if (backward) {
                    segments(t, 0);
                    segments(t, 1);
                    edge(i + 1, i + 2, 6, begin);
                }
                if (!backward) edge(i, i + 1, 7, pause);
                edge(i + 1, i + 4, 5, idle);
                for (let k = 2; k < 5; k++) segments(t, k);
                if (!backward) {
                    edge(i + 1, i + 2, 6, begin);
                    segments(t, 0);
                    segments(t, 1);
                }
            }
            if (backward || t === n) edge(i, i + 1, 7, pause);
        }
        for (let t = 0; t <= n; t++) visit(t);
        logZ = alpha[end];
        beta[end] = 0;
        backward = true;
        // Same-time pause edges must follow evaluation of the idle suffix.
        for (let t = n; t >= 0; t--) visit(t);
        const path = [];
        for (let i = end; parent[i] >= 0; i = parent[i]) {
            const k = kind[i];
            if (k !== 5 && k !== 6) path.push({
                type: names[k],
                start: Math.floor(parent[i] / 3),
                end: Math.floor(i / 3)
            });
        }
        let code = '',
            text = '',
            on = 0,
            entropy = 0;
        for (let t = 0; t < n; t++) {
            if (t) {
                dot[t] += dot[t - 1];
                intra[t] += intra[t - 1];
            }
            on += occupancy[t];
            const p = Math.min(1, Math.max(0, on));
            occupancy[t] = p;
            entropy += 4 * p * (1 - p);
        }
        occupancy[n] = 0;
        // Conservative evidence score, not a calibrated probability of a
        // correct letter. Use segment centers to tolerate uncertain edges.
        const characters = [];
        let startFrame = 0, endFrame = 0, support = 1;
        for (const e of path.reverse()) {
            const t = (e.start + e.end) >> 1;
            if (e.type === '.' || e.type === '-') {
                if (!code) startFrame = e.start;
                endFrame = e.end;
                support = Math.min(support, e.type === '.' ? dot[t] : occupancy[t] - dot[t]);
                code += e.type;
            } else if (e.type === '') {
                support = Math.min(support, intra[t]);
            } else if (code) {
                const boundary = e.type === 'pause' ? 1 : 1 - occupancy[t] - intra[t];
                const value = rev[code] || '?';
                characters.push({value, index: text.length, startFrame, endFrame,
                    confidence: rev[code] ? Math.max(0, Math.min(support, boundary)) : 0});
                text += value;
                code = '';
                support = boundary;
                if (e.type === '/' || e.type === 'pause') text += ' ';
            }
        }
        return {
            text: text.trim(),
            characters,
            path,
            posterior: occupancy,
            uncertainty: entropy / n,
            logZ,
            reverseZ: beta[start],
            viterbi: best[end],
            idleProbability: Math.exp(n * idle - logZ)
        };
    }
    const api = {
        decode
    };
    if (typeof module !== 'undefined') module.exports = api;
    else root.CWSemiMarkov = api;
})(globalThis);
