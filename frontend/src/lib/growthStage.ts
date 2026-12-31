import type { GrowthStage } from './api';

export const GROWTH_STAGE_OPTIONS: Array<{ value: GrowthStage; label: string }> = [
  { value: 'HEADING', label: '抽穗期' },
  { value: 'FLOWERING', label: '扬花期' },
  { value: 'FILLING', label: '灌浆期' },
  { value: 'MATURITY', label: '成熟期' },
];

export const GROWTH_STAGE_LABELS: Record<GrowthStage, string> = {
  HEADING: '抽穗期',
  FLOWERING: '扬花期',
  FILLING: '灌浆期',
  MATURITY: '成熟期',
};

export function growthStageLabel(stage: GrowthStage | null | undefined): string {
  return stage ? GROWTH_STAGE_LABELS[stage] : '未标注生育期';
}

/** 本地日期 YYYY-MM-DD（input[type=date] 使用） */
export function localDateInputValue(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
