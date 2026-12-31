# E1 跨域基线：YOLOv8n · GWHD 2021 · CPU

> 状态：**已完成 8/8 轮**（2026-12-30 12:09:00）。训练跨两次进程会话：首次 12-29 完成第 1–4 轮后在第 5 轮被环境中断；12-30 经两次续跑（resume-1 中途被任务回收、无效；resume-2 在独立控制台正常收尾）完成第 5–8 轮。以下指标是训练结束后用 `best.pt`（第 8 轮，按 val mAP@0.5:0.95 选出）于 2026-12-30 14:29–14:55 重新评估得到的；12-29 用第 4 轮权重做的旧评估已作废，只在 §6.1 末尾留一句对照。

## 1. 数据与划分

原始出处 Zenodo 5092309；本次使用 HF 镜像 `GlobalWheat/GWHD_2021` 转存的 parquet 转换版，许可以原始源站为准。数据位于 `D:\datasets\wheat\gwhd2021_yolo`，不改动原始数据。复核见 [`../P0-0-healthcheck/README.md`](../P0-0-healthcheck/README.md) 与 [`../P0-0-healthcheck/dataset-audit.json`](../P0-0-healthcheck/dataset-audit.json)；统一口径、质量清单、解释边界与变更红线见 [`../../docs/05-数据质量与口径说明.md`](../../docs/05-数据质量与口径说明.md)。本实验基于未清洗版本 `gwhd2021@2366b6be2328`。

| split | 图片 | 框 | 国家/地区（图数） | 用途 |
|---|---:|---:|---|---|
| train | 3655 | 163651 | France 2266、Switzerland 747、UK 432、Norway 180、Belgium 30（仅欧洲五国） | 训练 |
| val | 1476 | 44347 | Japan 1114、Canada 200、Australia 142、China 20 | 只用于选轮次 |
| test | 1381 | 67373 | US 605、Australia 281、Mexico 205、China 200、Japan 60、Sudan 30 | 选中检查点后只报不调 |
| 合计 | 6512 | 275371 | — | — |

全部为 1024×1024、单类 `0: wheat_head`。本实验的跨域口径是「训练只见欧洲，测试跨美澳墨中日苏丹」。加拿大在 `val`，不在 `train`。

## 2. 环境、安装与预训练权重

- 解释器：`D:\dev\sdk\anaconda3\python.exe`；Python 3.14.6。
- 安装前快照 [`../env-before.txt`](../env-before.txt)：396 行，SHA-256 `0af9dc5a5bca73b48580680631b60cd4684a4e925d5508b2dd419d43a72431ed`。其中 torch 2.15.0、torchvision 0.29.2；运行时 `torch.__version__ == 2.15.0+cpu`。
- 安装命令见 [`logs/install.log`](logs/install.log)：从阿里云 PyPI 镜像 `--no-deps` 安装 `ultralytics==8.4.265`；首次加载 `YOLO` 报 `ModuleNotFoundError: No module named 'cv2'`，再以同样方式安装 `opencv-python-headless==5.1.0.95`。`py-cpuinfo` 原本已在快照中，没有重装。
- [`env-after-ultralytics.txt`](env-after-ultralytics.txt) 相对安装前只多 `ultralytics==8.4.265`；[`env-after-deps.txt`](env-after-deps.txt) 再多 `opencv-python-headless==5.1.0.95`。安装后 `torch==2.15.0+cpu`、`torchvision==0.29.2+cpu` 未变。`pip check` 仍报告声明依赖 `nvidia-ml-py`、`opencv-python`、`ultralytics-platform`、`ultralytics-thop` 未满足；本次 CPU 训练/验证/预测实际跑通，未再补装它们。
- 预训练权重：`D:\datasets\wheat\weights\yolov8n.pt`，6534387 字节，SHA-256 `31e20dde3def09e2cf938c7be6fe23d9150bbbe503982af13345706515f2ef95`。GitHub `ultralytics/assets` v8.4.0 API 给出的 `yolov8n.pt` 是 6549796 字节、SHA-256 `f59b3d833e2ff32e194b5bb8e08d211dc7c5bdf144b90d2c8412c47ccfc83b36`；直连 Release 两次（含 5 s 后续传）分别收到 4352576、786432 字节后超时，未继续同一 URL。改用 `hf-mirror.com/Ultralytics/YOLOv8/resolve/main/yolov8n.pt`，本地 sha256 与 HF 重定向头 `X-Linked-Etag` 的 `31e20dde…f2ef95` 一致；它是 Ultralytics 官方 HF 模型仓的权重，但**与 GitHub v8.4.0 资产不是同一 SHA-256**，不能写成逐字节相同。下载记录见 [`logs/download.txt`](logs/download.txt) 与 [`logs/github-assets-v8.4.0.json`](logs/github-assets-v8.4.0.json)。权重不入 git。
- `YOLO_OFFLINE=true`；系统字体 `C:\Windows\Fonts\arial.ttf`（1045956 字节）已存在，未下载字体。首次在 `torch\lib` 与 conda `Library\bin` 各发现一份 `libiomp5md.dll`，首轮冒烟进程报 `OMP: Error #15`、exit 3、完成 0 轮。之后沿用 OMP 自己给出的 Windows 变通：`KMP_DUPLICATE_LIB_OK=TRUE`，并将 `OMP_NUM_THREADS=8`、`MKL_NUM_THREADS=8`；训练日志显示 PyTorch 8 线程。这个变通不是无风险修复，只记录为本机运行条件。

