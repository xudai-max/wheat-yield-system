# E6-compare（YOLO11n）vs E1-main-120（YOLOv8n）正式对照

- 生成时间：2027-01-01T18:07:18+08:00
- 范围：GWHD 2021 v1（`gwhd2021_yolo`，`gwhd2021@2366b6be2328`），同训练/验证/测试划分，共 6,512 图 / 275,371 框（train 3,655 / val 1,476 / test 1,381）。
- 训练口径：两组均完成 **120/120 轮**（固定预算，不声明“收敛”），`imgsz=640`、`batch=8`、`seed=42`、`device=0`、`workers=8`、`amp=True`、`cache=False`、`deterministic=True`、`patience=200`、`fraction=1.0`，同一 RTX 4090 24GB 环境（PyTorch 2.8.0+cu128、CUDA 12.8、Python 3.12.3、ultralytics 8.4.265）。
- 评估口径：计数固定工作点 `conf=0.25`、NMS `iou=0.6`、`imgsz=640`、`max_det=1000`、`batch=8`、`augment=False`、`stream=True`；mAP 用 Ultralytics 验证器默认（`conf=0.001`、`iou=0.7`、`max_det=300`）。**test 只评一次、只报告，不用于调参、选轮次或选检查点**。
- 机器可读明细：`comparison.csv`（本文件与 CSV 由 `experiments/gpu120/scripts/build_comparison.py` 从正式结果目录生成并做一致性校验）。

## 1. 运行环境与训练耗时

| 项 | E1-main-120（YOLOv8n） | E6-compare（YOLO11n） |
|---|---|---|
| 模型/实验 | YOLOv8n / E1-main-120 | YOLO11n / E6-compare |
| GPU | NVIDIA GeForce RTX 4090（23.53 GiB） | NVIDIA GeForce RTX 4090（23.53 GiB） |
| 软件环境 | PyTorch 2.8.0+cu128 / CUDA 12.8 / Python 3.12.3 / ultralytics 8.4.265 | PyTorch 2.8.0+cu128 / CUDA 12.8 / Python 3.12.3 / ultralytics 8.4.265 |
| 预训练权重 | `yolov8n.pt`（6,534,387 字节；SHA-256 `31e20dde3def09e2cf938c7be6fe23d9150bbbe503982af13345706515f2ef95`） | `yolo11n.pt`（5,613,764 字节；SHA-256 `0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1`） |
| 完成轮数 | 120 / 120 | 120 / 120 |
| best epoch（按 val fitness，即 mAP50-95） | 65 | 69 |
| 训练耗时 | 3571.935 s（59 m 32 s） | 4150.788 s（1 h 9 m 11 s） |
| 峰值显存（训练进程记录） | 1.213 GiB | 1.337 GiB |
| `best.pt` | 6,516,266 字节；SHA-256 `e63fbd0916d91bee520677e23d92941be298741947fdc62c8833f8b505705b4c` | 5,517,658 字节；SHA-256 `116d2f839174a7bc077e3eff2f241a444321bfdadfdf21044cfbc07293e8c83b` |

## 2. 主结果：检测 mAP 与计数误差

### 2.1 检测指标（Ultralytics 验证器默认协议）

| split | 模型 | Precision | Recall | mAP@0.5 | mAP@0.5:0.95 |
|---|---|---:|---:|---:|---:|
| val | E1-main-120（YOLOv8n） | 0.9107 | 0.8437 | 0.9094 | 0.5019 |
| val | E6-compare（YOLO11n） | 0.9143 | 0.8467 | 0.9107 | 0.5008 |
| test | E1-main-120（YOLOv8n） | 0.8096 | 0.6290 | 0.6993 | 0.3174 |
| test | E6-compare（YOLO11n） | 0.7958 | 0.6204 | 0.6804 | 0.3003 |

### 2.2 计数指标（固定工作点 conf=0.25 / iou=0.6）

| split | 模型 | n 图 | GT 框 | 预测框 | MAE（穗/图） | RMSE（穗/图） | 平均相对误差 | 平均有符号误差（pred−gt） | 逐图 R² |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| val | E1-main-120（YOLOv8n） | 1476 | 44,347 | 43,447 | 3.066 | 5.441 | 11.767% | -0.610 | 0.9178 |
| val | E6-compare（YOLO11n） | 1476 | 44,347 | 43,465 | 2.911 | 5.599 | 10.627% | -0.598 | 0.9191 |
| test | E1-main-120（YOLOv8n） | 1381 | 67,373 | 52,674 | 11.479 | 14.854 | 39.365% | -10.644 | 0.8713 |
| test | E6-compare（YOLO11n） | 1381 | 67,373 | 53,402 | 11.356 | 14.787 | 54.047% | -10.117 | 0.8643 |

> 口径说明：误差 `error = pred_count − gt_count`；MAE/RMSE 为逐图误差的均值/均方根（穗/图）；平均相对误差为 `100 × mean(|error| / max(gt_count,1))`；平均有符号误差为 `mean(pred−gt)`（负值表示少计）；逐图 R² 为以预测值为自变量、真实值为因变量的线性回归 R²。test 仅报告，不参与调参。

## 3. 不同密度分档的计数误差（按真实穗数 gt_count 分档）

合并报告档：`0-20 / 21-40 / 41-60 / >60`；其中 val 的原始 `61-80` 档 n=15<20，与 `>80` 合并为 `>60`，原始 5 档保留在各自 `metrics-extra.json` 的 `raw_bins`（两模型共用同一合并规则，保证可比）。

