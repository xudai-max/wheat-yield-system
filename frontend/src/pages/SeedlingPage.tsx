import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Link } from 'react-router-dom';

import DetectionOverlay from '../components/DetectionOverlay';
import type { DetectBoxItem, DetectTool } from '../components/DetectionOverlay';
import { Badge, Card, PageHeader } from '../components/ui';
import { ApiError, createSeedlingRecord, fetchPlotSeedlings, fetchPlots } from '../lib/api';
import type { PlotRecord, PlotSeedlingsResponse } from '../lib/api';
import { formatLocalDateTime } from '../lib/exportUtils';
import {
  VisionApiError,
  detectSeedlings,
  fetchSeedlingModelInfo,
  loadCalibrationSession,
} from '../lib/visionApi';
import type { SeedlingDetectResponse, SeedlingModelInfoResponse } from '../lib/visionApi';

interface UploadedSeedlingImage {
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
  | { status: 'done'; result: SeedlingDetectResponse };

type ModelState =
  | { status: 'loading' }
  | { status: 'ready'; info: SeedlingModelInfoResponse }
  | { status: 'error'; message: string };

type PlotsState =
  | { status: 'loading' }
  | { status: 'ready'; plots: PlotRecord[] }
  | { status: 'error'; message: string };

type HistoryState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: PlotSeedlingsResponse };

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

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

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export default function SeedlingPage() {
  const [image, setImage] = useState<UploadedSeedlingImage | null>(null);
  const [imageHash, setImageHash] = useState<string | null>(null);
  const [detectState, setDetectState] = useState<DetectState>({ status: 'idle' });
  const [boxes, setBoxes] = useState<DetectBoxItem[]>([]);
  const [tool, setTool] = useState<DetectTool>('browse');
  const [conf, setConf] = useState('0.8');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [modelState, setModelState] = useState<ModelState>({ status: 'loading' });
  const [plotsState, setPlotsState] = useState<PlotsState>({ status: 'loading' });
  const [calibration] = useState(() => loadCalibrationSession());
  const [areaInput, setAreaInput] = useState('');
  const [areaHint, setAreaHint] = useState<string | null>(null);
  const [plotId, setPlotId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [historyPlotId, setHistoryPlotId] = useState('');
  const [historyState, setHistoryState] = useState<HistoryState>({ status: 'idle' });
  const [historyReload, setHistoryReload] = useState(0);
  const objectUrlRef = useRef<string | null>(null);
  const manualSeqRef = useRef(1);
  const hashSeqRef = useRef(0);
  const confDirtyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    fetchSeedlingModelInfo()
      .then((info) => {
        if (!cancelled) {
          setModelState({ status: 'ready', info });
          if (!confDirtyRef.current) setConf(String(info.default_threshold));
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setModelState({
            status: 'error',
            message: error instanceof Error ? error.message : '无法读取叶尖模型信息',
          });
        }
      });
    fetchPlots()
      .then((plots) => {
        if (cancelled) return;
        setPlotsState({ status: 'ready', plots });
        const first = plots.length > 0 ? String(plots[0].id) : '';
        setHistoryPlotId((prev) => (prev && plots.some((plot) => String(plot.id) === prev) ? prev : first));
        setPlotId((prev) => (prev && plots.some((plot) => String(plot.id) === prev) ? prev : first));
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
    if (!historyPlotId) {
      setHistoryState({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setHistoryState({ status: 'loading' });
    fetchPlotSeedlings(Number(historyPlotId))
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
                : '叶尖计数记录查询失败',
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
  const modelBoxCount = boxes.filter((box) => box.source === 'model').length;
  const manualBoxCount = boxes.length - modelBoxCount;
  const removedCount = result ? Math.max(0, result.detected_count - modelBoxCount) : 0;
  const correctedCount = boxes.length;

  const calibrationMatches = Boolean(
    calibration &&
      result &&
      calibration.imageWidth === result.image_width &&
      calibration.imageHeight === result.image_height,
  );
  const areaNum = Number(areaInput);
  const areaM2 = Number.isFinite(areaNum) && areaNum > 0 ? areaNum : null;
  const areaIsFromCalibration =
    calibrationMatches && calibration != null && areaM2 != null && Math.abs(areaM2 - calibration.coverageAreaM2) < 1e-9;
  const leafTipsPerM2 = result && areaM2 != null ? correctedCount / areaM2 : null;

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadError(null);
    setSaveMessage(null);
    setAreaHint(null);
    if (!file.type.startsWith('image/')) {
      setUploadError('请选择图片文件（JPG / PNG 等）');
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
      setBoxes([]);
      setTool('browse');
      setImageHash(null);
      if (calibration && (calibration.imageWidth !== probe.naturalWidth || calibration.imageHeight !== probe.naturalHeight)) {
        setAreaInput('');
        setAreaHint(
          `当前图片尺寸 ${probe.naturalWidth}×${probe.naturalHeight} 与采集页标定图片 ${calibration.imageWidth}×${calibration.imageHeight} 不一致，不套用标定面积；可重新去采集页标定，或在下方手动填写覆盖面积 S（原型演示）。`,
        );
      } else if (calibration) {
        setAreaInput(String(calibration.coverageAreaM2));
      }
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
    const confNum = Number(conf);
    if (!Number.isFinite(confNum) || confNum <= 0 || confNum > 1) {
      setDetectState({ status: 'error', message: '叶尖分类概率阈值 conf 应在 (0, 1] 内' });
      return;
    }
    setDetectState({ status: 'loading' });
    setSaveMessage(null);
    setTool('browse');
    try {
      const res = await detectSeedlings(image.file, { conf: confNum });
      setDetectState({ status: 'done', result: res });
      setBoxes(
        res.boxes.map((box, index) => ({
          id: `model-${index}`,
          x1: box[0],
          y1: box[1],
          x2: box[2],
          y2: box[3],
          conf: box[4],
          source: 'model' as const,
        })),
      );
    } catch (error) {
      setDetectState({
        status: 'error',
        message: error instanceof Error ? error.message : '叶尖检测请求失败',
        statusCode: error instanceof VisionApiError ? error.status : undefined,
      });
    }
  };

  const handleAddBox = (point: [number, number]) => {
    if (!result) return;
    const width = result.image_width;
    const height = result.image_height;
    const half = Math.max(8, 0.02 * Math.min(width, height));
    setBoxes((prev) => [
      ...prev,
      {
        id: `manual-${manualSeqRef.current++}`,
        x1: round2(Math.max(0, point[0] - half)),
        y1: round2(Math.max(0, point[1] - half)),
        x2: round2(Math.min(width, point[0] + half)),
        y2: round2(Math.min(height, point[1] + half)),
        conf: null,
        source: 'manual',
      },
    ]);
  };

  const handleRemoveBox = (id: string) => {
    setBoxes((prev) => prev.filter((box) => box.id !== id));
  };

  const handleResetCorrections = () => {
    if (!result) return;
    setBoxes(
      result.boxes.map((box, index) => ({
        id: `model-${index}`,
        x1: box[0],
        y1: box[1],
        x2: box[2],
        y2: box[3],
        conf: box[4],
        source: 'model' as const,
      })),
    );
    setTool('browse');
  };

  const handleSave = async () => {
    if (!result || !image || !imageHash) return;
    const numericPlotId = Number(plotId);
    if (!Number.isInteger(numericPlotId) || numericPlotId <= 0) {
      setSaveMessage({ tone: 'error', text: '请先选择要关联的地块' });
      return;
    }
    if (areaM2 == null) {
      setSaveMessage({ tone: 'error', text: '请填写有效的覆盖面积 S（m²），叶尖密度需要按面积换算' });
      return;
    }
    setSaving(true);
    setSaveMessage(null);
    try {
      const imagePath = `browser-upload://${encodeURIComponent(image.name)}`.slice(0, 255);
      const saved = await createSeedlingRecord({
        plotId: numericPlotId,
        imagePath,
        imageHash,
        width: result.image_width,
        height: result.image_height,
        coverageAreaM2: areaM2,
        rawCount: result.detected_count,
        correctedCount,
        modelVersion: result.model_version,
        meanConfidence: result.mean_confidence,
        areaSource: areaIsFromCalibration ? 'CALIBRATION' : 'MANUAL',
      });
      setSaveMessage({
        tone: 'ok',
        text: `已保存苗期叶尖计数记录：capture #${saved.captureId}，seedling_record #${saved.seedlingRecord.id}；叶尖密度 ${saved.seedlingRecord.leafTipsPerM2?.toFixed(2) ?? '—'} 个/m²，参考档「${saved.seedlingRecord.seedlingGrade}」。${saved.countBasisNote}`,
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
    if (modelState.status === 'loading') return <Badge tone="pending">读取叶尖模型…</Badge>;
    if (modelState.status === 'error') return <Badge tone="danger">叶尖模型不可用</Badge>;
    if (!modelState.info.exists) return <Badge tone="danger">C1 权重未找到</Badge>;
    return <Badge tone="done">C1 叶尖权重就绪</Badge>;
  })();

  const detectBadge = (() => {
    if (detectState.status === 'loading') return <Badge tone="partial">正在检测叶尖…</Badge>;
    if (detectState.status === 'error') return <Badge tone="danger">检测失败</Badge>;
    if (detectState.status === 'done') return <Badge tone="done">检测完成</Badge>;
    return <Badge tone="pending">等待上传与检测</Badge>;
  })();

  const historyData = historyState.status === 'ready' ? historyState.data : null;
  const areaSourceLabel = areaIsFromCalibration
    ? `采集页 A4 标定（${calibration?.imageName ?? '会话标定'}，S=${calibration?.coverageAreaM2.toFixed(4)} m²）`
    : areaM2 != null
      ? '手动输入（原型流程演示；正式场景请到采集页完成 A4 标定）'
      : '未提供';

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="M5 · 苗期叶尖计数（C1 原型）"
        title="苗期叶尖计数"
        lead="上传苗期俯拍图，调用视觉服务 POST /api/v1/detect-seedling 对叶尖做检测与计数，支持人工补漏删误，再除以覆盖面积 S 换算苗期叶尖密度（个/m²）。口径提醒：一株小麦有多个叶尖，本页输出不能宣称或换算为基本苗株数，也不进入亩穗数/估产公式。"
        badge={
          <div className="header-badges">
            {modelBadge}
            {detectBadge}
          </div>
        }
      />

      <Card title="口径说明（请先阅读）" className="section-card">
        <p className="muted">
          <strong>本模块为 C1 小样本原型：</strong>参考公开数据集 LeafTip-RN（The-Zhou-Lab/LeafTip-RN，MIT；
          EBI BioImage Archive S-BIAD2891 测试集样例）的叶尖点标注训练“绿色骨架端点候选 + 轻量 CNN 图像块分类”叶尖计数原型，
          只用于验证“上传 → 检测 → 人工修正 → seedling_records 落库 → 多期对比展示”的完整链路。训练样本量有限（16 张，12 训练 / 4 验证），
          高置信度阈值下只能找回部分叶尖，需结合人工补漏/删误，不代表全量数据或国内麦田泛化精度。
        </p>
        <p className="muted">
          指标口径：<strong>苗期叶尖数（个/m²）= 修正后叶尖计数 ÷ 覆盖面积 S</strong>；不是“基本苗（株/m²）”，
          不能直接与农艺基本苗标准或亩穗数公式对接。保存后记录在 seedling_records，并在
          <Link className="inline-link" to="/trend">
            {' '}
            多期长势对比{' '}
          </Link>
          中作为“苗期叶尖”期次展示。
        </p>
      </Card>

      <div className="detection-grid">
        <Card
          title="1. 上传苗期图像并检测叶尖"
          extra={
            <span className="card-extra-strong">
              {image ? `${image.width} × ${image.height} px` : '未选择图片'}
            </span>
          }
        >
          <div className="capture-controls">
            <label className="button button-small" htmlFor="seedling-file-input">
              {image ? '更换图片' : '选择苗期图像'}
            </label>
            <input
              id="seedling-file-input"
              className="visually-hidden"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
            />
            <label className="inline-field">
              <span>conf</span>
              <input
                type="number"
                min="0.01"
                max="1"
                step="0.01"
                value={conf}
                onChange={(e) => {
                  confDirtyRef.current = true;
                  setConf(e.target.value);
                }}
              />
            </label>
            <button
              className="button button-small"
              type="button"
              disabled={!image || detectState.status === 'loading'}
              onClick={() => void runDetect()}
            >
              {detectState.status === 'loading' ? '检测中…' : '运行叶尖检测'}
            </button>
          </div>

          {uploadError ? (
            <p className="error-text" role="alert">
              {uploadError}
            </p>
          ) : null}

          {detectState.status === 'error' ? (
            <p className="error-text" role="alert">
              检测失败：{detectState.message}
              {detectState.statusCode ? `（HTTP ${detectState.statusCode}）` : ''}
            </p>
          ) : null}

          {detectState.status === 'loading' ? (
            <p className="state-panel" role="status" aria-live="polite">
              正在调用 POST /api/v1/detect-seedling（绿色骨架端点候选 + CNN 图像块分类 + NMS，CPU 轻量推理）…
            </p>
          ) : null}

          {!image ? (
            <div className="upload-empty">
              <p>尚未选择图片</p>
              <p className="muted">
                点击“选择苗期图像”上传本地 JPG / PNG（≤ 20 MB）；原型默认 conf 取模型推荐概率阈值（约 0.8），由视觉服务模型信息接口提供，可手动调整。
                可使用 LeafTip-RN 测试集样例图（2048×2048，非本人田间实拍，演示时请如实标注来源）。
              </p>
            </div>
          ) : null}

          {image && !result ? (
            <div className="detection-preview">
              <img src={image.url} alt={`待检测苗期图像：${image.name}`} />
              <p className="muted capture-meta">
                已选图片：{image.name}。{detectState.status === 'idle' ? '点击“运行叶尖检测”调用视觉服务。' : ''}
              </p>
            </div>
          ) : null}

          {image && result ? (
            <>
              <div className="detect-tools" role="group" aria-label="人工修正工具">
                <button
                  className={`button button-small${tool === 'browse' ? '' : ' button-ghost'}`}
                  type="button"
                  onClick={() => setTool('browse')}
                >
                  查看模式
                </button>
                <button
                  className={`button button-small${tool === 'add' ? '' : ' button-ghost'}`}
                  type="button"
                  onClick={() => setTool('add')}
                >
                  补漏：点击画面加框
                </button>
                <button
                  className={`button button-small${tool === 'remove' ? ' button-danger' : ' button-ghost'}`}
                  type="button"
                  onClick={() => setTool('remove')}
                >
                  删误：点击检测框移除
                </button>
                <button className="button button-small button-ghost" type="button" onClick={handleResetCorrections}>
                  重置为模型结果
                </button>
              </div>
              <p className="muted capture-meta">
                当前模式：
                {tool === 'browse'
                  ? '查看（不改动计数）'
                  : tool === 'add'
                    ? '补漏（点击画面空白处添加人工叶尖框，橙色虚线）'
                    : '删误（点击任意检测框将其移除）'}
                ；实线框为模型输出，虚线框为人工补框。
              </p>
              <DetectionOverlay
                imageUrl={image.url}
                imageWidth={result.image_width}
                imageHeight={result.image_height}
                boxes={boxes}
                tool={tool}
                onAddBox={handleAddBox}
                onRemoveBox={handleRemoveBox}
              />
            </>
          ) : null}
        </Card>

        <div className="detection-side">
          <Card title="2. 叶尖计数与叶尖密度" extra={<span className="card-extra-strong">模型原始 vs 人工修正</span>}>
            {detectState.status === 'idle' ? (
              <p className="state-panel" role="status">
                尚未运行检测。上传图片并点击“运行叶尖检测”后，这里显示叶尖模型原始计数、人工补漏删误、修正后计数与叶尖密度（个/m²）。
              </p>
            ) : null}

            {detectState.status === 'loading' ? (
              <p className="state-panel" role="status" aria-live="polite">
                等待视觉服务返回叶尖检测框与计数…
              </p>
            ) : null}

            {detectState.status === 'error' ? (
              <p className="state-panel state-panel-error" role="alert">
                未得到叶尖检测结果，计数区保持为空，不展示示例数字。请确认视觉服务已在 8000 端口启动且 C1 叶尖权重存在。
              </p>
            ) : null}

            {result ? (
              <>
                <div className="count-grid">
                  <div className="count-tile">
                    <span>模型原始叶尖计数</span>
                    <strong>{result.detected_count}</strong>
                    <small>个叶尖（分类概率阈值 conf={result.conf_threshold}，{result.nms_radius} px NMS）</small>
                  </div>
                  <div className="count-tile count-tile-accent">
                    <span>人工修正后叶尖计数</span>
                    <strong>{correctedCount}</strong>
                    <small>个叶尖（人工补漏 +{manualBoxCount}，删误 −{removedCount}）</small>
                  </div>
                </div>

                <label className="field seedling-area-field">
                  <span>覆盖面积 S（m²）</span>
                  <input
                    id="seedling-area-input"
                    type="number"
                    min="0.0001"
                    step="0.01"
                    value={areaInput}
                    placeholder="例如 0.5（正式使用请用采集页 A4 标定）"
                    onChange={(e) => {
                      setAreaInput(e.target.value);
                      setAreaHint(null);
                    }}
                  />
                </label>
                {areaHint ? <p className="block-hint">{areaHint}</p> : null}
                {!areaIsFromCalibration && !areaHint && calibration ? (
                  <p className="block-hint">
                    未套用采集页标定面积（{calibration.imageName}，S={calibration.coverageAreaM2.toFixed(4)} m²）；当前按手动输入面积演示。
                  </p>
                ) : null}
                {!calibration && !areaHint ? (
                  <p className="block-hint">
                    浏览器会话未找到采集页标定结果，可手动填写覆盖面积 S（m²）用于原型流程演示；正式使用请先到
                    <Link className="inline-link" to="/capture">
                      {' '}
                      采集与标定{' '}
                    </Link>
                    完成 A4 标定。
                  </p>
                ) : null}

                <dl className="stat-row stat-row-light density-row">
                  <div>
                    <dt>覆盖面积 S</dt>
                    <dd>{areaM2 != null ? `${areaM2.toFixed(4)} m²` : '—'}</dd>
                  </div>
                  <div>
                    <dt>苗期叶尖密度</dt>
                    <dd>{leafTipsPerM2 != null ? `${round2(leafTipsPerM2).toFixed(2)} 个/m²` : '—'}</dd>
                  </div>
                  <div>
                    <dt>面积来源</dt>
                    <dd>{areaSourceLabel}</dd>
                  </div>
                </dl>
                <p className="muted">
                  换算：苗期叶尖密度 = 修正后叶尖计数 {correctedCount} ÷ S {areaM2 != null ? areaM2.toFixed(4) : '—'}；
                  口径为“叶尖数（个/m²）”，<strong>不等同于基本苗株数</strong>，不换算亩穗数、不参与估产公式。
                </p>

                <dl className="detail-list">
                  <div>
                    <dt>模型版本</dt>
                    <dd>{result.model_version}</dd>
                  </div>
                  <div>
                    <dt>权重 SHA-256</dt>
                    <dd title={result.weights_sha256}>{result.weights_sha256.slice(0, 16)}…</dd>
                  </div>
                  <div>
                    <dt>平均置信度</dt>
                    <dd>{result.mean_confidence.toFixed(4)}</dd>
                  </div>
                  <div>
                    <dt>图像尺寸</dt>
                    <dd>
                      {result.image_width} × {result.image_height}
                    </dd>
                  </div>
                  <div>
                    <dt>候选评估 / 推理耗时</dt>
                    <dd>
                      {result.candidates_evaluated} 个骨架端点候选 · {result.elapsed_ms.toFixed(1)} ms（CPU）
                    </dd>
                  </div>
                  <div>
                    <dt>口径</dt>
                    <dd>LEAF_TIP（叶尖数，个/m²；非基本苗株数）</dd>
                  </div>
                </dl>
              </>
            ) : null}
          </Card>

          <Card title="3. 保存叶尖计数记录" className="section-card">
            <p className="muted">
              调用服务端 <code>POST /api/seedlings</code>（事务写入 captures(type=SEEDLING) + seedling_records，
              保存叶尖密度 leafTipsPerM2、原始/修正计数、模型版本与平均置信度，countBasis=LEAF_TIP）。
              图像二进制不落库，仅保存来源标记与 SHA-256 指纹。
            </p>
            {plotsState.status === 'error' ? (
              <p className="error-text" role="alert">
                无法加载地块列表：{plotsState.message}（数据库未配置或服务端未启动）。地块选择不可用，叶尖记录暂不能保存。
              </p>
            ) : null}
            {plotsState.status === 'ready' && plotsState.plots.length === 0 ? (
              <p className="block-hint">
                数据库里还没有地块记录，请先到
                <Link className="inline-link" to="/plots">
                  地块建档
                </Link>
                创建地块后再保存叶尖计数记录。
              </p>
            ) : null}
            <div className="form-grid save-grid">
              <label className="field">
                <span>关联地块</span>
                <select
                  value={plotId}
                  disabled={plotsState.status !== 'ready' || plotsState.plots.length === 0}
                  onChange={(e) => setPlotId(e.target.value)}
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
              <div className="field">
                <span>图像 SHA-256</span>
                <span className="hash-line">{imageHash ? `${imageHash.slice(0, 24)}…` : image ? '计算中…' : '选择图片后计算'}</span>
              </div>
            </div>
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
                  areaM2 == null ||
                  plotsState.status !== 'ready' ||
                  plotsState.plots.length === 0 ||
                  !plotId
                }
                onClick={() => void handleSave()}
              >
                {saving ? '保存中…' : '保存叶尖计数记录'}
              </button>
            </div>
          </Card>

          <Card title="4. 已保存叶尖计数记录（按地块）" className="section-card">
            <p className="muted">
              读取服务端 <code>GET /api/plots/:id/seedlings</code>（已落库的苗期叶尖记录），展示最近记录并可在
              <Link className="inline-link" to="/trend">
                {' '}
                多期长势对比{' '}
              </Link>
              中查看各期量级。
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
              <p className="block-hint">数据库里还没有地块记录，无法查询叶尖计数记录。</p>
            ) : null}

            {historyState.status === 'loading' ? (
              <p className="state-panel" role="status" aria-live="polite">
                正在读取苗期叶尖计数记录…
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
                地块「{historyState.data.plot.code} · {historyState.data.plot.name}」暂无已保存的苗期叶尖计数记录。
              </p>
            ) : null}

            {historyData && historyData.records.length > 0 ? (
              <>
                <p className="muted">
                  地块 {historyData.plot.code} · {historyData.plot.name}：共 {historyData.records.length} 条苗期叶尖记录（按拍摄时间倒序，显示最近{' '}
                  {Math.min(5, historyData.records.length)} 条）。{historyData.countBasisNote}
                </p>
                <div className="table-scroll">
                  <table className="status-table compact detections-table">
                    <thead>
                      <tr>
                        <th>采集 / 记录</th>
                        <th>拍摄时间</th>
                        <th>模型版本</th>
                        <th>叶尖数（原始 → 采用）</th>
                        <th>覆盖面积 S</th>
                        <th>叶尖密度</th>
                        <th>参考档</th>
                        <th>平均置信度</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyData.records.slice(0, 5).map((record) => (
                        <tr key={record.seedlingRecordId}>
                          <td>
                            #{record.captureId} / #{record.seedlingRecordId}
                          </td>
                          <td>{formatLocalDateTime(record.capturedAt)}</td>
                          <td>{record.modelVersion ?? '—'}</td>
                          <td>
                            {record.rawCount ?? '—'} → {record.correctedCount ?? '—'}
                          </td>
                          <td>{record.coverageAreaM2 != null ? `${record.coverageAreaM2.toFixed(4)} m²` : '—'}</td>
                          <td>{record.leafTipsPerM2 != null ? `${record.leafTipsPerM2.toFixed(2)} 个/m²` : '—'}</td>
                          <td>{record.seedlingGrade}</td>
                          <td>{record.meanConfidence != null ? record.meanConfidence.toFixed(4) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="block-hint">{historyData.gradeNote}</p>
              </>
            ) : null}
          </Card>

          <Card title="模型信息与原型边界" className="section-card">
            {modelState.status === 'loading' ? <p className="muted">正在读取 /api/v1/seedling/model…</p> : null}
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
                    <dd className="break-all">{modelState.info.weights_path}</dd>
                  </div>
                  <div>
                    <dt>存在 / 大小</dt>
                    <dd>{modelState.info.exists ? `是 · ${modelState.info.size_bytes} 字节` : '否（未找到）'}</dd>
                  </div>
                  <div>
                    <dt>SHA-256</dt>
                    <dd className="break-all">{modelState.info.sha256 ? modelState.info.sha256 : '—'}</dd>
                  </div>
                  <div>
                    <dt>推荐概率阈值</dt>
                    <dd>{modelState.info.default_threshold}</dd>
                  </div>
                  <div>
                    <dt>图像块 / NMS</dt>
                    <dd>
                      图像块 {modelState.info.patch_size}×{modelState.info.patch_size} px · NMS {modelState.info.nms_radius} px
                    </dd>
                  </div>
                </dl>
                {modelState.info.val_metrics ? (
                  <p className="block-hint">
                    公开样例小样本验证参考（4 张验证图，未参与训练；叶尖点 16 px 内匹配）：平均绝对计数误差{' '}
                    {modelState.info.val_metrics.count_mae != null ? modelState.info.val_metrics.count_mae.toFixed(1) : '—'} 个，
                    叶尖召回率 {modelState.info.val_metrics.recall_at_16px != null ? modelState.info.val_metrics.recall_at_16px.toFixed(2) : '—'}，
                    精确率 {modelState.info.val_metrics.precision_at_16px != null ? modelState.info.val_metrics.precision_at_16px.toFixed(2) : '—'}。
                    计数仅作原型演示，需人工补漏/删误。
                  </p>
                ) : null}
                <p className="block-hint">{modelState.info.scope_note}</p>
              </>
            ) : null}
            <p className="muted">
              公开数据来源：LeafTip-RN（The-Zhou-Lab/LeafTip-RN，MIT）与 EBI BioImage Archive 数据集 S-BIAD2891
              （CC0，Wheat seedling establishment series）。样例图像非本人田间实拍；本项目训练的是课程/毕设原型模型，
              不作为真实产量或基本苗株数结论。
            </p>
          </Card>
        </div>
      </div>
    </section>
  );
}
