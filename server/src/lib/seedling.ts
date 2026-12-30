// C1：苗期叶尖计数口径与展示档位。
// 叶尖数（a leaf tip）是一株小麦多个叶尖的计数，不能直接等同于“基本苗株数”；
// 这里的档位只是页面展示用的密度参考，不是农艺苗情分级标准，也不参与估产公式。
export const LEAF_TIP_GRADE_THRESHOLDS = {
  sparseMax: 100, // < 100 个/m²：叶尖稀疏
  denseMin: 300, // >= 300 个/m²：叶尖密集
} as const;

export const LEAF_TIP_GRADE_NOTE =
  '叶尖密度参考档：<100 个/m² 为叶尖稀疏，100–300 个/m²（不含 300）为叶尖中等，≥300 个/m² 为叶尖密集；仅作页面展示，不是基本苗株数或农艺苗情结论。';

export function classifyLeafTipDensity(leafTipsPerM2: number): string {
  if (!Number.isFinite(leafTipsPerM2) || leafTipsPerM2 < 0) return '未知';
  if (leafTipsPerM2 < LEAF_TIP_GRADE_THRESHOLDS.sparseMax) return '叶尖稀疏';
  if (leafTipsPerM2 < LEAF_TIP_GRADE_THRESHOLDS.denseMin) return '叶尖中等';
  return '叶尖密集';
}
