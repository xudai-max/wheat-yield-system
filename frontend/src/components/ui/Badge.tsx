import type { ReactNode } from 'react';

export type BadgeTone = 'done' | 'partial' | 'pending' | 'danger' | 'info' | 'extension';

interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}

/** 统一状态徽标：done=可用/已完成，partial=部分完成，pending=占位，danger=失败，info=说明，extension=扩展原型。 */
export default function Badge({ tone = 'pending', children, className = '' }: BadgeProps) {
  return <span className={`badge badge-${tone}${className ? ` ${className}` : ''}`}>{children}</span>;
}
