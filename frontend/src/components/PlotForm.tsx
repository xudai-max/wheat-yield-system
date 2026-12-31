import { useState } from 'react';
import type { FormEvent } from 'react';

import { Badge, Card } from './ui';
import type { PlotPayload, PlotRecord, VarietyRecord } from '../lib/api';

interface PlotFormProps {
  varieties: VarietyRecord[];
  /** 传入记录为编辑，null 为新建 */
  editing: PlotRecord | null;
  submitting: boolean;
  /** 服务端返回的错误（如编号重复 409、校验失败 400） */
  serverError: string | null;
  onCancel: () => void;
  onSubmit: (payload: PlotPayload) => void;
}

interface FormValues {
  code: string;
  name: string;
  areaMu: string;
  location: string;
  varietyId: string;
  sowingDate: string;
}

type FormErrors = Partial<Record<keyof FormValues, string>>;

function toDateInput(value: string | null): string {
  if (!value) return '';
  return value.slice(0, 10);
}

function validate(values: FormValues): FormErrors {
  const errors: FormErrors = {};
  const code = values.code.trim();
  const name = values.name.trim();
  if (!code) errors.code = '请填写地块编号';
  else if (code.length > 64) errors.code = '地块编号不超过 64 个字符';

  if (!name) errors.name = '请填写地块名称';
  else if (name.length > 128) errors.name = '地块名称不超过 128 个字符';

  const area = Number(values.areaMu);
  if (values.areaMu.trim() === '' || !Number.isFinite(area)) errors.areaMu = '请填写面积（数字）';
  else if (area <= 0) errors.areaMu = '面积必须为正数（亩）';

  if (values.location.trim().length > 255) errors.location = '位置描述不超过 255 个字符';

  if (values.sowingDate && !/^\d{4}-\d{2}-\d{2}$/.test(values.sowingDate)) {
    errors.sowingDate = '播期格式应为 YYYY-MM-DD';
  }
  return errors;
}

export default function PlotForm({
  varieties,
  editing,
  submitting,
  serverError,
  onCancel,
  onSubmit,
}: PlotFormProps) {
  const [values, setValues] = useState<FormValues>({
    code: editing?.code ?? '',
    name: editing?.name ?? '',
    areaMu: editing ? String(editing.areaMu) : '',
    location: editing?.location ?? '',
    varietyId: editing?.varietyId != null ? String(editing.varietyId) : '',
    sowingDate: toDateInput(editing?.sowingDate ?? null),
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const selectedVariety = varieties.find((v) => String(v.id) === values.varietyId);

  const setField = (key: keyof FormValues) => (value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validate(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const payload: PlotPayload = {
      code: values.code.trim(),
      name: values.name.trim(),
      areaMu: Number(values.areaMu),
    };
    const location = values.location.trim();
    if (location) payload.location = location;
    if (values.varietyId) payload.varietyId = Number(values.varietyId);
    if (values.sowingDate) payload.sowingDate = values.sowingDate;
    onSubmit(payload);
  };

  return (
    <Card
      title={editing ? `编辑地块：${editing.code}` : '新建地块'}
      extra={editing ? <Badge tone="info">PATCH /api/plots/{editing.id}</Badge> : <Badge tone="info">POST /api/plots</Badge>}
    >
      <form className="plot-form" onSubmit={handleSubmit} noValidate>
        <div className="form-grid">
          <label className="field">
            <span>地块编号 *</span>
            <input
              type="text"
              value={values.code}
              maxLength={64}
              placeholder="例如 HN-XX-001"
              onChange={(e) => setField('code')(e.target.value)}
              aria-invalid={Boolean(errors.code)}
            />
            {errors.code ? <small className="field-error">{errors.code}</small> : <small>同一账号内唯一，不同账号可重复使用；重复会被服务端拒绝（409）</small>}
          </label>

          <label className="field">
            <span>地块名称 *</span>
            <input
              type="text"
              value={values.name}
              maxLength={128}
              placeholder="例如 村东高产田"
              onChange={(e) => setField('name')(e.target.value)}
              aria-invalid={Boolean(errors.name)}
            />
            {errors.name ? <small className="field-error">{errors.name}</small> : <small>便于识别的名称</small>}
          </label>

          <label className="field">
            <span>面积（亩）*</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={values.areaMu}
              placeholder="例如 12.5"
              onChange={(e) => setField('areaMu')(e.target.value)}
              aria-invalid={Boolean(errors.areaMu)}
            />
            {errors.areaMu ? <small className="field-error">{errors.areaMu}</small> : <small>必须为正数</small>}
          </label>

          <label className="field">
            <span>位置描述</span>
            <input
              type="text"
              value={values.location}
              maxLength={255}
              placeholder="例如 河南省新乡市原阳县某村东"
              onChange={(e) => setField('location')(e.target.value)}
              aria-invalid={Boolean(errors.location)}
            />
            {errors.location ? <small className="field-error">{errors.location}</small> : <small>选填，不超过 255 字</small>}
          </label>

          <label className="field">
            <span>品种</span>
            <select value={values.varietyId} onChange={(e) => setField('varietyId')(e.target.value)}>
              <option value="">未指定品种</option>
              {varieties.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
            <small>{varieties.length} 个品种来自 GET /api/varieties</small>
          </label>

          <label className="field">
            <span>播期</span>
            <input
              type="date"
              value={values.sowingDate}
              onChange={(e) => setField('sowingDate')(e.target.value)}
              aria-invalid={Boolean(errors.sowingDate)}
            />
            {errors.sowingDate ? <small className="field-error">{errors.sowingDate}</small> : <small>选填；存库时转换为日期</small>}
          </label>
        </div>

        {selectedVariety ? (
          <p className="variety-source">
            <strong>{selectedVariety.name}</strong>
            {selectedVariety.approvalNo ? `（${selectedVariety.approvalNo}）` : '（审定编号待核 / 公告未列）'}：穗粒数{' '}
            {selectedVariety.grainsPerSpike} 粒/穗，千粒重 {selectedVariety.thousandGrainWeightG} g
            {selectedVariety.spikesPerMuWan != null ? `，审定亩穗数 ${selectedVariety.spikesPerMuWan} 万穗/亩` : ''}
            {selectedVariety.source ? `。来源：${selectedVariety.source}` : ''}
          </p>
        ) : null}

        {serverError ? (
          <p className="error-text" role="alert">
            {serverError}
          </p>
        ) : null}

        <div className="form-actions">
          <button className="button" type="submit" disabled={submitting}>
            {submitting ? '保存中…' : editing ? '保存修改' : '保存地块'}
          </button>
          <button className="button button-ghost" type="button" onClick={onCancel} disabled={submitting}>
            取消
          </button>
        </div>
      </form>
    </Card>
  );
}
