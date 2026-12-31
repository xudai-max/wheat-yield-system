/**
 * 修订版 M4：示例数据种子（幂等）。
 *
 * 内容：1 个示例田块 × 3 个样点 × 2 个生育期（灌浆期、成熟期），全部 isDemo=true；
 * 归属默认管理员账号（ADMIN_USERNAME 指定或第一个 ADMIN），用于首次安装后演示
 * 样点管理、样点代表性检查与穗密度对比，不代表任何真实田间测量结果。
 *
 * - 幂等：按 田块 ownerId+code、样点 plotId+code、采集 田块+样点+生育期+isDemo 查重；
 *   已存在则跳过，不产生重复行；若同编号地块存在但不是示例数据则拒绝覆盖。
 * - 运行前提：已执行迁移、品种种子与管理员种子（npm run seed && npm run seed:admin）。
 * - 用法：npm run seed:demo
 */
import 'dotenv/config';

import { createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import type { GrowthStage } from '@prisma/client';

const prisma = new PrismaClient();

const DEMO_PLOT_CODE = 'DEMO-001';
const DEMO_VARIETY_NAME = '郑麦1860';
const DEMO_COVERAGE_AREA_M2 = 0.25;
const DEMO_WIDTH = 640;
const DEMO_HEIGHT = 480;

const DEMO_POINTS = [
  { code: 'SP-A', locationDesc: '示例田块东侧（示例位置）' },
  { code: 'SP-B', locationDesc: '示例田块中部（示例位置）' },
  { code: 'SP-C', locationDesc: '示例田块西侧（示例位置）' },
] as const;

// 两个生育期、每样点一个整数计数；覆盖面积统一 0.25 m²。
// 灌浆期三个样点密度接近（示例代表性良好）；成熟期 SP-C 明显偏低（示例离群与补拍提示）。
const DEMO_PERIODS: Array<{ growthStage: GrowthStage; date: string; counts: Record<string, number> }> = [
  { growthStage: 'FILLING', date: '2026-04-28', counts: { 'SP-A': 105, 'SP-B': 108, 'SP-C': 106 } },
  { growthStage: 'MATURITY', date: '2026-05-15', counts: { 'SP-A': 115, 'SP-B': 112, 'SP-C': 82 } },
];

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** 生成确定性的示例检测框（仅用于示例数据展示，不代表真实检测结果）。 */
function buildDemoBoxes(
  seedText: string,
  count: number,
): { boxes: [number, number, number, number, number][]; meanConfidence: number } {
  let state = 2166136261;
  for (const char of seedText) {
    state ^= char.charCodeAt(0);
    state = Math.imul(state, 16777619) >>> 0;
  }
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };

  const cols = 12;
  const rows = 10;
  const cellW = DEMO_WIDTH / cols;
  const cellH = DEMO_HEIGHT / rows;
  const boxes: [number, number, number, number, number][] = [];
  let confidenceSum = 0;
  for (let i = 0; i < count; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols) % rows;
    const w = cellW * (0.55 + next() * 0.2);
    const h = cellH * (0.55 + next() * 0.2);
    const x1 = round4(col * cellW + 2 + next() * 6);
    const y1 = round4(row * cellH + 2 + next() * 5);
    const x2 = round4(Math.min(DEMO_WIDTH - 1, x1 + w));
    const y2 = round4(Math.min(DEMO_HEIGHT - 1, y1 + h));
    const confidence = round4(0.62 + next() * 0.33);
    confidenceSum += confidence;
    boxes.push([x1, y1, x2, y2, confidence]);
  }
  return { boxes, meanConfidence: round4(confidenceSum / Math.max(1, count)) };
}

