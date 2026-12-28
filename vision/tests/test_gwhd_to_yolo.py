"""GWHD CSV -> YOLO 转换脚本测试。"""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

VISION_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(VISION_DIR))
sys.path.insert(0, str(VISION_DIR / "scripts"))

import gwhd_to_yolo  # noqa: E402

CSV_HEADER = "image_name,width,height,bbox_xmin,bbox_ymin,bbox_xmax,bbox_ymax,Source\n"


class ToYoloLineTests(unittest.TestCase):
    def test_center_box(self):
        self.assertEqual(
            gwhd_to_yolo.to_yolo_line((0, 0, 100, 50), 200, 100),
            "0 0.250000 0.250000 0.500000 0.500000",
        )

    def test_clips_to_image_bounds(self):
        # x 方向被裁成 0..100，y 方向被裁成 0..60
        self.assertEqual(
            gwhd_to_yolo.to_yolo_line((-10, -10, 110, 60), 100, 100),
            "0 0.500000 0.300000 1.000000 0.600000",
        )

    def test_degenerate_box_returns_none(self):
        self.assertIsNone(gwhd_to_yolo.to_yolo_line((10, 10, 10, 50), 100, 100))
        self.assertIsNone(gwhd_to_yolo.to_yolo_line((200, 10, 300, 50), 100, 100))

    def test_non_positive_size_raises(self):
        with self.assertRaises(ValueError):
            gwhd_to_yolo.to_yolo_line((0, 0, 10, 10), 0, 100)


class ConvertCsvTests(unittest.TestCase):
    def _make_dataset(self, root: Path) -> tuple[Path, Path]:
        images = root / "images"
        images.mkdir()
        names = [f"img_{i}.png" for i in range(6)]
        for name in names:
            (images / name).write_bytes(b"")
        csv_path = root / "GWHD_2021_train.csv"
        rows = [CSV_HEADER]
        for i, name in enumerate(names):
            rows.append(f"{name},200,100,0,0,100,50,SourceA\n")
            rows.append(f"{name},200,100,20,10,80,60,SourceA\n")
            if i == 0:
                rows.append(f"{name},200,100,50,50,50,80,SourceA\n")  # 退化框
        csv_path.write_text("".join(rows), encoding="utf-8")
        return csv_path, images

    def test_conversion_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_path, images = self._make_dataset(root)
            out = root / "yolo"
            stats = gwhd_to_yolo.convert_csv(csv_path, out, images, val_ratio=0.34, seed=7)

            self.assertEqual(stats["images"], 6)
            self.assertEqual(stats["train_images"] + stats["val_images"], 6)
            self.assertEqual(stats["val_images"], 2)
            self.assertEqual(stats["boxes"], 12)
            self.assertEqual(stats["skipped_boxes"], 1)
            self.assertEqual(stats["missing_images"], 0)

            self.assertTrue((out / "wheat.yaml").exists())
            self.assertTrue((out / "train.txt").exists())
            self.assertTrue((out / "val.txt").exists())

            train_lines = (out / "train.txt").read_text(encoding="utf-8").strip().splitlines()
            val_lines = (out / "val.txt").read_text(encoding="utf-8").strip().splitlines()
            self.assertEqual(len(train_lines), 4)
            self.assertEqual(len(val_lines), 2)

            label_files = list((out / "labels").rglob("*.txt"))
            self.assertEqual(len(label_files), 6)
            img0_label = out / "labels"
            # img_0 带 2 个有效框 + 1 个退化框
            split0 = "val" if any("img_0.png" in p for p in val_lines) else "train"
            text = (img0_label / split0 / "img_0.txt").read_text(encoding="utf-8")
            self.assertEqual(len(text.strip().splitlines()), 2)

            yaml_text = (out / "wheat.yaml").read_text(encoding="utf-8")
            self.assertIn("wheat_spike", yaml_text)
            self.assertIn("train: train.txt", yaml_text)

    def test_split_is_reproducible_and_seed_dependent(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_path, images = self._make_dataset(root)
            out1, out2, out3 = root / "o1", root / "o2", root / "o3"
            gwhd_to_yolo.convert_csv(csv_path, out1, images, val_ratio=0.34, seed=7)
            gwhd_to_yolo.convert_csv(csv_path, out2, images, val_ratio=0.34, seed=7)
            gwhd_to_yolo.convert_csv(csv_path, out3, images, val_ratio=0.34, seed=99)
            v1 = (out1 / "val.txt").read_text(encoding="utf-8")
            v2 = (out2 / "val.txt").read_text(encoding="utf-8")
            self.assertEqual(v1, v2)

            # 换若干随机种子，至少应出现一次不同的划分
            differs = False
            for seed in range(1, 21):
                other = root / f"seed_{seed}"
                gwhd_to_yolo.convert_csv(csv_path, other, images, val_ratio=0.34, seed=seed)
                if (other / "val.txt").read_text(encoding="utf-8") != v1:
                    differs = True
                    break
            self.assertTrue(differs)

    def test_missing_columns_raise(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bad_csv = root / "bad.csv"
            bad_csv.write_text("image_name,width,height\nimg.png,100,100\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                gwhd_to_yolo.convert_csv(bad_csv, root / "out", root, val_ratio=0.2)

    def test_invalid_val_ratio_raises(self):
        with self.assertRaises(ValueError):
            gwhd_to_yolo.convert_csv("a.csv", "out", "images", val_ratio=0.0)


if __name__ == "__main__":
    unittest.main()