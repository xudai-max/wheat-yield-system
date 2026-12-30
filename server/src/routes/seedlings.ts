import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import { findAccessiblePlot } from '../lib/access.js';
import { prisma } from '../lib/prisma.js';
import { classifyLeafTipDensity, LEAF_TIP_GRADE_NOTE } from '../lib/seedling.js';

// M5（C1）：苗期叶尖计数记录落库与按地块查询。
// 口径约束：只记录“苗期叶尖数（个/m²）”，不宣称、不换算为基本苗株数。
// 权限：与检测记录一致，FARMER 仅本人地块可写/可读；AGRI_STAFF 与 ADMIN 可读全部地块，但农技人员不能代写他人地块。
const idParam = z.object({ id: z.coerce.number().int().positive() });

const seedlingInput = z.object({
  plotId: z.number().int().positive(),
  imagePath: z.string().trim().min(1).max(255),
  imageHash: z.string().regex(/^[0-9a-fA-F]{64}$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  coverageAreaM2: z.number().positive().max(1_000_000),
  rawCount: z.number().int().nonnegative().max(100_000),
  correctedCount: z.number().int().nonnegative().max(100_000),
  modelVersion: z.string().trim().min(1).max(128),
  meanConfidence: z.number().min(0).max(1).optional(),
  areaSource: z.enum(['CALIBRATION', 'MANUAL']).default('MANUAL'),
});

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export async function seedlingRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/plots/:id/seedlings', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const access = await findAccessiblePlot(id, request.authUser!, 'read');
    if (!access.plot) {
      return reply.code(access.status).send({ error: access.error });
    }
    const plot = access.plot;
    const captures = await prisma.capture.findMany({
      where: { plotId: id, type: 'SEEDLING', seedlingRecord: { isNot: null } },
      include: { seedlingRecord: true },
      orderBy: { capturedAt: 'desc' },
    });
    const records = captures
      .filter((capture) => capture.seedlingRecord != null)
      .map((capture) => {
        const record = capture.seedlingRecord!;
        const cal = capture.calibrationJson;
        const areaSource =
          cal && typeof cal === 'object' && !Array.isArray(cal) && typeof (cal as { areaSource?: unknown }).areaSource === 'string'
            ? (cal as { areaSource: string }).areaSource
            : null;
        return {
          captureId: capture.id,
          seedlingRecordId: record.id,
          capturedAt: capture.capturedAt.toISOString(),
          imagePath: capture.imagePath,
          imageHash: capture.imageHash,
          width: capture.width,
          height: capture.height,
          coverageAreaM2: capture.coverageAreaM2,
          areaSource,
          rawCount: record.rawCount,
          correctedCount: record.correctedCount,
          leafTipsPerM2: record.leafTipsPerM2 == null ? null : round2(record.leafTipsPerM2),
          seedlingGrade: record.seedlingGrade,
          modelVersion: record.modelVersion,
          meanConfidence: record.meanConfidence,
          countBasis: record.countBasis,
          createdAt: record.createdAt.toISOString(),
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
      countBasisNote: '苗期叶尖数（个/m²）：对图像中的叶尖逐点计数再除以覆盖面积 S，不等同于基本苗株数。',
      gradeNote: LEAF_TIP_GRADE_NOTE,
      records,
    };
  });

  app.post('/seedlings', async (request, reply) => {
    const data = seedlingInput.parse(request.body);
    const access = await findAccessiblePlot(data.plotId, request.authUser!, 'write');
    if (!access.plot) {
      return reply.code(access.status).send({
        error: access.status === 404 ? '地块不存在，无法关联叶尖计数记录' : '无权向该地块写入叶尖计数记录',
      });
    }

    const leafTipsPerM2 = Math.round((data.correctedCount / data.coverageAreaM2) * 10000) / 10000;
    if (!Number.isFinite(leafTipsPerM2) || leafTipsPerM2 > 1_000_000) {
      return reply.code(400).send({ error: '叶尖密度超出合理范围，请检查修正后计数与覆盖面积 S' });
    }
    const seedlingGrade = classifyLeafTipDensity(leafTipsPerM2);

    const saved = await prisma.$transaction(async (tx) => {
      const capture = await tx.capture.create({
        data: {
          plotId: data.plotId,
          type: 'SEEDLING',
          imagePath: data.imagePath,
          imageHash: data.imageHash.toLowerCase(),
          width: data.width,
          height: data.height,
          coverageAreaM2: data.coverageAreaM2,
          calibrationJson: {
            areaSource: data.areaSource,
            note:
              data.areaSource === 'CALIBRATION'
                ? '覆盖面积来自采集页 A4 标定会话'
                : '覆盖面积手动输入（原型流程演示，非 A4 标定）',
          },
          status: 'DETECTED',
        },
      });
      const record = await tx.seedlingRecord.create({
        data: {
          captureId: capture.id,
          leafTipsPerM2,
          rawCount: data.rawCount,
          correctedCount: data.correctedCount,
          modelVersion: data.modelVersion,
          meanConfidence: data.meanConfidence,
          seedlingGrade,
          countBasis: 'LEAF_TIP',
        },
      });
      return { captureId: capture.id, seedlingRecord: record };
    });

    return reply.code(201).send({
      captureId: saved.captureId,
      seedlingRecord: {
        ...saved.seedlingRecord,
        leafTipsPerM2: round2(saved.seedlingRecord.leafTipsPerM2 ?? 0),
      },
      countBasisNote: '已按“苗期叶尖数（个/m²）”口径保存，不等同于基本苗株数。',
    });
  });
}
