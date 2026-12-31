# 基于 YOLOv8 的小麦产量预估系统的设计与实现

> 毕业设计项目 · 工程骨架 v0.1.0
> 面向基层农技人员与种植大户的**地块级快速辅助估产工具**：输入一张带标定物的俯拍图，输出麦穗计数、亩穗数、理论亩产与误差区间，把人工“下田半小时”的取样测产降到“拍照十秒”。

## 核心流程

```text
俯拍图（含 A4 标定物）
   │  ① 标定：定位标定物四角 → 单应矩阵 H → 透视校正 → 画面覆盖实际面积 S（m²）
   ▼
麦穗检测：YOLOv8 检测麦穗 → 穗数（支持人工补漏删误后重算）
   │  ② 换算：每平方米穗数 = 穗数 ÷ S；亩穗数 = 每平方米穗数 × 666.7
   ▼
产量估算：亩产(kg/亩) = 亩穗数 × 穗粒数 × 千粒重(g) ÷ 1,000,000
   │  ③ 区间：穗粒数 ±15%、千粒重 ±10% 的保守传播 + 敏感性说明
   ▼
理论亩产（kg/亩）与误差区间
```

**口径声明**：产量为“由穗数推算的理论值”，不是实测产量；穗粒数与千粒重按品种查表；产量折算系数以 [docs/04 参数表](docs/04-实验设计.md) 为准；倒伏评估为扩展模块，仅做原型验证。

## 目录结构

```text
wheat-yield-system/
├─ docs/                    # 需求规格、换算机制、数据规范、实验设计
├─ vision/                  # Python：标定与换算核心库、YOLOv8 推理封装、数据转换脚本
│  ├─ wheat_vision/
│  │  ├─ calibration.py     # 标定物角点 → 单应矩阵 → 画面覆盖面积
│  │  ├─ yield_estimate.py  # 穗数 → 亩穗数 → 理论亩产与区间
│  │  ├─ detector.py        # YOLOv8 推理封装（延迟导入 ultralytics）
│  │  ├─ leaf_tip.py       # C1 苗期叶尖原型：绿色骨架端点候选 + TinyCNN 32×32 图像块分类
│  │  ├─ lodging.py        # E5 倒伏评估原型：4×1 网格切分 + YOLOv8n-cls 图块分类
│  │  └─ service.py         # FastAPI 视觉服务
│  ├─ scripts/              # GWHD / LeafTip-RN / Zenodo 倒伏数据转换与训练脚本
│  └─ tests/                # 单元测试（换算库 + 视觉服务接口测试，共 44 项）
├─ server/                  # Node.js：Fastify + Prisma + MySQL
│  ├─ prisma/schema.prisma  # 用户、品种、地块、采集、检测、估产、倒伏等数据模型
│  ├─ prisma/seed-admin.ts  # 管理员账号种子（读 server/.env，不硬编码密码）
│  └─ src/                  # 应用入口、错误处理、认证鉴权、品种 / 地块 / 检测记录 / 多期趋势路由
├─ frontend/                # React + TypeScript + Vite 前端
│  └─ src/                  # 布局、9 个页面路由、登录守卫、基础 UI 组件、估产与检测页面
├─ experiments/             # E1～E5 实验记录（阶段二起补充）
├─ scripts/                 # 本地一键启动 / 停止 / 自检脚本（start-local / stop-local / verify-local）
├─ docs/defense/            # 答辩演示截图与公开样例图（docs/07 引用）
├─ data/                    # 本地数据目录（原始数据、权重不入库）
└─ README.md
```

## 模块与当前状态

