"""E5 倒伏评估原型训练与评估脚本：YOLOv8n-cls 网格（4×1）弱标注分类。

流程：
1. 用 yolov8n-cls.pt（ImageNet 预训练）在 208 张训练图的 832 个 4×1 网格图块上微调；
   val 46 张图 / 184 块；test 46 张图 / 184 块（均按图像 Plot_ID 分层划分，无图间泄漏）。
2. 推理：整图切成 4×1 网格，每块分类概率取平均 → 图像级四类概率；
   - level = argmax 四类（未倒伏 / 轻度 / 中度 / 重度）
   - lodgingRate = 若 level=未倒伏则 0，否则在非“未倒伏”类上归一化概率 × 训练集各类 Area 均值加权
     （类别-面积经验映射；属于等级映射估算，不是像素级倒伏面积测量）
3. 在 val / test 上输出：四分类准确率、macro-F1、Cohen's Kappa、混淆矩阵、倒伏率 MAE/RMSE。

口径声明：标签为图像级 Grade（None/Light/Moderate/Heavy）弱标注，图块继承图像标签，无图块级真值；
300 张为全量 1248 张的分层抽样子集（受下载带宽限制），仅课程原型验证，不代表全量数据泛化精度。
"""
from __future__ import annotations

import hashlib
import json
import shutil
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd

BASE = Path(r"D:\datasets\wheat\lodging_e5")
TILES_DIR = BASE / "dataset" / "tiles"
MANIFEST_TILES = BASE / "dataset" / "tiles_manifest.csv"
PRETRAINED = r"D:\datasets\wheat\weights\yolov8n-cls.pt"
RUN_DIR = BASE / "experiments" / "runs"
RUN_NAME = "yolov8n_lodging_e5"
STABLE_WEIGHTS = BASE / "lodging_yolov8n_cls.pt"
META_PATH = BASE / "lodging_model.json"
METRICS_PATH = BASE / "lodging_metrics.json"

CLASS_TO_CN = {"none": "未倒伏", "light": "轻度", "moderate": "中度", "heavy": "重度"}
CN_ORDER = ["未倒伏", "轻度", "中度", "重度"]
GRID_COLS = 4
GRID_ROWS = 1
IMGSZ = 224


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def train() -> Path:
    from ultralytics import YOLO

    model = YOLO(PRETRAINED)
    t0 = time.time()
    model.train(
        data=str(TILES_DIR),
        epochs=12,
        imgsz=IMGSZ,
        batch=32,
        device="cpu",
        workers=0,
        project=str(RUN_DIR),
        name=RUN_NAME,
        exist_ok=True,
        seed=42,
        patience=6,
        optimizer="AdamW",
        lr0=0.001,
        cos_lr=True,
        verbose=True,
        plots=True,
    )
    print(f"train finished in {time.time() - t0:.0f}s", flush=True)
    best = RUN_DIR / RUN_NAME / "weights" / "best.pt"
    if not best.exists():
        best = RUN_DIR / RUN_NAME / "weights" / "last.pt"
    return best


def kappa(y_true: list[int], y_pred: list[int], n: int) -> float:
    mat = np.zeros((n, n), dtype=np.float64)
    for t, p in zip(y_true, y_pred):
        mat[t, p] += 1
    total = mat.sum()
    if total == 0:
        return 0.0
    po = np.trace(mat) / total
    pe = float((mat.sum(axis=0) * mat.sum(axis=1)).sum() / (total * total))
    return (po - pe) / (1 - pe) if abs(1 - pe) > 1e-12 else 0.0


