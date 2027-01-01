# E6-compare：对照模型实验（首选 YOLO11n · GPU · 120 轮）

> 状态（2027-01-01）：**已完成 GPU 预检、正式训练与评估**。D3 决策首选 YOLO11n 通过目标 GPU 预检（`selected_compare_candidate=YOLO11n`），在 RTX 4090 24GB 上完成 120/120 轮（2026-12-31 23:43:00 至 2027-01-01 00:52:12，4150.788 秒），结果已回传并核对。原 E4/E5/E2/E3 及 C1 证据保留，均不进入本对照。

## 1. 选型依据（详见 [`model-selection.md`](model-selection.md)）

| 项 | YOLO11n（已选用） |
|---|---|
| 本机 ultralytics 8.4.265 加载 | 通过（本地干跑 `local-yolo11n-load-check.json`，task=detect，参数量 2,624,080） |
| 权重文件 | `yolo11n.pt`，5,613,764 字节 |
| SHA-256 | `0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1` |
| 来源 | Ultralytics 官方 HF 模型仓镜像 `https://hf-mirror.com/Ultralytics/YOLO11/resolve/main/yolo11n.pt` |
| 目标 GPU 预检 | 通过，`preflight.json` 中 `ok=true`、`selected_compare_candidate=YOLO11n`、`cuda_check_skipped=false` |

## 2. 口径（与 E1-main-120 一致）

- 同数据 `gwhd2021_yolo` v1、同划分、同 GPU 卡与环境、同超参：`epochs=120`、`imgsz=640`、`batch=8`、`seed=42`、`device=0`、`workers=8`、`amp=True`、`cache=False`、`deterministic=True`、`patience=200`、`fraction=1.0`。
- 同评估协议：计数 `conf=0.25`、NMS `iou=0.6`、`imgsz=640`、`max_det=1000`；mAP 用 Ultralytics 验证器默认（`conf=0.001`、`iou=0.7`、`max_det=300`）；test 只报不调。
- 产物：`preflight.json`、`runs/yolo11n_gpu_e120/`（权重不入库，仅记录路径/字节/SHA-256）、`count-metrics.json`、`per-image-counts.csv`、`detection-val-metrics.json`、`detection-test-metrics.json`；本目录补充 `metrics-extra.json`、`bin-error-by-density.svg` 及两模型对照表 [`comparison.md`](comparison.md) / [`comparison.csv`](comparison.csv)。

## 3. 执行与验证

```bash
bash experiments/gpu120/scripts/run_experiment.sh compare preflight
bash experiments/gpu120/scripts/run_experiment.sh compare smoke     # 1 轮测速，不作结果
# tmux 内正式训练
bash experiments/gpu120/scripts/run_experiment.sh compare train
bash experiments/gpu120/scripts/run_experiment.sh compare eval
```

正式结果已在本机校验：原始结果包解压至 `wheat-data/gpu120-results/results-E6-compare/E6-compare/`（不入库）；`run-finish.json` 记录 `results_rows=120`、`last_epoch_zero_based=119`、`smoke=false`；`metrics-extra.json` 与 `count-metrics.json` 交叉核对通过（`consistency_with_count_metrics.ok=true`）；`build_comparison.py` 对两实验的训练参数、评估协议、数据计数与 `best.pt` SHA-256 一致性校验通过。

## 4. 正式结果

