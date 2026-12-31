import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { Badge, Card, PageHeader } from '../components/ui';
import { ApiError, fetchPlotTrend, fetchPlots } from '../lib/api';
import type { PlotRecord, PlotTrendResponse, TrendPoint } from '../lib/api';
import { growthStageLabel } from '../lib/growthStage';
import {
  TREND_COLOR,
  buildTrendCsv,
  buildTrendSvg,
  downloadTextFile,
  trendExportFilename,
} from '../lib/trendExport';

type PlotsState =
  | { status: 'loading' }
  | { status: 'ready'; plots: PlotRecord[] }
  | { status: 'error'; message: string };

type TrendState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: PlotTrendResponse };

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * 原生 SVG 趋势图：横轴为同一地块各期麦穗检测记录（按有效日期升序），纵轴为穗密度（穗/m²）。
 * 仅 SPIKE 单一指标；修正后计数优先，除以覆盖面积 S。
 */
function TrendChart({ points, svgRef }: { points: TrendPoint[]; svgRef: RefObject<SVGSVGElement> }) {
  const W = 680;
  const H = 280;
  const padL = 58;
  const padR = 26;
  const padT = 34;
  const padB = 62;

  const plottable = points.filter((p): p is TrendPoint & { perM2: number } => p.perM2 != null);
  if (plottable.length === 0) {
    return (
      <p className="state-panel" role="status">
        各期记录缺少面积标定或计数，无法计算每平方米穗数，暂不绘制趋势图。
      </p>
    );
  }

  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const values = plottable.map((p) => p.perM2);
  const maxV = Math.max(...values);
  const minV = Math.min(...values);
  const span = maxV - minV || Math.max(1, maxV * 0.2);
  const yMax = maxV + span * 0.22;
  const yMin = Math.max(0, minV - span * 0.22);
  const xOf = (i: number) => (plottable.length === 1 ? padL + innerW / 2 : padL + (i / (plottable.length - 1)) * innerW);
  const yOf = (v: number) => padT + innerH - ((v - yMin) / (yMax - yMin)) * innerH;
  const tickCount = 4;
  const ticks = Array.from({ length: tickCount }, (_, k) => yMin + ((yMax - yMin) * k) / (tickCount - 1));
  const linePoints = plottable.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.perM2).toFixed(1)}`).join(' ');

  const summary = plottable
    .map((p) => `${formatDate(p.effectiveDate)} ${p.label} ${p.perM2.toFixed(2)} 穗/m²`)
    .join('；');

  return (
    <div className="trend-chart-wrap">
      <svg
        ref={svgRef}
        className="trend-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`多期穗密度趋势图：${summary}`}
      >
        <text x={padL} y={18} className="trend-axis-title">
          穗密度（穗/m²）
        </text>
        {ticks.map((tick, k) => {
          const y = yOf(tick);
          return (
            <g key={k}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} className="trend-grid-line" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="trend-tick-label">
                {tick >= 100 ? tick.toFixed(0) : tick.toFixed(1)}
              </text>
            </g>
          );
        })}
        <line x1={padL} y1={padT + innerH} x2={W - padR} y2={padT + innerH} className="trend-axis-line" />
        <line x1={padL} y1={padT} x2={padL} y2={padT + innerH} className="trend-axis-line" />

        {plottable.length > 1 ? (
          <polyline className="trend-route-line" points={linePoints} />
        ) : null}

        {plottable.map((p, i) => {
          const x = xOf(i);
          const y = yOf(p.perM2);
          const anchor = plottable.length > 1 && i === 0 ? 'start' : plottable.length > 1 && i === plottable.length - 1 ? 'end' : 'middle';
          const labelX = anchor === 'end' ? x + 4 : anchor === 'start' ? x - 4 : x;
          return (
            <g key={p.captureId}>
              <circle cx={x} cy={y} r="6" fill={TREND_COLOR} stroke="#ffffff" strokeWidth="2" />
              <text x={labelX} y={y - 12} textAnchor={anchor} className="trend-value-label">
                {p.perM2.toFixed(1)}
              </text>
              <text x={labelX} y={padT + innerH + 20} textAnchor={anchor} className="trend-x-label">
                {p.label}
              </text>
              <text x={labelX} y={padT + innerH + 38} textAnchor={anchor} className="trend-tick-label">
                {formatShortDate(p.effectiveDate)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="trend-legend">
        <span>
          <i className="trend-dot" style={{ background: TREND_COLOR }} /> 麦穗密度（穗/m²，仅 SPIKE）
        </span>
      </div>
    </div>
  );
}

function PeriodCard({ point }: { point: TrendPoint }) {
  return (
    <div className="period-card">
      <div className="period-head">
        <Badge tone={point.growthStage ? 'partial' : 'info'}>{point.label}</Badge>
        <time>{formatDate(point.effectiveDate)}</time>
        {point.isDemo ? <Badge tone="info">示例</Badge> : null}
      </div>
      <div className="period-metric">
        <strong>{point.perM2 != null ? point.perM2.toFixed(2) : '—'}</strong>
        <span>穗/m²</span>
      </div>
      <dl className="detail-list">
        <div>
          <dt>样点</dt>
          <dd>{point.samplePointCode ?? '未关联样点'}</dd>
        </div>
        <div>
          <dt>生育期</dt>
          <dd>{growthStageLabel(point.growthStage)}</dd>
        </div>
        <div>
          <dt>拍摄日期</dt>
          <dd>{point.shootingDate ? formatDate(point.shootingDate) : `未填（回退 ${formatDate(point.capturedAt)}）`}</dd>
        </div>
        <div>
          <dt>采用计数（修正后优先）</dt>
          <dd>{point.correctedCount != null ? `${point.correctedCount} 穗` : point.detectedCount != null ? `${point.detectedCount} 穗（未修正）` : '—'}</dd>
        </div>
        <div>
          <dt>模型原始计数</dt>
          <dd>{point.detectedCount != null ? `${point.detectedCount} 穗` : '—'}</dd>
        </div>
        <div>
          <dt>覆盖面积 S</dt>
          <dd>{point.coverageAreaM2 != null ? `${point.coverageAreaM2.toFixed(4)} m²` : '—'}</dd>
        </div>
        <div>
          <dt>密度来源</dt>
          <dd>{point.perM2Basis === 'COUNT_DIV_AREA' ? '采用计数 ÷ S' : '—'}</dd>
        </div>
        <div>
          <dt>模型版本</dt>
          <dd>{point.modelVersion ?? '—'}</dd>
        </div>
        <div>
          <dt>采集 ID</dt>
          <dd>#{point.captureId}</dd>
        </div>
      </dl>
    </div>
  );
}

export default function TrendPage() {
  const [plotsState, setPlotsState] = useState<PlotsState>({ status: 'loading' });
  const [plotsReload, setPlotsReload] = useState(0);
  const [plotId, setPlotId] = useState('');
  const [trendState, setTrendState] = useState<TrendState>({ status: 'idle' });
  const [trendReload, setTrendReload] = useState(0);
  const [exportNotice, setExportNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const chartRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    let cancelled = false;
    setPlotsState({ status: 'loading' });
    fetchPlots()
      .then((plots) => {
        if (cancelled) return;
        setPlotsState({ status: 'ready', plots });
        setPlotId((prev) => {
          if (prev && plots.some((p) => String(p.id) === prev)) return prev;
          return plots.length > 0 ? String(plots[0].id) : '';
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setPlotsState({
          status: 'error',
          message: error instanceof Error ? error.message : '无法加载地块列表',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [plotsReload]);

  useEffect(() => {
    if (!plotId) {
      setTrendState({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setTrendState({ status: 'loading' });
    setExportNotice(null);
    fetchPlotTrend(Number(plotId))
      .then((data) => {
        if (!cancelled) setTrendState({ status: 'ready', data });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message =
          error instanceof ApiError
            ? `${error.message}${error.status ? `（HTTP ${error.status}）` : ''}`
            : error instanceof Error
              ? error.message
              : '查询失败';
        setTrendState({ status: 'error', message });
      });
    return () => {
      cancelled = true;
    };
  }, [plotId, trendReload]);

  const points = trendState.status === 'ready' ? trendState.data.points : [];

  const headerBadge = (() => {
    if (plotsState.status === 'loading') return <Badge tone="pending">加载地块…</Badge>;
    if (plotsState.status === 'error') return <Badge tone="danger">地块接口不可用</Badge>;
    if (trendState.status === 'loading') return <Badge tone="partial">读取多期记录…</Badge>;
    if (trendState.status === 'error') return <Badge tone="danger">多期接口失败</Badge>;
    if (trendState.status === 'ready') return <Badge tone="done">已读取服务端记录</Badge>;
    return <Badge tone="pending">等待选择地块</Badge>;
  })();

  const exportData = trendState.status === 'ready' ? trendState.data : null;
  const exportPoints = exportData?.points ?? [];
  const canExportCsv = exportData !== null && exportPoints.length > 0;
  const canExportSvg = canExportCsv && exportPoints.some((p) => p.perM2 != null);

  const csvDisabledReason = !exportData
    ? '请先选择地块并等待多期记录加载完成'
    : exportPoints.length === 0
      ? '该地块暂无记录，无法导出'
      : '导出各期记录明细 CSV（UTF-8 带 BOM，可直接用 Excel 打开）';
  const svgDisabledReason = !canExportCsv
    ? csvDisabledReason
    : !canExportSvg
      ? '各期记录缺少面积标定或计数，无法绘制趋势图'
      : '导出当前趋势图为独立 SVG 文件（含图例、地块信息、导出时间与口径说明）';

  const handleExportCsv = () => {
    if (!exportData) return;
    try {
      const now = new Date();
      const filename = trendExportFilename(exportData, 'csv', now);
      downloadTextFile(filename, buildTrendCsv(exportData), 'text/csv;charset=utf-8');
      setExportNotice({
        tone: 'ok',
        text: `已导出 ${filename}：共 ${exportData.points.length} 期记录，UTF-8 带 BOM，可直接用 Excel 打开。`,
      });
    } catch (error: unknown) {
      setExportNotice({
        tone: 'error',
        text: `导出 CSV 失败：${error instanceof Error ? error.message : '未知错误'}`,
      });
    }
  };

  const handleExportSvg = () => {
    if (!exportData) return;
    const svgEl = chartRef.current;
    if (!svgEl) {
      setExportNotice({ tone: 'error', text: '趋势图尚未渲染完成，无法导出 SVG，请稍后重试。' });
      return;
    }
    try {
      const now = new Date();
      const filename = trendExportFilename(exportData, 'svg', now);
      downloadTextFile(filename, buildTrendSvg(svgEl, exportData, now), 'image/svg+xml;charset=utf-8');
      setExportNotice({
        tone: 'ok',
        text: `已导出 ${filename}：独立 SVG 文件，内嵌样式、图例、地块信息与口径说明，可用浏览器或矢量软件打开。`,
      });
    } catch (error: unknown) {
      setExportNotice({
        tone: 'error',
        text: `导出 SVG 失败：${error instanceof Error ? error.message : '未知错误'}`,
      });
    }
  };

  const exportActions = (
    <div className="trend-export-actions">
      <button
        className="button button-small"
        type="button"
        disabled={!canExportSvg}
        title={svgDisabledReason}
        onClick={handleExportSvg}
      >
        导出 SVG
      </button>
      <button
        className="button button-small button-ghost"
        type="button"
        disabled={!canExportCsv}
        title={csvDisabledReason}
        onClick={handleExportCsv}
      >
        导出 CSV
      </button>
    </div>
  );

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="修订版 M5 · 单地块多期趋势"
        title="多期穗密度趋势"
        lead="按单个地块聚合各期麦穗检测（SPIKE）记录，用原生 SVG 趋势图与分期卡片展示穗密度（穗/m²）随拍摄日期的变化。修订后本页已去掉苗期叶尖系列（C1 已降级），只保留 SPIKE；跨地块 / 品种 / 生育期的穗密度对比请到“穗密度对比”页。数据来自 GET /api/plots/:id/trend，无记录时显示空态，不生成示例趋势。"
        badge={headerBadge}
        actions={exportActions}
      />

      <Card
        title="1. 选择地块"
        extra={
          plotsState.status === 'ready' ? (
            <span className="card-extra-strong">共 {plotsState.plots.length} 个地块</span>
          ) : undefined
        }
      >
        {plotsState.status === 'loading' ? (
          <p className="state-panel" role="status">
            正在加载地块列表…
          </p>
        ) : null}

        {plotsState.status === 'error' ? (
          <div className="state-panel state-panel-error" role="alert">
            <p>无法加载地块列表：{plotsState.message}。多期趋势查询依赖 MySQL 中的地块、采集与检测记录，页面不会编造趋势数据。</p>
            <button className="button button-small" type="button" onClick={() => setPlotsReload((n) => n + 1)}>
              重试
            </button>
          </div>
        ) : null}

        {plotsState.status === 'ready' && plotsState.plots.length === 0 ? (
          <p className="state-panel" role="status">
            数据库中还没有地块记录。请先到“地块与样点管理”创建地块，再完成采集标定与检测记录保存。
          </p>
        ) : null}

        {plotsState.status === 'ready' && plotsState.plots.length > 0 ? (
          <div className="trend-controls">
            <label className="field">
              <span>地块</span>
              <select value={plotId} onChange={(e) => setPlotId(e.target.value)}>
                {plotsState.plots.map((plot) => (
                  <option key={plot.id} value={plot.id}>
                    {plot.code} · {plot.name}{plot.isDemo ? '（示例数据）' : ''}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="button button-small button-ghost"
              type="button"
              disabled={trendState.status === 'loading'}
              onClick={() => setTrendReload((n) => n + 1)}
            >
              刷新记录
            </button>
            {trendState.status === 'ready' ? (
              <span className="muted trend-plot-meta">
                面积 {trendState.data.plot.areaMu} 亩 · 品种 {trendState.data.plot.variety?.name ?? '未关联'}
                {trendState.data.plot.isDemo ? ' · 示例数据' : ''}
              </span>
            ) : null}
          </div>
        ) : null}
      </Card>

      {plotsState.status === 'ready' && plotsState.plots.length > 0 ? (
        <>
          <Card
            title="2. 多期穗密度趋势图"
            extra={<span className="card-extra-strong">原生 SVG · 仅 SPIKE · 按有效日期升序</span>}
          >
            {trendState.status === 'loading' || trendState.status === 'idle' ? (
              <p className="state-panel" role="status">
                正在读取该地块的多期记录…
              </p>
            ) : null}

            {trendState.status === 'error' ? (
              <div className="state-panel state-panel-error" role="alert">
                <p>多期记录查询失败：{trendState.message}</p>
                <button className="button button-small" type="button" onClick={() => setTrendReload((n) => n + 1)}>
                  重试
                </button>
              </div>
            ) : null}

            {trendState.status === 'ready' && points.length === 0 ? (
              <p className="state-panel" role="status">
                该地块暂无麦穗检测记录（SPIKE）。请先到“麦穗检测计数”页完成检测并保存到该地块；苗期叶尖计数（C1）已降级，不再纳入本趋势。
              </p>
            ) : null}

            {trendState.status === 'ready' && points.length > 0 ? (
              <>
                <TrendChart points={points} svgRef={chartRef} />
                {points.length === 1 ? (
                  <p className="block-hint">该地块目前仅 1 条麦穗检测记录，无法判断期际变化趋势，仅展示单期数值。</p>
                ) : null}
                <p className="muted trend-note">
                  穗密度（穗/m²）= 采用计数（人工修正后优先）÷ 画面覆盖面积 S；日期优先取拍摄日期 shootingDate，未填时回退记录创建时间 capturedAt。连线仅表示同一地块各期麦穗密度的变化。
                </p>
                {exportNotice ? (
                  <p
                    className={`trend-export-notice${exportNotice.tone === 'error' ? ' is-error' : ''}`}
                    role="status"
                  >
                    {exportNotice.text}
                  </p>
                ) : null}
              </>
            ) : null}
          </Card>

          {trendState.status === 'ready' && points.length > 0 ? (
            <Card
              title="3. 各期记录卡片"
              extra={<span className="card-extra-strong">{points.length} 期</span>}
            >
              <div className="period-grid">
                {points.map((point) => (
                  <PeriodCard key={point.captureId} point={point} />
                ))}
              </div>
            </Card>
          ) : null}
        </>
      ) : null}

      <Card title="口径与导出说明">
        <p className="muted">
          多期记录来自服务端按地块聚合的 captures（仅 type='SPIKE'，带 detection_results）；穗密度 = 采用计数 ÷ 画面覆盖面积 S，采用计数优先取人工修正 correctedCount，否则取模型 detectedCount。
          苗期叶尖（C1）与倒伏评估（E5）已降级，不列入修订后功能表，也不进入本页趋势。
        </p>
        <p className="muted">
          <strong>导出为纯前端本地生成，不修改数据库：</strong>“导出 SVG”把当前趋势图另存为可独立打开的矢量文件；“导出 CSV”按一期一行导出记录明细（UTF-8 带 BOM）。跨地块 / 品种 / 生育期的对比与导出请使用“穗密度对比”页。
        </p>
      </Card>
    </section>
  );
}
