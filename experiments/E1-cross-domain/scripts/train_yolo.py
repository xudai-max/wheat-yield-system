"""Run one offline Ultralytics YOLOv8 detection training job on CPU."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import time
from datetime import datetime
from pathlib import Path


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--epochs", type=int, required=True)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--workers", type=int, default=0)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--time-hours", type=float, default=0.0)
    args = parser.parse_args()

    # Offline before importing ultralytics: suppress update/telemetry/asset downloads.
    os.environ["YOLO_OFFLINE"] = "true"
    os.environ["YOLO_VERBOSE"] = "true"
    os.environ["PYTHONUNBUFFERED"] = "1"
    # This conda install has Intel OpenMP DLLs under both torch\lib and Library\bin.
    # Ultralytics' suggested workaround lets the CPU process continue; record it explicitly.
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    os.environ.setdefault("OMP_NUM_THREADS", "8")
    os.environ.setdefault("MKL_NUM_THREADS", "8")
    import ultralytics
    import torch

    run_dir = args.project / args.name
    run_dir.mkdir(parents=True, exist_ok=True)
    request = {
        "started_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "python": platform.python_version(),
        "torch": torch.__version__,
        "ultralytics": ultralytics.__version__,
        "torch_threads_before_trainer_select": torch.get_num_threads(),
        "omp_num_threads_env": os.environ.get("OMP_NUM_THREADS"),
        "mkl_num_threads_env": os.environ.get("MKL_NUM_THREADS"),
        "kmp_duplicate_lib_ok": os.environ.get("KMP_DUPLICATE_LIB_OK"),
        "model": str(args.model),
        "model_sha256": sha256(args.model),
        "data": str(args.data),
        "epochs": args.epochs,
        "imgsz": args.imgsz,
        "batch": args.batch,
        "device": "cpu",
        "workers": args.workers,
        "amp": False,
        "cache": False,
        "project": str(args.project),
        "name": args.name,
        "exist_ok": True,
        "seed": args.seed,
        "deterministic": True,
        "offline_env": os.environ["YOLO_OFFLINE"],
        "time_hours": args.time_hours,
    }
    (run_dir / "run-request.json").write_text(
        json.dumps(request, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print("RUN_REQUEST " + json.dumps(request, ensure_ascii=False), flush=True)

    from ultralytics import YOLO

    model = YOLO(str(args.model))
    kwargs = {
        "data": str(args.data),
        "epochs": args.epochs,
        "imgsz": args.imgsz,
        "batch": args.batch,
        "device": "cpu",
        "workers": args.workers,
        "amp": False,
        "cache": False,
        "project": str(args.project),
        "name": args.name,
        "exist_ok": True,
        "seed": args.seed,
        "deterministic": True,
        "val": True,
        "plots": True,
        "save": True,
        "verbose": True,
    }
    if args.time_hours > 0:
        kwargs["time"] = args.time_hours

    t0 = time.monotonic()
    trained = model.train(**kwargs)
    elapsed = time.monotonic() - t0
    finish = {
        "finished_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "elapsed_seconds": round(elapsed, 3),
        "trainer_elapsed_seconds": getattr(model.trainer, "epoch_time", None),
        "trainer_metrics": {
            key: float(value)
            for key, value in (getattr(model.trainer, "metrics", {}) or {}).items()
            if isinstance(value, (int, float))
        },
        "save_dir": str(model.trainer.save_dir) if model.trainer else None,
    }
    print("RUN_FINISH " + json.dumps(finish, ensure_ascii=False), flush=True)
    (run_dir / "run-finish.json").write_text(
        json.dumps(finish, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    _ = trained


if __name__ == "__main__":
    main()
