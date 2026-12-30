"""C1 LeafTip-RN 叶尖点标注 → YOLOv8 切块数据集转换脚本。

数据来源：EBI BioImage Archive S-BIAD2891（CC0）中 LeafTip-RN 测试集样例，
每张 2048×2048 JPG 对应一个 ``.mat``，``image_info.location`` 为叶尖点像素坐标 (x, y)，
``image_info.number`` 为点数。脚本把叶尖点扩成小方框（默认 14×14 px），按 512×512
无重叠切块（边缘补边），生成 Ultralytics YOLO 数据集（单类 ``leaf_tip``）。

口径提醒：标注对象是“叶尖”而非“基本苗株数”（一株小麦有多个叶尖），
本数据集仅用于 C1 小样本流程原型，不代表全量数据或田间泛化精度。

用法::

    python vision/scripts/leaftip_to_yolo.py \
      --sample-dir D:/datasets/wheat/leaftip_sample \
      --out-dir D:/datasets/wheat/seedling_experiment/dataset \
      --tile-size 512 --box-size 14 --val-every 5
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import cv2
import numpy as np
from scipy.io import loadmat


def load_points(mat_path: Path) -> np.ndarray:
    data = loadmat(str(mat_path), simplify_cells=True)
    info = data["image_info"]
    pts = np.asarray(info["location"], dtype=float).reshape(-1, 2)
    declared = int(info.get("number", len(pts)))
    if declared != len(pts):
        print(f"[warn] {mat_path.name}: number={declared} but location has {len(pts)} points; use location")
    return pts


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--sample-dir", required=True)
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--tile-size", type=int, default=512)
    parser.add_argument("--box-size", type=int, default=14, help="叶尖小方框边长（像素，切块坐标系）")
    parser.add_argument("--val-every", type=int, default=5, help="按文件名排序后每隔 N 张选 1 张作验证集")
    parser.add_argument("--val-stems", default="", help="显式指定验证集文件名（不含扩展名），逗号分隔；指定后忽略 --val-every")
    parser.add_argument("--clean", action="store_true", help="转换前清空 out-dir 下的 images/labels")
    args = parser.parse_args()

    sample_dir = Path(args.sample_dir)
    out_dir = Path(args.out_dir)
    if args.clean:
        for sub in ("images", "labels"):
            target = out_dir / sub
            if target.exists():
                shutil.rmtree(target)
    for split in ("train", "val"):
        (out_dir / "images" / split).mkdir(parents=True, exist_ok=True)
        (out_dir / "labels" / split).mkdir(parents=True, exist_ok=True)

    stems = sorted(p.stem for p in sample_dir.glob("*.jpg") if (sample_dir / f"{p.stem}.mat").exists())
    if len(stems) < 2:
        raise SystemExit(f"可用图文配对不足 2 对：{sample_dir}")
    if args.val_stems.strip():
        val_stems = sorted(s.strip() for s in args.val_stems.split(",") if s.strip())
    else:
        val_stems = sorted(stems[:: max(2, args.val_every)])
    val_set = set(val_stems)
    train_stems = [s for s in stems if s not in val_set]
    if not train_stems or not val_set:
        raise SystemExit(f"训练/验证切分无效：train={train_stems} val={val_stems}")

    tile = args.tile_size
    half = args.box_size / 2.0
    summary: dict[str, object] = {
        "source": "EBI S-BIAD2891 LeafTip-RN test_data sample (CC0)",
        "count_basis": "LEAF_TIP",
        "note": "叶尖点标注，不等同于基本苗株数；小样本原型数据集",
        "tile_size": tile,
        "box_size_px": args.box_size,
        "stems": stems,
        "train_stems": train_stems,
        "val_stems": val_stems,
        "per_image": {},
        "tiles": {"train": 0, "val": 0},
        "boxes": {"train": 0, "val": 0},
    }

    for stem in stems:
        img_path = sample_dir / f"{stem}.jpg"
        mat_path = sample_dir / f"{stem}.mat"
        image = cv2.imread(str(img_path), cv2.IMREAD_COLOR)
        if image is None:
            raise SystemExit(f"无法读取图片：{img_path}")
        h, w = image.shape[:2]
        points = load_points(mat_path)
        points = points[(points[:, 0] >= 0) & (points[:, 0] < w) & (points[:, 1] >= 0) & (points[:, 1] < h)]
        split = "val" if stem in val_set else "train"

        tile_count = 0
        box_count = 0
        for y0 in range(0, h, tile):
            for x0 in range(0, w, tile):
                crop = np.full((tile, tile, 3), 114, dtype=np.uint8)
                src = image[y0 : min(y0 + tile, h), x0 : min(x0 + tile, w)]
                crop[: src.shape[0], : src.shape[1]] = src
                lines: list[str] = []
                for px, py in points:
                    if x0 <= px < x0 + tile and y0 <= py < y0 + tile:
                        cx = (px - x0) / tile
                        cy = (py - y0) / tile
                        bw = args.box_size / tile
                        bh = args.box_size / tile
                        x1 = max(0.0, cx - bw / 2.0)
                        y1 = max(0.0, cy - bh / 2.0)
                        x2 = min(1.0, cx + bw / 2.0)
                        y2 = min(1.0, cy + bh / 2.0)
                        if x2 <= x1 or y2 <= y1:
                            continue
                        lines.append(f"0 {(x1 + x2) / 2:.6f} {(y1 + y2) / 2:.6f} {x2 - x1:.6f} {y2 - y1:.6f}")
                # 空背景图块也保留少量（帮助模型学习背景判别），但只保留不超过总图块 20%
                has_box = len(lines) > 0
                if not has_box and tile_count >= 2 and (tile_count % 5 != 0):
                    continue
                tile_name = f"{stem}_x{x0}_y{y0}"
                cv2.imwrite(str(out_dir / "images" / split / f"{tile_name}.jpg"), crop, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
                (out_dir / "labels" / split / f"{tile_name}.txt").write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
                tile_count += 1
                box_count += len(lines)
        summary["per_image"][stem] = {"split": split, "width": int(w), "height": int(h), "points": int(len(points)), "tiles": tile_count, "boxes": box_count}  # type: ignore[index]
        summary["tiles"][split] += tile_count  # type: ignore[index]
        summary["boxes"][split] += box_count  # type: ignore[index]
        print(f"{stem} [{split}] {w}x{h} points={len(points)} tiles={tile_count} boxes={box_count}", flush=True)

    data_yaml = (
        f"path: {out_dir.as_posix()}\n"
        "train: images/train\n"
        "val: images/val\n"
        "names:\n"
        "  0: leaf_tip\n"
    )
    (out_dir / "data.yaml").write_text(data_yaml, encoding="utf-8")
    (out_dir / "dataset_summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"TOTAL train_images={summary['tiles']['train']} train_boxes={summary['boxes']['train']} "
          f"val_images={summary['tiles']['val']} val_boxes={summary['boxes']['val']}", flush=True)


if __name__ == "__main__":
    main()
