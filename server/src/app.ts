import 'dotenv/config';

import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import { Prisma } from '@prisma/client';
import Fastify from 'fastify';
import type { FastifyError } from 'fastify';
import { ZodError } from 'zod';

import { authRoutes } from './routes/auth.js';
import { detectionRoutes } from './routes/detections.js';
import { healthRoutes } from './routes/health.js';
import { lodgingRoutes } from './routes/lodging.js';
import { plotRoutes } from './routes/plots.js';
import { samplePointRoutes } from './routes/samplePoints.js';
import { seedlingRoutes } from './routes/seedlings.js';
import { settingsRoutes } from './routes/settings.js';
import { trendRoutes } from './routes/trend.js';
import { varietyRoutes } from './routes/varieties.js';
import { yieldEstimateRoutes } from './routes/yieldEstimates.js';

export function buildApp() {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 16) {
    throw new Error('JWT_SECRET 未配置或长度不足 16 位，请在 server/.env 中设置（参考 .env.example）');
  }

  const app = Fastify({ logger: true });

  app.register(cors, { origin: true });
  app.register(jwt, { secret: jwtSecret });
  app.decorateRequest('authUser', null);

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof ZodError) {
      const firstMessage = error.issues[0]?.message;
      return reply
        .code(400)
        .send({ error: firstMessage ? `参数校验失败：${firstMessage}` : '参数校验失败', issues: error.issues });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        return reply.code(409).send({ error: '唯一约束冲突：记录已存在' });
      }
      if (error.code === 'P2025') {
        return reply.code(404).send({ error: '记录不存在' });
      }
      if (error.code === 'P2003') {
        return reply.code(400).send({ error: '外键约束失败：关联记录不存在' });
      }
    }
    const statusCode = error.statusCode ?? 500;
    if (statusCode >= 500) {
      request.log.error(error);
      return reply.code(500).send({ error: '服务器内部错误' });
    }
    return reply.code(statusCode).send({ error: error.message });
  });

  app.register(authRoutes, { prefix: '/api' });
  app.register(healthRoutes, { prefix: '/api' });
  app.register(varietyRoutes, { prefix: '/api' });
  app.register(plotRoutes, { prefix: '/api' });
  app.register(samplePointRoutes, { prefix: '/api' });
  app.register(settingsRoutes, { prefix: '/api' });
  app.register(detectionRoutes, { prefix: '/api' });
  app.register(seedlingRoutes, { prefix: '/api' });
  app.register(lodgingRoutes, { prefix: '/api' });
  app.register(trendRoutes, { prefix: '/api' });
  app.register(yieldEstimateRoutes, { prefix: '/api' });

  return app;
}
