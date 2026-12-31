import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';

import { ROLE_LABEL } from '../lib/auth';
import { NAV_GROUPS, findNavLocation, getBreadcrumb } from '../lib/navigation';
import { useAuth } from './AuthProvider';
import { Badge } from './ui';

export default function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const breadcrumb = getBreadcrumb(location.pathname);
  const current = findNavLocation(location.pathname);

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">麦</span>
          <div>
            <strong>麦穗检测与密度分析</strong>
            <small>基于 YOLOv8 · 修订版</small>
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
          <span>v0.2.0 · 题目修订版</span>
          <span>毕业设计项目</span>
        </footer>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-inner">
            <span className="breadcrumb" aria-label="面包屑">
              {breadcrumb}
            </span>
            <div className="topbar-right">
              {user ? (
                <div className="topbar-user" title={`${user.username} · ${ROLE_LABEL[user.role]}`}>
                  <span className="topbar-avatar" aria-hidden="true">
                    {user.username.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="topbar-user-meta">
                    <strong>{user.username}</strong>
                    <small>{ROLE_LABEL[user.role]}</small>
                  </span>
                </div>
              ) : null}
              <button className="button button-ghost button-small topbar-logout" type="button" onClick={handleLogout}>
                退出登录
              </button>
              <Badge tone={current ? current.item.state : 'partial'}>{current ? `v0.2.0 · ${current.item.stateLabel}` : 'v0.2.0'}</Badge>
            </div>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
