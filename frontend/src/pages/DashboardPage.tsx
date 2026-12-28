import { Link } from 'react-router-dom';

const PIPELINE = [
  { step: '01', title: '地块建档', desc: '登记地块、品种、播期，维护穗粒数与千粒重参数' },
  { step: '02', title: '采集与标定', desc: '俯拍图中定位 A4 标定物，透视校正得到画面覆盖的实际面积' },
  { step: '03', title: '检测与计数', desc: 'YOLOv8 检测麦穗，支持人工补漏删误后重新统计' },
  { step: '04', title: '亩穗数与估产', desc: '三要素公式推算理论亩产，给出误差区间与敏感性说明' },
];

const STATUS_ROWS = [
  {
    module: 'vision/ 视觉换算库',
    state: '已实现',
    tone: 'done',
    detail: '标定单应性、亩穗数换算、三要素估产、GWHD 标注转换；35 项单元测试通过',
  },
  {
    module: 'server/ 服务端',
    state: '骨架',
    tone: 'partial',
    detail: 'Fastify + Prisma（MySQL）数据模型；健康检查、品种与地块接口',
  },
  {
    module: 'frontend/ 前端',
    state: '骨架',
    tone: 'partial',
    detail: '页面路由与产量估算计算器可运行，其余业务模块为占位页',
  },
  {
    module: 'YOLOv8 检测',
    state: '待接入',
    tone: 'pending',
    detail: '阶段二获取 GWHD 2021、转换标注并训练 yolov8n 基线模型',
  },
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
                    <span className={`badge badge-${row.tone}`}>{row.state}</span>
                  </td>
                  <td>{row.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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