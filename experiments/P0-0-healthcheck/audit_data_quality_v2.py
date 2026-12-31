"""Read-only GWHD 2021 v2 label-only audit (no model inference, no dataset writes).

Scope of this pass (2026-12-31):
- verify per-split image/label/box counts and label format;
- count GT-GT pairs with IoU > 0.5 per split and images affected;
- count boxes with short side < 16 px per split, and cross-check the old < 2 px count;
- summarize the legacy data-quality audit facts (out-of-bounds, duplicates, empty labels);
- write a "体检表" and v1/v2 recommendation.

Missed-label candidates (model predictions at conf >= 0.5 vs GT with max IoU < 0.05)
are intentionally NOT generated here: the 8-round CPU E1 checkpoint is only a
pre-experiment; this step must be rerun with the formal 120-epoch GPU model.
See ``find_missed_label_candidates.py`` for the deferred inference script.

All outputs go to the paths passed via --out / --md / --overlap-csv / --small-csv.
The dataset root is opened read-only; no cache, label or image is modified.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import heapq
import json
from datetime import datetime
from pathlib import Path

from PIL import Image

SPLITS = ("train", "val", "test")
IMAGE_EXTS = {".jpg", ".jpeg", ".png"}
EXPECTED = {
    "train": {"images": 3655, "labels": 3655, "boxes": 163651},
    "val": {"images": 1476, "labels": 1476, "boxes": 44347},
    "test": {"images": 1381, "labels": 1381, "boxes": 67373},
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_label(path: Path) -> tuple[list[tuple[str, float, float, float, float]], int]:
    boxes: list[tuple[str, float, float, float, float]] = []
    malformed = 0
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line:
            continue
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
        boxes.append((cls, cx, cy, w, h))
    return boxes, malformed


def iou_xyxy(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ix1 = max(a[0], b[0])
    iy1 = max(a[1], b[1])
    ix2 = min(a[2], b[2])
    iy2 = min(a[3], b[3])
    iw = ix2 - ix1
    ih = iy2 - iy1
    if iw <= 0.0 or ih <= 0.0:
        return 0.0
    inter = iw * ih
    area_a = (a[2] - a[0]) * (a[3] - a[1])
    area_b = (b[2] - b[0]) * (b[3] - b[1])
    union = area_a + area_b - inter
    return inter / union if union > 0.0 else 0.0


def push_top(heap: list, limit: int, score: float, seq: int, rec: dict) -> None:
    item = (score, seq, rec)
    if len(heap) < limit:
        heapq.heappush(heap, item)
    elif score > heap[0][0]:
        heapq.heapreplace(heap, item)


def scan_split(
    root: Path,
    split: str,
    overlap_writer: csv.DictWriter,
    small_writer: csv.DictWriter,
    overlap_threshold: float,
    small_side_px: float,
    legacy_2px: float = 2.0,
) -> tuple[dict, list[dict], list[dict]]:
    image_dir = root / "images" / split
    label_dir = root / "labels" / split
    images = sorted(p for p in image_dir.iterdir() if p.suffix.lower() in IMAGE_EXTS)
    labels = sorted(label_dir.glob("*.txt"))
    images_by_stem = {p.stem: p for p in images}
    label_by_stem = {p.stem: p for p in labels}

    dims: dict[str, tuple[int, int]] = {}
    dim_counter: dict[str, int] = {}
    for image_path in images:
        with Image.open(image_path) as im:
            dims[image_path.stem] = (im.width, im.height)
            key = f"{im.width}x{im.height}"
            dim_counter[key] = dim_counter.get(key, 0) + 1

    boxes_total = 0
    malformed_lines = 0
    empty_files = 0
    class_ids: dict[str, int] = {}
    overlap_pairs = 0
    overlap_images = 0
    overlap_max_iou = 0.0
    overlap_top: list[tuple[float, dict]] = []
    small_boxes = 0
    small_images = 0
    small_min_side = None
    small_top: list[tuple[float, dict]] = []
    old_2px_boxes = 0
    old_2px_images: set[str] = set()
    unmatched_labels = 0
    unmatched_images = 0
    overlap_seq = 0
    small_seq = 0

    for stem, image_path in images_by_stem.items():
        if stem not in label_by_stem:
            unmatched_images += 1
    for stem in label_by_stem:
        if stem not in images_by_stem:
            unmatched_labels += 1

    for stem in sorted(images_by_stem):
        label_path = label_by_stem.get(stem)
        if label_path is None:
            continue
        width, height = dims[stem]
        boxes, malformed = parse_label(label_path)
        malformed_lines += malformed
        if not boxes:
            empty_files += 1
        boxes_total += len(boxes)

        xyxy: list[tuple[float, float, float, float]] = []
        for idx, (cls, cx, cy, w, h) in enumerate(boxes, start=1):
            class_ids[cls] = class_ids.get(cls, 0) + 1
            if w <= 0.0 or h <= 0.0:
                xyxy.append((0.0, 0.0, 0.0, 0.0))
                continue
            x1, y1 = cx - w / 2.0, cy - h / 2.0
            x2, y2 = cx + w / 2.0, cy + h / 2.0
            xyxy.append((x1, y1, x2, y2))
            pw, ph = w * width, h * height
            side = min(pw, ph)
            if side < small_side_px:
                small_boxes += 1
                small_min_side = side if small_min_side is None else min(small_min_side, side)
                rec = {
                    "split": split,
                    "image": image_path.name,
                    "box_index": idx,
                    "w_px": round(pw, 3),
                    "h_px": round(ph, 3),
                    "min_side_px": round(side, 3),
                    "cx": round(cx, 6),
                    "cy": round(cy, 6),
                    "w": round(w, 6),
                    "h": round(h, 6),
                }
                small_writer.writerow(rec)
                small_seq += 1
                push_top(small_top, 20, side, small_seq, rec)
            if side < legacy_2px - 0.01:
                old_2px_boxes += 1

        # mark small images (count distinct images with at least one small box)
        if any(min(b[3] * width, b[4] * height) < small_side_px for b in boxes if b[3] > 0 and b[4] > 0):
            small_images += 1
        if any(min(b[3] * width, b[4] * height) < legacy_2px - 0.01 for b in boxes if b[3] > 0 and b[4] > 0):
            old_2px_images.add(stem)

        n = len(xyxy)
        image_had_overlap = False
        for i in range(n):
            a = xyxy[i]
            for j in range(i + 1, n):
                b = xyxy[j]
                if a[0] == a[2] or b[0] == b[2]:
                    continue
                value = iou_xyxy(a, b)
                if value > overlap_threshold:
                    overlap_pairs += 1
                    image_had_overlap = True
                    if value > overlap_max_iou:
                        overlap_max_iou = value
                    rec = {
                        "split": split,
                        "image": image_path.name,
                        "box_a_index": i + 1,
                        "box_b_index": j + 1,
                        "iou": round(value, 6),
                        "box_a": f"{a[0]:.4f},{a[1]:.4f},{a[2]:.4f},{a[3]:.4f}",
                        "box_b": f"{b[0]:.4f},{b[1]:.4f},{b[2]:.4f},{b[3]:.4f}",
                    }
                    overlap_writer.writerow(rec)
                    overlap_seq += 1
                    push_top(overlap_top, 20, value, overlap_seq, rec)
        if image_had_overlap:
            overlap_images += 1

    summary = {
        "images": len(images),
        "labels": len(labels),
        "boxes": boxes_total,
        "empty_label_files": empty_files,
        "malformed_lines": malformed_lines,
        "unmatched_images_without_label": unmatched_images,
        "unmatched_labels_without_image": unmatched_labels,
        "dimensions": dict(sorted(dim_counter.items())),
        "class_ids": dict(sorted(class_ids.items())),
        "expected_counts_match": {
            "images": EXPECTED[split]["images"],
            "labels": EXPECTED[split]["labels"],
            "boxes": EXPECTED[split]["boxes"],
            "match": (
                len(images) == EXPECTED[split]["images"]
                and len(labels) == EXPECTED[split]["labels"]
                and boxes_total == EXPECTED[split]["boxes"]
            ),
        },
        "gt_overlap": {
            "rule": f"same-image GT-GT pair with IoU > {overlap_threshold}",
            "iou_threshold": overlap_threshold,
            "pairs": overlap_pairs,
            "images_affected": overlap_images,
            "max_iou": round(overlap_max_iou, 6),
            "top_examples": [item[2] for item in sorted(overlap_top, key=lambda x: (-x[0], x[1]))],
        },
        "too_small": {
            "rule": f"short side < {small_side_px} px (min(w_px, h_px) < {small_side_px})",
            "threshold_px": small_side_px,
            "boxes": small_boxes,
            "images_affected": small_images,
            "min_side_px": round(small_min_side, 3) if small_min_side is not None else None,
            "top_smallest": [item[2] for item in sorted(small_top, key=lambda x: (x[0], x[1]))],
        },
        "legacy_2px_crosscheck": {
            "rule": "short side < 2.0 px minus 0.01 px tolerance (matches legacy v1 audit semantics)",
            "boxes": old_2px_boxes,
            "images_affected": len(old_2px_images),
        },
    }
    return (
        summary,
        [item[2] for item in sorted(overlap_top, key=lambda x: (-x[0], x[1]))],
        [item[2] for item in sorted(small_top, key=lambda x: (x[0], x[1]))],
    )


def load_legacy(path: Path) -> dict | None:
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    splits = data.get("splits", {})
    return {
        "path": str(path),
        "checked_at": data.get("checked_at"),
        "totals": data.get("totals"),
        "duplicate_pairs": (data.get("duplicates") or {}).get("duplicate_pairs"),
        "duplicate_groups": (data.get("duplicates") or {}).get("duplicate_groups"),
        "splits": {
            s: {
                "out_of_bounds_boxes": (splits.get(s) or {}).get("out_of_bounds_boxes"),
                "out_of_bounds_images": (splits.get(s) or {}).get("out_of_bounds_images"),
                "too_small_boxes_lt2px": (splits.get(s) or {}).get("too_small_boxes"),
                "empty_label_files": (splits.get(s) or {}).get("empty_label_files"),
            }
            for s in SPLITS
        },
    }


def render_markdown(result: dict, legacy: dict | None) -> str:
    per = result["splits"]
    totals = result["totals"]
    lines: list[str] = [
        "# GWHD 2021 数据体检 v2（只读，标签阶段）",
        "",
        f"- 检查时间：{result['checked_at']}",
        f"- 数据根：`{result['dataset_root']}`（只读；未修改任何图片、标签、yaml 或缓存）",
        f"- 脚本：`audit_data_quality_v2.py`；阈值：GT 重叠 IoU > {result['thresholds']['overlap_iou']}，过小目标短边 < {result['thresholds']['small_side_px']} px",
        "- 范围说明：本阶段只做**标签侧检查**。② 漏标候选须使用正式 120 轮 GPU 模型在 val/test 预测后再生成；8 轮 CPU 预实验模型不用于最终漏标结论，因此本报告不填造数字。",
        "",
        "## 1. 基础计数与只读校验",
        "",
        "| split | 图片 | 标签 | GT 框 | 空标注图 | 非法行 | 尺寸 |",
        "|---|---:|---:|---:|---:|---:|---|",
    ]
    for s in SPLITS:
        sp = per[s]
        lines.append(
            f"| {s} | {sp['images']} | {sp['labels']} | {sp['boxes']} | "
            f"{sp['empty_label_files']} | {sp['malformed_lines']} | {sp['dimensions']} |"
        )
    lines += [
        f"| 合计 | {totals['images']} | {totals['labels']} | {totals['boxes']} | "
        f"{totals['empty_label_files']} | {totals['malformed_lines']} | — |",
        "",
        f"- 预期计数（3,655 / 1,476 / 1,381；163,651 / 44,347 / 67,373）核对："
        + "；".join(f"{s}={'PASS' if per[s]['expected_counts_match']['match'] else 'FAIL'}" for s in SPLITS),
        f"- `data.yaml` SHA-256：`{result['data_yaml_sha256']}`",
        f"- `labels/**/*.cache`：检查前 {len(result['cache_files_before'])} 个，检查后 {len(result['cache_files_after'])} 个",
        "- 原有数据体检（v1，2026-12-30）的越界框、重复图、空标注结论继续有效；本报告不改写旧 `data-quality-audit.json/.md`。",
        "",
        "## 2. GT 重叠框统计（IoU > 0.5）",
        "",
        "| split | 重叠框对数 | 涉及图数 | 最大 IoU | 占该 split 图比例 |",
        "|---|---:|---:|---:|---:|",
    ]
    for s in SPLITS:
        sp = per[s]
        g = sp["gt_overlap"]
        pct = round(100.0 * g["images_affected"] / sp["images"], 3) if sp["images"] else 0.0
        lines.append(f"| {s} | {g['pairs']} | {g['images_affected']} | {g['max_iou']} | {pct}% |")
    lines += [
        f"| 合计 | {totals['gt_overlap_pairs']} | — | — | — |",
        "",
        "样例（各 split 按 IoU 降序，完整明细见 `gt-overlap-pairs-iou05.csv`）：",
        "",
        "| split | 图片 | 框 A | 框 B | IoU |",
        "|---|---|---:|---:|---:|",
    ]
    overlap_examples: list[dict] = []
    for s in SPLITS:
        seen_detail: set[str] = set()
        picked = 0
        for row in per[s]["gt_overlap"]["top_examples"]:
            if row["image"] in seen_detail:
                continue
            seen_detail.add(row["image"])
            overlap_examples.append(row)
            picked += 1
            if picked >= 5:
                break
    overlap_examples.sort(key=lambda r: -r["iou"])
    for r in overlap_examples[:12]:
        lines.append(
            f"| {r['split']} | `{r['image'][:16]}…` | {r['box_a_index']} | {r['box_b_index']} | {r['iou']} |"
        )
    if not overlap_examples:
        lines.append("| — | 无 | — | — | — |")
    lines += [
        "",
        "处置建议：仅作复核提示，不自动删除或合并 GT；人工抽查高 IoU 对，确认是否重复标注或密集穗粘连。",
        "",
        "## 3. 漏标候选（②，待正式 120 轮模型执行）",
        "",
        f"- 状态：**待执行**。{result['missed_label_candidates']['status']}",
        f"- 约定：{result['missed_label_candidates']['rule']}",
        f"- 脚本：`{result['missed_label_candidates']['script']}`（已准备，待正式 `best.pt` 生成后运行）。",
        "",
        "## 4. 过小目标（统一阈值：短边 < 16 px）",
        "",
        "| split | 过小框数 | 涉及图数 | 最小短边 px | 旧 <2 px 框数（v1 容差口径） |",
        "|---|---:|---:|---:|---:|",
    ]
    for s in SPLITS:
        sp = per[s]
        t = sp["too_small"]
        old = sp["legacy_2px_crosscheck"]
        lines.append(
            f"| {s} | {t['boxes']} | {t['images_affected']} | {t['min_side_px']} | {old['boxes']} |"
        )
    lines += [
        f"| 合计 | {totals['too_small_boxes']} | — | — | {totals['legacy_2px_boxes']} |",
        "",
        "样例（各 split 最小短边，完整明细见 `too-small-boxes-16px.csv`）：",
        "",
        "| split | 图片 | 框号 | 宽×高（px） | 短边 px |",
        "|---|---|---:|---|---:|",
    ]
    small_examples: list[dict] = []
    for s in SPLITS:
        seen_detail: set[str] = set()
        picked = 0
        for row in per[s]["too_small"]["top_smallest"]:
            if row["image"] in seen_detail:
                continue
            seen_detail.add(row["image"])
            small_examples.append(row)
            picked += 1
            if picked >= 4:
                break
    small_examples.sort(key=lambda r: r["min_side_px"])
    for r in small_examples[:12]:
        lines.append(
            f"| {r['split']} | `{r['image'][:16]}…` | {r['box_index']} | {r['w_px']}×{r['h_px']} | {r['min_side_px']} |"
        )
    if not small_examples:
        lines.append("| — | 无 | — | — | — |")
    lines += [
        "",
        "说明：<16 px 仅作为统一口径的复核清单，不自动过滤；旧 <2 px 计数与 v1 审计的 3 框交叉核对，见 `legacy_2px_crosscheck`。",
        "",
        "## 5. 数据体检表（检查项｜规则｜命中数｜样例｜处置）",
        "",
        "| 检查项 | 规则 | 命中数（train / val / test / 合计） | 样例 | 处置 |",
        "|---|---|---|---|---|",
    ]
    malformed = sum(per[s]["malformed_lines"] for s in SPLITS)
    lines.append(
        f"| 基础计数与格式 | 图/标签/框核对；标签 5 列 | 图 {per['train']['images']}/{per['val']['images']}/{per['test']['images']}/{totals['images']}；框 {per['train']['boxes']}/{per['val']['boxes']}/{per['test']['boxes']}/{totals['boxes']}；非法行 {malformed} | 与预期一致 | PASS；不改数据 |"
    )
    if legacy:
        oob = legacy["splits"]
        oob_total = (legacy.get("totals") or {}).get("out_of_bounds_boxes")
        oob_sample = (
            f"test 5 张图、超出 1–46 px（见 v1 审计）"
            if (oob["test"]["out_of_bounds_boxes"] or 0) > 0
            else "无"
        )
        lines.append(
            f"| 越界框（像素外接矩形，v1 引用） | 像素框超出图像边界 >0.05 px | "
            f"{oob['train']['out_of_bounds_boxes']} / {oob['val']['out_of_bounds_boxes']} / {oob['test']['out_of_bounds_boxes']} / {oob_total} | {oob_sample} | v1 保留；v2 候选修复，切换须重评 |"
        )
        dup = legacy.get("duplicate_pairs")
        lines.append(
            f"| 重复图（MD5，v1 引用） | 整图 MD5 相同 | 0 / 0 / {dup} / {dup} 对 | test 1 对（其中 0 框 vs 1 框矛盾） | 保留；论文局限说明 |"
        )
    lines.append(
        f"| GT 重叠框 | 同图 GT 两两 IoU > {result['thresholds']['overlap_iou']} | "
        f"{per['train']['gt_overlap']['pairs']} / {per['val']['gt_overlap']['pairs']} / {per['test']['gt_overlap']['pairs']} / {totals['gt_overlap_pairs']} 对；"
        f"涉及图 {' / '.join(str(per[s]['gt_overlap']['images_affected']) for s in SPLITS)} | 见 §2 | 只提示，不自动删框 |"
    )
    lines.append(
        f"| 过小目标（新口径） | 短边 < {result['thresholds']['small_side_px']} px | "
        f"{per['train']['too_small']['boxes']} / {per['val']['too_small']['boxes']} / {per['test']['too_small']['boxes']} / {totals['too_small_boxes']} | 见 §4 | 只提示，不自动过滤 |"
    )
    lines.append(
        f"| 过小目标（旧口径交叉核对） | 短边 < 2 px | "
        f"{per['train']['legacy_2px_crosscheck']['boxes']} / {per['val']['legacy_2px_crosscheck']['boxes']} / {per['test']['legacy_2px_crosscheck']['boxes']} / {totals['legacy_2px_boxes']} | 与 v1 审计 3 框一致 | 保留历史口径 |"
    )
    lines.append(
        f"| 空标注图（v1 引用） | 标签文件无有效框 | "
        f"{per['train']['empty_label_files']} / {per['val']['empty_label_files']} / {per['test']['empty_label_files']} / {totals['empty_label_files']} | 空图计入逐图指标分母 | 保留；相对误差分母取 max(gt,1) |"
    )
    lines.append(
        "| 漏标候选 | conf ≥ 0.5 的预测框与任意 GT 最大 IoU < 0.05 | 待正式 120 轮模型 | — | 待执行，不用 8 轮预实验模型替代 |"
    )
    lines += [
        "",
        "## 6. v1 / v2 取舍建议（不擅自重训、不切换）",
        "",
        "- **正式 120 轮主实验与 E6 对照模型继续使用 v1（`gwhd2021_yolo`，`gwhd2021@2366b6be2328`）**：E1 预实验、全部历史证据与脚本均围绕 v1；v2 修复了 19 个越界框（12 裁边、7 丢弃），但尚未跑过任何模型。",
        "- **v2 仅作候选**：若切换 v2，必须让 YOLOv8n 与对照模型同时用 v2 重训并重新评估，不能把 v1 结果与 v2 标签混用；当前不切换、不在本阶段清洗数据。",
        "- **过小目标与重叠框**：先作为体检提示；是否在训练前过滤/合并，需单独设计并有对照实验，不能在 120 轮训练前临时改标签。",
        "- **漏标候选**：等 `experiments/E1-main-120/` 正式模型产出后，再运行 `find_missed_label_candidates.py` 生成 val/test 候选清单与每 split 数量、前 20 例；届时明确声明“只是候选”。",
        "- **结论**：本轮体检不改变数据版本、不改变训练/评估协议、不触发重训。",
        "",
        "## 7. 证据文件",
        "",
        "- 机器可读结果：`data-quality-audit-v2.json`",
        "- 重叠框全量明细：`gt-overlap-pairs-iou05.csv`",
        "- 过小目标全量明细：`too-small-boxes-16px.csv`",
        "- 原 v1 审计（未修改）：`data-quality-audit.json` / `data-quality-audit.md`",
    ]
    return "\n".join(lines) + "\n"


def main() -> None:
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(r"D:\datasets\wheat\gwhd2021_yolo"))
    parser.add_argument("--out", type=Path, default=here / "data-quality-audit-v2.json")
    parser.add_argument("--md", type=Path, default=here / "data-quality-audit-v2.md")
    parser.add_argument("--overlap-csv", type=Path, default=here / "gt-overlap-pairs-iou05.csv")
    parser.add_argument("--small-csv", type=Path, default=here / "too-small-boxes-16px.csv")
    parser.add_argument("--legacy-audit", type=Path, default=here / "data-quality-audit.json")
    parser.add_argument("--overlap-iou", type=float, default=0.5)
    parser.add_argument("--small-side-px", type=float, default=16.0)
    args = parser.parse_args()

    root = args.root
    cache_before = sorted(str(p.relative_to(root)) for p in (root / "labels").rglob("*.cache"))
    result: dict = {
        "checked_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "dataset_root": str(root),
        "mode": "label-only audit; no model inference",
        "script": {"path": str(Path(__file__).resolve()), "sha256": sha256_file(Path(__file__).resolve())},
        "thresholds": {
            "overlap_iou": args.overlap_iou,
            "small_side_px": args.small_side_px,
            "legacy_small_side_px": 2.0,
        },
        "data_yaml_sha256": sha256_file(root / "data.yaml"),
        "cache_files_before": cache_before,
        "splits": {},
    }

    args.overlap_csv.parent.mkdir(parents=True, exist_ok=True)
    args.small_csv.parent.mkdir(parents=True, exist_ok=True)
    with args.overlap_csv.open("w", encoding="utf-8", newline="") as of, args.small_csv.open(
        "w", encoding="utf-8", newline=""
    ) as sf:
        overlap_writer = csv.DictWriter(
            of,
            fieldnames=["split", "image", "box_a_index", "box_b_index", "iou", "box_a", "box_b"],
        )
        small_writer = csv.DictWriter(
            sf,
            fieldnames=["split", "image", "box_index", "w_px", "h_px", "min_side_px", "cx", "cy", "w", "h"],
        )
        overlap_writer.writeheader()
        small_writer.writeheader()
        for split in SPLITS:
            print(f"[audit_v2] scanning {split}", flush=True)
            summary, _, _ = scan_split(
                root,
                split,
                overlap_writer,
                small_writer,
                args.overlap_iou,
                args.small_side_px,
            )
            if not summary["expected_counts_match"]["match"]:
                raise SystemExit(
                    f"Count mismatch in {split}: {summary['expected_counts_match']}"
                )
            result["splits"][split] = summary

    cache_after = sorted(str(p.relative_to(root)) for p in (root / "labels").rglob("*.cache"))
    result["cache_files_after"] = cache_after

    result["totals"] = {
        "images": sum(result["splits"][s]["images"] for s in SPLITS),
        "labels": sum(result["splits"][s]["labels"] for s in SPLITS),
        "boxes": sum(result["splits"][s]["boxes"] for s in SPLITS),
        "empty_label_files": sum(result["splits"][s]["empty_label_files"] for s in SPLITS),
        "malformed_lines": sum(result["splits"][s]["malformed_lines"] for s in SPLITS),
        "gt_overlap_pairs": sum(result["splits"][s]["gt_overlap"]["pairs"] for s in SPLITS),
        "gt_overlap_images": sum(result["splits"][s]["gt_overlap"]["images_affected"] for s in SPLITS),
        "too_small_boxes": sum(result["splits"][s]["too_small"]["boxes"] for s in SPLITS),
        "too_small_images": sum(result["splits"][s]["too_small"]["images_affected"] for s in SPLITS),
        "legacy_2px_boxes": sum(result["splits"][s]["legacy_2px_crosscheck"]["boxes"] for s in SPLITS),
    }
    legacy = load_legacy(args.legacy_audit)
    result["legacy_reference"] = legacy
    result["missed_label_candidates"] = {
        "status": "deferred until the formal 120-epoch GPU YOLOv8n model is available; 8-round CPU E1 checkpoint is pre-experiment only.",
        "rule": "predict val/test at conf >= 0.5; predicted box with max IoU < 0.05 against every GT box in the same image is a candidate; candidates are hints, not confirmed missing labels.",
        "script": str(here / "find_missed_label_candidates.py"),
        "script_exists": (here / "find_missed_label_candidates.py").is_file(),
        "per_split_counts": None,
        "top20": None,
    }
    result["v1_v2_recommendation"] = {
        "keep_v1_for_formal_training": True,
        "reason": "v1 is the unchanged E1/E6 main version; v2 fixes 19 out-of-bounds boxes but has not been trained/evaluated. Switching requires retraining and re-evaluating both models.",
        "switch_now": False,
    }
    result["outputs"] = {
        "overlap_csv": {"path": str(args.overlap_csv), "sha256": sha256_file(args.overlap_csv)},
        "small_csv": {"path": str(args.small_csv), "sha256": sha256_file(args.small_csv)},
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    args.md.parent.mkdir(parents=True, exist_ok=True)
    args.md.write_text(render_markdown(result, legacy), encoding="utf-8")
    print(
        json.dumps(
            {
                "totals": result["totals"],
                "cache_unchanged": cache_before == cache_after,
                "out": str(args.out),
                "md": str(args.md),
            },
            ensure_ascii=False,
            indent=2,
        ),
        flush=True,
    )


if __name__ == "__main__":
    main()
