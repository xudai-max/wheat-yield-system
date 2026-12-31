"""Resume an interrupted GPU 120-epoch run from last.pt.

Usage (AutoDL):
  python resume_gpu.py \
    --checkpoint /root/autodl-tmp/wheat-yield-system/experiments/E1-main-120/runs/yolov8n_gpu_e120/weights/last.pt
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
from gpu_common import environment_info, sha256, write_json  # noqa: E402


class _Tee:
    def __init__(self, *streams):
        self._streams = streams

    def write(self, data):
        for stream in self._streams:
            try:
                stream.write(data)
            except Exception:
                pass
        return len(data)

    def flush(self):
        for stream in self._streams:
            try:
                stream.flush()
            except Exception:
                pass

    def isatty(self):
        try:
            return self._streams[0].isatty()
        except Exception:
            return False

    def fileno(self):
        return self._streams[0].fileno()

    @property
    def encoding(self):
        return getattr(self._streams[0], "encoding", "utf-8")


def clean_metrics(raw: object) -> dict:
    out: dict[str, float] = {}
    if isinstance(raw, dict):
        for key, value in raw.items():
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                fvalue = float(value)
                if math.isfinite(fvalue):
                    out[str(key)] = fvalue
    return out


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--request-out", type=Path, default=None)
    parser.add_argument("--finish-out", type=Path, default=None)
    parser.add_argument("--console-log", type=Path, default=None)
    parser.add_argument("--deadline-seconds", type=int, default=0)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.request_out is None:
        args.request_out = args.checkpoint.parent.parent / "resume-request.json"
    if args.finish_out is None:
        args.finish_out = args.checkpoint.parent.parent / "run-finish-resume.json"
    if not args.checkpoint.is_file():
        raise SystemExit(f"checkpoint not found: {args.checkpoint}")

    log_handle = None
    if args.console_log is not None:
        args.console_log.parent.mkdir(parents=True, exist_ok=True)
        log_handle = args.console_log.open("w", encoding="utf-8", newline="")
        sys.stdout = _Tee(sys.__stdout__, log_handle)
        sys.stderr = _Tee(sys.__stderr__, log_handle)

    os.environ["YOLO_OFFLINE"] = "true"
    os.environ["YOLO_VERBOSE"] = "true"
    os.environ["PYTHONUNBUFFERED"] = "1"
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    import torch
    import ultralytics
    from ultralytics import YOLO

    if not torch.cuda.is_available():
        raise SystemExit("CUDA is not available; check the AutoDL GPU image first")
    if ultralytics.__version__ != "8.4.265":
        raise SystemExit(f"ultralytics {ultralytics.__version__} != required 8.4.265")

    ckpt = torch.load(args.checkpoint, map_location="cpu", weights_only=False)
    env = environment_info()
    request = {
        "schema": "gpu120-resume-request-v1",
        "started_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "script": {"path": str(Path(__file__).resolve()), "sha256": sha256(Path(__file__).resolve())},
        "environment": env,
        "checkpoint": str(args.checkpoint),
        "checkpoint_size_bytes": args.checkpoint.stat().st_size,
        "checkpoint_sha256": sha256(args.checkpoint),
        "checkpoint_epoch_zero_based": ckpt.get("epoch"),
        "checkpoint_best_fitness": ckpt.get("best_fitness"),
        "checkpoint_date": ckpt.get("date"),
        "has_optimizer_state": ckpt.get("optimizer") is not None,
        "has_ema_state": ckpt.get("ema") is not None,
        "train_args_epochs": (ckpt.get("train_args") or {}).get("epochs"),
        "train_args_imgsz": (ckpt.get("train_args") or {}).get("imgsz"),
        "train_args_batch": (ckpt.get("train_args") or {}).get("batch"),
        "train_args_seed": (ckpt.get("train_args") or {}).get("seed"),
        "train_args_dataset": (ckpt.get("train_args") or {}).get("data"),
        "train_args_workers": (ckpt.get("train_args") or {}).get("workers"),
        "train_args_amp": (ckpt.get("train_args") or {}).get("amp"),
        "train_args_device": (ckpt.get("train_args") or {}).get("device"),
        "resume": True,
        "console_log": str(args.console_log) if args.console_log else None,
        "deadline_seconds": args.deadline_seconds,
    }
    write_json(args.request_out, request)
    print("RESUME_REQUEST " + json.dumps(request, ensure_ascii=False), flush=True)

    if args.deadline_seconds > 0:
        import threading

        def _hard_deadline(seconds: int) -> None:
            print(f"[resume_gpu] HARD DEADLINE {seconds}s reached; completed epochs remain saved.", flush=True)
            try:
                sys.stdout.flush()
                sys.stderr.flush()
            except Exception:
                pass
            os._exit(3)

        watchdog = threading.Timer(args.deadline_seconds, _hard_deadline, args=(args.deadline_seconds,))
        watchdog.daemon = True
        watchdog.start()

    torch.cuda.reset_peak_memory_stats(0)
    model = YOLO(str(args.checkpoint))
    t0 = time.monotonic()
    model.train(resume=True)
    elapsed = time.monotonic() - t0

    trainer = model.trainer
    save_dir = Path(trainer.save_dir) if trainer else args.checkpoint.parent.parent
    results_csv = save_dir / "results.csv"
    rows = None
    if results_csv.is_file():
        rows = max(0, len([ln for ln in results_csv.read_text(encoding="utf-8").splitlines() if ln.strip()]) - 1)
    best_path = save_dir / "weights" / "best.pt"
    last_path = save_dir / "weights" / "last.pt"
    finish = {
        "schema": "gpu120-resume-finish-v1",
        "finished_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "elapsed_seconds": round(elapsed, 3),
        "resume_from_epoch_zero_based": ckpt.get("epoch"),
        "last_epoch_zero_based": getattr(trainer, "epoch", None),
        "results_rows": rows,
        "trainer_metrics": clean_metrics(getattr(trainer, "metrics", None)),
        "save_dir": str(save_dir),
        "cuda_peak_memory_allocated_gib": round(torch.cuda.max_memory_allocated(0) / (1024**3), 3),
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
    write_json(args.finish_out, finish)
    print("RUN_FINISH " + json.dumps(finish, ensure_ascii=False), flush=True)
    if log_handle is not None:
        log_handle.flush()


if __name__ == "__main__":
    main()
