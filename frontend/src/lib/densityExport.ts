import type { DensityCompareResponse, DensityGroupBy } from './api';
import { csvCell, downloadTextFile, exportStamp, formatLocalDateTime, safeFileSegment } from './exportUtils';

export { downloadTextFile, exportStamp, formatLocalDateTime, safeFileSegment };

const SVG_NS = 'http://www.w3.org/2000/svg';

export const DENSITY_GROUP_BY_LABELS: Record<DensityGroupBy, string> = {
  PLOT: '按田块',
  VARIETY: '按品种',
  GROWTH_STAGE: '按生育期',
};

export function densityExportFilename(data: DensityCompareResponse, ext: 'csv' | 'svg', chartName: string, date: Date): string {
  const filter = data.filters.plotId ? `plot${data.filters.plotId}` : 'all';
  return `density-${chartName}-${data.groupBy.toLowerCase()}-${filter}-${exportStamp(date)}.${ext}`;
}

const CSV_HEADERS = [
  '分组维度',
  '分组',
  '样点编号',
  '采集ID',
  '观测日期',
  '采用计数（穗）',
  '覆盖面积S（m²）',
  '穗密度（穗/m²）',
  '是否示例数据 isDemo',
  'n',
  '分组均值（穗/m²）',
  '样本标准差',
  '变异系数CV（%）',
  '最小值',
  '最大值',
];

/** 导出穗密度对比明细 CSV：一行对应一个观测点，附所在分组统计值。UTF-8 BOM + CRLF。 */
export function buildDensityCsv(data: DensityCompareResponse): string {
  const lines: string[] = [CSV_HEADERS.map((h) => csvCell(h)).join(',')];
  const groupDim = DENSITY_GROUP_BY_LABELS[data.groupBy] ?? data.groupBy;
  for (const group of data.groups) {
    for (const point of group.points) {
      const row: Array<string | number | null | undefined> = [
        groupDim,
        group.label,
        point.samplePointCode ?? '',
        point.captureId,
        point.dateKey,
        point.count,
        point.coverageAreaM2.toFixed(4),
        point.densityPerM2.toFixed(2),
        point.isDemo ? '是' : '否',
        group.n,
        group.meanDensityPerM2 != null ? group.meanDensityPerM2.toFixed(2) : '',
        group.sampleStdDev != null ? group.sampleStdDev.toFixed(2) : '',
        group.cvPercent != null ? group.cvPercent.toFixed(2) : '',
        group.minDensityPerM2 != null ? group.minDensityPerM2.toFixed(2) : '',
        group.maxDensityPerM2 != null ? group.maxDensityPerM2.toFixed(2) : '',
      ];
      lines.push(row.map((v) => csvCell(v)).join(','));
    }
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const SVG_EXPORT_STYLE = `
  text { font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif; }
  .density-axis-title { font-size: 11px; fill: #7c8675; }
  .density-tick-label { font-size: 11px; fill: #7c8675; font-variant-numeric: tabular-nums; }
  .density-group-label { font-size: 11.5px; font-weight: 600; fill: #1f2a1f; }
  .density-mean-label { font-size: 10.5px; font-weight: 700; fill: #8a6415; font-variant-numeric: tabular-nums; }
  .density-value-label { font-size: 10.5px; font-weight: 600; fill: #2e6a2a; font-variant-numeric: tabular-nums; }
  .density-grid-line { stroke: #e4e2d5; stroke-width: 1; stroke-dasharray: 3 4; }
  .density-axis-line { stroke: #d3d0bf; stroke-width: 1.2; }
  .density-range-line { stroke: #c9c5ad; stroke-width: 4; stroke-linecap: round; opacity: 0.55; }
  .density-mean-line { stroke: #c9962b; stroke-width: 2.4; stroke-linecap: round; }
  .density-trend-line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
  .density-point-demo { fill: #ffffff; stroke-width: 1.6; }
`;

export interface DensitySvgMeta {
  title: string;
  desc: string;
  footerLines: string[];
}

/**
 * 以页面上的密度分布图 / 趋势图 SVG 为蓝本生成可独立打开的 SVG：
 * 白底、内嵌样式、标题/描述与页脚说明（筛选条件、口径、导出时间）。
 */
export function buildDensityChartSvg(svgEl: SVGSVGElement, meta: DensitySvgMeta): string {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const vb = (svgEl.getAttribute('viewBox') ?? '0 0 760 300').split(/\s+/).map(Number);
  const W = Number.isFinite(vb[2]) ? vb[2] : 760;
  const H = Number.isFinite(vb[3]) ? vb[3] : 300;
  const footerH = 76;
  const totalH = H + footerH;

  clone.setAttribute('xmlns', SVG_NS);
  clone.setAttribute('version', '1.1');
  clone.setAttribute('width', String(W));
  clone.setAttribute('height', String(totalH));
  clone.setAttribute('viewBox', `0 0 ${W} ${totalH}`);
  clone.removeAttribute('class');

  const style = document.createElementNS(SVG_NS, 'style');
  style.textContent = SVG_EXPORT_STYLE;

  const title = document.createElementNS(SVG_NS, 'title');
  title.textContent = meta.title;

  const desc = document.createElementNS(SVG_NS, 'desc');
  desc.textContent = meta.desc;

  const background = document.createElementNS(SVG_NS, 'rect');
  background.setAttribute('x', '0');
  background.setAttribute('y', '0');
  background.setAttribute('width', String(W));
  background.setAttribute('height', String(totalH));
  background.setAttribute('fill', '#ffffff');

  const first = clone.firstChild;
  for (const node of [style, title, desc, background]) clone.insertBefore(node, first);

  const divider = document.createElementNS(SVG_NS, 'line');
  divider.setAttribute('x1', '20');
  divider.setAttribute('y1', String(H + 6));
  divider.setAttribute('x2', String(W - 20));
  divider.setAttribute('y2', String(H + 6));
  divider.setAttribute('stroke', '#e4e2d5');
  divider.setAttribute('stroke-width', '1');
  clone.appendChild(divider);

  meta.footerLines.slice(0, 3).forEach((line, index) => {
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', '20');
    text.setAttribute('y', String(H + 24 + index * 16));
    text.setAttribute('font-size', index === 0 ? '10.5' : '10');
    text.setAttribute('font-weight', index === 0 ? '600' : '400');
    text.setAttribute('fill', index === 0 ? '#55624f' : '#7c8675');
    text.textContent = line;
    clone.appendChild(text);
  });

  const serialized = new XMLSerializer().serializeToString(clone);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;
}
