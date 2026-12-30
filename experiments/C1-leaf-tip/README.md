# C1 苗期叶尖计数原型（LeafTip-RN 公开小样本）

> 口径：**苗期叶尖数（个/m²）= 人工修正后的叶尖计数 ÷ 覆盖面积 S**。
> 统计对象是“叶尖（个）”，**不等同于基本苗株数（株/m²）**，也不是农艺苗情等级，不进入估产公式、不换算亩穗数。
> 本实验只有 LeafTip-RN 公开测试集的 **16 张小样本**（12 训练 / 4 验证），仅用于打通“上传 → 检测 → 人工修正 → `seedling_records` 落库 → 多期对比”的完整链路，**不代表全量数据或国内麦田泛化精度**。

## 1. 公开数据来源

| 项 | 内容 |
|---|---|
| 标注与图像数据集 | LeafTip-RN（The-Zhou-Lab/LeafTip-RN，MIT）：标注为 `.mat` 中的叶尖点坐标（`image_info.location` + `number`），不是 YOLO 矩形框 |
| 图像存档 | EBI BioImage Archive `S-BIAD2891`（CC0，Wheat seedling establishment series）：`test_data.zip`（约 2.35 GB）、`train_data.zip`（约 8.99 GB） |
| 本机小样本 | `D:\datasets\wheat\leaftip_sample`，从 `test_data.zip` 按需 Range 续传抽取 **16 对** JPG + MAT（图像宽高 2048 / 2559 / 2896 三档），未全量下载 |
| 样例 stem | 484, 485, 487, 511, 540, 542, 543, 544, 597, 598, 600, 601（训练 12 张）；483, 539, 596, 602（验证 4 张） |

样例图像为公开数据，**不是本人田间实拍**；页面与答辩材料引用时需如实标注来源。

## 2. 方法演进与最终方案

### 2.1 尝试一：YOLOv8n 小样本叶尖检测（已放弃）