## 3. 冒烟（200 张 train，imgsz 640）

- 抽样：固定 seed 42，从 train 的 3655 张中不放回抽 200 张；同一份 smoke 数据复用原 val 1476 张做验证（D 盘硬链接，不改原数据）。样本清单 [`smoke-sample.json`](smoke-sample.json)，其文件 SHA-256 `3bb452de70dac4e066bffc8481d423176cd1033fa9fb80af3b04002d329ae56d`。新数据目录 `D:\datasets\wheat\e1_smoke_200`。
- 配置：`yolov8n.pt`、`epochs=1`、`imgsz=640`、`batch=8`、`device=cpu`、`workers=0`、`amp=False`、`cache=False`、`seed=42`、`deterministic=True`，项目目录 D 盘，`exist_ok=True`。参数归档 [`logs/smoke-args.yaml`](logs/smoke-args.yaml)。

| 尝试 | wrapper 起止（+08:00） | wrapper 耗时 | 退出 | 完成轮数 | 观察 |
|---|---|---:|---:|---:|---|
| 1 | 18:59:13–18:59:28 | 15.528 s | 3 | 0 | OMP #15，起跑前失败，见 [`logs/smoke-attempt1-omp-console.log`](logs/smoke-attempt1-omp-console.log) |
| 2 | 19:01:13–19:07:43 | 389.999 s | 0 | 1 | 去掉同一 URL 失败后，按报错改环境重跑成功 |

- 第 2 次 `results.csv`：1 轮累计 `time=234.539 s`；训练进度 25/25 batch 用 57.5 s（200 张），本轮验证 93/93 batch、1476 张用 2:57；`1 epochs completed in 0.065 hours`（约 234 s）。训练循环结束后框架又做了一次最终验证，用 2:14。整进程（含导入、建图、最终验证等）`run-finish.elapsed_seconds=377.829`，外层 wrapper 389.999 s。依据： [`logs/smoke-console.log`](logs/smoke-console.log)、[`logs/smoke-results.csv`](logs/smoke-results.csv)、[`logs/smoke-run-summary.json`](logs/smoke-run-summary.json)。

## 4. 总轮数与 CPU 基线

冒烟后按墙上时钟定轮数，不按 mAP 调轮数：

- 首个冒烟启动记为训练阶段起点 18:59:12；至基线启动前，原锚定的 3 h 预算只剩 10232 s（170.53 min）。
- 200 张训练 57.5 s，按图数线性外推全 train：`57.5 × 3655 / 200 = 1050.8 s`（约 17.5 min）。同一冒烟测到完整 val 1476 张耗时 134–177 s（最终验证 2:14，周期内首次验证 2:57）。
- 因此选 `epochs=8`；即使按较慢验证估，每轮约 20 min，预计可在剩余预算内跑完。此次选择是预算估计，不保证收敛。

基线实际命令的关键参数（完整参数以归档 YAML 为准）：

```text
scripts/train_yolo.py --model D:\datasets\wheat\weights\yolov8n.pt
  --data D:\datasets\wheat\gwhd2021_yolo\data.yaml
  --epochs 8 --imgsz 640 --batch 8 --workers 0 --seed 42
  --project D:\datasets\wheat\e1_experiments\E1-cross-domain\runs
  --name yolov8n_full_e8
```

固定：`device=cpu`、`amp=False`、`cache=False`、`exist_ok=True`、`deterministic=True`、`val=True`、`plots=True`、`save=True`、`resume=False`、`freeze=null`、`fraction=1.0`。`optimizer=auto` 在日志中解析为 `AdamW(lr=0.002, momentum=0.9)`。实际 3,011,043 个参数；从 COCO 预训练迁移 349/355 项后把 80 类头改为 1 类。未冻结主干。

参数档案分三份：

