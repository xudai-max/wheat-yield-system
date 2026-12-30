/** E5 倒伏评估扩展原型的共享口径常量（与前端、视觉服务、实验文档保持一致）。 */
export const LODGING_LEVELS = ['未倒伏', '轻度', '中度', '重度'] as const;
export type LodgingLevel = (typeof LODGING_LEVELS)[number];

export const LODGING_RATE_NOTE =
  '倒伏率（%）= 模型预测等级对应的训练集经验倒伏面积映射估算；未倒伏记 0，其余等级在非未倒伏类概率上加权。属于等级映射估算，不是像素级倒伏面积测量。';

export const LODGING_LEVEL_NOTE =
  '四级等级（未倒伏 / 轻度 / 中度 / 重度）为 YOLOv8n-cls 4×1 网格图像块平均概率的最大类；来源于 Zenodo 3952422 的图像级 Grade 标注。';

export const LODGING_SCOPE_NOTE =
  'E5 扩展模块原型：基于 Zenodo 3952422（CC BY 4.0）300/1248 张分层抽样图像与图像级弱标注训练；仅课程原型验证，不代表全量数据或国内麦田泛化精度，不替代保险公司现场查勘结论；PDF 查勘报表导出尚未实现。';

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
