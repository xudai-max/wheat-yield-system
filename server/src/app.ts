import cors from '@fastify/cors';
import { Prisma } from '@prisma/client';
import Fastify from 'fastify';
import type { FastifyError } from 'fastify';
import { ZodError } from 'zod';

import { detectionRoutes } from './routes/detections.js';
import { healthRoutes } from './routes/health.js';
import { plotRoutes } from './routes/plots.js';
import { trendRoutes } from './routes/trend.js';
import { varietyRoutes } from './routes/varieties.js';

export function buildApp() {
  const app = Fastify({ logger: true });

  app.register(cors, { origin: true });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: '参数校验失败', issues: error.issues });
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

  app.register(healthRoutes, { prefix: '/api' });
  app.register(varietyRoutes, { prefix: '/api' });
  app.register(plotRoutes, { prefix: '/api' });
  app.register(detectionRoutes, { prefix: '/api' });
  app.register(trendRoutes, { prefix: '/api' });

  return app;
}