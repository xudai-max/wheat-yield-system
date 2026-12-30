import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import { findAccessiblePlot } from '../lib/access.js';
import { prisma } from '../lib/prisma.js';

// M6：多期长势对比。按地块聚合 SPIKE（灌浆期麦穗）与 SEEDLING（苗期叶尖计数）两类采集记录，
// 每期给出密度（每平方米个数/穗数）与计数明细；不生成任何虚构数据。
// 口径：SEEDLING 记录为“苗期叶尖数（个/m²）”，源自 seedling_records.leafTipsPerM2，不等同基本苗株数。
// 权限：FARMER 仅本人地块；AGRI_STAFF 与 ADMIN 可读全部地块。
const idParam = z.object({ id: z.coerce.number().int().positive() });

type PerM2Basis = 'LEAF_TIP' | 'RECORDED_SEEDLING' | 'COUNT_DIV_AREA';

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
      const seedling = capture.seedlingRecord;
      const corrected = capture.detection
        ? (capture.detection.correctedCount ?? capture.detection.detectedCount)
        : seedling?.correctedCount ?? null;
      const area = capture.coverageAreaM2 ?? null;
      let perM2: number | null = null;
      let perM2Basis: PerM2Basis | null = null;
      if (capture.type === 'SEEDLING' && seedling) {
        if (seedling.leafTipsPerM2 != null) {
          perM2 = seedling.leafTipsPerM2;
          perM2Basis = 'LEAF_TIP';
        } else if (seedling.plantsPerM2 != null) {
          // 兼容 C1 之前的历史记录（旧字段），新记录不会走这里。
          perM2 = seedling.plantsPerM2;
          perM2Basis = 'RECORDED_SEEDLING';
        }
      } else if (corrected != null && area != null && area > 0) {
        perM2 = corrected / area;
        perM2Basis = 'COUNT_DIV_AREA';
      }
      return {
        captureId: capture.id,
        type: capture.type,
        label: capture.type === 'SEEDLING' ? '苗期叶尖' : '灌浆期麦穗',
        capturedAt: capture.capturedAt.toISOString(),
        modelVersion: capture.detection?.modelVersion ?? seedling?.modelVersion ?? null,
        detectedCount: capture.detection?.detectedCount ?? seedling?.rawCount ?? null,
        correctedCount: corrected,
        coverageAreaM2: area,
        perM2: perM2 == null ? null : Math.round(perM2 * 100) / 100,
        perM2Basis,
        meanConfidence: capture.detection?.meanConfidence ?? seedling?.meanConfidence ?? null,
        seedlingGrade: seedling?.seedlingGrade ?? null,
        countBasis: capture.type === 'SEEDLING' ? 'LEAF_TIP' : 'SPIKE',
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
      countBasisNote: 'SEEDLING 为苗期叶尖计数（个/m²），SPIKE 为灌浆期麦穗计数（穗/m²），两类指标口径不同。',
      points,
    };
  });
}
