# GPU 120 轮训练套件（E1-main-120 主模型 + E6-compare 对照模型）

> 状态（2026-12-31）：脚本与上传包已准备；**尚未在 GPU 上执行**。目标环境为 AutoDL RTX 4090 24GB（备选 4090D / 3090），开机后先跑 preflight 与 1 轮 smoke 测速，再跑两组正式 120 轮。

## 1. 固定口径

| 项 | 值（两组必须完全相同） |
|---|---|
| 数据 | GWHD 2021 v1 副本，`gwhd2021_yolo`，6,512 图 / 275,371 框，split 3,655 / 1,476 / 1,381 |
| 划分 | 沿用预设 `images/train`、`images/val`、`images/test`；不重划、不并入自采数据 |
| 训练 | `epochs=120`、`imgsz=640`、`batch=8`、`seed=42`、`device=0`、`workers=8`、`amp=True`、`cache=False`、`deterministic=True`、`patience=200`、`fraction=1.0`、`val=True`、`plots=True`、`save=True` |
| 权重 | YOLOv8n：`yolov8n.pt`（6,534,387 字节，SHA-256 `31e20dde…f2ef95`）；YOLO11n：`yolo11n.pt`（5,613,764 字节，SHA-256 `0ebbc80d…644ee1`） |
| 软件 | `ultralytics==8.4.265`（与 E1 CPU 预实验同版本）；Python / PyTorch / CUDA / 驱动 / GPU 型号由 `preflight.json` 与 `run-request.json` 现场记录 |
| 计数评估 | `conf=0.25`、NMS `iou=0.6`、`imgsz=640`、`max_det=1000`、`batch=8`、`augment=False`、`stream=True`、`device=0`；GT 为标签非空行数 |
| mAP 评估 | Ultralytics 验证器默认协议：`conf=0.001`、`iou=0.7`、`max_det=300`、`imgsz=640`、`batch=8`、`device=0`、`workers=0`；与计数工作点分开记录 |
| test 使用 | 选好检查点后只评一次、只报告；不用于调轮次、阈值或选模 |
| 命名 | 主模型：`experiments/E1-main-120/runs/yolov8n_gpu_e120`；对照：`experiments/E6-compare/runs/yolo11n_gpu_e120` |

说明：`patience=200` 大于 `epochs=120`，避免默认 patience=100 在 120 轮内触发提前停止；是否收敛以训练曲线与指标为准，不提前下结论。如老师明确“120 轮以上”严格不含 120，则两组同时改用 `EPOCHS=150` 且 run 名同步改 `e150`，不得混用。

## 2. 目录结构

```text
experiments/gpu120/
├─ README.md
├─ requirements-gpu.txt
└─ scripts/
   ├─ gpu_common.py             # 环境、权重哈希、数据集计数（只读）公共函数
   ├─ preflight_gpu.py          # GPU / 版本 / 数据 v1 计数 / 权重 SHA-256 / 模型加载预检
   ├─ train_gpu.py              # 120 轮训练（或 1 轮 smoke），写 run-request / run-finish
   ├─ resume_gpu.py             # 从 last.pt 续训并记录续跑信息
   ├─ evaluate_counts.py        # 计数工作点评估（与 E1 同协议，device 改为参数）
   ├─ evaluate_detection.py     # mAP 验证器默认协议（与 E1 同协议，device 改为参数）
   ├─ compute_metrics_extra.py  # M2：从 per-image-counts.csv 补算 RMSE、密度分档与 SVG 图（零训练）
   ├─ make_data_yaml.py         # 为远端副本生成 data-autodl.yaml，不改原 data.yaml
   ├─ run_experiment.sh         # preflight / smoke / train / eval / all 一键入口
   └─ pack_results.py           # 打包实验目录（排除 smoke 与缓存）供下载
experiments/E1-main-120/       # 主模型结果（YOLOv8n）
experiments/E6-compare/        # 对照模型结果（首选 YOLO11n）
```

## 3. 远端目录约定

