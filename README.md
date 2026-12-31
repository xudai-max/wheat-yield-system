# 基于 YOLOv8 的麦穗检测计数与穗密度分析系统的设计与实现

> 毕业设计项目 · 工程骨架 v0.1.0
> 题目状态：2026-12-31 题目审核修订，审核老师已确认修订后题目与功能范围。本仓库按修订后口径推进；历史实验、页面、接口与权重全部保留，并按下表标注“已撤下 / 已降级”，不列入修订后功能表。
> 训练口径补充（2026-12-31）：审核老师要求主模型与对照模型均训练 **120 轮以上**，并允许使用 GPU；正式主线为 GPU 120 轮、同数据 / 同划分 / 同评估协议的两组训练，原 E1 8 轮 CPU 结果保留为历史预实验，不作为最终主结果。

面向基层农技人员与种植大户的**地块级麦穗检测计数与穗密度分析工具**：输入一张带标定物的俯拍图，输出麦穗检测计数、每平方米穗数、样点代表性检查结果，以及按田块 / 品种 / 生育期组织的穗密度对比与趋势图，把人工“下田半小时”的取样计数降到“拍照十秒”。

## 核心流程

```text
俯拍图（含标定框，默认 A4）
   │  ① 标定：定位标定框四角 → 单应矩阵 H → 透视校正 → 画面覆盖实际面积 S（m²）
   ▼
麦穗检测：YOLOv8 检测麦穗 → 人工补漏删误后重算 → 修正后穗数
   │  ② 密度换算：每平方米穗数 = 修正后穗数 ÷ S
   ▼
样点代表性检查：同一田块 + 同一生育期 → 均值、样本标准差、CV、离群点 → 差异过大提示补拍
   │  ③ 穗密度对比：按田块 / 品种 / 生育期分组 → 分布图 + 趋势图 + CSV / SVG 导出
   ▼
样点代表性结论与穗密度对比结果
```

**口径声明**：本系统只做麦穗检测计数与穗密度分析，不做实测产量，也不把穗密度直接外推为产量。旧产量预估、置信区间与敏感性分析已撤下（估产页暂留不动，不列入修订后功能表）；冬前基本苗 / 苗期叶尖计数（C1）与倒伏评估（E5）已降级，不列入修订后功能表。历史实验参数与存档口径见 [docs/04](docs/04-实验设计.md)。

## 目录结构

```text
wheat-yield-system/
├─ docs/                    # 需求规格、换算机制、数据规范、实验设计
├─ vision/                  # Python：标定与密度换算、YOLOv8 推理封装、数据转换脚本
│  ├─ wheat_vision/
│  │  ├─ calibration.py     # 标定物角点 → 单应矩阵 → 画面覆盖面积
│  │  ├─ yield_estimate.py  # 已撤下：旧产量估算代码，仅存档保留
│  │  ├─ detector.py        # YOLOv8 推理封装（延迟导入 ultralytics）
│  │  ├─ leaf_tip.py        # 已降级：C1 苗期叶尖原型，仅保留代码与证据
│  │  ├─ lodging.py         # 已降级：E5 倒伏评估原型，仅保留代码与证据
│  │  └─ service.py         # FastAPI 视觉服务（主链路 + 已降级接口保留）
│  ├─ scripts/              # GWHD / LeafTip-RN / Zenodo 倒伏数据转换与训练脚本
│  └─ tests/                # 单元测试（换算库 + 视觉服务接口，44 项）
├─ server/                  # Node.js：Fastify + Prisma + MySQL
│  ├─ prisma/schema.prisma  # 用户、品种、地块、采集、检测、估产/苗期/倒伏（存档）、设置
│  ├─ prisma/seed-admin.ts  # 管理员账号种子（读 server/.env，不硬编码密码）
│  └─ src/                  # 应用入口、错误处理、认证鉴权、地块 / 检测 / 趋势等路由
├─ frontend/                # React + TypeScript + Vite 前端
│  └─ src/                  # 布局、页面路由、登录守卫、基础 UI 组件
├─ experiments/             # E1 主线、E6 对照（待执行）、P0 数据体检；E4/C1/E5 存档
├─ scripts/                 # 本地启动 / 停止 / 自检脚本（setup 待实施）
├─ docs/defense/            # 修订前答辩演示截图与公开样例图（docs/07 引用）
├─ data/                    # 本地数据目录（原始数据、权重不入库）
└─ README.md
```

## 模块与当前状态