def evaluate(best: Path, tiles: pd.DataFrame, train_areas: dict[str, float]) -> tuple[dict, pd.DataFrame]:
    from ultralytics import YOLO

    model = YOLO(str(best))
    names = {int(k): str(v).lower() for k, v in model.names.items()}
    print("model names:", names, flush=True)
    rows = []
    for _, item in tiles.iterrows():
        res = model.predict(str(item["path"]), imgsz=IMGSZ, device="cpu", verbose=False)[0]
        probs = res.probs.data.cpu().numpy().astype(float)
        rows.append(
            {
                "plot_id": int(item["plot_id"]),
                "split": str(item["split"]),
                "grade": str(item["grade"]),
                "area": float(item["area"]),
                "tile_index": int(item["tile_index"]),
                "row": int(item["row"]),
                "col": int(item["col"]),
                "x1": int(item["x1"]), "y1": int(item["y1"]), "x2": int(item["x2"]), "y2": int(item["y2"]),
                **{f"p_{names[i]}": float(probs[i]) for i in range(len(names))},
            }
        )
    tile_df = pd.DataFrame(rows)
    agg_cols = [f"p_{c}" for c in ["none", "light", "moderate", "heavy"]]
    plot_df = (
        tile_df.groupby(["plot_id", "split", "grade", "area"], as_index=False)[agg_cols]
        .mean()
    )
    # 预测类别
    def predict_row(r: pd.Series) -> tuple[str, float]:
        prob = {c: float(r[f"p_{c}"]) for c in ["none", "light", "moderate", "heavy"]}
        pred_cls = max(prob, key=prob.get)
        pred_cn = CLASS_TO_CN[pred_cls]
        if pred_cls == "none":
            rate = 0.0
        else:
            denom = sum(prob[c] for c in ["light", "moderate", "heavy"])
            rate = sum(prob[c] * train_areas[c] for c in ["light", "moderate", "heavy"]) / denom if denom > 0 else 0.0
        return pred_cn, round(rate, 2)

    preds = plot_df.apply(predict_row, axis=1, result_type="expand")
    plot_df["pred_level"] = preds[0]
    plot_df["pred_rate"] = preds[1]
    plot_df["true_cn"] = plot_df["grade"].map(lambda g: CLASS_TO_CN[str(g).lower()])
    plot_df["area"] = plot_df["area"].fillna(0.0).astype(float)
    plot_df.to_csv(BASE / "lodging_test_predictions.csv", index=False, encoding="utf-8")

    metrics = {}
    for split in ["val", "test"]:
        sub = plot_df[plot_df["split"] == split]
        y_true = [CN_ORDER.index(v) for v in sub["true_cn"]]
        y_pred = [CN_ORDER.index(v) for v in sub["pred_level"]]
        cm = np.zeros((4, 4), dtype=int)
        for t, p in zip(y_true, y_pred):
            cm[t, p] += 1
        per_class = {}
        for i, cn in enumerate(CN_ORDER):
            tp = cm[i, i]
            fp = cm[:, i].sum() - tp
            fn = cm[i, :].sum() - tp
            prec = tp / (tp + fp) if tp + fp else 0.0
            rec = tp / (tp + fn) if tp + fn else 0.0
            f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
            per_class[cn] = {"precision": round(float(prec), 4), "recall": round(float(rec), 4), "f1": round(float(f1), 4), "support": int(cm[i, :].sum())}
        acc = float(sum(t == p for t, p in zip(y_true, y_pred)) / len(sub)) if len(sub) else 0.0
        macro_f1 = float(np.mean([v["f1"] for v in per_class.values()])) if per_class else 0.0
        k = kappa(y_true, y_pred, 4)
        err = sub["pred_rate"].astype(float) - sub["area"].astype(float)
        mae = float(np.abs(err).mean())
        rmse = float(np.sqrt((err ** 2).mean()))
        metrics[split] = {
            "n_images": int(len(sub)),
            "accuracy": round(acc, 4),
            "macro_f1": round(macro_f1, 4),
            "cohen_kappa": round(float(k), 4),
            "confusion_matrix": cm.tolist(),
            "confusion_matrix_labels": CN_ORDER,
            "per_class": per_class,
            "lodging_rate_mae": round(mae, 2),
            "lodging_rate_rmse": round(rmse, 2),
            "pred_rate_mean": round(float(sub["pred_rate"].mean()), 2),
            "true_area_mean": round(float(sub["area"].mean()), 2),
        }
        print(split, json.dumps(metrics[split], ensure_ascii=False, indent=2), flush=True)
    # 图块级（弱标签）准确率仅作参考
    tile_acc = {}
    for split in ["val", "test"]:
        sub = tiles[tiles["split"] == split].reset_index(drop=True)
        m = tile_df[tile_df["split"] == split].reset_index(drop=True)
        tile_acc[split] = float((sub["grade"].str.lower() == m[agg_cols].idxmax(axis=1).str.replace("p_", "", regex=False)).mean())
    metrics["tile_level_weak_label_accuracy"] = {k: round(v, 4) for k, v in tile_acc.items()}
    return metrics, plot_df


