import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { prisma } from '../lib/prisma.js';

// M1：地块建档。登录与鉴权在阶段五接入，当前 ownerId 可省略（为空表示暂未归属用户）。
const plotInput = z.object({
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(128),
  areaMu: z.number().positive(),
  location: z.string().trim().max(255).optional(),
  varietyId: z.number().int().positive().optional(),
  sowingDate: z.coerce.date().optional(),
  ownerId: z.number().int().positive().optional(),
});

const plotUpdate = plotInput.partial();
const idParam = z.object({ id: z.coerce.number().int().positive() });

export async function plotRoutes(app: FastifyInstance): Promise<void> {
  app.get('/plots', async () => {
    return prisma.plot.findMany({
      include: { variety: true },
      orderBy: { createdAt: 'desc' },
    });
  });

  app.get('/plots/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    return prisma.plot.findUniqueOrThrow({
      where: { id },
      include: { variety: true },
    });
  });

  app.post('/plots', async (request, reply) => {
    const data = plotInput.parse(request.body);
    const plot = await prisma.plot.create({ data, include: { variety: true } });
    return reply.code(201).send(plot);
  });

  app.patch('/plots/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const data = plotUpdate.parse(request.body);
    return prisma.plot.update({
      where: { id },
      data,
      include: { variety: true },
    });
  });

  app.delete('/plots/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    await prisma.plot.delete({ where: { id } });
    return reply.code(204).send();
  });
}