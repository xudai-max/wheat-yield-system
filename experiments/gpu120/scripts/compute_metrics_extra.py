"""M2: compute RMSE and GT-density-binned count errors from per-image counts CSV.

Zero training / zero inference. Reads the CSV written by evaluate_counts.py
(val/test rows) and writes a JSON plus an optional SVG bar chart.

Definitions:
- error_i = pred_i - gt_i
- MAE = mean(|error_i|)
- RMSE = sqrt(mean(error_i^2))
- mean relative error = 100 * mean(|error_i| / max(gt_i, 1))
- mean signed error = mean(pred_i - gt_i)  (positive = over-prediction)

Bins are assigned by the TRUE count (gt_count). Raw 5 bins are always kept:
0-20, 21-40, 41-60, 61-80, >80. The shared merged report bins (decision D2) are:
0-20, 21-40, 41-60, >60. A raw bin with n < 20 is merged into an adjacent bin
and the merge is recorded in merge_notes (for val, 61-80 has n=15 and merges
into >60; test has no raw bin below 20, but >60 is kept for cross-split
comparability).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import html
import json
import math
from datetime import datetime
from pathlib import Path

RAW_BINS = [
    ("0-20", 0, 20),
    ("21-40", 21, 40),
    ("41-60", 41, 60),
    ("61-80", 61, 80),
    (">80", 81, None),
]
MERGED_BINS = [
    ("0-20", 0, 20),
    ("21-40", 21, 40),
    ("41-60", 41, 60),
    (">60", 61, None),
]
MIN_BIN_N = 20


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def in_bin(value: int, lo: int, hi: int | None) -> bool:
    return value >= lo and (hi is None or value <= hi)


def stat_block(rows: list[dict]) -> dict:
    n = len(rows)
    if n == 0:
        return {
            "n": 0,
            "mae_per_image": None,
            "rmse_per_image": None,
            "mean_relative_error_percent": None,
            "mean_signed_error_pred_minus_gt": None,
        }
    errors = [r["pred_count"] - r["gt_count"] for r in rows]
    abs_errors = [abs(e) for e in errors]
    rel_errors = [abs(e) / max(r["gt_count"], 1) for e, r in zip(errors, rows)]
    return {
        "n": n,
        "mae_per_image": sum(abs_errors) / n,
        "rmse_per_image": math.sqrt(sum(e * e for e in errors) / n),
        "mean_relative_error_percent": 100.0 * sum(rel_errors) / n,
        "mean_signed_error_pred_minus_gt": sum(errors) / n,
    }


def rounded(block: dict) -> dict:
    out = {"n": block["n"]}
    for key in (
        "mae_per_image",
        "rmse_per_image",
        "mean_relative_error_percent",
        "mean_signed_error_pred_minus_gt",
    ):
        value = block[key]
        out[key] = None if value is None else round(float(value), 6)
    return out


def load_rows(csv_path: Path) -> tuple[dict[str, list[dict]], dict]:
    rows: list[dict] = []
    with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        required = {"split", "image", "gt_count", "pred_count", "abs_error", "relative_error_fraction"}
        if reader.fieldnames is None or not required.issubset(set(reader.fieldnames)):
            raise SystemExit(f"CSV missing required columns: {required}")
        for raw in reader:
            split = raw["split"].strip()
            if split not in ("val", "test"):
                continue
            gt = int(raw["gt_count"])
            pred = int(raw["pred_count"])
            abs_error = abs(pred - gt)
            if abs_error != int(raw["abs_error"]):
                raise ValueError(f"abs_error mismatch for {raw['image']}")
            rel = abs_error / max(gt, 1)
            if abs(rel - float(raw["relative_error_fraction"])) > 1e-9:
                raise ValueError(f"relative_error_fraction mismatch for {raw['image']}")
            rows.append(
                {
                    "split": split,
                    "image": raw["image"],
                    "gt_count": gt,
                    "pred_count": pred,
                    "abs_error": abs_error,
                    "relative_error_fraction": rel,
                }
            )
    per_split = {split: [r for r in rows if r["split"] == split] for split in ("val", "test")}
    if not per_split["val"] or not per_split["test"]:
        raise SystemExit("CSV must contain both val and test rows")
    return per_split, {"rows_total": len(rows), "rows_val": len(per_split["val"]), "rows_test": len(per_split["test"])}


def build_merge_notes(per_split_bins: dict[str, list[dict]]) -> dict:
    notes: dict[str, object] = {
        "min_n_threshold": MIN_BIN_N,
        "rule": (
            "分档按每图真实穗数 gt_count 划分；原始 5 档全部保留在 raw_bins。"
            " n<20 的原始档与相邻档合并；两 split 共用合并报告档 0-20 / 21-40 / 41-60 / >60（D2 决策）。"
        ),
        "by_split": {},
    }
    for split in ("val", "test"):
        low = [b["bin"] for b in per_split_bins[split] if b["n"] < MIN_BIN_N]
        if low:
            notes["by_split"][split] = (
                f"原始档 {', '.join(low)} 的 n<{MIN_BIN_N}，与相邻档合并后以 >60 报告；原始 5 档数值保留在 raw_bins。"
            )
        else:
            notes["by_split"][split] = (
                f"原始各档 n 均≥{MIN_BIN_N}；为与另一 split 横向比较，仍共用同一合并报告档 0-20 / 21-40 / 41-60 / >60。"
            )
    return notes


def svg_chart(payload: dict) -> str:
    width, height = 1040, 500
    panel_w, panel_h = 400, 260
    panel_top = 125
    lefts = {"val": 75, "test": 570}
    split_titles = {
        "val": f"val（n={payload['overall']['val']['n']}）",
        "test": f"test（n={payload['overall']['test']['n']}）",
    }
    bins = payload["merged_bins"]["bins"]
    max_val = 0.0
    for split in ("val", "test"):
        for block in payload["merged_bins"][split]:
            if block["mae_per_image"] is not None:
                max_val = max(max_val, block["mae_per_image"])
            if block["rmse_per_image"] is not None:
                max_val = max(max_val, block["rmse_per_image"])
    step = 5.0 if max_val < 40 else 10.0
    y_max = max(step, math.ceil(max_val * 1.12 / step) * step)
    parts: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" role="img">',
        '<rect width="100%" height="100%" fill="#ffffff"/>',
        '<style>text{font-family:"Segoe UI","Microsoft YaHei",Arial,sans-serif;fill:#1f2937}'
        '.title{font-size:20px;font-weight:700}.sub{font-size:12px;fill:#4b5563}'
        '.panel{font-size:15px;font-weight:600}.axis{font-size:11px;fill:#4b5563}'
        '.bin{font-size:12px;font-weight:600}.n{font-size:10px;fill:#6b7280}'
        '.bar{font-size:10px;fill:#111827}.legend{font-size:12px}</style>',
        f'<text class="title" x="24" y="34">{html.escape(str(payload.get("label", "按真实穗数分档的计数误差")))}</text>',
        '<text class="sub" x="24" y="55">按每图真实穗数（GT）分档；误差单位：穗/图；MAE 与 RMSE 分别着色；n 为该档图片数</text>',
        '<rect x="760" y="26" width="16" height="12" fill="#2b6cb0"/><text class="legend" x="782" y="37">MAE</text>',
        '<rect x="850" y="26" width="16" height="12" fill="#dd6b20"/><text class="legend" x="872" y="37">RMSE</text>',
    ]
    for split in ("val", "test"):
        x0 = lefts[split]
        y_bottom = panel_top + panel_h
        parts.append(f'<text class="panel" x="{x0}" y="96">{html.escape(split_titles[split])}</text>')
        for tick in range(0, 6):
            value = y_max * tick / 5
            y = y_bottom - panel_h * tick / 5
            parts.append(
                f'<line x1="{x0}" y1="{y:.1f}" x2="{x0 + panel_w}" y2="{y:.1f}" stroke="#e5e7eb" stroke-width="1"/>'
            )
            if tick > 0:
                parts.append(
                    f'<text class="axis" x="{x0 - 8}" y="{y + 4:.1f}" text-anchor="end">{value:.0f}</text>'
                )
        parts.append(
            f'<line x1="{x0}" y1="{y_bottom}" x2="{x0 + panel_w}" y2="{y_bottom}" stroke="#374151" stroke-width="1.2"/>'
        )
        group_w = panel_w / len(bins)
        for idx, bin_label in enumerate(bins):
            block = payload["merged_bins"][split][idx]
            cx = x0 + group_w * (idx + 0.5)
            for j, (metric_key, color) in enumerate((
                ("mae_per_image", "#2b6cb0"),
                ("rmse_per_image", "#dd6b20"),
            )):
                value = block[metric_key]
                if value is None:
                    continue
                bar_h = panel_h * value / y_max
                bx = cx - 27 + j * 28
                by = y_bottom - bar_h
                parts.append(
                    f'<rect x="{bx:.1f}" y="{by:.1f}" width="24" height="{bar_h:.1f}" fill="{color}" rx="2"/>'
                )
                parts.append(
                    f'<text class="bar" x="{bx + 12:.1f}" y="{by - 4:.1f}" text-anchor="middle">{value:.1f}</text>'
                )
            parts.append(
                f'<text class="bin" x="{cx:.1f}" y="{y_bottom + 20}" text-anchor="middle">{html.escape(bin_label)}</text>'
            )
            parts.append(
                f'<text class="n" x="{cx:.1f}" y="{y_bottom + 36}" text-anchor="middle">n={block["n"]}</text>'
            )
        parts.append(
            f'<text class="axis" x="{x0 + panel_w / 2}" y="{y_bottom + 58}" text-anchor="middle">真实穗数分档（穗/图）</text>'
        )
    parts.append(
        f'<text class="sub" x="24" y="{height - 18}">数据来源：{html.escape(Path(str(payload["source_csv"]["path"])).name)}（SHA-256 {payload["source_csv"]["sha256"][:12]}…）；scope={html.escape(str(payload.get("scope", "")))}</text>'
    )
    parts.append("</svg>")
    return "\n".join(parts) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--csv", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--chart-out", type=Path, default=None)
    parser.add_argument("--metrics-json", type=Path, default=None)
    parser.add_argument("--label", default="按真实穗数分档的计数误差")
    parser.add_argument("--scope", default="formal")
    args = parser.parse_args()

    per_split, row_counts = load_rows(args.csv)
    overall_raw = {split: stat_block(per_split[split]) for split in ("val", "test")}

    raw_by_split: dict[str, list[dict]] = {}
    merged_by_split: dict[str, list[dict]] = {}
    for split in ("val", "test"):
        rows = per_split[split]
        raw_list = []
        for name, lo, hi in RAW_BINS:
            subset = [r for r in rows if in_bin(r["gt_count"], lo, hi)]
            block = rounded(stat_block(subset))
            block["bin"] = name
            raw_list.append(block)
        raw_by_split[split] = raw_list

        merged_list = []
        for name, lo, hi in MERGED_BINS:
            subset = [r for r in rows if in_bin(r["gt_count"], lo, hi)]
            block = rounded(stat_block(subset))
            block["bin"] = name
            merged_list.append(block)
        merged_by_split[split] = merged_list

        # Internal consistency checks: counts and weighted errors must add up.
        if sum(b["n"] for b in raw_list) != len(rows):
            raise AssertionError(f"{split}: raw bin n does not sum to split n")
        if sum(b["n"] for b in merged_list) != len(rows):
            raise AssertionError(f"{split}: merged bin n does not sum to split n")
        n = len(rows)
        mae_from_bins = sum(b["mae_per_image"] * b["n"] for b in merged_list) / n
        if abs(mae_from_bins - overall_raw[split]["mae_per_image"]) > 1e-5:
            raise AssertionError(f"{split}: bin-weighted MAE mismatch")
        mse_from_bins = sum(
            ((b["rmse_per_image"] ** 2) * b["n"]) for b in merged_list
        ) / n
        if abs(math.sqrt(mse_from_bins) - overall_raw[split]["rmse_per_image"]) > 1e-5:
            raise AssertionError(f"{split}: bin-weighted RMSE mismatch")
        for merged, expected_raw_names in zip(merged_list, (["0-20"], ["21-40"], ["41-60"], ["61-80", ">80"])):
            raw_sum = sum(b["n"] for b in raw_list if b["bin"] in expected_raw_names)
            if merged["n"] != raw_sum:
                raise AssertionError(f"{split}: merged bin {merged['bin']} n mismatch")

    consistency = {"checked": False}
    if args.metrics_json is not None:
        metrics = json.loads(args.metrics_json.read_text(encoding="utf-8"))
        checks = []
        for split in ("val", "test"):
            ref = metrics["splits"][split]
            checks.append(
                {
                    "split": split,
                    "n_images_match": int(ref["n_images"]) == overall_raw[split]["n"],
                    "mae_match": abs(float(ref["mae_per_image"]) - overall_raw[split]["mae_per_image"]) <= 1e-6,
                    "signed_error_match": abs(
                        float(ref["mean_signed_error_pred_minus_gt"])
                        - overall_raw[split]["mean_signed_error_pred_minus_gt"]
                    )
                    <= 1e-6,
                }
            )
        consistency = {
            "checked": True,
            "path": str(args.metrics_json),
            "sha256": sha256(args.metrics_json),
            "checks": checks,
            "ok": all(c["n_images_match"] and c["mae_match"] and c["signed_error_match"] for c in checks),
        }
        if not consistency["ok"]:
            raise SystemExit("consistency check against metrics-json failed")

    payload = {
        "schema": "count-metrics-extra-v1",
        "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "scope": args.scope,
        "label": args.label,
        "script": {"path": str(Path(__file__).resolve()), "sha256": sha256(Path(__file__).resolve())},
        "source_csv": {"path": str(args.csv), "sha256": sha256(args.csv), **row_counts},
        "definitions": {
            "error": "pred_count - gt_count",
            "mae_per_image": "mean(abs(error)) over images in the group, spikes/image",
            "rmse_per_image": "sqrt(mean(error^2)) over images in the group, spikes/image",
            "mean_relative_error_percent": "100 * mean(abs(error) / max(gt_count, 1))",
            "mean_signed_error_pred_minus_gt": "mean(pred_count - gt_count); positive = over-prediction",
            "bin_assignment": "by true count gt_count",
            "raw_bins": ["0-20", "21-40", "41-60", "61-80", ">80"],
            "merged_report_bins": ["0-20", "21-40", "41-60", ">60"],
            "min_bin_n": MIN_BIN_N,
            "test_usage": "report only; test rows are never used to tune thresholds, epochs or checkpoints",
        },
        "overall": {split: rounded(overall_raw[split]) for split in ("val", "test")},
        "raw_bins": {"bins": [b[0] for b in RAW_BINS], "val": raw_by_split["val"], "test": raw_by_split["test"]},
        "merged_bins": {
            "bins": [b[0] for b in MERGED_BINS],
            "val": merged_by_split["val"],
            "test": merged_by_split["test"],
        },
        "merge_notes": build_merge_notes(raw_by_split),
        "consistency_with_count_metrics": consistency,
    }
    if args.chart_out is not None:
        payload["chart"] = {"path": str(args.chart_out)}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    if args.chart_out is not None:
        args.chart_out.parent.mkdir(parents=True, exist_ok=True)
        args.chart_out.write_text(svg_chart(payload), encoding="utf-8", newline="\n")
        payload["chart"]["sha256"] = sha256(args.chart_out)
        # Re-write JSON so the chart hash is recorded; content of SVG does not depend on chart hash.
        args.out.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")

    print("METRICS_EXTRA " + json.dumps({
        "schema": payload["schema"],
        "scope": payload["scope"],
        "overall": payload["overall"],
        "merged_bins": payload["merged_bins"],
        "merge_notes": payload["merge_notes"],
        "consistency_ok": payload["consistency_with_count_metrics"].get("ok"),
    }, ensure_ascii=False), flush=True)
    print(f"WROTE {args.out}" + (f" and {args.chart_out}" if args.chart_out else ""), flush=True)


if __name__ == "__main__":
    main()
