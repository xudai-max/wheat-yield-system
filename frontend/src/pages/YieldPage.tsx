import { useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';

import { estimateYield, formatNumber } from '../lib/yield';

interface FormState {
  spikesWan: string;
  grains: string;
  tgw: string;
  grainsTol: string;
  tgwTol: string;
}

const INITIAL_FORM: FormState = {
  spikesWan: '30.6',
  grains: '32',
  tgw: '45.1',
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

  const update = (key: keyof FormState) => (event: ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({ ...prev, [key]: event.target.value }));
  };

  return (
    <section className="module-page">
      <header className="module-header">
        <div>
          <p className="eyebrow">M4 · 阶段四</p>
          <h1>亩穗数与产量估算</h1>
          <p className="lead">
            由亩穗数结合品种参数（穗粒数、千粒重）按三要素公式估算理论亩产，并给出误差区间与敏感性说明。
          </p>
        </div>
        <span className="badge badge-done">计算器已可用</span>
      </header>

      <div className="yield-grid">
        <article className="card">
          <h2>输入参数</h2>
          <div className="form-grid">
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
              <small>按品种查表，默认 32 粒</small>
            </label>
            <label className="field">
              <span>千粒重（克）</span>
              <input type="number" min="1" step="0.1" value={form.tgw} onChange={update('tgw')} />
              <small>可录入实测值覆盖默认值，默认 45.1 g</small>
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
        </article>

        <article className="card result-card">
          <h2>估算结果</h2>
          {!computed.ok ? (
            <p className="error-text" role="alert">
              {computed.error}
            </p>
          ) : (
            <>
              <p className="result-label">理论亩产（估算值）</p>
              <p className="result-value">
                {formatNumber(computed.base, 1)}
                <span className="result-unit">kg / 亩</span>
              </p>
              <dl className="stat-row">
                <div>
                  <dt>亩穗数</dt>
                  <dd>{formatNumber(computed.spikesPerMu, 0)} 穗/亩</dd>
                </div>
                <div>
                  <dt>区间下界</dt>
                  <dd>{formatNumber(computed.low, 1)} kg/亩</dd>
                </div>
                <div>
                  <dt>区间上界</dt>
                  <dd>{formatNumber(computed.high, 1)} kg/亩</dd>
                </div>
              </dl>
            </>
          )}
          <p className="disclaimer">
            ⚠ 口径提示：本结果为“由穗数推算的理论值”，不等同实测产量。
          </p>
        </article>
      </div>

      {computed.ok && (
        <div className="two-col">
          <article className="card">
            <h2>误差区间怎么来</h2>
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
            </p>
          </article>

          <article className="card">
            <h2>敏感性分析（单因素扰动）</h2>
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
                    <td>{formatNumber(row.value, 1)}</td>
                    <td>
                      {row.delta === 0
                        ? '—'
                        : `${row.delta > 0 ? '+' : ''}${formatNumber(row.delta * 100, 1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted">
              亩产对穗粒数、千粒重均为一阶线性：千粒重波动 10%，亩产同向变化 10%；穗粒数波动 15%，亩产同向变化 15%。
            </p>
          </article>
        </div>
      )}

      <p className="hint">
        本页计算与视觉服务 <code>POST /api/v1/yield/estimate</code> 使用同一套公式；接入地块与估产记录后，结果将落库并关联参数快照。
      </p>
    </section>
  );
}