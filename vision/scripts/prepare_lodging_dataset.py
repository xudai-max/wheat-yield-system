"""E5 倒伏数据集：把 300 张 1544×371 TIFF 切成 4×1 网格图像块（386×371，近似正方形）。

- 输入：D:\\datasets\\wheat\\lodging_e5\\subset_manifest.csv + images\\plot_*.tiff
- 输出：D:\\datasets\\wheat\\lodging_e5\\dataset\\tiles\\{train,val,test}\\{none,light,moderate,heavy}\\plot_{id}_r0_c{col}.jpg
- 标签为图像级（plot-level）弱标注：同一张图切出的 4 个图块继承同一 Grade（None/Light/Moderate/Heavy）；
  数据集中没有图块级倒伏标注，因此 E5 属于“图像级弱标注 + 网格切分分类”的原型实验。
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path

import cv2
import pandas as pd

BASE = Path(r"D:\datasets\wheat\lodging_e5")
IMG_DIR = BASE / "images"
MANIFEST = BASE / "subset_manifest.csv"
TILES_DIR = BASE / "dataset" / "tiles"
GRID_COLS = 4
GRID_ROWS = 1


def main() -> None:
    df = pd.read_csv(MANIFEST)
    # pandas 默认把 "None" 读成 NaN，需要恢复为四类之一
    df["Grade"] = df["Grade"].fillna("None").astype(str).replace({"nan": "None", "": "None"})
    df["Area"] = pd.to_numeric(df["Area"], errors="coerce").fillna(0.0)
    if TILES_DIR.exists():
        shutil.rmtree(TILES_DIR)
    rows = []
    missing = []
    for _, item in df.iterrows():
        pid = int(item["Plot_ID"])
        split = str(item["split"])
        grade = str(item["Grade"])
        cls = grade.lower()
        img = cv2.imread(str(IMG_DIR / f"plot_{pid}.tiff"), cv2.IMREAD_COLOR)
        if img is None:
            missing.append(pid)
            continue
        h, w = img.shape[:2]
        out_dir = TILES_DIR / split / cls
        out_dir.mkdir(parents=True, exist_ok=True)
        for r in range(GRID_ROWS):
            for c in range(GRID_COLS):
                x1 = round(c * w / GRID_COLS)
                x2 = round((c + 1) * w / GRID_COLS)
                y1 = round(r * h / GRID_ROWS)
                y2 = round((r + 1) * h / GRID_ROWS)
                tile = img[y1:y2, x1:x2]
                name = f"plot_{pid}_r{r}_c{c}.jpg"
                out_path = out_dir / name
                cv2.imwrite(str(out_path), tile, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
                rows.append(
                    {
                        "plot_id": pid,
                        "split": split,
                        "grade": grade,
                        "area": float(item["Area"]) if item["Grade"] != "None" else 0.0,
                        "severity": float(item["Severity"]) if pd.notna(item["Severity"]) else None,
                        "score": float(item["Score"]) if pd.notna(item["Score"]) else None,
                        "tile_index": r * GRID_COLS + c,
                        "row": r,
                        "col": c,
                        "image_width": w,
                        "image_height": h,
                        "x1": int(x1), "y1": int(y1), "x2": int(x2), "y2": int(y2),
                        "tile_width": int(x2 - x1), "tile_height": int(y2 - y1),
                        "path": str(out_path),
                    }
                )
    tiles = pd.DataFrame(rows)
    tiles.to_csv(BASE / "dataset" / "tiles_manifest.csv", index=False, encoding="utf-8")
    summary = {
        "source": "Zenodo 3952422 (DOI 10.5281/zenodo.3952422), CC BY 4.0",
        "subset_images": int(len(df) - len(missing)),
        "missing_images": missing,
        "grid": {"rows": GRID_ROWS, "cols": GRID_COLS, "tile_size": "约 386×371（随原图宽高 1544×371/372 略变）"},
        "splits": df["split"].value_counts().to_dict(),
        "classes": df["Grade"].value_counts().to_dict(),
        "tiles_total": int(len(tiles)),
        "tiles_by_split": tiles["split"].value_counts().to_dict() if len(tiles) else {},
        "tiles_by_class": tiles["grade"].value_counts().to_dict() if len(tiles) else {},
        "label_note": "标签为图像级 Grade（None/Light/Moderate/Heavy）弱标注，4 个图块继承同一标签；无图块级真值。",
    }
    (BASE / "dataset" / "dataset_summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