```text
/root/autodl-tmp/
├─ wheat-yield-system/                         # 解压 wheat-gpu120-code.zip 后得到
│  └─ experiments/{gpu120,E1-main-120,E6-compare}/
└─ wheat-data/
   ├─ gwhd2021_yolo/
   │  ├─ images/{train,val,test}/*.jpg          # 6,512 张
   │  ├─ labels/{train,val,test}/*.txt          # 6,512 个
   │  └─ data-autodl.yaml                       # path 指向 /root/autodl-tmp/wheat-data/gwhd2021_yolo
   └─ weights/{yolov8n.pt,yolo11n.pt}
```

本地上传包在 `wheat-data/gpu120-upload/`（不在 git 仓库内），单个 zip 均 < 1 GB：

| 文件 | 解压位置 | 内容 |
|---|---|---|
| `wheat-gpu120-code.zip` | `/root/autodl-tmp/` | `wheat-yield-system/experiments/{gpu120,E1-main-120,E6-compare}` |
| `wheat-gwhd2021-labels-and-yaml.zip` | `/root/autodl-tmp/wheat-data/` | `gwhd2021_yolo/labels/**`、`data-autodl.yaml`、`gwhd2021_metadata.csv`、`summary.md` |
| `wheat-gwhd2021-images-val.zip` | `/root/autodl-tmp/wheat-data/` | `gwhd2021_yolo/images/val/*.jpg`（1,476 张，约 468 MB） |
| `wheat-gwhd2021-images-test.zip` | `/root/autodl-tmp/wheat-data/` | `gwhd2021_yolo/images/test/*.jpg`（1,381 张，约 533 MB） |
| `wheat-gwhd2021-images-train-part1.zip` | `/root/autodl-tmp/wheat-data/` | 训练集前半（约 1,828 张，< 1 GB） |
| `wheat-gwhd2021-images-train-part2.zip` | `/root/autodl-tmp/wheat-data/` | 训练集后半（约 1,827 张，< 1 GB） |
| `wheat-gpu120-weights.zip` | `/root/autodl-tmp/wheat-data/` | `weights/yolov8n.pt`、`weights/yolo11n.pt` |
| `wheat-gpu120-upload-manifest.json` | 本地核对用 | 各文件字节数、SHA-256、文件数、数据计数 |

上传不含任何 `.cache`。本机源目录 `D:\datasets\wheat\gwhd2021_yolo` 为只读，不修改。

## 4. AutoDL 开机后步骤（从登录到产出）

1. **上传与解压**（可在开机前上传；将 7 个 zip 放到实例的 `/root/autodl-tmp/` 下，若用 JupyterLab 位于子目录或 `scp` 端口/地址不同，先 `cd` 到 zip 所在目录或按实例页信息替换路径）：
   ```bash
   mkdir -p /root/autodl-tmp/wheat-data
   cd /root/autodl-tmp
   unzip -q wheat-gpu120-code.zip
   unzip -q wheat-gwhd2021-labels-and-yaml.zip -d /root/autodl-tmp/wheat-data
   unzip -q wheat-gwhd2021-images-val.zip -d /root/autodl-tmp/wheat-data
   unzip -q wheat-gwhd2021-images-test.zip -d /root/autodl-tmp/wheat-data
   unzip -q wheat-gwhd2021-images-train-part1.zip -d /root/autodl-tmp/wheat-data
   unzip -q wheat-gwhd2021-images-train-part2.zip -d /root/autodl-tmp/wheat-data
   unzip -q wheat-gpu120-weights.zip -d /root/autodl-tmp/wheat-data
   ```
   说明：`labels-and-yaml.zip` 内的 `data-autodl.yaml` 与 `images/`/`labels/` 同级，解压后位于 `gwhd2021_yolo/` 根目录；若你换了目录，运行 `python /root/autodl-tmp/wheat-yield-system/experiments/gpu120/scripts/make_data_yaml.py --dataset-root <你的数据根> --out <你的数据根>/data-autodl.yaml` 重新生成。
2. **安装并确认 CUDA**：
   ```bash
   cd /root/autodl-tmp/wheat-yield-system
   pip install -r experiments/gpu120/requirements-gpu.txt
   python -c "import torch; print(torch.__version__, torch.version.cuda, torch.cuda.is_available(), torch.cuda.get_device_name(0))"
   df -h /root/autodl-tmp
   ```
   若 `torch.cuda.is_available()` 为 False，不要继续训练，检查实例镜像或重装 CUDA 版 PyTorch。
