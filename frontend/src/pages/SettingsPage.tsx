import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

import { useAuth } from '../components/AuthProvider';
import { Badge, Card, PageHeader } from '../components/ui';
import {
  ApiError,
  clearOwnRecords,
  fetchPlots,
  fetchSettings,
  fetchVarieties,
  resetDefaultSettings,
  updateSettings,
} from '../lib/api';
import type { ClearRecordsCounts, ClearRecordsResponse, SettingsRecord, SettingsValues } from '../lib/api';
import { checkVisionHealth, fetchModelInfo } from '../lib/visionApi';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; data: SettingsRecord }
  | { status: 'error'; message: string };

interface FormState {
  confThreshold: string;
  iouThreshold: string;
  calibrationWidthMm: string;
  calibrationHeightMm: string;
  cvThresholdPercent: string;
}

interface HealthItem {
  name: string;
  status: 'checking' | 'ok' | 'warn' | 'error';
  detail: string;
}

interface ServerHealthResponse {
  status?: string;
  service?: string;
  time?: string;
  checks?: {
    db?: { ok: boolean; latencyMs: number | null; error?: string | null };
    varieties?: { ok: boolean; count: number; expectedMinimum: number };
    models?: {
      ok: boolean;
      items: Array<{ key: string; label: string; role: string; ok: boolean; error?: string | null }>;
    };
    demoData?: { ok: boolean; plotCount: number; samplePointCount: number; captureCount: number; detectionCount: number };
  };
}

const COUNT_LABELS: Array<{ key: keyof ClearRecordsCounts; label: string }> = [
  { key: 'plots', label: '地块（含样点与采集/检测等关联业务记录）' },
  { key: 'samplePoints', label: '样点' },
  { key: 'captures', label: '采集 / 检测记录（captures）' },
  { key: 'detectionResults', label: '检测结果（detection_results）' },
  { key: 'seedlingRecords', label: '苗期叶尖记录（C1 已降级）' },
  { key: 'yieldEstimates', label: '估产记录（暂保留页面数据）' },
  { key: 'lodgingReports', label: '倒伏评估记录（E5 已降级）' },
];

function describeError(error: unknown): string {
  if (error instanceof ApiError) return `${error.message}${error.status ? `（HTTP ${error.status}）` : ''}`;
  return error instanceof Error ? error.message : '未知错误';
}

function formFromSettings(data: SettingsValues): FormState {
  return {
    confThreshold: String(data.confThreshold),
    iouThreshold: String(data.iouThreshold),
    calibrationWidthMm: String(data.calibrationWidthMm),
    calibrationHeightMm: String(data.calibrationHeightMm),
    cvThresholdPercent: String(data.cvThresholdPercent),
  };
}

function healthBadge(status: HealthItem['status']) {
  if (status === 'ok') return <Badge tone="done">正常</Badge>;
  if (status === 'warn') return <Badge tone="partial">提示</Badge>;
  if (status === 'error') return <Badge tone="danger">异常</Badge>;
  return <Badge tone="pending">检查中</Badge>;
}