- 脚本：`vision/scripts/leaftip_to_yolo.py`（点标注扩为 14×14 px 小框，512 px 无重叠切块）、`vision/scripts/train_seedling.py`（yolov8n 预训练权重，epochs 6、imgsz 640、batch 8、CPU）。
- 数据规模：12 张训练图切出 **213 个图块 / 2,358 个框**；4 张验证图切出 **62 个图块 / 649 个框**。
- 结果：第 1 轮结束 val `P=0.0195`、`R=0.0216`、`mAP50=0.00587`、`mAP50-95=0.00286`，几乎不可用；第 2 轮 CPU 速度从约 5 s/it 恶化到 21–25 s/it，已终止训练。
- 结论：样本量太小、目标仅约十余像素，当前 CPU 条件下 YOLOv8n 路线不成立；试训权重保留在 `D:\datasets\wheat\seedling_experiment\runs\yolov8n_seedling_e1\`，**不接入系统**。

### 2.2 采用方案：绿色骨架端点候选 + TinyCNN 32×32 图像块分类

推理流程（`vision/wheat_vision/leaf_tip.py`）：

1. **绿色掩膜**：RGB 超绿指数 `ExG = 2G − R − B`，高斯平滑后阈值 `0.03`，开运算去噪 + 闭运算补洞；
2. **骨架端点候选**：OpenCV 形态学细化取单像素骨架，取 8 邻域度 ≤ 1 的端点；过滤极短碎片（骨架连通域 ≥ 12 px 且绿色掩膜连通域 ≥ 20 px）；
3. **图像块分类**：以候选点为中心取 32×32 RGB 块，输入轻量 CNN（Conv16 → BN → ReLU → Pool → Conv32 → BN → ReLU → Pool → Conv32 → BN → ReLU → GAP → Linear1；约 1.5 万参数，权重约 66 KB），输出“是否为叶尖”的概率；
4. **阈值 + NMS**：概率阈值 `conf`（默认取 `leaftip_model.json` 推荐值 `0.9`）+ 14 px 半径空间 NMS，同一叶尖只保留最高分候选。

训练脚本：`vision/scripts/train_leaf_tip_classifier.py`（anaconda 环境，torch + opencv + scipy）。

- 候选与标签：16 张图共 **73,202 个**骨架端点候选，其中 16 px 内匹配到叶尖点标注的正样本 **2,556 个**；训练集（12 张）取全部正样本 + 3 倍负样本共 **8,052 个 32×32 图像块**（正 2,013 / 负 6,039），Adam、BCE（正样本加权）、随机水平/垂直翻转，训练 60 轮；
- 权重与元数据：`D:\datasets\wheat\seedling_experiment\leaftip_cnn.pt`（66,578 字节，SHA-256 `467ed7c81c023c9c3475d672f32e57d54f43655ca70fa38fecad8e62c32ec8b4`）与 `leaftip_model.json`（推荐阈值、验证指标）。**权重与数据不入库**。

### 2.3 验证结果（4 张验证图，16 px 内匹配叶尖点）

阈值从 0.3–0.9 在验证集上扫描后取 0.9（阈值选择与指标计算使用同一批 4 张验证图，属于**原型级模型选择，不是独立测试集评估**）：

| 验证图 stem | 标注叶尖数（个） | 模型计数（conf=0.9） | 计数误差 | 召回率 | 精确率 |
|---|---:|---:|---:|---:|---:|
| 483 | 236 | 274 | +38 | 0.36 | 0.31 |
| 539 | 189 | 104 | −85 | 0.24 | 0.40 |
| 596 | 112 | 175 | +63 | 0.41 | 0.28 |
| 602 | 112 | 127 | +15 | 0.46 | 0.45 |
| **平均 / 汇总** | **649** | **680** | **MAE 50.25 个；平均相对误差 0.327** | **0.37** | **0.36** |

- 4 张验证图合计模型 680 个 vs 标注 649 个（总量 +4.8%），但**单图误差大且方向不稳定**（少检 45%～多检 56% 都出现），不能作为“计数准确”的证据；
- 高阈值下只找回部分叶尖（召回率约 0.37），同时存在误检（精确率约 0.36）；因此页面保留人工补漏 / 删误，并在模型信息卡中如实展示这组验证指标；
- 对照：同特征下纯 NumPy 逻辑回归（阈值 0.8）验证集 MAE 69.75 个、平均相对误差 0.341、召回约 0.41、精确约 0.33，**效果更差**，未采用。

## 3. 系统接入

### 3.1 视觉服务（`vision/wheat_vision/service.py`）

| 接口 | 说明 |
|---|---|
| `GET /api/v1/seedling/model` | 返回 `model_version=leaftip-skel-cnn-v1`、`weights_path`、`exists`、`size_bytes`、`sha256`、`default_threshold`、`patch_size=32`、`nms_radius=14.0`、`val_metrics`、`count_basis=LEAF_TIP`、`is_basic_seedling_count=false`、`scope_note` |
| `POST /api/v1/detect-seedling` | multipart 上传图像 + `conf`（默认读取模型推荐阈值 0.9）；返回 `detected_count`、`mean_confidence`、`boxes`（`[x1,y1,x2,y2,confidence]`，32×32 框）、`conf_threshold`、`nms_radius`、`candidates_evaluated`、`elapsed_ms`、`count_basis=LEAF_TIP`、`is_basic_seedling_count=false`、`scope_note` |

- 权重路径可用 `WHEAT_SEEDLING_MODEL_PATH` 覆盖；权重缺失返回 503，非图片返回 400；
- 首次请求需加载 torch/模型（本机约 34 s），模型缓存后 2048×2048 样例约 2.2 s（CPU）；`conf` 为分类概率阈值，不再使用切块 / IoU。

### 3.2 服务端与数据库

- 迁移 `server/prisma/migrations/20261230231500_seedling_leaf_tip/`：`seedling_records` 新增 `leafTipsPerM2`、`rawCount`、`correctedCount`、`modelVersion`、`meanConfidence`、`countBasis`（默认 `LEAF_TIP`）；旧字段 `plantsPerM2` 改为可空并保留兼容，C1 不写入；
- `POST /api/seedlings`：写权限（所有者或 ADMIN；AGRI_STAFF 写他人地块 403），校验参数并由服务端计算 `leafTipsPerM2 = round4(correctedCount / coverageAreaM2)` 与叶尖密度参考档（`<100` 叶尖稀疏、`100–300` 叶尖中等、`>=300` 叶尖密集），事务写入 `captures(type=SEEDLING)` + `seedling_records`；
- `GET /api/plots/:id/seedlings`：读权限，返回原始/修正计数、叶尖密度、面积来源、模型版本、口径说明；
- `GET /api/plots/:id/trend`：`perM2Basis` 增加 `LEAF_TIP`，优先读取 `leafTipsPerM2`，标签为“苗期叶尖（个/m²）”，旧记录才回退 `plantsPerM2`。

### 3.3 前端

- `/seedling`（“苗期叶尖计数 · C1 原型”）：上传 → 调用视觉服务 → `DetectionOverlay` 支持人工补漏/删误 → 读取采集页会话标定面积（尺寸匹配时自动套用，否则可手动输入面积仅作原型演示）→ 保存 → 展示该地块最近记录；
- `/trend`：新增“苗期叶尖（个/m²）”期次，图例、卡片、SVG/CSV 导出均按叶尖口径；明确标注“不等同基本苗株数”“连线仅表示记录顺序，不作为同一指标生长曲线”。

## 4. 复现与验证

```powershell
# 1) 视觉服务接口测试（7 项，无需先加载权重）
cd vision
D:\dev\sdk\anaconda3\python.exe -m unittest tests.test_service -v