3. **预检（写正式 `preflight.json`）**：
   ```bash
   bash experiments/gpu120/scripts/run_experiment.sh main preflight
   bash experiments/gpu120/scripts/run_experiment.sh compare preflight
   ```
   预期退出码 0；两项均需 `ok=true`（含 CUDA、ultralytics 版本、数据计数、权重 SHA-256、磁盘 ≥5 GiB）。E6 的 `preflight.json` 里 `selected_compare_candidate` 应为 `YOLO11n`。
4. **1 轮 smoke 测速（正式训练前，各 1 轮，单独写在 `runs/smoke_*`，不混入结果）**：
   ```bash
   bash experiments/gpu120/scripts/run_experiment.sh main smoke
   bash experiments/gpu120/scripts/run_experiment.sh compare smoke
   ```
   看每个 `smoke_*/run-finish.json` 的 `elapsed_seconds` 与 `results.csv` 的 `time`；总时长约 `每轮秒数 × 120`。单模型 120 轮按 RTX 4090 规划预估约 1–3 小时（两模型 2–6 小时，含评估按 4–8 小时预算），以 smoke 实测为准；若明显超出，先算清预算再决定是否续租，不中途改训练参数。
5. **正式训练（必须放在 tmux 中，防 SSH 断开中断）**：
   ```bash
   tmux new -s wheat
   cd /root/autodl-tmp/wheat-yield-system
   bash experiments/gpu120/scripts/run_experiment.sh main train
   bash experiments/gpu120/scripts/run_experiment.sh compare train
   ```
   训练中可按 `Ctrl-b` 再按 `d` 离开，`tmux attach -t wheat` 回来；查看日志：
   ```bash
   tail -f experiments/E1-main-120/logs/train_yolov8n_gpu_e120.log
   tail -f experiments/E6-compare/logs/train_yolo11n_gpu_e120.log
   ```
   每个 run 目录应生成 `run-request.json`、`args.yaml`、`results.csv`（120 行）、`weights/best.pt`、`weights/last.pt`；完成后生成 `run-finish.json`（`results_rows=120`）。**不要手动改任何超参或检查点。**
6. **中断后续训**（仅当某组未跑满 120 轮；在同目录用 `last.pt`）：
   ```bash
   python experiments/gpu120/scripts/resume_gpu.py \
     --checkpoint experiments/E1-main-120/runs/yolov8n_gpu_e120/weights/last.pt \
     --console-log experiments/E1-main-120/logs/resume_yolov8n_gpu_e120.log
   # 续跑结束后，仍按第 7 步正常评估；保留 run-finish-resume.json
   ```
   对照模型把路径换成 `E6-compare/runs/yolo11n_gpu_e120/weights/last.pt`。
7. **统一评估（训练结束后；写 `count-metrics.json`、`per-image-counts.csv`、`detection-val-metrics.json`、`detection-test-metrics.json`）**：
   ```bash
   bash experiments/gpu120/scripts/run_experiment.sh main eval
   bash experiments/gpu120/scripts/run_experiment.sh compare eval
   ```
   test 只评一次、只报告；不要根据 test 结果重训、调阈值或换检查点。
8. **打包下载并关机**：
   ```bash
   python experiments/gpu120/scripts/pack_results.py --experiment-dir experiments/E1-main-120
   python experiments/gpu120/scripts/pack_results.py --experiment-dir experiments/E6-compare
   ls -lh /root/autodl-tmp/results-E1-main-120.zip* /root/autodl-tmp/results-E6-compare.zip*
   ```
   通过 JupyterLab 下载 `results-*.zip` 与 `.sha256`；回传本地后按第 6 节核对。确认文件完整后关闭实例（关机停止计费；数据保留规则以平台当前说明为准）。若还需 `find_missed_label_candidates.py`，用 `E1-main-120/runs/yolov8n_gpu_e120/weights/best.pt` 另行执行，不抢在评估前。

## 5. 产物与命名

