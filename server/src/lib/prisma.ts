import { PrismaClient } from '@prisma/client';

// 整个进程共用一个 PrismaClient 实例
export const prisma = new PrismaClient();