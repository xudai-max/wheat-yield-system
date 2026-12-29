"""Independently recompute count metrics from the saved per-image CSV."""

from __future__ import annotations

import csv
import json
from collections import defaultdict
from pathlib import Path


def main() -> None:
    base = Path(__file__).resolve().parents[1]
    saved = json.loads((base / "metrics.json").read_text(encoding="utf-8"))
    rows: dict[str, list[tuple[int, int]]] = defaultdict(list)
    with (base / "per-image-counts.csv").open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            rows[row["split"]].append((int(row["pred_count"]), int(row["gt_count"])))

    for split, pairs in rows.items():
        pred = [p for p, _ in pairs]
        gt = [g for _, g in pairs]
        n = len(pairs)
        mae = sum(abs(p - g) for p, g in pairs) / n
        rel = 100 * sum(abs(p - g) / max(g, 1) for p, g in pairs) / n
        mean_p = sum(pred) / n
        mean_g = sum(gt) / n
        sxx = sum((p - mean_p) ** 2 for p in pred)
        slope = sum((p - mean_p) * (g - mean_g) for p, g in pairs) / sxx
        intercept = mean_g - slope * mean_p
        sse = sum((g - (slope * p + intercept)) ** 2 for p, g in pairs)
        sst = sum((g - mean_g) ** 2 for g in gt)
        r2 = 1 - sse / sst
        got = saved["splits"][split]
        checks = {
            "n_images": n,
            "gt_boxes_total": sum(gt),
            "pred_boxes_total": sum(pred),
            "mae_per_image": mae,
            "relative_error_percent": rel,
            "r2_per_image_linear_gt_on_pred": r2,
            "regression_slope_gt_on_pred": slope,
            "regression_intercept": intercept,
        }
        print(f"{split}: rows={n}; recomputed from per-image CSV")
        for key, value in checks.items():
            stored = got[key]
            ok = abs(value - stored) <= 1e-9 * max(1.0, abs(stored))
            print(f"  {key}={value:.12f} saved={stored:.12f} {'PASS' if ok else 'FAIL'}")
            if not ok:
                raise SystemExit(1)
    print(f"TOTAL rows={sum(len(v) for v in rows.values())} (expected 2857)")


if __name__ == "__main__":
    main()
