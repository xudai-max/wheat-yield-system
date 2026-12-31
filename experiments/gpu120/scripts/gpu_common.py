"""Shared environment, checksum and dataset-check helpers for the GPU 120-epoch suite."""

from __future__ import annotations

import hashlib
import json
import os
import platform
import subprocess
import sys
from datetime import datetime
from pathlib import Path

EXPECTED_DATASET = {
    "train": {"images": 3655, "boxes": 163651, "empty": 50},
    "val": {"images": 1476, "boxes": 44347, "empty": 28},
    "test": {"images": 1381, "boxes": 67373, "empty": 47},
}
EXPECTED_TOTALS = {"images": 6512, "boxes": 275371, "empty": 125}

EXPECTED_WEIGHTS = {
    "yolov8n": {
        "filename": "yolov8n.pt",
        "sha256": "31e20dde3def09e2cf938c7be6fe23d9150bbbe503982af13345706515f2ef95",
        "size_bytes": 6534387,
        "source": "https://hf-mirror.com/Ultralytics/YOLOv8/resolve/main/yolov8n.pt",
        "source_note": "Ultralytics official HF model repo; same bytes as D:/datasets/wheat/weights/yolov8n.pt (E1 CPU pre-experiment).",
    },
    "yolo11n": {
        "filename": "yolo11n.pt",
        "sha256": "0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1",
        "size_bytes": 5613764,
        "source": "https://hf-mirror.com/Ultralytics/YOLO11/resolve/main/yolo11n.pt",
        "source_note": "Ultralytics official HF model repo; downloaded 2026-12-31, size and X-Linked-Etag verified.",
    },
}
TARGET_ULTRALYTICS = "8.4.265"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def run_command(cmd: list[str], timeout: int = 30) -> dict:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
        return {"cmd": cmd, "returncode": proc.returncode, "stdout": proc.stdout.strip(), "stderr": proc.stderr.strip()}
    except Exception as exc:  # noqa: BLE001
        return {"cmd": cmd, "returncode": None, "stdout": "", "stderr": f"{type(exc).__name__}: {exc}"}


def environment_info() -> dict:
    import torch
    import ultralytics

    info: dict = {
        "recorded_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "python": platform.python_version(),
        "python_executable": sys.executable,
        "platform": platform.platform(),
        "torch": torch.__version__,
        "torch_cuda_version": torch.version.cuda,
        "torch_cuda_available": bool(torch.cuda.is_available()),
        "torch_cuda_device_count": int(torch.cuda.device_count()) if torch.cuda.is_available() else 0,
        "ultralytics": ultralytics.__version__,
        "ultralytics_expected": TARGET_ULTRALYTICS,
        "cuda_visible_devices": os.environ.get("CUDA_VISIBLE_DEVICES"),
        "cpu_count": os.cpu_count(),
        "nvidia_smi_query": run_command(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,driver_version,compute_cap",
                "--format=csv,noheader",
            ]
        ),
        "nvidia_smi_gpus": run_command(["nvidia-smi", "-L"]),
    }
    if torch.cuda.is_available():
        gpus = []
        for idx in range(torch.cuda.device_count()):
            props = torch.cuda.get_device_properties(idx)
            gpus.append(
                {
                    "index": idx,
                    "name": props.name,
                    "total_memory_bytes": int(props.total_memory),
                    "total_memory_gib": round(props.total_memory / (1024**3), 2),
                    "major": int(props.major),
                    "minor": int(props.minor),
                    "multi_processor_count": int(props.multi_processor_count),
                }
            )
        info["cuda_devices"] = gpus
    try:
        import pandas as pd

        info["pandas"] = pd.__version__
    except Exception as exc:  # noqa: BLE001
        info["pandas_error"] = f"{type(exc).__name__}: {exc}"
    return info


def summarize_dataset(dataset_root: Path) -> dict:
    """Read-only structural counts and expected-v1 checks (no writes to dataset)."""
    result: dict = {"root": str(dataset_root), "splits": {}, "totals": {}, "matches_expected_v1": True}
    total_images = total_labels = total_boxes = total_empty = 0
    for split, expected in EXPECTED_DATASET.items():
        image_dir = dataset_root / "images" / split
        label_dir = dataset_root / "labels" / split
        images = sorted(image_dir.glob("*.jpg"))
        labels = sorted(label_dir.glob("*.txt"))
        image_stems = {p.stem for p in images}
        label_stems = {p.stem for p in labels}
        boxes = malformed = non_class0 = 0
        empty = 0
        for label in labels:
            lines = [ln.strip() for ln in label.read_text(encoding="utf-8-sig").splitlines() if ln.strip()]
            if not lines:
                empty += 1
                continue
            for line in lines:
                parts = line.split()
                if len(parts) != 5:
                    malformed += 1
                    continue
                if parts[0] != "0":
                    non_class0 += 1
                try:
                    cx, cy, w, h = (float(v) for v in parts[1:])
                except ValueError:
                    malformed += 1
                    continue
                if any(v < 0.0 or v > 1.0 for v in (cx, cy, w, h)):
                    malformed += 1
                    continue
                boxes += 1
        split_summary = {
            "images": len(images),
            "labels": len(labels),
            "boxes": boxes,
            "empty_labels": empty,
            "malformed_lines": malformed,
            "non_class0_lines": non_class0,
            "only_images": len(image_stems - label_stems),
            "only_labels": len(label_stems - image_stems),
            "expected": expected,
            "matches_expected": (
                len(images) == expected["images"]
                and len(labels) == expected["images"]
                and boxes == expected["boxes"]
                and empty == expected["empty"]
                and malformed == 0
                and non_class0 == 0
                and image_stems == label_stems
            ),
        }
        result["splits"][split] = split_summary
        result["matches_expected_v1"] = result["matches_expected_v1"] and split_summary["matches_expected"]
        total_images += len(images)
        total_labels += len(labels)
        total_boxes += boxes
        total_empty += empty
    result["totals"] = {
        "images": total_images,
        "labels": total_labels,
        "boxes": total_boxes,
        "empty_labels": total_empty,
        "matches_expected": (
            total_images == EXPECTED_TOTALS["images"]
            and total_labels == EXPECTED_TOTALS["images"]
            and total_boxes == EXPECTED_TOTALS["boxes"]
            and total_empty == EXPECTED_TOTALS["empty"]
        ),
    }
    result["matches_expected_v1"] = result["matches_expected_v1"] and result["totals"]["matches_expected"]
    return result


def weight_info(weights_dir: Path, model_key: str) -> dict:
    spec = EXPECTED_WEIGHTS[model_key]
    path = weights_dir / spec["filename"]
    exists = path.is_file()
    actual_sha = sha256(path) if exists else None
    actual_size = path.stat().st_size if exists else None
    return {
        "model_key": model_key,
        "path": str(path),
        "exists": exists,
        "size_bytes": actual_size,
        "expected_size_bytes": spec["size_bytes"],
        "sha256": actual_sha,
        "expected_sha256": spec["sha256"],
        "size_ok": actual_size == spec["size_bytes"],
        "sha256_ok": actual_sha == spec["sha256"],
        "source": spec["source"],
        "source_note": spec["source_note"],
    }


def disk_free_gib(path: Path) -> float | None:
    try:
        import shutil

        anchor = path if path.exists() else path.parent
        while not anchor.exists() and anchor != anchor.parent:
            anchor = anchor.parent
        return round(shutil.disk_usage(anchor).free / (1024**3), 2)
    except Exception:  # noqa: BLE001
        return None