| 需求模块 | 目录 / 位置 | 当前状态 | 说明 |
|---|---|---|---|
| 视觉换算核心（M2 / M4） | `vision/wheat_vision/` | **已实现** | 标定单应性、面积换算、亩穗数、三要素估产、多画面均值；换算库与视觉服务接口测试在 anaconda 环境下 pytest 共 44 项通过 |
| GWHD 标注转换（M3 数据准备） | `vision/scripts/gwhd_to_yolo.py` | **已实现** | CSV → YOLO 标签、训练/验证划分、`wheat.yaml` |
| Python 视觉服务 | `vision/wheat_vision/service.py` | **可用（本地）** | `/health`、`GET /api/v1/model`、`POST /api/v1/calibrate`、`POST /api/v1/yield/estimate`、`POST /api/v1/detect`（multipart 上传图片 → 检测框 / 穗数 / 图像尺寸）、`GET /api/v1/seedling/model`、`POST /api/v1/detect-seedling`（C1 苗期叶尖计数原型：绿色骨架端点候选 + 轻量 CNN 图像块分类 + NMS，输出叶尖数 个，未除面积）、`GET /api/v1/lodging/model`、`POST /api/v1/detect-lodging`（E5 倒伏评估原型：4×1 网格切分 + YOLOv8n-cls 图块分类，输出四级等级与倒伏率估算）；已开启本地开发用 CORS |
| 服务端 | `server/` | **已联调（本地 MySQL）** | Fastify + Prisma：`/api/health`、`POST /api/auth/register`、`POST /api/auth/login`、`GET /api/auth/me`、`GET/POST /api/varieties`、`GET/POST/PATCH/DELETE /api/plots`、`GET /api/plots/:id`、`POST /api/detections`、`GET /api/plots/:id/detections`、`GET /api/plots/:id/trend`、`GET/POST /api/plots/:id/yield-estimates`、`GET/POST /api/plots/:id/seedlings`、`POST /api/seedlings`、`GET /api/plots/:id/lodging-reports`、`POST /api/lodging-reports`（倒伏查勘记录，图像 SHA-256 指纹唯一防重复用图）；已在本地 MySQL 8 完成迁移（`server/prisma/migrations/`）与 seed（13 个品种），并经 curl 与浏览器全链路验证；`server/.env` 含连接串与密钥、被 `.gitignore` 忽略，不入库 |
| 前端页面 | `frontend/` | 主体可用 | 9 个路由统一外壳；`/login`（真实注册 / 登录 / 退出、路由守卫、token 自动携带与 401 失效回登录页）、`/yield`（三要素计算器 + 当前结果 CSV 导出 + 按地块保存并导出估产记录）、`/plots`（地块增删改查）、`/capture`、`/detection`（含检测记录保存与按地块导出 CSV）、`/trend`（原生 SVG 趋势图 + SVG/CSV 导出，已接入苗期叶尖期次与口径说明）均已真实可用并完成本地数据库联调；`/seedling`（苗期叶尖计数，C1 小样本原型，口径 个/m²，不等同基本苗株数）已可用；`/lodging`（E5 倒伏评估原型，含查勘记录保存与图像指纹防重，PDF 查勘报表标注尚未实现）已可用 |
| YOLOv8 检测模型（M3） | `vision/wheat_vision/detector.py` | E1 已训练并接入 `/detect` | GWHD 2021 单类 YOLO：实测 6512 图 / 275,371 框，全部 1024×1024；yolov8n / 640 / CPU 跨域基线 E1 已完成 8/8 轮（2026-12-30，`best.pt` 为第 8 轮，训练内 val mAP@0.5 0.88975、mAP@0.5:0.95 0.47914）；跨域 test 与计数误差见 [`experiments/E1-cross-domain/README.md`](experiments/E1-cross-domain/README.md)，数据版本（未清洗 `gwhd2021@2366b6be2328`）、质量清单与解释边界见 [`docs/05-数据质量与口径说明.md`](docs/05-数据质量与口径说明.md)。权重不入库，`/detect` 按 `WHEAT_MODEL_PATH`（默认 D 盘 E1 `best.pt`）读取并校验 SHA-256 |
| 登录注册与角色（基础支撑） | `server/` + `frontend/` | **可用** | bcrypt 密码哈希 + JWT 令牌（7 天）；公开注册默认 `FARMER`，禁止自提权；未登录访问业务接口 401；`FARMER` 仅本人地块读写，`AGRI_STAFF` 全部地块可读 / 本人地块可写，`ADMIN` 全部读写 + 品种新增；管理员账号由 `npm run seed:admin` 创建并自动接收历史无归属地块 |
| C1 苗期叶尖计数原型 | `vision/` + `server/` + `frontend/` | **小样本原型可用** | 数据 LeafTip-RN 公开测试集 16 张（12 训练 / 4 验证，EBI S-BIAD2891 CC0）；方法：绿色骨架端点候选 + TinyCNN 32×32 图像块分类 + 14 px NMS（权重 `leaftip_cnn.pt` 66 KB，不入库）；4 张验证图平均绝对计数误差 50.25 个、召回 0.37 / 精确 0.36（阈值 0.9，同批验证图选阈值，仅原型级评估）；页面保留人工补漏/删误；口径为“苗期叶尖数（个/m²）”，**不等同基本苗株数**、不进入估产公式。详见 [`experiments/C1-leaf-tip/README.md`](experiments/C1-leaf-tip/README.md) |
| E5 倒伏评估原型（M7 扩展） | `vision/` + `server/` + `frontend/` | **E5 原型可用** | 数据 Zenodo 3952422（DOI 10.5281/zenodo.3952422，CC BY 4.0）分层抽样 300/1248 张，按 Plot_ID 划分 208/46/46；方法：4×1 网格切分 + YOLOv8n-cls 图块分类（图像级 Grade 弱标注，无图块级真值，权重 2,969,672 字节不入库）；测试集 46 张准确率 0.7391、macro-F1 0.7181、Kappa 0.6459、倒伏率 MAE 16.48 个百分点；视觉服务、服务端查勘记录落库（图像 SHA-256 指纹唯一防重复）与 `/lodging` 页面已接通。**倒伏率为等级-经验面积映射估算，不是像素级实测**；PDF 查勘报表尚未实现，不替代保险查勘结论。详见 [`experiments/E5-lodging/README.md`](experiments/E5-lodging/README.md) |

