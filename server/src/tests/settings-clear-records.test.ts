import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

// M6: settings clear-records formal regression test.
// Uses two temporary FARMER accounts and removes all temporary rows in cleanup.
// Verifies preview/confirm guards, own-data deletion, and preservation of:
// other users' data, accounts, varieties, and each user's settings.

const RUN_ID = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const USER_A = `m6a_${RUN_ID}`;
const USER_B = `m6b_${RUN_ID}`;
const PASSWORD = 'M6TestPass123!';
const CONFIRM_TEXT = '清空记录';

let app: FastifyInstance;
let userAId = 0;
let userBId = 0;
let tokenA = '';
let tokenB = '';
let varietyId = 0;
let plotAId = 0;
let plotBId = 0;
let captureAId = 0;
let captureBId = 0;
let samplePointAId = 0;
let samplePointBId = 0;

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

async function registerTempUser(username: string): Promise<{ id: number; token: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: PASSWORD },
  });
  assert.equal(res.statusCode, 201, res.body);
  const body = res.json() as { user: { id: number }; token: string };
  return { id: body.user.id, token: body.token };
}

async function ownedCounts(userId: number) {
  const plotOwned = { ownerId: userId };
  const plotRelationOwned = { plot: { ownerId: userId } };
  const captureOwned = { capture: { plot: { ownerId: userId } } };
  const [plots, samplePoints, captures, detectionResults, seedlingRecords, yieldEstimates, lodgingReports] =
    await Promise.all([
      prisma.plot.count({ where: plotOwned }),
      prisma.samplePoint.count({ where: plotRelationOwned }),
      prisma.capture.count({ where: plotRelationOwned }),
      prisma.detectionResult.count({ where: captureOwned }),
      prisma.seedlingRecord.count({ where: captureOwned }),
      prisma.yieldEstimateRecord.count({ where: plotRelationOwned }),
      prisma.lodgingReport.count({ where: plotRelationOwned }),
    ]);
  return { plots, samplePoints, captures, detectionResults, seedlingRecords, yieldEstimates, lodgingReports };
}

async function cleanup(): Promise<void> {
  if (app) {
    // Close Fastify and disconnect the shared Prisma client so the test process exits promptly.
    await app.close();
    await prisma.$disconnect();
  }
}

before(async () => {
  app = buildApp();
  await app.ready();

  const variety = await prisma.variety.findFirst({ select: { id: true } });
  assert.ok(variety, '至少需要 1 个品种种子数据才能运行本测试');
  varietyId = variety.id;

  const a = await registerTempUser(USER_A);
  const b = await registerTempUser(USER_B);
  userAId = a.id;
  tokenA = a.token;
  userBId = b.id;
  tokenB = b.token;

  // Custom settings for A and B (must survive clear-records).
  const settingA = await app.inject({
    method: 'PUT',
    url: '/api/settings',
    headers: auth(tokenA),
    payload: {
      confThreshold: 0.33,
      iouThreshold: 0.55,
      calibrationWidthMm: 200,
      calibrationHeightMm: 280,
      cvThresholdPercent: 12,
    },
  });
  assert.equal(settingA.statusCode, 200, settingA.body);
  const settingB = await app.inject({
    method: 'PUT',
    url: '/api/settings',
    headers: auth(tokenB),
    payload: {
      confThreshold: 0.41,
      iouThreshold: 0.61,
      calibrationWidthMm: 210,
      calibrationHeightMm: 297,
      cvThresholdPercent: 18,
    },
  });
  assert.equal(settingB.statusCode, 200, settingB.body);

  // User A: plot + sample point + capture + detection + seedling + yield + lodging.
  const plotA = await prisma.plot.create({
    data: {
      code: `M6-A-${RUN_ID}`,
      name: 'M6 temporary plot A',
      areaMu: 1.5,
      varietyId,
      ownerId: userAId,
      isDemo: false,
    },
  });
  plotAId = plotA.id;
  const spA = await prisma.samplePoint.create({
    data: { plotId: plotAId, code: 'SP-A1', locationDesc: 'M6 temp point', isDemo: false },
  });
  samplePointAId = spA.id;
  const captureA = await prisma.capture.create({
    data: {
      plotId: plotAId,
      samplePointId: samplePointAId,
      type: 'SPIKE',
      imagePath: `tests/m6-${RUN_ID}-a.jpg`,
      imageHash: sha256(`m6-image-a-${RUN_ID}`),
      width: 1024,
      height: 1024,
      isDemo: false,
      shootingDate: new Date('2026-05-01T00:00:00.000Z'),
      growthStage: 'MATURITY',
      detection: {
        create: {
          modelVersion: 'm6-test-model',
          detectedCount: 20,
          correctedCount: 21,
          boxesJson: [],
          confThreshold: 0.25,
          iouThreshold: 0.6,
        },
      },
      seedlingRecord: {
        create: {
          seedlingGrade: 'M6_TEST',
          countBasis: 'LEAF_TIP',
          rawCount: 5,
          correctedCount: 5,
          modelVersion: 'm6-test-seedling',
        },
      },
      lodgingReport: {
        create: {
          plotId: plotAId,
          lodgingRate: 0,
          level: '未倒伏',
          imageFingerprint: sha256(`m6-lodging-fp-${RUN_ID}`),
          modelVersion: 'm6-test-lodging',
        },
      },
    },
  });
  captureAId = captureA.id;
  await prisma.yieldEstimateRecord.create({
    data: {
      plotId: plotAId,
      captureId: captureAId,
      spikesPerMu: 30,
      grainsPerSpike: 35,
      thousandGrainWeightG: 42,
      yieldKgPerMu: 450,
      yieldLowKgPerMu: 380,
      yieldHighKgPerMu: 520,
    },
  });

  // User B: plot + sample point + capture + detection (must not be touched by A's clear).
  const plotB = await prisma.plot.create({
    data: {
      code: `M6-B-${RUN_ID}`,
      name: 'M6 temporary plot B',
      areaMu: 2,
      varietyId,
      ownerId: userBId,
      isDemo: false,
    },
  });
  plotBId = plotB.id;
  const spB = await prisma.samplePoint.create({
    data: { plotId: plotBId, code: 'SP-B1', locationDesc: 'M6 temp point B', isDemo: false },
  });
  samplePointBId = spB.id;
  const captureB = await prisma.capture.create({
    data: {
      plotId: plotBId,
      samplePointId: samplePointBId,
      type: 'SPIKE',
      imagePath: `tests/m6-${RUN_ID}-b.jpg`,
      imageHash: sha256(`m6-image-b-${RUN_ID}`),
      width: 1024,
      height: 1024,
      isDemo: false,
      shootingDate: new Date('2026-05-02T00:00:00.000Z'),
      growthStage: 'MATURITY',
      detection: {
        create: {
          modelVersion: 'm6-test-model',
          detectedCount: 11,
          boxesJson: [],
          confThreshold: 0.25,
          iouThreshold: 0.6,
        },
      },
    },
  });
  captureBId = captureB.id;
});

