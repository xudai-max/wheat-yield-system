import { useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Link } from 'react-router-dom';

import { Badge, Card, PageHeader } from '../components/ui';
import { MU_TO_M2, formatNumber } from '../lib/yield';

type SpikeInputMode = 'perMu' | 'perM2';

interface FormState {
  spikeMode: SpikeInputMode;
  spikesWan: string;
  densityPerM2: string;
  grains: string;
  tgw: string;
}

type Computed =
  | {
      ok: true;
      spikesPerMu: number;
      spikesWan: number;
      theoreticalYieldKgPerMu: number;
    }
  | { ok: false; kind: 'empty' | 'invalid'; error: string };

const INITIAL_FORM: FormState = {
  spikeMode: 'perMu',
  spikesWan: '',
  densityPerM2: '',
  grains: '',
  tgw: '',
};

function toNumber(value: string): number {
  return value.trim() === '' ? Number.NaN : Number(value);
}

function buildComputed(form: FormState): Computed {
  const grains = toNumber(form.grains);
  const tgw = toNumber(form.tgw);
  const hasSpikeInput =
    form.spikeMode === 'perMu' ? form.spikesWan.trim() !== '' : form.densityPerM2.trim() !== '';

  if (!hasSpikeInput && form.grains.trim() === '' && form.tgw.trim() === '') {
    return { ok: false, kind: 'empty', error: '请填写三项参数后查看理论产量。' };
  }
  if (!hasSpikeInput || Number.isNaN(grains) || Number.isNaN(tgw)) {
    return { ok: false, kind: 'invalid', error: '请完整填写三项参数（正数）。' };
  }
  if (grains <= 0 || tgw <= 0) {
    return { ok: false, kind: 'invalid', error: '穗粒数与千粒重必须为正数。' };
  }

  let spikesPerMu: number;
  if (form.spikeMode === 'perMu') {
    const spikesWan = toNumber(form.spikesWan);
    if (!Number.isFinite(spikesWan) || spikesWan <= 0) {
      return { ok: false, kind: 'invalid', error: '亩穗数必须为正数。' };
    }
    spikesPerMu = spikesWan * 10_000;
  } else {
    const densityPerM2 = toNumber(form.densityPerM2);
    if (!Number.isFinite(densityPerM2) || densityPerM2 <= 0) {
      return { ok: false, kind: 'invalid', error: '穗密度必须为正数。' };
    }
    spikesPerMu = densityPerM2 * MU_TO_M2;
  }

  const theoreticalYieldKgPerMu = (spikesPerMu * grains * tgw) / 1_000_000;
  if (!Number.isFinite(theoreticalYieldKgPerMu) || theoreticalYieldKgPerMu <= 0) {
    return { ok: false, kind: 'invalid', error: '计算结果无效，请检查输入。' };
  }

  return {
    ok: true,
    spikesPerMu,
    spikesWan: spikesPerMu / 10_000,
    theoreticalYieldKgPerMu,
  };
}

