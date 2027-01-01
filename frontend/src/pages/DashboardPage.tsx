import { Link } from 'react-router-dom';

import { Badge, Card } from '../components/ui';
import type { BadgeTone } from '../components/ui';

const PIPELINE = [
  { step: '01', title: '地块与样点建档', desc: '登记田块、面积、品种与播期，并在同一田块下建立多个采样点（样点）' },
  { step: '02', title: '采集与标定', desc: '选择地块 / 样点 / 拍摄日期 / 生育期，俯拍图定位标定物四角，透视校正得覆盖面积 S' },
  { step: '03', title: '检测与计数', desc: 'YOLOv8 检测麦穗，人工补漏删误后重算，保存本次阈值快照与样点信息' },
  { step: '04', title: '代表性检查与密度对比', desc: '同样点求均值与 CV 提示补拍；按田块 / 品种 / 生育期看分布图、趋势图并导出' },
];

interface StatusRow {
  module: string;
  state: string;
  tone: BadgeTone;
  detail: string;
}

// 状态表只写仓库当前真实状态与已确认口径；正式 GPU 指标以归档文件为准，不在此处预填数字。
const STATUS_ROWS: StatusRow[] = [
  {
    module: '题目修订（审核后）',
    state: '已确认',
    tone: 'done',
    detail:
      '题目：基于 YOLOv8 的麦穗检测计数与穗密度分析系统的设计与实现。保留麦穗检测模型、标定物换算、人工修正、多期对比；撤下或降级产量预估、置信区间、E4 敏感性分析、E5 倒伏评估、C1 冬前基本苗 / 苗期叶尖计数；新增样点管理、样点代表性检查、穗密度对比、系统设置与首次初始化 / 重置。',
  },
  {
    module: '数据层（GWHD 2021 + 数据体检）',
    state: '已完成（体检 + 漏标候选）',
    tone: 'done',
    detail:
      'GWHD 2021 为主、自拍田块图为辅，统一 YOLO 格式，按采集地点划分 train / val / test（3,655 / 1,476 / 1,381）。数据体检：GT 重叠 IoU>0.5 共 551 对 / 442 图；短边 <16 px 2,186 框 / 909 图；漏标候选（正式 E1-main-120/best.pt，conf≥0.5 且与任意 GT 最大 IoU<0.05）val 473 框 / 353 图、test 275 框 / 194 图，合计 748 框（仅候选，需人工复核，不自动补标）。v1 为正式主口径，v2 仅候选；不修改原始数据目录。',
  },
  {
    module: '模型层（正式 GPU 120 轮）',
    state: '已完成（GPU 120 轮）',
    tone: 'done',
    detail:
      '主模型 YOLOv8n（E1-main-120）与对照模型 YOLO11n（E6-compare）使用同一份 gwhd2021_yolo、同一划分、同训练预算与同评估协议，各完成 120/120 轮（固定预算，不声明收敛）；结果与对照表已归档在 experiments/E1-main-120/、experiments/E6-compare/。正式指标摘要见下方，完整对照见 experiments/E6-compare/comparison.md。旧 E1-cross-domain 的 8 轮 CPU 结果仅作历史预实验（预算截断，非收敛）。',
  },
  {
    module: 'server/ 服务端（M4 + M5 接口）',
    state: '已联调',
    tone: 'done',
    detail:
      'Fastify + Prisma + MySQL：新增 SamplePoint、Capture 扩展（样点 / 拍摄日期 / 生育期）、DetectionResult 阈值快照、Plot.isDemo 与 UserSetting；样点 CRUD、样点代表性检查（n<3 返回样点不足，CV 阈值默认 15%）、穗密度对比（按田块 / 品种 / 生育期 + 按日趋势）、设置 GET/PUT、reset-defaults、clear-records（确认词二次确认）已实现；GET /api/plots/:id/trend 已收窄为 SPIKE 单指标并返回样点 / 生育期 / 拍摄日期。',
  },
  {
    module: 'frontend/ 前端（M5 修订版）',
    state: '已联调构建',
    tone: 'done',
    detail:
      '导航与路由：新增 /density-compare（样点代表性 + 穗密度对比）、/settings（系统设置）；/plots 增加样点管理；/capture 与 /detection 接入系统默认阈值、样点、拍摄日期与生育期；/trend 仅保留 SPIKE 穗密度单指标；/yield 已改为轻量“理论产量试算”辅助工具（保留路由与入口，不进入主线）；/seedling、/lodging 导航已撤下、路由保留，标注“已降级，不列入修订后功能表”。',
  },
  {
    module: '首次初始化与重置（M6）',
    state: '已完成',
    tone: 'done',
    detail:
      'scripts/setup-local.ps1 + .bat 一键初始化（MySQL 检查 → migrate deploy → seed 品种/管理员 → 三套权重校验 → 幂等示例数据）；/api/health 组件自检（db、品种 13、models 3/3、demo 1 地块/3 样点/6 采集/6 检测）；设置页已接入自检结果、参数保存、恢复默认与清除本人业务记录（预览条数 + 确认词二次确认，不删除账号、品种、当前设置或他人数据）；clear-records 正式回归测试 2 项通过。',
  },
  {
    module: '已降级：产量预估 / 置信区间 / E4 敏感性 / E5 倒伏 / C1 苗期叶尖',
    state: '已降级，不列入修订后功能表',
    tone: 'partial',
    detail:
      '原产量估算 / 置信区间 / E4 敏感性已撤下，原估产接口与 E4 证据保留存档；/yield 已改为轻量“理论产量试算”辅助工具（仅亩穗数、穗粒数、千粒重三项输入，不展示区间/敏感性、不保存、不导出，标注非实测产量，不进入题目与功能表）；旧 E1 8 轮预实验、E5 倒伏评估原型与 C1 苗期叶尖计数原型的实验证据与权重保留，仅调整定位；/seedling、/lodging 代码保留可直达。',
  },
  {
    module: 'vision/ 视觉服务',
    state: '可用（本地）',
    tone: 'done',
    detail:
      '提供 /health、GET /api/v1/model、POST /api/v1/calibrate、POST /api/v1/detect 等接口；/detect 读取本机检测权重（可通过 WHEAT_MODEL_PATH 覆盖），模型信息与权重 SHA-256 可查。标定请求支持由系统设置传入的 plane_width_m / plane_height_m。C1 / E5 原型接口保留但不再作为主功能。',
  },
  {
    module: '登录 / 注册与权限',
    state: '可用',
    tone: 'done',
    detail:
      '注册（默认 FARMER）、登录、/api/auth/me、退出与路由守卫；密码 bcrypt 哈希存储，JWT 令牌有效期 7 天；业务接口未登录返回 401。样点写操作与业务记录按角色 / 归属校验，设置与清空记录按当前用户隔离。',
  },
];

