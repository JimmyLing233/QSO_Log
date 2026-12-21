import json
import pathlib
import sys
import wave

import numpy as np


def candidates(x):
    t = np.arange(len(x)) / 8000
    a = np.lib.stride_tricks.sliding_window_view(x, 2400)[::800]
    f = np.abs(np.fft.rfft(a * np.hanning(2400), 4000))[:, :1400]
    base = np.median(f[:, 150:800], axis=1)[:, None] + 1e-6
    f = np.log1p(f / base)
    times = np.arange(len(a)) * 0.1 + 0.15
    idx = np.arange(160, 1051)
    curves = np.arange(-5, 5.1, 0.25)
    scores = np.array(
        [
            np.mean(
                f[
                    np.arange(len(a))[:, None],
                    idx + np.rint((times[:, None] - times.mean()) * v / 2).astype(int),
                ],
                axis=0,
            )
            for v in curves
        ]
    )
    top = scores.max(0)
    ret = []
    for i in range(4):
        k = top.argmax()
        v = curves[scores[:, k].argmax()]
        hz = int(idx[k] * 2)
        power = top[k]
        top[max(0, k - 15) : k + 16] = 0
        if power < 1.28:
            break
        # Demodulate a drifting tone; project onto the local coherent phase.
        z = x * np.exp(-2j * np.pi * t * (hz + v * (t / 2 - times.mean())))
        z = z[: len(z) // 40 * 40].reshape(-1, 40).mean(1)

        def smooth(x, n):
            return np.convolve(x, np.ones(n) / n, "same")

        z = smooth(z, 5)
        ref = smooth(z, 49)
        e = (z * np.conj(ref)).real / (abs(ref) + 1e-9)
        gain = smooth(abs(z), 121)
        e = e / (gain + 0.4 * np.median(gain) + 1e-9)
        l, h = np.percentile(e, [15, 85])
        mid = (l + h) * 0.5
        q = np.clip((e - mid) / (h - l + 1e-8) * 4, -2, 2)
        # A narrow line alone could be a carrier. Require Morse-like timing too.
        coherence = abs(ref).mean() / (abs(z).mean() + 1e-9)
        contrast = (h - l) / (h + 1e-6)
        score = key_strength(q) * coherence * min(power, 4) * min(1, contrast)
        ret.append((float(score), hz, float(v), q.tolist()))
    return sorted(ret, reverse=True)


def key_strength(q):
    s = np.convolve(q, [0.25, 0.5, 0.25], "same") > 0
    b = np.flatnonzero(np.diff(s))
    L = np.diff(b)
    if len(L) < 6:
        return 0
    u = np.arange(4.0, 36.0, 0.5)
    r = L[:, None] / u
    p = np.maximum(
        np.exp(-0.5 * ((r - 1) / 0.25) ** 2), np.exp(-0.5 * ((r - 3) / 0.65) ** 2)
    )
    two = np.exp(-0.5 * ((r - 2) / 0.31) ** 2)
    return float(((p - 0.8 * two).mean(0)).max())


def main(directory):
    import time

    for p in sorted(pathlib.Path(directory).glob("*.wav")):
        with wave.open(str(p)) as w:
            if (w.getnchannels(), w.getframerate(), w.getsampwidth()) != (1, 8000, 2):
                raise ValueError(f"{p}: expected mono 8 kHz PCM16")
            if not 8000 <= w.getnframes() <= 8000 * 120:
                raise ValueError(f"{p}: use 1-120 second clips")
            x = np.frombuffer(w.readframes(w.getnframes()), "<i2") / 32768
        start = time.perf_counter()
        tracks = candidates(x)
        print(
            json.dumps([p.name, tracks[:1], time.perf_counter() - start, len(x) / 8000])
        )


if __name__ == "__main__":
    main(sys.argv[1])
