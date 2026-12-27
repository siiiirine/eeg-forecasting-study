"""Benchmark the forecasters across patients, then ask whether forecast surprise marks seizures.

The patient is the unit of analysis: scores are averaged within patients first, and
confidence intervals come from resampling patients."""
import json
import numpy as np
from models import MODELS
from common import WORK, manifest

MAN = manifest(); PAT = list(MAN); N = len(PAT)
REC = [r for m in MAN.values() for r in [m["quiet"], *m["seizure"]]]
D = {r: dict(np.load(WORK / f"scores_{r}.npz")) for r in REC}
SZ = {r: s for m in MAN.values() for r, s in m["seizure"].items()}
BOOT = np.random.default_rng(0).integers(0, N, (10000, N)); ST = ("arma", "local_ar", "chronos")


def ci(v):
    v = np.asarray(v, float)
    return dict(mean=v.mean(), ci=np.percentile(v[BOOT].mean(1), [2.5, 97.5]).tolist(), by_patient=v.tolist())


def dist(r):
    """Seconds from each window to the nearest seizure (0 inside one)."""
    t = D[r]["t"]; d = np.full(len(t), 1e9)
    for s, e in SZ.get(r, []):
        d = np.minimum(d, np.where(t < s, s - t, np.where(t >= e, t - e + 1, 0)))
    return d


def quiet(r):
    """At least 5 min from any seizure, and outside the half hour used for fitting."""
    return dist(r) > 300 if r in SZ else D[r]["t"] >= 1810


def pooled(p, m, k):
    """Patient mean of score k (0 MAE, 1 CRPS, 2 coverage): recordings weigh by quiet time."""
    rs = [MAN[p]["quiet"], *MAN[p]["seizure"]]
    v = [(D[r][m][k][quiet(r)].mean(), quiet(r).sum() * (D[r]["t"][1] - D[r]["t"][0])) for r in rs if quiet(r).any()]
    return np.average([a for a, _ in v], weights=[b for _, b in v])


def benchmark():
    crps = {m: np.array([pooled(p, m, 1) for p in PAT]) for m in MODELS}
    out = {m: dict(skill=ci(1 - crps[m] / crps["mean"]), mae=float(np.mean([pooled(p, m, 0) for p in PAT])),
                   crps=float(crps[m].mean()), cover80=float(np.mean([pooled(p, m, 2) for p in PAT]))) for m in MODELS}
    g = 1 - crps["chronos"] / crps["local_ar"]
    out["chronos_vs_local_ar"] = dict(**ci(g), wins=int((g > 0).sum()), n=N)
    return out


def ictal():
    """Error growth inside each seizure, raw and relative to guessing the context mean."""
    rows = []
    for p in PAT:
        for r, szs in MAN[p]["seizure"].items():
            q = quiet(r); t = D[r]["t"]
            for s, e in szs:
                w = (t >= s) & (t < e)
                if not w.any(): continue
                growth = lambda a: float(np.exp(np.log((a[w].mean(0) + .1) / (a[q].mean(0) + .1)).mean()))
                rows.append(dict(patient=p, record=r, start=s, seconds=e - s, amplitude=growth(D[r]["mean"][0]),
                                 **{m: dict(raw=growth(D[r][m][0]), quiet=float(D[r][m][0][q].sum() / D[r]["mean"][0][q].sum()),
                                            seizure=float(D[r][m][0][w].sum() / D[r]["mean"][0][w].sum())) for m in ST}))
    per = lambda f: [np.mean([f(x) for x in rows if x["patient"] == p]) for p in PAT if any(x["patient"] == p for x in rows)]
    return dict(rows=rows, change={m: ci(per(lambda x: x[m]["seizure"] - x[m]["quiet"])) for m in ST})


def feature(r, name):
    d = D[r]
    if name == "amplitude": return np.log(d["base"][0] + .1)
    if name == "line_length": return np.log(d["base"][1] + .1)
    m, kind = name.split(":")
    if kind == "surprise": return np.log(d[m][1] + .1)
    return np.log((d[m][0] + .1) / (d["mean"][0] + .1))


def series(name, k=4):
    """z-score against the patient's own seizure-free recording, channel mean, causal 16 s average."""
    out = {}
    for p in PAT:
        ref = feature(MAN[p]["quiet"], name); med = np.median(ref, 0); mad = np.maximum(np.median(np.abs(ref - med), 0) * 1.4826, .02)
        for r in MAN[p]["seizure"]:
            z = np.clip((feature(r, name) - med) / mad, -20, 20).mean(1); c = np.cumsum(np.r_[np.zeros(k), z])
            out[r] = (c[k:] - c[:-k]) / np.minimum(np.arange(1, len(z) + 1), k)
    return out


