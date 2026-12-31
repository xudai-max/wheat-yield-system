"""Find missed-label *candidates* on val/test with the formal 120-epoch model.

DEFERRED EXECUTION: do not run this with the 8-round CPU E1 pre-experiment
checkpoint. Run it only after ``experiments/E1-main-120/`` has produced the
formal 120-epoch GPU ``best.pt``.

Rule (agreed 2026-12-31):
- Run YOLO.predict on every image of the requested splits (default val/test);
- fixed protocol: conf=0.5, NMS iou=0.6, imgsz=640, max_det=1000, batch=8;
- for each predicted box, compute IoU against every GT box of the same image;
- predicted box with max IoU < 0.05 against all GT boxes is a candidate;
- candidates are hints for manual review only (may be false positives, domain
  shift, empty-GT images, or genuinely missed labels), never auto-added.

Reads the dataset read-only; only writes JSON/CSV to --out-json / --out-csv.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import time
from datetime import datetime
from pathlib import Path

EXPECTED = {
    "val": {"images": 1476, "boxes": 44347},
    "test": {"images": 1381, "boxes": 67373},
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_gt_boxes(label_path: Path, width: int, height: int) -> list[tuple[float, float, float, float]]:
    boxes: list[tuple[float, float, float, float]] = []
    if not label_path.is_file():
        return boxes
    for raw in label_path.read_text(encoding="utf-8-sig").splitlines():
        parts = raw.strip().split()
        if len(parts) != 5:
            continue
        try:
            _cls = parts[0]
            cx, cy, w, h = (float(v) for v in parts[1:])
        except ValueError:
            continue
        boxes.append(
            (
                (cx - w / 2.0) * width,
                (cy - h / 2.0) * height,
                (cx + w / 2.0) * width,
                (cy + h / 2.0) * height,
            )
        )
    return boxes


def max_iou_against_gt(box: tuple[float, float, float, float], gts: list[tuple[float, float, float, float]]) -> float:
    bx1, by1, bx2, by2 = box
    barea = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    best = 0.0
    for gx1, gy1, gx2, gy2 in gts:
        ix1, iy1 = max(bx1, gx1), max(by1, gy1)
        ix2, iy2 = min(bx2, gx2), min(by2, gy2)
        iw, ih = ix2 - ix1, iy2 - iy1
        if iw <= 0.0 or ih <= 0.0:
            continue
        inter = iw * ih
        garea = max(0.0, gx2 - gx1) * max(0.0, gy2 - gy1)
        union = barea + garea - inter
        if union > 0.0:
            value = inter / union
            if value > best:
                best = value
    return best


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--data-root", type=Path, default=Path(r"D:\datasets\wheat\gwhd2021_yolo"))
    parser.add_argument("--splits", nargs="+", default=["val", "test"], choices=["val", "test"])
    parser.add_argument("--out-json", type=Path, required=True)
    parser.add_argument("--out-csv", type=Path, required=True)
    parser.add_argument("--conf", type=float, default=0.5)
    parser.add_argument("--iou", type=float, default=0.6)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--max-det", type=int, default=1000)
    parser.add_argument("--miss-iou", type=float, default=0.05)
    parser.add_argument("--device", default="cpu", help="e.g. cpu or 0")
    parser.add_argument("--top-n", type=int, default=20)
    args = parser.parse_args()

    os.environ["YOLO_OFFLINE"] = "true"
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    import torch
    import ultralytics
    from ultralytics import YOLO

    model = YOLO(str(args.model))
    started = datetime.now().astimezone().isoformat(timespec="seconds")
    t0 = time.monotonic()
    rows: list[dict] = []
    per_split: dict[str, dict] = {}

    for split in args.splits:
        image_dir = args.data_root / "images" / split
        label_dir = args.data_root / "labels" / split
        images = sorted(image_dir.glob("*.jpg"))
        expected = EXPECTED.get(split)
        if expected and len(images) != expected["images"]:
            raise SystemExit(f"{split}: expected {expected['images']} images, got {len(images)}")
        split_candidates: list[dict] = []
        seen: set[str] = set()
        split_t0 = time.monotonic()
        results = model.predict(
            source=[str(p) for p in images],
            stream=True,
            imgsz=args.imgsz,
            conf=args.conf,
            iou=args.iou,
            max_det=args.max_det,
            batch=args.batch,
            device=args.device,
            augment=False,
            save=False,
            save_txt=False,
            save_conf=False,
            show=False,
            verbose=False,
        )
        for result in results:
            path = Path(result.path)
            stem = path.stem
            if stem in seen:
                raise ValueError(f"duplicate result for {stem}")
            seen.add(stem)
            height, width = (int(v) for v in result.orig_shape[:2])
            gts = load_gt_boxes(label_dir / f"{stem}.txt", width, height)
            boxes = result.boxes
            if boxes is None:
                continue
            xyxy = boxes.xyxy.detach().cpu().numpy()
            confs = boxes.conf.detach().cpu().numpy()
            for idx in range(len(xyxy)):
                box = tuple(float(v) for v in xyxy[idx])
                m_iou = max_iou_against_gt(box, gts)
                if m_iou < args.miss_iou:
                    rec = {
                        "split": split,
                        "image": path.name,
                        "pred_index": idx + 1,
                        "conf": round(float(confs[idx]), 6),
                        "x1": round(box[0], 2),
                        "y1": round(box[1], 2),
                        "x2": round(box[2], 2),
                        "y2": round(box[3], 2),
                        "max_iou_to_gt": round(m_iou, 6),
                        "gt_count": len(gts),
                        "image_width": width,
                        "image_height": height,
                    }
                    rows.append(rec)
                    split_candidates.append(rec)
        if len(seen) != len(images):
            raise ValueError(f"{split}: got {len(seen)} results for {len(images)} images")
        split_candidates.sort(key=lambda r: (-r["conf"], r["image"], r["pred_index"]))
        per_split[split] = {
            "images": len(images),
            "candidate_boxes": len(split_candidates),
            "images_with_candidates": len({r["image"] for r in split_candidates}),
            "empty_gt_images": None,  # filled below without writing data
            "wall_seconds": round(time.monotonic() - split_t0, 3),
            "top_examples": split_candidates[: args.top_n],
        }
        # Count empty GT images read-only for interpretation.
        empty = 0
        for p in sorted(label_dir.glob("*.txt")):
            if all(not line.strip() for line in p.read_text(encoding="utf-8-sig").splitlines()):
                empty += 1
        per_split[split]["empty_gt_images"] = empty
        print(f"[missed] {split}: {len(split_candidates)} candidate boxes", flush=True)

    args.out_csv.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "split", "image", "pred_index", "conf", "x1", "y1", "x2", "y2",
        "max_iou_to_gt", "gt_count", "image_width", "image_height",
    ]
    with args.out_csv.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        for rec in rows:
            writer.writerow({k: rec[k] for k in fieldnames})

    payload = {
        "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "disclaimer": "CANDIDATES ONLY, NOT CONFIRMED MISSED LABELS. Predicted boxes with max IoU < 0.05 vs all GT boxes may be false positives, domain-shift artefacts, or empty-GT images; manual review is required and no labels are auto-added.",
        "script": {"path": str(Path(__file__).resolve()), "sha256": sha256(Path(__file__).resolve())},
        "model": {
            "path": str(args.model),
            "size_bytes": args.model.stat().st_size,
            "sha256": sha256(args.model),
        },
        "protocol": {
            "conf": args.conf,
            "iou_nms": args.iou,
            "imgsz": args.imgsz,
            "batch": args.batch,
            "max_det": args.max_det,
            "miss_iou_threshold": args.miss_iou,
            "device": args.device,
        },
        "versions": {
            "python": os.sys.version.split()[0],
            "torch": torch.__version__,
            "ultralytics": ultralytics.__version__,
        },
        "data_root": str(args.data_root),
        "per_split": per_split,
        "total_candidate_boxes": len(rows),
        "csv": {"path": str(args.out_csv), "sha256": sha256(args.out_csv), "rows": len(rows)},
        "started_at": started,
        "wall_seconds": round(time.monotonic() - t0, 3),
    }
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[missed] WROTE {args.out_json} and {args.out_csv}", flush=True)


if __name__ == "__main__":
    main()
