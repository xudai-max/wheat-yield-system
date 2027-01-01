import type { FastifyInstance } from 'fastify';

import { inspectModelWeights } from '../lib/modelWeights.js';
import { prisma } from '../lib/prisma.js';

const EXPECTED_VARIETY_MINIMUM = 13;

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', async () => {
    const startedAt = performance.now();
    let dbOk = false;
    let dbLatencyMs: number | null = null;
    let dbError: string | null = null;
    let varietyCount = 0;
    const demoData = { plotCount: 0, samplePointCount: 0, captureCount: 0, detectionCount: 0 };

    try {
      await prisma.$queryRaw`SELECT 1`;
      dbLatencyMs = Math.round((performance.now() - startedAt) * 100) / 100;
      dbOk = true;
      const [varieties, plotCount, samplePointCount, captureCount, detectionCount] = await Promise.all([
        prisma.variety.count(),
        prisma.plot.count({ where: { isDemo: true } }),
        prisma.samplePoint.count({ where: { isDemo: true } }),
        prisma.capture.count({ where: { isDemo: true } }),
        prisma.detectionResult.count({ where: { capture: { isDemo: true } } }),
      ]);
      varietyCount = varieties;
      demoData.plotCount = plotCount;
      demoData.samplePointCount = samplePointCount;
      demoData.captureCount = captureCount;
      demoData.detectionCount = detectionCount;
    } catch (error) {
      dbError = error instanceof Error ? error.message : String(error);
    }

    let models: Awaited<ReturnType<typeof inspectModelWeights>> = { ok: false, items: [] };
    let modelError: string | null = null;
    try {
      models = await inspectModelWeights();
    } catch (error) {
      modelError = error instanceof Error ? error.message : String(error);
    }

    const varietiesOk = dbOk && varietyCount >= EXPECTED_VARIETY_MINIMUM;
    const demoDataOk = dbOk && demoData.plotCount > 0;
    const modelsOk = modelError === null && models.ok;
    const status = !dbOk ? 'error' : varietiesOk && demoDataOk && modelsOk ? 'ok' : 'degraded';

    return {
      status,
      service: 'wheat-yield-server',
      time: new Date().toISOString(),
      checks: {
        db: { ok: dbOk, latencyMs: dbLatencyMs, error: dbError },
        varieties: {
          ok: varietiesOk,
          count: varietyCount,
          expectedMinimum: EXPECTED_VARIETY_MINIMUM,
        },
        models: {
          ok: modelsOk,
          error: modelError,
          items: models.items,
        },
        demoData: {
          ok: demoDataOk,
          ...demoData,
        },
      },
    };
  });
}
