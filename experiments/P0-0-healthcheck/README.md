# P0-0 开工体检（2026-12-29）

## 路径校正与唯一性

- 开工时用户给出的 `C:\Users\Alan worker\WorkBuddy\毕设与简历\wheat-yield-system` 与同目录下的 `wheat-data\毕设数据清单.md`：`Test-Path = False`，旧路径不存在，未创建替代副本。
- 实际仓库：`C:\Users\Alan worker\WorkBuddy\小麦产量预估毕设\wheat-yield-system`。
- 实际清单：`C:\Users\Alan worker\WorkBuddy\小麦产量预估毕设\wheat-data\毕设数据清单.md`。
- 对 `C:\Users\Alan worker` 与 `D:\` 做精确名称扫描（跳过 `AppData`、`node_modules`、`.git`、`.venv`、`site-packages`、`dist`、`build`、`.next`、`.cache` 与重解析点，耗时 64.4 s）：`wheat-yield-system` 1 个、`毕设数据清单.md` 1 个、`prepare_gwhd2021.py` 1 个，均在上述实际位置。

## Git 与磁盘（写入任何本任务文件之前）

```text
$ git -C <实际仓库> rev-parse HEAD
420ff886ac1f95541296e6e6b72d17de4ca1af5c
$ git -C <实际仓库> branch --show-current
main
$ git -C <实际仓库> status --short
（空）
```

- C: 已用 179.55 GB，可用 20.45 GB（`Get-PSDrive`）。
- D: 已用 388.54 GB，可用 63.10 GB（`Get-PSDrive`）。

## Python 与环境快照

- 解释器：`D:\dev\sdk\anaconda3\python.exe`。
- `python -V`：`Python 3.14.6`；`pip 26.1.2 from D:\dev\sdk\anaconda3\Lib\site-packages\pip (python 3.14)`。
- 安装前快照：[`experiments/env-before.txt`](../env-before.txt)，396 行，SHA-256 `0af9dc5a5bca73b48580680631b60cd4684a4e925d5508b2dd419d43a72431ed`（写入时间 2026-12-29 18:40:50 +08:00）。
- 快照中的直接版本：`torch==2.15.0`、`torchvision==0.29.2`；运行时 `torch.__version__ == 2.15.0+cpu`。pandas 3.0.3、pyarrow 23.0.1、Pillow 12.3.0。
- `C:\Temp\yoloenv`、工作区内 `yolo-demo`（实际位置为 `C:\Users\Alan worker\WorkBuddy\毕设与简历\yolo-demo`）与 `experiments/` 的 `.pt` 扫描：0 个。
- 用户给出的 `C:\Temp\yolo-demo` 不存在；实际发现的同名 `yolo-demo` 在上述位置，亦无 `.pt`。

## 各源一次 HEAD（curl --head，10 s 超时，不跟随重定向）

| URL | HTTP | curl time_total | 备注 |
|---|---:|---:|---|
| `https://github.com/ultralytics/ultralytics` | 200 | 1.696615 s | GitHub 网页可达 |
| `https://api.github.com/repos/ultralytics/ultralytics` | 200 | 0.776891 s | GitHub API 可达 |
| `https://hf-mirror.com/api/models/PheniX-Lab/FoMo4Wheat` | 200 | 0.916003 s | HF 镜像 API 可达 |
| `https://zenodo.org/api/records/5092309` | 000 | 0.046802 s | curl (6) Could not resolve host: zenodo.org；本次采样 DNS 失败 |
| `https://www.research-collection.ethz.ch/` | 200 | 2.907208 s | ETH 馆藏站点可达 |
| `https://pypi.tuna.tsinghua.edu.cn/simple/ultralytics/` | 403 | 0.269677 s | 此 HEAD 请求被拒，尚不能据此判断安装源可用性 |

连接性仅代表 2026-12-29 单次采样；Zenodo 的 DNS 失败未在体检阶段重试。

## GWHD 2021 实测复核

