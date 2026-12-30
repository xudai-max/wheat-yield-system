/**
 * 认证与鉴权公共能力：
 * - 密码哈希使用 bcrypt（bcryptjs 纯 JS 实现，避免 Windows 原生编译）；
 * - 令牌使用 @fastify/jwt（HS256），载荷只放用户 id / username / role；
 * - authenticate 每次请求校验令牌并回查用户，确保已删除用户或角色变更即时生效；
 * - 业务路由通过 preHandler 挂载 authenticate / requireRole。
 */
import bcrypt from 'bcryptjs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Role } from '@prisma/client';

import { BCRYPT_ROUNDS, hashPassword } from './auth-password.js';
import { prisma } from './lib/prisma.js';

export { BCRYPT_ROUNDS, hashPassword };
export const AUTH_REQUIRED_MESSAGE = '未登录或登录已失效，请先登录';

export interface AuthUser {
  id: number;
  username: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser: AuthUser | null;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; username: string; role: Role };
    user: { sub: string; username: string; role: Role; iat?: number; exp?: number };
  }
}

export function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

/** 校验 Authorization: Bearer <token>，成功后在 request.authUser 上挂当前用户。 */
export async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    reply.code(401).send({ error: AUTH_REQUIRED_MESSAGE });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    reply.code(401).send({ error: AUTH_REQUIRED_MESSAGE });
    return;
  }

  let payload: { sub: string; username: string; role: Role };
  try {
    payload = await request.jwtVerify();
  } catch {
    reply.code(401).send({ error: AUTH_REQUIRED_MESSAGE });
    return;
  }

  const userId = Number(payload.sub);
  if (!Number.isInteger(userId) || userId <= 0) {
    reply.code(401).send({ error: AUTH_REQUIRED_MESSAGE });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, role: true },
  });
  if (!user) {
    reply.code(401).send({ error: AUTH_REQUIRED_MESSAGE });
    return;
  }
  request.authUser = user;
}

export function requireRole(...roles: Role[]) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!request.authUser) {
      reply.code(401).send({ error: AUTH_REQUIRED_MESSAGE });
      return;
    }
    if (!roles.includes(request.authUser.role)) {
      reply.code(403).send({ error: '权限不足：当前账号无权执行该操作' });
      return;
    }
  };
}
