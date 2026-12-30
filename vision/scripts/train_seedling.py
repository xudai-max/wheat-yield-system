"""C1 苗期叶尖轻量 YOLOv8n 原型训练脚本（CPU 小样本，仅流程验证）。

示例::

    set KMP_DUPLICATE_LIB_OK=TRUE
    D:\\dev\\sdk\\anaconda3\\python.exe vision/scripts/train_seedling.py \
      --data D:/datasets/wheat/seedling_experiment/dataset/data.yaml \
      --pretrained D:/datasets/wheat/weights/yolov8n.pt \
      --project D:/datasets/wheat/seedling_experiment/runs \
      --name yolov8n_seedling_e1 --epochs 6 --imgsz 640 --batch 8

注意：本脚本训练的是 C1 小样本原型模型，样本仅 16 张 LeafTip-RN 测试集样例
（12 训练 / 4 验证切块）；结果只用于流程演示，不作为论文中的泛化精度结论。
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", required=True)
    parser.add_argument("--pretrained", required=True)
    parser.add_argument("--project", required=True)
    parser.add_argument("--name", default="yolov8n_seedling_e1")
    parser.add_argument("--epochs", type=int, default=6)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--workers", type=int, default=0)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    if not Path(args.data).exists():
        raise SystemExit(f"data.yaml 不存在：{args.data}")
    if not Path(args.pretrained).exists():
        raise SystemExit(f"预训练权重不存在：{args.pretrained}")

    from ultralytics import YOLO

    model = YOLO(args.pretrained)
    model.train(
        data=args.data,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        device=args.device,
        workers=args.workers,
        project=args.project,
        name=args.name,
        exist_ok=True,
        seed=args.seed,
        deterministic=True,
        patience=args.epochs + 5,
        plots=False,
        val=True,
        mosaic=0.0,
        fliplr=0.5,
        flipud=0.5,
        scale=0.5,
        translate=0.1,
        hsv_h=0.015,
        hsv_s=0.4,
        hsv_v=0.3,
    )
    print("TRAIN_DONE", flush=True)


if __name__ == "__main__":
    main()