- **首段**（12-29 首次启动）：[`logs/train-args.yaml`](logs/train-args.yaml)，`model=yolov8n.pt`、`resume=false`、`optimizer=auto`、`lr0=0.01`、`max_det=null`，LF 版 SHA-256 `2fc60edae900beb59702fd685716279d8c08d80e80a9cce3d1700a75f52adbfa`。
- **续跑段**（12-30 resume-2 时 Ultralytics 用 checkpoint 内 `train_args` 重写的 run 目录 `args.yaml`）：[`logs/train-resume2-args.yaml`](logs/train-resume2-args.yaml)，LF 版 SHA-256 `4cbd50193cc481a4f9b6b587284c6651f45f995c3e963d702c5a4f7c756695c4`；D 盘原文件是 CRLF，原始字节 SHA-256 `9cdeed06a83759d69bfb57af338b7be0c53085f2809653b72307024e351b571b`，即 `metrics.json` 的 `training.args_yaml_sha256`。与首段的差异仅为 resume 自动写入的 `model` / `resume`=`<run>\weights\last.pt`、`optimizer=AdamW`、`lr0=0.002`、`max_det=300`、`warmup_bias_lr=0.0`。
- 冒烟参数：[`logs/smoke-args.yaml`](logs/smoke-args.yaml)（见 §3）。

### 4.1 全部 8 轮（只列 val，test 不参与选轮）

`results.csv` 的 `time` 列是**两次进程会话各自从 0 起的累计**：第 1–4 轮属于 12-29 首段，第 5–8 轮属于 12-30 resume-2（第 5 轮的 1918.09 s 比第 4 轮的 5742.60 s 小，不是倒退）。表中「本轮增量」为同一会话内相邻两行之差，两段不能跨段相加。

| epoch | 会话 | `results.csv` time（s，会话内累计） | 本轮增量（s） | val mAP@0.5 | val mAP@0.5:0.95 | 结果 |
|---:|---|---:|---:|---:|---:|---|
| 1 | 首段 12-29 | 1176.59 | 1176.59 | 0.78317 | 0.40609 | 完成 |
| 2 | 首段 12-29 | 2608.50 | 1431.91 | 0.82759 | 0.45132 | 完成 |
| 3 | 首段 12-29 | 3791.53 | 1183.03 | 0.84329 | 0.43481 | 完成 |
| 4 | 首段 12-29 | 5742.60 | 1951.07 | 0.85569 | 0.45653 | 完成；首段最佳（后被第 8 轮超过） |
| 5 | 续跑 12-30 | 1918.09 | 1918.09 | 0.86612 | 0.47069 | 完成 |
| 6 | 续跑 12-30 | 3344.86 | 1426.77 | 0.87056 | 0.47776 | 完成 |
| 7 | 续跑 12-30 | 4926.33 | 1581.47 | 0.88250 | 0.47448 | 完成 |
| 8 | 续跑 12-30 | 6329.90 | 1403.57 | 0.88975 | **0.47914** | 完成；val 最优 → `best.pt` |

以上为训练内 Ultralytics 验证指标，列于 [`logs/train-results.csv`](logs/train-results.csv)（LF 版 8 行数据，SHA-256 `abc520c0fa60c7c3c6cda6df728d48a39b6c490c6392cc99a44360d111323488`），并完整收入 [`metrics.json`](metrics.json) 的 `training.history`（8 行，epoch 1–8）。Ultralytics 8.4.265 的目标检测 fitness 取 mAP@0.5:0.95，最大值在第 8 轮（0.47914），所以 `best.pt` 是第 8 轮。训练收尾时 `run-finish.json` 的 `trainer_metrics` 为 P 0.9019394、R 0.8166956、mAP@0.5 0.8897028、mAP@0.5:0.95 0.4792122，与 `results.csv` 第 8 行（0.90157 / 0.81699 / 0.88975 / 0.47914）在第 4–5 位小数略有差异；训练进度统一以 `results.csv` 为准，`run-finish.json` 原文保留在 [`logs/run-finish.json`](logs/run-finish.json)（LF 版 SHA-256 `e2ee5122d56a9a1f26994bdf7b2fdf12b4c42e1370847b8fdef21fca6c92e01c`）。

训练结束后 Ultralytics 执行了 final strip：`best.pt` / `last.pt` 由第 4 轮时点的 31,770,855 字节、SHA-256 `d8a86f30…af1cbc` 变为 **6,501,482 字节**、mtime 2026-12-30 12:06:41；`best.pt` SHA-256 `5f46387c351c2b0b58d3aaf23f4155df54e877486f70bdb8da6372ea16684520`，`last.pt` SHA-256 `e0596b149b59810c08cccf4de3b51cc6dc848375aec9b4a439e4e795a8ec3b0f`。`torch.load` 只读检查两份都是 `epoch=-1`、`best_fitness=None`、`optimizer=None`、`ema=None`（已 strip，轮次与最优 fitness 读不出来，只能由 `results.csv` 推得 best 为第 8 轮）。证据：[`logs/checkpoint-info.txt`](logs/checkpoint-info.txt)。

### 4.2 两次中断与两次续跑

