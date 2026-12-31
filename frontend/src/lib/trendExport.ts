import type { PlotTrendResponse } from './api';
import { csvCell, downloadTextFile, exportStamp, formatLocalDateTime, safeFileSegment } from './exportUtils';

export { downloadTextFile, exportStamp, formatLocalDateTime, safeFileSegment };

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 修订版多期趋势只保留 SPIKE（麦穗检测）单一指标，单位 穗/m²。 */
export const TREND_TYPE_LABEL = '麦穗检测（SPIKE）';
export const TREND_TYPE_UNIT = '穗/m²';
export const TREND_COLOR = '#c9962b';

const BASIS_LABEL: Record<string, string> = {
  COUNT_DIV_AREA: '采用计数 ÷ 覆盖面积 S（修正后计数优先）',
};

export function trendExportFilename(data: PlotTrendResponse, ext: 'svg' | 'csv', date: Date): string {
  return `trend-${safeFileSegment(data.plot.code)}-${exportStamp(date)}.${ext}`;
}

const CSV_HEADERS = [
  '地块编号',
  '地块名称',
  '品种',
  '面积（亩）',
  '采集ID',
  '样点编号',
  '生育期',
  '期次标签',
  '拍摄日期（优先 shootingDate）',
  '记录创建时间 capturedAt',
  '模型原始计数',
  '修正后计数',
  '采用计数',
  '覆盖面积S（m²）',
  '每平方米穗数',
  '密度来源',
  '平均置信度',
  '模型版本',
  '是否示例数据 isDemo',
];

/**
 * 生成趋势明细 CSV：UTF-8 BOM + CRLF，Excel 直接打开中文不乱码。
 * 一行对应一期 SPIKE 麦穗检测记录；仅包含穗密度（穗/m²），不含已降级的苗期叶尖。
 */