def main() -> None:
    tiles = pd.read_csv(MANIFEST_TILES)
    # pandas 默认把 "None" 读成 NaN，评估前恢复为四类之一
    tiles["grade"] = tiles["grade"].fillna("None").astype(str).replace({"nan": "None", "": "None"})
    train_rows = tiles[tiles["split"] == "train"]
    train_areas = {"none": 0.0}
    for cls in ["light", "moderate", "heavy"]:
        vals = train_rows[train_rows["grade"].str.lower() == cls]["area"].astype(float)
        train_areas[cls] = round(float(vals.mean()), 2) if len(vals) else 0.0
    print("train class mean areas:", train_areas, flush=True)

    if "--eval-only" in sys.argv and STABLE_WEIGHTS.exists():
        print("eval-only: reuse", STABLE_WEIGHTS, flush=True)
        best = STABLE_WEIGHTS
    else:
        best = train()
        shutil.copy2(best, STABLE_WEIGHTS)
    metrics, plot_df = evaluate(best, tiles, train_areas)
    summary = {
        "experiment": "E5",
        "model_version": "yolov8n-cls-lodging-grid4x1-e12",
        "method": "4×1 网格切分 + YOLOv8n-cls 图像块分类（图像级弱标注）",
        "classes": CLASS_TO_CN,
        "class_order": CN_ORDER,
        "grid": {"rows": GRID_ROWS, "cols": GRID_COLS, "imgsz": IMGSZ},
        "class_mean_area_train": train_areas,
        "dataset": {
            "source": "Zenodo 3952422 (DOI 10.5281/zenodo.3952422), CC BY 4.0",
            "subset_images": int(plot_df.shape[0]),
            "subset_note": "全量 1248 张（528 未倒伏 / 40 轻度 / 213 中度 / 467 重度）的分层抽样子集 300 张：None 90 / Light 40 / Moderate 85 / Heavy 85；受 Zenodo 下载带宽限制未下全量",
            "split": plot_df.groupby("split").size().to_dict(),
            "split_unit": "按 Plot_ID 分层，图像之间无重叠、无泄漏；无图块级真值",
        },
        "metrics": metrics,
        "weights": {
            "path": str(STABLE_WEIGHTS),
            "size_bytes": STABLE_WEIGHTS.stat().st_size,
            "sha256": sha256_file(STABLE_WEIGHTS),
            "pretrained": PRETRAINED,
        },
    }
    METRICS_PATH.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    meta = {
        "model_version": summary["model_version"],
        "classes": ["none", "light", "moderate", "heavy"],
        "class_labels_cn": CN_ORDER,
        "grid_rows": GRID_ROWS,
        "grid_cols": GRID_COLS,
        "imgsz": IMGSZ,
        "class_mean_area": train_areas,
        "val_metrics": {
            "accuracy": metrics["val"]["accuracy"],
            "macro_f1": metrics["val"]["macro_f1"],
            "cohen_kappa": metrics["val"]["cohen_kappa"],
            "lodging_rate_mae": metrics["val"]["lodging_rate_mae"],
        },
        "test_metrics": {
            "accuracy": metrics["test"]["accuracy"],
            "macro_f1": metrics["test"]["macro_f1"],
            "cohen_kappa": metrics["test"]["cohen_kappa"],
            "lodging_rate_mae": metrics["test"]["lodging_rate_mae"],
        },
        "note": "图像级弱标注小样本原型（300/1248 张分层抽样）；lodgingRate 为类别经验面积映射估算，不是像素级倒伏面积测量；不替代保险查勘结论",
    }
    META_PATH.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print("saved", META_PATH, METRICS_PATH, flush=True)


if __name__ == "__main__":
    main()
