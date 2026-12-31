/**
 * 修订版 M2/M4：穗密度统计公共口径。
 *
 * 有效观测（一次观测 = 一条有效检测记录）：
 * - capture.type = SPIKE；
 * - 已有关联检测结果（detection 非空），覆盖面积 coverageAreaM2 > 0；
 * - 计数优先取人工修正后的 correctedCount，未修正时取模型原始 detectedCount；
 * - 观测日期优先取拍摄日期 shootingDate，历史数据未填时回退到入库时间 capturedAt。
 *
 * 去重口径：同一田块 + 同一样点 + 同一生育期若有多条有效记录，只取最新一条，
 * 避免同一样点重复拍摄多次而在均值/CV 中被重复计权；未绑定样点或未标注生育期的历史记录
 * 仍各自计为独立观测（不丢弃），在分组里归入“未标注生育期 / 未标注品种”。
 */
import type { GrowthStage, Prisma } from '@prisma/client';

export const GROWTH_STAGES = ['HEADING', 'FLOWERING', 'FILLING', 'MATURITY'] as const;

export const GROWTH_STAGE_LABELS: Record<GrowthStage, string> = {
  HEADING: '抽穗期',
  FLOWERING: '扬花期',
  FILLING: '灌浆期',
  MATURITY: '成熟期',
};

export const UNASSIGNED_STAGE_LABEL = '未标注生育期';
export const UNASSIGNED_VARIETY_LABEL = '未标注品种';

export function growthStageLabel(stage: GrowthStage | null | undefined): string {
  return stage ? GROWTH_STAGE_LABELS[stage] : UNASSIGNED_STAGE_LABEL;
}

export interface DensityObservation {
  captureId: number;
  plotId: number;
  plotCode: string;
  plotName: string;
  varietyId: number | null;
  varietyName: string | null;
  samplePointId: number | null;
  samplePointCode: string | null;
  growthStage: GrowthStage | null;
  growthStageLabel: string;
  date: string;
  dateKey: string;
  count: number;
  coverageAreaM2: number;
  densityPerM2: number;
  isDemo: boolean;
}

export interface DensityStats {
  n: number;
  mean: number | null;
  stdDev: number | null;
  cvPercent: number | null;
  min: number | null;
  max: number | null;
}

