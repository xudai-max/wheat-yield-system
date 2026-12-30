import { NavLink, Outlet, useLocation } from 'react-router-dom';

import { NAV_GROUPS, findNavLocation, getBreadcrumb } from '../lib/navigation';
import { Badge } from './ui';

export default function AppLayout() {
  const location = useLocation();
  const breadcrumb = getBreadcrumb(location.pathname);
  const current = findNavLocation(location.pathname);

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
                  <span className="nav-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="nav-label">{item.label}</span>
                  <span className={`nav-tag nav-tag-${item.state}`}>{item.stateLabel}</span>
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
          <div className="topbar-inner">
            <span className="breadcrumb" aria-label="面包屑">
              {breadcrumb}
            </span>
            <Badge tone={current ? current.item.state : 'partial'}>{current ? `v0.1.0 · ${current.item.stateLabel}` : 'v0.1.0'}</Badge>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
