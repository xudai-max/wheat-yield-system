import type { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import { findAccessiblePlot } from '../lib/access.js';
import { LODGING_LEVELS, LODGING_LEVEL_NOTE, LODGING_RATE_NOTE, LODGING_SCOPE_NOTE, round2 } from '../lib/lodging.js';
import { prisma } from '../lib/prisma.js';

// M7（E5 扩展原型）：倒伏评估查勘记录落库与按地块查询。
// 权限：与检测/叶尖记录一致，所有者或 ADMIN 可写；AGRI_STAFF 只读他人地块不能代写。
// 防重复用图：同一图像 SHA-256 指纹只能生成一条倒伏查勘记录（数据库唯一索引 + 路由层明确提示）。
// PDF 查勘报表尚未实现；本路由仅落库/查询查勘记录。
const idParam = z.object({ id: z.coerce.number().int().positive() });

const probabilitySchema = z.object({
  未倒伏: z.number().min(0).max(1),
  轻度: z.number().min(0).max(1),
  中度: z.number().min(0).max(1),
  重度: z.number().min(0).max(1),
});

const tileSchema = z.object({
  tileIndex: z.number().int().nonnegative().max(63),
  row: z.number().int().nonnegative().max(15),
  col: z.number().int().nonnegative().max(15),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  predictedClass: z.enum(LODGING_LEVELS),
  confidence: z.number().min(0).max(1),
  probabilities: probabilitySchema,
});

const lodgingInput = z.object({
  plotId: z.number().int().positive(),
  imagePath: z.string().trim().min(1).max(255),
  imageHash: z.string().regex(/^[0-9a-fA-F]{64}$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  modelVersion: z.string().trim().min(1).max(128),
  lodgingRate: z.number().min(0).max(100),
  level: z.enum(LODGING_LEVELS),
  meanConfidence: z.number().min(0).max(1).optional(),
  gridRows: z.number().int().min(1).max(16).optional(),
  gridCols: z.number().int().min(1).max(16).optional(),
  tiles: z.array(tileSchema).min(1).max(64),
});

export async function lodgingRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/plots/:id/lodging-reports', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const access = await findAccessiblePlot(id, request.authUser!, 'read');
    if (!access.plot) {
      return reply.code(access.status).send({ error: access.error });
    }
    const plot = access.plot;
    const captures = await prisma.capture.findMany({
      where: { plotId: id, type: 'LODGING', lodgingReport: { isNot: null } },
      include: { lodgingReport: true },
      orderBy: { capturedAt: 'desc' },
    });
    const records = captures
      .filter((capture) => capture.lodgingReport != null)
      .map((capture) => {
        const report = capture.lodgingReport!;
        return {
          captureId: capture.id,
          reportId: report.id,
          capturedAt: capture.capturedAt.toISOString(),
          imagePath: capture.imagePath,
          imageFingerprint: report.imageFingerprint,
          width: capture.width,
          height: capture.height,
          modelVersion: report.modelVersion,
          lodgingRate: round2(report.lodgingRate),
          level: report.level,
          meanConfidence: report.meanConfidence,
          tiles: Array.isArray(report.tilesJson) ? report.tilesJson : [],
          pdfPath: report.pdfPath,
          pdfAvailable: false,
          createdAt: report.createdAt.toISOString(),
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
      levels: LODGING_LEVELS,
      rateNote: LODGING_RATE_NOTE,
      levelNote: LODGING_LEVEL_NOTE,
      scopeNote: LODGING_SCOPE_NOTE,
      records,
    };
  });

  app.post('/lodging-reports', async (request, reply) => {
    const data = lodgingInput.parse(request.body);
    const access = await findAccessiblePlot(data.plotId, request.authUser!, 'write');
    if (!access.plot) {
      return reply.code(access.status).send({
        error: access.status === 404 ? '地块不存在，无法关联倒伏查勘记录' : '无权向该地块写入倒伏查勘记录',
      });
    }
    if (data.level === '未倒伏' && data.lodgingRate !== 0) {
      return reply.code(400).send({ error: '等级为“未倒伏”时倒伏率必须为 0，请检查模型输出或提交参数' });
    }
    if (data.gridRows != null && data.gridCols != null && data.tiles.length !== data.gridRows * data.gridCols) {
      return reply.code(400).send({ error: `网格图块数量 ${data.tiles.length} 与网格 ${data.gridRows}×${data.gridCols} 不一致` });
    }
    const hash = data.imageHash.toLowerCase();
    const duplicate = await prisma.lodgingReport.findUnique({
      where: { imageFingerprint: hash },
      include: { plot: { select: { id: true, code: true, name: true } } },
    });
    if (duplicate) {
      return reply.code(409).send({
        error: `该图像已生成倒伏查勘记录（地块 ${duplicate.plot.code} · 记录 #${duplicate.id}），为防止重复用图不允许重复提交`,
        existingReportId: duplicate.id,
        existingPlotId: duplicate.plotId,
        existingPlotCode: duplicate.plot.code,
      });
    }

    const saved = await prisma.$transaction(async (tx) => {
      const capture = await tx.capture.create({
        data: {
          plotId: data.plotId,
          type: 'LODGING',
          imagePath: data.imagePath,
          imageHash: hash,
          width: data.width,
          height: data.height,
          calibrationJson: {
            gridRows: data.gridRows ?? null,
            gridCols: data.gridCols ?? null,
            method: 'yolov8n-cls-grid',
            note: 'E5 倒伏扩展原型：4×1 网格图像块分类，倒伏率为等级-经验面积映射估算',
          },
          status: 'DETECTED',
        },
      });
      const report = await tx.lodgingReport.create({
        data: {
          captureId: capture.id,
          plotId: data.plotId,
          lodgingRate: round2(data.lodgingRate),
          level: data.level,
          imageFingerprint: hash,
          modelVersion: data.modelVersion,
          meanConfidence: data.meanConfidence,
          tilesJson: data.tiles as unknown as Prisma.InputJsonValue,
        },
      });
      return { captureId: capture.id, report };
    });

    return reply.code(201).send({
      captureId: saved.captureId,
      report: {
        id: saved.report.id,
        plotId: saved.report.plotId,
        captureId: saved.report.captureId,
        lodgingRate: round2(saved.report.lodgingRate),
        level: saved.report.level,
        imageFingerprint: saved.report.imageFingerprint,
        modelVersion: saved.report.modelVersion,
        meanConfidence: saved.report.meanConfidence,
        tiles: data.tiles,
        pdfPath: saved.report.pdfPath,
        createdAt: saved.report.createdAt.toISOString(),
      },
      rateNote: LODGING_RATE_NOTE,
      scopeNote: LODGING_SCOPE_NOTE,
    });
  });
}