| 文件 | 位置 | 说明 |
|---|---|---|
| `preflight.json` | `E1-main-120/`、`E6-compare/` | 目标 GPU 预检记录；E6 含 `selected_compare_candidate` |
| `local-yolo11n-load-check.json` | `E6-compare/` | 本机 CPU 干跑预检（`cuda_check_skipped=true`），只证明本机 ultralytics 8.4.265 可加载 YOLO11n，不替代 GPU 预检 |
| `runs/yolov8n_gpu_e120/`、`runs/yolo11n_gpu_e120/` | 各自实验目录 | Ultralytics 完整 run（权重、曲线、batch 预览、results.csv、args.yaml）；不入 git |
| `run-request.json` / `run-finish.json` | 每个 run 目录 | 环境、参数、耗时、best/last 哈希 |
| `count-metrics.json` / `per-image-counts.csv` | 各自实验目录 | 计数工作点指标（val+test）与逐图预测 |
| `metrics-extra.json` / `bin-error-by-density.svg` | 各自实验目录 | M2 补算：RMSE、原始 5 档与合并 4 档（0–20 / 21–40 / 41–60 / >60）计数误差；`evaluate_counts.py` 产出 `per-image-counts.csv` 后运行 `compute_metrics_extra.py` 生成 |
| `detection-val-metrics.json` / `detection-test-metrics.json` | 各自实验目录 | 验证器默认协议 mAP；test 只报 |
| `comparison.md` / `comparison.csv` | `E6-compare/` 或由本地汇总生成 | 两模型 mAP、MAE、RMSE、分档、耗时对照（正式结果回传后生成） |
| `README.md` | 各自实验目录 | 执行后补实际卡型、耗时、结果与证据哈希 |

## 6. 执行记录与验证边界

- **2027-01-01 正式实跑完成**：AutoDL 按量 RTX 4090 24GB（16 核 / 90GB 内存 / PyTorch 2.8.0+cu128 / Python 3.12 / CUDA 12.8 / ultralytics 8.4.265）；两组均完成 120/120 轮、`run-finish.json` 为 `results_rows=120`、`last_epoch_zero_based=119`、`smoke=false`。`E1-main-120` 训练 3571.935 秒；`E6-compare` 训练 4150.788 秒。结果包已回传并解压到本地 `wheat-data/gpu120-results/`（不入库）。
- **执行前历史验证**：本机 CPU-only 阶段 `py_compile` 全部脚本通过；YOLO11n 本机 CPU 干跑加载通过；`train_gpu.py` 无 CUDA 时提前退出；`run_experiment.sh` 本机无 bash 未做 `bash -n`，首次在 AutoDL 上实跑执行。
- **回传后本地零训练归档**（`wheat-data/gpu120-results/` 为只读输入，不修改）：
  ```powershell
  # 在 wheat-yield-system 目录执行；Python 用本机 3.14.6
  python experiments/gpu120/scripts/compute_metrics_extra.py `
    --csv "..\wheat-data\gpu120-results\results-E1-main-120\E1-main-120\per-image-counts.csv" `
    --metrics-json "..\wheat-data\gpu120-results\results-E1-main-120\E1-main-120\count-metrics.json" `
    --out experiments\E1-main-120\metrics-extra.json `
    --chart-out experiments\E1-main-120\bin-error-by-density.svg `
    --label "E1-main-120（YOLOv8n · GPU 120 轮）：按真实穗数分档的计数误差" --scope formal_gpu120
  # E6-compare 同理（替换路径与 label）
  python experiments/gpu120/scripts/build_comparison.py `
    --e1-dir "..\wheat-data\gpu120-results\results-E1-main-120\E1-main-120" `
    --e6-dir "..\wheat-data\gpu120-results\results-E6-compare\E6-compare" `
    --e1-extra experiments\E1-main-120\metrics-extra.json `
    --e6-extra experiments\E6-compare\metrics-extra.json --out-dir experiments\E6-compare
  ```
- 归档产物：`experiments/E1-main-120/{metrics-extra.json, bin-error-by-density.svg}`、`experiments/E6-compare/{metrics-extra.json, bin-error-by-density.svg, comparison.md, comparison.csv}`；结果数字、证据哈希与校验说明见各自 `README.md` 与 `comparison.md`。不把 smoke 或 8 轮 CPU 结果当正式结果；120 轮为固定预算，不声明“收敛”。
