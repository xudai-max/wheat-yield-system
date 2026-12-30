# data 目录说明

本目录只保留本说明；实际的原始数据与运行期数据全部放在 `D:\datasets\wheat\`，不进仓库。仓库内的 `data/` 已被 `.gitignore` 忽略。

| 路径 | 用途 | 是否入库 |
|---|---|---|
| `D:\datasets\wheat\gwhd2021_parquet\` | GWHD 2021 HF 镜像 `GlobalWheat/GWHD_2021` 转存的 parquet（原始出处 Zenodo 5092309，许可以源站为准） | 否 |
| `D:\datasets\wheat\gwhd2021_yolo\` | 由 `wheat-data/prepare_gwhd2021.py` 转出的单类 YOLO：6512 图 / 275,371 框（train 3655 / val 1476 / test 1381） | 否 |
| `D:\datasets\wheat\e1_experiments\` | E1 跨域基线的 runs、评估产物与权重 `best.pt` / `last.pt` | 否 |
| `D:\datasets\wheat\weights\` | 预训练权重 `yolov8n.pt` | 否 |
| `data/local/`（规划） | 河南本地自采麦穗、基本苗、倒伏图像及标注（仅学术研究使用） | 否 |
| `data/uploads/`（运行期） | 系统运行时上传的图像，已被 `.gitignore` 忽略 | 否 |

仓库内的 `vision/scripts/gwhd_to_yolo.py` 是原始 CSV 路线的辅助脚本，不是上述 D 盘产物的生成器；文档里出现 `../data/gwhd/` 的示例命令只是该辅助脚本的用法演示。

数据来源、目录约定与标注规范见 `docs/03-数据与标注规范.md`。