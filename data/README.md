# data 目录说明

本目录只保留本说明；实际的原始数据与运行期数据全部放在 `D:\datasets\wheat\`，不进仓库。仓库内的 `data/` 已被 `.gitignore` 忽略。

| 路径 | 用途 | 是否入库 |
|---|---|---|
| `D:\datasets\wheat\gwhd2021_parquet\` | GWHD 2021 HF 镜像 `GlobalWheat/GWHD_2021` 转存的 parquet（原始出处 Zenodo 5092309，许可以源站为准） | 否 |
| `D:\datasets\wheat\gwhd2021_yolo\` | 由 `wheat-data/prepare_gwhd2021.py` 转出的单类 YOLO：6512 图 / 275,371 框（train 3655 / val 1476 / test 1381）；**未清洗版本 `gwhd2021@2366b6be2328`**，E1 指标均基于该版本 | 否 |
| `D:\datasets\wheat\gwhd2021_yolo_v2\` | 2026-12-30 用修复后的 `prepare_gwhd2021.py` 从 parquet 重转的候选：6512 图 / 275,364 框（test 67,366；12 框裁边、7 个图外框丢弃），快照 `gwhd2021_v2@232f132684a8`；**仅候选留档，E1 未使用**，详见 docs/05 §4.2 | 否 |
| `D:\datasets\wheat\e1_experiments\` | E1 跨域基线的 runs、评估产物与权重 `best.pt` / `last.pt` | 否 |
| `D:\datasets\wheat\weights\` | 预训练权重 `yolov8n.pt` | 否 |
| `data/local/`（规划） | 河南本地自采麦穗、基本苗、倒伏图像及标注（仅学术研究使用） | 否 |
| `data/uploads/`（运行期） | 系统运行时上传的图像，已被 `.gitignore` 忽略 | 否 |

> 数据版本、已知质量问题（19 越界框 / 3 超小框 / 1 对重复图 / 125 张空标注图）、E1 解释边界与变更红线统一见 [`docs/05-数据质量与口径说明.md`](../docs/05-数据质量与口径说明.md)。**不要原地修改 `D:\datasets\wheat\` 下任何数据**：`e1_smoke_200` 是硬链接子集，`D:\datasets\wheat\` 下历史转换目录的 YOLO 图片也与原图硬链接，原地改会连带影响；本地自采数据放新目录，不并入 `gwhd2021_yolo`。

仓库内的 `vision/scripts/gwhd_to_yolo.py` 是原始 CSV 路线的辅助脚本，不是上述 D 盘产物的生成器；文档里出现 `../data/gwhd/` 的示例命令只是该辅助脚本的用法演示。

数据来源、目录约定与标注规范见 `docs/03-数据与标注规范.md`；统一数据口径、质量清单、解释边界与变更红线见 [`docs/05-数据质量与口径说明.md`](../docs/05-数据质量与口径说明.md)。