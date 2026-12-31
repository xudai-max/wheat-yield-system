import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import { Badge, Card, PageHeader } from '../components/ui';
import { useAuth } from '../components/AuthProvider';
import { ApiError, createLodgingReport, fetchPlotLodgingReports, fetchPlots } from '../lib/api';
import type { PlotLodgingReportsResponse, PlotRecord } from '../lib/api';
import { formatLocalDateTime } from '../lib/exportUtils';
import { VisionApiError, detectLodging, fetchLodgingModelInfo } from '../lib/visionApi';
import type { LodgingDetectResponse, LodgingModelInfoResponse } from '../lib/visionApi';

interface UploadedLodgingImage {
  url: string;
  name: string;
  file: File;
  width: number;
  height: number;
}

type DetectState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string; statusCode?: number }
  | { status: 'done'; result: LodgingDetectResponse };

type ModelState =
  | { status: 'loading' }
  | { status: 'ready'; info: LodgingModelInfoResponse }
  | { status: 'error'; message: string };

type PlotsState =
  | { status: 'loading' }
  | { status: 'ready'; plots: PlotRecord[] }
  | { status: 'error'; message: string };

type HistoryState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: PlotLodgingReportsResponse };

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const LEVELS = ['未倒伏', '轻度', '中度', '重度'] as const;