const RESULT_POINTS = [
  {
    label: '验证集 val（n=1,476）',
    value:
      'YOLOv8n（E1-main-120）：计数 MAE 3.066、RMSE 5.441 穗/图，mAP@0.5 0.9094、mAP@0.5:0.95 0.5019；YOLO11n（E6-compare）：MAE 2.911、RMSE 5.599 穗/图，mAP@0.5 0.9107、mAP@0.5:0.95 0.5008。',
  },
  {
    label: '测试集 test（n=1,381，只报不调参）',
    value:
      'YOLOv8n（E1-main-120）：计数 MAE 11.479、RMSE 14.854 穗/图，mAP@0.5 0.6993、mAP@0.5:0.95 0.3174；YOLO11n（E6-compare）：MAE 11.356、RMSE 14.787 穗/图，mAP@0.5 0.6804、mAP@0.5:0.95 0.3003。',
  },
  {
    label: '不同密度分档',
    value:
      '按真实穗数 gt_count 分档 0–20 / 21–40 / 41–60 / >60；val 原始 61–80 档 n=15 并入 >60（原始 5 档保留在 metrics-extra.json 的 raw_bins），两模型共用同一合并规则。各档 n、MAE、RMSE、平均相对误差与平均有符号误差见 experiments/E1-main-120/metrics-extra.json 与 experiments/E6-compare/metrics-extra.json。',
  },
  {
    label: '评估口径与边界',
    value:
      '计数固定工作点 conf=0.25 / iou=0.6 / imgsz=640 / max_det=1000；mAP 使用 Ultralytics 验证器默认；单 seed=42、固定 120 轮预算不声明收敛；test 只评一次、只报告，不用于调参、选轮次或选检查点；仅同协议横向呈现，不作显著性结论。',
  },
];

