import type { ReactNode } from 'react';

interface PageHeaderProps {
  /** 模块编号与阶段，例如 “M1 · 地块建档” */
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
  /** 标题右侧状态徽标 */
  badge?: ReactNode;
  /** 标题右侧操作区（按钮等） */
  actions?: ReactNode;
}

/** 统一的页面标题区：与顶栏面包屑、内容宽度对齐。 */
export default function PageHeader({ eyebrow, title, lead, badge, actions }: PageHeaderProps) {
  const hasSide = Boolean(badge || actions);
  return (
    <header className="page-header">
      <div className="page-header-main">
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h1>{title}</h1>
        {lead ? <p className="lead">{lead}</p> : null}
      </div>
      {hasSide ? (
        <div className="page-header-side">
          {badge}
          {actions}
        </div>
      ) : null}
    </header>
  );
}
