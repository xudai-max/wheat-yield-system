import type { ReactNode } from 'react';

/** 模块真实状态（与页面徽标、侧栏标签共用一套口径）。 */
export type ModuleState = 'done' | 'partial' | 'pending' | 'extension';

export interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  icon: ReactNode;
  state: ModuleState;
  stateLabel: string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

const ICON = {
  width: 17,
  height: 17,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

const icons = {
  dashboard: (
    <svg {...ICON}>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20h14V9.5" />
      <path d="M10 20v-6h4v6" />
    </svg>
  ),
  plots: (
    <svg {...ICON}>
      <path d="M4 19V6l6-2 4 2 6-2v13l-6 2-4-2-6 2Z" />
      <path d="M10 4v13M14 6v13" />
    </svg>
  ),
  capture: (
    <svg {...ICON}>
      <path d="M4 8h3l2-3h6l2 3h3v11H4V8Z" />
      <circle cx="12" cy="13" r="3.2" />
    </svg>
  ),
  detection: (
    <svg {...ICON}>
      <path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 7v2M12 15v2M7 12h2M15 12h2" />
    </svg>
  ),
  yield: (
    <svg {...ICON}>
      <path d="M5 20V4M5 20h15" />
      <path d="M8 16l4-4 3 2 4-6" />
      <path d="M16 8h3v3" />
    </svg>
  ),
  seedling: (
    <svg {...ICON}>
      <path d="M12 21v-9" />
      <path d="M12 12c0-4 3-6 7-6 0 4-3 6-7 6Z" />
      <path d="M12 15c0-3-2.5-5-6-5 0 3 2.5 5 6 5Z" />
    </svg>
  ),
  trend: (
    <svg {...ICON}>
      <path d="M4 19h16" />
      <path d="M4 15l5-5 4 3 6-7" />
      <circle cx="9" cy="10" r="1.3" />
      <circle cx="13" cy="13" r="1.3" />
      <circle cx="19" cy="6" r="1.3" />
    </svg>
  ),
  lodging: (
    <svg {...ICON}>
      <path d="M12 4 3 20h18L12 4Z" />
      <path d="M12 10v4M12 17v.5" />
    </svg>
  ),
  login: (
    <svg {...ICON}>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.8-4 3.5-6 7-6s6.2 2 7 6" />
    </svg>
  ),
};

/**
 * 侧栏导航与状态标签的唯一配置源：
 * 新增页面 / 状态变化时只改这里，AppLayout 与页面徽标统一引用。
 * stateLabel 必须如实反映仓库当前能力，不得把占位页写成“可用”。
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: '总览',
    items: [{ to: '/', label: '系统首页', end: true, icon: icons.dashboard, state: 'done', stateLabel: '总览' }],
  },
  {
    title: '业务模块',
    items: [
      { to: '/plots', label: '地块建档', icon: icons.plots, state: 'pending', stateLabel: '待联调' },
      { to: '/capture', label: '采集与标定', icon: icons.capture, state: 'pending', stateLabel: '待接入' },
      { to: '/detection', label: '麦穗检测计数', icon: icons.detection, state: 'pending', stateLabel: '待接入' },
      { to: '/yield', label: '产量估算', icon: icons.yield, state: 'done', stateLabel: '可用' },
      { to: '/seedling', label: '基本苗计数', icon: icons.seedling, state: 'pending', stateLabel: '阶段五' },
      { to: '/trend', label: '多期长势对比', icon: icons.trend, state: 'pending', stateLabel: '待接入' },
      { to: '/lodging', label: '倒伏评估 · 扩展', icon: icons.lodging, state: 'extension', stateLabel: '仅原型' },
    ],
  },
  {
    title: '账号',
    items: [{ to: '/login', label: '登录 / 注册', icon: icons.login, state: 'pending', stateLabel: '阶段五' }],
  },
];

export interface NavLocation {
  group: NavGroup;
  item: NavItem;
}

export function findNavLocation(pathname: string): NavLocation | undefined {
  for (const group of NAV_GROUPS) {
    const item = group.items.find((candidate) =>
      candidate.end ? pathname === candidate.to : pathname === candidate.to || pathname.startsWith(`${candidate.to}/`),
    );
    if (item) return { group, item };
  }
  return undefined;
}

/** 面包屑：与 PageHeader 的标题保持同一层级口径（分组 / 页面）。 */
export function getBreadcrumb(pathname: string): string {
  const found = findNavLocation(pathname);
  if (!found) return '小麦产量预估系统';
  return `${found.group.title} / ${found.item.label}`;
}
