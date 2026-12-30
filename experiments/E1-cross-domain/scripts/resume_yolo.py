"""Resume the interrupted offline YOLOv8 CPU training run from last.pt.

The checkpoint passed to --checkpoint must be the last.pt written at the end of
a completed epoch (optimizer + EMA state present). Ultralytics resume=True
restores train_args (epochs=8, imgsz=640, batch=8, optimizer=AdamW, ...) and
continues from the next epoch in the same run directory.

Optional --console-log tees stdout/stderr to both the console and a UTF-8 file
(so the live progress bar stays visible while an evidence log is archived).
Optional --deadline-seconds exits the process abruptly when the wall budget is
exceeded; completed epochs remain saved in last.pt / results.csv.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import sys
import threading
import time
from datetime import datetime
from pathlib import Path


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class _Tee:
    """Write to several text streams; keeps console tty semantics for tqdm."""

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


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--request-out", type=Path, required=True)
    parser.add_argument("--finish-out", type=Path, required=True)
    parser.add_argument("--console-log", type=Path, default=None)
    parser.add_argument("--deadline-seconds", type=int, default=0)
    args = parser.parse_args()

    log_handle = None
    if args.console_log is not None:
        args.console_log.parent.mkdir(parents=True, exist_ok=True)
        log_handle = args.console_log.open("w", encoding="utf-8", newline="")
        sys.stdout = _Tee(sys.__stdout__, log_handle)
        sys.stderr = _Tee(sys.__stderr__, log_handle)

    def _hard_deadline(seconds: int) -> None:
        message = (
            f"\n[resume_yolo] HARD DEADLINE {seconds}s reached at "
            f"{datetime.now().astimezone().isoformat(timespec='seconds')}; exiting (completed epochs remain saved).\n"
        )
        try:
            print(message, flush=True)
        except Exception:
            pass
        try:
            sys.stdout.flush()
            sys.stderr.flush()
        except Exception:
            pass
        os._exit(3)

    # Same offline / OpenMP workaround env as train_yolo.py, set before imports.
    os.environ["YOLO_OFFLINE"] = "true"
    os.environ["YOLO_VERBOSE"] = "true"
    os.environ["PYTHONUNBUFFERED"] = "1"
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    os.environ.setdefault("OMP_NUM_THREADS", "8")
    os.environ.setdefault("MKL_NUM_THREADS", "8")

    import torch
    import ultralytics
    from ultralytics import YOLO

    ckpt = torch.load(args.checkpoint, map_location="cpu", weights_only=False)
    request = {
        "started_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "script": str(Path(__file__).resolve()),
        "script_sha256": sha256(Path(__file__).resolve()),
        "python": platform.python_version(),
        "torch": torch.__version__,
        "ultralytics": ultralytics.__version__,
        "torch_threads_before_trainer_select": torch.get_num_threads(),
        "omp_num_threads_env": os.environ.get("OMP_NUM_THREADS"),
        "mkl_num_threads_env": os.environ.get("MKL_NUM_THREADS"),
        "kmp_duplicate_lib_ok": os.environ.get("KMP_DUPLICATE_LIB_OK"),
        "offline_env": os.environ["YOLO_OFFLINE"],
        "checkpoint": str(args.checkpoint),
        "checkpoint_sha256": sha256(args.checkpoint),
        "checkpoint_epoch_zero_based": ckpt.get("epoch"),
        "checkpoint_best_fitness": ckpt.get("best_fitness"),
        "checkpoint_date": ckpt.get("date"),
        "has_optimizer_state": ckpt.get("optimizer") is not None,
        "has_ema_state": ckpt.get("ema") is not None,
        "train_args_epochs": ckpt.get("train_args", {}).get("epochs"),
        "train_args_imgsz": ckpt.get("train_args", {}).get("imgsz"),
        "train_args_batch": ckpt.get("train_args", {}).get("batch"),
        "train_args_optimizer": ckpt.get("train_args", {}).get("optimizer"),
        "train_args_dataset": ckpt.get("train_args", {}).get("data"),
        "resume": True,
        "console_log": str(args.console_log) if args.console_log else None,
        "deadline_seconds": args.deadline_seconds,
    }
    args.request_out.parent.mkdir(parents=True, exist_ok=True)
    args.request_out.write_text(
        json.dumps(request, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print("RESUME_REQUEST " + json.dumps(request, ensure_ascii=False), flush=True)

    if args.deadline_seconds > 0:
        watchdog = threading.Timer(args.deadline_seconds, _hard_deadline, args=(args.deadline_seconds,))
        watchdog.daemon = True
        watchdog.start()

    model = YOLO(str(args.checkpoint))
    t0 = time.monotonic()
    model.train(resume=True)
    elapsed = time.monotonic() - t0

    trainer = model.trainer
    save_dir = Path(trainer.save_dir) if trainer else None
    results_rows = None
    if save_dir is not None and (save_dir / "results.csv").is_file():
        lines = [
            line
            for line in (save_dir / "results.csv").read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]
        results_rows = max(0, len(lines) - 1)
    finish = {
        "finished_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "elapsed_seconds": round(elapsed, 3),
        "resume_from_epoch_zero_based": ckpt.get("epoch"),
        "last_epoch_zero_based": getattr(trainer, "epoch", None),
        "results_rows": results_rows,
        "trainer_metrics": {
            key: float(value)
            for key, value in (getattr(trainer, "metrics", {}) or {}).items()
            if isinstance(value, (int, float))
        },
        "save_dir": str(save_dir) if save_dir else None,
    }
    print("RUN_FINISH " + json.dumps(finish, ensure_ascii=False), flush=True)
    args.finish_out.parent.mkdir(parents=True, exist_ok=True)
    args.finish_out.write_text(
        json.dumps(finish, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    if log_handle is not None:
        log_handle.flush()


if __name__ == "__main__":
    main()