async function sha256Hex(file: File): Promise<string | null> {
  try {
    if (!window.crypto?.subtle) return null;
    const buffer = await file.arrayBuffer();
    const digest = await window.crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

function levelClass(level: string): string {
  if (level === '未倒伏') return 'level-none';
  if (level === '轻度') return 'level-light';
  if (level === '中度') return 'level-moderate';
  if (level === '重度') return 'level-heavy';
  return 'level-none';
}

function formatMetric(value: number | null | undefined, digits = 3): string {
  return value == null || Number.isNaN(value) ? '—' : value.toFixed(digits);
}

export default function LodgingPage() {
  const { user } = useAuth();
  const [image, setImage] = useState<UploadedLodgingImage | null>(null);
  const [imageHash, setImageHash] = useState<string | null>(null);
  const [detectState, setDetectState] = useState<DetectState>({ status: 'idle' });
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [modelState, setModelState] = useState<ModelState>({ status: 'loading' });
  const [plotsState, setPlotsState] = useState<PlotsState>({ status: 'loading' });
  const [plotId, setPlotId] = useState('');
  const [historyPlotId, setHistoryPlotId] = useState('');
  const [historyReload, setHistoryReload] = useState(0);
  const [historyState, setHistoryState] = useState<HistoryState>({ status: 'idle' });
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const hashSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    fetchLodgingModelInfo()
      .then((info) => {
        if (!cancelled) setModelState({ status: 'ready', info });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setModelState({
            status: 'error',
            message:
              error instanceof VisionApiError
                ? `${error.message}${error.status ? `（HTTP ${error.status}）` : ''}`
                : error instanceof Error
                  ? error.message
                  : '无法读取倒伏模型信息',
          });
        }
      });
    fetchPlots()
      .then((plots) => {
        if (cancelled) return;
        setPlotsState({ status: 'ready', plots });
        const writable = user?.role === 'ADMIN' ? plots : plots.filter((plot) => plot.ownerId === user?.id);
        const first = plots.length > 0 ? String(plots[0].id) : '';
        setHistoryPlotId((prev) => (prev && plots.some((plot) => String(plot.id) === prev) ? prev : first));
        setPlotId((prev) => (prev && writable.some((plot) => String(plot.id) === prev) ? prev : writable.length > 0 ? String(writable[0].id) : ''));
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setPlotsState({
            status: 'error',
            message: error instanceof Error ? error.message : '无法加载地块列表',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.role]);

  useEffect(() => {
    if (!historyPlotId) {
      setHistoryState({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setHistoryState({ status: 'loading' });
    fetchPlotLodgingReports(Number(historyPlotId))
      .then((data) => {
        if (!cancelled) setHistoryState({ status: 'ready', data });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setHistoryState({
          status: 'error',
          message:
            error instanceof ApiError
              ? `${error.message}${error.status ? `（HTTP ${error.status}）` : ''}`
              : error instanceof Error
                ? error.message
                : '倒伏查勘记录查询失败',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [historyPlotId, historyReload]);

  useEffect(
    () => () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    },
    [],
  );

  const result = detectState.status === 'done' ? detectState.result : null;
  const historyData = historyState.status === 'ready' ? historyState.data : null;
  const writablePlots =
    plotsState.status === 'ready'
      ? user?.role === 'ADMIN'
        ? plotsState.plots
        : plotsState.plots.filter((plot) => plot.ownerId === user?.id)
      : [];
  const hasWritablePlotSelected = writablePlots.some((plot) => String(plot.id) === plotId);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadError(null);
    setSaveMessage(null);
    if (!file.type.startsWith('image/')) {
      setUploadError('请选择图片文件（JPG / PNG / TIFF 等）');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError(`图片过大（${(file.size / 1024 / 1024).toFixed(1)} MB），请压缩到 20 MB 以内`);
      return;
    }
    const url = URL.createObjectURL(file);
    const probe = new Image();
    probe.onload = () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = url;
      setImage({ url, name: file.name, file, width: probe.naturalWidth, height: probe.naturalHeight });
      setDetectState({ status: 'idle' });
      setImageHash(null);
      const seq = ++hashSeqRef.current;
      void sha256Hex(file).then((hash) => {
        if (hashSeqRef.current === seq) setImageHash(hash);
      });
    };
    probe.onerror = () => {
      URL.revokeObjectURL(url);
      setUploadError('图片无法解码，请更换文件');
    };
    probe.src = url;
  };

  const runDetect = async () => {
    if (!image) return;
    setDetectState({ status: 'loading' });
    setSaveMessage(null);
    try {
      const res = await detectLodging(image.file);
      setDetectState({ status: 'done', result: res });
    } catch (error) {
      const detail =
        error instanceof VisionApiError
          ? `${error.message}（HTTP ${error.status || 0}）`
          : error instanceof Error
            ? error.message
            : '倒伏评估请求失败';
      setDetectState({ status: 'error', message: detail, statusCode: error instanceof VisionApiError ? error.status : undefined });
    }
  };

  const handleSave = async () => {
    if (!result || !image || !imageHash) return;
    const numericPlotId = Number(plotId);
    if (!Number.isInteger(numericPlotId) || numericPlotId <= 0) {
      setSaveMessage({ tone: 'error', text: '请先选择要关联的地块' });
      return;
    }
    setSaving(true);
    setSaveMessage(null);
    try {
      const imagePath = `browser-upload://${encodeURIComponent(image.name)}`.slice(0, 255);
      const saved = await createLodgingReport({
        plotId: numericPlotId,
        imagePath,
        imageHash,
        width: result.image_width,
        height: result.image_height,
        modelVersion: result.model_version,
        lodgingRate: result.lodging_rate,
        level: result.level,
        meanConfidence: result.confidence,
        gridRows: result.grid_rows,
        gridCols: result.grid_cols,
        tiles: result.tiles.map((tile) => ({
          tileIndex: tile.tile_index,
          row: tile.row,
          col: tile.col,
          bbox: [tile.bbox[0], tile.bbox[1], tile.bbox[2], tile.bbox[3]],
          predictedClass: tile.predicted_class,
          confidence: tile.confidence,
          probabilities: tile.probabilities,
        })),
      });
      setSaveMessage({
        tone: 'ok',
        text: `已保存倒伏查勘记录：capture #${saved.captureId}，lodging_report #${saved.report.id}；等级「${saved.report.level}」，倒伏率估算 ${saved.report.lodgingRate.toFixed(2)}%，图像指纹 ${saved.report.imageFingerprint.slice(0, 12)}…。${saved.rateNote}`,
      });
      setHistoryPlotId(plotId);
      setHistoryReload((value) => value + 1);
    } catch (error) {
      const detail =
        error instanceof ApiError
          ? `${error.message}${error.status ? `（HTTP ${error.status}）` : ''}`
          : error instanceof Error
            ? error.message
            : '未知错误';
      setSaveMessage({ tone: 'error', text: `保存失败：${detail}` });
    } finally {
      setSaving(false);
    }
  };

  const modelBadge = (() => {
    if (modelState.status === 'loading') return <Badge tone="pending">读取倒伏模型…</Badge>;
    if (modelState.status === 'error') return <Badge tone="danger">倒伏模型不可用</Badge>;
    if (!modelState.info.exists) return <Badge tone="danger">E5 权重未找到</Badge>;
    return <Badge tone="done">E5 倒伏权重就绪</Badge>;
  })();

  const detectBadge = (() => {
    if (detectState.status === 'loading') return <Badge tone="partial">正在评估倒伏…</Badge>;
    if (detectState.status === 'error') return <Badge tone="danger">评估失败</Badge>;
    if (detectState.status === 'done') return <Badge tone="done">评估完成</Badge>;
    return <Badge tone="pending">等待上传与评估</Badge>;
  })();

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="M7 · 倒伏评估（E5 扩展原型）"
        title="倒伏评估与查勘记录"
        lead="上传受灾地块俯拍图，调用视觉服务 POST /api/v1/detect-lodging，按 4×1 网格切分并用 YOLOv8n-cls 对每个图块分类，汇总输出四级等级与倒伏率估算；确认后可把查勘记录（含图像 SHA-256 指纹）保存到 lodging_reports，防止同一图像重复提交。"
        badge={
          <div className="header-badges">
            {modelBadge}
            {detectBadge}
          </div>
        }
      />

      <Card title="原型口径与使用边界（请先阅读）" className="section-card">
        <p className="muted">
          <strong>本模块为 E5 扩展原型，不是生产级查勘系统：</strong>公开数据来自 Zenodo 3952422（DOI 10.5281/zenodo.3952422，CC BY 4.0，
          澳大利亚小麦倒伏评估数据集）；受下载带宽限制只使用 1248 张图像的分层抽样子集 <strong>300 张</strong>（未倒伏 90 / 轻度 40 / 中度 85 / 重度 85，
          按 70/15/15 分为 208 训练 / 46 验证 / 46 测试），图像为俯拍冠层近景（原图约 1544×371），标签为图像级 Grade 弱标注，
          切出的 4 个图块继承同一图像标签，<strong>数据集中没有图块级倒伏真值</strong>。
        </p>
        <p className="muted">
          算法口径：4×1 网格切分 + YOLOv8n-cls 图块分类，四块平均概率最大类为四级等级（未倒伏 / 轻度 / 中度 / 重度）；
          <strong>倒伏率为等级对应的训练集经验面积映射估算</strong>（未倒伏记 0，其余等级在非未倒伏类概率上加权），
          不是像素级倒伏面积实测。样本量小、无图块级标注，仅用于原型验证，不代表全量数据或国内麦田泛化精度，
          <strong>不替代保险公司现场查勘结论</strong>。
        </p>
        <p className="muted">
          已实现：视觉服务模型信息 / 倒伏评估接口、查勘记录落库（captures + lodging_reports）、图像 SHA-256 指纹唯一约束防重复用图、按地块查询历史记录。
          <strong>尚未实现：PDF 查勘报表导出</strong>（数据库 pdfPath 字段保留，前端如实标注“PDF 尚未实现”）。
        </p>
      </Card>

      <div className="detection-grid">
        <Card
          title="1. 上传受灾地块图像并评估"
          extra={
            <span className="card-extra-strong">
              {image ? `${image.width} × ${image.height} px` : '未选择图片'}
            </span>
          }
        >
          <div className="capture-controls">
            <label className="button button-small" htmlFor="lodging-file-input">
              {image ? '更换图片' : '选择受灾地块图像'}
            </label>
            <input
              id="lodging-file-input"
              className="visually-hidden"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
            />
            <button
              className="button button-small"
              type="button"
              disabled={!image || detectState.status === 'loading'}
              onClick={() => void runDetect()}
            >
              {detectState.status === 'loading' ? '评估中…' : '运行倒伏评估'}
            </button>
          </div>

          {uploadError ? (
            <p className="error-text" role="alert">
              {uploadError}
            </p>
          ) : null}

          {detectState.status === 'error' ? (
            <p className="error-text" role="alert">
              评估失败：{detectState.message}
              {detectState.statusCode ? `（HTTP ${detectState.statusCode}）` : ''}
            </p>
          ) : null}

          {detectState.status === 'loading' ? (
            <p className="state-panel" role="status" aria-live="polite">
              正在调用 POST /api/v1/detect-lodging（4×1 网格切分 + YOLOv8n-cls CPU 推理；首次请求需加载模型，可能稍慢）…
            </p>
          ) : null}

          {!image ? (
            <div className="upload-empty">
              <p>尚未选择图片</p>
              <p className="muted">
                点击“选择受灾地块图像”上传本地 JPG / PNG / TIFF（≤ 20 MB）。可使用 Zenodo 3952422 公开样例图（非本人田间实拍，
                演示时请如实标注来源）；图像尺寸任意，服务端会按 4×1 网格等分切块。
              </p>
            </div>
          ) : null}

          {image && !result ? (
            <div className="detection-preview">
              <img src={image.url} alt={`待评估倒伏图像：${image.name}`} />
              <p className="muted capture-meta">
                已选图片：{image.name}。{detectState.status === 'idle' ? '点击“运行倒伏评估”调用视觉服务。' : ''}
              </p>
            </div>
          ) : null}

          {image && result ? (
            <>
              <p className="muted capture-meta">
                4×1 网格切分覆盖示意（{result.grid_rows} 行 × {result.grid_cols} 列，共 {result.tiles.length} 个图块）：
                绿框=未倒伏，黄框=轻度，橙框=中度，红框=重度；框内显示图块预测类别与置信度。
              </p>
              <div className="lodging-stage" data-testid="lodging-grid">
                <img src={image.url} alt={`倒伏评估网格覆盖图：${image.name}`} />
                {result.tiles.map((tile) => {
                  const [x1, y1, x2, y2] = tile.bbox;
                  return (
                    <div
                      key={tile.tile_index}
                      className={`lodging-grid-box ${levelClass(tile.predicted_class)}`}
                      style={{
                        left: `${(x1 / result.image_width) * 100}%`,
                        top: `${(y1 / result.image_height) * 100}%`,
                        width: `${((x2 - x1) / result.image_width) * 100}%`,
                        height: `${((y2 - y1) / result.image_height) * 100}%`,
                      }}
                      title={`图块 ${tile.tile_index + 1}：${tile.predicted_class}（${(tile.confidence * 100).toFixed(1)}%）`}
                    >
                      <span>
                        图块 {tile.tile_index + 1} · {tile.predicted_class} {Math.round(tile.confidence * 100)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </Card>

        <div className="detection-side">
          <Card title="2. 倒伏评估结果与查勘记录" extra={<span className="card-extra-strong">E5 原型 · 非保险查勘结论</span>}>
            {detectState.status === 'idle' ? (
              <p className="state-panel" role="status">
                尚未运行评估。上传图片并点击“运行倒伏评估”后，这里显示四级等级、倒伏率估算、网格图块概率，并可将本次查勘记录保存到所选地块。
              </p>
            ) : null}

            {detectState.status === 'loading' ? (
              <p className="state-panel" role="status" aria-live="polite">
                等待视觉服务返回网格图块预测与倒伏率估算…
              </p>
            ) : null}

            {detectState.status === 'error' ? (
              <p className="state-panel state-panel-error" role="alert">
                未得到倒伏评估结果，结果区保持为空，不展示示例数字。请确认视觉服务已在 8000 端口启动且 E5 权重存在。
              </p>
            ) : null}

            {result ? (
              <>
                <div className="count-grid">
                  <div className="count-tile count-tile-accent">
                    <span>预测倒伏等级</span>
                    <strong data-testid="lodging-level">{result.level}</strong>
                    <small>四级等级：未倒伏 / 轻度 / 中度 / 重度</small>
                  </div>
                  <div className="count-tile">
                    <span>倒伏率估算</span>
                    <strong data-testid="lodging-rate">{result.lodging_rate.toFixed(2)}%</strong>
                    <small>等级-经验面积映射估算，非像素级面积实测</small>
                  </div>
                </div>

                <dl className="detail-list">
                  <div>
                    <dt>模型版本</dt>
                    <dd>{result.model_version}</dd>
                  </div>
                  <div>
                    <dt>网格 / 图块</dt>
                    <dd>
                      {result.grid_rows}×{result.grid_cols} 网格 · {result.tiles.length} 块（原图 {result.image_width}×{result.image_height} px）
                    </dd>
                  </div>
                  <div>
                    <dt>图像级置信度 / 推理耗时</dt>
                    <dd>
                      {(result.confidence * 100).toFixed(1)}% · {result.elapsed_ms.toFixed(1)} ms（CPU）
                    </dd>
                  </div>
                  <div>
                    <dt>图像级类别概率</dt>
                    <dd>
                      {LEVELS.map((level) => `${level} ${((result.probabilities[level] ?? 0) * 100).toFixed(1)}%`).join(' · ')}
                    </dd>
                  </div>
                  <div>
                    <dt>图像指纹（SHA-256）</dt>
                    <dd>{imageHash ? `${imageHash.slice(0, 16)}…` : '浏览器无法计算（crypto.subtle 不可用）'}</dd>
                  </div>
                </dl>

                <div className="table-scroll">
                  <table className="status-table compact detections-table">
                    <thead>
                      <tr>
                        <th>图块</th>
                        <th>位置（行,列）</th>
                        <th>预测类别</th>
                        <th>置信度</th>
                        <th>未倒伏 / 轻度 / 中度 / 重度概率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.tiles.map((tile) => (
                        <tr key={tile.tile_index}>
                          <td>#{tile.tile_index + 1}</td>
                          <td>
                            {tile.row + 1}, {tile.col + 1}
                          </td>
                          <td>{tile.predicted_class}</td>
                          <td>{(tile.confidence * 100).toFixed(1)}%</td>
                          <td>
                            {LEVELS.map((level) => `${((tile.probabilities[level] ?? 0) * 100).toFixed(1)}%`).join(' / ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <label className="field">
                  <span>关联地块（保存查勘记录用）</span>
                  <select
                    value={plotId}
                    disabled={plotsState.status !== 'ready' || writablePlots.length === 0}
                    onChange={(event) => setPlotId(event.target.value)}
                  >
                    <option value="">
                      {plotsState.status === 'loading'
                        ? '正在加载地块…'
                        : plotsState.status === 'error'
                          ? '地块列表不可用'
                          : writablePlots.length === 0
                            ? '当前账号名下暂无地块'
                            : '请选择地块'}
                    </option>
                    {plotsState.status === 'ready'
                      ? writablePlots.map((plot) => (
                          <option key={plot.id} value={plot.id}>
                            {plot.code} · {plot.name}
                            {user?.role === 'ADMIN' && plot.owner ? `（${plot.owner.username}）` : ''}
                          </option>
                        ))
                      : null}
                  </select>
                </label>
                {plotsState.status === 'ready' && writablePlots.length === 0 ? (
                  <p className="error-text" role="alert">
                    {user?.role === 'ADMIN'
                      ? '当前系统暂无地块，请先到“地块建档”创建地块。'
                      : '当前账号名下暂无地块：农技人员可查看全部地块，但只有对本人名下地块才有写入权限；请先到“地块建档”新建自己的地块，或切换管理员账号保存到任意地块。'}
                  </p>
                ) : null}
                <p className="block-hint">
                  保存前请确认：倒伏率估算与等级由模型结合图块分类结果映射得到，仅供田间管理参考，不替代保险公司或农技人员现场查勘结论；同一图像指纹只能生成一条查勘记录（重复提交会返回 HTTP 409）。
                </p>
                {saveMessage ? (
                  <p className={saveMessage.tone === 'ok' ? 'ok-text' : 'error-text'} role="status">
                    {saveMessage.text}
                  </p>
                ) : null}
                <div className="form-actions">
                  <button
                    className="button"
                    type="button"
                    disabled={
                      !result ||
                      !imageHash ||
                      saving ||
                      plotsState.status !== 'ready' ||
                      writablePlots.length === 0 ||
                      !hasWritablePlotSelected
                    }
                    onClick={() => void handleSave()}
                  >
                    {saving ? '保存中…' : '保存倒伏查勘记录'}
                  </button>
                </div>
              </>
            ) : null}
          </Card>

          <Card title="3. 已保存倒伏查勘记录（按地块）" className="section-card">
            <p className="muted">
              读取服务端 <code>GET /api/plots/:id/lodging-reports</code>（captures + lodging_reports 已落库记录），展示最近 5 条。
            </p>
            <label className="field detection-history-select">
              <span>选择地块</span>
              <select
                value={historyPlotId}
                disabled={plotsState.status !== 'ready' || plotsState.plots.length === 0}
                onChange={(event) => setHistoryPlotId(event.target.value)}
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

            {plotsState.status === 'error' ? (
              <p className="error-text" role="alert">
                无法加载地块列表：{plotsState.message}
              </p>
            ) : null}
            {plotsState.status === 'ready' && plotsState.plots.length === 0 ? (
              <p className="block-hint">数据库里还没有地块记录，无法查询倒伏查勘记录。</p>
            ) : null}
            {historyState.status === 'loading' ? (
              <p className="state-panel" role="status" aria-live="polite">
                正在读取倒伏查勘记录…
              </p>
            ) : null}
            {historyState.status === 'error' ? (
              <>
                <p className="error-text" role="alert">
                  {historyState.message}
                </p>
                <div className="form-actions">
                  <button className="button button-small button-ghost" type="button" onClick={() => setHistoryReload((v) => v + 1)}>
                    重试
                  </button>
                </div>
              </>
            ) : null}
            {historyState.status === 'ready' && historyState.data.records.length === 0 ? (
              <p className="block-hint">
                地块「{historyState.data.plot.code} · {historyState.data.plot.name}」暂无已保存的倒伏查勘记录。
              </p>
            ) : null}
            {historyData && historyData.records.length > 0 ? (
              <>
                <p className="muted">
                  地块 {historyData.plot.code} · {historyData.plot.name}：共 {historyData.records.length} 条倒伏查勘记录（按保存时间倒序，显示最近{' '}
                  {Math.min(5, historyData.records.length)} 条）。
                </p>
                <div className="table-scroll">
                  <table className="status-table compact detections-table">
                    <thead>
                      <tr>
                        <th>采集 / 记录</th>
                        <th>时间</th>
                        <th>模型版本</th>
                        <th>倒伏率估算</th>
                        <th>等级</th>
                        <th>图像指纹</th>
                        <th>PDF 查勘报表</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyData.records.slice(0, 5).map((record) => (
                        <tr key={record.reportId}>
                          <td>
                            #{record.captureId} / #{record.reportId}
                          </td>
                          <td>{formatLocalDateTime(record.createdAt)}</td>
                          <td>{record.modelVersion ?? '—'}</td>
                          <td>{record.lodgingRate.toFixed(2)}%</td>
                          <td>{record.level}</td>
                          <td>{record.imageFingerprint.slice(0, 12)}…</td>
                          <td>{record.pdfAvailable ? '可下载' : '尚未实现'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="block-hint">{historyData.rateNote}</p>
              </>
            ) : null}
          </Card>

          <Card title="模型信息与原型边界" className="section-card">
            {modelState.status === 'loading' ? <p className="muted">正在读取 /api/v1/lodging/model…</p> : null}
            {modelState.status === 'error' ? <p className="error-text">{modelState.message}</p> : null}
            {modelState.status === 'ready' ? (
              <>
                <dl className="detail-list">
                  <div>
                    <dt>模型版本</dt>
                    <dd>{modelState.info.model_version}</dd>
                  </div>
                  <div>
                    <dt>权重文件</dt>
                    <dd>
                      {modelState.info.exists ? '本机权重存在' : '未找到权重'} · {modelState.info.size_bytes != null ? `${(modelState.info.size_bytes / 1024 / 1024).toFixed(2)} MB` : '—'} ·{' '}
                      {modelState.info.sha256 ? `${modelState.info.sha256.slice(0, 16)}…` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>网格 / 输入尺寸</dt>
                    <dd>
                      {modelState.info.grid_rows}×{modelState.info.grid_cols} 网格 · imgsz {modelState.info.imgsz}
                    </dd>
                  </div>
                  <div>
                    <dt>类别与经验面积均值</dt>
                    <dd>
                      {LEVELS.map((level) => `${level} ${(modelState.info.class_mean_area[level] ?? 0).toFixed(1)}%`).join(' / ')}
                      （未倒伏固定 0）
                    </dd>
                  </div>
                </dl>
                {modelState.info.test_metrics ? (
                  <p className="block-hint">
                    独立测试集（46 张，未参与训练与模型选择）四分类：准确率 {formatMetric(modelState.info.test_metrics.accuracy)}，macro-F1{' '}
                    {formatMetric(modelState.info.test_metrics.macro_f1)}，Cohen's Kappa {formatMetric(modelState.info.test_metrics.cohen_kappa)}，倒伏率 MAE{' '}
                    {formatMetric(modelState.info.test_metrics.lodging_rate_mae, 2)} 个百分点。验证集（46 张）准确率 {formatMetric(modelState.info.val_metrics?.accuracy)}；
                    小样本原型，仅流程验证。
                  </p>
                ) : null}
                <p className="block-hint">{modelState.info.scope_note}</p>
              </>
            ) : null}
          </Card>
        </div>
      </div>
    </section>
  );
}
