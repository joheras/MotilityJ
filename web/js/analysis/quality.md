# Is this outline worth a look? (`outlineDoubt`, `js/thumbs.js`)

The app used to flag a result for checking when the classifier's `confidence` was below 0.8. That confidence is
the probability of the chosen **class** (complete / incomplete), not of the outline, so it says almost nothing
about the measured area. Measured on the 313 labelled test plates of `Motilidad/Segmentation/dataset`:

- 93 of them (30 %) have an area more than 10 % away from the ground truth;
- `confidence < 0.8` flags 3 plates, and **none** of those 93.

## What the error should be measured as

Relative **area** error is misleading here. The worst relative errors are on the smallest halos: for the fifth of
the test plates where the growth covers less than 0.8 % of the dish, the median area error is 11 %, which on a
90 mm plate is about 1.5 mm². Nobody draws a conclusion from that.

A motility assay is read as a **diameter**, so the target used for calibration is the error of the
equivalent diameter of the growth, in mm, with the plate taken as 90 mm across:

| &#124;Δ diameter&#124; | train (444 labelled) | test (313) |
|---|---|---|
| > 2 mm | 46 (10 %) | 70 (22 %) |
| > 3 mm | 26 (6 %) | 44 (14 %) |
| > 5 mm | 16 (4 %) | 30 (10 %) |

## What predicts it

Twelve candidate measures of the probability map and of the outline were tried (`confidence`, coverage, the
ambiguous fraction, the softness of the probability along the outline, growth touching the rim, discarded
satellites, roughness, probability at the inoculation spot, and the mean probability inside and outside the
kept region). Scored as AUC against "diameter out by more than 2 mm", fitted on the train split and checked on
the test split, one measure does the work:

| measure | AUC train | AUC test |
|---|---|---|
| **`outsideP`** = mean P(growth) outside the kept outline, inside 0.92 r | **0.81** | **0.85** |
| ambiguous fraction (0.3 < P < 0.7) | 0.80 | 0.85 |
| roughness of the outline | 0.77 | 0.79 |
| `confidence` of the class | 0.78 | 0.76 |
| coverage of the plate | 0.77 | 0.75 |
| all of them in a logistic regression | 0.84 | 0.86 |

Combining them adds nothing worth the complication, so the flag uses `outsideP` alone. It also has a meaning the
user can act on: *the analyzer saw growth outside the outline it drew* — a satellite colony, a faint swarm fringe
below the threshold, or the region selection keeping the wrong component.

## Thresholds

| `outsideP` ≥ | plates flagged (test) | of the > 2 mm ones, caught | of those flagged, really wrong |
|---|---|---|---|
| 0.02 | 30 % | 71 % | 54 % |
| **0.04** | **22 %** | **57 %** | **57 %** |
| 0.06 | 18 % | 51 % | 64 % |
| 0.12 | 10 % | 33 % | 72 % |

`REVIEW_OUTSIDE = 0.04` is the flag; at `REVIEW_OUTSIDE_BAD = 0.12` it is stated more firmly. The old
`confidence < 0.8` rule is kept as a second, separate reason, because it catches a different mistake (the
complete / incomplete call) and costs nothing.

## Reproducing

```
python3 web/js/analysis/tools/quality_dump.py          # grey images + ground-truth areas
node    web/js/analysis/tools/quality_probe.mjs        # run the pipeline, write the measures
python3 web/js/analysis/tools/quality_calibrate.py     # the tables above
```

These numbers are for the **built-in** analyzer. Deep-Motility computes the same `outsideP` in its own 512 px
frame (`js/deepmotility/worker.js`), and `js/deepmotility/eval.html` logs it for the same test plates, but its
threshold has not been calibrated yet: it currently uses the built-in one.
