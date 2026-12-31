import { useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Link } from 'react-router-dom';

import { Badge, Card, PageHeader } from '../components/ui';
import {
  ApiError,
  fetchDensityCompare,
  fetchPlotRepresentativeness,
  fetchPlots,
  fetchVarieties,
} from '../lib/api';
import type {
  DensityCompareResponse,
  DensityGroupBy,
  GrowthStage,
  PlotRecord,
  PlotRepresentativenessResponse,
  RepresentativenessGroup,
  VarietyRecord,
} from '../lib/api';
import {
  DENSITY_GROUP_BY_LABELS,
  buildDensityChartSvg,
  buildDensityCsv,
  densityExportFilename,
  downloadTextFile,
  formatLocalDateTime,
} from '../lib/densityExport';
import { GROWTH_STAGE_OPTIONS, growthStageLabel } from '../lib/growthStage';

type Tab = 'representativeness' | 'compare';

type MetaState =
  | { status: 'loading' }
  | { status: 'ready'; plots: PlotRecord[]; varieties: VarietyRecord[] }
  | { status: 'error'; message: string };

type RepState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: PlotRepresentativenessResponse };

type CompareState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: DensityCompareResponse };

const SERIES_COLORS = ['#3f7a3a', '#c9962b', '#4c7fa8', '#b8604a', '#7a5aa6', '#2f8f83', '#8a6d3b', '#c05a85'];

function describeError(error: unknown): string {
  if (error instanceof ApiError) return `${error.message}${error.status ? `（HTTP ${error.status}）` : ''}`;
  return error instanceof Error ? error.message : '未知错误';
}

function truncate(text: string, max = 18): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function formatDateKey(dateKey: string): string {
  return dateKey.slice(0, 10);
}

/* ------------------------------ 穗密度分布图 ------------------------------ */

function DistributionChart({
  data,
  svgRef,
}: {
  data: DensityCompareResponse;
  svgRef: RefObject<SVGSVGElement>;
}) {
  const groups = data.groups;
  const W = 780;
  const padL = 210;
  const padR = 54;
  const padT = 38;
  const padB = 26;
  const laneH = 46;
  const H = padT + groups.length * laneH + padB;
  const allValues = groups.flatMap((group) => group.points.map((point) => point.densityPerM2));
  const maxV = Math.max(...allValues, 1);
  const xMax = maxV * 1.08;
  const plotW = W - padL - padR;
  const xOf = (value: number) => padL + (value / xMax) * plotW;
  const ticks = Array.from({ length: 5 }, (_, index) => (xMax * index) / 4);
  const bottomY = padT + groups.length * laneH;

  return (
    <div className="density-chart-wrap">
      <svg
        ref={svgRef}
        className="density-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`穗密度分布图：${groups.length} 个分组，${data.observationCount} 个观测`}
      >
        <text x={padL} y={18} className="density-axis-title">
          穗密度（穗/m²） · 圆点为观测值，金色竖线为该组均值
        </text>
        {ticks.map((tick, index) => (
          <g key={index}>
            <line
              x1={xOf(tick)}
              y1={padT - 6}
              x2={xOf(tick)}
              y2={bottomY}
              className="density-grid-line"
            />
            <text x={xOf(tick)} y={padT - 12} textAnchor="middle" className="density-tick-label">
              {tick.toFixed(tick >= 100 ? 0 : 1)}
            </text>
          </g>
        ))}

        {groups.map((group, groupIndex) => {
          const yTop = padT + groupIndex * laneH;
          const cy = yTop + laneH / 2;
          const meanAnchor =
            group.meanDensityPerM2 == null
              ? 'middle'
              : xOf(group.meanDensityPerM2) > W - padR - 30
                ? 'end'
                : xOf(group.meanDensityPerM2) < padL + 24
                  ? 'start'
                  : 'middle';
          return (
            <g key={group.key}>
              {groupIndex % 2 === 1 ? (
                <rect x="8" y={yTop} width={W - 16} height={laneH} rx="5" fill="#faf9f2" />
              ) : null}
              <text x={padL - 10} y={cy + 4} textAnchor="end" className="density-group-label">
                {truncate(group.label, 11)}（n={group.n}）
                <title>{group.label}</title>
              </text>
              <line x1={padL} y1={cy} x2={W - padR} y2={cy} stroke="#ece9da" strokeWidth="1" />
              {group.minDensityPerM2 != null && group.maxDensityPerM2 != null ? (
                <line
                  x1={xOf(group.minDensityPerM2)}
                  y1={cy}
                  x2={xOf(group.maxDensityPerM2)}
                  y2={cy}
                  className="density-range-line"
                />
              ) : null}
              {group.points.map((point, pointIndex) => {
                const py = cy + ((pointIndex % 3) - 1) * 4.5;
                return (
                  <circle
                    key={point.captureId}
                    cx={xOf(point.densityPerM2)}
                    cy={py}
                    r="4.3"
                    fill={point.isDemo ? '#ffffff' : '#3f7a3a'}
                    stroke={point.isDemo ? '#3f7a3a' : '#ffffff'}
                    strokeWidth={point.isDemo ? '1.6' : '1.2'}
                    className={point.isDemo ? 'density-point-demo' : undefined}
                  >
                    <title>
                      {group.label} · {point.samplePointCode ?? '未关联样点'} · {formatDateKey(point.dateKey)} ·{' '}
                      {point.densityPerM2.toFixed(2)} 穗/m²{point.isDemo ? '（示例数据）' : ''}
                    </title>
                  </circle>
                );
              })}
              {group.meanDensityPerM2 != null ? (
                <>
                  <line
                    x1={xOf(group.meanDensityPerM2)}
                    y1={cy - 13}
                    x2={xOf(group.meanDensityPerM2)}
                    y2={cy + 13}
                    className="density-mean-line"
                  />
                  <text
                    x={xOf(group.meanDensityPerM2)}
                    y={yTop + 12}
                    textAnchor={meanAnchor}
                    className="density-mean-label"
                  >
                    {group.meanDensityPerM2.toFixed(1)}
                  </text>
                </>
              ) : null}
            </g>
          );
        })}
        <line x1={padL} y1={bottomY} x2={W - padR} y2={bottomY} className="density-axis-line" />
      </svg>
      <div className="density-legend">
        <span><i className="density-legend-dot" style={{ background: '#3f7a3a' }} /> 业务记录观测</span>
        <span><i className="density-legend-dot density-legend-dot-demo" /> 示例数据（isDemo）</span>
        <span><i className="density-legend-bar" /> 分组均值 / 灰线为最小–最大范围</span>
      </div>
    </div>
  );
}

