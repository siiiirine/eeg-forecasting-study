"""How fast does foresight fade? Error at each lead time, relative to guessing the context mean.

Seizure-free windows from the second half of each patient's seizure-free recording (not used for fitting)."""
import json
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import models as M
from common import CHANNELS, CTX, FS, HOR, WORK, load, manifest

SHOW = ("arma", "local_ar", "chronos")


def one(rec):
    import torch; torch.set_num_threads(2)
    P = json.loads((WORK / f"classical_{rec}.json").read_text()); x = load(rec); ts = range(1900, x.shape[1] // FS - 1, 80)
    err = {m: 0 for m in ("mean", *SHOW)}
    for ch in range(len(CHANNELS)):
        c = np.stack([x[ch, t * FS - CTX:t * FS] for t in ts]).astype(float); y = np.stack([x[ch, t * FS:t * FS + HOR] for t in ts])
        p = {k: np.asarray(v) if k in ("phi", "theta") else v for k, v in P[ch].items()}
        for m in err: err[m] = err[m] + np.abs(getattr(M, m)(c, p=p)[..., 4] - y).sum(0)
    return {m: err[m] / err["mean"] for m in SHOW}


if __name__ == "__main__":
    with ProcessPoolExecutor(5) as ex:
        R = list(ex.map(one, [m["quiet"] for m in manifest().values()]))
    b = np.random.default_rng(0).integers(0, len(R), (5000, len(R))); out = {}
    for m in SHOW:
        v = np.stack([r[m] for r in R]); lo, hi = np.percentile(v[b].mean(1), [2.5, 97.5], axis=0)
        out[m] = dict(mean=v.mean(0).round(3).tolist(), lo=lo.round(3).tolist(), hi=hi.round(3).tolist())
        print(m, {f"{round((i + 1) * 1000 / FS)} ms": [out[m][k][i] for k in ("mean", "lo", "hi")] for i in (0, 1, 3, 7, 15, 31, 63)})
    (WORK / "horizon.json").write_text(json.dumps(out))