- **首次中断（12-29 20:56:08）**：首段进度到第 5 轮 139/457 batch 时被运行环境中断（console 最后一行 `5/8 … 139/457 … 11:28 elapsed`；驱动报告 `subprocess-local: Windows Job runner exited with exit code 1073807364 before proving its managed range empty`）。`results.csv` 没写第 5 行，没有 `run-finish.json`；139/457 只是半轮进度，不计为完成轮次。不是模型报错、不是到点正常收工。证据：[`logs/interruption.txt`](logs/interruption.txt)、[`logs/train-console.log`](logs/train-console.log)。首段训练墙钟 19:08:45–20:56:08 约 6443 s；含失败冒烟 15.528 s + 成功冒烟 389.999 s，首段合计 6848.527 s（114.14 min）。当时 `last.pt`/`best.pt` 均为第 4 轮快照（epoch=3、best_fitness=0.45653）。
- **resume-1（12-30 09:40:36 起，约 31 min 后被回收，无效）**：在 agent 后台任务中用 `scripts/run_with_deadline.py --seconds 12600` → `scripts/resume_yolo.py` 从 `last.pt` 续跑；完成了第 5 轮训练（457/457 batch），但在验证 19%（18/93 batch，console 最后写入 10:11:53）时被任务回收杀掉（退出码 -1）。第 5 轮没写进 `results.csv`、也没有保存权重（`last.pt` 仍是 12-29 20:44:40 的第 4 轮快照）。**这约 31 分钟是无效开销，不计入完成轮次，也不计入有效训练耗时。** 证据：[`logs/resume-precheck.txt`](logs/resume-precheck.txt)、[`logs/resume-attempt1-interruption.txt`](logs/resume-attempt1-interruption.txt)、[`logs/train-resume1-request.json`](logs/train-resume1-request.json)、[`logs/train-resume1-console.log`](logs/train-resume1-console.log)。
- **resume-2（12-30 10:21:02–12:09:00，有效收尾）**：改为脱离 agent 任务树的独立可见控制台，由项目工作区的 `tools/run_e1_resume.cmd` 调 `scripts/resume_yolo.py --checkpoint last.pt --request-out logs\train-resume2-request.json --finish-out D:\...\runs\yolov8n_full_e8\run-finish.json --console-log logs\train-resume2-console.log --deadline-seconds 12600`。从第 4 轮（zero-based epoch 3）续跑到第 8 轮（zero-based 7），`run-finish.json`：`finished_at=2026-12-30T12:09:00+08:00`、`elapsed_seconds=6477.793`、`resume_from_epoch_zero_based=3`、`last_epoch_zero_based=7`、`results_rows=8`。证据：[`logs/train-resume2-request.json`](logs/train-resume2-request.json)、[`logs/train-resume2-console.log`](logs/train-resume2-console.log)（261,259 字节）、[`logs/run-finish.json`](logs/run-finish.json)、[`logs/train-resume2-args.yaml`](logs/train-resume2-args.yaml)、[`scripts/resume_yolo.py`](scripts/resume_yolo.py)（SHA-256 `d452fa39cdaf7dd3aa43258f9007ff20c0a12e8a95127c3b3227c1a8ec71e985`）。
- **有效训练墙钟台账**：首段 6848.527 s（含两次冒烟）+ resume-2 6477.793 s = **13326.32 s（约 3.70 h）**；resume-1 约 31 min 无效不计；resume-1 结束到 resume-2 启动之间的 10:11:53–10:21:02 用于诊断与写启动脚本。第 5–8 轮单轮增量 1403.57–1918.09 s（约 23–32 min），均慢于首段的 18–20 min 估计（本机同时段有其它负载，评估耗时同样变慢，见 §5）。

## 5. 计数评估定义

