import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import { findAccessiblePlot } from '../lib/access.js';
import { GROWTH_STAGE_LABELS } from '../lib/density.js';
import { prisma } from '../lib/prisma.js';

// 修订版 M5：多期穗密度对比。按地块聚合 SPIKE（麦穗检测）记录，每期给出穗密度与计数明细。
// 口径：穗密度（穗/m²）= 采用计数（优先人工修正 correctedCount，否则模型 detectedCount）÷ 覆盖面积 coverageAreaM2。
// 日期优先 shootingDate，未填写时回退 capturedAt；历史未标注生育期的记录照常展示。
// 权限：FARMER 仅本人地块；AGRI_STAFF 与 ADMIN 可读全部地块。
const idParam = z.object({ id: z.coerce.number().int().positive() });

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
      where: { plotId: id, type: 'SPIKE' },
      include: { detection: true, samplePoint: true },
      orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
    });

    const points = captures
      .map((capture) => {
        const detection = capture.detection;
        const corrected = detection ? (detection.correctedCount ?? detection.detectedCount) : null;
        const area = capture.coverageAreaM2 ?? null;
        const perM2 = corrected != null && area != null && area > 0 ? corrected / area : null;
        const effectiveDate = capture.shootingDate ?? capture.capturedAt;
        return {
          captureId: capture.id,
          type: 'SPIKE' as const,
          label: capture.growthStage ? GROWTH_STAGE_LABELS[capture.growthStage] : '未标注生育期',
          capturedAt: capture.capturedAt.toISOString(),
          shootingDate: capture.shootingDate ? capture.shootingDate.toISOString() : null,
          effectiveDate: effectiveDate.toISOString(),
          growthStage: capture.growthStage,
          samplePointId: capture.samplePointId,
          samplePointCode: capture.samplePoint?.code ?? null,
          isDemo: capture.isDemo,
          modelVersion: detection?.modelVersion ?? null,
          detectedCount: detection?.detectedCount ?? null,
          correctedCount: corrected,
          coverageAreaM2: area,
          perM2: perM2 == null ? null : Math.round(perM2 * 100) / 100,
          perM2Basis: perM2 == null ? null : ('COUNT_DIV_AREA' as const),
          meanConfidence: detection?.meanConfidence ?? null,
          confThreshold: detection?.confThreshold ?? null,
          iouThreshold: detection?.iouThreshold ?? null,
        };
      })
      .sort((a, b) => {
        if (a.effectiveDate !== b.effectiveDate) return a.effectiveDate < b.effectiveDate ? -1 : 1;
        return a.captureId - b.captureId;
      });

    return {
      plot: {
        id: plot.id,
        code: plot.code,
        name: plot.name,
        areaMu: plot.areaMu,
        isDemo: plot.isDemo,
        variety: plot.variety ? { id: plot.variety.id, name: plot.variety.name } : null,
      },
      countBasisNote: '仅统计 SPIKE 麦穗检测记录（type=SPIKE），穗密度单位为 穗/m²；苗期叶尖计数（C1）已降级，不纳入本趋势。',
      points,
    };
  });
}
