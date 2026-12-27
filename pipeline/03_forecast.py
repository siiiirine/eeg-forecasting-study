"""Roll every model over every recording; save per-window, per-channel scores.

A window is 8 s of context followed by the 1 s being forecast. Seizure recordings get a window
every 4 s, seizure-free ones every 8 s. Finished recordings are skipped, so a run can resume."""
import json, sys, time
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import models as M
from common import CHANNELS, CTX, FS, HOR, Q, WORK, load, manifest, recordings


def score(q, y):
    """MAE of the median, CRPS approximation (2 x mean pinball), 80% interval coverage."""
    d = y[..., None] - q
    pin = np.maximum(Q * d, (Q - 1) * d).mean((1, 2)) * 2
    return np.abs(d[..., 4]).mean(1), pin, ((y >= q[..., 0]) & (y <= q[..., -1])).mean(1)


def run(job):
    rec, quiet, stride = job; f = WORK / f"scores_{rec}.npz"
    if f.exists():
        return rec, 0, 0
    import torch; torch.set_num_threads(2)
    P = json.loads((WORK / f"classical_{quiet}.json").read_text()); t0 = time.time(); x = load(rec)
    T = np.arange(8, x.shape[1] // FS - 1, stride)
    out = {m: np.zeros((3, len(T), len(CHANNELS)), "float32") for m in M.MODELS}
    base = np.zeros((2, len(T), len(CHANNELS)), "float32")
    for ch in range(len(CHANNELS)):
        c = np.stack([x[ch, t * FS - CTX:t * FS] for t in T]).astype(float)
        y = np.stack([x[ch, t * FS:t * FS + HOR] for t in T])
        base[0, :, ch] = c.std(1)                                 # context amplitude
        base[1, :, ch] = np.abs(np.diff(y, axis=1)).mean(1)       # line length, a classic seizure feature
        p = {k: np.asarray(v) if k in ("phi", "theta") else v for k, v in P[ch].items()}
        for m in M.MODELS:
            out[m][:, :, ch] = score(getattr(M, m)(c, p=p), y)
    np.savez(f.with_name("tmp_" + f.name), t=T, base=base, **out); f.with_name("tmp_" + f.name).replace(f)
    return rec, len(T), time.time() - t0


if __name__ == "__main__":
    man = manifest(); jobs = [(r, man[p]["quiet"], 4 if s else 8) for p, r, s in recordings()]
    if len(sys.argv) > 1: jobs = [j for j in jobs if j[0] in sys.argv[1:]]
    t0 = time.time()
    with ProcessPoolExecutor(5) as ex:                            # 5 x 2 threads beat 1 x 8 by about 1.5x
        for i, (r, n, s) in enumerate(ex.map(run, jobs), 1):
            print(f"{i}/{len(jobs)} {r} {n} windows {s:.0f} s, elapsed {(time.time() - t0) / 60:.0f} min", flush=True)
