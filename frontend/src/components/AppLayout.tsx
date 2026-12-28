import { NavLink, Outlet, useLocation } from 'react-router-dom';

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  { title: '总览', items: [{ to: '/', label: '系统首页', end: true }] },
  {
    title: '业务模块',
    items: [
      { to: '/plots', label: '地块建档' },
      { to: '/capture', label: '采集与标定' },
      { to: '/detection', label: '麦穗检测计数' },
      { to: '/yield', label: '产量估算' },
      { to: '/seedling', label: '基本苗计数' },
      { to: '/trend', label: '多期长势对比' },
      { to: '/lodging', label: '倒伏评估 · 扩展' },
    ],
  },
  { title: '账号', items: [{ to: '/login', label: '登录 / 注册' }] },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

export default function AppLayout() {
  const location = useLocation();
  const current = ALL_ITEMS.find((item) => item.to === location.pathname);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">麦</span>
          <div>
            <strong>小麦产量预估</strong>
            <small>YOLOv8 · 地块级估产</small>
          </div>
        </div>

        <nav className="nav" aria-label="主导航">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.title}>
              <p className="nav-title">{group.title}</p>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <footer className="sidebar-footer">
          <span>v0.1.0 · 工程骨架</span>
          <span>毕业设计项目</span>
        </footer>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <span className="breadcrumb">小麦产量预估系统 / {current?.label ?? '页面'}</span>
          <span className="badge badge-partial">骨架版本 v0.1.0</span>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}