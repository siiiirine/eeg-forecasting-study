"""Forecasters. Each takes contexts (n, CTX) and returns quantiles (n, HOR, len(Q))."""
import numpy as np
from scipy.signal import lfilter
from scipy.stats import norm
from common import CTX, HOR, Q

Z = norm.ppf(Q)
MODELS = ["mean", "persistence", "arma", "arma_garch", "local_ar", "chronos"]
AR_ORDER = 16


def _gauss(mu, sd):
    return (mu[..., None] + sd[..., None] * Z).astype("float32")


def psi_weights(phi, theta, h=HOR):
    return lfilter(np.r_[1, theta], np.r_[1, -phi], np.r_[1.0, np.zeros(h - 1)])


def mean(c, **_):
    return _gauss(np.repeat(c.mean(1, keepdims=True), HOR, 1), np.repeat(c.std(1, keepdims=True), HOR, 1))


def persistence(c, **_):
    # Random-walk spread estimated from the context's own h-step differences.
    sd = np.stack([(c[:, h:] - c[:, :-h]).std(1) for h in range(1, HOR + 1)], 1)
    return _gauss(np.repeat(c[:, -1:], HOR, 1), sd)


def _arma_core(c, p):
    """Point forecast and in-context innovations for fixed ARMA parameters."""
    phi, theta, mu = p["phi"], p["theta"], p["mu"]
    x = c - mu
    e = lfilter(np.r_[1, -phi], np.r_[1, theta], x, axis=1)
    hist, eh = [x[:, -i - 1] for i in range(len(phi))], [e[:, -i - 1] for i in range(len(theta))]
    out = []
    for _ in range(HOR):
        y = sum(a * v for a, v in zip(phi, hist)) + sum(b * v for b, v in zip(theta, eh))
        out.append(y); hist = [y] + hist[:-1]; eh = [np.zeros_like(y)] + eh[:-1]
    return np.stack(out, 1) + mu, e


def arma(c, p, **_):
    m, _e = _arma_core(c, p)
    sd = np.sqrt(np.cumsum(psi_weights(p["phi"], p["theta"]) ** 2) * p["sigma2"])
    return _gauss(m, np.broadcast_to(sd, m.shape))


def arma_garch(c, p, **_):
    """Same point forecast as ARMA; the spread follows a GARCH(1,1) variance."""
    m, e = _arma_core(c, p)
    w, a, b = p["omega"], p["alpha"], p["beta"]
    lr = w / max(1 - a - b, 1e-3)
    s2 = np.full(len(c), lr)
    for t in range(64, CTX):                     # skip the filter's start-up transient
        s2 = w + a * e[:, t] ** 2 + b * s2
    v = np.stack([lr + (a + b) ** k * (s2 - lr) for k in range(HOR)], 1)
    psi2 = psi_weights(p["phi"], p["theta"]) ** 2
    var = np.stack([(psi2[:h + 1][::-1] * v[:, :h + 1]).sum(1) for h in range(HOR)], 1)
    return _gauss(m, np.sqrt(np.maximum(var, 1e-6)))


def local_ar(c, **_):
    """AR(16) refitted by Yule-Walker on every 8 s context, so it adapts like Chronos does."""
    mu = c.mean(1, keepdims=True); x = c - mu; n = c.shape[1]
    r = np.stack([(x[:, :n - k] * x[:, k:]).sum(1) / n for k in range(AR_ORDER + 1)], 1)
    idx = np.abs(np.subtract.outer(np.arange(AR_ORDER), np.arange(AR_ORDER)))
    R = r[:, idx] + (1e-4 * r[:, :1, None] + 1e-6) * np.eye(AR_ORDER)
    phi = np.linalg.solve(R, r[:, 1:, None])[..., 0]
    s2 = np.maximum(r[:, 0] - (phi * r[:, 1:]).sum(1), 1e-6)
    h = x[:, ::-1][:, :AR_ORDER].copy(); ph = np.zeros_like(h); out, psi = [], [np.ones(len(c))]
    ph[:, 0] = 1
    for k in range(HOR):
        y = (phi * h).sum(1); out.append(y); h = np.c_[y, h[:, :-1]]
        z = (phi * ph).sum(1); psi.append(z); ph = np.c_[z, ph[:, :-1]]
    sd = np.sqrt(np.cumsum(np.stack(psi[:HOR], 1) ** 2, 1) * s2[:, None])
    return _gauss(np.stack(out, 1) + mu, sd)


_pipe = {}


def chronos(c, name="amazon/chronos-3-mini", batch=64, **_):
    # The three test-time extras (mirrored, differenced and 4x-upsampled passes) are off: on 108
    # held-out windows they improved MAE by under 0.5% and cost about 7x the compute.
    import torch
    from chronos import Chronos3Pipeline
    if name not in _pipe:
        _pipe[name] = Chronos3Pipeline.from_pretrained(name, device_map="cpu")
    q, _m = _pipe[name].predict_quantiles(torch.tensor(np.asarray(c)[:, None, :], dtype=torch.float32),
                                          prediction_length=HOR, quantile_levels=[float(v) for v in Q],
                                          batch_size=batch, symmetric_averaging=False,
                                          trend_differencing=False, context_upsampling=False)
    return np.stack([np.asarray(v)[0] for v in q]).astype("float32")
