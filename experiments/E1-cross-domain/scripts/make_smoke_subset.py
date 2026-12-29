"""Build a hard-linked smoke subset: 200 train images + full original val.

The source GWHD dataset is read-only. The new tree lives under D:/datasets/wheat.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
from datetime import datetime
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--dest", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--n-train", type=int, default=200)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    if args.dest.exists():
        raise SystemExit(f"refusing to overwrite existing smoke dataset: {args.dest}")
    train_dir = args.dest / "images" / "train"
    val_dir = args.dest / "images" / "val"
    train_dir.mkdir(parents=True)
    val_dir.mkdir(parents=True)
    (args.dest / "labels" / "train").mkdir(parents=True)
    (args.dest / "labels" / "val").mkdir(parents=True)

    train_images = sorted((args.source / "images" / "train").glob("*.jpg"))
    val_images = sorted((args.source / "images" / "val").glob("*.jpg"))
    if len(train_images) < args.n_train:
        raise SystemExit(f"not enough train images: {len(train_images)}")
    selected = random.Random(args.seed).sample(train_images, args.n_train)
    selected = sorted(selected, key=lambda path: path.name)

    for src in selected + val_images:
        split = "train" if src in selected else "val"
        dst_image = args.dest / "images" / split / src.name
        src_label = args.source / "labels" / split / (src.stem + ".txt")
        if not src_label.is_file():
            raise FileNotFoundError(src_label)
        dst_label = args.dest / "labels" / split / (src.stem + ".txt")
        os.link(src, dst_image)
        os.link(src_label, dst_label)

    data_yaml = (
        f"path: {args.dest.as_posix()}\n"
        "train: images/train\n"
        "val: images/val\n"
        "nc: 1\n"
        "names:\n"
        "  0: wheat_head\n"
    )
    (args.dest / "data.yaml").write_text(data_yaml, encoding="utf-8")
    manifest = {
        "created_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "source": str(args.source),
        "dest": str(args.dest),
        "seed": args.seed,
        "sampling": "random.Random(seed).sample(sorted(train *.jpg), n_train); final list sorted by file name",
        "n_train_selected": len(selected),
        "n_val_reused": len(val_images),
        "train_selected_names": [path.name for path in selected],
        "manifest_sha256": hashlib.sha256(
            "\n".join(path.name for path in selected).encode("utf-8")
        ).hexdigest(),
    }
    args.manifest.parent.mkdir(parents=True, exist_ok=True)
    args.manifest.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps({key: value for key, value in manifest.items() if key != "train_selected_names"}, indent=2))


if __name__ == "__main__":
    main()
