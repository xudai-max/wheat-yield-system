import type { ReactNode } from 'react';

import { Badge, Card, PageHeader } from './ui';
import type { BadgeTone } from './ui';

interface ModulePlaceholderProps {
  code: string;
  title: string;
  stage: string;
  goal: ReactNode;
  capabilities: string[];
  acceptance: string[];
  /** 状态徽标文案与色调，默认“页面骨架 · 待实现” */
  badgeText?: string;
  badgeTone?: BadgeTone;
  /** 底部提示的补充说明 */
  note?: ReactNode;
}

/** 尚未进入编码阶段（或依赖未就绪）的模块页面骨架：如实展示模块定位、计划能力与验收要点。 */
export default function ModulePlaceholder({
  code,
  title,
  stage,
  goal,
  capabilities,
  acceptance,
  badgeText = '页面骨架 · 待实现',
  badgeTone = 'pending',
  note,
}: ModulePlaceholderProps) {
  return (
    <section className="module-page">
      <PageHeader
        eyebrow={`${code} · ${stage}`}
        title={title}
        lead={goal}
        badge={<Badge tone={badgeTone}>{badgeText}</Badge>}
      />

      <div className="two-col">
        <Card title="计划能力">
          <ul className="check-list">
            {capabilities.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Card>
        <Card title="验收要点">
          <ul className="check-list">
            {acceptance.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Card>
      </div>

      <p className="hint">
        {note ?? (
          <>
            本页当前为页面骨架，接口与交互将在{stage}按《docs/01-需求规格说明.md》逐步接入。
          </>
        )}
      </p>
    </section>
  );
}
