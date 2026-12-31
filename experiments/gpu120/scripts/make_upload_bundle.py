"""Local pre-GPU helper: build the <1 GiB upload zips for AutoDL.

Reads the read-only dataset copy and weights, writes everything under --out.
Does not modify the dataset source.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import zipfile
from datetime import datetime
from pathlib import Path

EXPECTED_WEIGHTS = {
    "yolov8n.pt": ("31e20dde3def09e2cf938c7be6fe23d9150bbbe503982af13345706515f2ef95", 6534387),
    "yolo11n.pt": ("0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1", 5613764),
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo-root", type=Path, required=True)
    parser.add_argument("--dataset-root", type=Path, required=True)
    parser.add_argument("--weights-dir-source", type=Path, required=True)
    parser.add_argument("--yolo11n-weight-source", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    repo = args.repo_root.resolve()
    ds = args.dataset_root.resolve()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    weights_stage = out / "weights"
    weights_stage.mkdir(parents=True, exist_ok=True)

    # Weights: copy and verify expected hashes before packaging.
    src_map = {
        "yolov8n.pt": args.weights_dir_source / "yolov8n.pt",
        "yolo11n.pt": args.yolo11n_weight_source,
    }
    for name, src in src_map.items():
        dst = weights_stage / name
        if src.resolve() != dst.resolve():
            shutil.copy2(src, dst)
        actual = sha256(dst)
        expected_sha, expected_size = EXPECTED_WEIGHTS[name]
        if dst.stat().st_size != expected_size or actual != expected_sha:
            raise SystemExit(f"weight check failed: {name} size={dst.stat().st_size} sha={actual}")
    print("[bundle] weights copied and verified", flush=True)

    # Remote data YAML (source data.yaml untouched).
    remote_root = "/root/autodl-tmp/wheat-data/gwhd2021_yolo"
    (out / "data-autodl.yaml").write_text(
        f"path: {remote_root}\n"
        "train: images/train\n"
        "val: images/val\n"
        "test: images/test\n"
        "nc: 1\n"
        "names:\n"
        "  0: wheat_head\n",
        encoding="utf-8",
        newline="\n",
    )

    entries: list[dict] = []

    def record(name: str, files: int, note: str) -> None:
        path = out / name
        size = path.stat().st_size
        if size >= 1024**3:
            raise SystemExit(f"{name} is >= 1 GiB ({size} bytes); split it before upload")
        entries.append(
            {
                "name": name,
                "bytes": size,
                "mib": round(size / (1024**2), 2),
                "sha256": sha256(path),
                "files": files,
                "note": note,
            }
        )
        print(f"[bundle] {name}: {size / (1024**2):.1f} MiB, {files} files", flush=True)

    # Labels + data yaml (+ metadata/summary), stored under gwhd2021_yolo/.
    zpath = out / "wheat-gwhd2021-labels-and-yaml.zip"
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        n = 0
        for split in ("train", "val", "test"):
            label_dir = ds / "labels" / split
            for path in sorted(label_dir.glob("*.txt")):
                arc = f"gwhd2021_yolo/labels/{split}/{path.name}"
                zf.write(path, arcname=arc)
                n += 1
        for extra, arc_name in (
            (out / "data-autodl.yaml", "gwhd2021_yolo/data-autodl.yaml"),
            (ds / "gwhd2021_metadata.csv", "gwhd2021_yolo/gwhd2021_metadata.csv"),
            (ds / "summary.md", "gwhd2021_yolo/summary.md"),
        ):
            if extra.is_file():
                zf.write(extra, arcname=arc_name)
                n += 1
            else:
                raise SystemExit(f"missing expected file: {extra}")
    record(zpath.name, n, "labels train/val/test + data-autodl.yaml + metadata/summary")

    # Images per split.
    for split in ("val", "test"):
        images = sorted((ds / "images" / split).glob("*.jpg"))
        zpath = out / f"wheat-gwhd2021-images-{split}.zip"
        with zipfile.ZipFile(zpath, "w", zipfile.ZIP_STORED) as zf:
            for path in images:
                zf.write(path, arcname=f"gwhd2021_yolo/images/{split}/{path.name}")
        record(zpath.name, len(images), f"images/{split} JPEG (stored, no re-encode)")

    # Train split into two independent zips, each < 1 GiB.
    train_images = sorted((ds / "images" / "train").glob("*.jpg"))
    if len(train_images) != 3655:
        raise SystemExit(f"expected 3655 train images, got {len(train_images)}")
    cut = 1828
    for part_idx, subset in enumerate((train_images[:cut], train_images[cut:]), start=1):
        zpath = out / f"wheat-gwhd2021-images-train-part{part_idx}.zip"
        with zipfile.ZipFile(zpath, "w", zipfile.ZIP_STORED) as zf:
            for path in subset:
                zf.write(path, arcname=f"gwhd2021_yolo/images/train/{path.name}")
        record(zpath.name, len(subset), f"images/train shard {part_idx}/2 JPEG (stored, no re-encode)")

    # Weights zip.
    zpath = out / "wheat-gpu120-weights.zip"
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for name in ("yolov8n.pt", "yolo11n.pt"):
            zf.write(weights_stage / name, arcname=f"weights/{name}")
    record(zpath.name, 2, "yolov8n.pt + yolo11n.pt")

    # Code zip: unpacked into /root/autodl-tmp -> wheat-yield-system/...
    code_paths: list[Path] = []
    code_paths += sorted((repo / "experiments" / "gpu120").rglob("*"))
    for name in ("README.md",):
        code_paths.append(repo / "experiments" / "E1-main-120" / name)
    for name in ("README.md", "model-selection.md", "local-yolo11n-load-check.json"):
        p = repo / "experiments" / "E6-compare" / name
        if p.is_file():
            code_paths.append(p)
    zpath = out / "wheat-gpu120-code.zip"
    n_code = 0
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for p in code_paths:
            if not p.is_file() or "__pycache__" in p.parts or p.suffix == ".pyc":
                continue
            rel = p.relative_to(repo)
            zf.write(p, arcname=f"wheat-yield-system/{rel.as_posix()}")
            n_code += 1
    record(zpath.name, n_code, "GPU suite scripts + experiment READMEs")

    manifest = {
        "schema": "gpu120-upload-manifest-v1",
        "created_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "purpose": "AutoDL GPU 120-epoch upload bundle for E1-main-120 (YOLOv8n) and E6-compare (YOLO11n)",
        "remote_layout": {
            "code_unzip_to": "/root/autodl-tmp/",
            "dataset_and_weights_unzip_to": "/root/autodl-tmp/wheat-data/",
            "dataset_root": remote_root,
            "weights_dir": "/root/autodl-tmp/wheat-data/weights",
        },
        "source_dataset_root": str(ds),
        "source_dataset_note": "Read-only source; no .cache included; images stored without re-encoding; data.yaml source untouched.",
        "data_yaml_remote": "gwhd2021_yolo/data-autodl.yaml",
        "data_counts": {"images": 6512, "labels": 6512, "boxes": 275371, "empty_labels": 125, "splits": {"train": 3655, "val": 1476, "test": 1381}},
        "weights": {
            name: {"bytes": size, "sha256": digest}
            for name, (digest, size) in EXPECTED_WEIGHTS.items()
        },
        "files": entries,
        "all_files_under_1_gib": all(e["bytes"] < 1024**3 for e in entries),
    }
    (out / "wheat-gpu120-upload-manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print("[bundle] WROTE manifest; all_files_under_1_gib=", manifest["all_files_under_1_gib"], flush=True)


if __name__ == "__main__":
    main()