| 需求模块 | 目录 / 位置 | 当前状态 | 说明 |
|---|---|---|---|
| 视觉标定与换算核心（应用层 R5） | `vision/wheat_vision/` | **已实现** | 标定单应性、覆盖面积、每平方米穗数换算；换算库与视觉服务接口测试在 anaconda 环境下 pytest 实测 44 项通过（2026-12-31）。`yield_estimate.py` 属已撤下估产模块，仅保留代码与历史测试 |
| GWHD 标注转换（数据层 R1） | `vision/scripts/gwhd_to_yolo.py` | **已实现** | CSV → YOLO 标签、训练 / 验证划分、`wheat.yaml`；本次 E1 实际数据由工作台 `wheat-data/prepare_gwhd2021.py` 转换 |
| 数据体检补全（数据层 R1） | `experiments/P0-0-healthcheck/` | **待实施** | 已有基础计数与只读质量复核；重叠框统计、漏标候选、`< 16 px` 过小目标与 v2 体检报告按修订计划补充，尚未生成 |
| Python 视觉服务 | `vision/wheat_vision/service.py` | **可用（本地）** | 主链路：`/health`、`GET /api/v1/model`、`POST /api/v1/calibrate`、`POST /api/v1/detect`（E1 `best.pt`，输出检测框 / 穗数 / 图像尺寸）；已撤下暂留：`POST /api/v1/yield/estimate`；已降级保留：`GET /api/v1/seedling/model`、`POST /api/v1/detect-seedling`（C1）与 `GET /api/v1/lodging/model`、`POST /api/v1/detect-lodging`（E5），不列入修订后功能表 |
| 服务端 | `server/` | **已联调（本地 MySQL）** | 现有接口：`/api/health`、注册 / 登录 / me、`GET/POST /api/varieties`、`GET/POST/PATCH/DELETE /api/plots`、`GET /api/plots/:id`、`POST /api/detections`、`GET /api/plots/:id/detections`、`GET /api/plots/:id/trend`、`GET/POST /api/plots/:id/yield-estimates`（已撤下暂留）、苗期叶尖与倒伏查勘接口（已降级保留）；已在本地 MySQL 8 完成迁移（`server/prisma/migrations/`）与 seed（13 个品种），并经 curl 与浏览器全链路验证；`server/.env` 不入库 |
| 前端页面 | `frontend/` | **主体可用（待按修订调整）** | 现有 9 个路由统一外壳；`/login`、`/plots`、`/capture`、`/detection`、`/yield`（暂留不动）、`/seedling`（C1，已降级）、`/trend`、`/lodging`（E5，已降级）均已接入真实接口；修订后导航撤下 `/lodging`、`/seedling`（路由保留）、趋势页移除叶尖系列、增加样点 / 代表性 / 密度对比 / 设置页面，尚未实施 |
| 修订新增：样点管理、代表性检查、穗密度对比、系统设置（R3 / R6 / R7 / R8） | `server/` + `frontend/` + `scripts/` | **待实施** | 数据模型、接口、页面、初始化与重置按修订计划推进；当前尚未写入代码，不提前标为可用 |
| YOLOv8 检测模型（模型层 R2 / E1） | `vision/wheat_vision/detector.py` | **8 轮 CPU 预实验已训练；正式 120 轮 GPU 待执行** | GWHD 2021 单类 YOLO：实测 6512 图 / 275,371 框，全部 1024×1024；yolov8n / 640 / CPU 预实验 E1 已完成 8/8 轮（2026-12-30，`best.pt` 为第 8 轮，训练内 val mAP@0.5 0.88975、mAP@0.5:0.95 0.47914）；按老师新要求，8 轮仅作历史预实验、不声明收敛，正式主实验须在 GPU 上训练 120 轮并写入 `experiments/E1-main-120/`。预实验 test 计数误差、检测指标见 [`experiments/E1-cross-domain/README.md`](experiments/E1-cross-domain/README.md)，数据版本与解释边界见 [`docs/05-数据质量与口径说明.md`](docs/05-数据质量与口径说明.md)。权重不入库，`/detect` 按 `WHEAT_MODEL_PATH`（默认 D 盘 E1 预实验 `best.pt`）读取并校验 SHA-256；正式 120 轮权重完成后替换并重新记录 SHA-256 |
| 对照模型（模型层 R2 / E6） | `experiments/E6-compare/` | **待执行（GPU 120 轮）** | 按修订方案与老师补充要求：与 YOLOv8n 同数据 v1、同划分、同 GPU 硬件环境、同 `imgsz=640 / batch=8 / epochs=120 / seed=42`、同评估协议；首选 YOLO11n（目标 GPU 环境预检确认 `ultralytics==8.4.265` 可加载、权重来源与 SHA-256）；产出 mAP、MAE、RMSE、密度分档误差与耗时对照表；尚未开训，无结果 |
| 登录注册与角色（基础支撑） | `server/` + `frontend/` | **可用** | bcrypt 密码哈希 + JWT 令牌（7 天）；公开注册默认 `FARMER`，禁止自提权；未登录访问业务接口 401；`FARMER` 仅本人地块读写，`AGRI_STAFF` 全部地块可读 / 本人地块可写，`ADMIN` 全部读写 + 品种新增；管理员账号由 `npm run seed:admin` 创建并自动接收历史无归属地块 |
| C1 苗期叶尖计数原型 | `vision/` + `server/` + `frontend/` | **已降级，不列入修订后功能表** | 代码、路由、页面、权重与实验证据全部保留，导航撤下；数据 LeafTip-RN 公开测试集 16 张（12 训练 / 4 验证，CC0）；口径为“苗期叶尖数（个/m²）”，不等同基本苗株数、不进入估产公式。详见 [`experiments/C1-leaf-tip/README.md`](experiments/C1-leaf-tip/README.md) |
| E5 倒伏评估原型 | `vision/` + `server/` + `frontend/` | **已降级，不列入修订后功能表** | 代码、路由、页面、权重与实验证据全部保留，导航撤下；数据 Zenodo 3952422（CC BY 4.0）300/1248 张分层抽样；测试集 46 张准确率 0.7391、macro-F1 0.7181、Kappa 0.6459、倒伏率 MAE 16.48 个百分点；倒伏率为等级-经验面积映射估算，不是像素级实测，不替代保险查勘结论。详见 [`experiments/E5-lodging/README.md`](experiments/E5-lodging/README.md) |
| 旧产量估算与 E4 敏感性 | `vision/` + `server/` + `frontend/` + `experiments/E4-sensitivity/` | **已撤下 / 已降级，不列入修订后功能表** | 估产页面与接口暂留不动；E4 结果与证据保留存档；不再作为修订后功能或主线实验，是否改“理论产量试算”另行安排 |

