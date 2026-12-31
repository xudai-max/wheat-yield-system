import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import { findAccessiblePlot } from '../lib/access.js';
import {
  buildRepresentativenessGroups,
  GROWTH_STAGES,
  growthStageLabel,
  loadDensityObservations,
} from '../lib/density.js';
import { prisma } from '../lib/prisma.js';
import { getOrCreateSettings } from '../lib/settings.js';

// 修订版 M2：样点管理（一个田块可建多个样点）与样点代表性检查（按田块 + 生育期分组）。
const idParam = z.object({ id: z.coerce.number().int().positive() });

const samplePointInput = z.object({
  code: z.string().trim().min(1, '样点编号不能为空').max(64, '样点编号不能超过 64 个字符'),
  locationDesc: z
    .string()
    .trim()
    .max(255, '位置描述不能超过 255 个字符')
    .nullable()
    .optional()
    .transform((value) => (value === '' ? null : value)),
  sampledAt: z.coerce.date().nullable().optional(),
});

const samplePointUpdate = samplePointInput.partial();

const growthStageEnum = z.enum(GROWTH_STAGES);
const representativenessQuery = z.object({
  growthStage: growthStageEnum.optional(),
});

type SamplePointRow = Prisma.SamplePointGetPayload<{ include: { _count: { select: { captures: true } } } }>;

function serializeSamplePoint(point: SamplePointRow) {
  return {
    id: point.id,
    plotId: point.plotId,
    code: point.code,
    locationDesc: point.locationDesc,
    sampledAt: point.sampledAt ? point.sampledAt.toISOString() : null,
    isDemo: point.isDemo,
    createdAt: point.createdAt.toISOString(),
    updatedAt: point.updatedAt.toISOString(),
    captureCount: point._count.captures,
  };
}

export async function samplePointRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  // 样点列表：地块可见性同既有规则（FARMER 本人；AGRI_STAFF/ADMIN 全部可读）。
  app.get('/plots/:id/sample-points', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const access = await findAccessiblePlot(id, request.authUser!, 'read');
    if (!access.plot) {
      return reply.code(access.status).send({ error: access.error });
    }
    const points = await prisma.samplePoint.findMany({
      where: { plotId: id },
      include: { _count: { select: { captures: true } } },
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
    });
    return points.map(serializeSamplePoint);
  });

  // 新增样点：仅地块所有者或 ADMIN（写权限沿用 findAccessiblePlot）。同地块内编号唯一。
  app.post('/plots/:id/sample-points', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const access = await findAccessiblePlot(id, request.authUser!, 'write');
    if (!access.plot) {
      return reply.code(access.status).send({
        error: access.status === 404 ? '地块不存在，无法新建样点' : '无权向该地块新建样点',
      });
    }
    const data = samplePointInput.parse(request.body);
    try {
      const created = await prisma.samplePoint.create({
        data: {
          plotId: id,
          code: data.code,
          locationDesc: data.locationDesc ?? null,
          sampledAt: data.sampledAt ?? null,
          isDemo: false,
        },
        include: { _count: { select: { captures: true } } },
      });
      return reply.code(201).send(serializeSamplePoint(created));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return reply.code(409).send({ error: '该地块下已存在相同编号的样点，请更换编号' });
      }
      throw error;
    }
  });

  // 修改样点：仅所属地块所有者或 ADMIN。
  app.patch('/sample-points/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const point = await prisma.samplePoint.findUnique({ where: { id } });
    if (!point) {
      return reply.code(404).send({ error: '样点不存在' });
    }
    const access = await findAccessiblePlot(point.plotId, request.authUser!, 'write');
    if (!access.plot) {
      return reply.code(access.status).send({
        error: access.status === 403 ? '无权操作该样点' : access.error,
      });
    }
    const data = samplePointUpdate.parse(request.body);
    try {
      const updated = await prisma.samplePoint.update({
        where: { id },
        data,
        include: { _count: { select: { captures: true } } },
      });
      return serializeSamplePoint(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return reply.code(409).send({ error: '该地块下已存在相同编号的样点，请更换编号' });
      }
      throw error;
    }
  });

  // 删除样点：关联采集记录保留，captures.samplePointId 置空（onDelete: SetNull）。
  app.delete('/sample-points/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const point = await prisma.samplePoint.findUnique({ where: { id } });
    if (!point) {
      return reply.code(404).send({ error: '样点不存在' });
    }
    const access = await findAccessiblePlot(point.plotId, request.authUser!, 'write');
    if (!access.plot) {
      return reply.code(access.status).send({
        error: access.status === 403 ? '无权操作该样点' : access.error,
      });
    }
    await prisma.samplePoint.delete({ where: { id } });
    return reply.code(204).send();
  });

  // 样点代表性检查：按田块 + 生育期分组；n<3 返回“样点不足”，否则给出均值、样本标准差、CV、离群点与建议。
  app.get('/plots/:id/representativeness', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const access = await findAccessiblePlot(id, request.authUser!, 'read');
    if (!access.plot) {
      return reply.code(access.status).send({ error: access.error });
    }
    const query = representativenessQuery.parse(request.query);
    const setting = await getOrCreateSettings(request.authUser!.id);
    const { observations, rawValidCaptures } = await loadDensityObservations(prisma, {
      plotWhere: { id },
      plotId: id,
      growthStage: query.growthStage,
      requireSamplePoint: true,
    });
    const groups = buildRepresentativenessGroups(observations, setting.cvThresholdPercent);
    const plot = access.plot;
    return {
      plot: {
        id: plot.id,
        code: plot.code,
        name: plot.name,
        areaMu: plot.areaMu,
        isDemo: plot.isDemo,
        variety: plot.variety ? { id: plot.variety.id, name: plot.variety.name } : null,
      },
      cvThresholdPercent: setting.cvThresholdPercent,
      groupBy: 'PLOT_GROWTH_STAGE',
      observationCount: observations.length,
      rawValidCaptureCount: rawValidCaptures,
      groups,
      notes: [
        '仅统计已绑定样点、type=SPIKE、覆盖面积 > 0 且已有检测结果的记录；每个样点在同一生育期取最新一条有效记录。',
        '穗密度 = 计数（优先人工修正 correctedCount，否则模型 detectedCount）÷ 覆盖面积 coverageAreaM2（m²）。',
        '有效样点数 n < 3 时只提示“样点不足”，不计算均值与 CV；n ≥ 3 时使用样本标准差（n−1）。',
        `CV 阈值取当前账号系统设置（当前 ${setting.cvThresholdPercent}%）；离群点采用留一法：整体 CV 超过阈值时，剔除某样点后 CV 降至阈值以下或降幅 ≥ 50% 判为离群点。`,
        `生育期分组：${GROWTH_STAGES.map((stage) => growthStageLabel(stage)).join(' / ')}；历史记录未标注生育期时归入“未标注生育期”。`,
      ],
    };
  });
}