## 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | React 18、TypeScript、Vite、React Router | Node.js 技术生态 |
| 服务端 | Node.js、Fastify、Prisma、MySQL | 业务接口、鉴权、数据持久化、报表导出 |
| 视觉服务 | Python、numpy、YOLOv8（ultralytics）、FastAPI | 图像预处理、模型推理、标定与产量换算 |
| 数据库 | MySQL 8 | 表结构见 `server/prisma/schema.prisma` |

## 快速开始

### 1. 视觉换算库与测试（只需 numpy）

```bash
cd vision
python -m unittest discover -s tests -v
# pytest 共 44 项测试（anaconda 环境实测 OK，含换算库与视觉服务接口测试）
python -m unittest discover -s tests -v
python -m pytest tests -q
```

完整推理与训练依赖（含 ultralytics、opencv、fastapi、python-multipart）见 `vision/requirements.txt`：

```bash
cd vision
pip install -r requirements.txt
uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000   # 启动视觉服务
```

- `/api/v1/detect` 默认读取本机 E1 权重（`D:\datasets\wheat\e1_experiments\E1-cross-domain\runs\yolov8n_full_e8\weights\best.pt`，6,501,482 字节，权重不入库），可用环境变量 `WHEAT_MODEL_PATH` 覆盖；`GET /api/v1/model` 返回路径、大小与 SHA-256 校验结果。
- `/api/v1/detect-seedling` 默认读取本机 C1 原型权重 `D:\datasets\wheat\seedling_experiment\leaftip_cnn.pt`（66,578 字节，权重不入库），可用 `WHEAT_SEEDLING_MODEL_PATH` 覆盖；同目录 `leaftip_model.json` 提供推荐阈值 0.9 与小样本验证指标（`GET /api/v1/seedling/model` 可查）。输出口径为“苗期叶尖数（个）”，除以覆盖面积后为“苗期叶尖数（个/m²）”，**不等同于基本苗株数**；仅 16 张公开样例的流程验证，不代表泛化精度。
- `/api/v1/detect-lodging` 默认读取本机 E5 原型权重 `D:\datasets\wheat\lodging_e5\lodging_yolov8n_cls.pt`（2,969,672 字节，SHA-256 `61734acf8375cf8e1d4f5c79491d2aaf178bed0d4c77944229bb718f0a3b9533`，权重不入库），可用 `WHEAT_LODGING_MODEL_PATH` 覆盖；`GET /api/v1/lodging/model` 可查网格、类别经验面积、val/test 指标与口径说明。输出倒伏率为**等级-经验面积映射估算**，不是像素级面积实测；仅 300/1248 张图像级弱标注抽样原型，不替代保险查勘结论，PDF 查勘报表尚未实现。CPU 冷启动首次请求约 30 秒，热身后单图约 0.3 秒。
- Windows + Anaconda 下 numpy(MKL) 与 torch 各带一份 `libiomp5md.dll`，同一进程先 `/detect` 后 `/calibrate` 会触发 OMP Error #15；`service.py` 已在导入 numpy / torch 前设置 `KMP_DUPLICATE_LIB_OK=TRUE`，如在别的环境启动仍报错，可在启动前手动设置同名环境变量。
- 默认 Python 环境若缺少 fastapi / ultralytics，请改用装有依赖的解释器（例如 `D:\dev\sdk\anaconda3\python.exe -m uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000`）。

