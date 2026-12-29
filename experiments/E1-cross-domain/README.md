# E1 跨域基线：YOLOv8n · GWHD 2021 · CPU

> 状态：**部分完成**。请求训练 8 轮，实际完成 4 轮；第 5 轮在 139/457 个 batch 处被运行环境中断。没有把第 5 轮计入，也没有把未完成训练写成“收敛”。以下指标来自中断时可用的最优检查点 `best.pt`（第 4 轮结束，按 val 选出）的重新评估。

## 1. 数据与划分

原始出处 Zenodo 5092309；本次使用 HF 镜像 `GlobalWheat/GWHD_2021` 转存的 parquet 转换版，许可以原始源站为准。数据位于 `D:\datasets\wheat\gwhd2021_yolo`，不改动原始数据。复核见 [`../P0-0-healthcheck/README.md`](../P0-0-healthcheck/README.md) 与 [`../P0-0-healthcheck/dataset-audit.json`](../P0-0-healthcheck/dataset-audit.json)。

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
- 因此选 `epochs=8`；即使按较慢验证估，每轮约 20 min，预计可在剩余预算内跑完。此次选择是预算估计，不保证收敛。运行参数见 [`logs/train-args.yaml`](logs/train-args.yaml)（SHA-256 `2fc60edae900beb59702fd685716279d8c08d80e80a9cce3d1700a75f52adbfa`）。

基线实际命令的关键参数（完整参数以归档 YAML 为准）：

```text
scripts/train_yolo.py --model D:\datasets\wheat\weights\yolov8n.pt
  --data D:\datasets\wheat\gwhd2021_yolo\data.yaml
  --epochs 8 --imgsz 640 --batch 8 --workers 0 --seed 42
  --project D:\datasets\wheat\e1_experiments\E1-cross-domain\runs
  --name yolov8n_full_e8
```

固定：`device=cpu`、`amp=False`、`cache=False`、`exist_ok=True`、`deterministic=True`、`val=True`、`plots=True`、`save=True`、`resume=False`、`freeze=null`、`fraction=1.0`。`optimizer=auto` 在日志中解析为 `AdamW(lr=0.002, momentum=0.9)`。实际 3,011,043 个参数；从 COCO 预训练迁移 349/355 项后把 80 类头改为 1 类。未冻结主干。

### 4.1 已完成轮次（只列 val，test 不参与选轮）

| epoch | `results.csv` 累计 time（s） | 本轮增量（s） | val mAP@0.5 | val mAP@0.5:0.95 | 结果 |
|---:|---:|---:|---:|---:|---|
| 1 | 1176.59 | 1176.59 | 0.78317 | 0.40609 | 完成 |
| 2 | 2608.50 | 1431.91 | 0.82759 | 0.45132 | 完成 |
| 3 | 3791.53 | 1183.03 | 0.84329 | 0.43481 | 完成 |
| 4 | 5742.60 | 1951.07 | 0.85569 | **0.45653** | 完成；val 最优 |

以上为训练内 Ultralytics 验证指标，列于 [`logs/train-results.csv`](logs/train-results.csv)，并完整收入 [`metrics.json`](metrics.json) 的 `training.history`。Ultralytics 8.4.265 的目标检测 fitness 取 mAP@0.5:0.95，所以 `best.pt` 是第 4 轮。`best.pt` 与 `last.pt` 字节完全相同，均为 31,770,855 字节，SHA-256 `d8a86f30a3306407759a2f32fff0962b16714f92feb6caa9db28159bb9af1cbc`；`torch.load` 只读检查的 `epoch=3`（从 0 计数，即第 4 轮结束）、`best_fitness=0.45653`。证据：[`logs/checkpoint-info.txt`](logs/checkpoint-info.txt)。

### 4.2 第 5 轮中断与预算台账

- 中断点：console 最后一行是 `5/8 … 139/457 … 11:28 elapsed`；日志最后写入时间 20:56:08。之后 `results.csv` 没有第 5 行，目录没有 `run-finish.json`，`train-run-summary.json` 也没有生成。139/457 只是半轮进度，**不计为完成轮次**。
- 21:54:47 恢复检查：无 Python 进程、无后台 job；4 行结果与第 4 轮 checkpoint 可读。驱动工具报告 `subprocess-local: Windows Job runner exited with exit code 1073807364 before proving its managed range empty`。因此是执行环境中断，不是模型报错、不是到点正常收工，也不能据此断言是网络故障。证据：[`logs/interruption.txt`](logs/interruption.txt)。
- 已用训练时间：失败冒烟 15.528 s + 成功冒烟 389.999 s + 基线 19:08:45–20:56:08 的 6443 s = **6848.527 s（114.14 min）**；从首次冒烟启动到基线最后日志是 7016 s（116.93 min，含诊断间隙）。若只计进程存活时间，原 3 h 上限剩余约 3951.5 s（65.86 min）；若按墙上时钟锚点，中断时只剩 3784 s（63.07 min），而原锚点 21:59:12 在恢复时已只剩约 4.4 min。**没有自动重启或续跑**，避免与原目录冲突以及超预算；若用户要续跑，应另给明确的新预算与授权。已做的只是对第 4 轮既有 checkpoint 的只读评估，不训练、不改权重。

