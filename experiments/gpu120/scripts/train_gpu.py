"""Train one YOLO detector on GPU with the fixed 120-epoch protocol.

Example (AutoDL, after preflight passes):
  python train_gpu.py --model /root/autodl-tmp/wheat-data/weights/yolov8n.pt \
    --data /root/autodl-tmp/wheat-data/gwhd2021_yolo/data-autodl.yaml \
    --dataset-root /root/autodl-tmp/wheat-data/gwhd2021_yolo \
    --experiment-dir /root/autodl-tmp/wheat-yield-system/experiments/E1-main-120 \
    --name yolov8n_gpu_e120 --epochs 120 --device 0 --workers 8 --amp 1

Fixed protocol (both E1-main-120 and E6-compare):
  imgsz=640, batch=8, epochs=120 (or 1 for the separate smoke timing run),
  seed=42, workers/amp identical for both models, cache=False, deterministic=True,
  patience=200 (so all 120 epochs run), fraction=1.0, val=True, plots=True, save=True.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gpu_common import (  # noqa: E402
    environment_info,
    sha256,
    summarize_dataset,
    write_json,
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--dataset-root", type=Path, default=None)
    parser.add_argument("--experiment-dir", type=Path, required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--epochs", type=int, default=120)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--device", default="0")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--amp", type=int, choices=[0, 1], default=1)
    parser.add_argument("--time-hours", type=float, default=0.0)
    parser.add_argument("--smoke", action="store_true", help="Mark this as a smoke/timing run (should be 1 epoch).")
    return parser.parse_args()


def clean_metrics(raw: object) -> dict:
    out: dict[str, float] = {}
    if isinstance(raw, dict):
        for key, value in raw.items():
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                fvalue = float(value)
                if math.isfinite(fvalue):
                    out[str(key)] = fvalue
    return out


def main() -> None:
    args = parse_args()
    if args.smoke and args.epochs != 1:
        raise SystemExit("--smoke requires --epochs 1 so timing is not mixed with formal training")
    if not args.smoke and args.epochs < 120:
        raise SystemExit("formal training must use >=120 epochs")
    if not args.model.is_file():
        raise SystemExit(f"model weight not found: {args.model}")
    if not args.data.is_file():
        raise SystemExit(f"data yaml not found: {args.data}")

    os.environ["YOLO_OFFLINE"] = "true"
    os.environ["YOLO_VERBOSE"] = "true"
    os.environ["PYTHONUNBUFFERED"] = "1"
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    import torch
    import ultralytics
    from ultralytics import YOLO

    if not torch.cuda.is_available():
        raise SystemExit("CUDA is not available; run preflight_gpu.py and check the AutoDL GPU image first")
    if ultralytics.__version__ != "8.4.265":
        raise SystemExit(f"ultralytics {ultralytics.__version__} != required 8.4.265")

    project = args.experiment_dir / "runs"
    run_dir = project / args.name
    if run_dir.exists():
        raise SystemExit(f"run directory already exists (use resume_gpu.py or a new name): {run_dir}")
    run_dir.mkdir(parents=True, exist_ok=False)

    env = environment_info()
    device_index = 0
    if args.device not in ("0", "cuda:0"):
        raise SystemExit("this suite expects --device 0 (single GPU); change deliberately and record why")
    torch.cuda.set_device(device_index)
    torch.cuda.reset_peak_memory_stats(device_index)

    request = {
        "schema": "gpu120-train-request-v1",
        "started_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "experiment_dir": str(args.experiment_dir),
        "project": str(project),
        "name": args.name,
        "smoke": bool(args.smoke),
        "script": {"path": str(Path(__file__).resolve()), "sha256": sha256(Path(__file__).resolve())},
        "environment": env,
        "model": {
            "path": str(args.model),
            "size_bytes": args.model.stat().st_size,
            "sha256": sha256(args.model),
        },
        "data": {
            "yaml_path": str(args.data),
            "yaml_sha256": sha256(args.data),
            "dataset_root": str(args.dataset_root) if args.dataset_root else None,
        },
        "training_args": {
            "epochs": args.epochs,
            "imgsz": args.imgsz,
            "batch": args.batch,
            "seed": args.seed,
            "device": args.device,
            "workers": args.workers,
            "amp": bool(args.amp),
            "cache": False,
            "deterministic": True,
            "patience": 200,
            "fraction": 1.0,
            "val": True,
            "plots": True,
            "save": True,
            "exist_ok": True,
            "optimizer_requested": "auto",
        },
    }
    if args.dataset_root is not None:
        request["data"]["dataset_summary"] = summarize_dataset(args.dataset_root)
    if args.time_hours > 0:
        request["training_args"]["time_hours"] = args.time_hours
    write_json(run_dir / "run-request.json", request)
    print("RUN_REQUEST " + json.dumps(request, ensure_ascii=False), flush=True)

    model = YOLO(str(args.model))
    kwargs = {
        "data": str(args.data),
        "epochs": args.epochs,
        "imgsz": args.imgsz,
        "batch": args.batch,
        "device": args.device,
        "workers": args.workers,
        "amp": bool(args.amp),
        "cache": False,
        "project": str(project),
        "name": args.name,
        "exist_ok": True,
        "seed": args.seed,
        "deterministic": True,
        "patience": 200,
        "fraction": 1.0,
        "val": True,
        "plots": True,
        "save": True,
        "verbose": True,
    }
    if args.time_hours > 0:
        kwargs["time"] = args.time_hours

    t0 = time.monotonic()
    try:
        model.train(**kwargs)
    except Exception as exc:
        failure = {
            "failed_at": datetime.now().astimezone().isoformat(timespec="seconds"),
            "elapsed_seconds": round(time.monotonic() - t0, 3),
            "error": f"{type(exc).__name__}: {exc}",
            "run_dir": str(run_dir),
        }
        write_json(run_dir / "run-failure.json", failure)
        raise
    elapsed = time.monotonic() - t0

    trainer = model.trainer
    save_dir = Path(trainer.save_dir) if trainer else run_dir
    results_csv = save_dir / "results.csv"
    rows = None
    if results_csv.is_file():
        rows = max(0, len([ln for ln in results_csv.read_text(encoding="utf-8").splitlines() if ln.strip()]) - 1)
    best_path = save_dir / "weights" / "best.pt"
    last_path = save_dir / "weights" / "last.pt"
    finish = {
        "schema": "gpu120-train-finish-v1",
        "finished_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "elapsed_seconds": round(elapsed, 3),
        "smoke": bool(args.smoke),
        "results_rows": rows,
        "last_epoch_zero_based": getattr(trainer, "epoch", None),
        "trainer_metrics": clean_metrics(getattr(trainer, "metrics", None)),
        "save_dir": str(save_dir),
        "cuda_peak_memory_allocated_gib": round(torch.cuda.max_memory_allocated(device_index) / (1024**3), 3),
        "weights": {
            "best": {
                "path": str(best_path),
                "exists": best_path.is_file(),
                "size_bytes": best_path.stat().st_size if best_path.is_file() else None,
                "sha256": sha256(best_path) if best_path.is_file() else None,
            },
            "last": {
                "path": str(last_path),
                "exists": last_path.is_file(),
                "size_bytes": last_path.stat().st_size if last_path.is_file() else None,
                "sha256": sha256(last_path) if last_path.is_file() else None,
            },
        },
    }
    write_json(run_dir / "run-finish.json", finish)
    print("RUN_FINISH " + json.dumps(finish, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