### 2. 服务端（Fastify + Prisma + MySQL）

```bash
cd server
cp .env.example .env            # 修改 DATABASE_URL，并设置 JWT_SECRET（至少 16 位随机串）
npm install
npx prisma migrate deploy       # 按 server/prisma/migrations/ 建表（开发时可改用 migrate dev，会自动执行 seed）
npm run seed                    # 写入 13 个河南主栽品种种子数据（见 server/prisma/seed/README.md）
npm run dev                      # http://127.0.0.1:3000
```

- 管理员账号：在 `server/.env` 配置 `ADMIN_USERNAME`、`ADMIN_PASSWORD`（≥ 8 位，勿提交真实密码），执行 `npm run seed:admin`。脚本会幂等创建 / 重置 ADMIN 账号，并把历史上 `ownerId` 为空的地块归属到该管理员；`.env` 已被 `.gitignore` 忽略，`.env.example` 只保留占位符。
- 种子数据离线校验（不需要数据库）：`npm run seed:validate`
- 健康检查：`GET http://127.0.0.1:3000/api/health`（公开）；`GET /api/varieties`（公开）
- 认证接口：`POST /api/auth/register`（公开，默认 `FARMER`）、`POST /api/auth/login`（公开）、`GET /api/auth/me`（需 `Authorization: Bearer <token>`）
- 业务接口（均需 Bearer 令牌）：`GET/POST/PATCH/DELETE /api/plots`（地块编号在同一账号内唯一，不同账号可重复使用）、`GET /api/plots/:id`、`POST /api/detections`、`GET /api/plots/:id/detections`（按地块列出已落库检测记录，供前端导出 CSV）、`GET/POST /api/plots/:id/seedlings`、`POST /api/seedlings`（按地块查询/保存苗期叶尖计数记录，服务端计算 `leafTipsPerM2` 与叶尖密度参考档并事务写入 `captures(SEEDLING)` + `seedling_records`）、`GET /api/plots/:id/lodging-reports`、`POST /api/lodging-reports`（按地块查询/保存倒伏查勘记录，校验等级与倒伏率口径、图像 SHA-256 指纹唯一约束防重复用图，重复返回 409，事务写入 `captures(LODGING)` + `lodging_reports`）、`GET /api/plots/:id/trend`（含 `LEAF_TIP` 叶尖密度来源）、`GET/POST /api/plots/:id/yield-estimates`（按地块查询/保存估产记录；服务端按三要素公式复算并落库参数快照，供前端导出 CSV）；`POST /api/varieties` 仅 `ADMIN`。未登录返回 401；跨用户读取返回 404、写入返回 403。
- 角色权限：`FARMER` 仅本人地块可读写；`AGRI_STAFF` 全部地块可读、仅本人地块可写；`ADMIN` 全部地块可读写且可新增品种。公开注册不允许指定角色，农技人员 / 管理员由管理员在服务端分配。
- 本机已按上述步骤完成迁移、seed 与联调（2026-12-30）：`/api/varieties` 返回 13 个品种；注册 / 登录 / 退出、角色隔离、地块增删改查、检测记录落库与多期趋势均由真实 MySQL 支撑。未配置 `.env` 或缺少 `JWT_SECRET` 时服务启动会明确报错，页面显示失败态而不编造数据
- 构建后可用 `npm run build && node dist/index.js` 启动（需 Node 20+；服务端进程依赖 `server/.env`）
- MySQL 未启动时也可运行 `npm run typecheck`；健康检查不依赖数据库
- 若 `npm install` 或 `prisma generate` 卡在下载 Prisma 引擎，可先设置镜像：`$env:PRISMA_ENGINES_MIRROR="https://cdn.npmmirror.com/binaries/prisma"`（PowerShell）

