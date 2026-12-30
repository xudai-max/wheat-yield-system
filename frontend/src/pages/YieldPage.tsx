import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Link } from 'react-router-dom';

import { Badge, Card, PageHeader } from '../components/ui';
import { createYieldEstimate, fetchPlotYieldEstimates, fetchPlots } from '../lib/api';
import type { PlotRecord, PlotYieldEstimatesResponse } from '../lib/api';
import { downloadTextFile, formatLocalDateTime } from '../lib/exportUtils';
import { VARIETIES } from '../lib/varieties';
import type { VarietySeed } from '../lib/varieties';
import { MU_TO_M2, estimateYield, formatNumber } from '../lib/yield';
import {
  buildCurrentYieldCsv,
  buildSavedYieldCsv,
  currentYieldFilename,
  savedYieldFilename,
} from '../lib/yieldExport';

interface FormState {
  varietyName: string; // '' 表示"示例：中位田块"
  spikesWan: string;
  grains: string;
  tgw: string;
  grainsTol: string;
  tgwTol: string;
}

// 默认示例改用中位田块口径（40 万穗/亩 × 33 粒 × 44 g ≈ 580.8 kg/亩），
// 不再用由全省平均 441 kg 反推的 30.6 万穗（见 wheat-data/毕设数据清单.md §6.6）
const SAMPLE_FORM = { spikesWan: '40', grains: '33', tgw: '44' };

const INITIAL_FORM: FormState = {
  varietyName: '',
  ...SAMPLE_FORM,
  grainsTol: '15',
  tgwTol: '10',
};

interface SensitivityRow {
  label: string;
  value: number;
  delta: number; // 相对基准的变化比例
}

type Computed =
  | {
      ok: true;
      base: number;
      low: number;
      high: number;
      spikesPerMu: number;
      sensitivity: SensitivityRow[];
      grainsTolPct: number;
      tgwTolPct: number;
    }
  | { ok: false; error: string };

type PlotsState =
  | { status: 'loading' }
  | { status: 'ready'; plots: PlotRecord[] }
  | { status: 'error'; message: string };

type EstimatesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: PlotYieldEstimatesResponse };

type Notice = { tone: 'ok' | 'error'; text: string };

const PARAMETER_SOURCE_MAX = 180;

function toNumber(value: string): number {
  return value.trim() === '' ? Number.NaN : Number(value);
}

function buildComputed(form: FormState): Computed {
  const spikesWan = toNumber(form.spikesWan);
  const grains = toNumber(form.grains);
  const tgw = toNumber(form.tgw);
  const grainsTolPct = toNumber(form.grainsTol);
  const tgwTolPct = toNumber(form.tgwTol);

  if ([spikesWan, grains, tgw, grainsTolPct, tgwTolPct].some((v) => Number.isNaN(v))) {
    return { ok: false, error: '请完整填写各项参数（数字）' };
  }
  if (grainsTolPct < 0 || grainsTolPct >= 100 || tgwTolPct < 0 || tgwTolPct >= 100) {
    return { ok: false, error: '容差范围应在 0% ~ 99% 之间' };
  }

  try {
    const spikesPerMu = spikesWan * 10_000;
    const grainsTolerance = grainsTolPct / 100;
    const tgwTolerance = tgwTolPct / 100;
    const result = estimateYield({
      spikesPerMu,
      grainsPerSpike: grains,
      thousandGrainWeightG: tgw,
      grainsTolerance,
      tgwTolerance,
    });

    const base = result.theoreticalYieldKgPerMu;
    const nominal = (g: number, t: number) => estimateYield({
      spikesPerMu,
      grainsPerSpike: g,
      thousandGrainWeightG: t,
      grainsTolerance: 0,
      tgwTolerance: 0,
    }).theoreticalYieldKgPerMu;

    // 敏感性分析（对应实验 E4）：对穗粒数与千粒重分别做单因素扰动
    const sensitivity: SensitivityRow[] = [
      { label: '基准', value: base, delta: 0 },
      { label: '千粒重 +10%', value: nominal(grains, tgw * 1.1), delta: 0 },
      { label: '千粒重 −10%', value: nominal(grains, tgw * 0.9), delta: 0 },
      { label: '穗粒数 +15%', value: nominal(grains * 1.15, tgw), delta: 0 },
      { label: '穗粒数 −15%', value: nominal(grains * 0.85, tgw), delta: 0 },
    ].map((row) => ({ ...row, delta: base > 0 ? row.value / base - 1 : 0 }));

    return {
      ok: true,
      base,
      low: result.yieldLowKgPerMu,
      high: result.yieldHighKgPerMu,
      spikesPerMu,
      sensitivity,
      grainsTolPct,
      tgwTolPct,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '参数有误' };
  }
}