export default function SettingsPage() {
  const { user } = useAuth();
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  const [form, setForm] = useState<FormState>({
    confThreshold: '',
    iouThreshold: '',
    calibrationWidthMm: '',
    calibrationHeightMm: '',
    cvThresholdPercent: '',
  });
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [clearPreview, setClearPreview] = useState<ClearRecordsResponse | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [clearNotice, setClearNotice] = useState<string | null>(null);

  const [healthItems, setHealthItems] = useState<HealthItem[]>([
    { name: '后端 API /api/health', status: 'checking', detail: '未检查' },
    { name: '数据库 / 品种', status: 'checking', detail: '未检查' },
    { name: '视觉服务', status: 'checking', detail: '未检查' },
    { name: '检测权重与 SHA-256', status: 'checking', detail: '未检查' },
    { name: '示例数据（isDemo）', status: 'checking', detail: '未检查' },
  ]);
  const [healthChecking, setHealthChecking] = useState(false);

  const loadSettings = useCallback(async (showNotice = false) => {
    setLoadState({ status: 'loading' });
    setFormError(null);
    try {
      const data = await fetchSettings();
      setLoadState({ status: 'ready', data });
      setForm(formFromSettings(data));
      if (showNotice) setNotice(`已重新读取设置（更新时间 ${data.updatedAt.slice(0, 19).replace('T', ' ')}）`);
    } catch (error) {
      setLoadState({ status: 'error', message: describeError(error) });
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const runHealthCheck = useCallback(async () => {
    setHealthChecking(true);
    setHealthItems((prev) => prev.map((item) => ({ ...item, status: 'checking', detail: '检查中…' })));
    const [backend, settingsRes, varietiesRes, plotsRes, visionHealthRes, modelRes] = await Promise.allSettled([
      fetch('/api/health').then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as ServerHealthResponse;
      }),
      fetchSettings(),
      fetchVarieties(),
      fetchPlots(),
      checkVisionHealth(),
      fetchModelInfo(),
    ]);

    const items: HealthItem[] = [];

    if (backend.status === 'fulfilled' && (backend.value.status === 'ok' || backend.value.status === 'degraded')) {
      const health = backend.value;
      const checks = health.checks;
      const summary = checks
        ? [
            `DB ${checks.db?.ok ? `正常（${checks.db.latencyMs ?? '—'} ms）` : '异常'}`,
            `品种 ${checks.varieties?.count ?? '—'} 个`,
            `模型 ${
              checks.models ? `${checks.models.items.filter((item) => item.ok).length}/${checks.models.items.length} 通过` : '—'
            }`,
            `示例地块 ${checks.demoData?.plotCount ?? '—'} 个`,
          ].join('；')
        : '';
      items.push({
        name: '后端 API /api/health',
        status: health.status === 'ok' ? 'ok' : 'warn',
        detail: `${health.service ?? 'wheat-yield-server'} ${health.status === 'ok' ? '正常响应' : '部分组件需关注'}${
          health.time ? `（${health.time}）` : ''
        }${summary ? `；${summary}` : ''}`,
      });
    } else {
      items.push({
        name: '后端 API /api/health',
        status: 'error',
        detail: backend.status === 'rejected' ? describeError(backend.reason) : `返回状态 ${backend.value.status ?? '未知'}`,
      });
    }

    const settingsOk = settingsRes.status === 'fulfilled';
    const varietiesOk = varietiesRes.status === 'fulfilled';
    if (settingsOk && varietiesOk) {
      items.push({
        name: '数据库 / 品种',
        status: 'ok',
        detail: `设置接口可用；品种 ${varietiesRes.value.length} 个；当前用户角色 ${user?.role ?? '—'}`,
      });
    } else {
      items.push({
        name: '数据库 / 品种',
        status: 'error',
        detail: [
          settingsOk ? null : `设置接口失败：${describeError((settingsRes as PromiseRejectedResult).reason)}`,
          varietiesOk ? null : `品种接口失败：${describeError((varietiesRes as PromiseRejectedResult).reason)}`,
        ]
          .filter(Boolean)
          .join('；'),
      });
    }

    if (visionHealthRes.status === 'fulfilled') {
      items.push({
        name: '视觉服务',
        status: 'ok',
        detail: `${visionHealthRes.value.service} 在线（${visionHealthRes.value.status}）`,
      });
    } else {
      items.push({
        name: '视觉服务',
        status: 'error',
        detail: `${describeError(visionHealthRes.reason)}。检测与标定前请先启动 vision 服务（uvicorn，端口 8000）。`,
      });
    }

    if (modelRes.status === 'fulfilled') {
      const info = modelRes.value;
      const detail = `版本 ${info.model_version}；${info.exists ? `存在，${info.size_bytes ?? '—'} 字节` : '权重文件不存在'}；SHA-256 ${
        info.sha256 ? `${info.sha256.slice(0, 16)}…` : '—'
      }（${info.matches_expected ? '与期望一致' : '与期望不一致'}）`;
      items.push({
        name: '检测权重与 SHA-256',
        status: info.exists && info.matches_expected ? 'ok' : info.exists ? 'warn' : 'error',
        detail,
      });
    } else {
      items.push({ name: '检测权重与 SHA-256', status: 'error', detail: describeError(modelRes.reason) });
    }

    if (plotsRes.status === 'fulfilled') {
      const demoCount = plotsRes.value.filter((plot) => plot.isDemo).length;
      items.push({
        name: '示例数据（isDemo）',
        status: demoCount > 0 ? 'ok' : 'warn',
        detail:
          demoCount > 0
            ? `当前账号可见示例地块 ${demoCount} 个（isDemo=true），仅用于演示流程。`
            : '当前账号暂无示例地块；如需演示数据，可运行 npm run seed:demo（幂等，不覆盖已有业务记录）。',
      });
    } else {
      items.push({ name: '示例数据（isDemo）', status: 'error', detail: describeError(plotsRes.reason) });
    }

    setHealthItems(items);
    setHealthChecking(false);
  }, [user?.role]);

  useEffect(() => {
    void runHealthCheck();
  }, [runHealthCheck]);

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setNotice(null);
    const conf = Number(form.confThreshold);
    const iou = Number(form.iouThreshold);
    const width = Number(form.calibrationWidthMm);
    const height = Number(form.calibrationHeightMm);
    const cv = Number(form.cvThresholdPercent);
    if (!Number.isFinite(conf) || conf < 0.01 || conf > 0.99) {
      setFormError('置信度阈值 conf 应在 0.01–0.99 之间');
      return;
    }
    if (!Number.isFinite(iou) || iou < 0.01 || iou > 0.99) {
      setFormError('NMS IoU 阈值应在 0.01–0.99 之间');
      return;
    }
    if (!Number.isFinite(width) || width < 1 || width > 5000 || !Number.isFinite(height) || height < 1 || height > 5000) {
      setFormError('标定物宽高应在 1–5000 mm 之间');
      return;
    }
    if (!Number.isFinite(cv) || cv < 1 || cv > 100) {
      setFormError('样点代表性 CV 阈值应在 1–100 之间');
      return;
    }
    setSaving(true);
    try {
      const updated = await updateSettings({
        confThreshold: conf,
        iouThreshold: iou,
        calibrationWidthMm: width,
        calibrationHeightMm: height,
        cvThresholdPercent: cv,
      });
      setLoadState({ status: 'ready', data: updated });
      setForm(formFromSettings(updated));
      setNotice('设置已保存：检测页 / 采集页 / 代表性检查将在下次读取时使用新参数。');
    } catch (error) {
      setFormError(`保存设置失败：${describeError(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm('确认恢复默认设置？将把 conf=0.25、iou=0.6、标定物 210×297 mm、CV 阈值 15% 写回当前账号；不会删除任何业务记录。')) {
      return;
    }
    setResetting(true);
    setFormError(null);
    setNotice(null);
    try {
      const data = await resetDefaultSettings();
      setLoadState({ status: 'ready', data });
      setForm(formFromSettings(data));
      setNotice('已恢复默认设置（不影响地块、样点、采集、检测等业务记录）。');
    } catch (error) {
      setFormError(`恢复默认失败：${describeError(error)}`);
    } finally {
      setResetting(false);
    }
  };

  const handlePreviewClear = async () => {
    setPreviewing(true);
    setClearError(null);
    setClearNotice(null);
    setConfirmText('');
    try {
      const preview = await clearOwnRecords({ dryRun: true });
      setClearPreview(preview);
    } catch (error) {
      setClearError(`读取将清空条数失败：${describeError(error)}`);
    } finally {
      setPreviewing(false);
    }
  };

  const handleClear = async () => {
    if (!clearPreview) return;
    if (confirmText !== clearPreview.requiredConfirmText) {
      setClearError(`请输入完全一致的确认词“${clearPreview.requiredConfirmText}”`);
      return;
    }
    setClearing(true);
    setClearError(null);
    setClearNotice(null);
    try {
      const result = await clearOwnRecords({ confirm: confirmText });
      setClearPreview(result);
      setConfirmText('');
      setClearNotice(
        `已清空当前账号的业务记录：地块 ${result.counts.plots}、样点 ${result.counts.samplePoints}、采集 ${result.counts.captures}、检测结果 ${result.counts.detectionResults} 等。账号、品种与当前设置保留。`,
      );
    } catch (error) {
      setClearError(`清空记录失败：${describeError(error)}`);
    } finally {
      setClearing(false);
    }
  };

  const defaults = loadState.status === 'ready' ? loadState.data.defaults : null;
  const requiredText = clearPreview?.requiredConfirmText ?? '清空记录';
  const confirmMatches = clearPreview !== null && confirmText === requiredText && !clearing;

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="修订版 M5 · 系统设置"
        title="系统设置"
        lead="按账号维护检测与分析的默认参数：置信度阈值、NMS IoU 阈值、标定物宽高（mm）与样点代表性 CV 阈值。参数只对当前登录账号生效；本页同时提供组件自检、恢复默认设置与清空本人业务记录（需输入确认词，仅删除当前账号名下记录，保留账号、品种与当前设置）。"
        badge={<Badge tone="done">按用户隔离 · 默认 0.25 / 0.6 / 210 / 297 / 15%</Badge>}
      />

      <Card
        title="1. 默认参数"
        extra={
          loadState.status === 'ready' ? (
            <span className="card-extra-strong">最近更新：{loadState.data.updatedAt.slice(0, 19).replace('T', ' ')}</span>
          ) : undefined
        }
      >
        {loadState.status === 'loading' ? (
          <p className="state-panel" role="status">正在读取当前账号设置…</p>
        ) : null}
        {loadState.status === 'error' ? (
          <div className="state-panel state-panel-error" role="alert">
            <p>读取设置失败：{loadState.message}</p>
            <button className="button button-small" type="button" onClick={() => void loadSettings(true)}>重试</button>
          </div>
        ) : null}
        {loadState.status === 'ready' ? (
          <form onSubmit={(event) => void handleSave(event)}>
            <div className="form-grid">
              <label className="field">
                <span>置信度阈值 conf *</span>
                <input
                  type="number"
                  min="0.01"
                  max="0.99"
                  step="0.01"
                  value={form.confThreshold}
                  onChange={(event) => setForm((prev) => ({ ...prev, confThreshold: event.target.value }))}
                />
                <small>检测页运行 YOLOv8 推理时的默认 conf（0.01–0.99，默认 {defaults?.confThreshold ?? 0.25}）。</small>
              </label>
              <label className="field">
                <span>NMS IoU 阈值 *</span>
                <input
                  type="number"
                  min="0.01"
                  max="0.99"
                  step="0.01"
                  value={form.iouThreshold}
                  onChange={(event) => setForm((prev) => ({ ...prev, iouThreshold: event.target.value }))}
                />
                <small>检测页 NMS 去重默认 iou（0.01–0.99，默认 {defaults?.iouThreshold ?? 0.6}）。</small>
              </label>
              <label className="field">
                <span>标定物宽度（mm）*</span>
                <input
                  type="number"
                  min="1"
                  max="5000"
                  step="1"
                  value={form.calibrationWidthMm}
                  onChange={(event) => setForm((prev) => ({ ...prev, calibrationWidthMm: event.target.value }))}
                />
                <small>采集页标定时传 plane_width_m = 宽 / 1000（默认 {defaults?.calibrationWidthMm ?? 210} mm）。</small>
              </label>
              <label className="field">
                <span>标定物高度（mm）*</span>
                <input
                  type="number"
                  min="1"
                  max="5000"
                  step="1"
                  value={form.calibrationHeightMm}
                  onChange={(event) => setForm((prev) => ({ ...prev, calibrationHeightMm: event.target.value }))}
                />
                <small>采集页标定时传 plane_height_m = 高 / 1000（默认 {defaults?.calibrationHeightMm ?? 297} mm）。</small>
              </label>
              <label className="field">
                <span>样点代表性 CV 阈值（%）*</span>
                <input
                  type="number"
                  min="1"
                  max="100"
                  step="0.1"
                  value={form.cvThresholdPercent}
                  onChange={(event) => setForm((prev) => ({ ...prev, cvThresholdPercent: event.target.value }))}
                />
                <small>同地块、同生育期各样点穗密度变异系数超过该阈值时提示补拍（默认 {defaults?.cvThresholdPercent ?? 15}%）。</small>
              </label>
            </div>
            {formError ? <p className="error-text" role="alert">{formError}</p> : null}
            {notice ? <p className="ok-text" role="status">{notice}</p> : null}
            <div className="form-actions">
              <button className="button" type="submit" disabled={saving || resetting}>
                {saving ? '保存中…' : '保存设置'}
              </button>
              <button
                className="button button-ghost"
                type="button"
                disabled={saving || resetting}
                onClick={() => void handleReset()}
              >
                {resetting ? '恢复中…' : '恢复默认设置'}
              </button>
              <button
                className="button button-ghost"
                type="button"
                disabled={saving || resetting}
                onClick={() => void loadSettings(true)}
              >
                放弃修改并重新读取
              </button>
            </div>
          </form>
        ) : null}
      </Card>

      <Card
        title="2. 组件状态自检"
        className="section-card"
        extra={
          <button className="button button-small button-ghost" type="button" disabled={healthChecking} onClick={() => void runHealthCheck()}>
            {healthChecking ? '检查中…' : '重新检查'}
          </button>
        }
      >
        <p className="muted">
          读取 <code>/api/health</code>、设置与品种接口（数据库连通）、视觉服务 <code>/vision/health</code>、检测权重信息
          <code>/vision/api/v1/model</code>（权重存在与 SHA-256 匹配）以及当前账号可见的示例数据（isDemo）。完整的一键初始化与组件自检扩展见 M6。
        </p>
        <div className="table-wrap">
          <table className="status-table compact settings-health-table">
            <thead>
              <tr>
                <th>组件</th>
                <th>状态</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              {healthItems.map((item) => (
                <tr key={item.name}>
                  <td><strong>{item.name}</strong></td>
                  <td>{healthBadge(item.status)}</td>
                  <td>{item.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted table-footnote">
          当前账号：{user?.username ?? '—'}（{user?.role ?? '—'}）。权重状态仅反映视觉服务当前加载的权重；正式 GPU 120 轮结果归档以仓库 <code>experiments/</code> 为准。
        </p>
      </Card>

      <Card title="3. 清空本人业务记录（高风险 · 二次确认）" className="section-card">
        <p className="muted">
          调用 <code>POST /api/settings/clear-records</code>：先预览将删除条数（dry-run），再输入确认词“{requiredText}”后执行。
          仅删除当前登录账号名下的地块及其级联的样点、采集、检测结果、苗期/估产/倒伏记录；<strong>不会删除账号、品种字典、当前设置，也不会影响其他账号的数据</strong>。
          若当前账号名下有示例田块（isDemo），也会一并清空；需要恢复示例数据时可运行 <code>npm run seed:demo</code>。
        </p>
        <div className="form-actions settings-clear-actions">
          <button
            className="button button-small button-ghost"
            type="button"
            disabled={previewing || clearing}
            onClick={() => void handlePreviewClear()}
          >
            {previewing ? '统计中…' : clearPreview ? '重新预览将清空条数' : '预览将清空条数'}
          </button>
        </div>

        {clearPreview ? (
          <div className="settings-clear-panel">
            <div className="table-wrap">
              <table className="status-table compact">
                <thead>
                  <tr>
                    <th>业务表 / 记录类型</th>
                    <th>将清空条数（当前账号）</th>
                  </tr>
                </thead>
                <tbody>
                  {COUNT_LABELS.map((item) => (
                    <tr key={item.key}>
                      <td>{item.label}</td>
                      <td>{clearPreview.counts[item.key]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="field settings-confirm-field">
              <span>输入确认词以启用清空按钮：{requiredText}</span>
              <input
                type="text"
                value={confirmText}
                placeholder={`请输入：${requiredText}`}
                disabled={clearing}
                onChange={(event) => setConfirmText(event.target.value)}
              />
              <small>确认词必须与“{requiredText}”完全一致（不要带空格）；清空操作不可撤销。</small>
            </div>
            <div className="form-actions">
              <button
                className="button button-danger"
                type="button"
                disabled={!confirmMatches}
                onClick={() => void handleClear()}
              >
                {clearing ? '清空中…' : '确认清空当前账号业务记录'}
              </button>
              <button
                className="button button-ghost"
                type="button"
                disabled={clearing}
                onClick={() => {
                  setClearPreview(null);
                  setConfirmText('');
                  setClearError(null);
                }}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}

        {clearError ? <p className="error-text" role="alert">{clearError}</p> : null}
        {clearNotice ? <p className="ok-text" role="status">{clearNotice}</p> : null}
      </Card>
    </section>
  );
}