### 3. 前端（React + TS + Vite）

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173 ，/api 代理到 127.0.0.1:3000，/vision 代理到 127.0.0.1:8000
npm run build    # 类型检查 + 生产构建
```

### 4. 数据准备（阶段一）

当前工作数据在 `D:\datasets\wheat\gwhd2021_yolo`，不复制进仓库。2026-12-29 实测：6512 张 / 275,371 框，全部 1024×1024，`train` 仅欧洲五国、加拿大在 `val`、`test` 为美澳墨中日苏丹。原始出处 Zenodo 5092309，许可与引用以源站为准；本次用的是 HF 镜像 `GlobalWheat/GWHD_2021` 转存的 parquet 转换版，由清单目录下的 `prepare_gwhd2021.py` 转换。当前 E1 数据为未清洗版本 `gwhd2021@2366b6be2328`，已知质量问题、E1 解释边界与数据变更红线统一见 [`docs/05-数据质量与口径说明.md`](docs/05-数据质量与口径说明.md)；2026-12-30 另生成 v2 候选（修复越界裁切，见 docs/05 §4.2，未用于 E1）；基础复核见 [`experiments/P0-0-healthcheck/README.md`](experiments/P0-0-healthcheck/README.md)。

仓库内的 `gwhd_to_yolo.py` 是原始 CSV 路线的辅助脚本，不是本次 D 盘转换产物的生成器：

```bash
cd vision
python scripts/gwhd_to_yolo.py \
  --csv ../data/gwhd/GWHD_2021_train.csv \
  --images ../data/gwhd/images \
  --out ../data/yolo \
  --seed 42 --val-ratio 0.1
