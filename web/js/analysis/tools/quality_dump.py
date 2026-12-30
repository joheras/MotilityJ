"""Step 1 of the outline-quality calibration (see ../quality.md).

Writes one float32 grey raster per labelled dataset image, plus meta.json with its size and the ground-truth
growth area in pixels, into OUT (default: /tmp/motilityj-quality). The data layout is the MotilityJ datasets
folder (``Motilidad/``), as in js/deepmotility/tools/common.py:
  Segmentation/dataset/Images/{train,test}/*.jpg  +  Labels/{train,test}/*.png (0/255)

  python3 web/js/analysis/tools/quality_dump.py [Motilidad] [OUT]
"""
import json
import os
import sys

import cv2
import numpy as np

root = sys.argv[1] if len(sys.argv) > 1 else "Motilidad"
out = sys.argv[2] if len(sys.argv) > 2 else "/tmp/motilityj-quality"
os.makedirs(f"{out}/raw", exist_ok=True)

meta = []
for split in ("train", "test"):
    img_dir = f"{root}/Segmentation/dataset/Images/{split}"
    lab_dir = f"{root}/Segmentation/dataset/Labels/{split}"
    for name in sorted(os.listdir(lab_dir)):
        stem = os.path.splitext(name)[0]
        paths = [p for p in (f"{img_dir}/{stem}.jpg", f"{img_dir}/{stem}.JPG", f"{img_dir}/{stem}.png") if os.path.exists(p)]
        if not paths:
            continue
        img = cv2.imread(paths[0], cv2.IMREAD_COLOR)
        lab = cv2.imread(f"{lab_dir}/{name}", cv2.IMREAD_GRAYSCALE)
        if img is None or lab is None:
            continue
        # Same luma as rgbaToGray() in core.js (cv2 reads BGR).
        grey = (0.299 * img[:, :, 2] + 0.587 * img[:, :, 1] + 0.114 * img[:, :, 0]).astype(np.float32)
        if lab.shape != grey.shape:
            lab = cv2.resize(lab, (grey.shape[1], grey.shape[0]), interpolation=cv2.INTER_NEAREST)
        grey.tofile(f"{out}/raw/{split}__{stem}.f32")
        meta.append(dict(split=split, stem=stem, w=int(grey.shape[1]), h=int(grey.shape[0]),
                         gtPx=int((lab > 127).sum()), file=f"{split}__{stem}.f32"))

json.dump(meta, open(f"{out}/meta.json", "w"))
print(len(meta), "images ->", out)