/** 生成落库参数来源快照文本（≤180 字符，匹配服务端 VARCHAR(191)）。 */
function buildParameterSource(
  form: FormState,
  selectedVariety: VarietySeed | undefined,
  computed: Extract<Computed, { ok: true }>,
  manualOverride: boolean,
): string {
  const adjust = manualOverride ? '，穗粒数/千粒重已手动调整' : '';
  const varietyPart = selectedVariety
    ? `品种：${selectedVariety.name}（审定公告口径${adjust}）`
    : `品种：示例中位田块（未绑定品种，仅演示${adjust}）`;
  const text = `${varietyPart}；容差：穗粒数±${computed.grainsTolPct}%、千粒重±${computed.tgwTolPct}%；亩穗数：用户输入 ${form.spikesWan.trim()} 万穗/亩；口径：理论估算值，非实测产量`;
  return text.length > PARAMETER_SOURCE_MAX ? `${text.slice(0, PARAMETER_SOURCE_MAX - 1)}…` : text;
}

export default function YieldPage() {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const computed = useMemo(() => buildComputed(form), [form]);
  const selectedVariety: VarietySeed | undefined = VARIETIES.find((v) => v.name === form.varietyName);

  const [plotsState, setPlotsState] = useState<PlotsState>({ status: 'loading' });
  const [selectedPlotId, setSelectedPlotId] = useState('');
  const [estimatesState, setEstimatesState] = useState<EstimatesState>({ status: 'idle' });
  const [estimatesReload, setEstimatesReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<Notice | null>(null);
  const [savedExportNotice, setSavedExportNotice] = useState<Notice | null>(null);
  const [currentExportNotice, setCurrentExportNotice] = useState<Notice | null>(null);

  const manualOverride = computed.ok
    ? selectedVariety
      ? toNumber(form.grains) !== selectedVariety.grainsPerSpike ||
        toNumber(form.tgw) !== selectedVariety.thousandGrainWeightG
      : toNumber(form.grains) !== 33 || toNumber(form.tgw) !== 44
    : false;

  useEffect(() => {
    let cancelled = false;
    fetchPlots()
      .then((plots) => {
        if (cancelled) return;
        setPlotsState({ status: 'ready', plots });
        setSelectedPlotId((prev) =>
          prev && plots.some((plot) => String(plot.id) === prev) ? prev : plots.length > 0 ? String(plots[0].id) : '',
        );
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
  }, []);

  useEffect(() => {
    if (!selectedPlotId) {
      setEstimatesState({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setEstimatesState({ status: 'loading' });
    fetchPlotYieldEstimates(Number(selectedPlotId))
      .then((data) => {
        if (!cancelled) setEstimatesState({ status: 'ready', data });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setEstimatesState({
            status: 'error',
            message: error instanceof Error ? error.message : '无法加载估产记录',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPlotId, estimatesReload]);

  useEffect(() => {
    setCurrentExportNotice(null);
  }, [form]);

  const update = (key: keyof FormState) => (event: ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({ ...prev, [key]: event.target.value }));
  };

  // 选择品种时只预填穗粒数、千粒重（审定公告口径）；亩穗数由标定 + 计数得到，保持用户当前值
  const handleVarietyChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const name = event.target.value;
    if (name === '') {
      setForm((prev) => ({ ...prev, varietyName: '', ...SAMPLE_FORM }));
      return;
    }
    const variety = VARIETIES.find((v) => v.name === name);
    if (!variety) return;
    setForm((prev) => ({
      ...prev,
      varietyName: name,
      grains: String(variety.grainsPerSpike),
      tgw: String(variety.thousandGrainWeightG),
    }));
  };

  const handlePlotChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setSelectedPlotId(event.target.value);
    setSaveNotice(null);
    setSavedExportNotice(null);
  };

  // A-3：导出当前计算器结果（不落库，仅保存一份可复核的估产快照）
  const handleCurrentExport = () => {
    if (!computed.ok) return;
    try {
      const now = new Date();
      const filename = currentYieldFilename(form.varietyName || null, now);
      const csv = buildCurrentYieldCsv({
        generatedAt: now,
        varietyName: form.varietyName || null,
        varietySource: selectedVariety?.source ?? null,
        spikesWan: toNumber(form.spikesWan),
        spikesPerM2: computed.spikesPerMu / MU_TO_M2,
        spikesPerMu: computed.spikesPerMu,
        grainsPerSpike: toNumber(form.grains),
        thousandGrainWeightG: toNumber(form.tgw),
        grainsTolPct: computed.grainsTolPct,
        tgwTolPct: computed.tgwTolPct,
        base: computed.base,
        low: computed.low,
        high: computed.high,
        manualOverride,
        sensitivity: computed.sensitivity,
      });
      downloadTextFile(filename, csv, 'text/csv;charset=utf-8');
      setCurrentExportNotice({
        tone: 'ok',
        text: `已导出 ${filename}：当前理论亩产 ${formatNumber(computed.base, 2)} kg/亩（含参数快照与敏感性分析，UTF-8 带 BOM，可直接用 Excel 打开）。`,
      });
    } catch (error) {
      setCurrentExportNotice({
        tone: 'error',
        text: `导出失败：${error instanceof Error ? error.message : '未知错误'}`,
      });
    }
  };

  // A-3：保存估产记录到所选地块（服务端复算并写入参数快照）
  const handleSaveEstimate = async () => {
    if (!computed.ok || !selectedPlotId || saving) return;
    setSaving(true);
    setSaveNotice(null);
    try {
      const { record } = await createYieldEstimate(Number(selectedPlotId), {
        spikesPerMu: computed.spikesPerMu,
        grainsPerSpike: toNumber(form.grains),
        thousandGrainWeightG: toNumber(form.tgw),
        grainsTolerance: computed.grainsTolPct / 100,
        tgwTolerance: computed.tgwTolPct / 100,
        parameterSource: buildParameterSource(form, selectedVariety, computed, manualOverride),
      });
      setSaveNotice({
        tone: 'ok',
        text: `已保存为估产记录 #${record.id}（服务端复算：理论亩产 ${formatNumber(record.yieldKgPerMu, 2)} kg/亩，区间 [${formatNumber(record.yieldLowKgPerMu, 2)}, ${formatNumber(record.yieldHighKgPerMu, 2)}]）。`,
      });
      setEstimatesReload((v) => v + 1);
    } catch (error) {
      setSaveNotice({
        tone: 'error',
        text: `保存失败：${error instanceof Error ? error.message : '未知错误'}`,
      });
    } finally {
      setSaving(false);
    }
  };

  // A-3：按地块导出已保存估产记录明细 CSV（纯前端本地生成，不修改数据库）
  const handleSavedExport = () => {
    if (estimatesState.status !== 'ready' || estimatesState.data.records.length === 0) return;
    try {
      const now = new Date();
      const filename = savedYieldFilename(estimatesState.data, now);
      const csv = buildSavedYieldCsv(estimatesState.data);
      downloadTextFile(filename, csv, 'text/csv;charset=utf-8');
      setSavedExportNotice({
        tone: 'ok',
        text: `已导出 ${filename}：共 ${estimatesState.data.records.length} 条估产记录（UTF-8 带 BOM，可直接用 Excel 打开）。`,
      });
    } catch (error) {
      setSavedExportNotice({
        tone: 'error',
        text: `导出失败：${error instanceof Error ? error.message : '未知错误'}`,
      });
    }
  };

  // 区间刻度条：理论值在 [下界, 上界] 中的相对位置（0%~100%）
  const rangePositionPct =
    computed.ok && computed.high > computed.low
      ? Math.min(100, Math.max(0, ((computed.base - computed.low) / (computed.high - computed.low)) * 100))
      : 50;

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="M4 · 阶段四"
        title="亩穗数与产量估算"
        lead="由亩穗数结合品种参数（穗粒数、千粒重）按三要素公式估算理论亩产，并给出误差区间与敏感性说明。"
        badge={
          <div className="header-badges">
            <Badge tone="danger">理论估算值，非实测产量</Badge>
            <Badge tone="done">计算器已可用</Badge>
          </div>
        }
      />

      <div className="yield-grid">
        <Card title="输入参数">
          <div className="form-grid">
            <label className="field">
              <span>品种（预填审定参数）</span>
              <select value={form.varietyName} onChange={handleVarietyChange}>
                <option value="">示例：中位田块（40 万穗 × 33 粒 × 44 g）</option>
                {VARIETIES.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name}
                  </option>
                ))}
              </select>
              <small>选择品种后自动填入穗粒数与千粒重（审定公告口径），仍可手动改；亩穗数不随之改动</small>
            </label>
            <label className="field">
              <span>亩穗数（万穗 / 亩）</span>
              <input
                type="number"
                min="0"
                step="0.1"
                value={form.spikesWan}
                onChange={update('spikesWan')}
              />
              <small>由标定 + 计数得到：每平方米穗数 × 666.7 ÷ 10000</small>
            </label>
            <label className="field">
              <span>穗粒数（粒 / 穗）</span>
              <input type="number" min="1" step="1" value={form.grains} onChange={update('grains')} />
              <small>按品种查表，选品种后自动填入，可改；示例值 33 粒</small>
            </label>
            <label className="field">
              <span>千粒重（克）</span>
              <input type="number" min="1" step="0.1" value={form.tgw} onChange={update('tgw')} />
              <small>可录入实测值覆盖默认值；示例值 44 g</small>
            </label>
            <label className="field">
              <span>穗粒数容差（± %）</span>
              <input
                type="number"
                min="0"
                max="99"
                step="1"
                value={form.grainsTol}
                onChange={update('grainsTol')}
              />
              <small>穗粒数取品种均值的波动范围，默认 15%</small>
            </label>
            <label className="field">
              <span>千粒重容差（± %）</span>
              <input
                type="number"
                min="0"
                max="99"
                step="1"
                value={form.tgwTol}
                onChange={update('tgwTol')}
              />
              <small>千粒重取年均值的波动范围，默认 10%</small>
            </label>
          </div>
          <p className="variety-source">
            {selectedVariety
              ? `当前按 ${selectedVariety.name} 的审定公告口径填参，亩穗数保持你输入的值（示例默认 40 万穗/亩）。详细参数来源见下方“参数来源”卡片。`
              : '当前为示例参数（中位田块 40 万穗/亩 × 33 粒 × 44 g，理论亩产约 580.80 kg/亩），仅作演示，不代表任何田块实测值；可在上方选择品种改用审定公告参数。'}
          </p>
        </Card>

        <Card title="估算结果" className="result-card">
          <p className="result-flag">理论估算值，非实测产量</p>
          {!computed.ok ? (
            <p className="error-text" role="alert">
              {computed.error}
            </p>
          ) : (
            <>
              <p className="result-label">理论亩产（估算值）</p>
              <p className="result-value">
                {formatNumber(computed.base, 2)}
                <span className="result-unit">kg / 亩</span>
              </p>
              <dl className="stat-row">
                <div>
                  <dt>亩穗数</dt>
                  <dd>{formatNumber(computed.spikesPerMu, 0)} 穗/亩</dd>
                </div>
                <div>
                  <dt>区间下界</dt>
                  <dd>{formatNumber(computed.low, 2)} kg/亩</dd>
                </div>
                <div>
                  <dt>区间上界</dt>
                  <dd>{formatNumber(computed.high, 2)} kg/亩</dd>
                </div>
              </dl>

              <div className="range-block">
                <div className="range-head">
                  <span>理论亩产区间刻度</span>
                  <span>
                    [{formatNumber(computed.low, 2)}, {formatNumber(computed.high, 2)}] kg/亩
                  </span>
                </div>
                <div
                  className="range-track"
                  role="img"
                  aria-label={`理论亩产区间 ${formatNumber(computed.low, 2)} 到 ${formatNumber(
                    computed.high,
                    2,
                  )} kg/亩，理论值 ${formatNumber(computed.base, 2)} 位于区间 ${formatNumber(
                    rangePositionPct,
                    0,
                  )}% 位置`}
                >
                  <span className="range-fill" style={{ width: `${rangePositionPct}%` }} />
                  <span className="range-marker" style={{ left: `${rangePositionPct}%` }}>
                    <span className="range-marker-value">{formatNumber(computed.base, 2)}</span>
                  </span>
                </div>
                <div className="range-ticks">
                  <span>
                    下界 {formatNumber(computed.low, 2)}
                    <small>−{formatNumber((1 - computed.low / computed.base) * 100, 1)}%</small>
                  </span>
                  <span className="range-position">
                    理论值位于区间 {formatNumber(rangePositionPct, 0)}%
                  </span>
                  <span>
                    上界 {formatNumber(computed.high, 2)}
                    <small>+{formatNumber((computed.high / computed.base - 1) * 100, 1)}%</small>
                  </span>
                </div>
              </div>
            </>
          )}
          <p className="disclaimer">
            ⚠ 口径提示：本结果为“由穗数推算的理论值”，不等同实测产量；穗粒数与千粒重取自品种审定/简介资料，田间实测后应口径覆盖。
          </p>
          <div className="form-actions">
            <button
              className="button button-small"
              type="button"
              disabled={!computed.ok}
              onClick={handleCurrentExport}
            >
              导出当前结果 CSV
            </button>
          </div>
          {currentExportNotice ? (
            <p
              className={`trend-export-notice${currentExportNotice.tone === 'error' ? ' is-error' : ''}`}
              role="status"
              aria-live="polite"
            >
              {currentExportNotice.text}
            </p>
          ) : null}
        </Card>
      </div>

      {computed.ok && (
        <>
          <div className="two-col">
            <Card
              title="参数来源"
              extra={
                selectedVariety ? (
                  <Badge tone="info">审定公告口径</Badge>
                ) : (
                  <Badge tone="partial">示例参数 · 未绑定品种</Badge>
                )
              }
            >
              <dl className="source-grid">
                <div className="source-item">
                  <dt>品种 / 审定编号</dt>
                  <dd>
                    {selectedVariety ? (
                      <>
                        {selectedVariety.name}
                        <small>{selectedVariety.approvalNo ?? '审定编号待核 / 公告未列'}</small>
                      </>
                    ) : (
                      <>
                        示例：中位田块
                        <small>未绑定具体品种</small>
                      </>
                    )}
                  </dd>
                </div>
                <div className="source-item">
                  <dt>亩穗数</dt>
                  <dd>
                    {formatNumber(computed.spikesPerMu, 0)} 穗/亩
                    <small>
                      当前输入 {form.spikesWan} 万穗/亩
                      {selectedVariety?.spikesPerMuWan != null
                        ? `；审定参考 ${selectedVariety.spikesPerMuWan} 万穗/亩`
                        : '；示例值，非实测'}
                    </small>
                  </dd>
                </div>
                <div className="source-item">
                  <dt>穗粒数</dt>
                  <dd>
                    {form.grains} 粒/穗
                    <small>
                      {selectedVariety
                        ? selectedVariety.grainsPerSpike !== Number(form.grains)
                          ? `已手动修改；审定代表值 ${selectedVariety.grainsPerSpike} 粒/穗`
                          : `品种审定代表值 ${selectedVariety.grainsPerSpike} 粒/穗`
                        : '示例值 33 粒/穗'}
                    </small>
                  </dd>
                </div>
                <div className="source-item">
                  <dt>千粒重</dt>
                  <dd>
                    {form.tgw} g
                    <small>
                      {selectedVariety
                        ? selectedVariety.thousandGrainWeightG !== Number(form.tgw)
                          ? `已手动修改；审定代表值 ${selectedVariety.thousandGrainWeightG} g`
                          : `品种审定代表值 ${selectedVariety.thousandGrainWeightG} g`
                        : '示例值 44 g'}
                    </small>
                  </dd>
                </div>
                <div className="source-item source-item-wide">
                  <dt>来源</dt>
                  <dd>
                    {selectedVariety ? (
                      <>
                        {selectedVariety.source}
                        {selectedVariety.sourceUrl ? (
                          <small>
                            <a href={selectedVariety.sourceUrl} target="_blank" rel="noreferrer">
                              {selectedVariety.sourceUrl}
                            </a>
                          </small>
                        ) : null}
                        {selectedVariety.theoreticalYieldKgPerMu != null ? (
                          <small>
                            审定公告理论亩产 {formatNumber(selectedVariety.theoreticalYieldKgPerMu, 1)} kg/亩（区试 /
                            高水肥口径，不代替本页计算）
                          </small>
                        ) : null}
                        {selectedVariety.note ? <small>备注：{selectedVariety.note}</small> : null}
                      </>
                    ) : (
                      <>
                        示例参数（中位田块口径），仅作演示，不代表任何田块实测值，也不对应审定公告。
                      </>
                    )}
                  </dd>
                </div>
              </dl>
            </Card>

            <Card title="误差区间怎么来">
              <p className="muted">
                按穗粒数 ±{computed.grainsTolPct}%、千粒重 ±{computed.tgwTolPct}% 同时取下界 / 上界做保守传播：
              </p>
              <p className="formula">
                下界 = 亩产 × (1 − {computed.grainsTolPct}%) × (1 − {computed.tgwTolPct}%)
                <br />
                上界 = 亩产 × (1 + {computed.grainsTolPct}%) × (1 + {computed.tgwTolPct}%)
              </p>
              <p className="muted">
                参数来源：穗粒数与千粒重为品种查表值，可在品种参数中按实测值覆盖；同时计算下界与上界得到保守区间。
                {selectedVariety
                  ? `当前按 ${selectedVariety.name} 的审定公告口径填参（${selectedVariety.source}）。`
                  : '当前为示例参数，未绑定具体品种。'}
              </p>
            </Card>
          </div>

          <Card title="敏感性分析（单因素扰动）" className="section-card">
            <table className="status-table compact">
              <thead>
                <tr>
                  <th>扰动</th>
                  <th>亩产（kg/亩）</th>
                  <th>变化幅度</th>
                </tr>
              </thead>
              <tbody>
                {computed.sensitivity.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    <td>{formatNumber(row.value, 2)}</td>
                    <td>
                      {row.delta === 0
                        ? '—'
                        : `${row.delta > 0 ? '+' : ''}${formatNumber(row.delta * 100, 2)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted">
              亩产对穗粒数、千粒重均为一阶线性：千粒重波动 10%，亩产同向变化 10%；穗粒数波动 15%，亩产同向变化 15%（对应实验 E4）。
            </p>
          </Card>
        </>
      )}

      <Card title="保存与导出估产记录（按地块）" className="section-card">
        <p className="muted">
          调用服务端 <code>POST /api/plots/:id/yield-estimates</code> 把当前计算结果保存到所选地块（服务端按同一三要素公式复算，并写入亩穗数、穗粒数、千粒重、区间与参数来源快照）；
          <code>GET /api/plots/:id/yield-estimates</code> 读取已保存记录并导出明细 CSV。口径均为理论估算值，非实测产量。
        </p>
        {plotsState.status === 'error' ? (
          <p className="error-text" role="alert">
            无法加载地块列表：{plotsState.message}（数据库未配置或服务端未启动）。地块选择不可用，估产记录暂不能保存。
          </p>
        ) : null}
        {plotsState.status === 'ready' && plotsState.plots.length === 0 ? (
          <p className="block-hint">
            数据库里还没有地块记录，请先到
            <Link className="inline-link" to="/plots">
              地块建档
            </Link>
            创建地块后再保存估产记录。
          </p>
        ) : null}
        <label className="field yield-history-select">
          <span>选择地块</span>
          <select
            value={selectedPlotId}
            disabled={plotsState.status !== 'ready' || plotsState.plots.length === 0}
            onChange={handlePlotChange}
          >
            <option value="">
              {plotsState.status === 'loading'
                ? '正在加载地块…'
                : plotsState.status === 'error'
                  ? '地块列表不可用'
                  : plotsState.plots.length === 0
                    ? '暂无地块'
                    : '请选择地块'}
            </option>
            {plotsState.status === 'ready'
              ? plotsState.plots.map((plot) => (
                  <option key={plot.id} value={plot.id}>
                    {plot.code} · {plot.name}
                  </option>
                ))
              : null}
          </select>
        </label>
        {!computed.ok ? (
          <p className="block-hint">当前参数不合法：{computed.error}。修正后才能保存到地块。</p>
        ) : null}
        <div className="form-actions">
          <button
            className="button button-small"
            type="button"
            disabled={
              !computed.ok ||
              saving ||
              plotsState.status !== 'ready' ||
              plotsState.plots.length === 0 ||
              !selectedPlotId
            }
            onClick={() => void handleSaveEstimate()}
          >
            {saving ? '保存中…' : '保存当前结果到地块'}
          </button>
        </div>
        {saveNotice ? (
          <p
            className={`trend-export-notice${saveNotice.tone === 'error' ? ' is-error' : ''}`}
            role="status"
            aria-live="polite"
          >
            {saveNotice.text}
          </p>
        ) : null}

        {estimatesState.status === 'loading' ? (
          <p className="state-panel" role="status" aria-live="polite">
            正在读取估产记录…
          </p>
        ) : null}
        {estimatesState.status === 'error' ? (
          <>
            <p className="error-text" role="alert">
              {estimatesState.message}
            </p>
            <div className="form-actions">
              <button
                className="button button-small button-ghost"
                type="button"
                onClick={() => setEstimatesReload((v) => v + 1)}
              >
                重试
              </button>
            </div>
          </>
        ) : null}
        {estimatesState.status === 'ready' && estimatesState.data.records.length === 0 ? (
          <p className="block-hint">
            地块「{estimatesState.data.plot.code} · {estimatesState.data.plot.name}」暂无已保存的估产记录，无法导出 CSV。
          </p>
        ) : null}
        {estimatesState.status === 'ready' && estimatesState.data.records.length > 0 ? (
          <>
            <p className="muted">
              地块 {estimatesState.data.plot.code} · {estimatesState.data.plot.name}：共{' '}
              {estimatesState.data.records.length} 条估产记录（按保存时间倒序，显示最近{' '}
              {Math.min(5, estimatesState.data.records.length)} 条）。
            </p>
            <div className="table-scroll">
              <table className="status-table compact yield-records-table">
                <thead>
                  <tr>
                    <th>记录</th>
                    <th>保存时间</th>
                    <th>亩穗数（穗/亩）</th>
                    <th>穗粒数 / 千粒重</th>
                    <th>理论亩产</th>
                    <th>区间（kg/亩）</th>
                    <th>参数来源</th>
                  </tr>
                </thead>
                <tbody>
                  {estimatesState.data.records.slice(0, 5).map((record) => (
                    <tr key={record.id}>
                      <td>#{record.id}</td>
                      <td>{formatLocalDateTime(record.createdAt)}</td>
                      <td>{formatNumber(record.spikesPerMu, 2)}</td>
                      <td>
                        {record.grainsPerSpike} 粒 / {record.thousandGrainWeightG} g
                      </td>
                      <td>{formatNumber(record.yieldKgPerMu, 2)} kg/亩</td>
                      <td>
                        {formatNumber(record.yieldLowKgPerMu, 2)} ~ {formatNumber(record.yieldHighKgPerMu, 2)}
                      </td>
                      <td className="note-cell" title={record.parameterSource ?? ''}>
                        {record.parameterSource ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="form-actions">
              <button className="button button-small" type="button" onClick={handleSavedExport}>
                导出已保存估产记录 CSV
              </button>
            </div>
            {savedExportNotice ? (
              <p
                className={`trend-export-notice${savedExportNotice.tone === 'error' ? ' is-error' : ''}`}
                role="status"
                aria-live="polite"
              >
                {savedExportNotice.text}
              </p>
            ) : null}
          </>
        ) : null}
      </Card>

      <p className="hint">
        本页计算与视觉服务 <code>POST /api/v1/yield/estimate</code> 使用同一套公式；当前结果可直接导出 CSV，也可保存为地块估产记录（写入参数快照）后按地块导出。
      </p>
    </section>
  );
}
