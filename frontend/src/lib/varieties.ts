/**
 * 河南主栽品种参数（前端直接读取服务端种子数据，保持单一数据源）：
 *   server/prisma/seed/varieties.json（13 个品种，2026-12-30 版）
 *
 * 数值为审定公告/品种简介口径（区试、高水肥条件），不是实测田块数据。
 * 区间取中值/并列值取均值等点值规则见该文件 meta.pointRule 与 server/prisma/seed/README.md。
 */
import seed from '../../../server/prisma/seed/varieties.json';

export interface VarietySeed {
  name: string;
  approvalNo: string | null;
  spikesPerMuWan: number | null;
  grainsPerSpike: number;
  thousandGrainWeightG: number;
  theoreticalYieldKgPerMu: number | null;
  source: string;
  sourceUrl: string | null;
  note: string | null;
}

const seedData = seed as unknown as {
  meta: { version: string };
  varieties: VarietySeed[];
};

export const VARIETIES: VarietySeed[] = seedData.varieties;
export const VARIETY_SEED_VERSION: string = seedData.meta.version;