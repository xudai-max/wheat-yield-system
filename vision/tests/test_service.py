"""视觉服务 HTTP 接口测试（fastapi / httpx 未安装时自动跳过）。

覆盖：/health、/api/v1/model 权重元信息、/api/v1/calibrate 正常与退化角点、
/api/v1/detect 拒绝非图片输入。真正加载 YOLO 权重的端到端 /detect 验证在
实验记录/交付说明中单独执行，不在单元测试里做 CPU 推理。
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

try:
    from fastapi.testclient import TestClient

    from wheat_vision.service import (
        DEFAULT_E1_WEIGHTS,
        DEFAULT_LODGING_WEIGHTS,
        DEFAULT_SEEDLING_WEIGHTS,
        EXPECTED_WEIGHTS_SHA256,
        app,
    )

    _IMPORT_ERROR: Exception | None = None
except Exception as exc:  # pragma: no cover - 缺少 fastapi/httpx 时跳过本文件
    TestClient = None  # type: ignore[assignment]
    DEFAULT_E1_WEIGHTS = None  # type: ignore[assignment]
    DEFAULT_SEEDLING_WEIGHTS = None  # type: ignore[assignment]
    DEFAULT_LODGING_WEIGHTS = None  # type: ignore[assignment]
    EXPECTED_WEIGHTS_SHA256 = ""
    _IMPORT_ERROR = exc


@unittest.skipIf(TestClient is None, f"fastapi / httpx 不可用，跳过服务接口测试：{_IMPORT_ERROR}")
class VisionServiceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def test_health(self) -> None:
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "ok")

    def test_calibrate_ok(self) -> None:
        res = self.client.post(
            "/api/v1/calibrate",
            json={
                "image_width": 1024,
                "image_height": 1024,
                "calibration_corners": [
                    [307.2, 358.4],
                    [634.88, 358.4],
                    [634.88, 716.8],
                    [307.2, 716.8],
                ],
            },
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertAlmostEqual(body["coverage_area_m2"], 0.5568, places=3)
        self.assertEqual(len(body["homography"]), 3)

    def test_calibrate_degenerate_returns_422(self) -> None:
        res = self.client.post(
            "/api/v1/calibrate",
            json={
                "image_width": 1024,
                "image_height": 1024,
                "calibration_corners": [[0, 0], [0, 0], [0, 0], [0, 0]],
            },
        )
        self.assertEqual(res.status_code, 422)
        self.assertIn("角点", res.json()["detail"])

    def test_detect_rejects_non_image(self) -> None:
        res = self.client.post(
            "/api/v1/detect",
            files={"file": ("fake.jpg", b"not an image", "image/jpeg")},
        )
        if DEFAULT_E1_WEIGHTS.exists():
            self.assertEqual(res.status_code, 400)
            self.assertIn("无法解码", res.json()["detail"])
        else:
            self.assertEqual(res.status_code, 503)

    def test_model_metadata(self) -> None:
        res = self.client.get("/api/v1/model")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["expected_sha256"], EXPECTED_WEIGHTS_SHA256)
        if DEFAULT_E1_WEIGHTS.exists():
            self.assertTrue(body["exists"])
            self.assertTrue(body["matches_expected"], "E1 best.pt SHA-256 与记录不一致")
            self.assertEqual(body["size_bytes"], 6516266)
            self.assertEqual(body["model_version"], "yolov8n-E1-main-120-gpu120")

    def test_seedling_model_metadata(self) -> None:
        res = self.client.get("/api/v1/seedling/model")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["count_basis"], "LEAF_TIP")
        self.assertFalse(body["is_basic_seedling_count"])
        self.assertIn("不等同于基本苗株数", body["scope_note"])
        self.assertEqual(body["exists"], DEFAULT_SEEDLING_WEIGHTS.exists())
        self.assertGreater(body["default_threshold"], 0.0)
        self.assertLessEqual(body["default_threshold"], 1.0)
        self.assertEqual(body["patch_size"], 32)

    def test_detect_seedling_rejects_non_image(self) -> None:
        if DEFAULT_SEEDLING_WEIGHTS.exists():
            res = self.client.post(
                "/api/v1/detect-seedling",
                files={"file": ("fake.jpg", b"not an image", "image/jpeg")},
            )
            self.assertEqual(res.status_code, 400)
            self.assertIn("无法解码", res.json()["detail"])
        else:
            res = self.client.post(
                "/api/v1/detect-seedling",
                files={"file": ("fake.jpg", b"not an image", "image/jpeg")},
            )
            self.assertEqual(res.status_code, 503)

    def test_lodging_model_metadata(self) -> None:
        res = self.client.get("/api/v1/lodging/model")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["grid_rows"], 1)
        self.assertEqual(body["grid_cols"], 4)
        self.assertEqual(body["classes"], ["未倒伏", "轻度", "中度", "重度"])
        self.assertIn("不替代保险公司现场查勘结论", body["scope_note"])
        self.assertIn("PDF 查勘报表导出尚未实现", body["scope_note"])
        self.assertEqual(body["exists"], DEFAULT_LODGING_WEIGHTS.exists())

    def test_detect_lodging_rejects_non_image(self) -> None:
        res = self.client.post(
            "/api/v1/detect-lodging",
            files={"file": ("fake.jpg", b"not an image", "image/jpeg")},
        )
        if DEFAULT_LODGING_WEIGHTS.exists():
            self.assertEqual(res.status_code, 400)
            self.assertIn("无法解码", res.json()["detail"])
        else:
            self.assertEqual(res.status_code, 503)


if __name__ == "__main__":
    unittest.main()