## 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | React 18、TypeScript、Vite、React Router | Node.js 技术生态；图表与导出优先沿用原生 SVG |
| 服务端 | Node.js、Fastify、Prisma、MySQL | 业务接口、鉴权、数据持久化、设置与统计 |
| 视觉服务 | Python、numpy、YOLOv8（ultralytics）、FastAPI | 图像预处理、模型推理、标定与穗密度换算（旧产量估算仅存档） |
| 数据库 | MySQL 8 | 表结构见 `server/prisma/schema.prisma` |

## 快速开始

> 说明：以下为当前已实现能力的启动方式；修订新增的样点、代表性检查、穗密度对比、系统设置与一键初始化脚本尚未实施，完成后在本节补充。

### 1. 视觉换算库与测试（只需 numpy）

```bash
cd vision
python -m unittest discover -s tests -v
# pytest 实测 44 项通过（anaconda 环境，2026-12-31）
python -m pytest tests -q
```

完整推理依赖（含 ultralytics、opencv、fastapi、python-multipart）见 `vision/requirements.txt`：

```bash
cd vision
pip install -r requirements.txt
uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000   # 启动视觉服务
```

- `/api/v1/detect` 默认读取本机 E1 权重（`D:\datasets\wheat\e1_experiments\E1-cross-domain\runs\yolov8n_full_e8\weights\best.pt`，6,501,482 字节，权重不入库），可用环境变量 `WHEAT_MODEL_PATH` 覆盖；`GET /api/v1/model` 返回路径、大小与 SHA-256 校验结果。
- `/api/v1/detect-seedling`（C1）与 `/api/v1/detect-lodging`（E5）为已降级保留接口，权重路径、口径与边界分别见对应实验 README 与 `docs/07`；不列入修订后功能表。
- `/api/v1/yield/estimate` 属已撤下估产模块，仅保留接口与历史测试；当前前端估产页暂留不动。
- Windows + Anaconda 下 numpy(MKL) 与 torch 各带一份 `libiomp5md.dll`，`service.py` 已在导入前设置 `KMP_DUPLICATE_LIB_OK=TRUE`；默认 Python 缺少依赖时请改用装有依赖的解释器（例如 `D:\dev\sdk\anaconda3\python.exe`）。

### 2. 服务端（Fastify + Prisma + MySQL）

