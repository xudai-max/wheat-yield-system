"""YOLOv8 推理封装测试（不依赖 ultralytics 真正安装）。"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wheat_vision.detector import Detection, DetectionResult, SpikeDetector  # noqa: E402


class DetectorTests(unittest.TestCase):
    def test_invalid_thresholds_raise(self):
        with self.assertRaises(ValueError):
            SpikeDetector(conf=0.0)
        with self.assertRaises(ValueError):
            SpikeDetector(iou=1.5)

    def test_model_is_lazy_loaded(self):
        # 仅构造检测器不应触发模型加载
        detector = SpikeDetector(model_path="weights/not_exists.pt")
        self.assertIsNone(detector._model)
        # 真正访问时才报错：未安装 ultralytics -> RuntimeError；已安装但权重不存在 -> FileNotFoundError
        with self.assertRaises((RuntimeError, FileNotFoundError)):
            _ = detector.model

    def test_detection_result_helpers(self):
        detections = (
            Detection(bbox_xyxy=(0.0, 0.0, 10.0, 10.0), confidence=0.8, class_id=0),
            Detection(bbox_xyxy=(5.0, 5.0, 20.0, 20.0), confidence=0.6, class_id=0),
        )
        result = DetectionResult(model_path="weights/demo.pt", detections=detections)
        self.assertEqual(result.count, 2)
        self.assertAlmostEqual(result.mean_confidence(), 0.7)
        empty = DetectionResult(model_path="weights/demo.pt", detections=())
        self.assertEqual(empty.count, 0)
        self.assertEqual(empty.mean_confidence(), 0.0)


if __name__ == "__main__":
    unittest.main()