"""Read-only GWHD 2021 data-quality audit (2026-12-30).

Purpose
-------
Independently re-check the leads reported for the converted YOLO dataset
(D:\\datasets\\wheat\\gwhd2021_yolo) without modifying any image, label,
metadata, cache, weight, metrics or the historical dataset-audit.json.

It verifies:
- per-split counts, empty label files, dimensions, class ids;
- out-of-bounds boxes in pixel space (the normalized cx/cy/w/h values may all
  lie in [0, 1] while the derived box still exceeds the image);
- too-small boxes (< 2 px on the short side, matching the historical
  min_size=2.0 check);
- duplicate images by MD5 (and SHA-256 recorded);
- split/country/domain structure from gwhd2021_metadata.csv;
- E1 count-evaluation impact of empty-GT images and the duplicate pair;
- detection-log Instances vs label line count;
- the relationship of the working root with the archived copy and the
  e1_smoke_200 hardlink subset.

Outputs are written ONLY to the paths passed via --out / --md.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

from PIL import Image

SPLITS = ("train", "val", "test")
IMAGE_EXTS = {".jpg", ".jpeg", ".png"}
MIN_SIDE_PX = 2.0
MIN_SIDE_TOL_PX = 0.01
OOB_TOL_PX = 0.05


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def md5_file(path: Path) -> str:
    digest = hashlib.md5()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_label(path: Path) -> dict:
    lines = [
        line.strip()
        for line in path.read_text(encoding="utf-8-sig").splitlines()
        if line.strip()
    ]
    boxes = []
    malformed = 0
    for line in lines:
        parts = line.split()
        if len(parts) != 5:
            malformed += 1
            continue
        try:
            cls = parts[0]
            cx, cy, w, h = (float(v) for v in parts[1:])
        except ValueError:
            malformed += 1
            continue
        boxes.append({"cls": cls, "cx": cx, "cy": cy, "w": w, "h": h})
    return {"lines": len(lines), "boxes": boxes, "malformed": malformed}


def scan_split(root: Path, split: str) -> tuple[dict, list[dict]]:
    image_dir = root / "images" / split
    label_dir = root / "labels" / split
    images = sorted(
        p for p in image_dir.iterdir() if p.suffix.lower() in IMAGE_EXTS
    )
    images_by_stem = {p.stem: p for p in images}
    labels = sorted(label_dir.glob("*.txt"))

    boxes_total = 0
    empty_files: list[str] = []
    malformed_lines = 0
    normalized_violations = 0
    class_ids: Counter[str] = Counter()
    dims: Counter[str] = Counter()
    oob_details: list[dict] = []
    too_small_details: list[dict] = []
    borderline_2px_details: list[dict] = []
    min_w_px = float("inf")
    min_h_px = float("inf")
    zero_area = 0

    dims_by_stem: dict[str, tuple[int, int]] = {}
    for image_path in images:
        with Image.open(image_path) as im:
            dims_by_stem[image_path.stem] = (im.width, im.height)
            dims[f"{im.width}x{im.height}"] += 1

    for label_path in labels:
        stem = label_path.stem
        image_path = images_by_stem.get(stem)
        if image_path is None or stem not in dims_by_stem:
            continue
        width, height = dims_by_stem[stem]
        parsed = parse_label(label_path)
        malformed_lines += parsed["malformed"]
        boxes = parsed["boxes"]
        if not boxes:
            empty_files.append(stem)
        boxes_total += parsed["lines"]
        for index, box in enumerate(boxes, start=1):
            class_ids[box["cls"]] += 1
            cx, cy, w, h = box["cx"], box["cy"], box["w"], box["h"]
            if not (
                0.0 <= cx <= 1.0
                and 0.0 <= cy <= 1.0
                and 0.0 <= w <= 1.0
                and 0.0 <= h <= 1.0
            ):
                normalized_violations += 1
            if w <= 0 or h <= 0:
                zero_area += 1
                continue
            x1 = (cx - w / 2.0) * width
            y1 = (cy - h / 2.0) * height
            x2 = (cx + w / 2.0) * width
            y2 = (cy + h / 2.0) * height
            overshoot = max(0.0 - x1, 0.0 - y1, x2 - width, y2 - height, 0.0)
            if overshoot > OOB_TOL_PX:
                oob_details.append(
                    {
                        "image": image_path.name,
                        "box_index": index,
                        "cx": cx,
                        "cy": cy,
                        "w": w,
                        "h": h,
                        "x1": round(x1, 3),
                        "y1": round(y1, 3),
                        "x2": round(x2, 3),
                        "y2": round(y2, 3),
                        "overshoot_px": round(overshoot, 2),
                    }
                )
            pw = w * width
            ph = h * height
            min_w_px = min(min_w_px, pw)
            min_h_px = min(min_h_px, ph)
            # Label text keeps 6 decimals; a true 2 px side becomes 0.001953
            # and back-computes to 1.999872 px, so use a small tolerance to
            # keep the historical "< 2 px" semantics.
            if min(pw, ph) < MIN_SIDE_PX - MIN_SIDE_TOL_PX:
                too_small_details.append(
                    {
                        "image": image_path.name,
                        "box_index": index,
                        "w_px": round(pw, 3),
                        "h_px": round(ph, 3),
                        "min_side_px": round(min(pw, ph), 3),
                    }
                )
            elif min(pw, ph) < MIN_SIDE_PX + MIN_SIDE_TOL_PX:
                borderline_2px_details.append(
                    {
                        "image": image_path.name,
                        "box_index": index,
                        "w_px": round(pw, 3),
                        "h_px": round(ph, 3),
                        "min_side_px": round(min(pw, ph), 3),
                    }
                )

    summary = {
        "images": len(images),
        "labels": len(labels),
        "boxes": boxes_total,
        "empty_label_files": len(empty_files),
        "empty_label_images": empty_files,
        "malformed_lines": malformed_lines,
        "normalized_out_of_range": normalized_violations,
        "zero_area": zero_area,
        "dimensions": dict(sorted(dims.items())),
        "class_ids": dict(sorted(class_ids.items())),
        "out_of_bounds_boxes": len(oob_details),
        "out_of_bounds_images": len({item["image"] for item in oob_details}),
        "out_of_bounds_overshoot_px": {
            "min": min((i["overshoot_px"] for i in oob_details), default=None),
            "max": max((i["overshoot_px"] for i in oob_details), default=None),
        },
        "out_of_bounds_details": oob_details,
        "too_small_boxes": len(too_small_details),
        "too_small_images": len({item["image"] for item in too_small_details}),
        "too_small_threshold_px": MIN_SIDE_PX,
        "too_small_details": too_small_details,
        "borderline_2px_boxes": len(borderline_2px_details),
        "borderline_2px_details": borderline_2px_details,
        "min_box_side_px": {
            "width": round(min_w_px, 3) if min_w_px != float("inf") else None,
            "height": round(min_h_px, 3) if min_h_px != float("inf") else None,
        },
    }
    return summary, []


def scan_duplicates(root: Path) -> dict:
    md5_map: dict[str, list[dict]] = defaultdict(list)
    sha_by_path: dict[tuple[str, str], str] = {}
    for split in SPLITS:
        for image_path in sorted((root / "images" / split).iterdir()):
            if image_path.suffix.lower() not in IMAGE_EXTS:
                continue
            digest = md5_file(image_path)
            sha_by_path[(split, image_path.name)] = sha256_file(image_path)
            md5_map[digest].append(
                {
                    "split": split,
                    "image": image_path.name,
                    "bytes": image_path.stat().st_size,
                }
            )
    groups = []
    for digest, entries in md5_map.items():
        if len(entries) < 2:
            continue
        label_counts = {}
        for entry in entries:
            label_path = root / "labels" / entry["split"] / (Path(entry["image"]).stem + ".txt")
            parsed = parse_label(label_path) if label_path.exists() else {"lines": None}
            label_counts[entry["image"]] = parsed["lines"]
        groups.append(
            {
                "md5": digest,
                "count": len(entries),
                "entries": entries,
                "label_boxes": label_counts,
                "sha256": sha_by_path[(entries[0]["split"], entries[0]["image"])],
            }
        )
    groups.sort(key=lambda g: g["md5"])
    # duplicate pairs (unordered) across all images
    pairs = sum(len(g["entries"]) * (len(g["entries"]) - 1) // 2 for g in groups)
    cross_split = [
        g for g in groups if len({e["split"] for e in g["entries"]}) > 1
    ]
    return {
        "image_count_hashed": len(md5_map),
        "duplicate_groups": groups,
        "duplicate_pairs": pairs,
        "cross_split_duplicate_groups": cross_split,
    }


def analyze_metadata(root: Path) -> dict:
    metadata_path = root / "gwhd2021_metadata.csv"
    rows = []
    with metadata_path.open("r", encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            rows.append(row)
    by_split_country: dict[str, Counter[str]] = defaultdict(Counter)
    by_split_domain: dict[str, Counter[str]] = defaultdict(Counter)
    domain_country: dict[str, Counter[str]] = defaultdict(Counter)
    mismatch = 0
    head_sum = 0
    for row in rows:
        split = row["split"]
        country = row["country"]
        domain = row["domain"]
        by_split_country[split][country] += 1
        by_split_domain[split][domain] += 1
        domain_country[domain][country] += 1
        head_sum += int(row["n_heads"])
        label_path = root / "labels" / split / (Path(row["image"]).stem + ".txt")
        parsed = parse_label(label_path)
        if parsed["lines"] != int(row["n_heads"]):
            mismatch += 1

    def share(part: int, whole: int) -> float:
        return round(100.0 * part / whole, 3) if whole else 0.0

    country_counts = {
        split: dict(sorted(by_split_country[split].items(), key=lambda kv: (-kv[1], kv[0])))
        for split in SPLITS
    }
    domain_counts = {
        split: dict(sorted(by_split_domain[split].items(), key=lambda kv: (-kv[1], kv[0])))
        for split in SPLITS
    }
    totals = {split: sum(by_split_country[split].values()) for split in SPLITS}

    france = by_split_country["train"].get("France", 0)
    japan_val = by_split_country["val"].get("Japan", 0)
    japan_val_domains = {
        d: c
        for d, c in by_split_domain["val"].items()
        if domain_country[d].get("Japan", 0) == c
    }

    def domain_overlap(a: str, b: str) -> dict:
        common = sorted(set(by_split_domain[a]) & set(by_split_domain[b]))
        return {
            d: {"a": by_split_domain[a][d], "b": by_split_domain[b][d]} for d in common
        }

    country_overlap = {}
    for a, b in (("train", "val"), ("train", "test"), ("val", "test")):
        country_overlap[f"{a}_{b}"] = sorted(
            set(by_split_country[a]) & set(by_split_country[b])
        )

    all_domains = [(split, d, c) for split in SPLITS for d, c in by_split_domain[split].items()]
    min_train_domain = min(
        by_split_domain["train"].items(), key=lambda kv: (kv[1], kv[0])
    )
    min_overall_domain = min(all_domains, key=lambda item: (item[2], item[1]))

    return {
        "rows": len(rows),
        "sum_n_heads": head_sum,
        "rows_disagreeing_with_label_line_count": mismatch,
        "split_totals": totals,
        "country_counts": country_counts,
        "domain_counts": domain_counts,
        "domain_to_country": {
            d: dict(sorted(c.items())) for d, c in sorted(domain_country.items())
        },
        "shares": {
            "train_france_pct": share(france, totals["train"]),
            "train_france_images": france,
            "train_belgium_images": by_split_country["train"].get("Belgium", 0),
            "val_japan_pct": share(japan_val, totals["val"]),
            "val_japan_images": japan_val,
            "test_china_images": by_split_country["test"].get("China", 0),
        },
        "val_japan_domains": japan_val_domains,
        "val_japan_all_utokyo": all(d.startswith("Utokyo") for d in japan_val_domains)
        and set(japan_val_domains)
        <= {"Utokyo_1", "Utokyo_2", "Utokyo_3"},
        "domain_overlap": {
            "train_val": domain_overlap("train", "val"),
            "train_test": domain_overlap("train", "test"),
            "val_test": domain_overlap("val", "test"),
        },
        "country_overlap": country_overlap,
        "min_train_domain": {"domain": min_train_domain[0], "images": min_train_domain[1]},
        "min_overall_domain": {
            "split": min_overall_domain[0],
            "domain": min_overall_domain[1],
            "images": min_overall_domain[2],
        },
    }


def analyze_e1(e1_dir: Path) -> dict:
    metrics = json.loads((e1_dir / "metrics.json").read_text(encoding="utf-8"))
    pairs_path = e1_dir / "per-image-counts.csv"
    rows_by_split: dict[str, list[dict]] = defaultdict(list)
    with pairs_path.open("r", encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            rows_by_split[row["split"]].append(
                {
                    "image": row["image"],
                    "gt": int(row["gt_count"]),
                    "pred": int(row["pred_count"]),
                    "abs": int(row["abs_error"]),
                    "rel": float(row["relative_error_fraction"]),
                }
            )

    def r2(rows: list[dict]) -> float:
        n = len(rows)
        xs = [r["pred"] for r in rows]
        ys = [r["gt"] for r in rows]
        mx = sum(xs) / n
        my = sum(ys) / n
        sxx = sum((x - mx) ** 2 for x in xs)
        sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
        slope = sxy / sxx
        intercept = my - slope * mx
        sse = sum((y - (slope * x + intercept)) ** 2 for x, y in zip(xs, ys))
        sst = sum((y - my) ** 2 for y in ys)
        return 1.0 - sse / sst

    out = {}
    for split in ("val", "test"):
        rows = rows_by_split[split]
        n = len(rows)
        total_abs = sum(r["abs"] for r in rows)
        gt_total = sum(r["gt"] for r in rows)
        pred_total = sum(r["pred"] for r in rows)
        empty_rows = [r for r in rows if r["gt"] == 0]
        empty_abs = sum(r["abs"] for r in empty_rows)
        mae = total_abs / n
        metric_split = metrics["splits"][split]
        out[split] = {
            "n_images": n,
            "gt_boxes_total": gt_total,
            "pred_boxes_total": pred_total,
            "abs_error_total": total_abs,
            "mae_recomputed": round(mae, 6),
            "relative_error_pct_recomputed": round(
                100.0 * sum(r["rel"] for r in rows) / n, 6
            ),
            "r2_recomputed": round(r2(rows), 6),
            "mae_metrics_json": metric_split["mae_per_image"],
            "rel_pct_metrics_json": metric_split["relative_error_percent"],
            "r2_metrics_json": metric_split["r2_per_image_linear_gt_on_pred"],
            "empty_gt_images": len(empty_rows),
            "empty_gt_abs_error_share_pct": round(100.0 * empty_abs / total_abs, 4),
            "empty_gt_mae_contribution": round(empty_abs / n, 6),
            "empty_gt_mae_share_pct": round(100.0 * (empty_abs / n) / mae, 4),
        }
    return {
        "per_split": out,
        "pairs_rows": sum(len(v) for v in rows_by_split.values()),
        "metrics_generated_at": metrics.get("generated_at"),
        "data_root": metrics.get("data_root"),
    }


def analyze_detection_log(e1_dir: Path) -> dict:
    log_path = e1_dir / "logs" / "eval-detection-console-ep8.log"
    text = log_path.read_text(encoding="utf-8", errors="replace")
    matches = re.findall(
        r"^\s*all\s+(\d+)\s+(\d+)\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s*$",
        text,
        flags=re.MULTILINE,
    )
    last = matches[-1] if matches else None
    metrics = json.loads(
        (e1_dir / "detection-test-metrics.json").read_text(encoding="utf-8")
    )
    return {
        "log_tail_all_line": list(last) if last else None,
        "instances_reported": int(last[1]) if last else None,
        "images_reported": int(last[0]) if last else None,
        "metrics_json": {
            "mAP50_B": metrics["metrics"]["mAP50_B"],
            "mAP50_95_B": metrics["metrics"]["mAP50_95_B"],
            "precision_B": metrics["metrics"]["precision_B"],
            "recall_B": metrics["metrics"]["recall_B"],
        },
    }


def compare_copy(working: Path, archive: Path) -> dict:
    if not archive.exists():
        return {"archive_exists": False, "path": str(archive)}
    rel_working = {
        str(p.relative_to(working)): p
        for p in working.rglob("*")
        if p.is_file()
    }
    rel_archive = {
        str(p.relative_to(archive)): p
        for p in archive.rglob("*")
        if p.is_file()
    }
    only_working = sorted(set(rel_working) - set(rel_archive))
    only_archive = sorted(set(rel_archive) - set(rel_working))
    common = sorted(set(rel_working) & set(rel_archive))
    mismatches = []
    samefile_sample = 0
    sample_limit = 5
    for rel in common[:sample_limit]:
        if os.path.samefile(rel_working[rel], rel_archive[rel]):
            samefile_sample += 1
    image_size_mismatch = 0
    non_image_hashed = 0
    for rel in common:
        a = rel_working[rel]
        b = rel_archive[rel]
        if a.stat().st_size != b.stat().st_size:
            if a.suffix.lower() in IMAGE_EXTS:
                image_size_mismatch += 1
            mismatches.append({"path": rel, "reason": "size"})
            continue
        # Full content hash only for non-image files (labels, yaml); images are
        # compared by size and samefile status to keep the audit read-only and
        # reasonably fast on the archive drive.
        if a.suffix.lower() not in IMAGE_EXTS:
            non_image_hashed += 1
            if md5_file(a) != md5_file(b):
                mismatches.append({"path": rel, "reason": "md5"})
    return {
        "archive_exists": True,
        "path": str(archive),
        "working_files": len(rel_working),
        "archive_files": len(rel_archive),
        "common_files": len(common),
        "samefile_sampled": sample_limit,
        "samefile_sample_count": samefile_sample,
        "non_image_files_md5_compared": non_image_hashed,
        "image_size_mismatch": image_size_mismatch,
        "only_in_working": only_working,
        "only_in_archive": only_archive,
        "content_mismatches": mismatches[:50],
        "content_mismatch_count": len(mismatches),
        "identical_on_common_files": len(mismatches) == 0,
    }


def check_smoke_links(working: Path, smoke: Path) -> dict:
    if not smoke.exists():
        return {"exists": False, "path": str(smoke)}
    hardlinked = 0
    copied = 0
    missing = []
    per_kind = {}
    for kind, sub, ext in (
        ("images", "images", IMAGE_EXTS),
        ("labels", "labels", {".txt"}),
    ):
        h = c = 0
        for split in SPLITS:
            smoke_dir = smoke / sub / split
            if not smoke_dir.exists():
                continue
            for path in sorted(smoke_dir.iterdir()):
                if path.suffix.lower() not in ext:
                    continue
                target = working / sub / split / path.name
                if not target.exists():
                    missing.append(str(path))
                    continue
                if os.path.samefile(path, target):
                    h += 1
                else:
                    c += 1
        per_kind[kind] = {"hardlinked": h, "separate_files": c}
        hardlinked += h
        copied += c
    sample = next(
        (smoke / "images" / "train").iterdir(), None
    )
    nlink = os.stat(sample).st_nlink if sample else None
    return {
        "exists": True,
        "path": str(smoke),
        "hardlinked_files": hardlinked,
        "separate_files": copied,
        "per_kind": per_kind,
        "missing_targets": missing[:20],
        "sample_image_nlink": nlink,
        "data_yaml_samefile": os.path.samefile(
            smoke / "data.yaml", working / "data.yaml"
        )
        if (smoke / "data.yaml").exists() and (working / "data.yaml").exists()
        else None,
    }


def read_archived_snapshot(archive_root: Path) -> dict:
    result: dict = {"root": str(archive_root), "exists": archive_root.exists()}
    if not archive_root.exists():
        return result
    version_dirs = sorted(p for p in archive_root.iterdir() if p.is_dir())
    dataset_json = None
    report_json = None
    if dataset_json is None:
        dataset_json = next(archive_root.rglob("dataset.json"), None)
    if report_json is None:
        archive_top = archive_root.parents[3] if len(archive_root.parents) > 3 else archive_root
        report_candidates = list(archive_top.glob("runs/**/report.json"))
        report_json = report_candidates[0] if report_candidates else None
    if dataset_json and dataset_json.exists():
        data = json.loads(dataset_json.read_text(encoding="utf-8"))
        result["version"] = data.get("version")
        result["version_dirs"] = [p.name for p in version_dirs]
        result["created_at"] = data.get("created_at")
        result["split_method"] = data.get("split", {}).get("method")
        result["counts"] = data.get("counts")
        result["quality_summary"] = data.get("quality", {}).get("summary")
        result["settings_boxes_min_size"] = (
            data.get("settings", {}).get("checks", {}).get("chosen", {})
            .get("boxes", {})
            .get("min_size")
        )
        result["fingerprints"] = data.get("fingerprints")
        result["dataset_json_path"] = str(dataset_json)
    if report_json and report_json.exists():
        report = json.loads(report_json.read_text(encoding="utf-8"))
        issues = report.get("issues", [])
        result["report_json_path"] = str(report_json)
        result["report_summary"] = report.get("summary")
        result["report_issue_counts"] = dict(
            sorted(Counter(i.get("code") for i in issues).items())
        )
        result["report_issues"] = issues
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(r"D:\datasets\wheat\gwhd2021_yolo"))
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(__file__).resolve().parent / "data-quality-audit.json",
    )
    parser.add_argument(
        "--md",
        type=Path,
        default=Path(__file__).resolve().parent / "data-quality-audit.md",
    )
    parser.add_argument(
        "--e1-dir",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "E1-cross-domain",
    )
    # 归档副本路径不写入仓库；如需复核，用环境变量指定真实位置
    parser.add_argument(
        "--archive-copy",
        type=Path,
        default=Path(
            os.environ.get(
                "WHEAT_ARCHIVE_RAW",
                r"D:\datasets\wheat\_archive_workspace\data\raw\gwhd2021_yolo",
            )
        ),
    )
    parser.add_argument(
        "--archived-snapshot",
        type=Path,
        default=Path(
            os.environ.get(
                "WHEAT_ARCHIVE_SNAPSHOT",
                r"D:\datasets\wheat\_archive_workspace\data\processed\gwhd2021\2366b6be2328",
            )
        ),
    )
    parser.add_argument(
        "--smoke-root",
        type=Path,
        default=Path(r"D:\datasets\wheat\e1_smoke_200"),
    )
    args = parser.parse_args()

    root = args.root
    result: dict = {
        "checked_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "dataset_root": str(root),
        "audit_script": str(Path(__file__).resolve()),
        "data_yaml_sha256": sha256_file(root / "data.yaml"),
        "cache_files_present": sorted(
            str(p.relative_to(root))
            for p in (root / "labels").rglob("*.cache")
        ),
        "splits": {},
    }

    for split in SPLITS:
        summary, _ = scan_split(root, split)
        result["splits"][split] = summary
        print(f"scanned split {split}", flush=True)

    result["totals"] = {
        "images": sum(result["splits"][s]["images"] for s in SPLITS),
        "labels": sum(result["splits"][s]["labels"] for s in SPLITS),
        "boxes": sum(result["splits"][s]["boxes"] for s in SPLITS),
        "empty_label_files": sum(result["splits"][s]["empty_label_files"] for s in SPLITS),
        "out_of_bounds_boxes": sum(result["splits"][s]["out_of_bounds_boxes"] for s in SPLITS),
        "out_of_bounds_images": sum(result["splits"][s]["out_of_bounds_images"] for s in SPLITS),
        "too_small_boxes": sum(result["splits"][s]["too_small_boxes"] for s in SPLITS),
    }

    result["duplicates"] = scan_duplicates(root)
    print("hashed duplicates", flush=True)
    result["metadata"] = analyze_metadata(root)
    print("analyzed metadata", flush=True)
    result["e1_counts"] = analyze_e1(args.e1_dir)
    result["e1_detection_log"] = analyze_detection_log(args.e1_dir)
    print("analyzed E1", flush=True)

    # duplicate pair rows in per-image-counts.csv
    dup_rows = []
    dup_names = {
        (e["split"], e["image"])
        for g in result["duplicates"]["duplicate_groups"]
        for e in g["entries"]
    }
    with (args.e1_dir / "per-image-counts.csv").open(
        "r", encoding="utf-8-sig", newline=""
    ) as handle:
        for row in csv.DictReader(handle):
            if (row["split"], row["image"]) in dup_names:
                dup_rows.append(
                    {
                        "split": row["split"],
                        "image": row["image"],
                        "gt": int(row["gt_count"]),
                        "pred": int(row["pred_count"]),
                        "abs_error": int(row["abs_error"]),
                    }
                )
    result["e1_counts"]["duplicate_pair_rows"] = dup_rows
    test_total_abs = result["e1_counts"]["per_split"]["test"]["abs_error_total"]
    result["e1_counts"]["duplicate_pair_abs_error"] = sum(
        r["abs_error"] for r in dup_rows
    )
    result["e1_counts"]["duplicate_pair_abs_error_share_pct"] = round(
        100.0 * sum(r["abs_error"] for r in dup_rows) / test_total_abs, 4
    )

    result["copies"] = {
        "legacy_workspace_path_exists": (
            Path(
                os.environ.get(
                    "WHEAT_LEGACY_WORKSPACE",
                    r"D:\datasets\wheat\_legacy_workspace",
                )
            )
            / "data/raw/gwhd2021_yolo"
        ).exists(),
        "archive_copy": compare_copy(root, args.archive_copy),
        "smoke_subset": check_smoke_links(root, args.smoke_root),
    }
    print("checked copies", flush=True)
    result["archived_snapshot"] = read_archived_snapshot(args.archived_snapshot)
    print("read archived snapshot", flush=True)

    # Derived headline facts for the docs / README notes
    test_oob = result["splits"]["test"]["out_of_bounds_details"]
    result["headline"] = {
        "oob_images_test": sorted({d["image"] for d in test_oob}),
        "oob_example_0af5": [
            d for d in test_oob if d["image"].startswith("0af5") and d["box_index"] == 2
        ],
        "too_small_test": result["splits"]["test"]["too_small_details"],
        "empty_by_split": {
            s: result["splits"][s]["empty_label_files"] for s in SPLITS
        },
        "oob_by_split": {
            s: result["splits"][s]["out_of_bounds_boxes"] for s in SPLITS
        },
        "too_small_by_split": {
            s: result["splits"][s]["too_small_boxes"] for s in SPLITS
        },
        "gt_boxes_test": result["splits"]["test"]["boxes"],
        "gt_boxes_val": result["splits"]["val"]["boxes"],
        "detection_instances_minus_gt": (
            result["e1_detection_log"]["instances_reported"] - result["splits"]["test"]["boxes"]
            if result["e1_detection_log"]["instances_reported"] is not None
            else None
        ),
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    lines = [
        "# GWHD 2021 数据质量复核（只读）",
        "",
        f"- 检查时间：{result['checked_at']}",
        f"- 数据根：`{result['dataset_root']}`",
        "- 本报告由 `audit_data_quality.py` 生成，未修改任何数据文件或 `dataset-audit.json`。",
        "",
        "## 1. 分 split 统计",
        "",
        "| split | 图片 | 标签 | 框 | 空标注图 | 越界框（图） | 超小框（图） | 归一化越界 |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for split in SPLITS:
        s = result["splits"][split]
        lines.append(
            f"| {split} | {s['images']} | {s['labels']} | {s['boxes']} | "
            f"{s['empty_label_files']} | {s['out_of_bounds_boxes']}（{s['out_of_bounds_images']}） | "
            f"{s['too_small_boxes']}（{s['too_small_images']}） | {s['normalized_out_of_range']} |"
        )
    lines += [
        f"| 合计 | {result['totals']['images']} | {result['totals']['labels']} | "
        f"{result['totals']['boxes']} | {result['totals']['empty_label_files']} | "
        f"{result['totals']['out_of_bounds_boxes']}（{result['totals']['out_of_bounds_images']}） | "
        f"{result['totals']['too_small_boxes']} | — |",
        "",
        "## 2. 越界框明细（test）",
        "",
        "| 图片 | 第 n 框 | cx,cy,w,h | x1,y1,x2,y2（px） | 超出 px |",
        "|---|---:|---|---|---:|",
    ]
    for d in test_oob:
        lines.append(
            f"| `{d['image'][:12]}…` | {d['box_index']} | "
            f"{d['cx']:.6f}, {d['cy']:.6f}, {d['w']:.6f}, {d['h']:.6f} | "
            f"{d['x1']:.1f}, {d['y1']:.1f}, {d['x2']:.1f}, {d['y2']:.1f} | {d['overshoot_px']} |"
        )
    lines += [
        "",
        "## 3. 超小框明细（test，短边 < 2 px）",
        "",
        "| 图片 | 第 n 框 | 宽×高（px） |",
        "|---|---:|---|",
    ]
    for d in result["splits"]["test"]["too_small_details"]:
        lines.append(
            f"| `{d['image'][:12]}…` | {d['box_index']} | {d['w_px']}×{d['h_px']} |"
        )
    lines += [
        "",
        f"说明：严格按 `< {MIN_SIDE_PX} px` 计为 {result['splits']['test']['too_small_boxes']} 个；"
        f"另有 {result['splits']['test']['borderline_2px_boxes']} 个恰为 2 px 的边界框"
        "（标签保留 6 位小数反算约 1.9999 px），不计入 too_small："
        + "；".join(
            f"`{d['image'][:12]}…` 第 {d['box_index']} 框 {d['w_px']}×{d['h_px']}"
            for d in result["splits"]["test"]["borderline_2px_details"]
        ),
    ]
    lines += ["", "## 4. 重复图片（MD5）", ""]
    if result["duplicates"]["duplicate_groups"]:
        for g in result["duplicates"]["duplicate_groups"]:
            lines.append(
                f"- MD5 `{g['md5']}`，{g['count']} 张："
                + "；".join(
                    f"{e['split']}/{e['image']}（标签 {g['label_boxes'][e['image']]} 框）"
                    for e in g["entries"]
                )
            )
    else:
        lines.append("- 未发现重复图片")
    lines += ["", "## 5. 划分结构与域分布", ""]
    meta = result["metadata"]
    lines += [
        f"- 元数据行数 {meta['rows']}，n_heads 合计 {meta['sum_n_heads']}，与标签行数不一致 {meta['rows_disagreeing_with_label_line_count']} 行。",
        f"- train 法国 {meta['shares']['train_france_images']} 张（{meta['shares']['train_france_pct']}%），比利时 {meta['shares']['train_belgium_images']} 张；train 最小域 {meta['min_train_domain']['domain']} {meta['min_train_domain']['images']} 张；全数据最小域 {meta['min_overall_domain']['split']}/{meta['min_overall_domain']['domain']} {meta['min_overall_domain']['images']} 张。",
        f"- val 日本 {meta['shares']['val_japan_images']} 张（{meta['shares']['val_japan_pct']}%），域：{meta['val_japan_domains']}，全部 Utokyo：{meta['val_japan_all_utokyo']}。",
        f"- 国家重叠（train/val、train/test、val/test）：{meta['country_overlap']}",
        f"- 域重叠 val/test：{meta['domain_overlap']['val_test']}",
        f"- 域重叠 train/val：{meta['domain_overlap']['train_val']}；train/test：{meta['domain_overlap']['train_test']}",
        "",
        "## 6. E1 计数指标中的空标注图与重复图影响",
        "",
        "| split | 图数 | 空 GT 图 | 空 GT 绝对误差占比 | 空 GT 对 MAE 贡献 | MAE（重算） | MAE（metrics.json） |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for split in ("val", "test"):
        s = result["e1_counts"]["per_split"][split]
        lines.append(
            f"| {split} | {s['n_images']} | {s['empty_gt_images']} | "
            f"{s['empty_gt_abs_error_share_pct']}% | {s['empty_gt_mae_contribution']} | "
            f"{s['mae_recomputed']} | {s['mae_metrics_json']:.6f} |"
        )
    lines += [
        "",
        f"- test 绝对误差合计 {result['e1_counts']['per_split']['test']['abs_error_total']}，重复图两行绝对误差分别 "
        + "、".join(
            f"{r['image'][:10]}… gt={r['gt']} pred={r['pred']} abs={r['abs_error']}"
            for r in dup_rows
        )
        + f"，合计 {result['e1_counts']['duplicate_pair_abs_error']}（占 {result['e1_counts']['duplicate_pair_abs_error_share_pct']}%）。",
        f"- 检测评估日志末尾 all 行：{result['e1_detection_log']['log_tail_all_line']}（Instances 与标签框数差 {result['headline']['detection_instances_minus_gt']}）。",
        "",
        "## 7. 副本、硬链接与历史快照",
        "",
        f"- 旧工作区路径（已迁出，不在仓库记录具体位置）是否存在：{result['copies']['legacy_workspace_path_exists']}",
        f"- 归档副本 `{result['copies']['archive_copy'].get('path')}`：存在={result['copies']['archive_copy'].get('archive_exists')}，"
        f"文件数 working={result['copies']['archive_copy'].get('working_files')} / archive={result['copies']['archive_copy'].get('archive_files')}，"
        f"共同文件内容不一致数={result['copies']['archive_copy'].get('content_mismatch_count')}"
        f"（非图片文件 {result['copies']['archive_copy'].get('non_image_files_md5_compared')} 个逐字节 MD5、"
        f"图片按大小比对，图片大小不一致 {result['copies']['archive_copy'].get('image_size_mismatch')} 个；"
        f"抽样 {result['copies']['archive_copy'].get('samefile_sampled')} 个文件 samefile={result['copies']['archive_copy'].get('samefile_sample_count')}），"
        f"仅 working 有：{result['copies']['archive_copy'].get('only_in_working')}，仅 archive 有：{result['copies']['archive_copy'].get('only_in_archive')}",
        f"- `e1_smoke_200`：硬链接 {result['copies']['smoke_subset'].get('hardlinked_files')} 个、独立文件 {result['copies']['smoke_subset'].get('separate_files')} 个；"
        f"分类型 {result['copies']['smoke_subset'].get('per_kind')}；data.yaml samefile={result['copies']['smoke_subset'].get('data_yaml_samefile')}",
        f"- 归档快照版本：{result['archived_snapshot'].get('version')}，split.method={result['archived_snapshot'].get('split_method')}，"
        f"警告汇总={result['archived_snapshot'].get('quality_summary')}，报告分类={result['archived_snapshot'].get('report_issue_counts')}",
        "",
    ]
    args.md.write_text("\n".join(lines), encoding="utf-8")

    print("WROTE", args.out)
    print("WROTE", args.md)
    print(
        json.dumps(
            {
                "totals": result["totals"],
                "duplicates": result["duplicates"]["duplicate_pairs"],
                "val_japan_pct": result["metadata"]["shares"]["val_japan_pct"],
                "train_france_pct": result["metadata"]["shares"]["train_france_pct"],
                "detection_instances_minus_gt": result["headline"]["detection_instances_minus_gt"],
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()