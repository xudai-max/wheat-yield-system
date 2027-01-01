# E1-main-120：YOLOv8n 正式主实验（GPU · 120 轮）

> 状态（2027-01-01）：**已完成正式训练与评估**。在 RTX 4090 24GB 上完成 120/120 轮（2026-12-31 22:43:24 至 23:42:57，3571.935 秒），评估结果已回传并核对。原 `experiments/E1-cross-domain/` 的 8 轮 CPU 预实验保留为历史证据，不作为最终主结果，不覆盖、不删除。

## 1. 目的与口径

- 目的：在 GWHD 2021 v1 上按审核老师要求完成 **120 轮 GPU** 的 YOLOv8n 正式主线训练，作为系统模型与 E6 对照的基线。
- 数据：`gwhd2021_yolo` v1（`gwhd2021@2366b6be2328`），train 3,655 / val 1,476 / test 1,381，共 6,512 图 / 275,371 框；远端只使用上传副本，不改本机源数据；不并入自采数据、不重划 split。
- 训练：`yolov8n.pt`（6,534,387 字节，SHA-256 `31e20dde3def09e2cf938c7be6fe23d9150bbbe503982af13345706515f2ef95`）；`epochs=120`、`imgsz=640`、`batch=8`、`seed=42`、GPU `device=0`、`workers=8`、`amp=True`、`cache=False`、`deterministic=True`、`patience=200`、`fraction=1.0`；`ultralytics==8.4.265`。
- 评估：计数工作点 `conf=0.25`、NMS `iou=0.6`、`imgsz=640`、`max_det=1000`、`batch=8`、`augment=False`、`stream=True`、`device=0`；mAP 用 Ultralytics 验证器默认协议（`conf=0.001`、`iou=0.7`、`max_det=300`）；test 在选定检查点后只评一次、只报告，不调参、不换检查点。
- 产出命名：`preflight.json`、`runs/yolov8n_gpu_e120/`（权重不入库，仅记录路径/字节/SHA-256）、`count-metrics.json`、`per-image-counts.csv`、`detection-val-metrics.json`、`detection-test-metrics.json`；本目录补充 `metrics-extra.json` 与 `bin-error-by-density.svg`（M2 零训练补算）。

## 2. 执行与验证

命令见 [`../gpu120/README.md`](../gpu120/README.md)：

```bash
bash experiments/gpu120/scripts/run_experiment.sh main preflight
bash experiments/gpu120/scripts/run_experiment.sh main smoke       # 1 轮测速，单独目录，不作结果
# tmux 内正式训练
bash experiments/gpu120/scripts/run_experiment.sh main train
bash experiments/gpu120/scripts/run_experiment.sh main eval
```

正式结果已在本机校验：原始结果包解压至 `wheat-data/gpu120-results/results-E1-main-120/E1-main-120/`（不入库）；`run-finish.json` 记录 `results_rows=120`、`last_epoch_zero_based=119`、`smoke=false`；`count-metrics.json` 与 `metrics-extra.json` 的 n / MAE / 平均有符号误差 / 平均相对误差交叉核对通过（`consistency_with_count_metrics.ok=true`）。

## 3. 正式结果

| 项 | 值 |
|---|---|
| 实际 GPU / 显存 / 驱动 / CUDA / PyTorch / ultralytics | NVIDIA GeForce RTX 4090 24GB（23.53 GiB）；驱动 570.124.04；CUDA 12.8；PyTorch 2.8.0+cu128；Python 3.12.3；ultralytics 8.4.265 |
| 训练起止 / 实际耗时 / 每轮均值 | 2026-12-31 22:43:24 – 23:42:57（+08:00）；3571.935 s（59 m 32 s）；约 29.77 s/轮 |
| 完成轮数 / best epoch / `best.pt` SHA-256 | 120 / 120；best epoch = 65（按 val fitness，即 mAP50-95 选 best）；`best.pt` 6,516,266 字节，SHA-256 `e63fbd0916d91bee520677e23d92941be298741947fdc62c8833f8b505705b4c` |
| 峰值显存（训练进程记录） | 1.213 GiB |
| 训练末 `trainer_metrics`（val） | Precision 0.9107 / Recall 0.8435 / mAP@0.5 0.9091 / mAP@0.5:0.95 0.5025 |
| val 检测（Ultralytics 验证器默认） | Precision 0.9107 / Recall 0.8437 / **mAP@0.5 0.9094** / **mAP@0.5:0.95 0.5019** |
| test 检测（Ultralytics 验证器默认） | Precision 0.8096 / Recall 0.6290 / **mAP@0.5 0.6993** / **mAP@0.5:0.95 0.3174** |
| val 计数（conf=0.25 / iou=0.6） | n=1,476；GT 44,347 / 预测 43,447；**MAE 3.066** 穗/图；**RMSE 5.441** 穗/图；平均相对误差 **11.767%**；平均有符号误差 −0.610；逐图 R² 0.9178 |
| test 计数（conf=0.25 / iou=0.6） | n=1,381；GT 67,373 / 预测 52,674；**MAE 11.479** 穗/图；**RMSE 14.854** 穗/图；平均相对误差 **39.365%**；平均有符号误差 −10.644；逐图 R² 0.8713 |

### 分档误差（合并报告档：0–20 / 21–40 / 41–60 / >60）

分档按每图真实穗数 `gt_count` 划分；val 原始 `61-80` 档 n=15<20 已与 `>80` 合并入 `>60`，原始 5 档数值保留在 `metrics-extra.json` 的 `raw_bins`。图见 [`bin-error-by-density.svg`](bin-error-by-density.svg)，机器可读明细见 [`metrics-extra.json`](metrics-extra.json)。

| split | 档（穗/图） | n 图 | MAE（穗/图） | RMSE（穗/图） | 平均相对误差 | 平均有符号误差（pred−gt） |
|---|---|---:|---:|---:|---:|---:|
| val | 0-20 | 257 | 2.125 | 3.238 | 24.488% | −0.039 |
| val | 21-40 | 1073 | 2.450 | 3.771 | 8.491% | +0.282 |
| val | 41-60 | 100 | 6.400 | 9.505 | 13.522% | −4.920 |
| val | >60 | 46 | 15.457 | 19.063 | 13.293% | −15.239 |
| test | 0-20 | 204 | 4.931 | 6.623 | 128.687% | −2.373 |
| test | 21-40 | 353 | 9.212 | 11.354 | 29.590% | −8.425 |
| test | 41-60 | 412 | 11.121 | 13.542 | 22.540% | −10.641 |
| test | >60 | 412 | 17.022 | 20.592 | 20.337% | −16.643 |

> 口径：`error = pred_count − gt_count`；MAE/RMSE 为逐图误差绝对值的均值/均方根；平均相对误差 = `100 × mean(|error| / max(gt_count,1))`；平均有符号误差为 `mean(pred−gt)`（负值表示少计）。test 只报告、不调参；120 轮为固定预算，不声明“收敛”。

### 证据文件（仓库内）

- [`metrics-extra.json`](metrics-extra.json)：由 `../gpu120/scripts/compute_metrics_extra.py` 从正式 `per-image-counts.csv` 零训练补算，`scope=formal_gpu120`，`consistency_with_count_metrics.ok=true`。
- [`bin-error-by-density.svg`](bin-error-by-density.svg)：val/test 双 panel 分档 MAE/RMSE 图。
- 与 E6 对照见 [`../E6-compare/comparison.md`](../E6-compare/comparison.md) 与 [`comparison.csv`](../E6-compare/comparison.csv)。
