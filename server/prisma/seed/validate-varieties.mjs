#!/usr/bin/env node
// 离线校验品种参数种子数据（server/prisma/seed/varieties.json）。
// 不依赖数据库、不依赖 Prisma：node prisma/seed/validate-varieties.mjs
// 校验项：
//   1) 结构：品种数量、名称唯一、必填数值为正、容差口径字段存在
//   2) 区间：*Range 为 [min, max] 且 min <= max
//   3) 点值规则：pointRule 为 midpoint/mean 的记录，点值 = 区间两端中点（误差 <= 0.005）
//   4) 公式校验：审定理论亩产（单值或区间）与 亩穗数×穗粒数×千粒重÷1,000,000 四舍五入到 0.1 一致

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const seedPath = fileURLToPath(new URL('./varieties.json', import.meta.url));
const payload = JSON.parse(readFileSync(seedPath, 'utf-8'));

const errors = [];
const fail = (name, msg) => errors.push(`[${name}] ${msg}`);

const EXPECTED_COUNT = 13;
const lists = payload.varieties ?? [];

if (!payload.meta || typeof payload.meta !== 'object') fail('meta', '缺少 meta');
if (lists.length !== EXPECTED_COUNT) fail('varieties', `品种数量应为 ${EXPECTED_COUNT}，实际 ${lists.length}`);

const seen = new Set();
const yieldFrom = (s, g, t) => (s * 10000 * g * t) / 1_000_000;
const round1 = (x) => Number(x.toFixed(1));
const isPos = (x) => typeof x === 'number' && Number.isFinite(x) && x > 0;

const FIELD_DEFS = [
  { key: 'spikesPerMuWan', range: 'spikesPerMuWanRange' },
  { key: 'grainsPerSpike', range: 'grainsPerSpikeRange' },
  { key: 'thousandGrainWeightG', range: 'thousandGrainWeightRange' },
];

const rows = [];
for (const v of lists) {
  const name = v.name ?? '(未命名)';
  if (!name || typeof name !== 'string' || !name.trim()) fail(name, 'name 不能为空');
  if (seen.has(name)) fail(name, '名称重复');
  seen.add(name);

  if (!['published', 'midpoint', 'mean'].includes(v.pointRule)) {
    fail(name, `pointRule 非法：${v.pointRule}`);
  }
  if (typeof v.source !== 'string' || !v.source.trim()) fail(name, '缺少 source（参数出处）');

  for (const { key, range } of FIELD_DEFS) {
    const value = v[key];
    const r = v[range];
    if (!isPos(value)) fail(name, `${key} 必须为正数，实际 ${value}`);
    if (r !== null && r !== undefined) {
      if (!Array.isArray(r) || r.length !== 2 || !r.every(isPos)) {
        fail(name, `${range} 应为两个正数 [min, max]`);
      } else if (r[0] > r[1]) {
        fail(name, `${range} 下界大于上界`);
      } else if (v.pointRule !== 'published') {
        const mid = (r[0] + r[1]) / 2;
        if (Math.abs(mid - value) > 0.005) {
          fail(name, `${key}=${value} 与区间中点 ${mid} 不一致（pointRule=${v.pointRule}）`);
        }
      }
    } else if (v.pointRule !== 'published') {
      fail(name, `pointRule=${v.pointRule} 但 ${range} 为空`);
    }
  }

  // 审定理论亩产（单值）
  if (v.theoreticalYieldKgPerMu !== null && v.theoreticalYieldKgPerMu !== undefined) {
    if (!isPos(v.theoreticalYieldKgPerMu)) fail(name, 'theoreticalYieldKgPerMu 必须为正数');
    const computed = yieldFrom(v.spikesPerMuWan, v.grainsPerSpike, v.thousandGrainWeightG);
    if (round1(computed) !== round1(v.theoreticalYieldKgPerMu)) {
      fail(
        name,
        `单值校验失败：计算 ${computed.toFixed(2)} vs 公告 ${v.theoreticalYieldKgPerMu}`,
      );
    }
  }
  // 审定理论亩产（区间）：两端应分别等于三要素最小/最大组合
  if (v.theoreticalYieldRange !== null && v.theoreticalYieldRange !== undefined) {
    const tr = v.theoreticalYieldRange;
    if (!Array.isArray(tr) || tr.length !== 2 || !tr.every(isPos) || tr[0] > tr[1]) {
      fail(name, 'theoreticalYieldRange 应为两个正数 [min, max]');
    } else {
      const lo = yieldFrom(
        v.spikesPerMuWanRange?.[0],
        v.grainsPerSpikeRange?.[0],
        v.thousandGrainWeightRange?.[0],
      );
      const hi = yieldFrom(
        v.spikesPerMuWanRange?.[1],
        v.grainsPerSpikeRange?.[1],
        v.thousandGrainWeightRange?.[1],
      );
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
        fail(name, '理论亩产区间需要三要素的 *Range 全部存在');
      } else {
        if (round1(lo) !== round1(tr[0])) fail(name, `理论亩产下界：计算 ${lo.toFixed(2)} vs 公告 ${tr[0]}`);
        if (round1(hi) !== round1(tr[1])) fail(name, `理论亩产上界：计算 ${hi.toFixed(2)} vs 公告 ${tr[1]}`);
      }
    }
  }

  const ty = v.theoreticalYieldKgPerMu ?? (v.theoreticalYieldRange ? v.theoreticalYieldRange.join('–') : '—');
  rows.push({
    name,
    approvalNo: v.approvalNo ?? '—',
    s: v.spikesPerMuWan,
    g: v.grainsPerSpike,
    t: v.thousandGrainWeightG,
    y: ty,
    rule: v.pointRule,
  });
}

if (errors.length > 0) {
  console.error(`FAIL：发现 ${errors.length} 个问题`);
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}

console.log(`品种参数种子数据校验 PASS：${rows.length} 个品种，名称唯一，点值/区间/理论亩产公式一致`);
console.log('品种\t审定编号\t亩穗数(万穗/亩)\t穗粒数(粒)\t千粒重(g)\t理论亩产(kg/亩)\t点值规则');
for (const r of rows) {
  console.log(`${r.name}\t${r.approvalNo}\t${r.s}\t${r.g}\t${r.t}\t${r.y}\t${r.rule}`);
}