export default function YieldPage() {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const computed = useMemo(() => buildComputed(form), [form]);

  const update = (key: Exclude<keyof FormState, 'spikeMode'>) => (event: ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({ ...prev, [key]: event.target.value }));
  };

  const handleModeChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setForm((prev) => ({ ...prev, spikeMode: event.target.value as SpikeInputMode }));
  };

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="M4 · 历史模块（已降级）"
        title="理论产量试算（辅助工具）"
        lead="仅按三要素公式做轻量理论试算，不作为实测产量或产量预测；不进入题目、功能表与主实验结论。"
        badge={
          <div className="header-badges">
            <Badge tone="danger">辅助工具 · 已降级</Badge>
            <Badge tone="partial">非实测产量</Badge>
          </div>
        }
      />

      <div className="yield-grid">
        <Card title="三项输入参数">
          <div className="form-grid">
            <label className="field">
              <span>亩穗数（万穗 / 亩）或穗密度换算</span>
              <div className="yield-spike-row">
                <select value={form.spikeMode} onChange={handleModeChange} aria-label="亩穗数录入方式">
                  <option value="perMu">手填亩穗数</option>
                  <option value="perM2">由穗密度换算</option>
                </select>
                {form.spikeMode === 'perMu' ? (
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder="如 40"
                    value={form.spikesWan}
                    onChange={update('spikesWan')}
                    aria-label="亩穗数（万穗/亩）"
                  />
                ) : (
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder="如 600"
                    value={form.densityPerM2}
                    onChange={update('densityPerM2')}
                    aria-label="穗密度（穗/平方米）"
                  />
                )}
              </div>
              <small>
                {form.spikeMode === 'perMu'
                  ? '手填每亩穗数（万穗/亩）；若手头是每平方米穗数，可切换为“由穗密度换算”。'
                  : '填写每平方米穗数（穗/m²）；换算：亩穗数 = 穗密度 × 666.7，即万穗/亩 = 穗密度 × 666.7 ÷ 10000。'}
              </small>
            </label>
            <label className="field">
              <span>穗粒数（粒 / 穗）</span>
              <input type="number" min="0" step="1" placeholder="如 33" value={form.grains} onChange={update('grains')} />
              <small>手填；按品种资料或田间取样实测值确定，本页不自动查表。</small>
            </label>
            <label className="field">
              <span>千粒重（克）</span>
              <input type="number" min="0" step="0.1" placeholder="如 44" value={form.tgw} onChange={update('tgw')} />
              <small>手填；按品种资料或实测值确定，本页不自动查表。</small>
            </label>
          </div>
          <p className="variety-source">
            三项输入均可手动填写；若选择“由穗密度换算”，只需再填每平方米穗数，页面会自动折算为亩穗数。穗密度可从检测结果页的“修正后穗数 ÷ 标定面积 S”得到，也可在
            <Link className="inline-link" to="/density-compare">
              穗密度对比
            </Link>
            中查看。
          </p>
        </Card>

        <Card title="理论试算结果" className="result-card">
          <p className="result-flag">辅助工具 · 已降级，仅作理论试算</p>
          {!computed.ok ? (
            computed.kind === 'empty' ? (
              <p className="block-hint">请填写三项核心参数（亩穗数或穗密度、穗粒数、千粒重）后查看理论产量。</p>
            ) : (
              <p className="error-text" role="alert">
                {computed.error}
              </p>
            )
          ) : (
            <>
              <p className="result-label">理论产量（试算值，非实测）</p>
              <p className="result-value">
                {formatNumber(computed.theoreticalYieldKgPerMu, 2)}
                <span className="result-unit">kg / 亩</span>
              </p>
              <dl className="stat-row">
                <div>
                  <dt>亩穗数</dt>
                  <dd>{formatNumber(computed.spikesPerMu, 0)} 穗/亩</dd>
                </div>
                <div>
                  <dt>折合万穗/亩</dt>
                  <dd>{formatNumber(computed.spikesWan, 2)} 万穗/亩</dd>
                </div>
                <div>
                  <dt>穗粒数 / 千粒重</dt>
                  <dd>
                    {formatNumber(toNumber(form.grains), 0)} 粒 / {formatNumber(toNumber(form.tgw), 1)} g
                  </dd>
                </div>
              </dl>
            </>
          )}
          <p className="disclaimer">
            ⚠ 口径提示：本页为已降级辅助工具，仅作理论产量试算，非实测产量，不构成产量预测、验收或保险依据；不进入题目、功能表与主实验结论。
          </p>
        </Card>
      </div>

      <div className="two-col">
        <Card title="计算公式与使用说明">
          <p className="formula">
            理论产量（kg/亩） = 亩穗数（穗/亩） × 穗粒数（粒/穗） × 千粒重（g） ÷ 1,000,000
          </p>
          <p className="muted">
            由穗密度换算时：亩穗数（穗/亩） = 每平方米穗数 × 666.7；亩穗数（万穗/亩） = 每平方米穗数 × 666.7 ÷ 10,000。
          </p>
          <p className="muted">
            结果只取决于三项输入，不查品种默认参数，也不做容差传播；穗粒数与千粒重请使用品种资料或田间实测值并自行核对。
          </p>
        </Card>

        <Card title="降级说明">
          <p className="muted">
            原产量预估、置信区间、参数敏感性（E4）、地块历史保存与 CSV 导出已撤下，相关代码、接口、数据表与实验证据仅作存档，不列入修订后功能表。
          </p>
          <p className="muted">
            本页保留路由，仅提供三要素理论试算；E4 历史存档结果不作为本页功能或主实验结论。系统主线只做麦穗检测计数与穗密度分析。
          </p>
        </Card>
      </div>
    </section>
  );
}
