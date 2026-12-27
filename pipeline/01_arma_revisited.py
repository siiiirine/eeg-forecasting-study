"""Redo the notebook's ARMA selection with and without an anti-alias filter."""
import json, warnings
import numpy as np
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import firwin, filtfilt, welch
from common import raw, WORK
warnings.filterwarnings("ignore")
ORDERS = [(1,0),(2,0),(3,0),(4,0),(0,1),(0,2),(0,3),(1,1),(1,2),(2,1),(2,2)]


def fit(a):
    from statsmodels.tsa.arima.model import ARIMA
    x, (p, q) = a
    r = ARIMA(x, order=(p, 0, q)).fit()
    return dict(model=f"ARMA({p},{q})", aic=r.aic, bic=r.bic, r2=1 - np.var(r.resid[5:]) / np.var(x))


def main():
    x = raw("chb01_01", ["FP1-F7"])[0]
    naive = x[::25]
    clean = filtfilt(firwin(501, 4.5, fs=256), 1, x)[::25]
    n = 3062                                           # same length as the notebook window
    out = {}
    with ProcessPoolExecutor(6) as ex:
        for k, s in [("no_filter", naive[:n]), ("filtered", clean[:n])]:
            out[k] = sorted(ex.map(fit, [(s, o) for o in ORDERS]), key=lambda d: d["aic"])
    f, p = welch(x[:300 * 256], 256, nperseg=1024)
    out["power_above_nyquist"] = float(p[(f > 5.12) & (f < 70)].sum() / p[(f > 0.5) & (f < 70)].sum())
    f1, p1 = welch(naive[:n], 10.24, nperseg=256); f2, p2 = welch(clean[:n], 10.24, nperseg=256)
    out["psd"] = dict(f=f1.tolist(), no_filter=p1.tolist(), filtered=p2.tolist())
    (WORK / "arma.json").write_text(json.dumps(out))
    for k in ("no_filter", "filtered"):
        print(k, [(d["model"], round(d["aic"], 1), round(d["r2"], 3)) for d in out[k][:3]])
    print("power above 5.12 Hz:", round(out["power_above_nyquist"], 3))


if __name__ == "__main__":
    main()
