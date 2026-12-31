import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

import {
  ApiError,
  createSamplePoint,
  deleteSamplePoint,
  fetchPlotSamplePoints,
  updateSamplePoint,
} from '../lib/api';
import type { PlotRecord, SamplePointRecord } from '../lib/api';
import { Badge, Card } from './ui';

type ListState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; points: SamplePointRecord[] };

interface SamplePointManagerProps {
  plot: PlotRecord;
  canWrite: boolean;
  onClose: () => void;
}

function describeError(error: unknown): string {
  if (error instanceof ApiError) return `${error.message}${error.status ? `（HTTP ${error.status}）` : ''}`;
  return error instanceof Error ? error.message : '未知错误';
}

/** 地块页内的样点管理面板：一个田块下可建多个样点（编号、位置描述、采样时间）。 */
export default function SamplePointManager({ plot, canWrite, onClose }: SamplePointManagerProps) {
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [editingId, setEditingId] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [locationDesc, setLocationDesc] = useState('');
  const [sampledAt, setSampledAt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const points = await fetchPlotSamplePoints(plot.id);
      setState({ status: 'ready', points });
    } catch (error) {
      setState({ status: 'error', message: describeError(error) });
    }
  }, [plot.id]);

  useEffect(() => {
    setEditingId(null);
    setCode('');
    setLocationDesc('');
    setSampledAt('');
    setFormError(null);
    setActionError(null);
    setNotice(null);
    void load();
  }, [plot.id, load]);

  const resetForm = () => {
    setEditingId(null);
    setCode('');
    setLocationDesc('');
    setSampledAt('');
    setFormError(null);
  };

  const startEdit = (point: SamplePointRecord) => {
    setEditingId(point.id);
    setCode(point.code);
    setLocationDesc(point.locationDesc ?? '');
    setSampledAt(point.sampledAt ? point.sampledAt.slice(0, 10) : '');
    setFormError(null);
    setNotice(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWrite) return;
    const trimmedCode = code.trim();
    if (!trimmedCode) {
      setFormError('请填写样点编号（同田块内唯一，例如 SP-A）');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    setNotice(null);
    try {
      const payload = {
        code: trimmedCode,
        locationDesc: locationDesc.trim() ? locationDesc.trim() : null,
        sampledAt: sampledAt || null,
      };
      if (editingId != null) {
        await updateSamplePoint(editingId, payload);
        setNotice(`已更新样点「${trimmedCode}」`);
      } else {
        await createSamplePoint(plot.id, payload);
        setNotice(`已新增样点「${trimmedCode}」`);
      }
      resetForm();
      await load();
    } catch (error) {
      setFormError(`保存样点失败：${describeError(error)}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (point: SamplePointRecord) => {
    if (!canWrite) return;
    const suffix = point.captureCount > 0
      ? `该样点已关联 ${point.captureCount} 条采集记录，删除后记录保留但不再绑定样点。`
      : '该样点尚未关联采集记录。';
    if (!window.confirm(`确认删除样点「${point.code}」？${suffix}此操作不可撤销。`)) return;
    setActionError(null);
    setNotice(null);
    try {
      await deleteSamplePoint(point.id);
      if (editingId === point.id) resetForm();
      setNotice(`已删除样点「${point.code}」`);
      await load();
    } catch (error) {
      setActionError(`删除样点失败：${describeError(error)}`);
    }
  };

  const points = state.status === 'ready' ? state.points : [];

  return (
    <Card
      className="section-card sample-point-card"
      title={`样点管理 · ${plot.code} · ${plot.name}`}
      extra={
        <div className="header-badges">
          {plot.isDemo ? <Badge tone="info">示例数据 isDemo</Badge> : null}
          <Badge tone={canWrite ? 'done' : 'partial'}>{canWrite ? '可维护样点' : '只读（仅地块所有者或管理员可修改）'}</Badge>
          <button className="link-button" type="button" onClick={onClose}>
            关闭
          </button>
        </div>
      }
    >
      <p className="muted">
        一个田块下可建立多个采样点（样点）。样点编号在同一地块内唯一；删除样点时关联的采集与检测记录保留，但样点绑定会置空。
        样点用于“样点代表性检查”和“穗密度对比”。
      </p>

      {state.status === 'loading' ? (
        <p className="state-panel" role="status">正在读取该地块的样点…</p>
      ) : null}
      {state.status === 'error' ? (
        <div className="state-panel state-panel-error" role="alert">
          <p>读取样点失败：{state.message}</p>
          <button className="button button-small" type="button" onClick={() => void load()}>重试</button>
        </div>
      ) : null}

      {state.status === 'ready' && points.length === 0 ? (
        <p className="state-panel" role="status">
          该地块还没有样点。{canWrite ? '可在下方表单新增第一个样点。' : '请联系地块所有者或管理员添加样点。'}
        </p>
      ) : null}

      {points.length > 0 ? (
        <div className="table-wrap plots-table-wrap">
          <table className="status-table compact plots-table">
            <thead>
              <tr>
                <th>样点编号</th>
                <th>位置描述</th>
                <th>采样时间</th>
                <th>关联采集</th>
                <th>标记</th>
                {canWrite ? <th>操作</th> : null}
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.id}>
                  <td><strong>{point.code}</strong></td>
                  <td>{point.locationDesc || '—'}</td>
                  <td>{point.sampledAt ? point.sampledAt.slice(0, 10) : '—'}</td>
                  <td>{point.captureCount} 条</td>
                  <td>{point.isDemo ? <Badge tone="info">示例</Badge> : '—'}</td>
                  {canWrite ? (
                    <td>
                      <div className="row-actions">
                        <button className="link-button" type="button" onClick={() => startEdit(point)}>编辑</button>
                        <button className="link-button link-button-danger" type="button" onClick={() => void handleDelete(point)}>删除</button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {actionError ? <p className="error-text" role="alert">{actionError}</p> : null}
      {notice ? <p className="ok-text" role="status">{notice}</p> : null}

      {canWrite ? (
        <form className="sample-point-form" onSubmit={(event) => void handleSubmit(event)}>
          <h3 className="subhead">{editingId != null ? `编辑样点 #${editingId}` : '新增样点'}</h3>
          <div className="form-grid">
            <label className="field">
              <span>样点编号 *</span>
              <input
                type="text"
                value={code}
                maxLength={64}
                placeholder="例如 SP-A"
                onChange={(event) => setCode(event.target.value)}
                aria-invalid={Boolean(formError && !code.trim())}
              />
            </label>
            <label className="field">
              <span>位置描述（可选）</span>
              <input
                type="text"
                value={locationDesc}
                maxLength={255}
                placeholder="例如 田块东侧第三垄"
                onChange={(event) => setLocationDesc(event.target.value)}
              />
            </label>
            <label className="field">
              <span>采样时间（可选）</span>
              <input type="date" value={sampledAt} onChange={(event) => setSampledAt(event.target.value)} />
            </label>
          </div>
          {formError ? <p className="error-text" role="alert">{formError}</p> : null}
          <div className="form-actions">
            <button className="button button-small" type="submit" disabled={submitting}>
              {submitting ? '保存中…' : editingId != null ? '保存样点修改' : '新增样点'}
            </button>
            {editingId != null ? (
              <button className="button button-small button-ghost" type="button" onClick={resetForm}>取消编辑</button>
            ) : null}
          </div>
        </form>
      ) : null}
    </Card>
  );
}
