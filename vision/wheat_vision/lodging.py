"""E5 倒伏评估原型：4×1 网格切分 + YOLOv8n-cls 图像块分类。

方法（与 vision/scripts/train_lodging_cls.py 一致）：
- 整图按 4 列 × 1 行等分切块（Zenodo 3952422 数据图像约 1544×371，块约 386×371）；
- 每个图块用 YOLOv8n-cls 分类（未倒伏 / 轻度 / 中度 / 重度），取四块平均概率得到图像级概率；
- level = argmax 四类；lodgingRate = 若 level=未倒伏则 0，否则在非未倒伏类上归一化概率 ×
  训练集各类 Area 均值加权（类别-面积经验映射，属于等级映射估算，不是像素级倒伏面积测量）。

边界：公开数据集 300/1248 张分层抽样、图像级 Grade 弱标注；图块继承图像标签，无图块级真值；
仅扩展模块原型，不替代保险公司现场查勘结论。模型权重与数据不入库。
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np

CLASS_KEYS = ("none", "light", "moderate", "heavy")
CLASS_LABELS_CN = ("未倒伏", "轻度", "中度", "重度")
KEY_TO_CN = dict(zip(CLASS_KEYS, CLASS_LABELS_CN))
DEFAULT_GRID_ROWS = 1
DEFAULT_GRID_COLS = 4
DEFAULT_IMGSZ = 224
DEFAULT_CLASS_MEAN_AREA = {"none": 0.0, "light": 57.25, "moderate": 80.47, "heavy": 94.52}


@dataclass(frozen=True)
class LodgingTilePrediction:
    tile_index: int
    row: int
    col: int
    bbox: tuple[float, float, float, float]
    predicted_class: str  # 中文等级：未倒伏 / 轻度 / 中度 / 重度
    confidence: float
    probabilities: dict[str, float]  # 中文等级 -> 概率


@dataclass(frozen=True)
class LodgingResult:
    level: str
    lodging_rate: float
    confidence: float
    probabilities: dict[str, float]
    tiles: tuple[LodgingTilePrediction, ...]


class LodgingClassifier:
    """YOLOv8n-cls 网格分类器（CPU 延迟加载）。"""

    def __init__(self, model_path: str | Path, *, meta_path: str | Path | None = None) -> None:
        self.model_path = Path(model_path)
        self.meta_path = Path(meta_path) if meta_path else self.model_path.with_name("lodging_model.json")
        self._model: Any = None
        self._meta: dict[str, Any] | None = None
        self._names: dict[int, str] = {}

    def metadata(self) -> dict[str, Any]:
        if self._meta is None:
            meta: dict[str, Any] = {}
            if self.meta_path.exists():
                try:
                    meta = json.loads(self.meta_path.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    meta = {}
            self._meta = meta
        return self._meta

    @property
    def model(self) -> Any:
        if self._model is None:
            if not self.model_path.exists():
                raise FileNotFoundError(f"未找到 E5 倒伏模型权重：{self.model_path}")
            from ultralytics import YOLO

            model = YOLO(str(self.model_path))
            self._names = {int(k): str(v).lower() for k, v in model.names.items()}
            missing = [key for key in CLASS_KEYS if key not in self._names.values()]
            if missing:
                raise RuntimeError(f"倒伏模型类别名不符合预期（缺少 {missing}），实际为 {list(self._names.values())}")
            self._model = model
        return self._model

    def predict(self, bgr: np.ndarray) -> LodgingResult:
        meta = self.metadata()
        rows = int(meta.get("grid_rows", DEFAULT_GRID_ROWS))
        cols = int(meta.get("grid_cols", DEFAULT_GRID_COLS))
        imgsz = int(meta.get("imgsz", DEFAULT_IMGSZ))
        mean_area = {k: float(v) for k, v in (meta.get("class_mean_area") or DEFAULT_CLASS_MEAN_AREA).items()}
        h, w = bgr.shape[:2]
        tiles: list[np.ndarray] = []
        boxes: list[tuple[int, int, int, int]] = []
        for r in range(rows):
            for c in range(cols):
                x1 = round(c * w / cols)
                x2 = round((c + 1) * w / cols)
                y1 = round(r * h / rows)
                y2 = round((r + 1) * h / rows)
                tiles.append(bgr[y1:y2, x1:x2])
                boxes.append((x1, y1, x2, y2))

        results = self.model.predict(tiles, imgsz=imgsz, device="cpu", verbose=False)
        key_to_idx = {v: k for k, v in self._names.items()}
        tile_probs: list[np.ndarray] = []
        for res in results:
            data = res.probs.data.cpu().numpy().astype(float)
            probs = np.array([data[key_to_idx[key]] for key in CLASS_KEYS], dtype=float)
            # 数值归一化（防止浮点舍入导致和不为 1）
            total = float(probs.sum())
            if total > 0:
                probs = probs / total
            tile_probs.append(probs)

        stack = np.stack(tile_probs, axis=0)  # (n_tiles, 4)
        mean_probs = stack.mean(axis=0)
        mean_probs = mean_probs / float(mean_probs.sum()) if mean_probs.sum() > 0 else mean_probs
        pred_idx = int(np.argmax(mean_probs))
        pred_key = CLASS_KEYS[pred_idx]
        level = KEY_TO_CN[pred_key]
        if pred_key == "none":
            lodging_rate = 0.0
        else:
            denom = float(sum(mean_probs[CLASS_KEYS.index(k)] for k in ("light", "moderate", "heavy")))
            lodging_rate = (
                sum(mean_probs[CLASS_KEYS.index(k)] * mean_area.get(k, 0.0) for k in ("light", "moderate", "heavy")) / denom
                if denom > 0
                else 0.0
            )
        lodging_rate = round(max(0.0, min(100.0, float(lodging_rate))), 2)

        tile_preds: list[LodgingTilePrediction] = []
        for i, (probs, box) in enumerate(zip(tile_probs, boxes)):
            idx = int(np.argmax(probs))
            tile_preds.append(
                LodgingTilePrediction(
                    tile_index=i,
                    row=i // cols,
                    col=i % cols,
                    bbox=(float(box[0]), float(box[1]), float(box[2]), float(box[3])),
                    predicted_class=KEY_TO_CN[CLASS_KEYS[idx]],
                    confidence=round(float(probs[idx]), 4),
                    probabilities={KEY_TO_CN[CLASS_KEYS[j]]: round(float(probs[j]), 4) for j in range(len(CLASS_KEYS))},
                )
            )

        return LodgingResult(
            level=level,
            lodging_rate=lodging_rate,
            confidence=round(float(np.max(mean_probs)), 4),
            probabilities={KEY_TO_CN[CLASS_KEYS[j]]: round(float(mean_probs[j]), 4) for j in range(len(CLASS_KEYS))},
            tiles=tuple(tile_preds),
        )
