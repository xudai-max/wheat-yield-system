import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import {
  buildDensityCompare,
  GROWTH_STAGES,
  loadDensityObservations,
} from '../lib/density.js';
import { plotListWhere } from '../lib/access.js';
import { prisma } from '../lib/prisma.js';
import {
  DEFAULT_SETTINGS,
  getOrCreateSettings,
  serializeSettings,
} from '../lib/settings.js';

// 修订版 M4：系统设置（按用户隔离）、重置默认参数、清空当前用户业务记录、穗密度对比。

const settingsInput = z.object({
  confThreshold: z.number().min(0.01, '置信度阈值需在 0.01–0.99 之间').max(0.99, '置信度阈值需在 0.01–0.99 之间'),
  iouThreshold: z.number().min(0.01, 'IoU 阈值需在 0.01–0.99 之间').max(0.99, 'IoU 阈值需在 0.01–0.99 之间'),
  calibrationWidthMm: z.number().min(1, '标定物宽度需大于 0').max(5000, '标定物宽度过大'),
  calibrationHeightMm: z.number().min(1, '标定物高度需大于 0').max(5000, '标定物高度过大'),
  cvThresholdPercent: z.number().min(1, 'CV 阈值需在 1–100 之间').max(100, 'CV 阈值需在 1–100 之间'),
});

const clearRecordsInput = z.object({
  confirm: z.string().optional(),
  dryRun: z.boolean().optional(),
});

const densityCompareQuery = z.object({
  groupBy: z.enum(['PLOT', 'VARIETY', 'GROWTH_STAGE']).default('PLOT'),
  plotId: z.coerce.number().int().positive().optional(),
  varietyId: z.coerce.number().int().positive().optional(),
  growthStage: z.enum(GROWTH_STAGES).optional(),
});

const CLEAR_CONFIRM_TEXT = '清空记录';

async function countOwnedRecords(client: Prisma.TransactionClient, userId: number) {
  const plotOwned = { ownerId: userId };
  const plotRelationOwned = { plot: { ownerId: userId } };
  const captureOwned = { capture: { plot: { ownerId: userId } } };
  const [plots, samplePoints, captures, detectionResults, seedlingRecords, yieldEstimates, lodgingReports] =
    await Promise.all([
      client.plot.count({ where: plotOwned }),
      client.samplePoint.count({ where: plotRelationOwned }),
      client.capture.count({ where: plotRelationOwned }),
      client.detectionResult.count({ where: captureOwned }),
      client.seedlingRecord.count({ where: captureOwned }),
      client.yieldEstimateRecord.count({ where: plotRelationOwned }),
      client.lodgingReport.count({ where: plotRelationOwned }),
    ]);
  return { plots, samplePoints, captures, detectionResults, seedlingRecords, yieldEstimates, lodgingReports };
}

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/settings', async (request) => {
    const row = await getOrCreateSettings(request.authUser!.id);
    return serializeSettings(row);
  });

  app.put('/settings', async (request) => {
    const data = settingsInput.parse(request.body);
    const row = await prisma.userSetting.upsert({
      where: { userId: request.authUser!.id },
      update: data,
      create: { userId: request.authUser!.id, ...data },
    });
    return serializeSettings(row);
  });

  // 恢复默认参数：仅重置当前账号的 conf / iou / 标定框尺寸 / CV 阈值，不删除任何业务记录。
  app.post('/settings/reset-defaults', async (request) => {
    const userId = request.authUser!.id;
    const row = await prisma.userSetting.upsert({
      where: { userId },
      update: { ...DEFAULT_SETTINGS },
      create: { userId, ...DEFAULT_SETTINGS },
    });
    return serializeSettings(row);
  });

  // 清空业务记录：仅删除当前账号本人名下的地块及其级联记录（样点、采集、检测、苗期/估产/倒伏记录）。
  // 不删除账号、品种表、系统设置，也不触碰其他账号的数据。
  // 不带 confirm 或 dryRun=true 时只返回将删除条数（预览）；必须带 confirm="清空记录" 才真正删除。
  app.post('/settings/clear-records', async (request, reply) => {
    const body = clearRecordsInput.parse(request.body ?? {});
    if (body.confirm !== undefined && body.confirm !== CLEAR_CONFIRM_TEXT) {
      return reply.code(400).send({ error: `确认词不正确，请输入“${CLEAR_CONFIRM_TEXT}”` });
    }
    const userId = request.authUser!.id;

    if (body.confirm === undefined || body.dryRun === true) {
      const counts = await countOwnedRecords(prisma, userId);
      return {
        cleared: false,
        preview: true,
        requiredConfirmText: CLEAR_CONFIRM_TEXT,
        counts,
      };
    }

    const counts = await prisma.$transaction(async (tx) => {
      const toDelete = await countOwnedRecords(tx, userId);
      await tx.plot.deleteMany({ where: { ownerId: userId } });
      return toDelete;
    });
    return {
      cleared: true,
      preview: false,
      requiredConfirmText: CLEAR_CONFIRM_TEXT,
      counts,
    };
  });

  // 穗密度对比：按田块 / 品种 / 生育期分组统计 + 趋势序列；可见范围与地块列表一致。
  app.get('/density-compare', async (request) => {
    const query = densityCompareQuery.parse(request.query);
    const user = request.authUser!;
    const setting = await getOrCreateSettings(user.id);
    const { observations, rawValidCaptures } = await loadDensityObservations(prisma, {
      plotWhere: plotListWhere(user),
      plotId: query.plotId,
      varietyId: query.varietyId,
      growthStage: query.growthStage,
    });
    const result = buildDensityCompare(observations, rawValidCaptures, query.groupBy);
    return {
      ...result,
      groupBy: query.groupBy,
      filters: {
        plotId: query.plotId ?? null,
        varietyId: query.varietyId ?? null,
        growthStage: query.growthStage ?? null,
      },
      cvThresholdPercent: setting.cvThresholdPercent,
      unit: '穗/m²',
    };
  });
}