## 5. 计数评估定义

- 模型：上述第 4 轮 `best.pt`（在训练内只用 val 选出，早于任何 test 计数）。数据根 `D:\datasets\wheat\gwhd2021_yolo`。
- 固定工作点：`conf=0.25`、`iou=0.6`（预测 NMS IoU）、`imgsz=640`、`batch=8`、`device=cpu`、`max_det=1000`、`augment=False`、`stream=True`。GT 框数 = 对应 `.txt` 的非空行数，空标签即 0；预测框数 = 每张图 `len(result.boxes)`。逐图现数 train/val/test 的 GT 最大值为 129/179/190，因此 `max_det=1000` 高于 val/test 的 GT 上限，见 [`logs/gt-count-summary.txt`](logs/gt-count-summary.txt)。
- 对每张图配成 `(pred, gt)`。**MAE** = `mean(|pred−gt|)`，单位穗/图；**相对误差** = `100 × mean(|pred−gt| / max(gt,1))`，先逐图算再平均；空 GT 图分母取 1。
- **R²**：逐图 `(pred, gt)` 作带截距的一元 OLS，以 `gt` 为因变量、`pred` 为自变量，`R² = 1 − SSE/SST = Pearson r²`。不是把全 split 的 pred/gt 求和后算集合聚合 R²。斜率/截距一并保存。
- 脚本：[`scripts/evaluate_counts.py`](scripts/evaluate_counts.py)，SHA-256 `3285e1c1701f24e37dae5b5e1dc94b986940921b10ead95a2092091775f209b4`；逐图 2857 行见 [`per-image-counts.csv`](per-image-counts.csv)，SHA-256 `d18699381f0fa3441db074b3bc1a4a62b012e6f7445590345c8f55e0337ec7cd`。证据日志 [`logs/eval-count-console.log`](logs/eval-count-console.log)、[`logs/eval-count-run-summary.json`](logs/eval-count-run-summary.json)。一次评估实际用了 1621.441 s（val 473.826 s、test 1107.654 s，受本机限速影响；不是训练耗时）。另用只读 `scripts/recheck_counts.py` 从逐图 CSV 独立重算 n、GT/pred 总数、MAE、相对误差、R²、斜率、截距，val/test 全部 PASS，见 [`logs/metrics-recheck.txt`](logs/metrics-recheck.txt)。

## 6. 结果

### 6.1 固定工作点逐图计数（主结果）

| split | 图数 | GT 框 | pred 框 | MAE（穗/图） | 平均相对误差 | 逐图回归 R² | 斜率（gt~pred） | 截距 | 平均 pred−gt |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| val | 1476 | 44347 | 39025 | 4.638 | 15.437% | 0.783754 | 1.227078 | −2.398174 | −3.605691 |
| test | 1381 | 67373 | 44647 | 18.248 | 78.150% | 0.691968 | 1.089175 | 13.573214 | −16.456191 |

全精度、最大绝对误差与耗时等见 [`metrics.json`](metrics.json)（生成于 `2026-12-29T22:21:58+08:00`，脚本 SHA-256 在文件 `script.sha256`；证据归档的 LF 版本文件 SHA-256 `2f8840fc5716bfe3cd2d5fa8c6ee0d969a1b3d08897f4dccfac90c95212a2e26`）。val/test 的预测总框数分别为 39025/44647，较 GT 44347/67373 偏低；test 明显更差，只作外域报告，未据此调阈值、轮次或检查点。该数字是**穗检测计数**，不是产量，也不是实收测产。

### 6.2 检测指标（与计数工作点分开）

训练内 val 的第 4 轮：mAP@0.5 = 0.85569、mAP@0.5:0.95 = 0.45653，协议为 Ultralytics 训练验证默认。这与上面 `conf=0.25, iou=0.6` 的计数工作点不是同一协议。