after(async () => {
  try {
    const tempUserIds = [userAId, userBId].filter((id) => id > 0);
    if (tempUserIds.length > 0) {
      await prisma.plot.deleteMany({ where: { ownerId: { in: tempUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: tempUserIds } } });
    }
  } finally {
    await cleanup();
  }
});

test('clear-records preview, wrong confirm, dryRun, and actual clear scoped to current user', async () => {
  assert.ok(userAId > 0 && userBId > 0 && plotAId > 0 && plotBId > 0);
  const countsBefore = await ownedCounts(userAId);
  assert.deepEqual(countsBefore, {
    plots: 1,
    samplePoints: 1,
    captures: 1,
    detectionResults: 1,
    seedlingRecords: 1,
    yieldEstimates: 1,
    lodgingReports: 1,
  });
  const totalUsersBefore = await prisma.user.count();
  const totalVarietiesBefore = await prisma.variety.count();
  const otherPlotsBefore = await prisma.plot.count({ where: { ownerId: { not: userAId } } });
  const otherCapturesBefore = await prisma.capture.count({ where: { plot: { ownerId: { not: userAId } } } });

  // 1. Preview without confirm: returns counts, deletes nothing.
  const preview = await app.inject({
    method: 'POST',
    url: '/api/settings/clear-records',
    headers: auth(tokenA),
    payload: {},
  });
  assert.equal(preview.statusCode, 200, preview.body);
  const previewBody = preview.json() as {
    cleared: boolean;
    preview: boolean;
    requiredConfirmText: string;
    counts: Awaited<ReturnType<typeof ownedCounts>>;
  };
  assert.equal(previewBody.cleared, false);
  assert.equal(previewBody.preview, true);
  assert.equal(previewBody.requiredConfirmText, CONFIRM_TEXT);
  assert.deepEqual(previewBody.counts, countsBefore);
  assert.equal(await prisma.plot.count({ where: { id: plotAId } }), 1, '预览不得删除数据');

  // 2. Wrong confirm text: 400, deletes nothing.
  const wrong = await app.inject({
    method: 'POST',
    url: '/api/settings/clear-records',
    headers: auth(tokenA),
    payload: { confirm: '清空' },
  });
  assert.equal(wrong.statusCode, 400);
  assert.match(wrong.json().error as string, /确认词不正确/);
  assert.equal(await prisma.plot.count({ where: { id: plotAId } }), 1, '错误确认词不得删除数据');

  // 3. dryRun with confirm: still preview only.
  const dryRun = await app.inject({
    method: 'POST',
    url: '/api/settings/clear-records',
    headers: auth(tokenA),
    payload: { confirm: CONFIRM_TEXT, dryRun: true },
  });
  assert.equal(dryRun.statusCode, 200, dryRun.body);
  const dryBody = dryRun.json() as { cleared: boolean; preview: boolean; counts: typeof countsBefore };
  assert.equal(dryBody.cleared, false);
  assert.equal(dryBody.preview, true);
  assert.deepEqual(dryBody.counts, countsBefore);
  assert.equal(await prisma.plot.count({ where: { id: plotAId } }), 1, 'dryRun 不得删除数据');

  // 4. Actual clear with exact confirm text: clears only user A's owned business records.
  const cleared = await app.inject({
    method: 'POST',
    url: '/api/settings/clear-records',
    headers: auth(tokenA),
    payload: { confirm: CONFIRM_TEXT },
  });
  assert.equal(cleared.statusCode, 200, cleared.body);
  const clearedBody = cleared.json() as { cleared: boolean; preview: boolean; counts: typeof countsBefore };
  assert.equal(clearedBody.cleared, true);
  assert.equal(clearedBody.preview, false);
  assert.deepEqual(clearedBody.counts, countsBefore);

  // User A data is gone.
  assert.deepEqual(await ownedCounts(userAId), {
    plots: 0,
    samplePoints: 0,
    captures: 0,
    detectionResults: 0,
    seedlingRecords: 0,
    yieldEstimates: 0,
    lodgingReports: 0,
  });
  assert.equal(await prisma.plot.count({ where: { id: plotAId } }), 0);
  assert.equal(await prisma.samplePoint.count({ where: { id: samplePointAId } }), 0);
  assert.equal(await prisma.capture.count({ where: { id: captureAId } }), 0);

  // User A account and settings remain; settings API still returns the custom values.
  const userA = await prisma.user.findUnique({
    where: { id: userAId },
    include: { setting: true },
  });
  assert.ok(userA, '清空记录不得删除账号');
  assert.equal(userA.setting?.confThreshold, 0.33);
  assert.equal(userA.setting?.iouThreshold, 0.55);
  assert.equal(userA.setting?.calibrationWidthMm, 200);
  assert.equal(userA.setting?.calibrationHeightMm, 280);
  assert.equal(userA.setting?.cvThresholdPercent, 12);
  const settingsAfter = await app.inject({ method: 'GET', url: '/api/settings', headers: auth(tokenA) });
  assert.equal(settingsAfter.statusCode, 200, settingsAfter.body);
  assert.equal((settingsAfter.json() as { confThreshold: number }).confThreshold, 0.33);

  // User B account, settings, plot, sample point, capture, and detection remain intact.
  const userB = await prisma.user.findUnique({
    where: { id: userBId },
    include: { setting: true },
  });
  assert.ok(userB, '清空记录不得删除其他账号');
  assert.equal(userB.setting?.confThreshold, 0.41);
  assert.equal(userB.setting?.cvThresholdPercent, 18);
  assert.deepEqual(await ownedCounts(userBId), {
    plots: 1,
    samplePoints: 1,
    captures: 1,
    detectionResults: 1,
    seedlingRecords: 0,
    yieldEstimates: 0,
    lodgingReports: 0,
  });
  assert.equal(await prisma.plot.count({ where: { id: plotBId } }), 1);
  assert.equal(await prisma.samplePoint.count({ where: { id: samplePointBId } }), 1);
  assert.equal(await prisma.capture.count({ where: { id: captureBId } }), 1);

  // Accounts, varieties, and all other users' rows are preserved.
  assert.equal(await prisma.user.count(), totalUsersBefore);
  assert.equal(await prisma.variety.count(), totalVarietiesBefore);
  assert.equal(await prisma.plot.count({ where: { ownerId: { not: userAId } } }), otherPlotsBefore);
  assert.equal(await prisma.capture.count({ where: { plot: { ownerId: { not: userAId } } } }), otherCapturesBefore);

  // 5. Repeat clear is a safe no-op with zero counts.
  const repeat = await app.inject({
    method: 'POST',
    url: '/api/settings/clear-records',
    headers: auth(tokenA),
    payload: { confirm: CONFIRM_TEXT },
  });
  assert.equal(repeat.statusCode, 200, repeat.body);
  const repeatBody = repeat.json() as { cleared: boolean; counts: typeof countsBefore };
  assert.equal(repeatBody.cleared, true);
  assert.deepEqual(repeatBody.counts, {
    plots: 0,
    samplePoints: 0,
    captures: 0,
    detectionResults: 0,
    seedlingRecords: 0,
    yieldEstimates: 0,
    lodgingReports: 0,
  });
  assert.equal(await prisma.user.count(), totalUsersBefore, '重复清空不得删除账号');
});

test('clear-records requires authentication', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/settings/clear-records',
    payload: {},
  });
  assert.equal(res.statusCode, 401);
});
