import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { authenticate, AUTH_REQUIRED_MESSAGE, hashPassword, verifyPassword } from '../auth.js';
import { prisma } from '../lib/prisma.js';

// 注册与登录：公开接口；注册固定为 FARMER，不接受客户端自报角色（防止自提权）。
const usernameSchema = z
  .string()
  .trim()
  .min(3, '用户名长度需为 3–32 位')
  .max(32, '用户名长度需为 3–32 位')
  .regex(/^[A-Za-z0-9_\u4e00-\u9fa5-]+$/, '用户名只能包含中文、字母、数字、下划线或短横线');
const passwordSchema = z.string().min(8, '密码至少 8 位').max(64, '密码最多 64 位');

const registerInput = z.object({
  username: usernameSchema,
  password: passwordSchema,
});

const loginInput = z.object({
  username: z.string().trim().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
});

const userSelect = { id: true, username: true, role: true, createdAt: true } as const;

function signToken(app: FastifyInstance, user: { id: number; username: string; role: 'FARMER' | 'AGRI_STAFF' | 'ADMIN' }) {
  return app.jwt.sign({ sub: String(user.id), username: user.username, role: user.role }, { expiresIn: '7d' });
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/auth/register', async (request, reply) => {
    const { username, password } = registerInput.parse(request.body);
    const existing = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (existing) {
      return reply.code(409).send({ error: '用户名已存在，请更换用户名' });
    }
    const passwordHash = await hashPassword(password);
    const user = await prisma.user.create({
      data: { username, passwordHash, role: 'FARMER' },
      select: userSelect,
    });
    const token = signToken(app, user);
    return reply.code(201).send({ user, token });
  });

  app.post('/auth/login', async (request, reply) => {
    const { username, password } = loginInput.parse(request.body);
    const user = await prisma.user.findUnique({ where: { username } });
    if (!user) {
      return reply.code(401).send({ error: '用户名或密码错误' });
    }
    const matched = await verifyPassword(password, user.passwordHash);
    if (!matched) {
      return reply.code(401).send({ error: '用户名或密码错误' });
    }
    const publicUser = { id: user.id, username: user.username, role: user.role, createdAt: user.createdAt };
    const token = signToken(app, publicUser);
    return reply.send({ user: publicUser, token });
  });

  app.get('/auth/me', { preHandler: authenticate }, async (request, reply) => {
    if (!request.authUser) {
      return reply.code(401).send({ error: AUTH_REQUIRED_MESSAGE });
    }
    const user = await prisma.user.findUnique({
      where: { id: request.authUser.id },
      select: userSelect,
    });
    if (!user) {
      return reply.code(401).send({ error: AUTH_REQUIRED_MESSAGE });
    }
    return user;
  });
}
