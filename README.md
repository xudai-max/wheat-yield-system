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
│  │  └─ service.py         # FastAPI 视觉服务
│  ├─ scripts/gwhd_to_yolo.py   # GWHD 2021 CSV → YOLO 格式
│  └─ tests/                # 单元测试（unittest，35 项）
├─ server/                  # Node.js：Fastify + Prisma + MySQL
│  ├─ prisma/schema.prisma  # 用户、品种、地块、采集、检测、估产、倒伏等数据模型
│  └─ src/                  # 应用入口、错误处理、品种与地块路由
├─ frontend/                # React + TypeScript + Vite 前端
│  └─ src/                  # 布局、9 个页面路由、估产计算器（已可用）
├─ experiments/             # E1～E5 实验记录（阶段二起补充）
├─ data/                    # 本地数据目录（原始数据、权重不入库）
└─ README.md
```

## 模块与当前状态

| 需求模块 | 目录 / 位置 | 当前状态 | 说明 |
|---|---|---|---|
| 视觉换算核心（M2 / M4） | `vision/wheat_vision/` | **已实现** | 标定单应性、面积换算、亩穗数、三要素估产、多画面均值；35 项单元测试通过 |
| GWHD 标注转换（M3 数据准备） | `vision/scripts/gwhd_to_yolo.py` | **已实现** | CSV → YOLO 标签、训练/验证划分、`wheat.yaml` |
| Python 视觉服务 | `vision/wheat_vision/service.py` | 骨架 | `/health`、`/api/v1/calibrate`、`/api/v1/yield/estimate`；`/detect` 待模型就绪后接入 |
| 服务端（M1 接口） | `server/` | 骨架 | Fastify + Prisma；健康检查、品种参数与地块接口；数据模型覆盖 M1～M7 |
| 前端页面 | `frontend/` | 骨架 | 布局 + 9 个路由；**产量估算计算器已可用**（13 个河南主栽品种下拉、审定参数/来源展示，默认示例为中位田块 40 万穗 × 33 粒 × 44 g），其余模块为占位页 |
| YOLOv8 检测模型（M3 / M5 / M7） | `vision/wheat_vision/detector.py` | E1 基线已训练（未接入服务） | GWHD 2021 单类 YOLO：实测 6512 图 / 275,371 框，全部 1024×1024；yolov8n / 640 / CPU 跨域基线 E1 已完成 8/8 轮（2026-12-30，`best.pt` 为第 8 轮，训练内 val mAP@0.5 0.88975、mAP@0.5:0.95 0.47914）；跨域 test 与计数误差见 [`experiments/E1-cross-domain/README.md`](experiments/E1-cross-domain/README.md)，数据版本（未清洗 `gwhd2021@2366b6be2328`）、质量清单与解释边界见 [`docs/05-数据质量与口径说明.md`](docs/05-数据质量与口径说明.md)。权重不入库，`/detect` 尚未接入该权重 |
| 登录注册与角色（基础支撑） | `server/` + `frontend/` | 未开始 | 阶段五接入 |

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
# Ran 35 tests ... OK
```

完整推理与训练依赖（含 ultralytics、opencv、fastapi）见 `vision/requirements.txt`：

```bash
cd vision
pip install -r requirements.txt
uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000   # 启动视觉服务
```

### 2. 服务端（Fastify + Prisma + MySQL）

```bash
cd server
cp .env.example .env            # 修改 DATABASE_URL 为本地 MySQL 连接串
npm install
npx prisma migrate dev --name init   # 首次建库建表（需 MySQL 已启动）
npm run seed                         # 写入 13 个河南主栽品种种子数据（见 server/prisma/seed/README.md）
npm run dev                          # http://127.0.0.1:3000
```

- 种子数据离线校验（不需要数据库）：`npm run seed:validate`
- 健康检查：`GET http://127.0.0.1:3000/api/health`
- 已实现接口：`GET/POST /api/varieties`，`GET/POST/PATCH/DELETE /api/plots`、`GET /api/plots/:id`
- MySQL 未启动时也可运行 `npm run typecheck`；健康检查不依赖数据库
- 若 `npm install` 或 `prisma generate` 卡在下载 Prisma 引擎，可先设置镜像：`$env:PRISMA_ENGINES_MIRROR="https://cdn.npmmirror.com/binaries/prisma"`（PowerShell）

### 3. 前端（React + TS + Vite）

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173 ，/api 代理到 127.0.0.1:3000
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

## 进度路线图

- [x] 阶段 0：工程骨架、文档、视觉换算核心库与 35 项单元测试
- [ ] 阶段 1（第 1～2 周）：冬前苗情图像采集、GWHD 2021 下载与格式转换、训练环境搭建 —— GWHD 2021 转换与训练环境已完成（2026-12-29）；冬前苗情自采图像未开始
- [x] 阶段 2（第 3～5 周）：麦穗检测基线训练（yolov8n / 640 / CPU）、E1 跨域泛化实验 —— 2026-12-30 完成 8/8 轮（受本机 CPU 算力限制，未加练到 50 轮），见 `experiments/E1-cross-domain/README.md`
- [ ] 阶段 3（第 6～8 周）：本地微调（E2）、标定与面积换算接入、基本苗计数
- [ ] 阶段 4（第 9～11 周）：产量估算模块接入、E3 消融、E4 敏感性分析 —— E4 已完成（2026-12-30，见 `experiments/E4-sensitivity/README.md`），其余未开始
- [ ] 阶段 5（第 12～14 周）：前端页面完善、地块建档、多期对比、报表导出、登录鉴权
- [ ] 阶段 6（第 15～16 周）：倒伏模块原型（E5）、实验补齐
- [ ] 阶段 7（第 17～18 周）：论文撰写、演示视频、答辩材料

> 第 1～2 周为硬节点：河南小麦冬前苗情调查窗口在 11 月下旬至 12 月上旬，错过需等下一季。

## 数据与合规

- GWHD 2021：原始出处 Zenodo 5092309，许可以源站为准；本次使用 HF 镜像 `GlobalWheat/GWHD_2021` 转存的 parquet 转换版。原始数据与模型权重一律不入库。
- 本地自采数据仅用于学术研究，不涉及个人隐私信息。
- 图像、权重、`data/` 下的运行期数据均被 `.gitignore` 忽略，详见 [data/README.md](data/README.md)。