# 2) 重新训练 C1 分类器（可选，约 4 分钟 CPU；产物覆盖 D:\datasets\wheat\seedling_experiment\leaftip_*）
D:\dev\sdk\anaconda3\python.exe -u vision/scripts/train_leaf_tip_classifier.py

# 3) 启动视觉服务（读取 leaftip_cnn.pt + leaftip_model.json）
D:\dev\sdk\anaconda3\python.exe -m uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000
```

2026-12-30 本地验证记录：

- 视觉服务单元测试：7 项全部通过；
- 服务端 C1 接口端到端测试（`%TEMP%\c1-api-e2e.mjs`）：**42 项通过**（含未登录 401、CRUD 校验、三档密度与等级、角色权限、管理员写入、删除级联、历史基线未污染）；
- 前端端到端测试（`%TEMP%\c1-ui-e2e.mjs`，headless Chrome）：**35 项通过**——样例 602.jpg 在 `conf=0.9` 下返回 127 个叶尖框，套用会话标定 S=0.8 m²，人工补漏 +1 后密度 160.00 个/m²（叶尖中等），保存并出现在趋势页；测试后清理，数据库恢复基线（`captures=1`、`seedling_records=0`）；
- 截图：[`screenshots/c1-seedling.png`](screenshots/c1-seedling.png)、[`screenshots/c1-trend.png`](screenshots/c1-trend.png)。

## 5. 边界与不得过度宣称

1. **口径边界**：输出只能是“苗期叶尖数（个/m²）”，不得写成“基本苗（株/m²）”或与亩穗数/产量公式直接对接；
2. **样本边界**：仅 16 张公开样例（12 训练 / 4 验证），验证指标来自同一批 4 张图，不能表述为泛化精度或论文级结论；
3. **数据边界**：样例非本人田间实拍；国内麦田、不同光照/土壤/品种/生育期下的表现未验证；
4. **演示边界**：页面保留人工补漏/删误；答辩演示时应主动说明“小样本原型 + 高阈值只找回部分叶尖 + 人工修正后落库”。