export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function meanOf(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** 样本标准差（n-1）；少于 2 个值返回 null。 */
export function sampleStdDevOf(values: number[]): number | null {
  if (values.length < 2) return null;
  const mean = meanOf(values);
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/** 变异系数 CV（%）= 样本标准差 / 均值 × 100；均值 <= 0 时无法定义。 */
export function cvPercentOf(values: number[]): number | null {
  if (values.length < 2) return null;
  const mean = meanOf(values);
  if (mean <= 0) return null;
  const stdDev = sampleStdDevOf(values);
  return stdDev == null ? null : (stdDev / mean) * 100;
}

export function computeStats(values: number[]): DensityStats {
  if (values.length === 0) {
    return { n: 0, mean: null, stdDev: null, cvPercent: null, min: null, max: null };
  }
  const mean = meanOf(values);
  const stdDev = sampleStdDevOf(values);
  const cv = cvPercentOf(values);
  return {
    n: values.length,
    mean: roundTo(mean, 4),
    stdDev: stdDev == null ? null : roundTo(stdDev, 4),
    cvPercent: cv == null ? null : roundTo(cv, 2),
    min: roundTo(Math.min(...values), 4),
    max: roundTo(Math.max(...values), 4),
  };
}

/** 本地时区的 YYYY-MM-DD（避免 UTC 日期在跨日时段偏差）。 */
export function localDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const observationInclude = {
  detection: true,
  samplePoint: true,
  plot: {
    select: {
      id: true,
      code: true,
      name: true,
      varietyId: true,
      variety: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.CaptureInclude;

export interface LoadDensityOptions {
  /** 可见性范围（来自 plotListWhere）。 */
  plotWhere: Prisma.PlotWhereInput;
  plotId?: number;
  varietyId?: number;
  growthStage?: GrowthStage;
  /** 代表性检查只统计已绑定样点的记录。 */
  requireSamplePoint?: boolean;
}

type CaptureWithObservation = Prisma.CaptureGetPayload<{ include: typeof observationInclude }>;

function isUsableCapture(
  capture: CaptureWithObservation,
): capture is CaptureWithObservation & { detection: NonNullable<CaptureWithObservation['detection']> } {
  return capture.detection != null && capture.coverageAreaM2 != null && capture.coverageAreaM2 > 0;
}

function compareObservationRecency(a: DensityObservation, b: DensityObservation): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return a.captureId - b.captureId;
}

/** 读取指定范围内去重后的有效穗密度观测（按观测时间升序）。 */
export async function loadDensityObservations(
  prismaClient: Prisma.TransactionClient | typeof import('./prisma.js').prisma,
  options: LoadDensityOptions,
): Promise<{ observations: DensityObservation[]; rawValidCaptures: number }> {
  const plotFilters: Prisma.PlotWhereInput[] = [options.plotWhere];
  if (options.plotId !== undefined) plotFilters.push({ id: options.plotId });
  if (options.varietyId !== undefined) plotFilters.push({ varietyId: options.varietyId });

  const where: Prisma.CaptureWhereInput = {
    type: 'SPIKE',
    detection: { isNot: null },
    coverageAreaM2: { gt: 0 },
    plot: { AND: plotFilters },
    ...(options.growthStage !== undefined ? { growthStage: options.growthStage } : {}),
    ...(options.requireSamplePoint ? { samplePointId: { not: null } } : {}),
  };

  const captures = await prismaClient.capture.findMany({
    where,
    include: observationInclude,
    orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
  });

  const usable = captures.filter(isUsableCapture);
  const mapped: DensityObservation[] = usable.map((capture) => {
    const detection = capture.detection;
    const date = capture.shootingDate ?? capture.capturedAt;
    const count = detection.correctedCount ?? detection.detectedCount;
    return {
      captureId: capture.id,
      plotId: capture.plot.id,
      plotCode: capture.plot.code,
      plotName: capture.plot.name,
      varietyId: capture.plot.variety?.id ?? null,
      varietyName: capture.plot.variety?.name ?? null,
      samplePointId: capture.samplePoint?.id ?? null,
      samplePointCode: capture.samplePoint?.code ?? null,
      growthStage: capture.growthStage,
      growthStageLabel: growthStageLabel(capture.growthStage),
      date: date.toISOString(),
      dateKey: localDateKey(date),
      count,
      coverageAreaM2: capture.coverageAreaM2!,
      densityPerM2: count / capture.coverageAreaM2!,
      isDemo: capture.isDemo,
    };
  });

  // 同一 (田块, 样点, 生育期) 只保留最新一条（先按时间升序，后来的覆盖先前的）；
  // 无样点的历史记录以 captureId 为独立键保留。
  const latestByKey = new Map<string, DensityObservation>();
  for (const observation of mapped) {
    const key =
      observation.samplePointId != null
        ? `${observation.plotId}:${observation.samplePointId}:${observation.growthStage ?? 'NONE'}`
        : `capture:${observation.captureId}`;
    const previous = latestByKey.get(key);
    if (!previous || compareObservationRecency(observation, previous) >= 0) {
      latestByKey.set(key, observation);
    }
  }

  const observations = [...latestByKey.values()].sort(compareObservationRecency);
  return { observations, rawValidCaptures: mapped.length };
}

export interface RepresentativenessSample {
  samplePointId: number;
  samplePointCode: string;
  captureId: number;
  date: string;
  dateKey: string;
  count: number;
  coverageAreaM2: number;
  densityPerM2: number;
  isDemo: boolean;
}

export interface RepresentativenessOutlier extends RepresentativenessSample {
  leaveOneOutCvPercent: number | null;
  cvDropPercent: number | null;
}

export type RepresentativenessStatus = 'INSUFFICIENT' | 'OK' | 'HIGH_VARIATION';

export interface RepresentativenessGroup {
  growthStage: GrowthStage | null;
  growthStageLabel: string;
  n: number;
  thresholdPercent: number;
  status: RepresentativenessStatus;
  message: string | null;
  meanDensityPerM2: number | null;
  sampleStdDev: number | null;
  cvPercent: number | null;
  minDensityPerM2: number | null;
  maxDensityPerM2: number | null;
  outliers: RepresentativenessOutlier[];
  samples: RepresentativenessSample[];
  suggestion: string;
}

const STAGE_ORDER: Record<string, number> = {
  HEADING: 0,
  FLOWERING: 1,
  FILLING: 2,
  MATURITY: 3,
  NONE: 4,
};

function stageSortValue(stage: GrowthStage | null): number {
  return STAGE_ORDER[stage ?? 'NONE'] ?? 4;
}

function fmt(value: number | null, digits = 2): string {
  return value == null ? '—' : value.toFixed(digits);
}

/**
 * 样点代表性检查（单田块内，按生育期分组）：
 * - n < 3：直接返回“样点不足”，不计算均值/CV；
 * - n >= 3：样本标准差与 CV；CV <= 阈值判为代表性好；
 * - 离群点采用留一法（D4）：仅在整体 CV 超过阈值时逐个剔除样点重算，
 *   若剔除后 CV 降至阈值以下，或 CV 降幅 ≥ 50%，判该样点为离群点。
 */
export function buildRepresentativenessGroups(
  observations: DensityObservation[],
  thresholdPercent: number,
): RepresentativenessGroup[] {
  const byStage = new Map<string, DensityObservation[]>();
  for (const observation of observations) {
    if (observation.samplePointId == null) continue;
    const key = observation.growthStage ?? 'NONE';
    const bucket = byStage.get(key);
    if (bucket) bucket.push(observation);
    else byStage.set(key, [observation]);
  }

  const keys = [...byStage.keys()].sort((a, b) => {
    const aStage = a === 'NONE' ? null : (a as GrowthStage);
    const bStage = b === 'NONE' ? null : (b as GrowthStage);
    return stageSortValue(aStage) - stageSortValue(bStage);
  });

  return keys.map((key) => {
    const stage = key === 'NONE' ? null : (key as GrowthStage);
    const label = growthStageLabel(stage);
    const list = byStage.get(key)!;
    // 同一生育期内按样点编号排序，保证输出稳定。
    const samples: RepresentativenessSample[] = list
      .map((observation) => ({
        samplePointId: observation.samplePointId!,
        samplePointCode: observation.samplePointCode ?? `#${observation.samplePointId}`,
        captureId: observation.captureId,
        date: observation.date,
        dateKey: observation.dateKey,
        count: observation.count,
        coverageAreaM2: roundTo(observation.coverageAreaM2, 6),
        densityPerM2: roundTo(observation.densityPerM2, 4),
        isDemo: observation.isDemo,
      }))
      .sort((a, b) => a.samplePointCode.localeCompare(b.samplePointCode, 'zh-CN'));

    const values = samples.map((sample) => sample.densityPerM2);
    const n = samples.length;

    if (n < 3) {
      return {
        growthStage: stage,
        growthStageLabel: label,
        n,
        thresholdPercent,
        status: 'INSUFFICIENT',
        message: '样点不足',
        meanDensityPerM2: null,
        sampleStdDev: null,
        cvPercent: null,
        minDensityPerM2: null,
        maxDensityPerM2: null,
        outliers: [],
        samples,
        suggestion: `样点不足（当前 ${n} 个有效样点，至少需要 3 个），建议在同田块、同生育期补拍至少 ${3 - n} 个样点后复检。`,
      };
    }

    const stats = computeStats(values);
    const mean = meanOf(values);
    const stdDev = sampleStdDevOf(values);
    const cv = cvPercentOf(values);

    const outliers: RepresentativenessOutlier[] = [];
    if (cv != null && cv > thresholdPercent) {
      for (const [index, sample] of samples.entries()) {
        const rest = values.filter((_, restIndex) => restIndex !== index);
        const looCv = cvPercentOf(rest);
        if (looCv == null) continue;
        const drop = cv - looCv;
        const dropPercent = cv > 0 ? (drop / cv) * 100 : 0;
        if (looCv < thresholdPercent || dropPercent >= 50) {
          outliers.push({
            ...sample,
            leaveOneOutCvPercent: roundTo(looCv, 2),
            cvDropPercent: roundTo(dropPercent, 2),
          });
        }
      }
    }

    let status: RepresentativenessStatus;
    let message: string | null = null;
    let suggestion: string;
    if (cv == null) {
      status = 'HIGH_VARIATION';
      message = '均值为 0，无法计算变异系数';
      suggestion = '该生育期有效样点密度均值为 0，无法评估代表性，请核对计数与标定后补拍。';
    } else if (cv <= thresholdPercent) {
      status = 'OK';
      suggestion = `样点代表性满足要求（CV=${fmt(stats.cvPercent)}% ≤ 阈值 ${fmt(thresholdPercent)}%），无需补拍。`;
    } else {
      status = 'HIGH_VARIATION';
      if (outliers.length > 0) {
        const detail = outliers
          .map((item) => `${item.samplePointCode}（${fmt(item.densityPerM2)} 穗/m²，剔除后 CV ${fmt(item.leaveOneOutCvPercent)}%）`)
          .join('、');
        suggestion = `CV=${fmt(stats.cvPercent)}% 超过阈值 ${fmt(thresholdPercent)}%，离群样点：${detail}；建议先核对该样点标定与计数，并在同田块、同生育期补拍 1–2 个样点。`;
      } else {
        suggestion = `CV=${fmt(stats.cvPercent)}% 超过阈值 ${fmt(thresholdPercent)}%，未发现单一离群样点；建议补拍 1–2 个样点后复检。`;
      }
    }

    return {
      growthStage: stage,
      growthStageLabel: label,
      n,
      thresholdPercent,
      status,
      message,
      meanDensityPerM2: stats.mean,
      sampleStdDev: stats.stdDev,
      cvPercent: stats.cvPercent,
      minDensityPerM2: stats.min,
      maxDensityPerM2: stats.max,
      outliers,
      samples,
      suggestion,
    };
  });
}

export type DensityGroupBy = 'PLOT' | 'VARIETY' | 'GROWTH_STAGE';

export interface DensityCompareGroup {
  key: string;
  label: string;
  meta: {
    plotId?: number;
    varietyId?: number | null;
    growthStage?: GrowthStage | null;
  };
  n: number;
  meanDensityPerM2: number | null;
  sampleStdDev: number | null;
  cvPercent: number | null;
  minDensityPerM2: number | null;
  maxDensityPerM2: number | null;
  points: Array<{
    captureId: number;
    samplePointId: number | null;
    samplePointCode: string | null;
    date: string;
    dateKey: string;
    count: number;
    coverageAreaM2: number;
    densityPerM2: number;
    isDemo: boolean;
  }>;
}

export interface DensityTrendSeries {
  key: string;
  label: string;
  points: Array<{
    date: string;
    n: number;
    meanDensityPerM2: number;
    minDensityPerM2: number;
    maxDensityPerM2: number;
  }>;
}

export interface DensityCompareResult {
  groupBy: DensityGroupBy;
  observationCount: number;
  rawValidCaptureCount: number;
  groups: DensityCompareGroup[];
  trend: DensityTrendSeries[];
  notes: string[];
}

interface GroupIdentity {
  key: string;
  label: string;
  meta: DensityCompareGroup['meta'];
  sortValue: number;
  sortText: string;
}

function identityOf(observation: DensityObservation, groupBy: DensityGroupBy): GroupIdentity {
  if (groupBy === 'PLOT') {
    return {
      key: `plot:${observation.plotId}`,
      label: `${observation.plotCode} ${observation.plotName}`,
      meta: { plotId: observation.plotId },
      sortValue: observation.plotId,
      sortText: observation.plotCode,
    };
  }
  if (groupBy === 'VARIETY') {
    if (observation.varietyId == null) {
      return {
        key: 'variety:none',
        label: UNASSIGNED_VARIETY_LABEL,
        meta: { varietyId: null },
        sortValue: Number.MAX_SAFE_INTEGER,
        sortText: UNASSIGNED_VARIETY_LABEL,
      };
    }
    return {
      key: `variety:${observation.varietyId}`,
      label: observation.varietyName ?? `品种 #${observation.varietyId}`,
      meta: { varietyId: observation.varietyId },
      sortValue: observation.varietyId,
      sortText: observation.varietyName ?? '',
    };
  }
  if (observation.growthStage == null) {
    return {
      key: 'stage:NONE',
      label: UNASSIGNED_STAGE_LABEL,
      meta: { growthStage: null },
      sortValue: stageSortValue(null),
      sortText: UNASSIGNED_STAGE_LABEL,
    };
  }
  return {
    key: `stage:${observation.growthStage}`,
    label: growthStageLabel(observation.growthStage),
    meta: { growthStage: observation.growthStage },
    sortValue: stageSortValue(observation.growthStage),
    sortText: observation.growthStage,
  };
}

/** 穗密度对比：按田块 / 品种 / 生育期分组统计，并给出同分组的按日期均值趋势序列。 */
export function buildDensityCompare(
  observations: DensityObservation[],
  rawValidCaptureCount: number,
  groupBy: DensityGroupBy,
): DensityCompareResult {
  const groupsMap = new Map<string, { identity: GroupIdentity; observations: DensityObservation[] }>();
  for (const observation of observations) {
    const identity = identityOf(observation, groupBy);
    const existing = groupsMap.get(identity.key);
    if (existing) existing.observations.push(observation);
    else groupsMap.set(identity.key, { identity, observations: [observation] });
  }

  const sortedEntries = [...groupsMap.values()].sort((a, b) => {
    if (a.identity.sortValue !== b.identity.sortValue) return a.identity.sortValue - b.identity.sortValue;
    return a.identity.sortText.localeCompare(b.identity.sortText, 'zh-CN');
  });

  const groups: DensityCompareGroup[] = sortedEntries.map(({ identity, observations: list }) => {
    const values = list.map((item) => item.densityPerM2);
    const stats = computeStats(values);
    return {
      key: identity.key,
      label: identity.label,
      meta: identity.meta,
      n: stats.n,
      meanDensityPerM2: stats.mean,
      sampleStdDev: stats.stdDev,
      cvPercent: stats.cvPercent,
      minDensityPerM2: stats.min,
      maxDensityPerM2: stats.max,
      points: list.map((item) => ({
        captureId: item.captureId,
        samplePointId: item.samplePointId,
        samplePointCode: item.samplePointCode,
        date: item.date,
        dateKey: item.dateKey,
        count: item.count,
        coverageAreaM2: roundTo(item.coverageAreaM2, 6),
        densityPerM2: roundTo(item.densityPerM2, 4),
        isDemo: item.isDemo,
      })),
    };
  });

  const trend: DensityTrendSeries[] = sortedEntries.map(({ identity, observations: list }) => {
    const byDate = new Map<string, DensityObservation[]>();
    for (const observation of list) {
      const bucket = byDate.get(observation.dateKey);
      if (bucket) bucket.push(observation);
      else byDate.set(observation.dateKey, [observation]);
    }
    const points = [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, dayList]) => {
        const values = dayList.map((item) => item.densityPerM2);
        return {
          date,
          n: values.length,
          meanDensityPerM2: roundTo(meanOf(values), 4),
          minDensityPerM2: roundTo(Math.min(...values), 4),
          maxDensityPerM2: roundTo(Math.max(...values), 4),
        };
      });
    return { key: identity.key, label: identity.label, points };
  });

  return {
    groupBy,
    observationCount: observations.length,
    rawValidCaptureCount,
    groups,
    trend,
    notes: [
      '统计口径：type=SPIKE 的检测记录；穗密度 = 计数（优先人工修正 correctedCount，否则模型 detectedCount）÷ 覆盖面积 coverageAreaM2（m²）。',
      '同一田块 + 同一样点 + 同一生育期存在多条有效记录时取最新一条；未绑定样点或未标注生育期的历史记录按次保留并归入“未标注”。',
      '观测日期优先取拍摄日期 shootingDate，未填写时回退入库时间 capturedAt；趋势序列按日计算算术均值。',
      '示例数据（isDemo=true）仅用于演示界面与流程，不代表真实田间测量结果。',
    ],
  };
}
