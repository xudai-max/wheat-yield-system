# E6-compare：对照模型实验（首选 YOLO11n · GPU · 120 轮）

> 状态（2026-12-31）：**对照模型选型初选完成（本机加载检查通过），目标 GPU 预检与训练未执行**。D3 决策：首选 YOLO11n，若目标 GPU 预检不通过再按 YOLOv10n、YOLOv5n 顺序备选；未通过预检的候选不训练，不使用未校验的第三方权重。原 E4/E5/E2/E3 及 C1 证据保留，均不进入本对照。

## 1. 选型依据（详见 [`model-selection.md`](model-selection.md)）

| 项 | YOLO11n（首选） |
|---|---|
| 本机 ultralytics 8.4.265 加载 | 通过（本地干跑 `local-yolo11n-load-check.json`，task=detect，参数量 2,624,080） |
| 权重文件 | `yolo11n.pt`，5,613,764 字节 |
| SHA-256 | `0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1` |
| 来源 | Ultralytics 官方 HF 模型仓镜像 `https://hf-mirror.com/Ultralytics/YOLO11/resolve/main/yolo11n.pt` |
| 目标 GPU 预检 | 待执行，写入本目录 `preflight.json`；`selected_compare_candidate` 应为 `YOLO11n` |

## 2. 口径（与 E1-main-120 一致）

- 同数据 `gwhd2021_yolo` v1、同划分、同 GPU 卡与环境、同超参：`epochs=120`、`imgsz=640`、`batch=8`、`seed=42`、`device=0`、`workers=8`、`amp=True`、`cache=False`、`deterministic=True`、`patience=200`、`fraction=1.0`。
- 同评估协议：计数 `conf=0.25`、NMS `iou=0.6`、`imgsz=640`、`max_det=1000`；mAP 用 Ultralytics 验证器默认（`conf=0.001`、`iou=0.7`、`max_det=300`）；test 只报不调。
- 产物：`preflight.json`、`runs/yolo11n_gpu_e120/`（不入库，仅记录路径/字节/SHA-256）、`count-metrics.json`、`per-image-counts.csv`、`detection-val-metrics.json`、`detection-test-metrics.json`，以及两模型对照表 `comparison.md` / `comparison.csv`（待正式结果回传后生成）。

## 3. 执行与验证

```bash
bash experiments/gpu120/scripts/run_experiment.sh compare preflight
bash experiments/gpu120/scripts/run_experiment.sh compare smoke     # 1 轮测速，不作结果
# tmux 内正式训练
bash experiments/gpu120/scripts/run_experiment.sh compare train
bash experiments/gpu120/scripts/run_experiment.sh compare eval
```

当前验证状态：本机 `py_compile` 通过；本机 CPU 干跑 `preflight_gpu.py --skip-cuda-check` 通过（`cuda_check_skipped=true`，不替代 GPU 预检）；**目标 GPU 预检、smoke、120 轮训练、评估均未执行，未实测**。

## 4. 结果（待执行后填写）

| 项 | YOLO11n | YOLOv8n（E1-main-120） |
|---|---|---|
| GPU / 软件环境 | 待填 | 待填 |
| 训练耗时 / 完成轮数 | 待填 | 待填 |
| val 训练内 mAP@0.5 / mAP@0.5:0.95 | 待填 | 待填 |
| val/test 计数 MAE / RMSE / 平均相对误差 / 平均有符号误差 | 待填 | 待填 |
| 分档误差 | 待填 | 待填 |
| val/test mAP@0.5 / mAP@0.5:0.95 | 待填 | 待填 |

> 不预填任何结果数字；120 轮是固定预算，是否收敛以实际曲线为准，不提前写“收敛”。