/* ------------------------------ 穗密度趋势图 ------------------------------ */

function TrendChart({
  data,
  svgRef,
}: {
  data: DensityCompareResponse;
  svgRef: RefObject<SVGSVGElement>;
}) {
  const series = data.trend.filter((item) => item.points.length > 0);
  const dates = Array.from(new Set(series.flatMap((item) => item.points.map((point) => point.date)))).sort();
  const W = 780;
  const H = 320;
  const padL = 58;
  const padR = 28;
  const padT = 34;
  const padB = 54;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const allValues = series.flatMap((item) => item.points.map((point) => point.meanDensityPerM2));
  const yMax = Math.max(...allValues, 1) * 1.14;
  const yOf = (value: number) => padT + innerH - (value / yMax) * innerH;
  const xOf = (index: number) =>
    dates.length === 1 ? padL + innerW / 2 : padL + (index / (dates.length - 1)) * innerW;
  const ticks = Array.from({ length: 5 }, (_, index) => (yMax * index) / 4);
  const labelStep = Math.max(1, Math.ceil(dates.length / 10));

  return (
    <div className="density-chart-wrap">
      <svg
        ref={svgRef}
        className="density-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`穗密度趋势图：${series.length} 个分组，${dates.length} 个日期`}
      >
        <text x={padL} y={18} className="density-axis-title">
          日均穗密度（穗/m²）
        </text>
        {ticks.map((tick, index) => {
          const y = yOf(tick);
          return (
            <g key={index}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} className="density-grid-line" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="density-tick-label">
                {tick >= 100 ? tick.toFixed(0) : tick.toFixed(1)}
              </text>
            </g>
          );
        })}
        <line x1={padL} y1={padT + innerH} x2={W - padR} y2={padT + innerH} className="density-axis-line" />
        <line x1={padL} y1={padT} x2={padL} y2={padT + innerH} className="density-axis-line" />

        {dates.map((date, index) => {
          if (index % labelStep !== 0 && index !== dates.length - 1) return null;
          return (
            <text key={date} x={xOf(index)} y={padT + innerH + 20} textAnchor="middle" className="density-tick-label">
              {date.slice(5)}
            </text>
          );
        })}

        {series.map((item, seriesIndex) => {
          const color = SERIES_COLORS[seriesIndex % SERIES_COLORS.length];
          const coords = item.points
            .map((point) => {
              const dateIndex = dates.indexOf(point.date);
              return { point, x: xOf(dateIndex), y: yOf(point.meanDensityPerM2) };
            })
            .filter((entry) => Number.isFinite(entry.x));
          return (
            <g key={item.key}>
              {coords.length > 1 ? (
                <polyline
                  points={coords.map((entry) => `${entry.x.toFixed(1)},${entry.y.toFixed(1)}`).join(' ')}
                  fill="none"
                  stroke={color}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  className="density-trend-line"
                />
              ) : null}
              {coords.map(({ point, x, y }) => (
                <g key={`${item.key}-${point.date}`}>
                  <circle cx={x} cy={y} r="4.2" fill={color} stroke="#ffffff" strokeWidth="1.5">
                    <title>
                      {item.label} · {point.date} · 均值 {point.meanDensityPerM2.toFixed(2)} 穗/m²（n={point.n}，范围{' '}
                      {point.minDensityPerM2.toFixed(1)}–{point.maxDensityPerM2.toFixed(1)}）
                    </title>
                  </circle>
                </g>
              ))}
            </g>
          );
        })}
      </svg>
      <div className="density-legend">
        {series.map((item, index) => (
          <span key={item.key}>
            <i className="density-legend-dot" style={{ background: SERIES_COLORS[index % SERIES_COLORS.length] }} />
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------ 代表性分组卡片 ------------------------------ */

function statusBadge(group: RepresentativenessGroup) {
  if (group.status === 'OK') return <Badge tone="done">代表性可接受</Badge>;
  if (group.status === 'HIGH_VARIATION') return <Badge tone="danger">变异偏大 · 建议补拍</Badge>;
  return <Badge tone="pending">样点不足</Badge>;
}

function RepresentativeGroupCard({
  group,
  thresholdPercent,
}: {
  group: RepresentativenessGroup;
  thresholdPercent: number;
}) {
  const outlierKeys = new Set(group.outliers.map((item) => `${item.samplePointId}-${item.captureId}`));
  return (
    <Card
      title={`${group.growthStageLabel} · n=${group.n}`}
      extra={<span className="header-badges">{statusBadge(group)}</span>}
    >
      {group.status === 'INSUFFICIENT' ? (
        <div className="state-panel" role="status">
          <p><strong>样点不足</strong>：{group.message ?? `当前仅 ${group.n} 个有效样点观测，至少需要 3 个样点观测才能计算均值与变异系数。`}</p>
          <p className="muted">{group.suggestion}</p>
        </div>
      ) : (
        <>
          <dl className="stat-row stat-row-light density-stats-row">
            <div>
              <dt>均值</dt>
              <dd>{group.meanDensityPerM2 != null ? `${group.meanDensityPerM2.toFixed(2)} 穗/m²` : '—'}</dd>
            </div>
            <div>
              <dt>样本标准差（n−1）</dt>
              <dd>{group.sampleStdDev != null ? `${group.sampleStdDev.toFixed(2)} 穗/m²` : '—'}</dd>
            </div>
            <div>
              <dt>变异系数 CV</dt>
              <dd className={group.status === 'HIGH_VARIATION' ? 'density-cv-high' : undefined}>
                {group.cvPercent != null ? `${group.cvPercent.toFixed(2)}%` : '—'}
                <small>阈值 {thresholdPercent}%</small>
              </dd>
            </div>
            <div>
              <dt>最小–最大</dt>
              <dd>
                {group.minDensityPerM2 != null && group.maxDensityPerM2 != null
                  ? `${group.minDensityPerM2.toFixed(2)}–${group.maxDensityPerM2.toFixed(2)} 穗/m²`
                  : '—'}
              </dd>
            </div>
          </dl>

          <p className={group.status === 'HIGH_VARIATION' ? 'block-hint density-warn-hint' : 'ok-text'}>
            {group.suggestion}
          </p>

          {group.outliers.length > 0 ? (
            <div className="density-outlier-box">
              <h3 className="subhead">离群样点（留一法 CV 降幅判定）</h3>
              <ul className="density-outlier-list">
                {group.outliers.map((outlier) => (
                  <li key={`${outlier.samplePointId}-${outlier.captureId}`}>
                    <strong>{outlier.samplePointCode}</strong> · 采集 #{outlier.captureId} · {outlier.densityPerM2.toFixed(2)} 穗/m²
                    （剔除后 CV {outlier.leaveOneOutCvPercent != null ? `${outlier.leaveOneOutCvPercent.toFixed(2)}%` : '—'}
                    {outlier.cvDropPercent != null ? `，较整体下降 ${outlier.cvDropPercent.toFixed(1)}%` : ''}）
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="table-wrap">
            <table className="status-table compact">
              <thead>
                <tr>
                  <th>样点</th>
                  <th>采集 ID</th>
                  <th>日期</th>
                  <th>采用计数（穗）</th>
                  <th>覆盖面积 S（m²）</th>
                  <th>穗密度（穗/m²）</th>
                  <th>标记</th>
                </tr>
              </thead>
              <tbody>
                {group.samples.map((sample) => {
                  const isOutlier = outlierKeys.has(`${sample.samplePointId}-${sample.captureId}`);
                  return (
                    <tr key={`${sample.samplePointId}-${sample.captureId}`}>
                      <td>{sample.samplePointCode}</td>
                      <td>#{sample.captureId}</td>
                      <td>{formatDateKey(sample.dateKey)}</td>
                      <td>{sample.count}</td>
                      <td>{sample.coverageAreaM2.toFixed(4)}</td>
                      <td>{sample.densityPerM2.toFixed(2)}</td>
                      <td>
                        {isOutlier ? <Badge tone="danger">离群</Badge> : null}
                        {sample.isDemo ? <Badge tone="info">示例</Badge> : null}
                        {!isOutlier && !sample.isDemo ? '—' : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

/* ------------------------------ 主页面 ------------------------------ */

export default function DensityComparePage() {
  const [tab, setTab] = useState<Tab>('representativeness');
  const [metaState, setMetaState] = useState<MetaState>({ status: 'loading' });

  // 样点代表性
  const [repPlotId, setRepPlotId] = useState('');
  const [repStage, setRepStage] = useState<GrowthStage | ''>('');
  const [repState, setRepState] = useState<RepState>({ status: 'idle' });
  const [repReload, setRepReload] = useState(0);

  // 穗密度对比
  const [groupBy, setGroupBy] = useState<DensityGroupBy>('PLOT');
  const [filterPlotId, setFilterPlotId] = useState('');
  const [filterVarietyId, setFilterVarietyId] = useState('');
  const [filterStage, setFilterStage] = useState<GrowthStage | ''>('');
  const [compareState, setCompareState] = useState<CompareState>({ status: 'idle' });
  const [compareReload, setCompareReload] = useState(0);
  const [exportNotice, setExportNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const distSvgRef = useRef<SVGSVGElement>(null);
  const trendSvgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    let cancelled = false;
    setMetaState({ status: 'loading' });
    Promise.all([fetchPlots(), fetchVarieties()])
      .then(([plots, varieties]) => {
        if (cancelled) return;
        setMetaState({ status: 'ready', plots, varieties });
        setRepPlotId((prev) => {
          if (prev && plots.some((plot) => String(plot.id) === prev)) return prev;
          return plots.length > 0 ? String(plots[0].id) : '';
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) setMetaState({ status: 'error', message: describeError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 代表性查询：按 地块 + 生育期（可选）
  useEffect(() => {
    if (tab !== 'representativeness') return;
    if (!repPlotId) {
      setRepState({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setRepState({ status: 'loading' });
    fetchPlotRepresentativeness(Number(repPlotId), repStage || undefined)
      .then((data) => {
        if (!cancelled) setRepState({ status: 'ready', data });
      })
      .catch((error: unknown) => {
        if (!cancelled) setRepState({ status: 'error', message: describeError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [tab, repPlotId, repStage, repReload]);

  // 穗密度对比查询
  useEffect(() => {
    if (tab !== 'compare') return;
    let cancelled = false;
    setCompareState({ status: 'loading' });
    setExportNotice(null);
    const params: Parameters<typeof fetchDensityCompare>[0] = { groupBy };
    if (filterPlotId) params.plotId = Number(filterPlotId);
    if (filterVarietyId) params.varietyId = Number(filterVarietyId);
    if (filterStage) params.growthStage = filterStage;
    fetchDensityCompare(params)
      .then((data) => {
        if (!cancelled) setCompareState({ status: 'ready', data });
      })
      .catch((error: unknown) => {
        if (!cancelled) setCompareState({ status: 'error', message: describeError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [tab, groupBy, filterPlotId, filterVarietyId, filterStage, compareReload]);

  const meta = metaState.status === 'ready' ? metaState : null;
  const plots = meta?.plots ?? [];
  const varieties = meta?.varieties ?? [];
  const repData = repState.status === 'ready' ? repState.data : null;
  const compareData = compareState.status === 'ready' ? compareState.data : null;

  const compareOk = compareData !== null && compareData.observationCount > 0 && compareData.groups.length > 0;

  const filterDescription = useMemo(() => {
    const plotLabel = filterPlotId
      ? plots.find((plot) => String(plot.id) === filterPlotId)?.code ?? `#${filterPlotId}`
      : '全部可见地块';
    const varietyLabel = filterVarietyId
      ? varieties.find((item) => String(item.id) === filterVarietyId)?.name ?? `#${filterVarietyId}`
      : '全部品种';
    const stageLabel = filterStage ? growthStageLabel(filterStage) : '全部生育期';
    return `分组=${DENSITY_GROUP_BY_LABELS[groupBy]}｜地块=${plotLabel}｜品种=${varietyLabel}｜生育期=${stageLabel}`;
  }, [filterPlotId, filterVarietyId, filterStage, groupBy, plots, varieties]);

  const handleExportCsv = () => {
    if (!compareData || !compareOk) return;
    try {
      const now = new Date();
      const filename = densityExportFilename(compareData, 'csv', 'compare', now);
      downloadTextFile(filename, buildDensityCsv(compareData), 'text/csv;charset=utf-8');
      setExportNotice({
        tone: 'ok',
        text: `已导出 ${filename}：共 ${compareData.observationCount} 条观测、${compareData.groups.length} 个分组，UTF-8 带 BOM。`,
      });
    } catch (error: unknown) {
      setExportNotice({ tone: 'error', text: `导出 CSV 失败：${describeError(error)}` });
    }
  };

  const handleExportSvg = (chart: 'distribution' | 'trend') => {
    if (!compareData || !compareOk) return;
    const svgEl = chart === 'distribution' ? distSvgRef.current : trendSvgRef.current;
    if (!svgEl) {
      setExportNotice({ tone: 'error', text: '图表尚未渲染完成，无法导出 SVG，请稍后重试。' });
      return;
    }
    try {
      const now = new Date();
      const filename = densityExportFilename(compareData, 'svg', chart, now);
      const title =
        chart === 'distribution'
          ? `穗密度分布图 · ${DENSITY_GROUP_BY_LABELS[groupBy]}`
          : `穗密度趋势图 · ${DENSITY_GROUP_BY_LABELS[groupBy]}`;
      const desc =
        chart === 'distribution'
          ? `共 ${compareData.groups.length} 个分组、${compareData.observationCount} 个观测；每组散点为观测值，金色竖线为均值，灰线为最小–最大范围。`
          : `共 ${compareData.trend.length} 个分组序列，按日计算日均穗密度（穗/m²），仅展示有有效观测的日期。`;
      const footerLines = [
        `筛选：${filterDescription}`,
        `观测数 ${compareData.observationCount}（原始有效采集 ${compareData.rawValidCaptureCount}）｜穗密度=采用计数÷覆盖面积S（穗/m²）｜示例数据仅演示`,
        `数据来源：GET /api/density-compare ｜ 导出时间：${formatLocalDateTime(now)}`,
      ];
      downloadTextFile(filename, buildDensityChartSvg(svgEl, { title, desc, footerLines }), 'image/svg+xml;charset=utf-8');
      setExportNotice({
        tone: 'ok',
        text: `已导出 ${filename}：独立 SVG 文件，内嵌样式、筛选条件、口径说明与导出时间。`,
      });
    } catch (error: unknown) {
      setExportNotice({ tone: 'error', text: `导出 SVG 失败：${describeError(error)}` });
    }
  };

  const pageBadge = (() => {
    if (metaState.status === 'loading') return <Badge tone="pending">加载地块与品种…</Badge>;
    if (metaState.status === 'error') return <Badge tone="danger">基础数据接口失败</Badge>;
    return <Badge tone="done">已联调 · 代表性 + 密度对比</Badge>;
  })();

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="修订版 M5 · 样点代表性 + 穗密度对比"
        title="样点代表性与穗密度对比"
        lead="本页承载修订后新增的两项分析：① 样点代表性检查——同一地块、同一生育期按样点求均值与变异系数 CV，CV 超阈值或样点不足时提示补拍；② 穗密度对比——按田块 / 品种 / 生育期分组统计并给出分布图、趋势图与 CSV / SVG 导出。所有数字来自服务端已保存记录，无数据时显示空态，不造数。"
        badge={pageBadge}
      />

      <div className="tab-bar" role="tablist" aria-label="分析视图切换">
        <button
          className={`tab-button${tab === 'representativeness' ? ' is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={tab === 'representativeness'}
          onClick={() => setTab('representativeness')}
        >
          样点代表性
        </button>
        <button
          className={`tab-button${tab === 'compare' ? ' is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={tab === 'compare'}
          onClick={() => setTab('compare')}
        >
          穗密度对比
        </button>
      </div>

      {metaState.status === 'loading' ? (
        <p className="state-panel" role="status">正在加载地块与品种列表…</p>
      ) : null}
      {metaState.status === 'error' ? (
        <div className="state-panel state-panel-error" role="alert">
          <p>无法加载地块 / 品种列表：{metaState.message}</p>
        </div>
      ) : null}

      {metaState.status === 'ready' && tab === 'representativeness' ? (
        <>
          <Card title="1. 选择地块与生育期（按 田块 + 生育期 分组）">
            {plots.length === 0 ? (
              <p className="state-panel" role="status">
                当前账号暂无可见地块。请先到<Link className="inline-link" to="/plots">地块与样点管理</Link>创建地块与样点。
              </p>
            ) : (
              <div className="trend-controls">
                <label className="field">
                  <span>地块</span>
                  <select value={repPlotId} onChange={(event) => setRepPlotId(event.target.value)}>
                    {plots.map((plot) => (
                      <option key={plot.id} value={plot.id}>
                        {plot.code} · {plot.name}{plot.isDemo ? '（示例数据）' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>生育期（可选）</span>
                  <select value={repStage} onChange={(event) => setRepStage(event.target.value as GrowthStage | '')}>
                    <option value="">全部生育期</option>
                    {GROWTH_STAGE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
                <button
                  className="button button-small button-ghost"
                  type="button"
                  disabled={repState.status === 'loading' || !repPlotId}
                  onClick={() => setRepReload((n) => n + 1)}
                >
                  刷新检查
                </button>
                {repData ? (
                  <span className="muted trend-plot-meta">
                    CV 阈值 {repData.cvThresholdPercent}%（来自系统设置）· 有效观测 {repData.observationCount}
                  </span>
                ) : null}
              </div>
            )}
          </Card>

          {repState.status === 'loading' || repState.status === 'idle' ? (
            <Card title="2. 样点代表性检查" className="section-card">
              <p className="state-panel" role="status">正在计算样点代表性…</p>
            </Card>
          ) : null}

          {repState.status === 'error' ? (
            <Card title="2. 样点代表性检查" className="section-card">
              <div className="state-panel state-panel-error" role="alert">
                <p>样点代表性查询失败：{repState.message}</p>
                <button className="button button-small" type="button" onClick={() => setRepReload((n) => n + 1)}>重试</button>
              </div>
            </Card>
          ) : null}

          {repData && repState.status === 'ready' ? (
            <>
              <Card
                title="2. 样点代表性检查"
                extra={<span className="card-extra-strong">同田块 · 同生育期 · 每样点取最新有效记录</span>}
              >
                <div className="stats-row">
                  <div className="stat-tile">
                    <span className="stat-tile-label">地块</span>
                    <strong>{repData.plot.code}</strong>
                    <small>{repData.plot.name}{repData.plot.isDemo ? ' · 示例数据' : ''} · {repData.plot.areaMu} 亩 · {repData.plot.variety?.name ?? '未关联品种'}</small>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-tile-label">有效观测（去重后）</span>
                    <strong>{repData.observationCount}</strong>
                    <small>原始有效采集 {repData.rawValidCaptureCount} 条（同田块+样点+生育期取最新）</small>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-tile-label">分组数</span>
                    <strong>{repData.groups.length}</strong>
                    <small>按生育期分组，未标注生育期归入“未标注生育期”</small>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-tile-label">CV 判定阈值</span>
                    <strong>{repData.cvThresholdPercent}%</strong>
                    <small>在“系统设置”中修改后自动生效</small>
                  </div>
                </div>

                {repData.groups.length === 0 ? (
                  <div className="state-panel" role="status">
                    <p>该地块在当前筛选下暂无有效麦穗密度观测，无法检查样点代表性。</p>
                    <p className="muted">
                      有效观测需同时满足：type=SPIKE、已保存检测结果、覆盖面积 S &gt; 0。请先到
                      <Link className="inline-link" to="/detection">麦穗检测计数</Link>保存记录，并确认每个样点至少 3 次观测。
                    </p>
                  </div>
                ) : (
                  <div className="density-group-stack">
                    {repData.groups.map((group) => (
                      <RepresentativeGroupCard
                        key={group.growthStage ?? 'UNASSIGNED'}
                        group={group}
                        thresholdPercent={repData.cvThresholdPercent}
                      />
                    ))}
                  </div>
                )}

                {repData.notes.length > 0 ? (
                  <ul className="density-notes">
                    {repData.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                ) : null}
              </Card>
            </>
          ) : null}
        </>
      ) : null}

      {metaState.status === 'ready' && tab === 'compare' ? (
        <>
          <Card title="1. 筛选条件（分组维度与范围）">
            <div className="trend-controls density-filter-row">
              <label className="field">
                <span>分组维度</span>
                <select value={groupBy} onChange={(event) => setGroupBy(event.target.value as DensityGroupBy)}>
                  {(Object.keys(DENSITY_GROUP_BY_LABELS) as DensityGroupBy[]).map((key) => (
                    <option key={key} value={key}>{DENSITY_GROUP_BY_LABELS[key]}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>地块（可选）</span>
                <select value={filterPlotId} onChange={(event) => setFilterPlotId(event.target.value)}>
                  <option value="">全部可见地块</option>
                  {plots.map((plot) => (
                    <option key={plot.id} value={plot.id}>
                      {plot.code} · {plot.name}{plot.isDemo ? '（示例数据）' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>品种（可选）</span>
                <select value={filterVarietyId} onChange={(event) => setFilterVarietyId(event.target.value)}>
                  <option value="">全部品种</option>
                  {varieties.map((variety) => (
                    <option key={variety.id} value={variety.id}>{variety.name}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>生育期（可选）</span>
                <select value={filterStage} onChange={(event) => setFilterStage(event.target.value as GrowthStage | '')}>
                  <option value="">全部生育期</option>
                  {GROWTH_STAGE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <button
                className="button button-small button-ghost"
                type="button"
                disabled={compareState.status === 'loading'}
                onClick={() => setCompareReload((n) => n + 1)}
              >
                刷新对比
              </button>
            </div>
            {compareData ? (
              <p className="muted table-footnote">
                当前：{filterDescription}；有效观测 {compareData.observationCount} 条，原始有效采集 {compareData.rawValidCaptureCount} 条；单位 {compareData.unit}。
              </p>
            ) : null}
          </Card>

          {compareState.status === 'loading' || compareState.status === 'idle' ? (
            <Card title="2. 分组统计与图表" className="section-card">
              <p className="state-panel" role="status">正在统计穗密度对比数据…</p>
            </Card>
          ) : null}

          {compareState.status === 'error' ? (
            <Card title="2. 分组统计与图表" className="section-card">
              <div className="state-panel state-panel-error" role="alert">
                <p>穗密度对比查询失败：{compareState.message}</p>
                <button className="button button-small" type="button" onClick={() => setCompareReload((n) => n + 1)}>重试</button>
              </div>
            </Card>
          ) : null}

          {compareData && compareState.status === 'ready' && !compareOk ? (
            <Card title="2. 分组统计与图表" className="section-card">
              <p className="state-panel" role="status">
                当前筛选条件下没有有效穗密度观测，不生成统计表与图表，也不补造示例数字。请放宽筛选条件，或先到
                <Link className="inline-link" to="/detection">麦穗检测计数</Link>保存带覆盖面积 S 的麦穗检测记录。
              </p>
            </Card>
          ) : null}

          {compareData && compareState.status === 'ready' && compareOk ? (
            <>
              <Card
                title="2. 分组统计表"
                extra={<span className="card-extra-strong">{DENSITY_GROUP_BY_LABELS[compareData.groupBy]} · {compareData.groups.length} 组</span>}
              >
                <div className="trend-export-actions density-export-bar">
                  <button className="button button-small" type="button" onClick={handleExportCsv}>导出明细 CSV</button>
                  <button className="button button-small button-ghost" type="button" onClick={() => handleExportSvg('distribution')}>导出分布图 SVG</button>
                  <button
                    className="button button-small button-ghost"
                    type="button"
                    disabled={!compareData.trend.some((item) => item.points.length > 0)}
                    onClick={() => handleExportSvg('trend')}
                  >
                    导出趋势图 SVG
                  </button>
                </div>
                {exportNotice ? (
                  <p className={`trend-export-notice${exportNotice.tone === 'error' ? ' is-error' : ''}`} role="status">
                    {exportNotice.text}
                  </p>
                ) : null}
                <div className="table-wrap">
                  <table className="status-table compact density-table">
                    <thead>
                      <tr>
                        <th>分组</th>
                        <th>n</th>
                        <th>均值（穗/m²）</th>
                        <th>样本标准差</th>
                        <th>CV（%）</th>
                        <th>最小值</th>
                        <th>最大值</th>
                        <th>示例数据</th>
                      </tr>
                    </thead>
                    <tbody>
                      {compareData.groups.map((group) => {
                        const hasDemo = group.points.some((point) => point.isDemo);
                        const cvHigh = group.cvPercent != null && group.cvPercent > compareData.cvThresholdPercent;
                        return (
                          <tr key={group.key}>
                            <td><strong>{group.label}</strong></td>
                            <td>{group.n}</td>
                            <td>{group.meanDensityPerM2 != null ? group.meanDensityPerM2.toFixed(2) : '—'}</td>
                            <td>{group.sampleStdDev != null ? group.sampleStdDev.toFixed(2) : '—'}</td>
                            <td className={cvHigh ? 'density-cv-high' : undefined}>
                              {group.cvPercent != null ? group.cvPercent.toFixed(2) : '—'}
                              {cvHigh ? <span className="cell-sub">高于阈值 {compareData.cvThresholdPercent}%</span> : null}
                            </td>
                            <td>{group.minDensityPerM2 != null ? group.minDensityPerM2.toFixed(2) : '—'}</td>
                            <td>{group.maxDensityPerM2 != null ? group.maxDensityPerM2.toFixed(2) : '—'}</td>
                            <td>{hasDemo ? <Badge tone="info">含示例</Badge> : '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>

              <Card
                title="3. 穗密度分布图"
                className="section-card"
                extra={<span className="card-extra-strong">每组散点 + 均值线 · 原生 SVG</span>}
              >
                <DistributionChart data={compareData} svgRef={distSvgRef} />
              </Card>

              <Card
                title="4. 穗密度趋势图（按日均值）"
                className="section-card"
                extra={<span className="card-extra-strong">多分组折线 · 原生 SVG</span>}
              >
                {compareData.trend.some((item) => item.points.length > 0) ? (
                  <TrendChart data={compareData} svgRef={trendSvgRef} />
                ) : (
                  <p className="state-panel" role="status">当前筛选下没有可用于趋势图的按日均值记录。</p>
                )}
              </Card>

              {compareData.notes.length > 0 ? (
                <Card title="口径与统计说明" className="section-card">
                  <ul className="density-notes">
                    {compareData.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </Card>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