```bash
cd server
cp .env.example .env            # 修改 DATABASE_URL，并设置 JWT_SECRET（至少 16 位随机串）
npm install
npx prisma migrate deploy       # 按 server/prisma/migrations/ 建表（开发时可改用 migrate dev）
npm run seed                    # 写入 13 个河南主栽品种种子数据（见 server/prisma/seed/README.md）
npm run dev                      # http://127.0.0.1:3000
```

- 管理员账号：在 `server/.env` 配置 `ADMIN_USERNAME`、`ADMIN_PASSWORD`（≥ 8 位，勿提交真实密码），执行 `npm run seed:admin`。脚本会幂等创建 / 重置 ADMIN 账号，并把历史上 `ownerId` 为空的地块归属到该管理员；`.env` 已被 `.gitignore` 忽略，`.env.example` 只保留占位符。
- 种子数据离线校验（不需要数据库）：`npm run seed:validate`
- 健康检查：`GET http://127.0.0.1:3000/api/health`（公开）；`GET /api/varieties`（公开）
- 认证接口：`POST /api/auth/register`（公开，默认 `FARMER`）、`POST /api/auth/login`（公开）、`GET /api/auth/me`（需 `Authorization: Bearer <token>`）
- 现有业务接口（均需 Bearer 令牌）：`GET/POST/PATCH/DELETE /api/plots`、`GET /api/plots/:id`、`POST /api/detections`、`GET /api/plots/:id/detections`、`GET /api/plots/:id/trend`；`GET/POST /api/plots/:id/yield-estimates`（已撤下暂留）、`GET/POST /api/plots/:id/seedlings` 与 `POST /api/seedlings`（C1 已降级）、`GET /api/plots/:id/lodging-reports` 与 `POST /api/lodging-reports`（E5 已降级）；`POST /api/varieties` 仅 `ADMIN`。未登录返回 401；跨用户读取返回 404、写入返回 403。修订新增的样点、代表性检查、穗密度对比、设置与重置接口待实施，届时更新本节。
- 角色权限：`FARMER` 仅本人地块可读写；`AGRI_STAFF` 全部地块可读、仅本人地块可写；`ADMIN` 全部地块可读写且可新增品种；清空测试记录仅作用于当前用户。
- 本机已按上述步骤完成迁移、seed 与联调（2026-12-30）；未配置 `.env` 或缺少 `JWT_SECRET` 时服务启动会明确报错，页面显示失败态而不编造数据。
- 构建后可用 `npm run build && node dist/index.js` 启动（需 Node 20+）；MySQL 未启动时仍可运行 `npm run typecheck`。
- 若 `npm install` 或 `prisma generate` 卡在下载 Prisma 引擎，可先设置镜像：`$env:PRISMA_ENGINES_MIRROR="https://cdn.npmmirror.com/binaries/prisma"`（PowerShell）。

