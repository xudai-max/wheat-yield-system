/**
 * 三要素估产公式（与前端 frontend/src/lib/yield.ts、vision/wheat_vision/yield_estimate.py 保持一致）：
 *
 *   亩产(kg/亩) = 亩穗数 × 穗粒数 × 千粒重(g) ÷ 1,000,000
 *
 * 口径：结果为“由穗数推算的理论值”，不等同实测产量。
 * 服务端保存估产记录时使用本函数复算，不信任客户端传入的亩产结果。
 */
export const MU_TO_M2 = 666.7;
export const DEFAULT_GRAINS_TOLERANCE = 0.15;
export const DEFAULT_TGW_TOLERANCE = 0.1;

export interface YieldInput {
  /** 亩穗数（穗/亩） */
  spikesPerMu: number;
  /** 穗粒数（粒/穗） */
  grainsPerSpike: number;
  /** 千粒重（克） */
  thousandGrainWeightG: number;
  /** 穗粒数容差，默认 0.15 */
  grainsTolerance?: number;
  /** 千粒重容差，默认 0.10 */
  tgwTolerance?: number;
}

export interface YieldResult {
  theoreticalYieldKgPerMu: number;
  yieldLowKgPerMu: number;
  yieldHighKgPerMu: number;
  grainsTolerance: number;
  tgwTolerance: number;
}

export function estimateYield(input: YieldInput): YieldResult {
  const { spikesPerMu, grainsPerSpike, thousandGrainWeightG } = input;
  if (!Number.isFinite(spikesPerMu) || spikesPerMu < 0) {
    throw new Error('亩穗数不能为负数');
  }
  if (!Number.isFinite(grainsPerSpike) || grainsPerSpike <= 0) {
    throw new Error('穗粒数必须为正数');
  }
  if (!Number.isFinite(thousandGrainWeightG) || thousandGrainWeightG <= 0) {
    throw new Error('千粒重必须为正数');
  }
  const grainsTolerance = input.grainsTolerance ?? DEFAULT_GRAINS_TOLERANCE;
  const tgwTolerance = input.tgwTolerance ?? DEFAULT_TGW_TOLERANCE;
  if (!Number.isFinite(grainsTolerance) || grainsTolerance < 0 || grainsTolerance >= 1) {
    throw new Error('穗粒数容差应在 [0, 1) 内');
  }
  if (!Number.isFinite(tgwTolerance) || tgwTolerance < 0 || tgwTolerance >= 1) {
    throw new Error('千粒重容差应在 [0, 1) 内');
  }

  const nominal = (spikesPerMu * grainsPerSpike * thousandGrainWeightG) / 1_000_000;
  return {
    theoreticalYieldKgPerMu: nominal,
    // 保守传播：穗粒数、千粒重同时取下界 / 上界
    yieldLowKgPerMu: nominal * (1 - grainsTolerance) * (1 - tgwTolerance),
    yieldHighKgPerMu: nominal * (1 + grainsTolerance) * (1 + tgwTolerance),
    grainsTolerance,
    tgwTolerance,
  };
}
