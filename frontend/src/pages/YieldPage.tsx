import { useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';

import { Badge, Card, PageHeader } from '../components/ui';
import { VARIETIES } from '../lib/varieties';
import type { VarietySeed } from '../lib/varieties';
import { estimateYield, formatNumber } from '../lib/yield';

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

export default function YieldPage() {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const computed = useMemo(() => buildComputed(form), [form]);
  const selectedVariety: VarietySeed | undefined = VARIETIES.find((v) => v.name === form.varietyName);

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

      <p className="hint">
        本页计算与视觉服务 <code>POST /api/v1/yield/estimate</code> 使用同一套公式；接入地块与估产记录后，结果将落库并关联参数快照。
      </p>
    </section>
  );
}