export function buildTrendCsv(data: PlotTrendResponse): string {
  const lines: string[] = [CSV_HEADERS.map((h) => csvCell(h)).join(',')];
  for (const p of data.points) {
    const effective = p.correctedCount ?? p.detectedCount;
    const row: Array<string | number | null | undefined> = [
      data.plot.code,
      data.plot.name,
      data.plot.variety?.name ?? '',
      data.plot.areaMu,
      p.captureId,
      p.samplePointCode ?? '',
      p.label,
      p.label,
      p.shootingDate ? formatLocalDateTime(p.shootingDate) : '',
      formatLocalDateTime(p.capturedAt),
      p.detectedCount ?? '',
      p.correctedCount ?? '',
      effective ?? '',
      p.coverageAreaM2 != null ? p.coverageAreaM2.toFixed(4) : '',
      p.perM2 != null ? p.perM2.toFixed(2) : '',
      p.perM2Basis ? (BASIS_LABEL[p.perM2Basis] ?? p.perM2Basis) : '',
      p.meanConfidence != null ? p.meanConfidence.toFixed(4) : '',
      p.modelVersion ?? '',
      p.isDemo ? '是' : '否',
    ];
    lines.push(row.map((v) => csvCell(v)).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const SVG_EXPORT_STYLE = `
  text { font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif; }
  .trend-grid-line { stroke: #e4e2d5; stroke-width: 1; stroke-dasharray: 3 4; }
  .trend-axis-line { stroke: #d3d0bf; stroke-width: 1.2; }
  .trend-axis-title { font-size: 11px; fill: #7c8675; }
  .trend-tick-label { font-size: 11px; fill: #7c8675; font-variant-numeric: tabular-nums; }
  .trend-x-label { font-size: 12px; font-weight: 600; fill: #1f2a1f; }
  .trend-value-label { font-size: 12px; font-weight: 700; fill: #2e6a2a; font-variant-numeric: tabular-nums; }
  .trend-route-line { fill: none; stroke: #5d6f59; stroke-width: 2.2; stroke-linejoin: round; stroke-linecap: round; }
`;

function svgText(x: number, y: number, text: string, attrs: Record<string, string> = {}): SVGTextElement {
  const el = document.createElementNS(SVG_NS, 'text');
  el.setAttribute('x', String(x));
  el.setAttribute('y', String(y));
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.textContent = text;
  return el;
}

/**
 * 以页面上当前的趋势 SVG 为蓝本，生成可独立打开的 SVG 文件：
 * 内联样式、白底、图例、地块信息、导出时间与口径说明，不依赖外部 CSS/字体文件。
 */
export function buildTrendSvg(svgEl: SVGSVGElement, data: PlotTrendResponse, exportedAt: Date): string {
  const W = 680;
  const H = 344;
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', SVG_NS);
  clone.setAttribute('version', '1.1');
  clone.setAttribute('width', String(W));
  clone.setAttribute('height', String(H));
  clone.setAttribute('viewBox', `0 0 ${W} ${H}`);
  clone.removeAttribute('class');

  const style = document.createElementNS(SVG_NS, 'style');
  style.textContent = SVG_EXPORT_STYLE;

  const title = document.createElementNS(SVG_NS, 'title');
  title.textContent = `多期穗密度趋势图 · ${data.plot.code} ${data.plot.name}`;

  const desc = document.createElementNS(SVG_NS, 'desc');
  desc.textContent = `共 ${data.points.length} 期麦穗检测记录。穗密度（穗/m²）= 采用计数（人工修正后优先）÷ 画面覆盖面积 S；仅统计 SPIKE 记录，苗期叶尖计数已降级不纳入。`;

  const background = document.createElementNS(SVG_NS, 'rect');
  background.setAttribute('x', '0');
  background.setAttribute('y', '0');
  background.setAttribute('width', String(W));
  background.setAttribute('height', String(H));
  background.setAttribute('fill', '#ffffff');

  const first = clone.firstChild;
  for (const node of [style, title, desc, background]) {
    clone.insertBefore(node, first);
  }

  // 图例：单一指标（麦穗，穗/m²）
  const dot = document.createElementNS(SVG_NS, 'circle');
  dot.setAttribute('cx', '350');
  dot.setAttribute('cy', '10');
  dot.setAttribute('r', '4');
  dot.setAttribute('fill', TREND_COLOR);
  clone.appendChild(dot);
  const legendLabel = svgText(358, 14, `麦穗密度（${TREND_TYPE_UNIT}）`, {
    'font-size': '11',
    fill: '#55624f',
  });
  clone.appendChild(legendLabel);

  // 页脚：分隔线 + 地块信息 + 数据来源/导出时间 + 口径说明
  const divider = document.createElementNS(SVG_NS, 'line');
  divider.setAttribute('x1', '24');
  divider.setAttribute('y1', '274');
  divider.setAttribute('x2', String(W - 24));
  divider.setAttribute('y2', '274');
  divider.setAttribute('stroke', '#e4e2d5');
  divider.setAttribute('stroke-width', '1');
  clone.appendChild(divider);

  const line1 = `地块：${data.plot.code} · ${data.plot.name} ｜ 面积：${data.plot.areaMu} 亩 ｜ 品种：${data.plot.variety?.name ?? '未关联'}`;
  const line2 = `数据来源：GET /api/plots/${data.plot.id}/trend（仅 SPIKE） ｜ 导出时间：${formatLocalDateTime(exportedAt)}`;
  const line3 = '注：穗密度（穗/m²）= 采用计数 ÷ 覆盖面积 S；苗期叶尖计数（C1）已降级，不纳入本图。';

  clone.appendChild(svgText(24, 292, line1, { 'font-size': '11', 'font-weight': '600', fill: '#55624f' }));
  clone.appendChild(svgText(24, 310, line2, { 'font-size': '10', fill: '#7c8675' }));
  clone.appendChild(svgText(24, 326, line3, { 'font-size': '10', fill: '#7c8675' }));

  const serialized = new XMLSerializer().serializeToString(clone);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;
}
