"""Step 3 of the outline-quality calibration (see ../quality.md): prints the tables of that file from the
measures written by quality_probe.mjs.

  python3 web/js/analysis/tools/quality_calibrate.py [DIR]

The target is the error of the growth's equivalent diameter in mm, with the plate taken as 90 mm across, and
not the relative area error: the largest relative area errors are on halos a couple of millimetres wide, where
they mean nothing. The score is fitted (where anything is fitted) on the train split and read on the test one.
"""
import glob
import json
import sys

import numpy as np

DIR = sys.argv[1] if len(sys.argv) > 1 else "/tmp/motilityj-quality"
PLATE_MM = 90.0
FEATURES = ["confidence", "coverage", "ambiguous", "ambiguous2", "edgeSoft", "pIn", "pOut",
            "rimBoundary", "rimRing", "satellites", "roughness", "centreP"]

rows = [r for f in sorted(glob.glob(f"{DIR}/probe.*.json")) for r in json.load(open(f))]
if not rows:
    sys.exit(f"no probe.*.json in {DIR}: run quality_dump.py and quality_probe.mjs first")


def diameter_error_mm(r):
    """Measured minus true equivalent diameter, in mm."""
    mm_per_px = PLATE_MM / (2 * r["plateR"])
    d = lambda a: 2 * np.sqrt(max(a, 0) / np.pi) * mm_per_px
    return d(r["areaPx"]) - d(r["gtPx"])


def split(name, threshold_mm=2.0):
    rs = [r for r in rows if r["split"] == name]
    bad = np.abs([diameter_error_mm(r) for r in rs]) > threshold_mm
    return rs, bad


def auc(score, y):
    n1, n0 = y.sum(), len(y) - y.sum()
    if not n1 or not n0:
        return 0.5
    rank = np.argsort(np.argsort(score)) + 1
    return (rank[y == 1].sum() - n1 * (n1 + 1) / 2) / (n0 * n1)


print(f"{len(rows)} images\n")

print("How wrong the outlines are")
for name in ("train", "test"):
    rs, _ = split(name)
    err = np.abs([diameter_error_mm(r) for r in rs])
    rel = np.abs([r["areaPx"] / max(r["gtPx"], 1) - 1 for r in rs])
    conf = np.array([r["confidence"] for r in rs])
    print(f"  {name:5s} n={len(rs):3d}  |Ad| > 2/3/5 mm: {(err > 2).sum():3d} {(err > 3).sum():3d} {(err > 5).sum():3d}"
          f"   area off > 10 %: {(rel > 0.1).sum():3d}"
          f"   confidence < 0.8: {(conf < 0.8).sum():2d}, of which really wrong: {((conf < 0.8) & (err > 2)).sum()}")

print("\nAUC against |A diameter| > 2 mm")
tr, tr_bad = split("train")
te, te_bad = split("test")
scored = []
for f in FEATURES:
    a1 = auc(np.array([r[f] for r in tr]), tr_bad)
    a2 = auc(np.array([r[f] for r in te]), te_bad)
    scored.append((max(a1, 1 - a1), f, a1, a2))
for _, f, a1, a2 in sorted(scored, reverse=True):
    s1, s2 = ("higher" if a1 > 0.5 else "lower"), ("higher" if a2 > 0.5 else "lower")
    print(f"  {f:12s} train {max(a1, 1 - a1):.3f} ({s1})   test {max(a2, 1 - a2):.3f} ({s2})")

try:
    from sklearn.linear_model import LogisticRegression
    X = np.array([[r[f] for f in FEATURES] for r in tr], float)
    X2 = np.array([[r[f] for f in FEATURES] for r in te], float)
    m = LogisticRegression(max_iter=5000).fit(X, tr_bad)
    print(f"  {'all of them':12s} train {auc(m.decision_function(X), tr_bad):.3f}"
          f"           test {auc(m.decision_function(X2), te_bad):.3f}   (logistic regression)")
except ImportError:
    pass

print("\nThresholds on pOut (= outlineDoubt().outsideP)")
for t in (0.02, 0.04, 0.06, 0.08, 0.12):
    line = f"  >= {t:.2f}"
    for name, (rs, bad) in (("train", (tr, tr_bad)), ("test", (te, te_bad))):
        flag = np.array([r["pOut"] >= t for r in rs])
        line += (f" | {name}: flagged {100 * flag.mean():4.1f} %  caught {100 * (flag & bad).sum() / bad.sum():4.1f} %"
                 f"  really wrong {100 * (flag & bad).sum() / max(flag.sum(), 1):3.0f} %")
    print(line)
