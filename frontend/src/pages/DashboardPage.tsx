import { Link } from 'react-router-dom';

import { Badge, Card } from '../components/ui';
import type { BadgeTone } from '../components/ui';

const PIPELINE = [
  { step: '01', title: '地块建档', desc: '登记地块、品种、播期，维护穗粒数与千粒重参数' },
  { step: '02', title: '采集与标定', desc: '俯拍图中定位 A4 标定物，透视校正得到画面覆盖的实际面积' },
  { step: '03', title: '检测与计数', desc: 'YOLOv8 检测麦穗，支持人工补漏删误后重新统计' },
  { step: '04', title: '亩穗数与估产', desc: '三要素公式推算理论亩产，给出误差区间与敏感性说明' },
];

interface StatusRow {
  module: string;
  state: string;
  tone: BadgeTone;
  detail: string;
}

// 状态表只写仓库当前真实状态；每次能力变化同步更新，避免把占位写成已完成。
const STATUS_ROWS: StatusRow[] = [
  {
    module: 'vision/ 视觉换算库',
    state: '已实现',
    tone: 'done',
    detail: '标定单应性、亩穗数换算、三要素估产与 GWHD 标注转换；换算库与视觉服务接口测试 44 项通过。',
  },
  {
    module: 'YOLOv8 检测模型（E1）',
    state: '已训练 · 已接入',
    tone: 'done',
    detail:
      'yolov8n / imgsz 640 / CPU 已完成 8/8 轮（2026-12-30），best.pt 为第 8 轮（6,501,482 字节，已 strip，权重不入库）；训练内 val mAP@0.5 0.88975、mAP@0.5:0.95 0.47914；已接入视觉服务 POST /api/v1/detect（计数工作点 conf=0.25、iou=0.6、imgsz=640）与前端检测页。',
  },
  {
    module: 'vision/ 视觉服务',
    state: '可用（本地）',
    tone: 'done',
    detail:
      '/health、GET /api/v1/model、POST /api/v1/calibrate、POST /api/v1/yield/estimate、POST /api/v1/detect 已实现并开启本地 CORS；/detect 读取本机 E1 best.pt（WHEAT_MODEL_PATH 可覆盖），模型信息与权重 SHA-256 可查；C1 新增 GET /api/v1/seedling/model 与 POST /api/v1/detect-seedling（苗期叶尖计数原型：绿色骨架端点候选 + 轻量 CNN 图像块分类 + NMS）；E5 新增 GET /api/v1/lodging/model 与 POST /api/v1/detect-lodging（4×1 网格 + YOLOv8n-cls 倒伏分级原型，权重路径可用 WHEAT_LODGING_MODEL_PATH 覆盖）。',
  },
  {
    module: 'server/ 服务端',
    state: '已联调',
    tone: 'done',
    detail:
      'Fastify + Prisma + MySQL：/api/health、注册/登录/me（bcrypt 密码哈希 + JWT 令牌）、GET/POST /api/varieties、/api/plots 增删改查、POST /api/detections、GET /api/plots/:id/detections、GET/POST /api/plots/:id/seedlings、GET /api/plots/:id/trend、GET/POST /api/plots/:id/yield-estimates 已在本地 MySQL 8 完成迁移与 seed（13 个品种）；业务接口未登录返回 401，地块/检测记录/估产记录/苗期叶尖记录按角色/归属隔离（FARMER 仅本人，AGRI_STAFF 全部可读/本人可写，ADMIN 全部读写与品种维护）；server/.env 不入库，按 README 配置即可复现。',
  },
  {
    module: 'frontend/ 前端',
    state: '主体可用',
    tone: 'partial',
    detail:
      '9 个路由已统一外壳与设计变量；登录 / 注册（登录页、路由守卫、令牌自动携带、401 失效回登录页、当前用户与退出）已接入真实接口；产量估算（/yield 三要素计算器、当前结果 CSV 导出、按地块保存并导出估产记录）、地块建档（/plots 增删改查）、采集与标定（/capture）、麦穗检测计数（/detection 含检测记录保存与按地块导出 CSV）、苗期叶尖计数（/seedling，C1 小样本原型，口径叶尖数 个/m²）、多期长势对比（/trend 原生 SVG 趋势图 + SVG/CSV 导出）均已真实可用并完成本地数据库联调；倒伏评估（/lodging，E5 原型，含查勘记录保存与图像指纹防重）已接入真实接口。',
  },
  {
    module: 'M5 苗期叶尖计数（C1 原型）',
    state: 'C1 原型',
    tone: 'partial',
    detail:
      '基于 LeafTip-RN 公开测试集小样本（16 张，12 训练 / 4 验证）训练“绿色骨架端点候选 + 轻量 CNN 32×32 图像块分类”叶尖计数原型（权重不入库）；视觉服务 /api/v1/seedling/model、/api/v1/detect-seedling、服务端 GET/POST /api/plots/:id/seedlings 与 /seedlings、前端 /seedling 页面已接入，leafTipsPerM2 落库 seedling_records 并出现在多期对比。口径为“苗期叶尖数（个/m²）”，不等同于基本苗株数，不进入估产公式；样本量有限、高置信度阈值下仅找回部分叶尖，需人工补漏/删误，仅流程验证。',
  },
  {
    module: 'M6 多期长势对比',
    state: '已联调',
    tone: 'done',
    detail:
      '服务端 GET /api/plots/:id/trend 与前端原生 SVG 趋势图、各期记录卡片已实现并完成本地数据库联调（按拍摄时间聚合各期记录，单期给出提示、失败时显示失败态，不编造趋势）；趋势页已支持导出独立 SVG 与记录明细 CSV（纯前端本地生成，不修改数据库）；检测页已支持按地块导出已落库检测记录 CSV；估产页已支持导出当前计算结果 CSV 及按地块保存/导出估产记录 CSV（服务端复算并落库参数快照）；苗期叶尖记录已接入多期对比（口径 个/m²，不与基本苗/穗数混算）；仅 PDF 报告尚未实现。',
  },
  {
    module: 'M7 倒伏评估（E5 原型）',
    state: 'E5 原型',
    tone: 'partial',
    detail:
      '基于 Zenodo 3952422（CC BY 4.0）300/1248 张分层抽样、4×1 网格切分 + YOLOv8n-cls 图块分类原型（权重不入库）；test 46 张图：准确率 0.7391、macro-F1 0.7181、Cohen’s Kappa 0.6459、倒伏率 MAE 16.48 个百分点；视觉服务 /api/v1/lodging/model 与 /api/v1/detect-lodging、服务端 GET /api/plots/:id/lodging-reports 与 POST /api/lodging-reports（图像 SHA-256 指纹唯一防重、captures + lodging_reports 落库）、前端 /lodging 已接入。倒伏率为等级-经验面积映射估算，非像素级实测；图像级弱标注、无图块级真值；PDF 查勘报表尚未实现，不替代保险查勘结论。',
  },
  {
    module: '登录 / 注册',
    state: '可用',
    tone: 'done',
    detail:
      '基础支撑已接入：注册（默认 FARMER）、登录、/api/auth/me、退出与路由守卫；密码 bcrypt 哈希存储，JWT 令牌有效期 7 天；业务接口未登录返回 401，跨用户访问返回 404/403；管理员账号由 npm run seed:admin 创建。',
  },
];

