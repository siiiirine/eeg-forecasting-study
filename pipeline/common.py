"""Shared paths, montage and signal loading."""
import json, os
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("EEG_DATA_DIR", ROOT / "data"))
WORK = Path(os.environ.get("EEG_WORK_DIR", ROOT / "work"))
SITE = ROOT / "site"
WORK.mkdir(parents=True, exist_ok=True)

FS = 64                      # Hz after anti-aliased resampling
CTX, HOR = 8 * FS, FS        # 8 s of context, 1 s forecast
MANIFEST = Path(__file__).with_name("manifest.json")   # chosen recordings and seizure times
CHANNELS = ["FP1-F7", "F7-T7", "T7-P7", "P7-O1", "FP1-F3", "F3-C3", "C3-P3", "P3-O1",
            "FP2-F4", "F4-C4", "C4-P4", "P4-O2", "FP2-F8", "F8-T8", "T8-P8", "P8-O2",
            "FZ-CZ", "CZ-PZ"]
Q = np.round(np.arange(0.1, 0.91, 0.1), 1)


def manifest():
    return json.loads(MANIFEST.read_text())


def recordings():
    """[(patient, record, seizures)], the seizure-free recording of each patient first."""
    return [(p, r, s) for p, m in manifest().items() for r, s in [(m["quiet"], []), *m["seizure"].items()]]


def raw(rec, channels=CHANNELS):
    """Raw 256 Hz signal in microvolts, channels x samples."""
    import mne
    r = mne.io.read_raw_edf(DATA / f"{rec}.edf", verbose="ERROR")
    # T8-P8 appears twice in this montage; MNE renames the copies T8-P8-0 / T8-P8-1.
    have = {c.upper(): c for c in r.ch_names}
    names = [have.get(c) or have[c + "-0"] for c in channels]
    return r.get_data(picks=names) * 1e6


def load(rec):
    """0.5-25 Hz, 64 Hz signal in microvolts (cached)."""
    f = WORK / f"sig_{rec}.npy"
    if not f.exists():
        from scipy.signal import butter, resample_poly, sosfilt
        x = resample_poly(raw(rec), 1, 4, axis=1)          # includes an anti-alias FIR
        # Causal filter: a zero-phase one would leak the future into the forecast context.
        x = sosfilt(butter(4, [0.5, 25], "bandpass", fs=FS, output="sos"), x, axis=1)
        np.save(f, x.astype("float32"))
    return np.load(f)
