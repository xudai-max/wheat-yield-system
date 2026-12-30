/**
 * 前端登录态本地存储（token + 用户信息）。
 * 仅做持久化与事件通知，不直接调用 API，避免与 api.ts 循环依赖。
 */
export type AuthRole = 'FARMER' | 'AGRI_STAFF' | 'ADMIN';

export interface AuthUser {
  id: number;
  username: string;
  role: AuthRole;
  createdAt?: string;
}

export const ROLE_LABEL: Record<AuthRole, string> = {
  FARMER: '种植大户 / 农户',
  AGRI_STAFF: '农技人员',
  ADMIN: '管理员',
};

export const ROLE_DESCRIPTION: Record<AuthRole, string> = {
  FARMER: '仅能查看和维护本人名下的地块与检测记录',
  AGRI_STAFF: '可查看全部地块，仅可修改本人名下的地块',
  ADMIN: '可管理全部地块、检测记录与品种参数',
};

const TOKEN_KEY = 'wheat-yield:auth-token:v1';
const USER_KEY = 'wheat-yield:auth-user:v1';
export const AUTH_CHANGE_EVENT = 'wheat-yield:auth-changed';

export function getToken(): string | null {
  try {
    const token = window.localStorage.getItem(TOKEN_KEY);
    return token && token.trim() ? token : null;
  } catch {
    return null;
  }
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthUser>;
    if (
      typeof parsed.id !== 'number' ||
      typeof parsed.username !== 'string' ||
      (parsed.role !== 'FARMER' && parsed.role !== 'AGRI_STAFF' && parsed.role !== 'ADMIN')
    ) {
      return null;
    }
    return parsed as AuthUser;
  } catch {
    return null;
  }
}

export function saveAuth(token: string, user: AuthUser): void {
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
    window.localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // 浏览器禁用 localStorage 时仍允许当前页面临时使用内存态
  }
}

export function clearAuth(): void {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
  } catch {
    // ignore
  }
}

export function notifyAuthChange(): void {
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
}