| 项 | YOLO11n（E6-compare） |
|---|---|
| 实际 GPU / 显存 / 驱动 / CUDA / PyTorch / ultralytics | NVIDIA GeForce RTX 4090 24GB（23.53 GiB）；驱动 570.124.04；CUDA 12.8；PyTorch 2.8.0+cu128；Python 3.12.3；ultralytics 8.4.265 |
| 训练起止 / 实际耗时 / 每轮均值 | 2026-12-31 23:43:00 – 2027-01-01 00:52:12（+08:00）；4150.788 s（1 h 9 m 11 s）；约 34.59 s/轮 |
| 完成轮数 / best epoch / `best.pt` SHA-256 | 120 / 120；best epoch = 69（按 val fitness，即 mAP50-95 选 best）；`best.pt` 5,517,658 字节，SHA-256 `116d2f839174a7bc077e3eff2f241a444321bfdadfdf21044cfbc07293e8c83b` |
| 峰值显存（训练进程记录） | 1.337 GiB |
| 训练末 `trainer_metrics`（val） | Precision 0.9146 / Recall 0.8467 / mAP@0.5 0.9106 / mAP@0.5:0.95 0.5005 |
| val 检测（Ultralytics 验证器默认） | Precision 0.9143 / Recall 0.8467 / **mAP@0.5 0.9107** / **mAP@0.5:0.95 0.5008** |
| test 检测（Ultralytics 验证器默认） | Precision 0.7958 / Recall 0.6204 / **mAP@0.5 0.6804** / **mAP@0.5:0.95 0.3003** |
| val 计数（conf=0.25 / iou=0.6） | n=1,476；GT 44,347 / 预测 43,465；**MAE 2.911** 穗/图；**RMSE 5.599** 穗/图；平均相对误差 **10.627%**；平均有符号误差 −0.598；逐图 R² 0.9191 |
| test 计数（conf=0.25 / iou=0.6） | n=1,381；GT 67,373 / 预测 53,402；**MAE 11.356** 穗/图；**RMSE 14.787** 穗/图；平均相对误差 **54.047%**；平均有符号误差 −10.117；逐图 R² 0.8643 |

### 分档误差（合并报告档：0–20 / 21–40 / 41–60 / >60）

分档按每图真实穗数 `gt_count` 划分；val 原始 `61-80` 档 n=15<20 已与 `>80` 合并入 `>60`，原始 5 档数值保留在 `metrics-extra.json` 的 `raw_bins`。图见 [`bin-error-by-density.svg`](bin-error-by-density.svg)，机器可读明细见 [`metrics-extra.json`](metrics-extra.json)。

| split | 档（穗/图） | n 图 | MAE（穗/图） | RMSE（穗/图） | 平均相对误差 | 平均有符号误差（pred−gt） |
|---|---|---:|---:|---:|---:|---:|
| val | 0-20 | 257 | 1.922 | 2.872 | 21.635% | +0.008 |
| val | 21-40 | 1073 | 2.218 | 3.391 | 7.669% | +0.343 |
| val | 41-60 | 100 | 5.560 | 8.249 | 11.728% | −4.140 |
| val | >60 | 46 | 18.826 | 23.318 | 15.732% | −18.217 |
| test | 0-20 | 204 | 5.779 | 9.050 | 234.317% | +0.181 |
| test | 21-40 | 353 | 8.210 | 10.141 | 26.323% | −7.535 |
| test | 41-60 | 412 | 10.721 | 12.931 | 21.578% | −10.308 |
| test | >60 | 412 | 17.449 | 20.906 | 21.011% | −17.235 |

> 口径：`error = pred_count − gt_count`；MAE/RMSE 为逐图误差绝对值的均值/均方根；平均相对误差 = `100 × mean(|error| / max(gt_count,1))`；平均有符号误差为 `mean(pred−gt)`（负值表示少计）。test 只报告、不调参；120 轮为固定预算，不声明“收敛”。

## 5. 两模型对照

完整对照表见 [`comparison.md`](comparison.md)（机器可读 [`comparison.csv`](comparison.csv)），包含训练耗时、峰值显存、检测 P/R/mAP、计数 MAE/RMSE/相对误差/有符号误差/R²、val/test 各密度分档误差与证据哈希。对照结论以表格数值为准：两模型指标互有高低，仅 seed=42 单次固定预算结果，不作显著性结论。

### 证据文件（仓库内）

- [`metrics-extra.json`](metrics-extra.json)：由 `../gpu120/scripts/compute_metrics_extra.py` 从正式 `per-image-counts.csv` 零训练补算，`scope=formal_gpu120`，`consistency_with_count_metrics.ok=true`。
- [`bin-error-by-density.svg`](bin-error-by-density.svg)：val/test 双 panel 分档 MAE/RMSE 图。
- [`comparison.md`](comparison.md) / [`comparison.csv`](comparison.csv)：由 `../gpu120/scripts/build_comparison.py` 生成，脚本内含一致性校验。
