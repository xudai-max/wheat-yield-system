import type { PlotTrendResponse, TrendPoint } from './api';
import { csvCell, downloadTextFile, exportStamp, formatLocalDateTime, safeFileSegment } from './exportUtils';

export { downloadTextFile, exportStamp, formatLocalDateTime, safeFileSegment };

const SVG_NS = 'http://www.w3.org/2000/svg';

export const TREND_TYPE_LABEL: Record<TrendPoint['type'], string> = {
  SEEDLING: '苗期叶尖',
  SPIKE: '灌浆期麦穗',
};

export const TREND_TYPE_UNIT: Record<TrendPoint['type'], string> = {
  SEEDLING: '个/m²',
  SPIKE: '穗/m²',
};

const BASIS_LABEL: Record<NonNullable<TrendPoint['perM2Basis']>, string> = {
  LEAF_TIP: '叶尖计数记录值（个/m²）',
  RECORDED_SEEDLING: '旧版基本苗记录值',
  COUNT_DIV_AREA: '修正后计数 ÷ S',
};

const NODE_COLOR: Record<TrendPoint['type'], string> = {
  SEEDLING: '#3f7a3a',
  SPIKE: '#c9962b',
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
  '期次类型',
  '期次标签',
  '拍摄时间',
  '模型原始计数',
  '修正后计数',
  '覆盖面积S（m²）',
  '每平方米密度',
  '密度单位',
  '密度来源',
  '平均置信度',
  '叶尖密度参考档（非基本苗等级）',
  '模型版本',
];

/**
 * 生成趋势明细 CSV：UTF-8 BOM + CRLF，Excel 直接打开中文不乱码。
 * 一行对应一期记录，数值不做四舍五入以外的推断，缺失字段留空。
 */
export function buildTrendCsv(data: PlotTrendResponse): string {
  const lines: string[] = [CSV_HEADERS.map((h) => csvCell(h)).join(',')];
  for (const p of data.points) {
    const row: Array<string | number | null | undefined> = [
      data.plot.code,
      data.plot.name,
      data.plot.variety?.name ?? '',
      data.plot.areaMu,
      p.captureId,
      TREND_TYPE_LABEL[p.type] ?? p.type,
      p.label,
      formatLocalDateTime(p.capturedAt),
      p.detectedCount ?? '',
      p.correctedCount ?? '',
      p.coverageAreaM2 != null ? p.coverageAreaM2.toFixed(4) : '',
      p.perM2 != null ? p.perM2.toFixed(2) : '',
      TREND_TYPE_UNIT[p.type] ?? '',
      p.perM2Basis ? (BASIS_LABEL[p.perM2Basis] ?? p.perM2Basis) : '',
      p.meanConfidence != null ? p.meanConfidence.toFixed(4) : '',
      p.seedlingGrade ?? '',
      p.modelVersion ?? '',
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
  title.textContent = `多期长势趋势图 · ${data.plot.code} ${data.plot.name}`;

  const desc = document.createElementNS(SVG_NS, 'desc');
  desc.textContent = `共 ${data.points.length} 期记录。苗期叶尖（个/m²，叶尖计数，不等同基本苗株数）与灌浆期麦穗（穗/m²）口径不同，各期仅按记录顺序展示量级，不能直接当作同一指标的生长曲线。`;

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

  // 图例：只展示图中实际出现的期次类型（有 perM2 的点）
  const presentTypes = Array.from(
    new Set(
      data.points
        .filter((p) => p.perM2 != null)
        .map((p) => p.type),
    ),
  );
  let legendX = 350;
  for (const type of presentTypes) {
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', String(legendX));
    dot.setAttribute('cy', '10');
    dot.setAttribute('r', '4');
    dot.setAttribute('fill', NODE_COLOR[type]);
    clone.appendChild(dot);
    const label = svgText(legendX + 8, 14, `${TREND_TYPE_LABEL[type]}（${TREND_TYPE_UNIT[type]}）`, {
      'font-size': '11',
      fill: '#55624f',
    });
    clone.appendChild(label);
    legendX += 148;
  }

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
  const line2 = `数据来源：GET /api/plots/${data.plot.id}/trend ｜ 导出时间：${formatLocalDateTime(exportedAt)}`;
  const line3 = '注：苗期叶尖（个/m²，叶尖计数，不等同基本苗株数）与灌浆期麦穗（穗/m²）口径不同，各期仅按记录顺序展示量级。';

  clone.appendChild(svgText(24, 292, line1, { 'font-size': '11', 'font-weight': '600', fill: '#55624f' }));
  clone.appendChild(svgText(24, 310, line2, { 'font-size': '10', fill: '#7c8675' }));
  clone.appendChild(svgText(24, 326, line3, { 'font-size': '10', fill: '#7c8675' }));

  const serialized = new XMLSerializer().serializeToString(clone);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;
}
