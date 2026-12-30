"""C1 苗期叶尖计数原型：绿色骨架端点候选 + TinyCNN 32x32 叶尖分类器。

口径：输出为“叶尖数（个）”，不是基本苗株数；模型仅在 LeafTip-RN 公开测试集的
16 张小样本（12 训练 / 4 验证）上做流程验证，权重不入库，不代表大样本泛化精度。

推理流程：
1. 绿色指数 ExG 阈值分割幼苗 → 形态学去噪 → 细化骨架 → 取骨架端点（8 邻域度 <= 1）
2. 过滤极短碎片（骨架连通域 >= 12 px 且绿色掩膜连通域 >= 20 px）
3. 以每个端点为中心取 32x32 RGB 图像块，TinyCNN 输出“是否为叶尖”的概率
4. 概率阈值筛选 + 14 px 半径空间 NMS（同一叶尖只保留最高分候选）
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from .detector import Detection, DetectionResult

PATCH_SIZE = 32
HALF_PATCH = PATCH_SIZE // 2
DEFAULT_THRESHOLD = 0.8
DEFAULT_NMS_RADIUS = 14.0


def _skeletonize(mask: np.ndarray) -> np.ndarray:
    """OpenCV 形态学细化：提取二值掩膜的单像素骨架。"""
    skel = np.zeros(mask.shape, np.uint8)
    element = cv2.getStructuringElement(cv2.MORPH_CROSS, (3, 3))
    temp = (mask > 0).astype(np.uint8) * 255
    while True:
        eroded = cv2.erode(temp, element)
        opened = cv2.dilate(eroded, element)
        skel = cv2.bitwise_or(skel, cv2.subtract(temp, opened))
        temp = eroded
        if cv2.countNonZero(temp) == 0:
            break
    return skel > 0


def leaf_tip_candidates(bgr: np.ndarray) -> np.ndarray:
    """返回绿色骨架端点候选坐标 (N, 2) int32，列顺序为 [x, y]。"""
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    exg = cv2.GaussianBlur(2 * g - r - b, (3, 3), 0)
    mask = (exg > 0.03).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    skel = _skeletonize(mask)
    nb = cv2.filter2D(
        skel.astype(np.float32), -1, np.ones((3, 3), np.float32), borderType=cv2.BORDER_CONSTANT
    ) - skel.astype(np.float32)
    ys, xs = np.nonzero(skel & (nb <= 1))
    if len(xs) == 0:
        return np.zeros((0, 2), dtype=np.int32)
    _, skel_lbl, skel_stats, _ = cv2.connectedComponentsWithStats(skel.astype(np.uint8), connectivity=8)
    _, mask_lbl, mask_stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    comp_size = skel_stats[skel_lbl[ys, xs], cv2.CC_STAT_AREA]
    mask_comp_size = mask_stats[mask_lbl[ys, xs], cv2.CC_STAT_AREA]
    keep = (comp_size >= 12) & (mask_comp_size >= 20)
    return np.stack([xs[keep], ys[keep]], axis=1).astype(np.int32)


def _extract_patches(bgr: np.ndarray, points: np.ndarray) -> np.ndarray:
    """以点为中心取 32x32 RGB 图像块，边缘复制填充。返回 (N, 32, 32, 3) uint8。"""
    pad = cv2.copyMakeBorder(bgr, HALF_PATCH, HALF_PATCH, HALF_PATCH, HALF_PATCH, cv2.BORDER_REPLICATE)
    patches = np.empty((len(points), PATCH_SIZE, PATCH_SIZE, 3), dtype=np.uint8)
    for i, (x, y) in enumerate(points):
        patches[i] = pad[int(y):int(y) + PATCH_SIZE, int(x):int(x) + PATCH_SIZE][:, :, ::-1]  # BGR -> RGB
    return patches


def _nms(points: np.ndarray, scores: np.ndarray, radius: float) -> list[tuple[np.ndarray, float]]:
    order = np.argsort(-scores)
    chosen: list[tuple[np.ndarray, float]] = []
    r2 = radius * radius
    for idx in order:
        p = points[idx]
        if all((p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 > r2 for c, _ in chosen):
            chosen.append((p, float(scores[idx])))
    return chosen


def _build_model() -> Any:
    import torch.nn as nn

    class TinyCNN(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.net = nn.Sequential(
                nn.Conv2d(3, 16, 3, padding=1), nn.BatchNorm2d(16), nn.ReLU(), nn.MaxPool2d(2),
                nn.Conv2d(16, 32, 3, padding=1), nn.BatchNorm2d(32), nn.ReLU(), nn.MaxPool2d(2),
                nn.Conv2d(32, 32, 3, padding=1), nn.BatchNorm2d(32), nn.ReLU(),
                nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Linear(32, 1),
            )

        def forward(self, x: Any) -> Any:
            return self.net(x).squeeze(1)

    return TinyCNN()


class LeafTipDetector:
    """骨架端点候选 + TinyCNN 叶尖分类器（CPU 推理）。"""

    def __init__(
        self,
        model_path: str | Path,
        *,
        conf: float = DEFAULT_THRESHOLD,
        nms_radius: float = DEFAULT_NMS_RADIUS,
        meta_path: str | Path | None = None,
    ) -> None:
        if not (0.0 < conf <= 1.0):
            raise ValueError("conf 应在 (0, 1] 内")
        self.model_path = Path(model_path)
        self.meta_path = Path(meta_path) if meta_path else self.model_path.with_name("leaftip_model.json")
        self.conf = float(conf)
        self.nms_radius = float(nms_radius)
        self._model: Any = None
        self.last_candidates_evaluated = 0

    @property
    def model(self) -> Any:
        if self._model is None:
            if not self.model_path.exists():
                raise FileNotFoundError(f"未找到 C1 叶尖模型权重：{self.model_path}")
            import torch

            torch.set_num_threads(min(4, max(1, (torch.get_num_threads() or 4))))
            model = _build_model()
            state = torch.load(str(self.model_path), map_location="cpu", weights_only=True)
            model.load_state_dict(state)
            model.eval()
            self._model = model
        return self._model

    def metadata(self) -> dict[str, Any]:
        if self.meta_path.exists():
            try:
                return json.loads(self.meta_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return {}
        return {}

    def predict(self, bgr: np.ndarray, *, conf: float | None = None) -> DetectionResult:
        import torch

        threshold = self.conf if conf is None else float(conf)
        pts = leaf_tip_candidates(bgr)
        self.last_candidates_evaluated = int(len(pts))
        if len(pts) == 0:
            return DetectionResult(model_path=str(self.model_path), detections=())
        patches = _extract_patches(bgr, pts).astype(np.float32) / 255.0
        x = torch.from_numpy(np.ascontiguousarray(patches.transpose(0, 3, 1, 2)))
        with torch.no_grad():
            probs = torch.sigmoid(self.model(x)).numpy()
        keep = probs >= threshold
        if not np.any(keep):
            return DetectionResult(model_path=str(self.model_path), detections=())
        chosen = _nms(pts[keep], probs[keep], self.nms_radius)
        detections = tuple(
            Detection(
                bbox_xyxy=(
                    float(max(0.0, p[0] - HALF_PATCH)),
                    float(max(0.0, p[1] - HALF_PATCH)),
                    float(min(bgr.shape[1] - 1.0, p[0] + HALF_PATCH)),
                    float(min(bgr.shape[0] - 1.0, p[1] + HALF_PATCH)),
                ),
                confidence=score,
                class_id=0,
            )
            for p, score in chosen
        )
        return DetectionResult(model_path=str(self.model_path), detections=detections)
