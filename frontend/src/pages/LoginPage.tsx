import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '../components/AuthProvider';
import { ApiError } from '../lib/api';
import { ROLE_DESCRIPTION, ROLE_LABEL } from '../lib/auth';

type AuthMode = 'login' | 'register';

const HERO_POINTS = [
  '密码使用 bcrypt 哈希存储，登录颁发 JWT 令牌',
  '农户仅能维护本人地块，农技人员可读全部地块',
  '未登录访问业务页面自动跳转登录，登录后回到原页面',
];

export default function LoginPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { status, user, login, register, logout } = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const redirectTarget = useMemo(() => {
    const from = (location.state as { from?: unknown } | null)?.from;
    if (typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && from !== '/login') {
      return from;
    }
    return '/';
  }, [location.state]);

  const switchMode = (next: AuthMode) => {
    if (submitting || next === mode) return;
    setMode(next);
    setPassword('');
    setConfirmPassword('');
    setError(null);
  };

  const describeAuthError = (err: unknown): string => {
    if (err instanceof ApiError) {
      if (mode === 'register' && err.status === 409) return '用户名已存在，请更换用户名。';
      if (err.status === 401) return '用户名或密码错误，请检查后重试。';
      if (err.status === 0) return '无法连接服务端，请确认本地 server 服务已启动（默认 127.0.0.1:3000）。';
      return err.message;
    }
    return err instanceof Error ? err.message : '未知错误，请稍后重试。';
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const name = username.trim();
    if (!name) {
      setError('请输入用户名。');
      return;
    }
    if (mode === 'register' && (name.length < 3 || name.length > 32)) {
      setError('用户名长度需为 3–32 位，只能包含中文、字母、数字、下划线或短横线。');
      return;
    }
    if (!password) {
      setError('请输入密码。');
      return;
    }
    if (mode === 'register' && (password.length < 8 || password.length > 64)) {
      setError('密码长度需为 8–64 位。');
      return;
    }
    if (mode === 'register' && password !== confirmPassword) {
      setError('两次输入的密码不一致，请重新确认。');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (mode === 'login') {
        await login(name, password);
      } else {
        await register(name, password);
      }
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setError(describeAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = () => {
    logout();
    setPassword('');
    setError(null);
  };

  return (
    <div className="auth-page">
      <section className="auth-hero" aria-label="系统简介">
        <div>
          <div className="auth-brand">
            <span className="brand-mark">麦</span>
            <div>
              <strong>麦穗检测与穗密度分析</strong>
              <small>基于 YOLOv8 · 修订版</small>
            </div>
          </div>
          <p className="auth-eyebrow">毕业设计 · 题目修订版</p>
          <h1>
            登录后，管理
            <br />
            属于你的麦田样点与穗密度
          </h1>
          <p className="auth-lead">
            地块与样点档案、麦穗检测记录、样点代表性检查、穗密度对比与系统设置按账号归属隔离。农户、农技人员与管理员各司其职，数据真实落库、不提供假登录。
          </p>
        </div>
        <ul className="auth-points">
          {HERO_POINTS.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </section>

      <section className="auth-panel">
        {status === 'checking' ? (
          <div className="auth-card auth-card-center" role="status" aria-live="polite">
            正在验证登录状态…
          </div>
        ) : user ? (
          <div className="auth-card auth-account">
            <p className="eyebrow">当前账号</p>
            <h2>{user.username}</h2>
            <p className="auth-role">
              <span className="badge badge-done">{ROLE_LABEL[user.role]}</span>
            </p>
            <p className="muted">{ROLE_DESCRIPTION[user.role]}。</p>
            <div className="auth-account-actions">
              <Link className="button" to="/">
                进入系统首页
              </Link>
              <button className="button button-ghost" type="button" onClick={handleLogout}>
                退出登录
              </button>
            </div>
          </div>
        ) : (
          <div className="auth-card">
            <p className="eyebrow">账号入口</p>
            <h2>{mode === 'login' ? '登录系统' : '注册新账号'}</h2>
            <p className="muted auth-subtitle">
              {mode === 'login'
                ? '使用用户名和密码登录；登录状态由服务端 JWT 令牌校验。'
                : '注册后默认创建“种植大户 / 农户”账号，仅可管理本人名下的地块。'}
            </p>

            <div className="auth-tabs" role="tablist" aria-label="登录或注册">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={mode === 'login' ? 'active' : ''}
                onClick={() => switchMode('login')}
              >
                登录
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={mode === 'register' ? 'active' : ''}
                onClick={() => switchMode('register')}
              >
                注册账号
              </button>
            </div>

            <form className="auth-form" onSubmit={(event) => void handleSubmit(event)} noValidate>
              <label className="field" htmlFor="auth-username">
                <span>用户名</span>
                <input
                  id="auth-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  placeholder="请输入用户名"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  disabled={submitting}
                />
                {mode === 'register' ? <small>3–32 位，支持中文、字母、数字、下划线、短横线</small> : null}
              </label>

              <label className="field" htmlFor="auth-password">
                <span>密码</span>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  placeholder={mode === 'login' ? '请输入密码' : '请设置 8–64 位密码'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={submitting}
                />
              </label>

              {mode === 'register' ? (
                <label className="field" htmlFor="auth-confirm">
                  <span>确认密码</span>
                  <input
                    id="auth-confirm"
                    name="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    placeholder="请再次输入密码"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    disabled={submitting}
                  />
                </label>
              ) : null}

              {error ? (
                <p className="auth-error" role="alert">
                  {error}
                </p>
              ) : null}

              <button className="button auth-submit" type="submit" disabled={submitting}>
                {submitting ? (mode === 'login' ? '登录中…' : '注册中…') : mode === 'login' ? '登录' : '注册并登录'}
              </button>
            </form>

            <p className="auth-footnote">
              {mode === 'login' ? '还没有账号？' : '已有账号？'}
              <button type="button" className="auth-link-button" onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}>
                {mode === 'login' ? '去注册' : '去登录'}
              </button>
            </p>
            <p className="auth-footnote auth-footnote-muted">
              农技人员与管理员账号不由公开注册创建，由管理员在服务端通过脚本/数据库分配。
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
