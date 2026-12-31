import { useCallback, useEffect, useMemo, useState } from 'react';

import { useAuth } from '../components/AuthProvider';
import PlotForm from '../components/PlotForm';
import SamplePointManager from '../components/SamplePointManager';
import { Badge, Card, PageHeader } from '../components/ui';
import { ApiError, createPlot, deletePlot, fetchPlots, fetchVarieties, updatePlot } from '../lib/api';
import type { PlotPayload, PlotRecord, VarietyRecord } from '../lib/api';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string; statusCode?: number }
  | { status: 'ready'; varieties: VarietyRecord[]; plots: PlotRecord[] };

type FormTarget = PlotRecord | 'new' | null;

function formatDate(value: string | null): string {
  if (!value) return '—';
  return value.slice(0, 10);
}

function describeError(error: unknown): { message: string; statusCode?: number } {
  if (error instanceof ApiError) return { message: error.message, statusCode: error.status };
  return { message: error instanceof Error ? error.message : '未知错误' };
}

export default function PlotsPage() {
  const { user } = useAuth();
  const showOwnerColumn = user?.role !== 'FARMER';
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [search, setSearch] = useState('');
  const [varietyFilter, setVarietyFilter] = useState('');
  const [formTarget, setFormTarget] = useState<FormTarget>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedPlotId, setSelectedPlotId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const [varieties, plots] = await Promise.all([fetchVarieties(), fetchPlots()]);
      setState({ status: 'ready', varieties, plots });
    } catch (error) {
      const { message, statusCode } = describeError(error);
      setState({ status: 'error', message, statusCode });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const ready = state.status === 'ready' ? state : null;
  const filteredPlots = useMemo(() => {
    if (!ready) return [];
    const keyword = search.trim().toLowerCase();
    return ready.plots.filter((plot) => {
      if (varietyFilter === 'none' && plot.varietyId != null) return false;
      if (varietyFilter && varietyFilter !== 'none' && String(plot.varietyId ?? '') !== varietyFilter) {
        return false;
      }
      if (!keyword) return true;
      const haystack = [plot.code, plot.name, plot.location ?? '', plot.variety?.name ?? '', plot.owner?.username ?? '']
        .join(' ')
        .toLowerCase();
      return haystack.includes(keyword);
    });
  }, [ready, search, varietyFilter]);

  const summary = useMemo(() => {
    if (!ready) return null;
    const totalArea = ready.plots.reduce((sum, plot) => sum + plot.areaMu, 0);
    const usedVarieties = new Set(ready.plots.map((plot) => plot.varietyId).filter((id) => id != null)).size;
    return { count: ready.plots.length, totalArea, usedVarieties, varietyCount: ready.varieties.length };
  }, [ready]);

  const openCreate = () => {
    setFormError(null);
    setFormTarget('new');
  };

  const openEdit = (plot: PlotRecord) => {
    setFormError(null);
    setFormTarget(plot);
  };

  const closeForm = () => {
    setFormTarget(null);
    setFormError(null);
  };

  const handleSubmit = async (payload: PlotPayload) => {
    setSubmitting(true);
    setFormError(null);
    try {
      if (formTarget === 'new') {
        await createPlot(payload);
      } else if (formTarget) {
        await updatePlot(formTarget.id, payload);
      }
      setFormTarget(null);
      setActionError(null);
      await load();
    } catch (error) {
      const { message, statusCode } = describeError(error);
      if (error instanceof ApiError && statusCode === 409) {
        setFormError('保存失败：当前账号下已存在相同的地块编号（409），请更换编号。');
      } else {
        setFormError(`保存失败：${message}${statusCode ? `（HTTP ${statusCode}）` : ''}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (plot: PlotRecord) => {
    if (!window.confirm(`确认删除地块「${plot.code} · ${plot.name}」？该操作不可撤销。`)) return;
    setActionError(null);
    try {
      await deletePlot(plot.id);
      if (formTarget !== null && formTarget !== 'new' && formTarget.id === plot.id) setFormTarget(null);
      if (selectedPlotId === plot.id) setSelectedPlotId(null);
      await load();
    } catch (error) {
      const { message, statusCode } = describeError(error);
      setActionError(`删除失败：${message}${statusCode ? `（HTTP ${statusCode}）` : ''}`);
    }
  };

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="修订版 M1/M4 · 地块与样点建档"
        title="地块与样点管理"
        lead="登记地块编号、面积、位置、品种与播期，并在同一田块下维护多个采样点（样点）。地块编号在同一账号内唯一；样点编号在同一地块内唯一。所有业务接口均需登录：农户仅能查看和维护本人地块，农技人员可查看全部地块，管理员可管理全部地块。样点用于样点代表性检查与穗密度对比；示例田块带有“示例数据”标记，不代表真实田间采集。"
        badge={<Badge tone="done">已联调 · 地块与样点</Badge>}
      />

      {state.status === 'loading' ? (
        <Card>
          <p className="state-panel" role="status" aria-live="polite">
            正在请求 /api/varieties 与 /api/plots…
          </p>
        </Card>
      ) : null}

      {state.status === 'error' ? (
        <Card title="请求失败：未加载到真实数据">
          <p className="error-text" role="alert">
            {state.message}
            {state.statusCode ? `（HTTP ${state.statusCode}）` : ''}
          </p>
          <p className="muted">
            页面没有展示任何示例或伪造地块。请按顺序检查服务端环境：
          </p>
          <ul className="check-list">
            <li>
              <code>server/.env</code> 是否已按 <code>.env.example</code> 配置 <code>DATABASE_URL</code>（当前仓库内该文件不存在时，Prisma 会报 Environment variable not found: DATABASE_URL 并返回 500）；
            </li>
            <li>MySQL 8 是否已启动，并执行过 <code>npx prisma migrate dev</code> 建表；</li>
            <li>是否执行过 <code>npm run seed</code> 写入 13 个品种参数；</li>
            <li>服务端是否已在 3000 端口启动（<code>cd server &amp;&amp; npm run dev</code>）。</li>
          </ul>
          <div className="form-actions">
            <button className="button" type="button" onClick={() => void load()}>
              重试
            </button>
          </div>
        </Card>
      ) : null}

      {ready && summary ? (
        <>
          <div className="stats-row">
            <div className="stat-tile">
              <span className="stat-tile-label">地块总数</span>
              <strong>{summary.count}</strong>
              <small>来自 GET /api/plots</small>
            </div>
            <div className="stat-tile">
              <span className="stat-tile-label">面积合计</span>
              <strong>{summary.totalArea.toFixed(2)} 亩</strong>
              <small>按已登记地块面积求和</small>
            </div>
            <div className="stat-tile">
              <span className="stat-tile-label">已用品种</span>
              <strong>
                {summary.usedVarieties} / {summary.varietyCount}
              </strong>
              <small>品种字典来自 GET /api/varieties</small>
            </div>
          </div>

          <Card className="section-card">
            <div className="toolbar">
              <label className="field toolbar-search">
                <span>搜索地块</span>
                <input
                  type="search"
                  value={search}
                  placeholder="按编号、名称、位置或品种搜索"
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <label className="field toolbar-filter">
                <span>按品种筛选</span>
                <select value={varietyFilter} onChange={(e) => setVarietyFilter(e.target.value)}>
                  <option value="">全部品种</option>
                  <option value="none">未指定品种</option>
                  {ready.varieties.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="toolbar-actions">
                <button className="button" type="button" onClick={openCreate}>
                  新建地块
                </button>
              </div>
            </div>

            {actionError ? (
              <p className="error-text" role="alert">
                {actionError}
              </p>
            ) : null}

            {ready.plots.length === 0 ? (
              <div className="state-panel state-panel-empty">
                <p>数据库里还没有地块记录（GET /api/plots 返回空数组）。</p>
                <p className="muted">点击“新建地块”写入第一条记录；未写入前不展示示例数据。</p>
              </div>
            ) : filteredPlots.length === 0 ? (
              <div className="state-panel state-panel-empty">
                <p>没有符合当前搜索 / 筛选条件的地块。</p>
                <p className="muted">
                  共 {ready.plots.length} 条记录，可清空搜索词或把品种筛选改为“全部品种”。
                </p>
              </div>
            ) : (
              <div className="table-wrap plots-table-wrap">
                <table className="status-table plots-table">
                  <thead>
                    <tr>
                      <th>地块编号</th>
                      {showOwnerColumn ? <th>所属账号</th> : null}
                      <th>名称</th>
                      <th>面积（亩）</th>
                      <th>位置</th>
                      <th>品种</th>
                      <th>播期</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPlots.map((plot) => (
                      <tr key={plot.id}>
                        <td>
                          {plot.code}
                          {plot.isDemo ? <Badge tone="info" className="cell-badge">示例</Badge> : null}
                        </td>
                        {showOwnerColumn ? <td>{plot.owner?.username ?? '—'}</td> : null}
                        <td>{plot.name}</td>
                        <td>{plot.areaMu}</td>
                        <td>{plot.location || '—'}</td>
                        <td>
                          {plot.variety ? (
                            <>
                              {plot.variety.name}
                              {plot.variety.approvalNo ? (
                                <small className="cell-sub">{plot.variety.approvalNo}</small>
                              ) : null}
                            </>
                          ) : (
                            '未指定'
                          )}
                        </td>
                        <td>{formatDate(plot.sowingDate)}</td>
                        <td>
                          <div className="row-actions">
                            <button className="link-button" type="button" onClick={() => setSelectedPlotId(plot.id)}>
                              样点
                            </button>
                            <button className="link-button" type="button" onClick={() => openEdit(plot)}>
                              编辑
                            </button>
                            <button
                              className="link-button link-button-danger"
                              type="button"
                              onClick={() => void handleDelete(plot)}
                            >
                              删除
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {ready.plots.length > 0 ? (
              <p className="muted table-footnote">
                显示 {filteredPlots.length} / {ready.plots.length} 条；数据来自 GET /api/plots（含 variety 关联）。点击行内“样点”可管理该地块的采样点。
              </p>
            ) : null}
          </Card>

          {selectedPlotId != null && ready.plots.some((plot) => plot.id === selectedPlotId) ? (
            (() => {
              const selectedPlot = ready.plots.find((plot) => plot.id === selectedPlotId)!;
              const canWrite = user?.role === 'ADMIN' || selectedPlot.ownerId === user?.id;
              return (
                <SamplePointManager
                  key={selectedPlot.id}
                  plot={selectedPlot}
                  canWrite={canWrite}
                  onClose={() => setSelectedPlotId(null)}
                />
              );
            })()
          ) : null}

          {formTarget !== null ? (
            <div className="section-card">
              <PlotForm
                key={formTarget === 'new' ? 'new' : formTarget.id}
                varieties={ready.varieties}
                editing={formTarget === 'new' ? null : formTarget}
                submitting={submitting}
                serverError={formError}
                onCancel={closeForm}
                onSubmit={(payload) => void handleSubmit(payload)}
              />
            </div>
          ) : null}

          <Card
            title="品种参数"
            className="section-card"
            extra={<Badge tone="info">GET /api/varieties · {ready.varieties.length} 个</Badge>}
          >
            <div className="table-wrap plots-table-wrap">
              <table className="status-table compact plots-table">
                <thead>
                  <tr>
                    <th>品种</th>
                    <th>审定编号</th>
                    <th>亩穗数（万穗/亩）</th>
                    <th>穗粒数（粒）</th>
                    <th>千粒重（g）</th>
                    <th>来源</th>
                  </tr>
                </thead>
                <tbody>
                  {ready.varieties.map((v) => (
                    <tr key={v.id}>
                      <td>{v.name}</td>
                      <td>{v.approvalNo ?? '—'}</td>
                      <td>{v.spikesPerMuWan ?? '—'}</td>
                      <td>{v.grainsPerSpike}</td>
                      <td>{v.thousandGrainWeightG}</td>
                      <td>{v.source ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">
              来源：服务端 <code>varieties</code> 表（seed 脚本写入 <code>server/prisma/seed/varieties.json</code>）；容差默认穗粒数 ±15%、千粒重 ±10%。
            </p>
          </Card>
        </>
      ) : null}
    </section>
  );
}
