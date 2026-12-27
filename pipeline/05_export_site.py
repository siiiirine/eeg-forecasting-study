"""Precompute everything the static site needs into site/data.js."""
import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
import models as M
from common import CHANNELS, CTX, FS, HOR, Q, SITE, WORK, load, manifest

MAN = manifest(); SHOW = ["arma", "local_ar", "chronos"]
R = lambda a, d=1: np.round(np.asarray(a, float), d).tolist()


def par(p, ch):
    f = json.loads((WORK / f"classical_{MAN[p]['quiet']}.json").read_text())[ch]
    return {k: np.asarray(v) if k in ("phi", "theta") else v for k, v in f.items()}


def windows(x, ch, ts):
    return (np.stack([x[ch, t * FS - CTX:t * FS] for t in ts]).astype(float), np.stack([x[ch, t * FS:t * FS + HOR] for t in ts]))


def crps(q, y):
    d = y[..., None] - q; return np.maximum(Q * d, (Q - 1) * d).mean((1, 2)) * 2


def replay(job):
    """One seizure with 90 s before and 60 s after, scored every second against the patient's normal range."""
    import torch; torch.set_num_threads(3)
    p, why = job; rec, szs = next(iter(MAN[p]["seizure"].items())); s, e = szs[0]; x = load(rec)
    a, b = max(8, s - 90), min(e + 60, x.shape[1] // FS - 1); ts = list(range(a, b)); ref = np.load(WORK / f"scores_{MAN[p]['quiet']}.npz")
    def z(v, base):
        base = np.log(base + .1); md = np.median(base, 0); return (np.log(v + .1) - md) / max(np.median(np.abs(base - md)) * 1.4826, .02)
    sur = {m: [] for m in SHOW + ["amplitude"]}
    for ch in range(len(CHANNELS)):
        c, y = windows(x, ch, ts)
        for m in SHOW: sur[m].append(z(crps(getattr(M, m)(c, p=par(p, ch)), y), ref[m][1][:, ch]))
        sur["amplitude"].append(z(c.std(1), ref["base"][0][:, ch]))
    return dict(patient=p, record=rec, why=why, t0=a, start=s, end=e, n=len(ts), fs=32, surprise={m: R(v, 1) for m, v in sur.items()},
                signal={CHANNELS[ch]: R(x[ch, a * FS:b * FS:2], 0) for ch in range(len(CHANNELS))})


def examples():
    """One random seizure-free window from each of four random patients (fixed seed, first draw kept)."""
    rng = np.random.default_rng(3); out = []
    for p in rng.choice(list(MAN), 4, replace=False):
        x = load(MAN[p]["quiet"]); t, ch = int(rng.integers(1900, x.shape[1] // FS - 2)), int(rng.integers(len(CHANNELS)))
        c, y = windows(x, ch, [t])
        out.append(dict(patient=str(p), channel=CHANNELS[ch], context=R(c[0, -FS:]), truth=R(y[0]),
                        **{m: R(getattr(M, m)(c, p=par(p, ch))[0][:, [0, 4, 8]].T) for m in SHOW}))
    return out


if __name__ == "__main__":
    res = json.loads(Path(__file__).with_name("results.json").read_text())
    a = np.array(res["detection"]["chronos:surprise"]["auc"]["by_patient"]); o = np.argsort(a); P = list(MAN)
    # chosen by rule: how well Chronos surprise separates each patient's seizures
    jobs = [(P[o[len(o) // 2]], "typical patient"), (P[o[-1]], "clearest patient"), (P[o[0]], "hardest patient")]
    with ProcessPoolExecutor(3) as ex: reps = list(ex.map(replay, jobs))
    data = dict(channels=CHANNELS, patients=P, results=res, arma=json.loads((WORK / "arma.json").read_text()),
                horizon=json.loads((WORK / "horizon.json").read_text()), replays=reps, examples=examples())
    f = SITE / "data.js"; f.write_text("window.EEG=" + json.dumps(data, separators=(",", ":")) + ";\n")
    print("wrote", f.name, f.stat().st_size // 1024, "KB", jobs)
