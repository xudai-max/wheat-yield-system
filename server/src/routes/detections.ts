import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../auth.js';
import { findAccessiblePlot } from '../lib/access.js';
import { prisma } from '../lib/prisma.js';

// M3：检测记录落库（一次采集 + 一条检测结果，事务写入）。
// 仅地块所有者或 ADMIN 可写入；农技人员只读他人地块，不能代写。
// 图像二进制不落库：imagePath 记录来源标记（例如浏览器本地上传 browser-upload://<文件名>），imageHash 为图像 SHA-256。
const boxSchema = z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]);
const idParam = z.object({ id: z.coerce.number().int().positive() });

const detectionInput = z.object({
  plotId: z.number().int().positive(),
  type: z.enum(['SPIKE', 'SEEDLING', 'LODGING']).default('SPIKE'),
  imagePath: z.string().trim().min(1).max(255),
  imageHash: z.string().regex(/^[0-9a-fA-F]{64}$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  coverageAreaM2: z.number().positive().optional(),
  modelVersion: z.string().trim().min(1).max(128),
  detectedCount: z.number().int().nonnegative(),
  correctedCount: z.number().int().nonnegative().optional(),
  meanConfidence: z.number().min(0).max(1).optional(),
  boxes: z.array(boxSchema).max(5000),
});

export async function detectionRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  // A-2：按地块读取已落库的检测记录（含采集与检测结果），供前端导出明细 CSV。
  // 可见性与地块读取一致：FARMER 本人；AGRI_STAFF / ADMIN 全部地块。
  app.get('/plots/:id/detections', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const access = await findAccessiblePlot(id, request.authUser!, 'read');
    if (!access.plot) {
      return reply.code(access.status).send({ error: access.error });
    }
    const plot = access.plot;
    const captures = await prisma.capture.findMany({
      where: { plotId: id, detection: { isNot: null } },
      include: { detection: true },
      orderBy: { capturedAt: 'desc' },
    });
    const records = captures
      .filter((capture) => capture.detection != null)
      .map((capture) => {
        const detection = capture.detection!;
        return {
          captureId: capture.id,
          detectionId: detection.id,
          type: capture.type,
          capturedAt: capture.capturedAt.toISOString(),
          imagePath: capture.imagePath,
          imageHash: capture.imageHash,
          width: capture.width,
          height: capture.height,
          coverageAreaM2: capture.coverageAreaM2,
          modelVersion: detection.modelVersion,
          detectedCount: detection.detectedCount,
          correctedCount: detection.correctedCount,
          meanConfidence: detection.meanConfidence,
          boxCount: Array.isArray(detection.boxesJson) ? detection.boxesJson.length : 0,
          detectionCreatedAt: detection.createdAt.toISOString(),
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
      records,
    };
  });

  app.post('/detections', async (request, reply) => {
    const data = detectionInput.parse(request.body);
    const access = await findAccessiblePlot(data.plotId, request.authUser!, 'write');
    if (!access.plot) {
      return reply.code(access.status).send({
        error: access.status === 404 ? '地块不存在，无法关联检测记录' : '无权向该地块写入检测记录',
      });
    }

    const saved = await prisma.$transaction(async (tx) => {
      const capture = await tx.capture.create({
        data: {
          plotId: data.plotId,
          type: data.type,
          imagePath: data.imagePath,
          imageHash: data.imageHash.toLowerCase(),
          width: data.width,
          height: data.height,
          coverageAreaM2: data.coverageAreaM2,
          status: 'DETECTED',
        },
      });
      const detection = await tx.detectionResult.create({
        data: {
          captureId: capture.id,
          modelVersion: data.modelVersion,
          detectedCount: data.detectedCount,
          correctedCount: data.correctedCount,
          boxesJson: data.boxes,
          meanConfidence: data.meanConfidence,
        },
      });
      return { captureId: capture.id, detection };
    });

    return reply.code(201).send(saved);
  });
}
