import type { ReactNode } from 'react';

interface CardProps {
  /** 卡片标题（对应 h2）；不传则渲染无标题卡片 */
  title?: ReactNode;
  /** 标题行右侧的附加内容（徽标、按钮等） */
  extra?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** 通用内容卡片：复用现有 .card 视觉（白底、14px 圆角、细边框、阴影）。 */
export default function Card({ title, extra, className = '', children }: CardProps) {
  return (
    <article className={`card${className ? ` ${className}` : ''}`}>
      {title || extra ? (
        <div className="card-head">
          {title ? <h2>{title}</h2> : <span />}
          {extra ? <div className="card-extra">{extra}</div> : null}
        </div>
      ) : null}
      {children}
    </article>
  );
}
