#!/usr/bin/env python3
"""把 GWHD 2021 的 CSV 边界框标注转换为 YOLO 检测格式。

用法（在 vision/ 目录下）::

    python scripts/gwhd_to_yolo.py \
        --csv ../data/gwhd/GWHD_2021_train.csv \
        --images ../data/gwhd/images \
        --out ../data/yolo \
        --seed 42 --val-ratio 0.1

输出::

    out/
    ├─ labels/train/*.txt   # 每行：0 cx cy w h（均归一化到 [0, 1]）
    ├─ labels/val/*.txt
    ├─ train.txt            # 训练图像路径列表（每行一个）
    ├─ val.txt
    └─ wheat.yaml           # ultralytics 数据集配置

说明：跨域实验（E1）需要按来源国家 / 机构划分时，可在此基础上读取 CSV 的
``Source`` 等字段自行生成划分列表。
"""
from __future__ import annotations

import argparse
import csv
import random
import sys
from collections import defaultdict
from pathlib import Path
from typing import Sequence

CLASS_ID = 0
CLASS_NAME = "wheat_spike"
REQUIRED_COLUMNS = (
    "image_name",
    "width",
    "height",
    "bbox_xmin",
    "bbox_ymin",
    "bbox_xmax",
    "bbox_ymax",
)
COORD_COLUMNS = ("bbox_xmin", "bbox_ymin", "bbox_xmax", "bbox_ymax")


def _normalized_header(fieldnames: Sequence[str]) -> dict[str, str]:
    """把 CSV 表头映射为小写名称 → 原始列名，兼容大小写差异。"""
    return {name.strip().lower(): name for name in fieldnames if name}


def to_yolo_line(
    box: tuple[float, float, float, float],
    width: float,
    height: float,
    class_id: int = CLASS_ID,
) -> str | None:
    """把像素框 ``(xmin, ymin, xmax, ymax)`` 转为归一化 YOLO 行。

    坐标先裁剪到图像范围内；裁剪后退化为零面积的框返回 ``None``。
    """
    if width <= 0 or height <= 0:
        raise ValueError("图像宽高必须为正数")
    xmin, ymin, xmax, ymax = box
    xmin = min(max(xmin, 0.0), width)
    xmax = min(max(xmax, 0.0), width)
    ymin = min(max(ymin, 0.0), height)
    ymax = min(max(ymax, 0.0), height)
    if xmax <= xmin or ymax <= ymin:
        return None
    cx = (xmin + xmax) / 2.0 / width
    cy = (ymin + ymax) / 2.0 / height
    bw = (xmax - xmin) / width
    bh = (ymax - ymin) / height
    return f"{class_id} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}"


def read_gwhd_csv(csv_path: str | Path) -> tuple[dict[str, list[tuple[float, ...]]], dict[str, tuple[float, float]]]:
    """读取 GWHD CSV，返回 {图像名: [像素框, ...]} 与 {图像名: (宽, 高)}。"""
    boxes_by_image: dict[str, list[tuple[float, float, float, float]]] = defaultdict(list)
    size_by_image: dict[str, tuple[float, float]] = {}
    with open(csv_path, "r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames:
            raise ValueError("CSV 没有表头")
        header = _normalized_header(reader.fieldnames)
        missing = [c for c in REQUIRED_COLUMNS if c not in header]
        if missing:
            raise ValueError(f"CSV 缺少必要列：{', '.join(missing)}")
        for row in reader:
            image_name = (row[header["image_name"]] or "").strip()
            if not image_name:
                continue
            width = float(row[header["width"]])
            height = float(row[header["height"]])
            box = tuple(float(row[header[c]]) for c in COORD_COLUMNS)
            boxes_by_image[image_name].append(box)  # type: ignore[arg-type]
            size_by_image[image_name] = (width, height)
    return dict(boxes_by_image), size_by_image


def _yaml_quote(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def convert_csv(
    csv_path: str | Path,
    out_dir: str | Path,
    images_dir: str | Path,
    *,
    val_ratio: float = 0.1,
    seed: int = 42,
) -> dict[str, int]:
    """执行转换并写出 YOLO 标签、划分列表与 wheat.yaml，返回统计信息。"""
    if not (0.0 < val_ratio < 1.0):
        raise ValueError("val_ratio 应在 (0, 1) 内")
    boxes_by_image, size_by_image = read_gwhd_csv(csv_path)
    image_names = sorted(boxes_by_image)
    if len(image_names) < 2:
        raise ValueError("至少需要 2 张带标注的图像才能划分训练 / 验证集")

    out_path = Path(out_dir).resolve()
    images_path = Path(images_dir).resolve()
    for split in ("train", "val"):
        (out_path / "labels" / split).mkdir(parents=True, exist_ok=True)

    shuffled = image_names[:]
    random.Random(seed).shuffle(shuffled)
    n_val = max(1, round(len(shuffled) * val_ratio))
    val_names = set(shuffled[:n_val])

    stats = {
        "images": len(image_names),
        "train_images": 0,
        "val_images": 0,
        "boxes": 0,
        "skipped_boxes": 0,
        "missing_images": 0,
    }
    split_lists: dict[str, list[str]] = {"train": [], "val": []}

    for image_name in image_names:
        split = "val" if image_name in val_names else "train"
        width, height = size_by_image[image_name]
        lines: list[str] = []
        for box in boxes_by_image[image_name]:
            line = to_yolo_line((box[0], box[1], box[2], box[3]), width, height)
            if line is None:
                stats["skipped_boxes"] += 1
            else:
                lines.append(line)
        stats["boxes"] += len(lines)

        label_file = out_path / "labels" / split / f"{Path(image_name).stem}.txt"
        label_file.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")

        image_path = images_path / image_name
        if not image_path.exists():
            stats["missing_images"] += 1
        split_lists[split].append(image_path.as_posix())
        stats[f"{split}_images"] += 1

    for split in ("train", "val"):
        (out_path / f"{split}.txt").write_text(
            "\n".join(split_lists[split]) + "\n", encoding="utf-8"
        )

    yaml_text = (
        f"path: {_yaml_quote(out_path.as_posix())}\n"
        "train: train.txt\n"
        "val: val.txt\n"
        "names:\n"
        f"  0: {CLASS_NAME}\n"
    )
    (out_path / "wheat.yaml").write_text(yaml_text, encoding="utf-8")
    return stats


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="GWHD 2021 CSV 标注转 YOLO 格式")
    parser.add_argument("--csv", required=True, help="GWHD CSV 标注文件路径")
    parser.add_argument("--images", required=True, help="GWHD 图像所在目录")
    parser.add_argument("--out", required=True, help="输出目录")
    parser.add_argument("--val-ratio", type=float, default=0.1, help="验证集比例，默认 0.1")
    parser.add_argument("--seed", type=int, default=42, help="划分随机种子")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    stats = convert_csv(
        args.csv, args.out, args.images, val_ratio=args.val_ratio, seed=args.seed
    )
    print(
        "转换完成："
        f"图像 {stats['images']}（train {stats['train_images']} / val {stats['val_images']}），"
        f"有效框 {stats['boxes']}，跳过退化框 {stats['skipped_boxes']}，"
        f"缺失图像文件 {stats['missing_images']}"
    )
    if stats["missing_images"]:
        print("提示：部分图像路径不存在，请确认 --images 是否指向解压后的图像目录。", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())