# E1-main-120：YOLOv8n 正式主实验（GPU · 120 轮）

> 状态（2026-12-31）：**脚本与上传包已准备，训练未执行**。原 `experiments/E1-cross-domain/` 的 8 轮 CPU 预实验保留为历史证据，不作为最终主结果，不覆盖、不删除。本目录等待 22:00 后租用 GPU 执行；完成后在 README 补实际卡型、耗时、指标与证据哈希。

## 1. 目的与口径

- 目的：在 GWHD 2021 v1 上按审核老师要求完成 **120 轮 GPU** 的 YOLOv8n 正式主线训练，作为系统模型与 E6 对照的基线。
- 数据：`gwhd2021_yolo` v1（`gwhd2021@2366b6be2328`），train 3,655 / val 1,476 / test 1,381，共 6,512 图 / 275,371 框；远端只使用上传副本，不改本机源数据；不并入自采数据、不重划 split。
- 训练：`yolov8n.pt`（6,534,387 字节，SHA-256 `31e20dde3def09e2cf938c7be6fe23d9150bbbe503982af13345706515f2ef95`）；`epochs=120`、`imgsz=640`、`batch=8`、`seed=42`、GPU `device=0`、`workers=8`、`amp=True`、`cache=False`、`deterministic=True`、`patience=200`、`fraction=1.0`；`ultralytics==8.4.265`。
- 评估：计数工作点 `conf=0.25`、NMS `iou=0.6`、`imgsz=640`、`max_det=1000`、`batch=8`、`augment=False`、`stream=True`、`device=0`；mAP 用 Ultralytics 验证器默认协议（`conf=0.001`、`iou=0.7`、`max_det=300`）；test 在选定检查点后只评一次、只报告，不调参、不换检查点。
- 产出命名：`preflight.json`、`runs/yolov8n_gpu_e120/`（不入库，仅记录路径/字节/SHA-256）、`count-metrics.json`、`per-image-counts.csv`、`detection-val-metrics.json`、`detection-test-metrics.json`。

## 2. 执行与验证

命令见 [`../gpu120/README.md`](../gpu120/README.md)：

```bash
bash experiments/gpu120/scripts/run_experiment.sh main preflight
bash experiments/gpu120/scripts/run_experiment.sh main smoke       # 1 轮测速，单独目录，不作结果
# tmux 内正式训练
bash experiments/gpu120/scripts/run_experiment.sh main train
bash experiments/gpu120/scripts/run_experiment.sh main eval
```

当前验证状态：本机仅完成脚本语法检查与 `train_gpu.py` 无 CUDA 提前退出检查；**GPU 预检、1 轮 smoke、120 轮训练、评估均未执行，未实测**。

## 3. 结果（待执行后填写）

| 项 | 值 |
|---|---|
| 实际 GPU / 显存 / 驱动 / CUDA / PyTorch / ultralytics | 待填（`preflight.json`、`run-request.json`） |
| 训练起止 / 实际耗时 / 每轮均值 | 待填（`run-finish.json`、`results.csv`、`logs/`） |
| 完成轮数 / best epoch / `best.pt` SHA-256 | 待填 |
| val 训练内 mAP@0.5 / mAP@0.5:0.95 | 待填（`results.csv`） |
| val/test 计数 MAE / RMSE / 平均相对误差 / 平均有符号误差 | 待填（`count-metrics.json` 与 M2 补算） |
| 分档误差（0–20 / 21–40 / 41–60 / 61–80 / >80，样本不足合并） | 待填（M2 脚本从 `per-image-counts.csv` 补算） |
| val/test mAP@0.5 / mAP@0.5:0.95 | 待填（`detection-val-metrics.json`、`detection-test-metrics.json`） |

> 不预填任何结果数字；120 轮是固定预算，是否收敛以实际曲线为准，不提前写“收敛”。
