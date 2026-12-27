"""Pick recordings by a fixed rule, then download them and verify their checksums.

Rule (set before any multi-patient result was seen): every patient with one-hour files in the
standard 18-channel montage, at least one without seizures and two with. For each, take the first
seizure-free file and the first two seizure files. chb21 is excluded: it is chb01, 1.5 years later."""
import hashlib, json, re, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from common import CHANNELS, DATA, MANIFEST

BASE = "https://physionet-open.s3.amazonaws.com/chbmit/1.0.0/"     # PhysioNet's official AWS mirror


def get(path):
    f = DATA / path.split("/")[-1]
    if not f.exists():
        tmp = f.with_name(f.name + ".part")
        for attempt in range(30):                              # time out on stalls and resume where it stopped
            have = tmp.stat().st_size if tmp.exists() else 0
            req = urllib.request.Request(BASE + urllib.parse.quote(path), headers={"Range": f"bytes={have}-"} if have else {})
            try:
                with urllib.request.urlopen(req, timeout=30) as r, open(tmp, "ab" if r.status == 206 else "wb") as o:
                    size = int(r.headers["Content-Length"]) + (have if r.status == 206 else 0)
                    while chunk := r.read(1 << 18): o.write(chunk)
                if tmp.stat().st_size == size: tmp.replace(f); break
            except OSError:
                time.sleep(3)
        else:
            raise RuntimeError(f"could not download {path}")
    return f


def sec(t):
    h, m, s = map(int, t.split(":")); return h * 3600 + m * 60 + s


def files(case):
    """[(file, [(start, end), ...])] for one-hour, standard-montage files."""
    out, chans, fresh = [], [], True
    text = get(f"{case}/{case}-summary.txt").read_text(encoding="utf-8", errors="replace")
    for block in re.split(r"(?=File Name:|Channels changed|Channels in EDF)", text):
        ch = re.findall(r"Channel\s+\d+:\s+(\S+)", block)
        m = re.match(r"File Name:\s*(\S+)", block)
        if m:
            a, b = re.search(r"File Start Time:\s*(\S+)", block), re.search(r"File End Time:\s*(\S+)", block)
            if a and b and set(CHANNELS) <= set(chans) and 3500 <= (sec(b[1]) - sec(a[1])) % 86400 <= 3700:
                s = [int(x) for x in re.findall(r"Seizure\s*\d*\s*Start Time:\s*(\d+)", block)]
                e = [int(x) for x in re.findall(r"Seizure\s*\d*\s*End Time:\s*(\d+)", block)]
                out.append((m[1], list(zip(s, e))))
        if ch: chans = [c.upper() for c in ch]
    return out


def main():
    DATA.mkdir(parents=True, exist_ok=True); man = {}
    for i in range(1, 25):
        case = f"chb{i:02d}"
        if case == "chb21": continue
        f = files(case); quiet = [x for x in f if not x[1]]; sz = [x for x in f if x[1]]
        if quiet and len(sz) >= 2:
            man[case] = {"quiet": quiet[0][0][:-4], "seizure": {n[:-4]: s for n, s in sz[:2]}}
    MANIFEST.write_text(json.dumps(man, indent=1))
    want = [(c, r) for c, m in man.items() for r in [m["quiet"], *m["seizure"]]]
    print(len(man), "patients,", len(want), "recordings,", sum(len(s) for m in man.values() for s in m["seizure"].values()), "seizures", flush=True)
    sums = {l.split()[1]: l.split()[0] for l in get("SHA256SUMS.txt").read_text().splitlines()}

    def one(cr):
        c, r = cr; p = f"{c}/{r}.edf"; f = get(p)
        ok = hashlib.sha256(f.read_bytes()).hexdigest() == sums[p]
        print(r, "ok" if ok else "BAD CHECKSUM", flush=True); return ok
    with ThreadPoolExecutor(6) as ex:
        assert all(ex.map(one, want)), "a file failed its checksum"


if __name__ == "__main__":
    main()
