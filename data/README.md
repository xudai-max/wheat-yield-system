# data 目录说明

本目录用于存放**本地运行期数据**，已在 `.gitignore` 中忽略，不会提交到仓库：

| 子目录 | 用途 | 是否入库 |
|---|---|---|
| `data/gwhd/` | GWHD 2021 原始图像与 CSV 标注（CC BY 4.0） | 否 |
| `data/local/` | 河南本地自采麦穗、基本苗、倒伏图像及标注 | 否（仅学术研究使用） |
| `data/yolo/` | 由 `vision/scripts/gwhd_to_yolo.py` 转换得到的 YOLO 格式数据集 | 否 |
| `data/uploads/` | 系统运行时上传的图像 | 否 |

数据下载、目录组织与标注规范见 `docs/03-数据与标注规范.md`。