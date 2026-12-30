"""YOLOv8 推理封装。

``ultralytics`` 采用延迟导入：未安装时不影响 calibration / yield_estimate 的导入与
单元测试，只有真正调用推理时才会提示安装依赖。
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class Detection:
    """单个检测框（像素坐标，xyxy 格式）。"""

    bbox_xyxy: tuple[float, float, float, float]
    confidence: float
    class_id: int


@dataclass(frozen=True)
class DetectionResult:
    """一张图像的检测结果。"""

    model_path: str
    detections: tuple[Detection, ...]

    @property
    def count(self) -> int:
        return len(self.detections)

    def mean_confidence(self) -> float:
        if not self.detections:
            return 0.0
        return sum(d.confidence for d in self.detections) / len(self.detections)


class SpikeDetector:
    """通用 YOLOv8 检测器封装：用于麦穗检测（E1）与 C1 苗期叶尖检测原型。

    参数
    ----
    model_path:
        训练得到的权重路径（如 ``weights/wheat_spike_yolov8n.pt``），权重不入库。
    conf / iou:
        置信度阈值与 NMS 的 IoU 阈值。
    device:
        ``"cpu"`` 或 ``"0"`` 等 ultralytics 设备标识，默认 CPU。
    """

    def __init__(
        self,
        model_path: str | Path = "weights/wheat_spike_yolov8n.pt",
        *,
        conf: float = 0.25,
        iou: float = 0.45,
        device: str = "cpu",
    ) -> None:
        if not (0.0 < conf <= 1.0):
            raise ValueError("conf 应在 (0, 1] 内")
        if not (0.0 < iou <= 1.0):
            raise ValueError("iou 应在 (0, 1] 内")
        self.model_path = Path(model_path)
        self.conf = conf
        self.iou = iou
        self.device = device
        self._model: Any | None = None

    @property
    def model(self) -> Any:
        """延迟加载 ultralytics 模型。"""
        if self._model is None:
            try:
                from ultralytics import YOLO
            except ImportError as exc:  # pragma: no cover - 依赖缺失时的提示
                raise RuntimeError(
                    "未安装 ultralytics，请先在 vision/ 目录执行：pip install -r requirements.txt"
                ) from exc
            if not self.model_path.exists():
                raise FileNotFoundError(f"未找到模型权重：{self.model_path}")
            self._model = YOLO(str(self.model_path))
        return self._model

    def predict(
        self,
        source: Any,
        *,
        imgsz: int | None = None,
        max_det: int | None = None,
    ) -> DetectionResult:
        """对单张图像执行检测，返回检测框列表。

        ``source`` 可以是图片路径（str / Path），也可以是 OpenCV 读入的 BGR ndarray。
        ``imgsz`` / ``max_det`` 不传时沿用 Ultralytics 默认；E1 计数工作点为
        ``imgsz=640``、``max_det=1000``（见 experiments/E1-cross-domain/README.md §5）。
        """
        predict_kwargs: dict[str, Any] = {
            "source": source,
            "conf": self.conf,
            "iou": self.iou,
            "device": self.device,
            "verbose": False,
        }
        if imgsz is not None:
            predict_kwargs["imgsz"] = int(imgsz)
        if max_det is not None:
            predict_kwargs["max_det"] = int(max_det)
        results = self.model.predict(**predict_kwargs)
        if not results:
            return DetectionResult(model_path=str(self.model_path), detections=())

        boxes = results[0].boxes
        if boxes is None or len(boxes) == 0:
            return DetectionResult(model_path=str(self.model_path), detections=())

        xyxy = boxes.xyxy.cpu().numpy()
        confidences = boxes.conf.cpu().numpy()
        class_ids = boxes.cls.cpu().numpy()
        detections = tuple(
            Detection(
                bbox_xyxy=(float(x1), float(y1), float(x2), float(y2)),
                confidence=float(score),
                class_id=int(class_id),
            )
            for (x1, y1, x2, y2), score, class_id in zip(xyxy, confidences, class_ids)
        )
        return DetectionResult(model_path=str(self.model_path), detections=detections)