const SCOPE_POINTS = [
  { label: '正式主线', value: 'GPU 120 轮：主模型 YOLOv8n（E1-main-120）+ 对照模型 YOLO11n（E6-compare）' },
  { label: '数据集与划分', value: 'GWHD 2021 未清洗版本 gwhd2021@2366b6be2328；train / val / test 按采集地点划分 3,655 / 1,476 / 1,381；test 只报不调' },
  { label: '检测评估口径', value: '计数工作点 conf=0.25、iou=0.6、imgsz=640、max_det=1000；mAP 使用 Ultralytics 验证器默认；除 mAP 外报 MAE、RMSE 与不同密度分档误差' },
  { label: '历史预实验', value: 'experiments/E1-cross-domain 的 8 轮 CPU 结果为预算截断（非收敛），只作流程与指标脚本验证，不冒充正式主结果' },
  { label: '降级与辅助工具', value: '产量预估 / 置信区间 / E4 敏感性分析 / E5 倒伏 / C1 苗期叶尖已降级，不列入修订后功能表；/yield 已改为理论产量试算辅助工具（非实测产量，不进入主线）' },
];

export default function DashboardPage() {
  return (
    <section className="dashboard">
      <header className="hero">
        <p className="eyebrow">毕业设计 · 题目修订版 v0.2.0</p>
        <h1>基于 YOLOv8 的麦穗检测计数与穗密度分析系统</h1>
        <p className="lead">
          面向地块级麦穗快速调查：按田块建立多个采样点，俯拍标定换算每平方米穗数，人工补漏删误后重算，并用样点代表性检查与穗密度对比辅助判断采样是否充分、不同田块 / 品种 / 生育期差异如何。
        </p>
        <div className="hero-actions">
          <Link className="button" to="/density-compare">
            进入穗密度对比
          </Link>
          <Link className="button button-ghost" to="/capture">
            查看采集与标定
          </Link>
        </div>
      </header>

      <section aria-labelledby="pipeline-title">
        <h2 id="pipeline-title" className="section-title">
          从图像到穗密度对比的四步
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

      <section aria-labelledby="results-title">
        <h2 id="results-title" className="section-title">
          正式结果摘要（GPU 120 轮）
        </h2>
        <Card
          title="检测 mAP 与计数误差"
          extra={<Badge tone="done">正式结果已归档</Badge>}
        >
          <dl className="metric-list">
            {RESULT_POINTS.map((item) => (
              <div className="metric-row" key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">
            数据来源：仓库 <code>experiments/E6-compare/comparison.md</code>（由正式归档结果生成并做一致性校验）与各自{' '}
            <code>metrics-extra.json</code>；test 只报不调参。旧 8 轮 CPU 结果仅作历史预实验，不替代正式结果。
          </p>
        </Card>
      </section>

      <section aria-labelledby="scope-title">
        <h2 id="scope-title" className="section-title">
          修订后口径与证据边界
        </h2>
        <Card
          title="正式主线与历史预实验分开陈述"
          extra={<Badge tone="done">正式结果已归档</Badge>}
        >
          <dl className="metric-list">
            {SCOPE_POINTS.map((item) => (
              <div className="metric-row" key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">
            说明：正式 GPU 120 轮与对照模型结果已归档到仓库 <code>experiments/E1-main-120/</code> 与{' '}
            <code>experiments/E6-compare/</code>（对照表 <code>comparison.md/.csv</code>），本页摘要数值取自归档文件；旧 8 轮 CPU 数字不替代正式结果。
          </p>
        </Card>
      </section>

      <section className="card formula-card">
        <h2>核心换算公式</h2>
        <p className="formula">穗密度（穗/m²）= 采用计数（人工修正后优先）÷ 画面覆盖面积 S（m²）</p>
        <p className="muted">
          画面覆盖面积 S 由标定框四角经单应性 / 透视校正求得；样点代表性用同田块、同生育期各样点穗密度的均值与样本标准差（n−1），变异系数 CV = 标准差 ÷ 均值 × 100%，超过系统设置阈值（默认 15%）提示补拍。
        </p>
      </section>
    </section>
  );
}
