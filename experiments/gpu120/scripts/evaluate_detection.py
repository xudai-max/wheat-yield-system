"""Secondary standard Ultralytics validation: mAP at validation defaults (GPU 120 suite).

Protocol is unchanged from E1: conf=0.001, iou=0.7, max_det=300, imgsz=640, batch=8.
"""

from __future__ import annotations

import argparse
import hashlib
import json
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


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--data-yaml", type=Path, required=True)
    parser.add_argument("--split", choices=["val", "test"], required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--conf", type=float, default=0.001)
    parser.add_argument("--iou", type=float, default=0.7)
    parser.add_argument("--max-det", type=int, default=300)
    parser.add_argument("--device", default="0", help="Ultralytics device, e.g. 0 for first CUDA GPU or cpu")
    parser.add_argument("--workers", type=int, default=0)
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

    model = YOLO(str(args.model))
    t0 = time.monotonic()
    result = model.val(
        data=str(args.data_yaml),
        split=args.split,
        imgsz=args.imgsz,
        batch=args.batch,
        device=args.device,
        workers=args.workers,
        conf=args.conf,
        iou=args.iou,
        max_det=args.max_det,
        plots=False,
        project=str(args.project),
        name=f"det_{args.split}",
        exist_ok=True,
        verbose=True,
    )
    payload = {
        "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "script_sha256": sha256(Path(__file__).resolve()),
        "protocol": {
            "note": "Secondary detection metric, separate from the fixed count operating point (conf=0.25, NMS IoU=0.6).",
            "split": args.split,
            "imgsz": args.imgsz,
            "batch": args.batch,
            "device": args.device,
            "workers": args.workers,
            "conf": args.conf,
            "iou_nms": args.iou,
            "max_det": args.max_det,
        },
        "model": {
            "path": str(args.model),
            "size_bytes": args.model.stat().st_size,
            "sha256": sha256(args.model),
        },
        "versions": {
            "python": os.sys.version.split()[0],
            "torch": torch.__version__,
            "ultralytics": ultralytics.__version__,
            "environment": env,
        },
        "metrics": {
            "precision_B": float(result.box.mp),
            "recall_B": float(result.box.mr),
            "mAP50_B": float(result.box.map50),
            "mAP50_95_B": float(result.box.map),
        },
        "speed_ms_per_image": {key: float(value) for key, value in result.speed.items()},
        "wall_seconds": round(time.monotonic() - t0, 3),
        "save_dir": str(result.save_dir),
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    print("DETECTION_METRICS " + json.dumps(payload, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