### 3. 前端（React + TS + Vite）

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173，/api 代理到 127.0.0.1:3000，/vision 代理到 127.0.0.1:8000
npm run build    # 类型检查 + 生产构建
```

### 4. 数据准备（数据层）

当前工作数据在 `D:\datasets\wheat\gwhd2021_yolo`，不复制进仓库。2026-12-29 实测：6512 张 / 275,371 框，全部 1024×1024，`train` 仅欧洲五国、加拿大在 `val`、`test` 为美澳墨中日苏丹。原始出处 Zenodo 5092309，许可与引用以源站为准；本次用的是 HF 镜像 `GlobalWheat/GWHD_2021` 转存的 parquet 转换版，由 `wheat-data/prepare_gwhd2021.py` 转换。当前 E1 数据为未清洗版本 `gwhd2021@2366b6be2328`，已知质量问题、解释边界与变更红线统一见 [`docs/05-数据质量与口径说明.md`](docs/05-数据质量与口径说明.md)；2026-12-30 另生成 v2 候选（修复越界裁切，见 docs/05 §4.2，未用于 E1）；基础复核见 [`experiments/P0-0-healthcheck/README.md`](experiments/P0-0-healthcheck/README.md)。

仓库内 `vision/scripts/gwhd_to_yolo.py` 是原始 CSV 路线的辅助脚本，不是 D 盘转换产物的生成器，用法示例从略，参数见脚本头部说明。

## 文档索引

| 文档 | 内容 |
|---|---|
| [docs/01-需求规格说明.md](docs/01-需求规格说明.md) | 修订后项目定位、系统边界、用户角色、数据层 / 模型层 / 应用层 / 系统设置需求、旧功能处置 |
| [docs/02-换算机制与误差分析.md](docs/02-换算机制与误差分析.md) | 历史标定→面积→亩穗数→亩产换算说明；产量部分已撤下，仅作存档阅读 |
| [docs/03-数据与标注规范.md](docs/03-数据与标注规范.md) | GWHD 2021、本地数据、历史倒伏数据、YOLO 转换与标注一致性检验 |
| [docs/04-实验设计.md](docs/04-实验设计.md) | 修订后 E1 + E6 主线、计数误差与密度分档指标、降级实验说明 |
| [docs/05-数据质量与口径说明.md](docs/05-数据质量与口径说明.md) | **单一事实来源**：统一数据口径句、已知质量问题清单、E1 解释边界、数据版本与变更红线 |
| [docs/06-运行部署说明.md](docs/06-运行部署说明.md) | 本地 / 答辩环境部署与启动脚本说明（修订前版本，待补充 setup 与新功能） |
| [docs/07-答辩演示材料.md](docs/07-答辩演示材料.md) | 修订前答辩演示脚本与截图索引；涉及旧功能部分按“已撤下 / 已降级”口径阅读，统稿待后续完成 |
| [experiments/E1-cross-domain/README.md](experiments/E1-cross-domain/README.md) | E1 跨域基线完整证据与解释边界 |
| [experiments/C1-leaf-tip/README.md](experiments/C1-leaf-tip/README.md) | C1 苗期叶尖计数原型（已降级，不列入修订后功能表） |
| [experiments/E5-lodging/README.md](experiments/E5-lodging/README.md) | E5 倒伏评估原型（已降级，不列入修订后功能表） |

## 修订后工作路线（2026-12-31 起）

- [x] 文档口径：`docs/01` 按修订后功能重写，`docs/04` 增补 E6、RMSE 与密度分档，`README` 状态与模块表同步；申报材料与论文暂不动
- [x] 口径补充（2026-12-31 老师确认）：主模型与对照模型均改为 **GPU、120 轮**；原 E1 8 轮 CPU 降为历史预实验
- [ ] 数据体检补全：只读补充 GT 重叠框、过小目标与 v1 / v2 取舍建议；漏标候选改用正式 120 轮模型在 val / test 预测后生成
- [ ] 指标补算：基于正式 120 轮逐图 CSV 补算 val / test RMSE 与密度分档误差，不改现有 `metrics.json`
- [ ] 正式 120 轮实验（GPU）：YOLOv8n 主线（`E1-main-120`）与对照模型 YOLO11n（`E6-compare`）同数据、同划分、同预算训练并评估，产出对照表
- [ ] 数据模型与接口：样点管理、代表性检查、穗密度对比、系统设置、示例数据与清空 / 重置接口
- [ ] 前端：导航撤下 `/lodging`、`/seedling`（路由保留），趋势页只留 SPIKE，新增样点 / 代表性 / 密度对比 / 设置页面；`/yield` 不动
- [ ] 首次初始化与重置：本地 setup 脚本、三套权重校验、`/api/health` 组件自检、重置接口自动化测试
- [ ] 材料统一更新（M7）：按已确认的新题目统一论文、申报材料与全量文档口径，`/yield` 是否改“理论产量试算”按另行安排

> 当前进度：完成文档口径与 120 轮 GPU 口径补充（M0）；M1–M6 尚未开始，样点管理、系统设置等新功能在当前运行版本中尚不存在；正式 120 轮实验待 GPU 环境开机后执行。

## 数据与合规

- GWHD 2021：原始出处 Zenodo 5092309，许可以源站为准；本次使用 HF 镜像 `GlobalWheat/GWHD_2021` 转存的 parquet 转换版。原始数据与模型权重一律不入库。
- 倒伏数据集（E5，已降级）：Zenodo 3952422（DOI 10.5281/zenodo.3952422，CC BY 4.0），本仓库只保留 300/1248 张分层抽样实验文档与指标（`experiments/E5-lodging/`），原始 TIFF、图块、权重与 runs 均在本地 `D:\datasets\wheat\lodging_e5\`、不入库。
- 本地自采数据仅用于学术研究，不涉及个人隐私信息；自采田块图放独立目录，不并入 `gwhd2021_yolo`，不原地覆盖任何数据目录。
- 图像、权重、`data/` 下的运行期数据均被 `.gitignore` 忽略，详见 [data/README.md](data/README.md)；E4 / C1 / E5 历史证据保留，不随降级删除。
