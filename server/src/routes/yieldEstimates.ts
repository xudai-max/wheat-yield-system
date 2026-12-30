import type { YieldEstimateRecord } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import { findAccessiblePlot } from '../lib/access.js';
import { prisma } from '../lib/prisma.js';
import { MU_TO_M2, estimateYield } from '../lib/yield.js';

// M4：估产记录保存与查询（A-3 导出数据源）。
// 服务端按三要素公式复算并落库，保存亩穗数 / 穗粒数 / 千粒重 / 区间与参数来源快照；
// 口径固定为“理论估算值，非实测产量”（isTheoretical = true）。
// 权限与地块一致：写入同地块 write（所有者或 ADMIN），读取同 read（FARMER 本人；AGRI_STAFF / ADMIN 全部）。
const idParam = z.object({ id: z.coerce.number().int().positive() });

const estimateInput = z.object({
  spikesPerMu: z.number().finite().nonnegative(),
  grainsPerSpike: z.number().finite().positive(),
  thousandGrainWeightG: z.number().finite().positive(),
  grainsTolerance: z.number().finite().min(0).lt(1).default(0.15),
  tgwTolerance: z.number().finite().min(0).lt(1).default(0.1),
  // parameterSource 在 MySQL 中为 VARCHAR(191)，限制 180 字符，避免截断报错
  parameterSource: z.string().trim().min(1).max(180).optional(),
});

function serializeRecord(record: YieldEstimateRecord) {
  return {
    id: record.id,
    plotId: record.plotId,
    captureId: record.captureId,
    spikesPerM2: record.spikesPerM2,
    spikesPerMu: record.spikesPerMu,
    grainsPerSpike: record.grainsPerSpike,
    thousandGrainWeightG: record.thousandGrainWeightG,
    yieldKgPerMu: record.yieldKgPerMu,
    yieldLowKgPerMu: record.yieldLowKgPerMu,
    yieldHighKgPerMu: record.yieldHighKgPerMu,
    parameterSource: record.parameterSource,
    isTheoretical: record.isTheoretical,
    createdAt: record.createdAt.toISOString(),
  };
}

export async function yieldEstimateRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  // 按地块读取已保存的估产记录（按保存时间倒序），供前端展示并导出明细 CSV。
  app.get('/plots/:id/yield-estimates', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const access = await findAccessiblePlot(id, request.authUser!, 'read');
    if (!access.plot) {
      return reply.code(access.status).send({ error: access.error });
    }
    const plot = access.plot;
    const records = await prisma.yieldEstimateRecord.findMany({
      where: { plotId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return {
      plot: {
        id: plot.id,
        code: plot.code,
        name: plot.name,
        areaMu: plot.areaMu,
        variety: plot.variety ? { id: plot.variety.id, name: plot.variety.name } : null,
      },
      records: records.map(serializeRecord),
    };
  });

  // 保存一条估产记录：服务端复算理论亩产与区间，并落库参数快照。
  app.post('/plots/:id/yield-estimates', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const access = await findAccessiblePlot(id, request.authUser!, 'write');
    if (!access.plot) {
      return reply.code(access.status).send({
        error: access.status === 404 ? '地块不存在，无法保存估产记录' : '无权向该地块写入估产记录',
      });
    }
    const data = estimateInput.parse(request.body);
    const result = estimateYield({
      spikesPerMu: data.spikesPerMu,
      grainsPerSpike: data.grainsPerSpike,
      thousandGrainWeightG: data.thousandGrainWeightG,
      grainsTolerance: data.grainsTolerance,
      tgwTolerance: data.tgwTolerance,
    });

    const saved = await prisma.yieldEstimateRecord.create({
      data: {
        plotId: id,
        spikesPerM2: data.spikesPerMu / MU_TO_M2,
        spikesPerMu: data.spikesPerMu,
        grainsPerSpike: data.grainsPerSpike,
        thousandGrainWeightG: data.thousandGrainWeightG,
        yieldKgPerMu: result.theoreticalYieldKgPerMu,
        yieldLowKgPerMu: result.yieldLowKgPerMu,
        yieldHighKgPerMu: result.yieldHighKgPerMu,
        parameterSource: data.parameterSource ?? null,
        isTheoretical: true,
      },
    });

    return reply.code(201).send({ record: serializeRecord(saved) });
  });
}