def events(t, above, step=4):
    """SzCORE rules: merge alarms under 90 s apart, split at 5 min."""
    ev = []
    for a in t[above]:
        if ev and a - ev[-1][1] < 90: ev[-1][1] = a + step
        else: ev.append([a, a + step])
    out = []
    for a, b in ev:
        while b - a > 300: out.append([a, a + 300]); a += 300
        out.append([a, b])
    return out


def score(s, thr, p):
    """hits, seizures, false alarms, hours, delays for one patient."""
    hit = n = fa = 0; hrs = 0.; dl = []
    for r, szs in MAN[p]["seizure"].items():
        t = D[r]["t"]; ev = events(t, s[r] > thr); hrs += len(t) * 4 / 3600; n += len(szs)
        for a, b in szs:
            m = [x for x in ev if x[1] > a - 30 and x[0] < b + 60]
            if m: hit += 1; dl.append(float(m[0][0] - a))
        fa += sum(not any(y > a - 30 and x < b + 60 for a, b in szs) for x, y in ev)
    return hit, n, fa, hrs, dl


def auc(s, p):
    rs = MAN[p]["seizure"]; pos = np.concatenate([s[r][dist(r) == 0] for r in rs]); neg = np.sort(np.concatenate([s[r][dist(r) > 60] for r in rs]))
    return float((np.searchsorted(neg, pos, "left") + np.searchsorted(neg, pos, "right")).mean() / 2 / len(neg))


def detect(name, max_fa=0.5):
    """Leave one patient out: sign and threshold come only from the other patients."""
    base = series(name); A = {p: auc(base, p) for p in PAT}; tot = np.zeros(4); dl = []; per = {}
    for p in PAT:
        tr = [x for x in PAT if x != p]; sg = 1 if np.mean([A[x] for x in tr]) >= .5 else -1; s = {k: sg * v for k, v in base.items()}
        grid = np.unique(np.quantile(np.concatenate([s[r] for x in tr for r in MAN[x]["seizure"]]), np.linspace(.8, 1, 150)))
        def rate(g):
            v = [score(s, g, x) for x in tr]; return sum(a[2] for a in v) / sum(a[3] for a in v)
        thr = min(g for g in grid if rate(g) <= max_fa)
        h, n, fa, hr, d = score(s, thr, p); tot += [h, n, fa, hr]; dl += d; per[p] = [h, n, fa]
    return dict(hits=int(tot[0]), n=int(tot[1]), sensitivity=ci([per[p][0] / per[p][1] for p in PAT]), false_alarms=int(tot[2]), hours=tot[3],
                fa_per_hour=tot[2] / tot[3], median_delay=float(np.median(dl)) if dl else None, auc=ci([A[p] for p in PAT]), per_patient=per)


if __name__ == "__main__":
    names = ["amplitude", "line_length"] + [f"{m}:{k}" for k in ("surprise", "relative") for m in ST]
    out = dict(patients=N, recordings=len(REC), hours=float(sum(len(D[r]["t"]) * (D[r]["t"][1] - D[r]["t"][0]) for r in REC) / 3600),
               benchmark=benchmark(), ictal=ictal(), detection={n: detect(n) for n in names})
    A = {n: np.array(out["detection"][n]["auc"]["by_patient"]) for n in names}
    out["auc_line_length_minus_chronos"] = ci(A["line_length"] - A["chronos:surprise"])
    out["auc_chronos_minus_arma"] = ci(A["chronos:surprise"] - A["arma:surprise"])
    from pathlib import Path
    Path(__file__).with_name("results.json").write_text(json.dumps(out, indent=1, default=float))
    f = lambda c: f"{c['mean']:+.3f} [{c['ci'][0]:+.3f}, {c['ci'][1]:+.3f}]"
    print(N, "patients", len(REC), "recordings %.1f h" % out["hours"])
    for m in MODELS:
        b = out["benchmark"][m]; print(f"{m:12s} MAE {b['mae']:.2f} CRPS {b['crps']:.2f} skill {f(b['skill'])} cover {b['cover80']:.3f}")
    c = out["benchmark"]["chronos_vs_local_ar"]; print("chronos vs local AR", f(c), c["wins"], "/", N)
    for m in ST: print("change in relative error during seizure", m, f(out["ictal"]["change"][m]))
    print("amplitude growth per seizure", np.round(np.sort([x["amplitude"] for x in out["ictal"]["rows"]]), 1))
    for n, d in out["detection"].items():
        print(f"{n:18s} {d['hits']}/{d['n']} FA/h {d['fa_per_hour']:.2f} AUC {f(d['auc'])} delay {d['median_delay']}")
    print("AUC line length - chronos", f(out["auc_line_length_minus_chronos"]), "| chronos - arma", f(out["auc_chronos_minus_arma"]))
