"""后处理：2x 原始截图 → 1080×1440、加纸颗粒、生成预览拼图。

用法: python finish.py <raw目录> <输出目录>
"""
import glob
import os
import sys

import numpy as np
from PIL import Image

SIZE = (1080, 1440)
GRAIN_SIGMA = 5.0


def finish(raw_dir: str, out_dir: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    rng = np.random.default_rng(11)
    files = sorted(glob.glob(os.path.join(raw_dir, "*.png")))
    if not files:
        raise SystemExit("raw 目录里没有 png: " + raw_dir)

    finals = []
    for path in files:
        im = Image.open(path).convert("RGB").resize(SIZE, Image.LANCZOS)
        arr = np.asarray(im).astype(np.float32)
        noise = rng.normal(0, GRAIN_SIGMA, arr.shape[:2])[:, :, None]
        arr = np.clip(arr + noise, 0, 255).astype(np.uint8)
        out = os.path.join(out_dir, os.path.basename(path))
        Image.fromarray(arr).save(out, optimize=True)
        finals.append(out)
        print(os.path.basename(path), os.path.getsize(out) // 1024, "KB")

    # 预览拼图（4 列）
    cols, tw, th = 4, 400, 533
    # 预览拼图默认不生成；需要时加 --preview
    if "--preview" in sys.argv:
        rows = (len(finals) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * tw + (cols + 1) * 14, rows * th + (rows + 1) * 14), (238, 230, 216))
        for i, f in enumerate(finals):
            im = Image.open(f).resize((tw, th), Image.LANCZOS)
            sheet.paste(im, (14 + (i % cols) * (tw + 14), 14 + (i // cols) * (th + 14)))
        preview = os.path.join(out_dir, "00-预览.png")
        sheet.save(preview, optimize=True)
        print("preview", sheet.size, os.path.getsize(preview) // 1024, "KB")


if __name__ == "__main__":
    finish(sys.argv[1], sys.argv[2])
