# E5 倒伏评估原型（Zenodo 3952422 · 4×1 网格 + YOLOv8n-cls）

> 口径：**倒伏率（%）= 模型预测等级对应的训练集经验倒伏面积映射估算**，不是像素级倒伏面积实测；
> 模型为课程扩展原型（M7），样本量有限且无图块级真值，**不替代保险公司现场查勘结论**；PDF 查勘报表尚未实现。

## 1. 目的与结论

- 目标：在不引入额外标注成本的前提下，验证“目标框/网格切分 + 图像分类”的轻量倒伏分级流程，并打通「上传图像 → 视觉评估 → 校验并保存查勘记录（含图像指纹防重复用图）→ 按地块查看历史」的完整链路。
- 数据：公开数据集 **Zenodo 3952422**（DOI [10.5281/zenodo.3952422](https://doi.org/10.5281/zenodo.3952422)，CC BY 4.0，澳大利亚小麦倒伏评估数据集），共 1248 张 `plot_{id}.tiff`（约 2048 MB）+ `Lodging_data.csv`。
- 受 Zenodo 单连接下载限速（约 40 KB/s；多线程 + Range 续传后约 2.5 MB/s）限制，未下载全量，只下载**分层抽样子集 300 张**：
  未倒伏 90 / 轻度 40 / 中度 85 / 重度 85（全量四类为 528 / 40 / 213 / 467）。
- 方法：原始俯拍条带图 1544×371（少数 372）按 **4 列 × 1 行** 等分为约 386×371 的近方形图块；用 ImageNet 预训练的 **YOLOv8n-cls** 微调；每张图的 4 块预测概率取平均得到图像级概率与等级。
- 最终结果（300 张子集，按 Plot_ID 分层固定种子划分 208 训练 / 46 验证 / 46 测试，图像间无泄漏）：

| 划分 | 图像数 | 准确率 | macro-F1 | Cohen's Kappa | 倒伏率 MAE（百分点） | 倒伏率 RMSE（百分点） | 预测均值 / 真值均值（%） |
|---|---:|---:|---:|---:|---:|---:|---:|
| 验证集 val | 46 | 0.7826 | 0.7544 | 0.6988 | 17.38 | 31.36 | 49.61 / 57.83 |
| 独立测试集 test | 46 | 0.7391 | 0.7181 | 0.6459 | 16.48 | 29.77 | 55.29 / 57.83 |

> 测试集 46 张（未参与训练与选轮次）四分类准确率 0.7391，可作为原型级参考；子集仅占全量 24.0%，类别比例经分层重采样，**不能代表全量数据或国内麦田的泛化精度**。

## 2. 数据与划分

| 项目 | 内容 |
|---|---|
| 来源 / 许可 | Zenodo 3952422，DOI 10.5281/zenodo.3952422，CC BY 4.0 |
| 标注字段 | `Plot_ID, Lodging, Grade, Area, Severity, Score`；`Grade` 为 None（未倒伏 528）/ Light 40 / Moderate 213 / Heavy 467；未倒伏的 `Area`、`Score` 为空，`Score ≈ Area × Severity / 3` |
| 图像 | 俯拍冠层条带，约 1544×371/372 RGBA→BGR 3 通道 uint8；整图切为 4×1 图块（1200 张 JPG） |
| 子集 | 300 张：None 90 / Light 40 / Moderate 85 / Heavy 85（固定随机种子 42 分层抽样） |
| 划分 | 按 Plot_ID 分层划分：train 208 / val 46 / test 46（70% / 15% / 15%），同一图像不会跨划分 |
| 真值口径 | **图像级 Grade 弱标注**：4 个图块继承同一图像标签；数据集中**没有图块级倒伏真值** |
| 本地路径 | `D:\datasets\wheat\lodging_e5\`（原始 TIFF、图块、权重、runs 均不入库） |

数据准备注意：pandas 默认会把字符串 `"None"` 读成 `NaN`。`prepare_lodging_dataset.py` 与 `train_lodging_cls.py` 均显式将 `Grade` 的 `NaN` / `nan` / 空串恢复为 `None` 类，避免生成 `nan` 类别目录或评估时报 `KeyError: 'nan'`。

## 3. 方法

### 3.1 训练

- 预训练权重：`D:\datasets\wheat\weights\yolov8n-cls.pt`（Ultralytics `yolov8n-cls.pt`，5,563,076 字节，ImageNet 预训练）。
- 训练配置：`epochs=12, imgsz=224, batch=32, device=cpu, workers=0, optimizer=AdamW, lr0=0.001, cos_lr=True, patience=6, seed=42`；CPU 训练耗时约 394 秒（约 6.6 分钟）。
- 早停：第 12 轮触发 EarlyStopping（连续 6 轮验证 top-1 未提升），最优权重出现在 **epoch 6**（训练内验证 top-1 0.761）。
- 稳定权重：`D:\datasets\wheat\lodging_e5\lodging_yolov8n_cls.pt`，**2,969,672 字节**，SHA-256 `61734acf8375cf8e1d4f5c79491d2aaf178bed0d4c77944229bb718f0a3b9533`（权重不入库，可用环境变量 `WHEAT_LODGING_MODEL_PATH` 覆盖）。
- 模型版本号：`yolov8n-cls-lodging-grid4x1-e12`。
- 训练集类别经验面积均值（`Area`，%）：none 0.0 / light 57.86 / moderate 83.73 / heavy 95.76（仅**训练折 208 张**统计，用于倒伏率映射，不是全量均值）。

### 3.2 推理与统计口径

1. 视觉服务 `LodgingClassifier.predict(bgr)` 按 `lodging_model.json` 的 `grid_rows=1, grid_cols=4, imgsz=224` 将图像等分为 4 块，批量送入 YOLOv8n-cls（CPU，`verbose=False`）。
2. 每块输出四类概率（类别目录按字母序映射：`none→未倒伏, light→轻度, moderate→中度, heavy→重度`）；图像级概率 = 4 块概率的算术平均；`confidence` = 图像级最大类别概率。
3. `level = argmax(图像级概率)`，四级为 未倒伏 / 轻度 / 中度 / 重度。
4. 倒伏率：

\[
\text{lodgingRate} =
\begin{cases}
0, & \text{level = 未倒伏} \\
\dfrac{\sum_{c \in \{\text{light, moderate, heavy}\}} p_c \cdot \bar{A}_c}{\sum_{c \in \{\text{light, moderate, heavy}\}} p_c}, & \text{其他}
\end{cases}
\]

其中 \(p_c\) 为图像级类别概率，\(\bar{A}_c\) 为**训练折**类别经验 `Area` 均值（57.86 / 83.73 / 95.76）。该数值是“预测等级分布对应的经验面积映射估算”，**不是对图像做像素级倒伏面积分割或实测**；当模型预测为“未倒伏”时倒伏率固定为 0。

### 3.3 混淆矩阵与分类别指标

![E5 混淆矩阵（val / test）](figures/confusion-matrix.svg)

测试集（46 张）混淆矩阵，行为真实等级、列为预测等级（顺序：未倒伏 / 轻度 / 中度 / 重度）：

| 真实 \ 预测 | 未倒伏 | 轻度 | 中度 | 重度 |
|---|---:|---:|---:|---:|
| 未倒伏 | 12 | 1 | 1 | 0 |
| 轻度 | 2 | 4 | 0 | 0 |
| 中度 | 1 | 3 | 8 | 1 |
| 重度 | 0 | 0 | 3 | 10 |

验证集（46 张）：

| 真实 \ 预测 | 未倒伏 | 轻度 | 中度 | 重度 |
|---|---:|---:|---:|---:|
| 未倒伏 | 12 | 1 | 1 | 0 |
| 轻度 | 3 | 3 | 0 | 0 |
| 中度 | 4 | 0 | 8 | 1 |
| 重度 | 0 | 0 | 0 | 13 |

分类别指标见 `metrics.json`；主要短板为**轻度样本极少**（测试集仅 6 张、训练折 28 张），测试集轻度精确率 0.50、召回 0.67，且有 3 张中度被误判为轻度；重度/未倒伏识别相对稳定。图块级弱标签准确率 val 0.7609 / test 0.6739 仅作流程参考（图块继承图像标签，不是图块真值）。

## 4. 系统接入

### 4.1 视觉服务（`vision/wheat_vision/`）

- 新增 `lodging.py`：`LodgingClassifier` 延迟加载 YOLO；`resolve_weights()` 默认读取 `D:\datasets\wheat\lodging_e5\lodging_yolov8n_cls.pt`（`WHEAT_LODGING_MODEL_PATH` 可覆盖）；按 `lodging_model.json` 读取网格与类别信息。
- 新增接口：
  - `GET /api/v1/lodging/model`：返回模型版本、权重路径/存在性/大小/SHA-256、网格、类别与经验面积、val/test 指标、口径说明、已加载模型数。
  - `POST /api/v1/detect-lodging`：multipart `file`（不收 `conf`），返回 `model_version, weights_sha256, image_width, image_height, grid_rows, grid_cols, lodging_rate, level, confidence, probabilities, tiles[4], elapsed_ms, is_prototype, scope_note`；权重不存在返回 503，非图片返回 400。
- 实测（本机 CPU，`D:\dev\sdk\anaconda3\python.exe`）：
  - 重启视觉服务后首次请求（含加载模型）约 30 s（`elapsed_ms` 30046 ms）；
  - 热身后单张约 0.3 s（`elapsed_ms` 44.4 ms）；
  - 公开样例 `plot_2.tiff`（1544×371，Heavy 真值）：预测等级「中度」、倒伏率 87.06%、置信度 0.6792、4 图块耗时 30.0 s（首次加载）；真实子集 `plot_1007.tiff`（Light 真值）预测「轻度」、倒伏率 60.13%。

### 4.2 服务端（`server/`）

- Prisma 模型 `LodgingReport`：`imageFingerprint @unique`；新增可空 `modelVersion`、`meanConfidence`、`tilesJson`。迁移 `server/prisma/migrations/20261230234500_lodging_prototype/migration.sql` 已应用。
- 新路由 `server/src/routes/lodging.ts`（`app.ts` 注册）：
  - `GET /api/plots/:id/lodging-reports`：按地块返回历史查勘记录（含 `captureId, reportId, imageFingerprint, modelVersion, lodgingRate, level, tiles, pdfAvailable:false` 及口径/免责声明）；权限同地块读规则。
  - `POST /api/lodging-reports`：所有者或 `ADMIN` 可写，`AGRI_STAFF` 写他人地块 403；校验 `imageHash`（64 位）、倒伏率 0～100、四级等级、`level=未倒伏` 时倒伏率必须为 0、图块数与 `gridRows×gridCols` 一致、`meanConfidence` 0～1；同一 `imageFingerprint` 重复提交返回 **409** 并附已有记录 ID 与地块；事务写入 `captures(type=LODGING, status=DETECTED, calibrationJson)` + `lodging_reports`（响应 201）。
- 兼容保留 `pdfPath`（可空，当前始终为空，表示 PDF 查勘报表尚未实现；不伪造导出文件）。

### 4.3 前端（`frontend/`）

- `/lodging` 从占位页替换为真实页面：
  - 顶部口径卡（数据来源、300/1248 抽样、图像级弱标注、无图块真值、倒伏率为等级映射估算、不替代保险查勘、PDF 尚未实现）；
  - 上传图片（≤20 MB，浏览器 `crypto.subtle` 计算图像 SHA-256）→ 调用视觉服务 → 4×1 网格覆盖图（按图块类别着色）+ 结果卡（等级、倒伏率估算、置信度/耗时、概率、图块表）；
  - 关联地块 select + 保存按钮（保存到 `lodging_reports` 与 `captures`）；重复用图提示 409；
  - 按地块历史记录表（最近 5 条，PDF 列显示“尚未实现”）与模型信息卡。
- 导航栏 `/lodging` 状态标签更新为 `E5 原型`；首页 `DashboardPage` 的 M7 行更新为 `M7 倒伏评估（E5 原型）` 并写入实测指标与边界。

## 5. 可复现步骤

> 脚本位于 `vision/scripts/`；以下命令在仓库根目录执行，按需修改 `BASE` 等本地路径常量。权重与原始数据不入库。

```powershell
$py = "D:\dev\sdk\anaconda3\python.exe"

# 1) 下载 CSV 与 300 张分层抽样子集（约 500 MB，40 线程 + Range 续传；已下载文件自动跳过）
& $py vision/scripts/download_lodging_subset.py --workers 40 --sample 300
# 说明：若本地没有 Lodging_data.csv，需先从 Zenodo 记录页下载到 D:\datasets\wheat\lodging_e5\Lodging_data.csv

# 2) 切分 4×1 图块并生成 tiles_manifest.csv / dataset_summary.json
& $py vision/scripts/prepare_lodging_dataset.py

# 3) 训练 + 评估（约 6.5 分钟 CPU；权重 5.6 MB 需另放 D:\datasets\wheat\weights\yolov8n-cls.pt）
& $py vision/scripts/train_lodging_cls.py
# 若已有 lodging_yolov8n_cls.pt，只重跑评估：& $py vision/scripts/train_lodging_cls.py --eval-only

# 4) 启动/重启视觉服务
cd vision
& $py -m uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000

# 5) 运行视觉测试（本机实测 44 passed）
& $py -m pytest tests -q
```

服务端迁移与重建：`cd server; npx prisma migrate deploy; npx prisma generate; npm run build; node dist/index.js`。
前端构建：`cd frontend; npm run build`。

## 6. 验证记录（2026-12-30 / 12-31）

| 验证项 | 结果 |
|---|---|
| 视觉单元测试 `pytest vision/tests -q` | **44 passed**（含倒伏模型信息与非图片 400 两项新增测试） |
| 服务端接口端到端 `d-api-e2e.mjs` | **41 PASS**（401/403/404、参数校验、未倒伏 rate=0、201 落库、重复指纹 409、级联删除、基线未污染） |
| 前端 UI 端到端 `d-ui-e2e.mjs` | **30 PASS**（管理员登录、首页 M7 行、导航 E5 原型、模型就绪、边界文案、样例图上传评估、4 图块覆盖层、SHA-256 指纹、保存、历史表、重复提交 409 不重复写入、无运行时异常） |
| 视觉接口实测 | `GET /api/v1/lodging/model` 正常；`POST /api/v1/detect-lodging` 在 `plot_2.tiff` 返回 中度 / 87.06% / 置信度 0.6792 / 4 图块；热身后单张约 0.3 s |
| 数据库基线（清理后） | `users=1(admin)`、`plots=1(id=3 HN-XX-001)`、`captures=1`、`detection_results=1`、`yield_estimates=0`、`seedling_records=0`、`lodging_reports=0`、`varieties=13` |
| 页面截图 | [`screenshots/lodging-page.png`](screenshots/lodging-page.png)（真实浏览器端到端测试保存，示例为公开数据集样例图，非本人田间实拍） |

## 7. 边界与风险（写论文/答辩必须如实说明）

1. **倒伏率不是面积实测**：它由预测等级对应的训练集经验 `Area` 加权映射得到；不能写成“像素级测算倒伏面积”或“保险定损依据”。
2. **样本与标注限制**：只用了 300/1248 张分层抽样；标签为图像级弱标注，4 个图块共享同一标签，无图块级真值；测试集仅 46 张，轻度类仅 6 张，指标方差大。
3. **域差异**：公开数据来自澳大利亚小麦冠层俯拍近景（约 1544×371 条带），未在河南本地麦田验证，不代表全量/国内泛化精度。
4. **网格粒度粗**：4×1 切分只是把长条图切成 4 个近方形块，输出的是图像级等级平均，不提供株级/像素级倒伏定位；覆盖层仅展示每块预测类别。
5. **PDF 未实现**：数据库 `pdfPath` 预留、前端如实显示“尚未实现”，不得宣称可导出 PDF 查勘报表。
6. **首次推理慢**：本机 CPU 上冷启动约 30 s，热身后单图约 0.3 s；答辩演示前可先调用一次预热接口。
7. **非生产安全范围**：仅课程扩展原型（M7），不替代保险公司现场查勘与人工复核。

## 8. 产出文件

- `experiments/E5-lodging/README.md`（本文）
- `experiments/E5-lodging/metrics.json`（完整 val/test 指标、混淆矩阵、分类别 precision/recall/F1、权重 SHA-256）
- `experiments/E5-lodging/figures/confusion-matrix.svg`（由 metrics.json 绘制的 val/test 混淆矩阵）
- `experiments/E5-lodging/screenshots/lodging-page.png`（真实页面端到端截图）
- 训练脚本：`vision/scripts/download_lodging_subset.py`、`prepare_lodging_dataset.py`、`train_lodging_cls.py`
- 视觉服务：`vision/wheat_vision/lodging.py`、`vision/wheat_vision/service.py`
- 服务端：`server/prisma/migrations/20261230234500_lodging_prototype/`、`server/src/lib/lodging.ts`、`server/src/routes/lodging.ts`
- 前端：`frontend/src/pages/LodgingPage.tsx`、`frontend/src/lib/visionApi.ts`、`frontend/src/lib/api.ts`
- 不入库：`D:\datasets\wheat\lodging_e5\` 下全部原始 TIFF、图块、权重、runs 与评估 CSV。