在第 4 轮检查点选定后，另用 Ultralytics 验证器只读评估一次 test（[`detection-test-metrics.json`](detection-test-metrics.json)，生成于 `2026-12-29T22:35:27+08:00`，SHA-256 `76a60b1a386722dd43739962a5d167437ba7ca1b0df362bda85b7e09c916bcd5`；脚本 SHA-256 `2a19af58c34c38650e50bfb4a6aa2397dbd5c556e43c6dd4a7e2a8591c54cdc9`）。该补充协议为 `conf=0.001`、NMS `iou=0.7`、`max_det=300`、`imgsz=640`、`batch=8`、`workers=0`、CPU、无 TTA；它是 mAP 的 Ultralytics 验证默认，不是用 test 调参：

| 检测评估（与计数工作点分开） | Precision(B) | Recall(B) | mAP@0.5 | mAP@0.5:0.95 | 评估耗时 |
|---|---:|---:|---:|---:|---:|
| val，第 4 轮训练内（Ultralytics 默认） | 0.88236 | 0.76801 | 0.85569 | 0.45653 | 训练内，单轮含验证的增量见 4.1 |
| test，选定 best.pt 后补评 | 0.659510 | 0.480241 | 0.519531 | 0.200056 | 脚本 723.609 s；wrapper 760.039 s |

test 验证器进度日志的 `Instances=67372`，与按标签非空行现数的 GT 67373 相差 1 个框；mAP 用验证器内部过滤后的统计，而上面的计数指标按题目规定逐图直接数标签行，两者不混用。证据：[`logs/eval-detection-console.log`](logs/eval-detection-console.log)、[`logs/eval-detection-run-summary.json`](logs/eval-detection-run-summary.json)、[`scripts/evaluate_detection.py`](scripts/evaluate_detection.py)。

## 7. 局限与下一步

- 只完成 4/8 轮，不能声称收敛或最优；更不能把 val 好成绩当作跨域田间泛化。test 平均相对误差 78.150% 说明“欧洲五国训练见到的域”到“多国 test”存在明显差距；这里只报告基线，不提出未验证的改进结论。
- 预训练权重来自官方 HF 仓且校验匹配该仓 ETag，但与 GitHub v8.4.0 资产哈希不同；重构环境时要按本记录的 sha256 核验，不要写“与 GitHub v8.4.0 字节相同”。
- 本机使用 `KMP_DUPLICATE_LIB_OK=TRUE` 变通，且 `pip check` 有未满足的声明依赖。结果是在当前 Windows/Anaconda 环境实测；正式复现建议独立 venv 重跑验证。
- 源数据保护：Ultralytics 扫描时自动在 `D:\datasets\wheat\gwhd2021_yolo\labels\` 写过 `train.cache`（19:08:55）、`val.cache`（19:08:56）、`test.cache`（22:23:53），是本次运行产生的框架缓存，不是原始发布内容。22:38:40 已只删除这 3 个缓存；之后 `*.txt` 计数仍为 3655/1476/1381、缓存文件 0、`data.yaml` SHA-256 未变，见 [`logs/dataset-cache-cleanup.txt`](logs/dataset-cache-cleanup.txt)。没有重写原始图像、标签文本、parquet 或 yaml。
- 下一步（需用户选择）：A. 按现有 4 轮结果收下基线，不再训练；B. 明确追加预算后从 `last.pt`（第 4 轮完整状态）续跑，而不是重开新实验/覆盖此目录；C. 后续正式实验再考虑 50 轮、早停和独立环境。P1 数据任务尚未开始，等待用户明确指令。

## 8. 数据与代码位置

- 原数据（只读）：`D:\datasets\wheat\gwhd2021_yolo`；原始 parquet：`D:\datasets\wheat\gwhd2021_parquet`。
- 冒烟子集（硬链接）：`D:\datasets\wheat\e1_smoke_200`。
- 预训练权重：`D:\datasets\wheat\weights\yolov8n.pt`（不入库）。
- 冒烟输出：`D:\datasets\wheat\e1_experiments\E1-cross-domain\runs\smoke200_yolov8n_640_e1_ompfix`。
- 基线输出：`D:\datasets\wheat\e1_experiments\E1-cross-domain\runs\yolov8n_full_e8`；`weights/best.pt`、`last.pt` 不入库，记录 SHA-256。
- 仓库证据：`experiments/E1-cross-domain/{README.md,metrics.json,per-image-counts.csv,smoke-sample.json,env-after-*.txt,logs/,scripts/}`；所有运行产物与权重大文件不入 git。
