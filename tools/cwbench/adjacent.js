'use strict';

// Estimate a phase-coherent keyed interferer from its strongest frames.
// Refine the coarse FFT bin before subtracting the estimated key envelope.
function cancelAdjacent(re, im, beat, mean) {
    const n = re.length;
    const mag = re.map((v,i) => Math.hypot(v, im[i]));
    const threshold = mag.slice().sort()[Math.floor(.93 * n)] * .49;
    let best = 0, freq = beat;
    for (let j = -40; j <= 40; j++) {
        const f = beat + j * .05;
        let a = 0, b = 0;
        for (let i = 0; i < n; i++) {
            if (mag[i] < threshold) continue;
            const phase = 2 * Math.PI * f * i / 200;
            a += re[i]*Math.cos(phase) + im[i]*Math.sin(phase);
            b += im[i]*Math.cos(phase) - re[i]*Math.sin(phase);
        }
        if (a*a+b*b > best) {
            best = a*a+b*b;
            freq = f;
        }
    }
    const cs = re.map((_, i) => Math.cos(2 * Math.PI * freq * i / 200));
    const sn = re.map((_, i) => Math.sin(2 * Math.PI * freq * i / 200));
    const mask = mag.map(v => Number(v > threshold));
    const weight = mean(mask, 161);
    const a = mean(re.map((v,i) => mask[i]*(v*cs[i]+im[i]*sn[i])),161);
    const b = mean(re.map((v,i) => mask[i]*(im[i]*cs[i]-v*sn[i])),161);
    for (let i=0; i<n; i++) {
        if (!mask[i] || !weight[i]) continue;
        re[i] -= (a[i]*cs[i]-b[i]*sn[i])/weight[i];
        im[i] -= (a[i]*sn[i]+b[i]*cs[i])/weight[i];
    }
}

function predict(lock, receiver, rows, peaks, bin, mid, seconds) {
    // The global peak search suppresses ±16 bins around its winner.
    // Preserve the predicted station when a nearby stronger peak masks it.
    if (lock) {
        const center = lock.hz + lock.drift * (receiver.end / 8000 - lock.seen - mid);
        const k = Math.round(center / bin);
        // Compare linear power on the fresh frames only. Summed log
        // magnitudes can put the maximum between two alternating keys.
        const energy = new Float64Array(49);
        for (let i = 0; i < rows.length; i++) {
            if (i * .1 + 1e-6 < seconds - receiver.fresh) continue;
            const shift = Math.round((i * .1 + .15 - mid) * lock.drift / bin);
            for (let j = -24; j <= 24; j++)
                energy[j + 24] += Math.expm1(rows[i][k + j + shift] || 0) ** 2;
        }
        const near = k + energy.indexOf(Math.max(...energy)) - 24;
        const beat = near * bin - center;
        if (Math.abs(beat) >= 12 && Math.abs(beat) <= 32 && peaks[k] / rows.length >= 1.28) {
            return {center, drift: lock.drift, power: peaks[k] / rows.length, beat};
        }
    }
}
module.exports = { predict, cancelAdjacent };
