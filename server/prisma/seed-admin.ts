/**
 * 管理员账号种子脚本（仅读取本机环境变量，不把密码写进仓库）：
 * - 读取 server/.env 中的 ADMIN_USERNAME / ADMIN_PASSWORD；
 * - 幂等 upsert 一个 ADMIN 账号（已存在则重置密码并确保角色为 ADMIN）；
 * - 带 `--keep-existing` 时：若账号已存在，仅确保角色为 ADMIN，不重置现有密码
 *   （供 scripts/setup-local.ps1 重复初始化使用；新账号仍要求 ADMIN_PASSWORD ≥ 8 位）；
 * - 将历史遗留的 ownerId 为空的地块归属到该管理员，避免升级鉴权后无人可见。
 *
 * 用法：在 server/.env 配置 ADMIN_USERNAME、ADMIN_PASSWORD 后执行 `npm run seed:admin`。
 */
import 'dotenv/config';

import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

import { BCRYPT_ROUNDS } from '../src/auth-password.js';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const keepExisting = process.argv.includes('--keep-existing');
  const username = process.env.ADMIN_USERNAME?.trim();
  const password = process.env.ADMIN_PASSWORD;
  if (!username) {
    throw new Error('未配置 ADMIN_USERNAME，请在 server/.env 中设置管理员用户名');
  }

  const existing = await prisma.user.findUnique({ where: { username } });
  let admin;
  let message: string;
  if (existing && keepExisting) {
    admin =
      existing.role === 'ADMIN'
        ? existing
        : await prisma.user.update({ where: { username }, data: { role: 'ADMIN' } });
    message = `管理员账号已就绪：${admin.username}（已存在，保留现有密码并确认 ADMIN 角色）`;
  } else {
    if (!password || password.length < 8) {
      throw new Error('未配置 ADMIN_PASSWORD 或长度不足 8 位，请在 server/.env 中设置');
    }
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    admin = existing
      ? await prisma.user.update({
          where: { username },
          data: { passwordHash, role: 'ADMIN' },
        })
      : await prisma.user.create({
          data: { username, passwordHash, role: 'ADMIN' },
        });
    message = `管理员账号已就绪：${admin.username}（${existing ? '已存在，已重置密码并确认 ADMIN 角色' : '新建'}）`;
  }

  const backfilled = await prisma.plot.updateMany({
    where: { ownerId: null },
    data: { ownerId: admin.id },
  });

  console.log(`${message}；历史无归属地块补录 ${backfilled.count} 个`);
}

main()
  .catch((error) => {
    console.error('管理员种子失败：', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