- 模型：第 8 轮 `best.pt`（6,501,482 字节，SHA-256 `5f46387c351c2b0b58d3aaf23f4155df54e877486f70bdb8da6372ea16684520`；训练内只用 val 选出，早于任何 test 计数）。数据根 `D:\datasets\wheat\gwhd2021_yolo`。
- 固定工作点：`conf=0.25`、`iou=0.6`（预测 NMS IoU）、`imgsz=640`、`batch=8`、`device=cpu`、`max_det=1000`、`augment=False`、`stream=True`。GT 框数 = 对应 `.txt` 的非空行数，空标签即 0；预测框数 = 每张图 `len(result.boxes)`。逐图现数 train/val/test 的 GT 最大值为 129/179/190，因此 `max_det=1000` 高于 val/test 的 GT 上限，见 [`logs/gt-count-summary.txt`](logs/gt-count-summary.txt)。
- 对每张图配成 `(pred, gt)`。**MAE** = `mean(|pred−gt|)`，单位穗/图；**相对误差** = `100 × mean(|pred−gt| / max(gt,1))`，先逐图算再平均；空 GT 图分母取 1。
- **R²**：逐图 `(pred, gt)` 作带截距的一元 OLS，以 `gt` 为因变量、`pred` 为自变量，`R² = 1 − SSE/SST = Pearson r²`。不是把全 split 的 pred/gt 求和后算集合聚合 R²。斜率/截距一并保存。
- 脚本：[`scripts/evaluate_counts.py`](scripts/evaluate_counts.py)，SHA-256 `3285e1c1701f24e37dae5b5e1dc94b986940921b10ead95a2092091775f209b4`（未改）；逐图 2857 行见 [`per-image-counts.csv`](per-image-counts.csv)，LF 版 SHA-256 `5ebf3297c61871cda8357094910aa24b06bfbca8d711e2091a65b8c100e16ad2`（`metrics.json` 的 `pairs_csv.sha256` 与此一致）。证据日志 [`logs/eval-count-console-ep8.log`](logs/eval-count-console-ep8.log)、[`logs/eval-count-run-summary-ep8.json`](logs/eval-count-run-summary-ep8.json)：wrapper 14:29:01–14:52:45、`elapsed_seconds=1423.606`、exit 0、未超时；脚本内 `evaluation_wall_seconds=1383.178`（val 732.486 s、test 650.505 s；比 12-29 的 1621 s 快，不是训练耗时）。另用只读 `scripts/recheck_counts.py` 从逐图 CSV 独立重算 n、GT/pred 总数、MAE、相对误差、R²、斜率、截距，val/test 共 16 项全部 PASS、`TOTAL rows=2857`，见 [`logs/metrics-recheck.txt`](logs/metrics-recheck.txt)。

## 6. 结果

### 6.1 固定工作点逐图计数（主结果，第 8 轮 best.pt）

| split | 图数 | GT 框 | pred 框 | MAE（穗/图） | 平均相对误差 | 逐图回归 R² | 斜率（gt~pred） | 截距 | 平均 pred−gt |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| val | 1476 | 44347 | 40998 | 3.807 | 12.962% | 0.841269 | 1.245700 | −4.555692 | −2.268970 |
| test | 1381 | 67373 | 46708 | 15.762 | 54.590% | 0.815398 | 1.191182 | 8.497660 | −14.963794 |

全精度、最大绝对误差（val 68、test 86）、每 split 耗时与速度见 [`metrics.json`](metrics.json)（生成于 `2026-12-30T14:52:17+08:00`，脚本 SHA-256 在 `script.sha256`；LF 版文件 SHA-256 `c1d141779686e41ee10b007691c8e3a65c70f70921fa666137a3829b37330c2d`，8,535 字节；其中 `training.completed_epochs=8`、`training.requested_epochs=8`、`training.best_epoch_by_val_fitness=8`、`training.history` 8 行、`model.sha256` 为上面的 `5f4638…`）。预测总框数 val 40998 / test 46708，较 GT 44347 / 67373 偏低；test 平均每图少 14.96 穗（val 少 2.27 穗）。test 明显更差，只作外域报告，未据此调阈值、轮次或检查点。该数字是**穗检测计数**，不是产量，也不是实收测产。

与 12-29 第 4 轮权重旧快照的对照（旧快照已作废，只在本段与 git 历史、旧日志 `logs/eval-count-console.log` 中保留）：val MAE 4.638→3.807、相对误差 15.437%→12.962%、R² 0.7838→0.8413；test MAE 18.248→15.762、相对误差 78.150%→54.590%、R² 0.6920→0.8154。

### 6.2 检测指标（与计数工作点分开）

训练内 val 第 8 轮（`results.csv` 第 8 行）：Precision 0.90157、Recall 0.81699、mAP@0.5 = 0.88975、mAP@0.5:0.95 = 0.47914；协议为 Ultralytics 训练验证默认。这与上面 `conf=0.25, iou=0.6` 的计数工作点不是同一协议。

在第 8 轮检查点选定后，另用 Ultralytics 验证器只读评估一次 test（[`detection-test-metrics.json`](detection-test-metrics.json)，生成于 `2026-12-30T14:55:43+08:00`，LF 版 SHA-256 `0ce35649e731c8ab5c2f4dbe2a70d4befd3d3f740c2ed435197359bdda09aa57`；脚本 SHA-256 `2a19af58c34c38650e50bfb4a6aa2397dbd5c556e43c6dd4a7e2a8591c54cdc9`，未改）。该补充协议为 `conf=0.001`、NMS `iou=0.7`、`max_det=300`、`imgsz=640`、`batch=8`、`workers=0`、CPU、无 TTA；它是 mAP 的 Ultralytics 验证默认，不是用 test 调参：

| 检测评估（与计数工作点分开） | Precision(B) | Recall(B) | mAP@0.5 | mAP@0.5:0.95 | 评估耗时 |
|---|---:|---:|---:|---:|---:|
| val，第 8 轮训练内（Ultralytics 默认） | 0.90157 | 0.81699 | 0.88975 | 0.47914 | 训练内，单轮含验证的增量见 4.1 |
| test，选定 best.pt 后补评 | 0.779903 | 0.582586 | 0.646959 | 0.288993 | 脚本 159.109 s；wrapper 178.509 s |