- 独立脚本 [`verify_dataset.py`](verify_dataset.py) 只读扫描 `D:\datasets\wheat\gwhd2021_yolo`，结果写入 [`dataset-audit.json`](dataset-audit.json)（`checked_at = 2026-12-29T18:41:49+08:00`）。
- `train`：3655 图 / 3655 标签 / 163651 框 / 50 个空标签文件；`val`：1476 图 / 1476 标签 / 44347 框 / 28 个空标签；`test`：1381 图 / 1381 标签 / 67373 框 / 47 个空标签。
- 合计：6512 图、6512 标签、275371 框、125 个空标签；图/标签名称不匹配 0；非 1024×1024 的图 0；非法行 0；越界或零面积框 0；类别只有 `0`。
- `gwhd2021_metadata.csv`：6512 行，`sum(n_heads)=275371`，逐行与标签行数不一致 0。
- 国家分布：`train` France 2266、Switzerland 747、UK 432、Norway 180、Belgium 30（仅欧洲五国）；`val` Japan 1114、Canada 200、Australia 142、China 20；`test` US 605、Australia 281、Mexico 205、China 200、Japan 60、Sudan 30。
- `data.yaml` SHA-256：`39d45827722e60d00f249bbb64fdf2350f92761069443b082cb6b7af1d0e5c59`。

## 2026-12-30 数据质量复核补充（只读，不改旧证据）

- 上面第 50 行的“越界或零面积框 0”只对**归一化数值**（`cx/cy/w/h` 均在 `[0,1]`）成立，不代表像素外接矩形不越界。按像素坐标 `x1=(cx−w/2)·W …` 复核，实测 **19 个越界框 / 5 张 test 图**（超出 1–46 px，train/val 为 0，根因是旧版 `prepare_gwhd2021.py` 分别 clamp `cx/cy` 与 `w/h`）；另有 **3 个超小框 / 2 张 test 图**（1×3、40×1、1×30 px）、**1 对 test 重复图**（MD5 `2b0001a1…`：`12906c…` 标 0 框、`d747d8…` 标 1 框）与 **125 张空标注图**（train 50 / val 28 / test 47）。历史快照质量汇总的 23 条警告 = 19 `out_of_bounds` + 3 `too_small` + 1 `duplicate`。
- 只读复核脚本与结果：[`audit_data_quality.py`](audit_data_quality.py)、[`data-quality-audit.json`](data-quality-audit.json)、[`data-quality-audit.md`](data-quality-audit.md)。旧 `dataset-audit.json` 未修改，其基础计数仍有效。
- 统一口径、E1 解释边界与数据变更红线见 [`../../docs/05-数据质量与口径说明.md`](../../docs/05-数据质量与口径说明.md)。当前数据为未清洗版本 `gwhd2021@2366b6be2328`。

## 2026-12-31 标签侧体检 v2（M1，只读，不加载模型）

- 入口脚本：[`audit_data_quality_v2.py`](audit_data_quality_v2.py)；产物：[`data-quality-audit-v2.json`](data-quality-audit-v2.json)、[`data-quality-audit-v2.md`](data-quality-audit-v2.md)、[`gt-overlap-pairs-iou05.csv`](gt-overlap-pairs-iou05.csv)、[`too-small-boxes-16px.csv`](too-small-boxes-16px.csv)。
- 口径：GT 两两重叠 IoU>0.5 的对数与涉及图数（按 split）；短边 `<16 px` 的过小目标（与 v1 的 3 个 `<2 px` 交叉核对）；全流程只读，运行前后 `.cache` 均为 0、`data.yaml` 哈希未变。
- 结果：重叠 551 对 / 442 图（train 369/288、val 76/60、test 106/94）；短边 `<16 px` 2186 框 / 909 图（train 263/157、val 73/47、test 1850/705），旧 `<2 px` 3 框。仅提示，不自动清洗、不改数据集。
- 漏标候选脚本 [`find_missed_label_candidates.py`](find_missed_label_candidates.py) 已于 2027-01-01 用正式 GPU 120 轮 `E1-main-120/best.pt`（SHA-256 `e63fbd09…705b4c`）在 CPU 上执行（`conf=0.5`、NMS `iou=0.6`、`imgsz=640`、`max_det=1000`、`max IoU<0.05`）：val 1,476 图命中 **473 候选框 / 353 图**（544.172 s），test 1,381 图命中 **275 候选框 / 194 图**（695.265 s），合计 **748 候选框**（1249.594 s）；train 未运行。产物 [`missed-label-candidates-e1-main120.json`](missed-label-candidates-e1-main120.json)（每 split 数量 + 前 20 例）与 [`missed-label-candidates-e1-main120.csv`](missed-label-candidates-e1-main120.csv)（全量 748 行）。**只是候选，不是确认漏标**；不少候选位于图像边缘或空 GT 图，需人工复核，不自动补标、不改数据。
- v1/v2 取舍：v1 继续作为正式训练主口径，v2 仅候选，M1 不重训、不切换；全量结论见 [`data-quality-audit-v2.md`](data-quality-audit-v2.md)。