const E1_METRICS = [
  { label: '训练轮数', value: '8 / 8 轮（CPU 预算截断，不等于收敛）' },
  { label: '训练内 val（第 8 轮）', value: 'mAP@0.5 0.88975 · mAP@0.5:0.95 0.47914' },
  { label: '计数工作点 val', value: 'MAE 3.807 穗/图 · 相对误差 12.962% · R² 0.841269' },
  { label: '跨域 test（只报不调）', value: 'MAE 15.762 穗/图 · 相对误差 54.590% · R² 0.815398' },
  { label: 'test 检测（Ultralytics 默认）', value: 'mAP@0.5 0.646959 · mAP@0.5:0.95 0.288993' },
];

export default function DashboardPage() {
  return (
    <section className="dashboard">
      <header className="hero">
        <p className="eyebrow">毕业设计 · 工程骨架 v0.1.0</p>
        <h1>基于 YOLOv8 的小麦产量预估系统</h1>
        <p className="lead">
          输入一张带标定物的俯拍图，完成麦穗计数、亩穗数换算与理论亩产估算——把“下田半小时”的取样测产降到“拍照十秒”。
        </p>
        <div className="hero-actions">
          <Link className="button" to="/yield">
            试用产量估算
          </Link>
          <Link className="button button-ghost" to="/capture">
            查看采集与标定
          </Link>
        </div>
      </header>

      <section aria-labelledby="pipeline-title">
        <h2 id="pipeline-title" className="section-title">
          从图像到亩产的四步
        </h2>
        <ol className="pipeline">
          {PIPELINE.map((item) => (
            <li className="pipeline-step" key={item.step}>
              <span className="step-index">{item.step}</span>
              <h3>{item.title}</h3>
              <p>{item.desc}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="status-title">
        <h2 id="status-title" className="section-title">
          当前实现状态
        </h2>
        <div className="table-wrap">
          <table className="status-table">
            <thead>
              <tr>
                <th>模块</th>
                <th>状态</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              {STATUS_ROWS.map((row) => (
                <tr key={row.module}>
                  <td>{row.module}</td>
                  <td>
                    <Badge tone={row.tone}>{row.state}</Badge>
                  </td>
                  <td>{row.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="e1-title">
        <h2 id="e1-title" className="section-title">
          E1 跨域基线关键结果
        </h2>
        <Card
          title="YOLOv8n · GWHD 2021 · CPU（2026-12-30）"
          extra={<Badge tone="done">已训练 · 已接入 /detect</Badge>}
        >
          <dl className="metric-list">
            {E1_METRICS.map((item) => (
              <div className="metric-row" key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">
            数据口径：GWHD 2021 未清洗版本 <code>gwhd2021@2366b6be2328</code>；train 仅欧洲五国，val 选轮次，test 为
            美、澳、墨、中、日、苏丹且只报不调。train 未见中国域，E1 只能称跨域基线，不能证明国内麦田效果。
            best.pt 为第 8 轮权重，只读推理用，保存在本机 D 盘实验目录、不入 git。
          </p>
          <p className="muted">
            完整证据（数据划分、逐图计数、检测指标与局限说明）见仓库文档{' '}
            <code>experiments/E1-cross-domain/README.md</code> 与{' '}
            <code>docs/05-数据质量与口径说明.md</code>。
          </p>
        </Card>
      </section>

      <section className="card formula-card">
        <h2>核心换算公式</h2>
        <p className="formula">亩产（kg/亩）= 亩穗数 × 穗粒数 × 千粒重（g）÷ 1,000,000</p>
        <p className="muted">
          亩穗数由系统测得（每平方米穗数 × 666.7），穗粒数与千粒重按品种查表；结果标注“理论估算值”并附误差区间。
        </p>
      </section>
    </section>
  );
}