```

## 文档索引

| 文档 | 内容 |
|---|---|
| [docs/01-需求规格说明.md](docs/01-需求规格说明.md) | 项目定位、系统边界、用户角色、M1～M7 功能需求、可用性要求 |
| [docs/02-换算机制与误差分析.md](docs/02-换算机制与误差分析.md) | 标定→面积→亩穗数→亩产的三步换算、误差来源、区间与敏感性 |
| [docs/03-数据与标注规范.md](docs/03-数据与标注规范.md) | GWHD 2021、本地数据、倒伏数据、YOLO 转换与标注一致性检验 |
| [docs/04-实验设计.md](docs/04-实验设计.md) | E1～E5 实验设计、评价指标与实验记录约定 |
| [docs/05-数据质量与口径说明.md](docs/05-数据质量与口径说明.md) | **单一事实来源**：统一数据口径句、已知质量问题清单、E1 解释边界、数据版本与变更红线 |
| [docs/06-运行部署说明.md](docs/06-运行部署说明.md) | 本地/答辩环境部署：架构与端口、MySQL/服务端/视觉/前端构建步骤、三套权重路径与 SHA-256、`scripts/start-local` 一键启动与停止、自检、故障排查、安全边界 |
| [docs/07-答辩演示材料.md](docs/07-答辩演示材料.md) | 答辩现场执行版：8 分钟与 3 分钟演示脚本、口播提示、截图索引、关键数字速查、13 个高频问答与异常兜底 |
| [experiments/C1-leaf-tip/README.md](experiments/C1-leaf-tip/README.md) | C1 苗期叶尖计数原型：LeafTip-RN 16 张公开小样本、YOLOv8n 试训失败记录、骨架端点 + TinyCNN 方案与验证指标、系统接入与口径边界 |
| [experiments/E5-lodging/README.md](experiments/E5-lodging/README.md) | E5 倒伏评估原型：Zenodo 3952422 300/1248 张分层抽样、4×1 网格 + YOLOv8n-cls、val/test 指标与混淆矩阵、查勘记录与图像指纹防重、口径边界与 PDF 未实现说明 |

## 进度路线图

- [x] 阶段 0：工程骨架、文档、视觉换算核心库与 35 项单元测试
- [ ] 阶段 1（第 1～2 周）：冬前苗情图像采集、GWHD 2021 下载与格式转换、训练环境搭建 —— GWHD 2021 转换与训练环境已完成（2026-12-29）；冬前苗情自采图像未开始
- [x] 阶段 2（第 3～5 周）：麦穗检测基线训练（yolov8n / 640 / CPU）、E1 跨域泛化实验 —— 2026-12-30 完成 8/8 轮（受本机 CPU 算力限制，未加练到 50 轮），见 `experiments/E1-cross-domain/README.md`
- [ ] 阶段 3（第 6～8 周）：本地微调（E2）、标定与面积换算接入、基本苗计数 —— 标定（`/capture`）与麦穗检测计数（`/detection`）已接入视觉服务与 E1 权重；苗期叶尖计数 C1 小样本原型已完成（口径为叶尖数 个/m²，不等同基本苗株数，见 `experiments/C1-leaf-tip/README.md`）；E2 本地微调与基本苗株数计数未开始
- [ ] 阶段 4（第 9～11 周）：产量估算模块接入、E3 消融、E4 敏感性分析 —— 产量估算页 `/yield` 已可用、E4 已完成（2026-12-30，见 `experiments/E4-sensitivity/README.md`），E3 未开始
- [ ] 阶段 5（第 12～14 周）：前端页面完善、地块建档、多期对比、报表导出、登录鉴权 —— 登录注册与角色鉴权（bcrypt + JWT、未登录 401、地块归属隔离、前端路由守卫）已完成；地块建档、多期对比页面与服务端接口、趋势页 SVG/CSV 导出、检测页按地块导出检测记录 CSV、估产页当前结果 CSV 导出与按地块保存/导出估产记录 CSV 已实现并完成本地数据库联调；PDF 报告未开始
- [ ] 阶段 6（第 15～16 周）：倒伏模块原型（E5）、实验补齐 —— E5 倒伏评估原型已完成并接入（2026-12-31，300/1248 张分层抽样、4×1 网格 + YOLOv8n-cls，test 准确率 0.7391 / Kappa 0.6459 / 倒伏率 MAE 16.48 个百分点，见 `experiments/E5-lodging/README.md`）；运行部署说明（`docs/06`）与答辩演示材料（`docs/07`）已完成；PDF 查勘报表与其余实验未补齐
- [ ] 阶段 7（第 17～18 周）：论文撰写、演示视频、答辩材料 —— 答辩演示执行版材料与真实页面截图已准备（`docs/07-答辩演示材料.md`）；论文与演示视频未开始

> 第 1～2 周为硬节点：河南小麦冬前苗情调查窗口在 11 月下旬至 12 月上旬，错过需等下一季。

## 数据与合规

- GWHD 2021：原始出处 Zenodo 5092309，许可以源站为准；本次使用 HF 镜像 `GlobalWheat/GWHD_2021` 转存的 parquet 转换版。原始数据与模型权重一律不入库。
- 倒伏数据集：Zenodo 3952422（DOI 10.5281/zenodo.3952422，CC BY 4.0），本仓库只保留 300/1248 张分层抽样实验文档与指标（`experiments/E5-lodging/`），原始 TIFF、图块、权重与 runs 均在本地 `D:\datasets\wheat\lodging_e5\`、不入库。
- 本地自采数据仅用于学术研究，不涉及个人隐私信息。
- 图像、权重、`data/` 下的运行期数据均被 `.gitignore` 忽略，详见 [data/README.md](data/README.md)。