### val

| 模型 | 档（穗/图） | n 图 | MAE（穗/图） | RMSE（穗/图） | 平均相对误差 | 平均有符号误差（pred−gt） |
|---|---|---:|---:|---:|---:|---:|
| E1-main-120（YOLOv8n） | 0-20 | 257 | 2.125 | 3.238 | 24.488% | -0.039 |
| E1-main-120（YOLOv8n） | 21-40 | 1073 | 2.450 | 3.771 | 8.491% | 0.282 |
| E1-main-120（YOLOv8n） | 41-60 | 100 | 6.400 | 9.505 | 13.522% | -4.920 |
| E1-main-120（YOLOv8n） | >60 | 46 | 15.457 | 19.063 | 13.293% | -15.239 |
| E6-compare（YOLO11n） | 0-20 | 257 | 1.922 | 2.872 | 21.635% | 0.008 |
| E6-compare（YOLO11n） | 21-40 | 1073 | 2.218 | 3.391 | 7.669% | 0.343 |
| E6-compare（YOLO11n） | 41-60 | 100 | 5.560 | 8.249 | 11.728% | -4.140 |
| E6-compare（YOLO11n） | >60 | 46 | 18.826 | 23.318 | 15.732% | -18.217 |

### test

| 模型 | 档（穗/图） | n 图 | MAE（穗/图） | RMSE（穗/图） | 平均相对误差 | 平均有符号误差（pred−gt） |
|---|---|---:|---:|---:|---:|---:|
| E1-main-120（YOLOv8n） | 0-20 | 204 | 4.931 | 6.623 | 128.687% | -2.373 |
| E1-main-120（YOLOv8n） | 21-40 | 353 | 9.212 | 11.354 | 29.590% | -8.425 |
| E1-main-120（YOLOv8n） | 41-60 | 412 | 11.121 | 13.542 | 22.540% | -10.641 |
| E1-main-120（YOLOv8n） | >60 | 412 | 17.022 | 20.592 | 20.337% | -16.643 |
| E6-compare（YOLO11n） | 0-20 | 204 | 5.779 | 9.050 | 234.317% | 0.181 |
| E6-compare（YOLO11n） | 21-40 | 353 | 8.210 | 10.141 | 26.323% | -7.535 |
| E6-compare（YOLO11n） | 41-60 | 412 | 10.721 | 12.931 | 21.578% | -10.308 |
| E6-compare（YOLO11n） | >60 | 412 | 17.449 | 20.906 | 21.011% | -17.235 |

## 4. 训练末验证器指标（trainer_metrics，仅 val）

| 模型 | Precision | Recall | mAP@0.5 | mAP@0.5:0.95 |
|---|---:|---:|---:|---:|
| E1-main-120（YOLOv8n） | 0.9107 | 0.8435 | 0.9091 | 0.5025 |
| E6-compare（YOLO11n） | 0.9146 | 0.8467 | 0.9106 | 0.5005 |

> `trainer_metrics` 为训练结束时 Ultralytics 在 val 上的验证器输出；`detection-val-metrics.json` 为对 `best.pt` 独立重跑的验证器结果，两者分列，不混用。

## 5. 一致性与边界

- 一致性校验通过：两组训练参数一致；数据计数与预期一致（6,512 图 / 275,371 框）；计数评估协议与检测验证器协议一致；`best.pt` SHA-256 在 `count-metrics.json`、`detection-val/test-metrics.json`、`run-finish.json` 中一致；`metrics-extra.json` 由各自 `per-image-counts.csv` 重算并与 `count-metrics.json` 的 n/MAE/有符号误差/相对误差交叉核对通过。
- 分档加权 MAE/RMSE 回加与整体一致（`compute_metrics_extra.py` 内置断言）。
- 局限：仅 seed=42 单次训练、固定 120 轮预算（不声明收敛），未做多次重复或显著性检验；两模型指标互有高低，本表只做同协议横向呈现，不据此作显著性结论。
- 数据为未清洗 v1（`gwhd2021@2366b6be2328`）；未将自采数据并入，未切换 v2。
- 证据文件（相对仓库路径）：`experiments/E1-main-120/metrics-extra.json`、`bin-error-by-density.svg`；`experiments/E6-compare/metrics-extra.json`、`bin-error-by-density.svg`、`comparison.md`、`comparison.csv`；原始结果目录见 `wheat-data/gpu120-results/`（不入库）。

## 6. 证据哈希

| 文件 | 模型 | SHA-256 |
|---|---|---|
| `per-image-counts.csv` | E1-main-120 | `908df70d11fabbd981ffda7c99a1bbb11da4affec5093237ab79898e1df63f1f` |
| `per-image-counts.csv` | E6-compare | `015e88718817c5870c330bf4635becaa2a2423028d9599ab6894102204c46012` |
| `metrics-extra.json` | E1-main-120 | `0aa120a3dc7c94ff1cfb37002e65f162861556f1d3aaebc22ca30c301bfdc31d` |
| `metrics-extra.json` | E6-compare | `c19f1d778398cef3d81eb4f4a3fd9d0302af3c8f614207c55bc6375e7b55e326` |
| `comparison.csv` | 两模型 | `97f4a7535d1067b78d8370449401bdf30554fd92802e69a8a0c5c00c377a5179` |
