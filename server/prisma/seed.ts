/**
 * 品种参数种子脚本：把 prisma/seed/varieties.json 的 13 个河南主栽品种写入 varieties 表。
 *
 * - 幂等：按 name 做 findUnique + update/create，重复执行不会产生重复行。
 * - 不改动已有记录的容差（grainsTolerance / tgwTolerance），保留用户在界面上改过的值。
 * - 运行前提：server/.env 已配置 DATABASE_URL（MySQL），且已执行过 `npx prisma migrate dev`。
 * - 用法：npm run seed（或 npx prisma db seed）
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

interface VarietySeed {
  name: string;
  approvalNo?: string | null;
  spikesPerMuWan?: number | null;
  grainsPerSpike: number;
  thousandGrainWeightG: number;
  theoreticalYieldKgPerMu?: number | null;
  source?: string | null;
  sourceUrl?: string | null;
  note?: string | null;
}

const seedUrl = new URL('./seed/varieties.json', import.meta.url);
const payload = JSON.parse(readFileSync(seedUrl, 'utf-8')) as {
  meta: { version: string };
  varieties: VarietySeed[];
};

const prisma = new PrismaClient();

async function main(): Promise<void> {
  let created = 0;
  let updated = 0;
  for (const v of payload.varieties) {
    const data = {
      approvalNo: v.approvalNo ?? null,
      spikesPerMuWan: v.spikesPerMuWan ?? null,
      grainsPerSpike: v.grainsPerSpike,
      thousandGrainWeightG: v.thousandGrainWeightG,
      theoreticalYieldKgPerMu: v.theoreticalYieldKgPerMu ?? null,
      source: v.source ?? null,
      sourceUrl: v.sourceUrl ?? null,
      note: v.note ?? null,
    };
    const existing = await prisma.variety.findUnique({ where: { name: v.name } });
    if (existing) {
      await prisma.variety.update({ where: { name: v.name }, data });
      updated += 1;
    } else {
      await prisma.variety.create({ data: { name: v.name, ...data } });
      created += 1;
    }
  }
  console.log(
    `种子数据写入完成（版本 ${payload.meta.version}）：新增 ${created}，更新 ${updated}，合计 ${created + updated} 个品种`,
  );
}

main()
  .catch((error) => {
    console.error('种子数据写入失败：', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });