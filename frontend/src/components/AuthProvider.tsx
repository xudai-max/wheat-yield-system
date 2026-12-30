import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { fetchMe, loginAccount, registerAccount } from '../lib/api';
import {
  AUTH_CHANGE_EVENT,
  clearAuth,
  getStoredUser,
  getToken,
  saveAuth,
  type AuthUser,
} from '../lib/auth';

type AuthStatus = 'checking' | 'authed' | 'guest';

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  login: (username: string, password: string) => Promise<AuthUser>;
  register: (username: string, password: string) => Promise<AuthUser>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(() => (getToken() ? 'checking' : 'guest'));
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser());

  useEffect(() => {
    let cancelled = false;
    const token = getToken();
    if (!token) {
      setStatus('guest');
      setUser(null);
    } else {
      // 以 /api/auth/me 为准校验本地令牌；401 时 api 层会清空本地登录态并派发 auth-changed
      fetchMe()
        .then((me) => {
          if (cancelled) return;
          saveAuth(token, me);
          setUser(me);
          setStatus('authed');
        })
        .catch(() => {
          if (cancelled) return;
          if (!getToken()) {
            setUser(null);
            setStatus('guest');
          } else {
            // 网络错误而非 401：保留本地用户，但不放行受保护页面
            setStatus('guest');
          }
        });
    }

    const handleAuthChange = () => {
      if (!getToken()) {
        setUser(null);
        setStatus('guest');
      }
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key && event.key.startsWith('wheat-yield:auth-')) {
        if (!getToken()) {
          setUser(null);
          setStatus('guest');
        }
      }
    };
    window.addEventListener(AUTH_CHANGE_EVENT, handleAuthChange);
    window.addEventListener('storage', handleStorage);
    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_CHANGE_EVENT, handleAuthChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const result = await loginAccount({ username, password });
    saveAuth(result.token, result.user);
    setUser(result.user);
    setStatus('authed');
    return result.user;
  }, []);

  const register = useCallback(async (username: string, password: string) => {
    const result = await registerAccount({ username, password });
    saveAuth(result.token, result.user);
    setUser(result.user);
    setStatus('authed');
    return result.user;
  }, []);

  const logout = useCallback(() => {
    clearAuth();
    setUser(null);
    setStatus('guest');
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, login, register, logout }),
    [status, user, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return ctx;
}

/** 路由守卫：未登录跳转 /login 并记录来源路径；登录后返回原页面。 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'checking') {
    return (
      <div className="auth-loading" role="status" aria-live="polite">
        正在验证登录状态…
      </div>
    );
  }
  if (status === 'guest') {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return <>{children}</>;
}