async function main(): Promise<void> {
  const adminUsername = process.env.ADMIN_USERNAME?.trim();
  const owner =
    (adminUsername ? await prisma.user.findUnique({ where: { username: adminUsername } }) : null) ??
    (await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { id: 'asc' } }));
  if (!owner) {
    throw new Error('未找到管理员账号，请先配置 ADMIN_USERNAME / ADMIN_PASSWORD 并执行 npm run seed:admin');
  }

  const variety =
    (await prisma.variety.findUnique({ where: { name: DEMO_VARIETY_NAME } })) ??
    (await prisma.variety.findFirst({ orderBy: { id: 'asc' } }));
  if (!variety) {
    throw new Error('品种表为空，请先执行 npm run seed 写入品种参数');
  }

  const existingPlot = await prisma.plot.findUnique({
    where: { ownerId_code: { ownerId: owner.id, code: DEMO_PLOT_CODE } },
  });
  if (existingPlot && !existingPlot.isDemo) {
    throw new Error(`账号 ${owner.username} 下已存在非示例地块 ${DEMO_PLOT_CODE}，为避免覆盖真实数据已停止写入示例`);
  }
  const plot = existingPlot
    ? await prisma.plot.update({
        where: { id: existingPlot.id },
        data: {
          name: '示例田块（示例数据）',
          areaMu: 2.0,
          location: '示例数据 · 非真实田间采集',
          varietyId: variety.id,
          isDemo: true,
        },
      })
    : await prisma.plot.create({
        data: {
          code: DEMO_PLOT_CODE,
          name: '示例田块（示例数据）',
          areaMu: 2.0,
          location: '示例数据 · 非真实田间采集',
          varietyId: variety.id,
          ownerId: owner.id,
          isDemo: true,
        },
      });

  const pointByCode = new Map<string, { id: number; code: string }>();
  for (const demoPoint of DEMO_POINTS) {
    const point = await prisma.samplePoint.upsert({
      where: { plotId_code: { plotId: plot.id, code: demoPoint.code } },
      update: { locationDesc: demoPoint.locationDesc, isDemo: true },
      create: {
        plotId: plot.id,
        code: demoPoint.code,
        locationDesc: demoPoint.locationDesc,
        sampledAt: new Date('2026-04-28T10:00:00+08:00'),
        isDemo: true,
      },
    });
    pointByCode.set(point.code, { id: point.id, code: point.code });
  }

  let capturesCreated = 0;
  let capturesSkipped = 0;
  for (const period of DEMO_PERIODS) {
    for (const demoPoint of DEMO_POINTS) {
      const point = pointByCode.get(demoPoint.code)!;
      const count = period.counts[demoPoint.code];
      const existingCapture = await prisma.capture.findFirst({
        where: {
          plotId: plot.id,
          samplePointId: point.id,
          growthStage: period.growthStage,
          isDemo: true,
        },
        include: { detection: true },
      });
      if (existingCapture) {
        capturesSkipped += 1;
        continue;
      }

      const seedText = `${DEMO_PLOT_CODE}:${point.code}:${period.growthStage}:${period.date}`;
      const imageHash = createHash('sha256').update(seedText).digest('hex');
      const { boxes, meanConfidence } = buildDemoBoxes(seedText, count);
      const shootingDate = new Date(`${period.date}T00:00:00+08:00`);
      const capturedAt = new Date(`${period.date}T10:00:00+08:00`);

      await prisma.capture.create({
        data: {
          plotId: plot.id,
          samplePointId: point.id,
          type: 'SPIKE',
          imagePath: `demo://seed/${point.code}-${period.growthStage}.jpg`,
          imageHash,
          width: DEMO_WIDTH,
          height: DEMO_HEIGHT,
          coverageAreaM2: DEMO_COVERAGE_AREA_M2,
          calibrationJson: {
            demo: true,
            planeWidthMm: 210,
            planeHeightMm: 297,
            note: '示例数据，非真实标定',
          },
          status: 'DETECTED',
          capturedAt,
          shootingDate,
          growthStage: period.growthStage,
          isDemo: true,
          detection: {
            create: {
              modelVersion: '示例数据（非模型实测）',
              detectedCount: count,
              correctedCount: count,
              boxesJson: boxes,
              meanConfidence,
              confThreshold: 0.25,
              iouThreshold: 0.6,
            },
          },
        },
      });
      capturesCreated += 1;
    }
  }

  console.log(
    `示例数据就绪：归属账号 ${owner.username}，田块 ${plot.code}（id=${plot.id}，isDemo=true），` +
      `样点 ${DEMO_POINTS.length} 个，示例检测记录新增 ${capturesCreated} 条、已存在跳过 ${capturesSkipped} 条（每田块 3 样点 × 2 期）；` +
      `所有示例记录均标记 isDemo=true，不代表真实测量结果。`,
  );
}

main()
  .catch((error) => {
    console.error('示例数据写入失败：', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
