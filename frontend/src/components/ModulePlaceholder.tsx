interface ModulePlaceholderProps {
  code: string;
  title: string;
  stage: string;
  goal: string;
  capabilities: string[];
  acceptance: string[];
}

/** 尚未进入编码阶段的模块页面骨架：展示模块定位、计划能力与验收要点。 */
export default function ModulePlaceholder({
  code,
  title,
  stage,
  goal,
  capabilities,
  acceptance,
}: ModulePlaceholderProps) {
  return (
    <section className="module-page">
      <header className="module-header">
        <div>
          <p className="eyebrow">
            {code} · {stage}
          </p>
          <h1>{title}</h1>
          <p className="lead">{goal}</p>
        </div>
        <span className="badge badge-pending">页面骨架 · 待实现</span>
      </header>

      <div className="two-col">
        <article className="card">
          <h2>计划能力</h2>
          <ul className="check-list">
            {capabilities.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </article>
        <article className="card">
          <h2>验收要点</h2>
          <ul className="check-list">
            {acceptance.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </article>
      </div>

      <p className="hint">
        本页当前为页面骨架，接口与交互将在{stage}按《docs/01-需求规格说明.md》逐步接入。
      </p>
    </section>
  );
}