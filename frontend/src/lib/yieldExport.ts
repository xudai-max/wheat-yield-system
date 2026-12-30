import type { PlotYieldEstimatesResponse } from './api';
import { csvCell, exportStamp, formatLocalDateTime, safeFileSegment } from './exportUtils';

export interface CurrentYieldExportInput {
  generatedAt: Date;
  /** 当前选择品种名；null 表示示例参数（未绑定品种） */
  varietyName: string | null;
  varietySource: string | null;
  /** 用户输入的亩穗数（万穗/亩） */
  spikesWan: number;
  /** 每平方米穗数（穗/m²） */
  spikesPerM2: number;
  /** 亩穗数（穗/亩） */
  spikesPerMu: number;
  grainsPerSpike: number;
  thousandGrainWeightG: number;
  grainsTolPct: number;
  tgwTolPct: number;
  base: number;
  low: number;
  high: number;
  manualOverride: boolean;
  sensitivity: Array<{ label: string; value: number; delta: number }>;
}

function fixed(value: number, digits: number): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '';
}

/** 当前计算结果导出文件名：yield-estimate-<品种或 sample>-<YYYYMMDD-HHmm>.csv */
export function currentYieldFilename(varietyName: string | null, date: Date): string {
  return `yield-estimate-${safeFileSegment(varietyName ?? 'sample')}-${exportStamp(date)}.csv`;
}

/** 已保存估产记录导出文件名：yield-estimates-<地块编号>-<YYYYMMDD-HHmm>.csv */
export function savedYieldFilename(data: PlotYieldEstimatesResponse, date: Date): string {
  return `yield-estimates-${safeFileSegment(data.plot.code)}-${exportStamp(date)}.csv`;
}

/**
 * 生成“当前计算结果”CSV：UTF-8 BOM + CRLF。
 * 上半部分为参数与结果（项目, 值, 单位/说明），空行后附敏感性分析表。
 * 便于用户不落库也能保存一份可复核的估产快照；口径固定为理论估算值。
 */
export function buildCurrentYieldCsv(input: CurrentYieldExportInput): string {
  const rows: Array<Array<string | number | null | undefined>> = [
    ['项目', '值', '单位/说明'],
    ['导出时间', formatLocalDateTime(input.generatedAt), '本地时间'],
    [
      '数据口径',
      '理论估算值（非实测产量）',
      '三要素公式：亩产(kg/亩) = 亩穗数 × 穗粒数 × 千粒重(g) ÷ 1,000,000',
    ],
    ['品种', input.varietyName ?? '示例：中位田块', input.varietyName ? '审定公告口径' : '未绑定具体品种，仅作演示'],
    ['品种参数来源', input.varietySource ?? '—', ''],
    ['穗粒数 / 千粒重是否手动调整', input.manualOverride ? '是' : '否', ''],
    ['亩穗数', fixed(input.spikesPerMu, 2), `穗/亩（输入 ${input.spikesWan} 万穗/亩）`],
    ['每平方米穗数', fixed(input.spikesPerM2, 2), '穗/m²（按 1 亩 = 666.7 m² 换算）'],
    ['穗粒数', fixed(input.grainsPerSpike, 2), '粒/穗'],
    ['千粒重', fixed(input.thousandGrainWeightG, 2), 'g'],
    ['穗粒数容差', fixed(input.grainsTolPct, 1), '±%（相对均值）'],
    ['千粒重容差', fixed(input.tgwTolPct, 1), '±%（相对均值）'],
    ['理论亩产', fixed(input.base, 2), 'kg/亩'],
    ['区间下界', fixed(input.low, 2), 'kg/亩（穗粒数、千粒重同时取下界保守传播）'],
    ['区间上界', fixed(input.high, 2), 'kg/亩（穗粒数、千粒重同时取上界保守传播）'],
    [],
    ['敏感性分析（单因素扰动）'],
    ['扰动', '亩产（kg/亩）', '变化幅度（%）'],
    ...input.sensitivity.map((row): Array<string | number | null | undefined> => [
      row.label,
      fixed(row.value, 2),
      row.label === '基准' ? '' : Number((row.delta * 100).toFixed(2)),
    ]),
  ];

  const lines = rows.map((row) => row.map((cell) => csvCell(cell)).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const SAVED_HEADERS = [
  '地块编号',
  '地块名称',
  '品种',
  '面积（亩）',
  '估产记录ID',
  '亩穗数（穗/亩）',
  '每平方米穗数',
  '穗粒数（粒/穗）',
  '千粒重（g）',
  '理论亩产（kg/亩）',
  '区间下界（kg/亩）',
  '区间上界（kg/亩）',
  '口径',
  '参数来源',
  '保存时间',
];

/**
 * 生成某地块已保存估产记录明细 CSV：UTF-8 BOM + CRLF。
 * 一行对应一条 yield_estimates 记录；亩产与区间为服务端按三要素公式复算后落库的快照。
 */
export function buildSavedYieldCsv(data: PlotYieldEstimatesResponse): string {
  const lines: string[] = [SAVED_HEADERS.map((h) => csvCell(h)).join(',')];
  for (const record of data.records) {
    const row: Array<string | number | null | undefined> = [
      data.plot.code,
      data.plot.name,
      data.plot.variety?.name ?? '',
      data.plot.areaMu,
      record.id,
      fixed(record.spikesPerMu, 2),
      record.spikesPerM2 != null ? fixed(record.spikesPerM2, 2) : '',
      fixed(record.grainsPerSpike, 2),
      fixed(record.thousandGrainWeightG, 2),
      fixed(record.yieldKgPerMu, 2),
      fixed(record.yieldLowKgPerMu, 2),
      fixed(record.yieldHighKgPerMu, 2),
      record.isTheoretical ? '理论估算值（非实测产量）' : '非理论估算',
      record.parameterSource ?? '',
      formatLocalDateTime(record.createdAt),
    ];
    lines.push(row.map((cell) => csvCell(cell)).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
