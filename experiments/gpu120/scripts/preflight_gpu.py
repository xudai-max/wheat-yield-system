"""Preflight before GPU training: CUDA, versions, dataset v1 counts, weight SHA-256, model load.

Writes ``preflight.json`` into the experiment directory. Read-only for the dataset.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gpu_common import (  # noqa: E402
    EXPECTED_WEIGHTS,
    TARGET_ULTRALYTICS,
    disk_free_gib,
    environment_info,
    sha256,
    summarize_dataset,
    weight_info,
    write_json,
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-key", choices=sorted(EXPECTED_WEIGHTS), required=True)
    parser.add_argument("--experiment-dir", type=Path, required=True)
    parser.add_argument("--dataset-root", type=Path, required=True)
    parser.add_argument("--data-yaml", type=Path, required=True)
    parser.add_argument("--weights-dir", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--skip-cuda-check", action="store_true", help="Local dry-run only; never use to start formal training.")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    os.environ["YOLO_OFFLINE"] = "true"
    result: dict = {
        "schema": "gpu120-preflight-v1",
        "checked_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "script": {"path": str(Path(__file__).resolve()), "sha256": sha256(Path(__file__).resolve())},
        "model_key": args.model_key,
        "cuda_check_skipped": bool(args.skip_cuda_check),
    }
    env = environment_info()
    result["environment"] = env
    checks: dict[str, bool] = {}
    checks["ultralytics_version_is_8_4_265"] = env.get("ultralytics") == TARGET_ULTRALYTICS
    cuda_ok = bool(env.get("torch_cuda_available")) and int(env.get("torch_cuda_device_count") or 0) > 0
    checks["cuda_available"] = True if args.skip_cuda_check else cuda_ok
    if args.skip_cuda_check:
        result["cuda_note"] = "CUDA check skipped for local dry-run only."

    dataset = summarize_dataset(args.dataset_root)
    result["dataset"] = dataset
    checks["dataset_matches_v1_expected"] = bool(dataset.get("matches_expected_v1"))

    yaml_info: dict = {"path": str(args.data_yaml), "exists": args.data_yaml.is_file()}
    if args.data_yaml.is_file():
        yaml_text = args.data_yaml.read_text(encoding="utf-8")
        yaml_info["sha256"] = sha256(args.data_yaml)
        yaml_info["content"] = yaml_text
        yaml_path_line = ""
        for line in yaml_text.splitlines():
            if line.strip().startswith("path:"):
                yaml_path_line = line.split(":", 1)[1].strip()
                break
        yaml_info["path_field"] = yaml_path_line
        yaml_info["path_field_exists"] = bool(yaml_path_line) and Path(yaml_path_line).is_dir()
        try:
            yaml_path_resolved = Path(yaml_path_line).resolve()
            dataset_resolved = args.dataset_root.resolve()
            yaml_info["path_field_matches_dataset_root"] = yaml_path_resolved == dataset_resolved
        except Exception:  # noqa: BLE001
            yaml_info["path_field_matches_dataset_root"] = False
        yaml_info["has_three_splits"] = all(
            token in yaml_text for token in ("train:", "val:", "test:")
        )
        yaml_info["nc_is_1"] = any(line.strip().replace(" ", "") == "nc:1" for line in yaml_text.splitlines())
        yaml_info["has_wheat_head_name"] = "wheat_head" in yaml_text
    result["data_yaml"] = yaml_info
    checks["data_yaml_valid"] = all(
        [
            yaml_info.get("exists"),
            yaml_info.get("path_field_exists"),
            yaml_info.get("path_field_matches_dataset_root"),
            yaml_info.get("has_three_splits"),
            yaml_info.get("nc_is_1"),
            yaml_info.get("has_wheat_head_name"),
        ]
    )

    winfo = weight_info(args.weights_dir, args.model_key)
    result["weights"] = winfo
    checks["weights_present"] = bool(winfo["exists"])
    checks["weights_size_ok"] = bool(winfo["size_ok"])
    checks["weights_sha256_ok"] = bool(winfo["sha256_ok"])

    load_info: dict = {"ok": False, "error": None}
    if winfo["exists"]:
        try:
            from ultralytics import YOLO

            model = YOLO(winfo["path"])
            load_info = {
                "ok": True,
                "task": getattr(model, "task", None),
                "parameter_count": int(sum(p.numel() for p in model.model.parameters())),
                "pretrained_class_count": len(getattr(model, "names", {}) or {}),
                "model_yaml": getattr(getattr(model, "model", None), "yaml", {}).get("yaml_file")
                if isinstance(getattr(getattr(model, "model", None), "yaml", None), dict)
                else None,
                "error": None,
            }
            checks["model_loads"] = load_info["task"] == "detect"
        except Exception as exc:  # noqa: BLE001
            load_info = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
            checks["model_loads"] = False
    else:
        checks["model_loads"] = False
    result["model_load"] = load_info

    result["disk_free_gib_at_experiment_dir"] = disk_free_gib(args.experiment_dir)
    checks["disk_free_ge_5_gib"] = bool(
        result["disk_free_gib_at_experiment_dir"] is not None
        and result["disk_free_gib_at_experiment_dir"] >= 5.0
    )
    result["checks"] = checks
    result["ok"] = all(checks.values())
    result["selected_compare_candidate"] = (
        "YOLO11n" if args.model_key == "yolo11n" and checks.get("model_loads") else None
    )
    if args.model_key == "yolo11n":
        result["yolo11n_decision_note"] = (
            "If ok=true, YOLO11n is the E6 first-choice contrast model; fall back to YOLOv10n/YOLOv5n only if preflight fails."
        )
    out = args.out if args.out is not None else args.experiment_dir / "preflight.json"
    write_json(out, result)
    print("PREFLIGHT " + ("OK" if result["ok"] else "FAILED") + " " + str(out), flush=True)
    for key, value in checks.items():
        print(f"  {'PASS' if value else 'FAIL'} {key}", flush=True)
    if not result["ok"]:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
