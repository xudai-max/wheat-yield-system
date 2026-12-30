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
    detail: '标定单应性、亩穗数换算、三要素估产与 GWHD 标注转换；35 项单元测试通过。',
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
      '/health、GET /api/v1/model、POST /api/v1/calibrate、POST /api/v1/yield/estimate、POST /api/v1/detect 已实现并开启本地 CORS；/detect 读取本机 E1 best.pt（WHEAT_MODEL_PATH 可覆盖），模型信息与权重 SHA-256 可查。',
  },
  {
    module: 'server/ 服务端',
    state: '已联调',
    tone: 'done',
    detail:
      'Fastify + Prisma + MySQL：/api/health、GET/POST /api/varieties、/api/plots 增删改查、POST /api/detections、GET /api/plots/:id/trend 已在本地 MySQL 8 完成迁移（server/prisma/migrations/）与 seed（13 个品种），并经 curl 与浏览器全链路实测通过；server/.env 不入库，按 README 配置 DATABASE_URL 即可复现。',
  },
  {
    module: 'frontend/ 前端',
    state: '主体可用',
    tone: 'partial',
    detail:
      '9 个路由已统一外壳与设计变量；产量估算（/yield）、地块建档（/plots 增删改查）、采集与标定（/capture）、麦穗检测计数（/detection 含检测记录保存）、多期长势对比（/trend 原生 SVG 趋势图）均已真实可用并完成本地数据库联调；基本苗、登录为阶段五占位，倒伏为扩展模块仅原型。',
  },
  {
    module: 'M5 基本苗计数',
    state: '占位',
    tone: 'pending',
    detail: '页面骨架；冬前苗情模型与记录未开始，阶段五待开发。',
  },
  {
    module: 'M6 多期长势对比',
    state: '已联调',
    tone: 'done',
    detail:
      '服务端 GET /api/plots/:id/trend 与前端原生 SVG 趋势图、各期记录卡片已实现并完成本地数据库联调（按拍摄时间聚合各期记录，单期给出提示、失败时显示失败态，不编造趋势）；趋势页已支持导出独立 SVG 与记录明细 CSV（纯前端本地生成，不修改数据库）；服务端导出接口、PDF 报告与检测记录/估产结果导出尚未实现。',
  },
  {
    module: 'M7 倒伏评估（扩展）',
    state: '仅原型占位',
    tone: 'extension',
    detail: '扩展模块，仅原型；E5 倒伏实验尚未开始，无模型与查勘记录导出。',
  },
  {
    module: '登录 / 注册',
    state: '占位',
    tone: 'pending',
    detail: '阶段五待开发；服务端暂无认证与角色鉴权，不提供假登录。',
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
          extra={<Badge tone="partial">已训练 · 未接入服务</Badge>}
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
