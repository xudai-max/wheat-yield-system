import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { authenticate, requireRole } from '../auth.js';
import { prisma } from '../lib/prisma.js';

// M1：品种参数维护。查询公开（登录页之外也用于说明口径），新增仅 ADMIN。
const varietyInput = z.object({
  name: z.string().trim().min(1).max(64),
  grainsPerSpike: z.number().positive(),
  thousandGrainWeightG: z.number().positive(),
  grainsTolerance: z.number().min(0).lt(1).optional(),
  tgwTolerance: z.number().min(0).lt(1).optional(),
});

export async function varietyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/varieties', async () => {
    return prisma.variety.findMany({ orderBy: { name: 'asc' } });
  });

  app.post('/varieties', { preHandler: [authenticate, requireRole('ADMIN')] }, async (request, reply) => {
    const data = varietyInput.parse(request.body);
    const variety = await prisma.variety.create({ data });
    return reply.code(201).send(variety);
  });
}
