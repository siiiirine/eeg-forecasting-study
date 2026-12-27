"""Fit one ARMA + GARCH per patient and channel on the first half hour of the seizure-free recording.

ARMA uses conditional least squares (the start-up residuals are dropped), which is fast
and, with ~110k samples, practically the same as exact likelihood."""
import json, sys
import numpy as np
from concurrent.futures import ProcessPoolExecutor
from scipy.optimize import least_squares
from scipy.signal import lfilter
from common import CHANNELS, FS, WORK, load, manifest
GRID = [(1, 2), (2, 0), (4, 0), (8, 0), (16, 0), (2, 2), (4, 2), (8, 2)]


def css(x, p, q):
    X = np.stack([x[p - i - 1:len(x) - i - 1] for i in range(p)], 1)
    phi0 = np.linalg.lstsq(X, x[p:], rcond=None)[0]
    res = lambda v: lfilter(np.r_[1, -v[:p]], np.r_[1, v[p:]], x)[64:]
    if q == 0:
        return phi0, np.zeros(0), res(phi0)
    lim = np.r_[np.full(p, 6.0), np.full(q, 0.98 if q == 1 else 1.9)]
    def safe(v):
        if np.abs(np.roots(np.r_[1, v[p:]])).max() >= 0.995:      # keep the MA part invertible
            return np.full(len(x) - 64, 1e3)
        return res(v)
    v = least_squares(safe, np.r_[phi0, np.zeros(q)], bounds=(-lim, lim), max_nfev=40).x
    return v[:p], v[p:], res(v)


def fit(rec, ch):
    from arch import arch_model
    x = load(rec)[ch, 60 * FS:1800 * FS].astype(float)
    mu = x.mean(); x = x - mu; best = None
    for p, q in GRID:
        phi, th, e = css(x, p, q)
        if np.abs(np.roots(np.r_[1, -phi])).max() >= 1:
            continue
        bic = len(e) * np.log(e.var()) + (p + q + 2) * np.log(len(e))
        if best is None or bic < best[0]:
            best = (bic, p, q, phi, th, e)
    bic, p, q, phi, th, e = best
    s = max(e.std(), 1e-6); g = arch_model(e / s, mean="Zero", vol="GARCH", p=1, q=1).fit(disp="off").params
    return dict(channel=CHANNELS[ch], order=[p, q], bic=float(bic), mu=float(mu), phi=phi.tolist(), theta=th.tolist(),
                sigma2=float(s ** 2), omega=float(g["omega"] * s ** 2), alpha=float(g["alpha[1]"]), beta=float(g["beta[1]"]))


def job(a):
    return fit(*a)


if __name__ == "__main__":
    recs = [m["quiet"] for m in manifest().values() if len(sys.argv) < 2 or m["quiet"] in sys.argv[1:]]
    recs = [r for r in recs if not (WORK / f"classical_{r}.json").exists()]
    n = len(CHANNELS)
    with ProcessPoolExecutor(6) as ex:
        list(ex.map(load, recs))                                  # filter once, before the workers share it
        res = list(ex.map(job, [(r, ch) for r in recs for ch in range(n)]))
    for i, r in enumerate(recs):
        (WORK / f"classical_{r}.json").write_text(json.dumps(res[i * n:(i + 1) * n]))
        print(r, "fitted", flush=True)