test 验证器进度日志的 `Instances=67372`，与按标签非空行现数的 GT 67373 相差 1 个框；mAP 用验证器内部过滤后的统计，而上面的计数指标按题目规定逐图直接数标签行，两者不混用。证据：[`logs/eval-detection-console-ep8.log`](logs/eval-detection-console-ep8.log)、[`logs/eval-detection-run-summary-ep8.json`](logs/eval-detection-run-summary-ep8.json)（14:52:46–14:55:45，wrapper `elapsed_seconds=178.509`、exit 0）、[`scripts/evaluate_detection.py`](scripts/evaluate_detection.py)；框架产物目录 `D:\datasets\wheat\e1_experiments\E1-cross-domain\eval_detection\det_test`。作为对照，第 4 轮旧快照的 test 检测为 P 0.659510 / R 0.480241 / mAP@0.5 0.519531 / mAP@0.5:0.95 0.200056（已作废）。

## 7. 局限与下一步

- **未清洗数据版本声明**：本文件全部结果基于未清洗数据版本 `gwhd2021@2366b6be2328`（`D:\datasets\wheat\gwhd2021_yolo`，`split.method: preset`）；统一口径、质量清单、解释边界与数据变更红线见 [`../../docs/05-数据质量与口径说明.md`](../../docs/05-数据质量与口径说明.md)，2026-12-30 只读复核见 [`../P0-0-healthcheck/data-quality-audit.md`](../P0-0-healthcheck/data-quality-audit.md)。
- **数据质量问题及量化影响（均在 test 侧，未清洗）**：19 个越界框（5 张 test 图，超出 1–46 px；根因是旧版 `prepare_gwhd2021.py` 把 `cx/cy` 与 `w/h` 分别 clamp 到 `[0,1]`，未按外接矩形裁切；train/val 无此问题；v1 标签框数仍为 67,373（旧 clamp 保留全部框），修复脚本另生成的 v2 候选会丢弃其中 7 个完全在图外的框（test→67,366），见 docs/05 §4.2；对 mAP 影响极小）；3 个超小框（1×3、40×1、1×30 px，2 张 test 图）；1 对重复图（test 内 MD5 相同 `2b0001a1…`：`12906c…` 标 0 框、`d747d8…` 标 1 框，同图两种标注矛盾；在计数评估中两行绝对误差合计 1/21,767，占 0.0046%）；125 张空标注图（train 50 / val 28 / test 47）。空图按背景处理但仍计入逐图 MAE/相对误差分母（相对误差分母取 `max(gt,1)`），实测空图只占 split 总绝对误差 val 0.4271%（MAE 贡献 0.01626/3.807）、test 0.9280%（0.14627/15.762）；现有 E1 指标可用，但论文“局限”需带此说明。
- **检测评估与计数口径不混用**：test 检测日志 `Instances=67372` 与按标签非空行现数的 GT 67,373 差 1 框，是验证器内部过滤所致（见 §6.2）；mAP 与计数指标各按各的定义，不能互相换算。
- **划分结构带来的解释边界**：train 只有欧洲五国（France 2,266 占 62.0%、Switzerland 747、UK 432、Norway 180、Belgium 30；train 内最小域 Arvalis_8 20 张，全数据集最小域为 val 的 UQ_3 14 张），模型没见过中国、美国、澳大利亚、墨西哥、苏丹等域，E1 只能叫跨域基线，不能用来证明国内麦田效果（国内效果靠 E2/E3 本地自采数据）。val 与 test 并不按国家互斥：澳大利亚（UQ_1–6 vs UQ_7–11）、中国（NAU_1 vs NAU_2/3）、日本（Utokyo_1–3 vs Ukyoto_1）两边都有；准确说法是“按采集域/场次不重叠”（val∩test 的 domain 交集为空），不是“test 全是没见过的国家”。val 的 75.5%（1,114/1,476）是日本图，且全部来自 Utokyo 的 3 个域（Utokyo_1 538、Utokyo_2 456、Utokyo_3 120），因此“用 val 选出的第 8 轮 best.pt、val mAP 0.89”主要反映日本域表现；写“泛化能力”时要带边界条件。test 中的 200 张中国图不能用于微调或调参。
- 8/8 轮按预算截断完成，**不等于收敛或最优**：第 5–8 轮 val mAP@0.5:0.95 在 0.47069 → 0.47776 → 0.47448 → 0.47914 间平台波动；没有加练到 50 轮（按本次每轮 23–32 min 估，再练 42 轮约 16–22 h CPU）。跨域差距仍明显：test 平均相对误差 54.590%、pred 平均少 14.96 穗/图，说明“欧洲五国训练见到的域”到“多国 test”仍有明显差距；这里只报告基线，不提出未验证的改进结论。
- 两份权重已被 Ultralytics final strip（`epoch=-1`、`best_fitness=None`、`optimizer=None`、`ema=None`），**不能再从它们 resume 续训**；若以后要跑 50 轮，只能以 `yolov8n.pt` 从 COCO 预训练权重新开新实验目录（约 16–22 h CPU），不是从本 run 接着练。
- 预训练权重来自官方 HF 仓且校验匹配该仓 ETag，但与 GitHub v8.4.0 资产哈希不同；重构环境时要按本记录的 sha256 核验，不要写“与 GitHub v8.4.0 字节相同”。
- 本机使用 `KMP_DUPLICATE_LIB_OK=TRUE` 变通，且 `pip check` 有未满足的声明依赖。结果是在当前 Windows/Anaconda 环境实测；正式复现建议独立 venv 重跑验证。本次评估墙钟与 12-29 有快有慢（计数脚本内 1383 s vs 1621 s；其中 val 732 s vs 474 s 更慢、test 651 s vs 1108 s 更快），说明单次墙钟受同机负载影响，不能当性能基准。
- 源数据保护：Ultralytics 扫描时会在 `D:\datasets\wheat\gwhd2021_yolo\labels\` 自动写标签缓存。12-29 22:38:40 首次清理 3 个缓存；续跑时 12-30 09:43:13 / 09:44:18 又写入 `train.cache`（4,069,331 字节）/ `val.cache`（1,204,845 字节）；12-30 14:55:44 评估全部结束后经 `tools/run_e1_eval_ep8.cmd` 再清一次（评估期间未出现 `test.cache`）。清理后缓存 0、`*.txt` 计数仍为 3655/1476/1381、`data.yaml` SHA-256 `39d45827722e60d00f249bbb64fdf2350f92761069443b082cb6b7af1d0e5c59` 未变，见 [`logs/dataset-cache-cleanup.txt`](logs/dataset-cache-cleanup.txt)。没有重写原始图像、标签文本、parquet 或 yaml。
- 下一步（需用户选择）：A. 收下 8 轮结果作为 E1 最终口径（建议；正式实验若要 50 轮需另给预算并开新目录）；B. 把本次 `best.pt` 接入 `vision/wheat_vision/detector.py` 与 `/detect`（权重仍不入库）；C. P1 数据任务（FIP 1.0 校核 k=0.85、倒伏数据等）与本地自采图像。E2、E3、E5 尚未开始。

## 8. 数据与代码位置

- 原数据（只读）：`D:\datasets\wheat\gwhd2021_yolo`；原始 parquet：`D:\datasets\wheat\gwhd2021_parquet`。
- 冒烟子集（硬链接）：`D:\datasets\wheat\e1_smoke_200`。
- 预训练权重：`D:\datasets\wheat\weights\yolov8n.pt`（不入库）。
- 冒烟输出：`D:\datasets\wheat\e1_experiments\E1-cross-domain\runs\smoke200_yolov8n_640_e1_ompfix`。
- 基线输出：`D:\datasets\wheat\e1_experiments\E1-cross-domain\runs\yolov8n_full_e8`：`weights/best.pt`（6,501,482 字节，SHA-256 `5f46387c…84520`）与 `weights/last.pt`（6,501,482 字节，SHA-256 `e0596b14…3b0f`）不入库，记录在 [`logs/checkpoint-info.txt`](logs/checkpoint-info.txt)；同目录有 `results.csv`、`run-finish.json`（副本 `logs/run-finish.json`）、`run-request.json`、`args.yaml`（副本 `logs/train-resume2-args.yaml`）、`results.svg`、`BoxP/R/F1/PR_curve.svg`、`confusion_matrix(.normalized).svg`、`labels.jpg`、`val_batch0-2_{labels,pred}.jpg`、`train_batch0-2.jpg`。
- 第 8 轮评估输出：仓库内 `metrics.json`、`per-image-counts.csv`、`detection-test-metrics.json`、`logs/eval-count-console-ep8.log`、`logs/eval-count-run-summary-ep8.json`、`logs/eval-detection-console-ep8.log`、`logs/eval-detection-run-summary-ep8.json`、`logs/metrics-recheck.txt`；检测评估框架产物 `D:\datasets\wheat\e1_experiments\E1-cross-domain\eval_detection\det_test`（不入库）。
- 续跑证据：`logs/resume-precheck.txt`、`logs/resume-attempt1-interruption.txt`、`logs/train-resume1-request.json`、`logs/train-resume1-console.log`、`logs/train-resume2-request.json`、`logs/train-resume2-args.yaml`、`logs/train-resume2-console.log`、`logs/run-finish.json`；脚本 `scripts/resume_yolo.py`。启动器 `tools/run_e1_resume.cmd`（续跑）、`tools/run_e1_eval_ep8.cmd`（第 8 轮重评）与 `tools/watch_e1_progress.ps1` 在毕设工作区 `tools/`，不在本仓库内。
- 仓库证据：`experiments/E1-cross-domain/{README.md,metrics.json,per-image-counts.csv,smoke-sample.json,env-after-*.txt,detection-test-metrics.json,logs/,scripts/}`；所有运行产物与权重大文件不入 git。

## 9. M2 指标补算（2026-12-31，仅用 8 轮预实验 CSV 校验脚本，非正式结果）

> 2026-12-31 统一口径：正式结果以 120 轮 GPU 的 `experiments/E1-main-120/per-image-counts.csv` 与 `experiments/E6-compare/per-image-counts.csv` 为准；本节仅为 8 轮 CPU 预实验的脚本校验与展示，不改 `metrics.json`、`per-image-counts.csv`、`detection-test-metrics.json` 与评估协议，也不作为论文最终主结果。

- 脚本：[`../gpu120/scripts/compute_metrics_extra.py`](../gpu120/scripts/compute_metrics_extra.py)（零训练、零推理，只读逐图 CSV）。
- 输出：[`metrics-extra.json`](metrics-extra.json)、[`bin-error-by-density.svg`](bin-error-by-density.svg)（`scope = pre_experiment_validation_only_not_final`）。
- 定义：按每图真实穗数 `gt_count` 分档；`MAE = mean(|pred−gt|)`、`RMSE = sqrt(mean((pred−gt)²))`、平均相对误差 `100×mean(|pred−gt|/max(gt,1))`、平均有符号误差 `mean(pred−gt)`（正值为高估）。
- 分档规则（D2）：原始 5 档 `0-20 / 21-40 / 41-60 / 61-80 / >80` 全部保留在 `raw_bins`；`n<20` 的档与相邻档合并，两 split 共用合并报告档 `0-20 / 21-40 / 41-60 / >60`。本预实验中 val 的 `61-80` 档 n=15（<20），与 `>80`（n=31）合并为 `>60`；test 原始各档 n 均≥162，无 <20 的档，但为横向可比仍共用同一合并档。
- 与现有 `metrics.json` 交叉核对：val/test 的 `n_images`、`mae_per_image`、`mean_signed_error_pred_minus_gt` 全部一致（`consistency_with_count_metrics.ok = true`）；分档加权 MAE 与 RMSE 回算与整体值一致。

| split | 总体 n | MAE（穗/图） | RMSE（穗/图） | 平均相对误差 | 平均有符号误差（pred−gt） |
|---|---:|---:|---:|---:|---:|
| val | 1476 | 3.807 | 8.210 | 12.962% | −2.269 |
| test | 1381 | 15.762 | 19.680 | 54.590% | −14.964 |

| split | 合并档 | n | MAE | RMSE | 平均相对误差 | 平均有符号误差（pred−gt） |
|---|---|---:|---:|---:|---:|---:|
| val | 0-20 | 257 | 2.066 | 3.157 | 26.169% | −0.541 |
| val | 21-40 | 1073 | 2.551 | 4.195 | 8.644% | −0.873 |
| val | 41-60 | 100 | 8.790 | 12.831 | 18.542% | −8.010 |
| val | >60 | 46 | 32.000 | 36.588 | 27.777% | −32.000 |
| test | 0-20 | 204 | 6.186 | 8.979 | 184.187% | −1.794 |
| test | 21-40 | 353 | 11.878 | 13.694 | 37.460% | −11.499 |
| test | 41-60 | 412 | 15.129 | 17.238 | 30.564% | −15.017 |
| test | >60 | 412 | 24.464 | 28.294 | 29.123% | −24.400 |

说明：test 的 `0-20` 档平均相对误差 184.187% 源于分母取 `max(gt,1)` 且该档含空标注/极低真值图；这是既有 E1 相对误差定义，不改口径、不剔除样本。原始 5 档（含 val `61-80` n=15、`>80` n=31；test `61-80` n=250、`>80` n=162）完整数值见 [`metrics-extra.json`](metrics-extra.json) 的 `raw_bins`。

![E1 8 轮 CPU 预实验分档误差图（仅脚本校验）](bin-error-by-density.svg)

正式 120 轮结果回传后，对两组各自执行同一脚本（示例）：

```powershell
python experiments/gpu120/scripts/compute_metrics_extra.py `
  --csv experiments/E1-main-120/per-image-counts.csv `
  --metrics-json experiments/E1-main-120/count-metrics.json `
  --out experiments/E1-main-120/metrics-extra.json `
  --chart-out experiments/E1-main-120/bin-error-by-density.svg `
  --label "E1-main-120（YOLOv8n，GPU 120 轮）：按真实穗数分档的计数误差" `
  --scope formal
```
