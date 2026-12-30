import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import { findAccessiblePlot } from '../lib/access.js';
import { prisma } from '../lib/prisma.js';

// M6：多期长势对比。按地块聚合 SPIKE（灌浆期麦穗）与 SEEDLING（冬前基本苗）两类采集记录，
// 每期给出密度（每平方米株/穗数）与计数明细；不生成任何虚构数据。
// 权限：FARMER 仅本人地块；AGRI_STAFF 与 ADMIN 可读全部地块。
const idParam = z.object({ id: z.coerce.number().int().positive() });

type PerM2Basis = 'RECORDED_SEEDLING' | 'COUNT_DIV_AREA';

export async function trendRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/plots/:id/trend', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const access = await findAccessiblePlot(id, request.authUser!, 'read');
    if (!access.plot) {
      return reply.code(access.status).send({ error: access.error });
    }
    const plot = access.plot;

    const captures = await prisma.capture.findMany({
      where: { plotId: id, type: { in: ['SPIKE', 'SEEDLING'] } },
      include: { detection: true, seedlingRecord: true },
      orderBy: { capturedAt: 'asc' },
    });

    const points = captures.map((capture) => {
      const corrected = capture.detection
        ? (capture.detection.correctedCount ?? capture.detection.detectedCount)
        : null;
      const area = capture.coverageAreaM2 ?? null;
      let perM2: number | null = null;
      let perM2Basis: PerM2Basis | null = null;
      if (capture.type === 'SEEDLING' && capture.seedlingRecord) {
        perM2 = capture.seedlingRecord.plantsPerM2;
        perM2Basis = 'RECORDED_SEEDLING';
      } else if (corrected != null && area != null && area > 0) {
        perM2 = corrected / area;
        perM2Basis = 'COUNT_DIV_AREA';
      }
      return {
        captureId: capture.id,
        type: capture.type,
        label: capture.type === 'SEEDLING' ? '冬前基本苗' : '灌浆期麦穗',
        capturedAt: capture.capturedAt.toISOString(),
        modelVersion: capture.detection?.modelVersion ?? null,
        detectedCount: capture.detection?.detectedCount ?? null,
        correctedCount: corrected,
        coverageAreaM2: area,
        perM2: perM2 == null ? null : Math.round(perM2 * 100) / 100,
        perM2Basis,
        meanConfidence: capture.detection?.meanConfidence ?? null,
        seedlingGrade: capture.seedlingRecord?.seedlingGrade ?? null,
      };
    });

    return {
      plot: {
        id: plot.id,
        code: plot.code,
        name: plot.name,
        areaMu: plot.areaMu,
        variety: plot.variety ? { id: plot.variety.id, name: plot.variety.name } : null,
      },
      points,
    };
  });
}
