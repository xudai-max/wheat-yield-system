import bcrypt from 'bcryptjs';

// 独立小模块：让 prisma/seed-admin.ts 与 src/auth.ts 共用同一个 bcrypt 轮数，避免脚本导入 Fastify 依赖。
export const BCRYPT_ROUNDS = 10;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}
