"""Evaluate per-image spike counts at a fixed confidence and NMS IoU (GPU 120 suite).

Protocol is unchanged from E1: conf=0.25, NMS iou=0.6, imgsz=640, max_det=1000,
augment=False, stream=True, GT = non-empty label lines. Only the device is explicit.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gpu_common import environment_info  # noqa: E402


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def metrics(pred: list[int], gt: list[int]) -> dict[str, object]:
    n = len(pred)
    if n == 0 or len(gt) != n:
        raise ValueError("empty or mismatched prediction/ground-truth arrays")
    abs_errors = [abs(p - g) for p, g in zip(pred, gt)]
    rel_errors = [abs(p - g) / max(g, 1) for p, g in zip(pred, gt)]
    signed_errors = [p - g for p, g in zip(pred, gt)]

    # OLS with intercept: observed GT count = slope * predicted count + intercept.
    mean_pred = sum(pred) / n
    mean_gt = sum(gt) / n
    sxx = sum((p - mean_pred) ** 2 for p in pred)
    slope = (
        sum((p - mean_pred) * (g - mean_gt) for p, g in zip(pred, gt)) / sxx
        if sxx > 0
        else 0.0
    )
    intercept = mean_gt - slope * mean_pred
    sse = sum((g - (slope * p + intercept)) ** 2 for p, g in zip(pred, gt))
    sst = sum((g - mean_gt) ** 2 for g in gt)
    r2 = 1.0 - sse / sst if sst > 0 else None
    return {
        "n_images": n,
        "gt_boxes_total": sum(gt),
        "pred_boxes_total": sum(pred),
        "mae_per_image": sum(abs_errors) / n,
        "relative_error_percent": 100.0 * sum(rel_errors) / n,
        "r2_per_image_linear_gt_on_pred": r2,
        "regression_slope_gt_on_pred": slope,
        "regression_intercept": intercept,
        "mean_signed_error_pred_minus_gt": sum(signed_errors) / n,
        "max_abs_error_per_image": max(abs_errors),
    }


def ground_truth(label_dir: Path, stem: str) -> int:
    lines = [
        line.strip()
        for line in (label_dir / f"{stem}.txt").read_text(encoding="utf-8-sig").splitlines()
        if line.strip()
    ]
    return len(lines)


def summarize_training(run_dir: Path) -> dict[str, object]:
    import pandas as pd

    df = pd.read_csv(run_dir / "results.csv")
    df.columns = [column.strip() for column in df.columns]
    completed = len(df)
    improvement_columns = [c for c in ("fitness", "metrics/fitness") if c in df.columns]
    if not improvement_columns and "metrics/mAP50-95(B)" in df.columns:
        # Ultralytics 8.4.265 DetectionMetrics fitness weights only mAP50-95.
        improvement_columns = ["metrics/mAP50-95(B)"]
    best_row = None
    best_epoch = None
    if improvement_columns and completed:
        series = pd.to_numeric(df[improvement_columns[0]], errors="coerce")
        idx = series.idxmax()
        best_row = df.loc[idx].to_dict()
        best_epoch = int(best_row["epoch"]) if "epoch" in best_row else int(idx) + 1
    columns = [
        c
        for c in df.columns
        if c == "epoch"
        or c == "time"
        or c == "fitness"
        or c.startswith("metrics/")
        or c.startswith("train/")
        or c.startswith("val/")
    ]
    history = []
    for _, row in df.iterrows():
        history.append(
            {
                c: (None if pd.isna(row[c]) else float(row[c]))
                for c in columns
            }
        )
    result: dict[str, object] = {
        "completed_epochs": completed,
        "requested_epochs": None,
        "results_csv_columns": list(df.columns),
        "best_epoch_by_val_fitness": best_epoch,
        "fitness_selection_metric": improvement_columns[0] if improvement_columns else None,
        "history": history,
    }
    args_yaml = run_dir / "args.yaml"
    if args_yaml.is_file():
        result["args_yaml_sha256"] = sha256(args_yaml)
    request = run_dir / "run-request.json"
    if request.is_file():
        req = json.loads(request.read_text(encoding="utf-8"))
        result["requested_epochs"] = req.get("epochs")
        result["request"] = req
    finish = run_dir / "run-finish.json"
    if finish.is_file():
        result["finish"] = json.loads(finish.read_text(encoding="utf-8"))
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--data-root", type=Path, required=True)
    parser.add_argument("--splits", nargs="+", default=["val", "test"])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--pairs-out", type=Path, required=True)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--conf", type=float, default=0.25)
    parser.add_argument("--iou", type=float, default=0.6)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--max-det", type=int, default=1000)
    parser.add_argument("--device", default="0", help="Ultralytics device, e.g. 0 for first CUDA GPU or cpu")
    parser.add_argument("--run-dir", type=Path)
    args = parser.parse_args()

    os.environ["YOLO_OFFLINE"] = "true"
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    os.environ.setdefault("OMP_NUM_THREADS", "8")
    os.environ.setdefault("MKL_NUM_THREADS", "8")
    import torch
    import ultralytics
    from ultralytics import YOLO

    if args.device != "cpu" and not torch.cuda.is_available():
        raise SystemExit("CUDA requested but not available; run on the GPU instance with a CUDA PyTorch image")
    env = environment_info()

    started_at = datetime.now().astimezone().isoformat(timespec="seconds")
    t_all = time.monotonic()
    model = YOLO(str(args.model))
    rows: list[dict[str, object]] = []
    split_results: dict[str, object] = {}

    for split in args.splits:
        t0 = time.monotonic()
        image_dir = args.data_root / "images" / split
        label_dir = args.data_root / "labels" / split
        images = sorted(image_dir.glob("*.jpg"))
        stems = {path.stem for path in images}
        label_stems = {path.stem for path in label_dir.glob("*.txt")}
        if stems != label_stems:
            raise ValueError(
                f"{split}: image/label stem mismatch "
                f"only_images={len(stems - label_stems)} only_labels={len(label_stems - stems)}"
            )
        print(
            f"[evaluate_counts] split={split} n_images={len(images)} "
            f"conf={args.conf} iou={args.iou} imgsz={args.imgsz} max_det={args.max_det}",
            flush=True,
        )
        pred: list[int] = []
        gt: list[int] = []
        seen: set[str] = set()
        results = model.predict(
            source=[str(path) for path in images],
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
            show=False,
            verbose=False,
        )
        for result in results:
            path = Path(result.path)
            stem = path.stem
            if stem in seen:
                raise ValueError(f"duplicate prediction result: {stem}")
            seen.add(stem)
            predicted = int(len(result.boxes))
            actual = ground_truth(label_dir, stem)
            pred.append(predicted)
            gt.append(actual)
            rows.append(
                {
                    "split": split,
                    "image": path.name,
                    "gt_count": actual,
                    "pred_count": predicted,
                    "abs_error": abs(predicted - actual),
                    "relative_error_fraction": abs(predicted - actual) / max(actual, 1),
                }
            )
        if seen != stems:
            raise ValueError(f"{split}: got {len(seen)} results for {len(stems)} images")
        split_metrics = metrics(pred, gt)
        split_metrics["wall_seconds"] = round(time.monotonic() - t0, 3)
        split_metrics["images_per_second"] = round(len(images) / split_metrics["wall_seconds"], 3)
        split_results[split] = split_metrics
        print(
            "[evaluate_counts] "
            + json.dumps({"split": split, **split_metrics}, ensure_ascii=False),
            flush=True,
        )

    args.pairs_out.parent.mkdir(parents=True, exist_ok=True)
    with args.pairs_out.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)

    result: dict[str, object] = {
        "schema": "e1-count-metrics-v1",
        "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "script": {
            "path": str(Path(__file__).resolve()),
            "sha256": sha256(Path(__file__).resolve()),
        },
        "evaluation": {
            "protocol": "Ultralytics YOLO.predict on each image; count len(result.boxes); GT = non-empty label lines",
            "imgsz": args.imgsz,
            "conf": args.conf,
            "iou_nms": args.iou,
            "batch": args.batch,
            "max_det": args.max_det,
            "device": args.device,
            "augment": False,
            "stream": True,
            "gt_max_count_val_test": 190,
            "r2_definition": "per-image OLS with intercept, regress GT count on predicted count; R2 = 1 - SSE/SST (equals squared Pearson r)",
            "mae_definition": "mean(abs(pred_count - gt_count)) over images, spikes/image",
            "relative_error_definition": "100 * mean(abs(pred_count - gt_count) / max(gt_count, 1)) over images",
            "test_usage": "report only after checkpoint was selected on val; test cannot change epoch/checkpoint/thresholds",
        },
        "versions": {
            "python": os.sys.version.split()[0],
            "torch": torch.__version__,
            "ultralytics": ultralytics.__version__,
            "torch_threads": torch.get_num_threads(),
            "kmp_duplicate_lib_ok": os.environ.get("KMP_DUPLICATE_LIB_OK"),
            "environment": env,
        },
        "model": {
            "path": str(args.model),
            "size_bytes": args.model.stat().st_size,
            "sha256": sha256(args.model),
        },
        "data_root": str(args.data_root),
        "splits": split_results,
        "pairs_csv": {
            "path": str(args.pairs_out),
            "sha256": sha256(args.pairs_out),
            "rows": len(rows),
        },
        "evaluation_wall_seconds": round(time.monotonic() - t_all, 3),
        "started_at": started_at,
    }
    if args.run_dir:
        result["training"] = summarize_training(args.run_dir)
        result["training"]["run_dir"] = str(args.run_dir)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    print("[evaluate_counts] WROTE " + str(args.out), flush=True)


if __name__ == "__main__":
    main()
