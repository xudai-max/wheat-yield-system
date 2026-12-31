# E6 对照模型选型记录（2026-12-31，租卡前）

> 状态：本机兼容性初检完成；目标 GPU 预检待执行。依据 `docs/04-实验设计.md` §3 与用户决策 D3：首选 YOLO11n，预检不通过再按 YOLOv10n、YOLOv5n 顺序备选。

## 1. 候选与检查结果

| 候选 | 本机 ultralytics 8.4.265 加载 | 权重来源与 SHA-256 | 结论 |
|---|---|---|---|
| **YOLO11n** | 通过：`YOLO(yolo11n.pt)` → `task=detect`、`model_yaml=yolo11n.yaml`、参数量 2,624,080、预训练 80 类 | `https://hf-mirror.com/Ultralytics/YOLO11/resolve/main/yolo11n.pt`；5,613,764 字节；SHA-256 `0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1`（与响应头 `X-Linked-Etag` 一致） | **首选**；待目标 GPU 预检写入 `preflight.json` |
| YOLOv10n | 未检 | 未下载/未校验 | 仅当 YOLO11n 目标预检失败时再预检 |
| YOLOv5n | 未检 | 未下载/未校验 | 仅当以上均失败时再预检 |

- 本机初检证据：[`local-yolo11n-load-check.json`](local-yolo11n-load-check.json)（`cuda_check_skipped=true`，仅证明数据计数、权重哈希与模型加载，不代表 GPU 预检通过）。
- 目标 GPU 预检命令：`bash experiments/gpu120/scripts/run_experiment.sh compare preflight`，写入 [`preflight.json`](preflight.json)；通过条件包括 `ultralytics==8.4.265`、CUDA 可用、数据 v1 计数一致、权重 SHA-256 一致、模型 `task=detect`、磁盘 ≥ 5 GiB。
- 选型对比的最终判断在两组 120 轮正式训练与同一协议评估完成后写入 `comparison.md` / `comparison.csv`，不在租卡前预判优劣。

## 2. 权重与来源说明

- 两个权重均为 Ultralytics 官方 HF 模型仓文件（经 `hf-mirror.com` 获取），非第三方转存；`yolov8n.pt` 与 E1 CPU 预实验本机权重 `D:\datasets\wheat\weights\yolov8n.pt` 字节与 SHA-256 相同（6,534,387 字节，`31e20dde3def09e2cf938c7be6fe23d9150bbbe503982af13345706515f2ef95`）。
- 权重归档于本地上传包 `wheat-data/gpu120-upload/weights/`，不入 git；远端解压到 `/root/autodl-tmp/wheat-data/weights/`。

## 3. 时间与费用预估（租卡前规划，不是实测）

- 单模型 120 轮在 RTX 4090 24GB 上按规划预估约 1–3 小时，两模型约 2–6 小时；含上传、预检、1 轮 smoke 与评估按 4–8 小时预算。实际以开机后 1 轮 smoke 的 `run-finish.json` 与 `results.csv` 的 `time` 为准；不在正式训练中途改参数。
- 若 smoke 外推明显超出预算，先按小时单价算清总费用与续租方案，再决定继续或调整租期；不删减 120 轮。
