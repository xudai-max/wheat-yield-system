"""M3: build the two-model formal comparison table from fixed-protocol GPU 120 results.

Reads the local extracted result directories for E1-main-120 (YOLOv8n) and
E6-compare (YOLO11n), checks that training/evaluation protocols match, and
writes ``comparison.md`` and ``comparison.csv``.

No training, no inference, no dataset modification. Test metrics are reported
as-is (report only; never used for tuning).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
from datetime import datetime
from pathlib import Path

EXPECTED_TRAIN_ARGS = {
    "epochs": 120,
    "imgsz": 640,
    "batch": 8,
    "seed": 42,
    "device": "0",
    "workers": 8,
    "amp": True,
    "cache": False,
    "deterministic": True,
    "patience": 200,
    "fraction": 1.0,
}
EXPECTED_COUNT_PROTOCOL = {
    "imgsz": 640,
    "conf": 0.25,
    "iou_nms": 0.6,
    "batch": 8,
    "max_det": 1000,
    "augment": False,
    "stream": True,
}
EXPECTED_DET_PROTOCOL = {
    "imgsz": 640,
    "conf": 0.001,
    "iou_nms": 0.7,
    "max_det": 300,
}
DISPLAY_MODEL_NAMES = {"yolov8n": "YOLOv8n", "yolo11n": "YOLO11n"}
EXPECTED_SPLITS = {
    "train": {"images": 3655, "boxes": 163651, "empty_labels": 50},
    "val": {"images": 1476, "boxes": 44347, "empty_labels": 28},
    "test": {"images": 1381, "boxes": 67373, "empty_labels": 47},
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def require(condition: bool, message: str) -> None:
    if not condition:
        raise SystemExit(f"VALIDATION FAILED: {message}")


def fmt(value: float | int | None, digits: int = 4) -> str:
    if value is None:
        return "—"
    if isinstance(value, int):
        return str(value)
    return f"{value:.{digits}f}"


def fmt_sec(seconds: float) -> str:
    total = int(round(seconds))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    if h:
        return f"{seconds:.3f} s（{h} h {m} m {s} s）"
    return f"{seconds:.3f} s（{m} m {s} s）"


def find_one(directory: Path, pattern: str) -> Path:
    hits = sorted(directory.glob(pattern))
    require(len(hits) == 1, f"{directory}: expected 1 match for {pattern}, got {len(hits)}")
    return hits[0]


def load_model_result(name: str, result_dir: Path, extra_path: Path) -> dict:
    count = load_json(result_dir / "count-metrics.json")
    extra = load_json(extra_path)
    det_val = load_json(result_dir / "detection-val-metrics.json")
    det_test = load_json(result_dir / "detection-test-metrics.json")
    preflight = load_json(result_dir / "preflight.json")
    finish_path = find_one(result_dir / "runs", "*/run-finish.json")
    finish = load_json(finish_path)
    args_path = find_one(result_dir / "runs", "*/args.yaml")
    args_text = args_path.read_text(encoding="utf-8")

    training_args = count["training"]["request"]["training_args"]
    for key, expected in EXPECTED_TRAIN_ARGS.items():
        require(training_args.get(key) == expected, f"{name}: training_args[{key}]={training_args.get(key)!r} != {expected!r}")
    require(args_text.count("epochs: 120") == 1, f"{name}: args.yaml epochs not 120")
    require(finish["results_rows"] == 120, f"{name}: run-finish results_rows != 120")
    require(finish["last_epoch_zero_based"] == 119, f"{name}: last_epoch_zero_based != 119")
    require(finish["smoke"] is False, f"{name}: smoke run must not be used as formal result")
    require(count["training"]["completed_epochs"] == 120, f"{name}: completed_epochs != 120")

    for key, expected in EXPECTED_COUNT_PROTOCOL.items():
        require(count["evaluation"].get(key) == expected, f"{name}: count protocol {key} mismatch")
    for det_name, det in (("val", det_val), ("test", det_test)):
        for key, expected in EXPECTED_DET_PROTOCOL.items():
            require(det["protocol"].get(key) == expected, f"{name}: det-{det_name} protocol {key} mismatch")

    best = finish["weights"]["best"]
    require(count["model"]["sha256"] == best["sha256"], f"{name}: count model hash != finish best.pt")
    require(count["model"]["size_bytes"] == best["size_bytes"], f"{name}: count model size != finish best.pt")
    for det_name, det in (("val", det_val), ("test", det_test)):
        require(det["model"]["sha256"] == best["sha256"], f"{name}: det-{det_name} model hash mismatch")

    require(extra["scope"] == "formal_gpu120", f"{name}: metrics-extra scope != formal_gpu120")
    require(extra["consistency_with_count_metrics"].get("ok") is True, f"{name}: metrics-extra consistency not ok")
    require(extra["source_csv"]["rows_val"] == 1476 and extra["source_csv"]["rows_test"] == 1381, f"{name}: extra CSV row counts mismatch")
    for split in ("val", "test"):
        ref = count["splits"][split]
        got = extra["overall"][split]
        require(got["n"] == ref["n_images"], f"{name}: {split} extra n mismatch")
        require(abs(got["mae_per_image"] - ref["mae_per_image"]) <= 1e-6, f"{name}: {split} extra MAE mismatch")
        require(abs(got["mean_signed_error_pred_minus_gt"] - ref["mean_signed_error_pred_minus_gt"]) <= 1e-6,
                f"{name}: {split} extra signed error mismatch")
        require(abs(got["mean_relative_error_percent"] - ref["relative_error_percent"]) <= 1e-5,
                f"{name}: {split} extra relative error mismatch")

    require(preflight["ok"] is True and preflight["cuda_check_skipped"] is False, f"{name}: preflight not ok")
    for split, expected in EXPECTED_SPLITS.items():
        got = preflight["dataset"]["splits"][split]
        for key, value in expected.items():
            require(got[key] == value, f"{name}: preflight {split} {key} mismatch")
    require(preflight["dataset"]["totals"]["images"] == 6512, f"{name}: dataset total images mismatch")
    require(preflight["dataset"]["totals"]["boxes"] == 275371, f"{name}: dataset total boxes mismatch")
    require(Path(count["data_root"]).name == "gwhd2021_yolo", f"{name}: data_root basename is not gwhd2021_yolo")
    require(preflight["environment"]["ultralytics"] == "8.4.265", f"{name}: ultralytics != 8.4.265")
    require(preflight["environment"]["torch"] == "2.8.0+cu128", f"{name}: torch != 2.8.0+cu128")

    # Recompute overall RMSE from per-image CSV as an independent check.
    csv_path = result_dir / "per-image-counts.csv"
    sums = {"val": [0, 0.0, 0.0], "test": [0, 0.0, 0.0]}
    with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            split = row["split"].strip()
            if split not in sums:
                continue
            gt = int(row["gt_count"])
            pred = int(row["pred_count"])
            err = pred - gt
            sums[split][0] += 1
            sums[split][1] += abs(err)
            sums[split][2] += err * err
    for split in ("val", "test"):
        n, abs_sum, sq_sum = sums[split]
        require(n == count["splits"][split]["n_images"], f"{name}: {split} CSV row count mismatch")
        rmse = (sq_sum / n) ** 0.5
        mae = abs_sum / n
        require(abs(rmse - extra["overall"][split]["rmse_per_image"]) <= 1e-6, f"{name}: {split} RMSE mismatch vs CSV")
        require(abs(mae - count["splits"][split]["mae_per_image"]) <= 1e-6, f"{name}: {split} MAE mismatch vs CSV")

    require(extra["source_csv"]["sha256"] == sha256(csv_path), f"{name}: extra source CSV sha mismatch")
    require(count["training"]["finish"]["elapsed_seconds"] == finish["elapsed_seconds"], f"{name}: elapsed mismatch")
    require(count["training"]["finish"]["trainer_metrics"] == finish["trainer_metrics"], f"{name}: trainer metrics mismatch")

    return {
        "name": name,
        "label": f"{name}（{preflight['model_key']}）",
        "model_key": preflight["model_key"],
        "display_model": DISPLAY_MODEL_NAMES.get(preflight["model_key"], preflight["model_key"]),
        "model_sha": best["sha256"],
        "model_size": best["size_bytes"],
        "pretrained_sha": count["training"]["request"]["model"]["sha256"],
        "pretrained_size": count["training"]["request"]["model"]["size_bytes"],
        "gpu": preflight["environment"]["cuda_devices"][0]["name"],
        "gpu_mem_gib": preflight["environment"]["cuda_devices"][0]["total_memory_gib"],
        "python": preflight["environment"]["python"],
        "torch": preflight["environment"]["torch"],
        "cuda": preflight["environment"]["torch_cuda_version"],
        "ultralytics": preflight["environment"]["ultralytics"],
        "epochs": count["training"]["completed_epochs"],
        "best_epoch": count["training"]["best_epoch_by_val_fitness"],
        "elapsed_seconds": finish["elapsed_seconds"],
        "peak_gpu_gib": finish.get("cuda_peak_memory_allocated_gib"),
        "trainer_metrics": finish["trainer_metrics"],
        "count": count,
        "extra": extra,
        "det_val": det_val,
        "det_test": det_test,
        "source_csv_sha": extra["source_csv"]["sha256"],
        "extra_sha": sha256(extra_path),
        "count_eval_wall_seconds": count["evaluation_wall_seconds"],
        "det_eval_wall_seconds": {split: det["wall_seconds"] for split, det in (("val", det_val), ("test", det_test))},
    }


def build_rows(e1: dict, e6: dict) -> list[dict]:
    rows: list[dict] = []

    def add(section: str, metric: str, split: str, bin_label: str, unit: str, v1, v2, notes: str = "") -> None:
        rows.append(
            {
                "section": section,
                "metric": metric,
                "split": split,
                "bin": bin_label,
                "unit": unit,
                "E1-main-120": v1,
                "E6-compare": v2,
                "notes": notes,
            }
        )

    add("runtime", "training_elapsed_seconds", "all", "", "s", e1["elapsed_seconds"], e6["elapsed_seconds"])
    add("runtime", "peak_gpu_memory_allocated_gib", "all", "", "GiB", e1["peak_gpu_gib"], e6["peak_gpu_gib"])
    add("runtime", "best_epoch_by_val_fitness", "val", "", "epoch", e1["best_epoch"], e6["best_epoch"])

    for split in ("val", "test"):
        s1, s2 = e1["count"]["splits"][split], e6["count"]["splits"][split]
        o1, o2 = e1["extra"]["overall"][split], e6["extra"]["overall"][split]
        add("count", "n_images", split, "", "images", o1["n"], o2["n"])
        add("count", "gt_boxes_total", split, "", "boxes", s1["gt_boxes_total"], s2["gt_boxes_total"])
        add("count", "pred_boxes_total", split, "", "boxes", s1["pred_boxes_total"], s2["pred_boxes_total"])
        add("count", "mae_per_image", split, "", "spikes/image", o1["mae_per_image"], o2["mae_per_image"])
        add("count", "rmse_per_image", split, "", "spikes/image", o1["rmse_per_image"], o2["rmse_per_image"])
        add("count", "mean_relative_error_percent", split, "", "%", o1["mean_relative_error_percent"], o2["mean_relative_error_percent"])
        add("count", "mean_signed_error_pred_minus_gt", split, "", "spikes/image", o1["mean_signed_error_pred_minus_gt"], o2["mean_signed_error_pred_minus_gt"])
        add("count", "r2_per_image", split, "", "R2", s1["r2_per_image_linear_gt_on_pred"], s2["r2_per_image_linear_gt_on_pred"])

    for split in ("val", "test"):
        bins1 = e1["extra"]["merged_bins"][split]
        bins2 = e6["extra"]["merged_bins"][split]
        for b1, b2 in zip(bins1, bins2):
            name = b1["bin"]
            add("density_bin", "n_images", split, name, "images", b1["n"], b2["n"])
            add("density_bin", "mae_per_image", split, name, "spikes/image", b1["mae_per_image"], b2["mae_per_image"])
            add("density_bin", "rmse_per_image", split, name, "spikes/image", b1["rmse_per_image"], b2["rmse_per_image"])
            add("density_bin", "mean_relative_error_percent", split, name, "%", b1["mean_relative_error_percent"], b2["mean_relative_error_percent"])
            add("density_bin", "mean_signed_error_pred_minus_gt", split, name, "spikes/image", b1["mean_signed_error_pred_minus_gt"], b2["mean_signed_error_pred_minus_gt"])

    for split, key in (("val", "det_val"), ("test", "det_test")):
        d1, d2 = e1[key]["metrics"], e6[key]["metrics"]
        for metric in ("precision_B", "recall_B", "mAP50_B", "mAP50_95_B"):
            add("detection", metric, split, "", "score", d1[metric], d2[metric])

    # Training-time validation metrics reported by the Ultralytics trainer at the end of training.
    for metric in ("metrics/precision(B)", "metrics/recall(B)", "metrics/mAP50(B)", "metrics/mAP50-95(B)"):
        add("train_val", metric, "val", "", "score", e1["trainer_metrics"][metric], e6["trainer_metrics"][metric])

    return rows


def write_csv(rows: list[dict], out_csv: Path) -> None:
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    with out_csv.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=["section", "metric", "split", "bin", "unit", "E1-main-120", "E6-compare", "notes"],
        )
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


def write_markdown(e1: dict, e6: dict, rows: list[dict], out_md: Path, csv_path: Path) -> None:
    def lookup(section: str, metric: str, split: str, bin_label: str = "") -> tuple:
        for row in rows:
            if row["section"] == section and row["metric"] == metric and row["split"] == split and row["bin"] == bin_label:
                return row["E1-main-120"], row["E6-compare"]
        raise KeyError((section, metric, split, bin_label))

    lines: list[str] = []
    lines.append("# E6-compare（YOLO11n）vs E1-main-120（YOLOv8n）正式对照")
    lines.append("")
    lines.append(f"- 生成时间：{datetime.now().astimezone().isoformat(timespec='seconds')}")
    lines.append("- 范围：GWHD 2021 v1（`gwhd2021_yolo`，`gwhd2021@2366b6be2328`），同训练/验证/测试划分，共 6,512 图 / 275,371 框（train 3,655 / val 1,476 / test 1,381）。")
    lines.append("- 训练口径：两组均完成 **120/120 轮**（固定预算，不声明“收敛”），`imgsz=640`、`batch=8`、`seed=42`、`device=0`、`workers=8`、`amp=True`、`cache=False`、`deterministic=True`、`patience=200`、`fraction=1.0`，同一 RTX 4090 24GB 环境（PyTorch 2.8.0+cu128、CUDA 12.8、Python 3.12.3、ultralytics 8.4.265）。")
    lines.append("- 评估口径：计数固定工作点 `conf=0.25`、NMS `iou=0.6`、`imgsz=640`、`max_det=1000`、`batch=8`、`augment=False`、`stream=True`；mAP 用 Ultralytics 验证器默认（`conf=0.001`、`iou=0.7`、`max_det=300`）。**test 只评一次、只报告，不用于调参、选轮次或选检查点**。")
    lines.append("- 机器可读明细：`comparison.csv`（本文件与 CSV 由 `experiments/gpu120/scripts/build_comparison.py` 从正式结果目录生成并做一致性校验）。")
    lines.append("")

    lines.append("## 1. 运行环境与训练耗时")
    lines.append("")
    lines.append("| 项 | E1-main-120（YOLOv8n） | E6-compare（YOLO11n） |")
    lines.append("|---|---|---|")
    lines.append(f"| 模型/实验 | YOLOv8n / E1-main-120 | YOLO11n / E6-compare |")
    lines.append(f"| GPU | {e1['gpu']}（{e1['gpu_mem_gib']:.2f} GiB） | {e6['gpu']}（{e6['gpu_mem_gib']:.2f} GiB） |")
    lines.append(f"| 软件环境 | PyTorch {e1['torch']} / CUDA {e1['cuda']} / Python {e1['python']} / ultralytics {e1['ultralytics']} | PyTorch {e6['torch']} / CUDA {e6['cuda']} / Python {e6['python']} / ultralytics {e6['ultralytics']} |")
    lines.append(f"| 预训练权重 | `{e1['model_key']}.pt`（{e1['pretrained_size']:,} 字节；SHA-256 `{e1['pretrained_sha']}`） | `{e6['model_key']}.pt`（{e6['pretrained_size']:,} 字节；SHA-256 `{e6['pretrained_sha']}`） |")
    lines.append(f"| 完成轮数 | {e1['epochs']} / 120 | {e6['epochs']} / 120 |")
    lines.append(f"| best epoch（按 val fitness，即 mAP50-95） | {e1['best_epoch']} | {e6['best_epoch']} |")
    lines.append(f"| 训练耗时 | {fmt_sec(e1['elapsed_seconds'])} | {fmt_sec(e6['elapsed_seconds'])} |")
    lines.append(f"| 峰值显存（训练进程记录） | {fmt(e1['peak_gpu_gib'], 3)} GiB | {fmt(e6['peak_gpu_gib'], 3)} GiB |")
    lines.append(f"| `best.pt` | {e1['model_size']:,} 字节；SHA-256 `{e1['model_sha']}` | {e6['model_size']:,} 字节；SHA-256 `{e6['model_sha']}` |")
    lines.append("")

    lines.append("## 2. 主结果：检测 mAP 与计数误差")
    lines.append("")
    lines.append("### 2.1 检测指标（Ultralytics 验证器默认协议）")
    lines.append("")
    lines.append("| split | 模型 | Precision | Recall | mAP@0.5 | mAP@0.5:0.95 |")
    lines.append("|---|---|---:|---:|---:|---:|")
    for split, key in (("val", "det_val"), ("test", "det_test")):
        for m in (e1, e6):
            d = m[key]["metrics"]
            lines.append(
                f"| {split} | {m['name']}（{m['display_model']}） | {fmt(d['precision_B'])} | {fmt(d['recall_B'])} | {fmt(d['mAP50_B'])} | {fmt(d['mAP50_95_B'])} |"
            )
    lines.append("")
    lines.append("### 2.2 计数指标（固定工作点 conf=0.25 / iou=0.6）")
    lines.append("")
    lines.append("| split | 模型 | n 图 | GT 框 | 预测框 | MAE（穗/图） | RMSE（穗/图） | 平均相对误差 | 平均有符号误差（pred−gt） | 逐图 R² |")
    lines.append("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|")
    for split in ("val", "test"):
        for m in (e1, e6):
            o = m["extra"]["overall"][split]
            s = m["count"]["splits"][split]
            lines.append(
                f"| {split} | {m['name']}（{m['display_model']}） | {o['n']} | {s['gt_boxes_total']:,} | {s['pred_boxes_total']:,} | {fmt(o['mae_per_image'], 3)} | {fmt(o['rmse_per_image'], 3)} | {fmt(o['mean_relative_error_percent'], 3)}% | {fmt(o['mean_signed_error_pred_minus_gt'], 3)} | {fmt(s['r2_per_image_linear_gt_on_pred'], 4)} |"
            )
    lines.append("")
    lines.append("> 口径说明：误差 `error = pred_count − gt_count`；MAE/RMSE 为逐图误差的均值/均方根（穗/图）；平均相对误差为 `100 × mean(|error| / max(gt_count,1))`；平均有符号误差为 `mean(pred−gt)`（负值表示少计）；逐图 R² 为以预测值为自变量、真实值为因变量的线性回归 R²。test 仅报告，不参与调参。")
    lines.append("")

    lines.append("## 3. 不同密度分档的计数误差（按真实穗数 gt_count 分档）")
    lines.append("")
    lines.append("合并报告档：`0-20 / 21-40 / 41-60 / >60`；其中 val 的原始 `61-80` 档 n=15<20，与 `>80` 合并为 `>60`，原始 5 档保留在各自 `metrics-extra.json` 的 `raw_bins`（两模型共用同一合并规则，保证可比）。")
    lines.append("")
    for split in ("val", "test"):
        lines.append(f"### {split}")
        lines.append("")
        lines.append("| 模型 | 档（穗/图） | n 图 | MAE（穗/图） | RMSE（穗/图） | 平均相对误差 | 平均有符号误差（pred−gt） |")
        lines.append("|---|---|---:|---:|---:|---:|---:|")
        for m in (e1, e6):
            for block in m["extra"]["merged_bins"][split]:
                lines.append(
                    f"| {m['name']}（{m['display_model']}） | {block['bin']} | {block['n']} | {fmt(block['mae_per_image'], 3)} | {fmt(block['rmse_per_image'], 3)} | {fmt(block['mean_relative_error_percent'], 3)}% | {fmt(block['mean_signed_error_pred_minus_gt'], 3)} |"
                )
        lines.append("")

    lines.append("## 4. 训练末验证器指标（trainer_metrics，仅 val）")
    lines.append("")
    lines.append("| 模型 | Precision | Recall | mAP@0.5 | mAP@0.5:0.95 |")
    lines.append("|---|---:|---:|---:|---:|")
    for m in (e1, e6):
        t = m["trainer_metrics"]
        lines.append(
            f"| {m['name']}（{m['display_model']}） | {fmt(t['metrics/precision(B)'])} | {fmt(t['metrics/recall(B)'])} | {fmt(t['metrics/mAP50(B)'])} | {fmt(t['metrics/mAP50-95(B)'])} |"
        )
    lines.append("")
    lines.append("> `trainer_metrics` 为训练结束时 Ultralytics 在 val 上的验证器输出；`detection-val-metrics.json` 为对 `best.pt` 独立重跑的验证器结果，两者分列，不混用。")
    lines.append("")

    lines.append("## 5. 一致性与边界")
    lines.append("")
    lines.append("- 一致性校验通过：两组训练参数一致；数据计数与预期一致（6,512 图 / 275,371 框）；计数评估协议与检测验证器协议一致；`best.pt` SHA-256 在 `count-metrics.json`、`detection-val/test-metrics.json`、`run-finish.json` 中一致；`metrics-extra.json` 由各自 `per-image-counts.csv` 重算并与 `count-metrics.json` 的 n/MAE/有符号误差/相对误差交叉核对通过。")
    lines.append("- 分档加权 MAE/RMSE 回加与整体一致（`compute_metrics_extra.py` 内置断言）。")
    lines.append("- 局限：仅 seed=42 单次训练、固定 120 轮预算（不声明收敛），未做多次重复或显著性检验；两模型指标互有高低，本表只做同协议横向呈现，不据此作显著性结论。")
    lines.append("- 数据为未清洗 v1（`gwhd2021@2366b6be2328`）；未将自采数据并入，未切换 v2。")
    lines.append("- 证据文件（相对仓库路径）：`experiments/E1-main-120/metrics-extra.json`、`bin-error-by-density.svg`；`experiments/E6-compare/metrics-extra.json`、`bin-error-by-density.svg`、`comparison.md`、`comparison.csv`；原始结果目录见 `wheat-data/gpu120-results/`（不入库）。")
    lines.append("")
    lines.append("## 6. 证据哈希")
    lines.append("")
    lines.append("| 文件 | 模型 | SHA-256 |")
    lines.append("|---|---|---|")
    for m in (e1, e6):
        lines.append(f"| `per-image-counts.csv` | {m['name']} | `{m['source_csv_sha']}` |")
    lines.append(f"| `metrics-extra.json` | E1-main-120 | `{e1['extra_sha']}` |")
    lines.append(f"| `metrics-extra.json` | E6-compare | `{e6['extra_sha']}` |")
    lines.append(f"| `comparison.csv` | 两模型 | `{sha256(csv_path)}` |")
    lines.append("")

    out_md.write_text("\n".join(lines), encoding="utf-8", newline="\n")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--e1-dir", type=Path, required=True, help="Extracted E1-main-120 result directory")
    parser.add_argument("--e6-dir", type=Path, required=True, help="Extracted E6-compare result directory")
    parser.add_argument("--e1-extra", type=Path, default=None, help="metrics-extra.json for E1 (default: <e1-dir>/metrics-extra.json)")
    parser.add_argument("--e6-extra", type=Path, default=None, help="metrics-extra.json for E6 (default: <e6-dir>/metrics-extra.json)")
    parser.add_argument("--out-dir", type=Path, default=Path("experiments/E6-compare"))
    args = parser.parse_args()

    e1_extra = args.e1_extra or (args.e1_dir / "metrics-extra.json")
    e6_extra = args.e6_extra or (args.e6_dir / "metrics-extra.json")
    e1 = load_model_result("E1-main-120", args.e1_dir, e1_extra)
    e6 = load_model_result("E6-compare", args.e6_dir, e6_extra)

    require(e1["gpu"] == e6["gpu"], "GPU profile differs between runs")
    require(e1["torch"] == e6["torch"] and e1["ultralytics"] == e6["ultralytics"], "software versions differ")
    require(e1["count"]["training"]["request"]["training_args"] == e6["count"]["training"]["request"]["training_args"],
            "training_args differ between E1 and E6")
    for split in ("val", "test"):
        require(e1["count"]["evaluation"]["gt_max_count_val_test"] == e6["count"]["evaluation"]["gt_max_count_val_test"],
                "gt_max_count differs")
    require(e1["extra"]["merged_bins"]["bins"] == e6["extra"]["merged_bins"]["bins"], "merged bins differ")

    rows = build_rows(e1, e6)
    out_dir: Path = args.out_dir
    csv_path = out_dir / "comparison.csv"
    md_path = out_dir / "comparison.md"
    write_csv(rows, csv_path)
    write_markdown(e1, e6, rows, md_path, csv_path)
    print(f"WROTE {md_path} and {csv_path} ({len(rows)} metric rows)")
    print("OVERALL", json.dumps({
        "E1-main-120": {s: e1["extra"]["overall"][s] for s in ("val", "test")},
        "E6-compare": {s: e6["extra"]["overall"][s] for s in ("val", "test")},
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
