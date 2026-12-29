"""Summarize per-image GT label counts for choosing a non-truncating max_det."""

from __future__ import annotations

import json
import statistics
from pathlib import Path


def main() -> None:
    root = Path(r"D:\datasets\wheat\gwhd2021_yolo\labels")
    print("source=" + str(root))
    for split in ("train", "val", "test"):
        counts = [
            sum(1 for line in path.read_text(encoding="utf-8-sig").splitlines() if line.strip())
            for path in sorted((root / split).glob("*.txt"))
        ]
        print(
            json.dumps(
                {
                    "split": split,
                    "n": len(counts),
                    "boxes": sum(counts),
                    "min": min(counts),
                    "median": statistics.median(counts),
                    "max": max(counts),
                }
            )
        )


if __name__ == "__main__":
    main()
