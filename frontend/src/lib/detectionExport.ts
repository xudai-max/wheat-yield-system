import type { PlotDetectionsResponse } from './api';
import { csvCell, exportStamp, formatLocalDateTime, safeFileSegment } from './exportUtils';
import { growthStageLabel } from './growthStage';

const TYPE_LABEL: Record<string, string> = {
  SPIKE: '麦穗检测',
  SEEDLING: '苗期叶尖（已降级，不在修订后功能表）',
  LODGING: '倒伏采集（已降级，不在修订后功能表）',
};

export function detectionExportFilename(data: PlotDetectionsResponse, date: Date): string {
  return `detections-${safeFileSegment(data.plot.code)}-${exportStamp(date)}.csv`;
}

const CSV_HEADERS = [
  '地块编号',
  '地块名称',
  '品种',
  '面积（亩）',
  '采集ID',
  '检测ID',
  '采集类型',
  '样点编号',
  '生育期',
  '拍摄日期',
  '拍摄时间（记录创建）',
  '模型版本',
  '置信度阈值 conf',
  'NMS IoU 阈值',
  '模型原始计数',
  '修正后计数（未修正留空）',
  '采用计数（修正后优先）',
  '覆盖面积S（m²）',
  '每平方米穗数',
  '检测框数',
  '平均置信度',
  '图像宽度',
  '图像高度',
  '图像SHA-256',
  '图像来源',
  '检测保存时间',
  '是否示例数据 isDemo',
];

/**
 * 生成某地块的检测记录明细 CSV：UTF-8 BOM + CRLF。
 * 一行对应一条已落库的 detection_results；密度 = 采用计数 ÷ 覆盖面积 S，无面积时留空。
 */
export function buildDetectionCsv(data: PlotDetectionsResponse): string {
  const lines: string[] = [CSV_HEADERS.map((h) => csvCell(h)).join(',')];
  for (const r of data.records) {
    const effective = r.correctedCount ?? r.detectedCount;
    const perM2 = r.coverageAreaM2 != null && r.coverageAreaM2 > 0 ? effective / r.coverageAreaM2 : null;
    const row: Array<string | number | null | undefined> = [
      data.plot.code,
      data.plot.name,
      data.plot.variety?.name ?? '',
      data.plot.areaMu,
      r.captureId,
      r.detectionId,
      TYPE_LABEL[r.type] ?? r.type,
      r.samplePointCode ?? '',
      growthStageLabel(r.growthStage),
      r.shootingDate ? formatLocalDateTime(r.shootingDate) : '',
      formatLocalDateTime(r.capturedAt),
      r.modelVersion,
      r.confThreshold != null ? r.confThreshold : '',
      r.iouThreshold != null ? r.iouThreshold : '',
      r.detectedCount,
      r.correctedCount ?? '',
      effective,
      r.coverageAreaM2 != null ? r.coverageAreaM2.toFixed(4) : '',
      perM2 != null ? perM2.toFixed(2) : '',
      r.boxCount,
      r.meanConfidence != null ? r.meanConfidence.toFixed(4) : '',
      r.width,
      r.height,
      r.imageHash,
      r.imagePath,
      formatLocalDateTime(r.detectionCreatedAt),
      r.isDemo ? '是' : '否',
    ];
    lines.push(row.map((v) => csvCell(v)).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
