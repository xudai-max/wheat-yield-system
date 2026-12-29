"""Independently recount the converted GWHD 2021 YOLO dataset.

Read-only: scans image headers, label text files, and the conversion metadata.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

from PIL import Image


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    root = args.root
    image_exts = {".jpg", ".jpeg", ".png"}
    result: dict[str, object] = {
        "checked_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "dataset_root": str(root),
        "data_yaml_sha256": sha256(root / "data.yaml"),
        "splits": {},
    }
    total_images = total_boxes = total_empty = total_mismatch = 0
    all_dims: Counter[str] = Counter()
    all_classes: Counter[str] = Counter()

    for split in ("train", "val", "test"):
        image_dir = root / "images" / split
        label_dir = root / "labels" / split
        images = sorted(
            path for path in image_dir.iterdir() if path.suffix.lower() in image_exts
        )
        labels = sorted(label_dir.glob("*.txt"))
        image_stems = {path.stem for path in images}
        label_stems = {path.stem for path in labels}
        dims: Counter[str] = Counter()
        classes: Counter[str] = Counter()
        boxes = empty = invalid = malformed = 0
        label_boxes_by_stem: dict[str, int] = {}

        for image_path in images:
            with Image.open(image_path) as image:
                dims[f"{image.width}x{image.height}"] += 1

        for label_path in labels:
            lines = [
                line.strip()
                for line in label_path.read_text(encoding="utf-8-sig").splitlines()
                if line.strip()
            ]
            label_boxes_by_stem[label_path.stem] = len(lines)
            if not lines:
                empty += 1
            for line in lines:
                parts = line.split()
                if len(parts) != 5:
                    malformed += 1
                    continue
                try:
                    cls, x, y, w, h = parts
                    values = [float(x), float(y), float(w), float(h)]
                except ValueError:
                    malformed += 1
                    continue
                if (
                    not all(0.0 <= value <= 1.0 for value in values)
                    or values[2] <= 0
                    or values[3] <= 0
                ):
                    invalid += 1
                classes[cls] += 1
            boxes += len(lines)

        only_images = sorted(image_stems - label_stems)
        only_labels = sorted(label_stems - image_stems)
        total_mismatch += len(only_images) + len(only_labels)
        result["splits"][split] = {
            "images": len(images),
            "labels": len(labels),
            "boxes": boxes,
            "empty_label_files": empty,
            "malformed_lines": malformed,
            "out_of_range_or_zero_area": invalid,
            "image_without_label": len(only_images),
            "label_without_image": len(only_labels),
            "dimensions": dict(sorted(dims.items())),
            "class_ids": dict(sorted(classes.items())),
        }
        total_images += len(images)
        total_boxes += boxes
        total_empty += empty
        all_dims.update(dims)
        all_classes.update(classes)

    result["totals"] = {
        "images": total_images,
        "labels": sum(
            int(item["labels"]) for item in result["splits"].values()  # type: ignore[union-attr]
        ),
        "boxes": total_boxes,
        "empty_label_files": total_empty,
        "paired_name_mismatches": total_mismatch,
        "dimensions": dict(sorted(all_dims.items())),
        "class_ids": dict(sorted(all_classes.items())),
    }

    metadata_rows = 0
    metadata_heads = 0
    metadata_by_split: dict[str, Counter[str]] = defaultdict(Counter)
    with (root / "gwhd2021_metadata.csv").open(
        "r", encoding="utf-8-sig", newline=""
    ) as handle:
        for row in csv.DictReader(handle):
            metadata_rows += 1
            heads = int(row["n_heads"])
            metadata_heads += heads
            metadata_by_split[row["split"]][row["country"]] += 1
            label_path = root / "labels" / row["split"] / f"{Path(row['image']).stem}.txt"
            label_count = len(
                [
                    line
                    for line in label_path.read_text(encoding="utf-8-sig").splitlines()
                    if line.strip()
                ]
            )
            if label_count != heads:
                metadata_by_split["_head_count_mismatch"]["rows"] += 1

    result["metadata"] = {
        "rows": metadata_rows,
        "sum_n_heads": metadata_heads,
        "rows_disagreeing_with_label_line_count": metadata_by_split[
            "_head_count_mismatch"
        ]["rows"],
        "image_counts_by_split_country": {
            split: dict(sorted(counts.items()))
            for split, counts in sorted(metadata_by_split.items())
            if split != "_head_count_mismatch"
        },
    }
    args.out.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
