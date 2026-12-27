# How predictable is a brain?

A study of forecasting EEG one second ahead, and of whether forecast error reveals epileptic seizures.
It compares classical time series models with Chronos-3, a 2026 forecasting foundation model, on 48 one-hour
recordings (18 channels, 38 seizures) from 16 patients in the public CHB-MIT database. Results are presented
as an interactive website.

**[View the live site](https://siiiirine.github.io/eeg-forecasting-study/)**

## Findings

- **Chronos-3-mini forecasts best, by a little.** Its error (CRPS) is 6.0% below guessing the recent average
  (95% interval 5.0 to 7.0%) and 2.7% below a local AR(16) (2.0 to 3.3%). It beat the AR model in 16 of 16 patients.
- **Foresight fades in about a tenth of a second.** At 16 ms, ARMA cuts the naive error by 70% and Chronos by 55%.
  At 125 ms, Chronos keeps an 8% edge and the classical models 4 to 5%. By 500 ms almost nothing is left.
- **Better forecasts did not find more seizures.** With thresholds tuned on other patients, Chronos surprise caught
  12 of 38 seizures at 0.69 false alarms per hour. Line length, which needs no model, caught 12 of 38 at 0.59.
  Mean AUC was 0.806 and 0.835; the difference is within the uncertainty.
- **Surprise mostly follows signal size.** Relative to size, forecast error rises by only 1.1 points in a seizure
  (interval 0.0 to 2.3) and is no better than chance as an alarm.
- **One patient was misleading.** An earlier run on chb01 alone caught 7 of 7 seizures.
- **The first version had an aliasing problem.** Its ARMA(1,2) result reproduces exactly (AIC 33969.5). With a low-pass
  filter before downsampling, the best model becomes MA(3) and explains 64% of the variance instead of 11%.
  Part of that rise comes from the filter, which makes the signal smoother.

## Run the site locally

    python -m http.server 8765 --directory site

Then open http://localhost:8765. The `site` folder is static, so any static host can serve it.

## Reproduce

Needs Python 3.12, about 4 GB of disk space and no GPU. Step 3 took roughly 2.5 hours on a 12-thread CPU; it can be
stopped and resumed.

    pip install -r requirements.txt
    cd pipeline
    python 00_select_and_download.py  # applies the selection rule, downloads 2 GB, verifies checksums
    python 01_arma_revisited.py       # the first version, with and without the filter
    python 02_fit_classical.py        # ARMA and GARCH per patient and channel
    python 03_forecast.py             # every model on every recording
    python 04_evaluate.py             # benchmark and seizure test
    python 04b_horizon.py             # error by lead time
    python 05_export_site.py          # writes site/data.js

`pipeline/manifest.json` lists the recordings used. `pipeline/results.json` holds the results shown on the site.

## Method

- **Selection:** every patient with one-hour files in the standard montage, at least one without seizures and two with.
  From each, the first seizure-free file and the first two seizure files. chb21 is excluded as a repeat of chb01.
- **Signal:** 256 Hz resampled to 64 Hz with an anti-alias filter, then a causal 0.5 to 25 Hz band-pass.
- **Forecasts:** 8 seconds in, 1 second out, every 4 s in seizure recordings and every 8 s in seizure-free ones.
- **Benchmark:** excludes signal within 5 minutes of a seizure and the half hour used to fit ARMA and GARCH.
- **Seizure test:** z-scores against the patient's own seizure-free recording, averaged over channels and 16 s.
  Thresholds are set on 15 patients (at most 0.5 false alarms per hour) and tested on the one left out. Events follow
  SzCORE: merge alarms under 90 s apart, allow 30 s before and 60 s after, 5 minutes maximum.
- **Uncertainty:** 95% intervals from resampling patients.

## Limits

This is not a medical device. It looks for seizures that have started and does not predict them. All patients come from one
hospital and most are children. With 38 seizures, small differences between methods cannot be ruled out. Chronos ran one
channel at a time with its optional accuracy extras off; on 108 windows they improved MAE by under 0.5% at about 7 times
the compute.

## Sources

CHB-MIT Scalp EEG Database (Shoeb and Guttag, PhysioNet, ODC-By 1.0), Chronos-3 (Amazon, Apache 2.0),
SzCORE (Dan et al., arXiv 2505.18191). `v1/` holds the original R notebook.
