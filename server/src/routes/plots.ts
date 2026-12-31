import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import { findAccessiblePlot, plotInclude, plotListWhere } from '../lib/access.js';
import { prisma } from '../lib/prisma.js';

// M1：地块建档。所有接口都需登录；ownerId 一律取当前登录用户，不信任请求体。
const plotInput = z.object({
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(128),
  areaMu: z.number().positive(),
  location: z.string().trim().max(255).optional(),
  varietyId: z.number().int().positive().optional(),
  sowingDate: z.coerce.date().optional(),
});

const plotUpdate = plotInput.partial();
const idParam = z.object({ id: z.coerce.number().int().positive() });

export async function plotRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/plots', async (request) => {
    const user = request.authUser!;
    return prisma.plot.findMany({
      where: plotListWhere(user),
      include: plotInclude,
      orderBy: { createdAt: 'desc' },
    });
  });

  app.get('/plots/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const result = await findAccessiblePlot(id, request.authUser!, 'read');
    if (!result.plot) {
      return reply.code(result.status).send({ error: result.error });
    }
    return result.plot;
  });

  app.post('/plots', async (request, reply) => {
    const data = plotInput.parse(request.body);
    const user = request.authUser!;
    try {
      const plot = await prisma.plot.create({
        data: { ...data, ownerId: user.id },
        include: plotInclude,
      });
      return reply.code(201).send(plot);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return reply.code(409).send({ error: '当前账号下已存在相同的地块编号，请更换编号' });
      }
      throw error;
    }
  });

  app.patch('/plots/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const data = plotUpdate.parse(request.body);
    const result = await findAccessiblePlot(id, request.authUser!, 'write');
    if (!result.plot) {
      return reply.code(result.status).send({ error: result.error });
    }
    try {
      return await prisma.plot.update({
        where: { id },
        data,
        include: plotInclude,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return reply.code(409).send({ error: '当前账号下已存在相同的地块编号，请更换编号' });
      }
      throw error;
    }
  });

  app.delete('/plots/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const result = await findAccessiblePlot(id, request.authUser!, 'write');
    if (!result.plot) {
      return reply.code(result.status).send({ error: result.error });
    }
    await prisma.plot.delete({ where: { id } });
    return reply.code(204).send();
  });
}
