import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Link } from 'react-router-dom';

import DetectionOverlay from '../components/DetectionOverlay';
import type { DetectBoxItem, DetectTool } from '../components/DetectionOverlay';
import { Badge, Card, PageHeader } from '../components/ui';
import { ApiError, createDetectionRecord, fetchPlotDetections, fetchPlotSamplePoints, fetchPlots, fetchSettings } from '../lib/api';
import type { GrowthStage, PlotDetectionsResponse, PlotRecord, SamplePointRecord, SettingsRecord } from '../lib/api';
import { buildDetectionCsv, detectionExportFilename } from '../lib/detectionExport';
import { downloadTextFile, formatLocalDateTime } from '../lib/exportUtils';
import { GROWTH_STAGE_OPTIONS, growthStageLabel, localDateInputValue } from '../lib/growthStage';
import {
  VisionApiError,
  detectSpikes,
  fetchModelInfo,
  loadCalibrationSession,
} from '../lib/visionApi';
import type { DetectResponse, ModelInfoResponse } from '../lib/visionApi';

interface UploadedDetectImage {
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
  | { status: 'done'; result: DetectResponse };

type ModelState =
  | { status: 'loading' }
  | { status: 'ready'; info: ModelInfoResponse }
  | { status: 'error'; message: string };

type PlotsState =
  | { status: 'loading' }
  | { status: 'ready'; plots: PlotRecord[] }
  | { status: 'error'; message: string };

type HistoryState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: PlotDetectionsResponse };

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MU_TO_M2 = 666.7;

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

export default function DetectionPage() {
  const [image, setImage] = useState<UploadedDetectImage | null>(null);
  const [imageHash, setImageHash] = useState<string | null>(null);
  const [detectState, setDetectState] = useState<DetectState>({ status: 'idle' });
  const [boxes, setBoxes] = useState<DetectBoxItem[]>([]);
  const [tool, setTool] = useState<DetectTool>('browse');
  const [conf, setConf] = useState('0.25');
  const [iou, setIou] = useState('0.6');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [modelState, setModelState] = useState<ModelState>({ status: 'loading' });
  const [plotsState, setPlotsState] = useState<PlotsState>({ status: 'loading' });
  const [calibration] = useState(() => loadCalibrationSession());
  const [settingsInfo, setSettingsInfo] = useState<SettingsRecord | null>(null);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  const [plotId, setPlotId] = useState(() => (calibration?.plotId ? String(calibration.plotId) : ''));
  const [samplePoints, setSamplePoints] = useState<SamplePointRecord[]>([]);
  const [samplePointsError, setSamplePointsError] = useState<string | null>(null);
  const [samplePointId, setSamplePointId] = useState(() => (calibration?.samplePointId ? String(calibration.samplePointId) : ''));
  const [shootingDate, setShootingDate] = useState(() => calibration?.shootingDate ?? localDateInputValue());
  const [growthStage, setGrowthStage] = useState<GrowthStage | ''>(() => calibration?.growthStage ?? '');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [historyPlotId, setHistoryPlotId] = useState('');
  const [historyState, setHistoryState] = useState<HistoryState>({ status: 'idle' });
  const [historyReload, setHistoryReload] = useState(0);
  const [exportNotice, setExportNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const manualSeqRef = useRef(1);
  const hashSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    fetchModelInfo()
      .then((info) => {
        if (!cancelled) setModelState({ status: 'ready', info });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setModelState({
            status: 'error',
            message: error instanceof Error ? error.message : '无法读取模型信息',
          });
        }
      });
    fetchSettings()
      .then((settings) => {
        if (cancelled) return;
        setSettingsInfo(settings);
        setConf(String(settings.confThreshold));
        setIou(String(settings.iouThreshold));
        setSettingsNotice(null);
      })
      .catch(() => {
        if (!cancelled) setSettingsNotice('读取系统设置失败，本次阈值暂按默认 conf=0.25、iou=0.60 初始化。');
      });
    fetchPlots()
      .then((plots) => {
        if (!cancelled) {
          setPlotsState({ status: 'ready', plots });
          setHistoryPlotId((prev) =>
            prev && plots.some((plot) => String(plot.id) === prev) ? prev : plots.length > 0 ? String(plots[0].id) : '',
          );
          // 采集页带来的地块若不属于当前账号可见列表则清空，避免误保存到无权地块
          setPlotId((prev) => (prev && !plots.some((plot) => String(plot.id) === prev) ? '' : prev));
        }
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
  }, []);

  useEffect(() => {
    setSamplePointsError(null);
    if (!plotId) {
      setSamplePoints([]);
      setSamplePointId('');
      return;
    }
    let cancelled = false;
    fetchPlotSamplePoints(Number(plotId))
      .then((points) => {
        if (cancelled) return;
        setSamplePoints(points);
        // 采集页预填的样点若属于当前地块则保留，否则清空
        setSamplePointId((prev) =>
          prev && points.some((point) => String(point.id) === prev) ? prev : '',
        );
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setSamplePoints([]);
          setSamplePointsError(error instanceof Error ? error.message : '读取样点失败');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [plotId]);

  useEffect(() => {
    if (!historyPlotId) {
      setHistoryState({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setHistoryState({ status: 'loading' });
    setExportNotice(null);
    fetchPlotDetections(Number(historyPlotId))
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
                : '检测记录查询失败',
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

  const modelBoxCount = useMemo(() => boxes.filter((box) => box.source === 'model').length, [boxes]);
  const manualBoxCount = boxes.length - modelBoxCount;
  const removedCount = result ? Math.max(0, result.detected_count - modelBoxCount) : 0;
  const correctedCount = boxes.length;

  const areaM2 = result && calibration ? calibration.coverageAreaM2 : null;
  const sizeMismatch = Boolean(
    result &&
      calibration &&
      (calibration.imageWidth !== result.image_width || calibration.imageHeight !== result.image_height),
  );
  const spikesPerM2 = areaM2 && areaM2 > 0 ? correctedCount / areaM2 : null;
  const spikesPerMuWan = spikesPerM2 != null ? (spikesPerM2 * MU_TO_M2) / 10000 : null;

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadError(null);
    setSaveMessage(null);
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
    const iouNum = Number(iou);
    if (!Number.isFinite(confNum) || confNum <= 0 || confNum > 1) {
      setDetectState({ status: 'error', message: '置信度阈值 conf 应在 (0, 1] 内' });
      return;
    }
    if (!Number.isFinite(iouNum) || iouNum <= 0 || iouNum > 1) {
      setDetectState({ status: 'error', message: 'NMS IoU 阈值应在 (0, 1] 内' });
      return;
    }
    setDetectState({ status: 'loading' });
    setSaveMessage(null);
    setTool('browse');
    try {
      const res = await detectSpikes(image.file, { conf: confNum, iou: iouNum, imgsz: 640 });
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
        message: error instanceof Error ? error.message : '检测请求失败',
        statusCode: error instanceof VisionApiError ? error.status : undefined,
      });
    }
  };

  const handleAddBox = (point: [number, number]) => {
    if (!result) return;
    const width = result.image_width;
    const height = result.image_height;
    const half = Math.max(10, 0.03 * Math.min(width, height));
    const x1 = Math.max(0, point[0] - half);
    const y1 = Math.max(0, point[1] - half);
    const x2 = Math.min(width, point[0] + half);
    const y2 = Math.min(height, point[1] + half);
    setBoxes((prev) => [
      ...prev,
      {
        id: `manual-${manualSeqRef.current++}`,
        x1: round2(x1),
        y1: round2(y1),
        x2: round2(x2),
        y2: round2(y2),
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
    if (!shootingDate) {
      setSaveMessage({ tone: 'error', text: '请填写拍摄日期' });
      return;
    }
    if (!growthStage) {
      setSaveMessage({ tone: 'error', text: '请选择生育期（抽穗 / 扬花 / 灌浆 / 成熟），用于样点代表性分组与穗密度对比' });
      return;
    }
    setSaving(true);
    setSaveMessage(null);
    try {
      const imagePath = `browser-upload://${encodeURIComponent(image.name)}`.slice(0, 255);
      const saved = await createDetectionRecord({
        plotId: numericPlotId,
        type: 'SPIKE',
        imagePath,
        imageHash,
        width: result.image_width,
        height: result.image_height,
        ...(calibration && !sizeMismatch ? { coverageAreaM2: calibration.coverageAreaM2 } : {}),
        modelVersion: result.model_version,
        detectedCount: result.detected_count,
        correctedCount,
        meanConfidence: result.mean_confidence,
        boxes: boxes.map((box) => [round2(box.x1), round2(box.y1), round2(box.x2), round2(box.y2), box.conf ?? 1]),
        samplePointId: samplePointId ? Number(samplePointId) : null,
        shootingDate,
        growthStage,
        confThreshold: result.conf_threshold,
        iouThreshold: result.iou_threshold,
      });
      setSaveMessage({
        tone: 'ok',
        text: `已保存检测记录：capture #${saved.captureId}，detection #${saved.detection.id}`,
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
      setSaveMessage({
        tone: 'error',
        text: `保存失败：${detail}。检测记录未落库（常见原因：server/.env 缺少 DATABASE_URL、未执行 prisma migrate 建表或服务端未启动）。`,
      });
    } finally {
      setSaving(false);
    }
  };

  const modelBadge = (() => {
    if (modelState.status === 'loading') return <Badge tone="pending">读取模型信息…</Badge>;
    if (modelState.status === 'error') return <Badge tone="danger">模型信息不可用</Badge>;
    if (!modelState.info.exists) return <Badge tone="danger">检测权重未找到</Badge>;
    if (!modelState.info.matches_expected) return <Badge tone="danger">权重 SHA-256 不匹配</Badge>;
    return <Badge tone="done">检测权重就绪</Badge>;
  })();

  const detectBadge = (() => {
    if (detectState.status === 'loading') return <Badge tone="partial">正在检测…</Badge>;
    if (detectState.status === 'error') return <Badge tone="danger">检测失败</Badge>;
    if (detectState.status === 'done') return <Badge tone="done">检测完成</Badge>;
    return <Badge tone="pending">等待上传与检测</Badge>;
  })();

  const historyData = historyState.status === 'ready' ? historyState.data : null;
  const canExportDetections = historyData !== null && historyData.records.length > 0;

  const handleExportDetections = () => {
    if (!historyData || historyData.records.length === 0) return;
    try {
      const now = new Date();
      const filename = detectionExportFilename(historyData, now);
      downloadTextFile(filename, buildDetectionCsv(historyData), 'text/csv;charset=utf-8');
      setExportNotice({
        tone: 'ok',
        text: `已导出 ${filename}：共 ${historyData.records.length} 条检测记录，UTF-8 带 BOM，可直接用 Excel 打开。`,
      });
    } catch (error: unknown) {
      setExportNotice({
        tone: 'error',
        text: `导出 CSV 失败：${error instanceof Error ? error.message : '未知错误'}`,
      });
    }
  };

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="修订版 M3 · 麦穗检测与计数"
        title="麦穗检测与计数"
        lead="上传俯拍图调用视觉服务 POST /api/v1/detect（当前权重以 /api/v1/model 返回为准），展示检测框叠加图、模型原始计数与人工补漏删误后的计数；结合采集页标定面积 S 换算每平方米穗数。默认 conf / iou 读取系统设置，保存时记录本次实际阈值快照、样点、拍摄日期与生育期。"
        badge={
          <div className="header-badges">
            {modelBadge}
            {detectBadge}
          </div>
        }
      />

      <div className="detection-grid">
        <Card
          title="1. 上传图片并运行检测"
          extra={
            <span className="card-extra-strong">
              {image ? `${image.width} × ${image.height} px` : '未选择图片'}
            </span>
          }
        >
          <div className="capture-controls">
            <label className="button button-small" htmlFor="detect-file-input">
              {image ? '更换图片' : '选择麦穗图像'}
            </label>
            <input
              id="detect-file-input"
              className="visually-hidden"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
            />
            <label className="inline-field">
              <span>conf</span>
              <input type="number" min="0.01" max="1" step="0.01" value={conf} onChange={(e) => setConf(e.target.value)} />
            </label>
            <label className="inline-field">
              <span>iou</span>
              <input type="number" min="0.01" max="1" step="0.05" value={iou} onChange={(e) => setIou(e.target.value)} />
            </label>
            <button className="button button-small" type="button" disabled={!image || detectState.status === 'loading'} onClick={() => void runDetect()}>
              {detectState.status === 'loading' ? '检测中…' : '运行检测'}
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
              正在调用 POST /api/v1/detect（当前检测权重，CPU 推理约数秒）…
            </p>
          ) : null}

          {!image ? (
            <div className="upload-empty">
              <p>尚未选择图片</p>
              <p className="muted">
                点击“选择麦穗图像”上传本地 JPG / PNG（≤ 20 MB）；默认参数读取系统设置（当前 {conf} / {iou}，默认 0.25 / 0.60），imgsz=640。
              </p>
            </div>
          ) : null}

          {image && !result ? (
            <div className="detection-preview">
              <img src={image.url} alt={`待检测图像：${image.name}`} />
              <p className="muted capture-meta">
                已选图片：{image.name}。{detectState.status === 'idle' ? '点击“运行检测”调用视觉服务。' : ''}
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
                    ? '补漏（点击画面空白处添加人工框，橙色虚线）'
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
          <Card title="2. 计数结果" extra={<span className="card-extra-strong">模型原始 vs 人工修正</span>}>
            {detectState.status === 'idle' ? (
              <p className="state-panel" role="status">
                尚未运行检测。上传图片并点击“运行检测”后，这里显示模型原始计数、人工补漏删误与修正后计数。
              </p>
            ) : null}

            {detectState.status === 'loading' ? (
              <p className="state-panel" role="status" aria-live="polite">
                等待视觉服务返回检测框与穗数…
              </p>
            ) : null}

            {detectState.status === 'error' ? (
              <p className="state-panel state-panel-error" role="alert">
                未得到检测结果，计数区保持为空，不展示示例数字。请确认视觉服务已在 8000 端口启动且 E1 权重存在。
              </p>
            ) : null}

            {result ? (
              <>
                <div className="count-grid">
                  <div className="count-tile">
                    <span>模型原始计数</span>
                    <strong>{result.detected_count}</strong>
                    <small>穗（conf={result.conf_threshold}，iou={result.iou_threshold}）</small>
                  </div>
                  <div className="count-tile count-tile-accent">
                    <span>人工修正后计数</span>
                    <strong>{correctedCount}</strong>
                    <small>穗（人工补漏 +{manualBoxCount}，删误 −{removedCount}）</small>
                  </div>
                </div>

                {areaM2 != null && !sizeMismatch ? (
                  <>
                    <dl className="stat-row stat-row-light density-row">
                      <div>
                        <dt>画面覆盖面积 S</dt>
                        <dd>{areaM2.toFixed(4)} m²</dd>
                      </div>
                      <div>
                        <dt>每平方米穗数</dt>
                        <dd>{spikesPerM2 != null ? spikesPerM2.toFixed(2) : '—'} 穗/m²</dd>
                      </div>
                      <div>
                        <dt>折合亩穗数</dt>
                        <dd>{spikesPerMuWan != null ? spikesPerMuWan.toFixed(2) : '—'} 万穗/亩</dd>
                      </div>
                    </dl>
                    <p className="muted">
                      换算：每平方米穗数 = 修正后穗数 {correctedCount} ÷ S {areaM2.toFixed(4)}；亩穗数 = 每平方米穗数 × 666.7。标定来源：采集页 {calibration?.imageName}。
                    </p>
                  </>
                ) : (
                  <p className="block-hint">
                    {sizeMismatch
                      ? `当前图片尺寸 ${result.image_width}×${result.image_height} 与采集页标定图片 ${calibration?.imageWidth}×${calibration?.imageHeight} 不一致，覆盖面积 S 不适用，已停用密度换算。请到采集页对该图片重新标定。`
                      : '未找到标定面积 S：仅展示穗数，不换算每平方米穗数与亩穗数。请先到采集页完成四角标定。'}
                    <Link className="inline-link" to="/capture">
                      去采集与标定 →
                    </Link>
                  </p>
                )}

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
                    <dt>推理耗时</dt>
                    <dd>{result.elapsed_ms.toFixed(1)} ms（CPU）</dd>
                  </div>
                  <div>
                    <dt>imgsz</dt>
                    <dd>{result.imgsz}</dd>
                  </div>
                </dl>
              </>
            ) : null}
          </Card>

          <Card title="3. 保存检测记录" className="section-card">
            <p className="muted">
              调用服务端 <code>POST /api/detections</code>（事务写入 captures + detection_results，保留模型原始计数与人工修正后计数）。
              图像二进制不落库，仅保存来源标记与 SHA-256 指纹。默认阈值读取系统设置
              （{settingsInfo ? `conf=${settingsInfo.confThreshold}，iou=${settingsInfo.iouThreshold}` : '加载中'}），可在此临时调整，
              保存时写入本次实际使用的阈值快照；样点可选但推荐，新保存必须选择生育期。
            </p>
            {settingsNotice ? <p className="block-hint">{settingsNotice}</p> : null}
            {calibration ? (
              <p className="block-hint">
                已从采集页带入：{calibration.imageName}
                {calibration.plotCode ? `；地块 ${calibration.plotCode}` : ''}
                {calibration.samplePointCode ? `；样点 ${calibration.samplePointCode}` : ''}
                {calibration.shootingDate ? `；拍摄日期 ${calibration.shootingDate}` : ''}
                。如与当前图片不符可在下方修改。
              </p>
            ) : null}
            {plotsState.status === 'error' ? (
              <p className="error-text" role="alert">
                无法加载地块列表：{plotsState.message}（数据库未配置或服务端未启动）。地块选择不可用，检测记录暂不能保存。
              </p>
            ) : null}
            {plotsState.status === 'ready' && plotsState.plots.length === 0 ? (
              <p className="block-hint">
                数据库里还没有地块记录，请先到<Link className="inline-link" to="/plots">地块建档</Link>创建地块后再保存检测记录。
              </p>
            ) : null}
            <div className="form-grid save-grid">
              <label className="field">
                <span>关联地块 *</span>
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
                          {plot.code} · {plot.name}{plot.isDemo ? '（示例数据）' : ''}
                        </option>
                      ))
                    : null}
                </select>
              </label>
              <label className="field">
                <span>采样点（样点，可选）</span>
                <select
                  value={samplePointId}
                  disabled={!plotId || samplePoints.length === 0}
                  onChange={(e) => setSamplePointId(e.target.value)}
                >
                  <option value="">
                    {!plotId
                      ? '先选择地块'
                      : samplePointsError
                        ? '样点读取失败'
                        : samplePoints.length === 0
                          ? '该地块暂无样点'
                          : '暂不关联样点'}
                  </option>
                  {samplePoints.map((point) => (
                    <option key={point.id} value={point.id}>
                      {point.code}{point.locationDesc ? ` · ${point.locationDesc}` : ''}
                    </option>
                  ))}
                </select>
                {samplePointsError ? <small className="field-error">读取样点失败：{samplePointsError}</small> : null}
                {!samplePointsError && plotId && samplePoints.length === 0 ? (
                  <small>样点可选；建议先到“地块与样点管理”为该地块新增样点，便于代表性检查与密度对比。</small>
                ) : null}
              </label>
              <label className="field">
                <span>拍摄日期 *</span>
                <input type="date" value={shootingDate} onChange={(e) => setShootingDate(e.target.value)} />
              </label>
              <label className="field">
                <span>生育期 *</span>
                <select
                  value={growthStage}
                  onChange={(e) => setGrowthStage(e.target.value as GrowthStage | '')}
                >
                  <option value="">请选择生育期</option>
                  {GROWTH_STAGE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                <small>新保存必填；历史未标注记录在列表与趋势中显示“未标注生育期”。</small>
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
                  plotsState.status !== 'ready' ||
                  plotsState.plots.length === 0 ||
                  !plotId
                }
                onClick={() => void handleSave()}
              >
                {saving ? '保存中…' : '保存检测记录'}
              </button>
            </div>
          </Card>

          <Card title="4. 检测记录导出（按地块）" className="section-card">
            <p className="muted">
              读取服务端 <code>GET /api/plots/:id/detections</code>（已落库的 captures + detection_results），展示最近记录并导出明细 CSV；纯前端本地生成，不修改数据库。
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
              <p className="block-hint">数据库里还没有地块记录，无法查询检测记录。</p>
            ) : null}

            {historyState.status === 'loading' ? (
              <p className="state-panel" role="status" aria-live="polite">
                正在读取检测记录…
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
                地块「{historyState.data.plot.code} · {historyState.data.plot.name}」暂无已保存的检测记录，无法导出 CSV。
              </p>
            ) : null}

            {historyData && historyData.records.length > 0 ? (
              <>
                <p className="muted">
                  地块 {historyData.plot.code} · {historyData.plot.name}：共 {historyData.records.length} 条检测记录（按拍摄时间倒序，显示最近{' '}
                  {Math.min(5, historyData.records.length)} 条）。
                </p>
                <div className="table-scroll">
                  <table className="status-table compact detections-table">
                    <thead>
                      <tr>
                        <th>采集 / 检测</th>
                        <th>样点</th>
                        <th>拍摄日期</th>
                        <th>生育期</th>
                        <th>模型版本</th>
                        <th>计数（原始 → 采用）</th>
                        <th>覆盖面积 S</th>
                        <th>密度</th>
                        <th>置信度 / 阈值</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyData.records.slice(0, 5).map((record) => {
                        const effective = record.correctedCount ?? record.detectedCount;
                        const density =
                          record.coverageAreaM2 != null && record.coverageAreaM2 > 0
                            ? effective / record.coverageAreaM2
                            : null;
                        return (
                          <tr key={record.detectionId}>
                            <td>
                              #{record.captureId} / #{record.detectionId}
                              {record.isDemo ? <Badge tone="info" className="cell-badge">示例</Badge> : null}
                            </td>
                            <td>{record.samplePointCode ?? '—'}</td>
                            <td>{formatLocalDateTime(record.shootingDate ?? record.capturedAt)}</td>
                            <td>{growthStageLabel(record.growthStage)}</td>
                            <td>{record.modelVersion}</td>
                            <td>
                              {record.detectedCount} → {effective}
                              {record.correctedCount == null ? '（未修正）' : ''}
                            </td>
                            <td>{record.coverageAreaM2 != null ? `${record.coverageAreaM2.toFixed(4)} m²` : '—'}</td>
                            <td>{density != null ? `${density.toFixed(2)} 穗/m²` : '—'}</td>
                            <td>
                              {record.meanConfidence != null ? record.meanConfidence.toFixed(4) : '—'}
                              <span className="cell-sub">
                                conf {record.confThreshold != null ? record.confThreshold : '—'} / iou {record.iouThreshold != null ? record.iouThreshold : '—'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="form-actions">
                  <button
                    className="button button-small"
                    type="button"
                    disabled={!canExportDetections}
                    onClick={handleExportDetections}
                  >
                    导出检测记录 CSV
                  </button>
                </div>
              </>
            ) : null}

            {exportNotice ? (
              <p
                className={`trend-export-notice${exportNotice.tone === 'error' ? ' is-error' : ''}`}
                role="status"
                aria-live="polite"
              >
                {exportNotice.text}
              </p>
            ) : null}
          </Card>

          <Card title="数据来源与模型口径" className="section-card">
            {modelState.status === 'loading' ? <p className="muted">正在读取 /api/v1/model…</p> : null}
            {modelState.status === 'error' ? <p className="error-text">{modelState.message}</p> : null}
            {modelState.status === 'ready' ? (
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
                  <dd>
                    {modelState.info.exists ? `是 · ${modelState.info.size_bytes} 字节` : '否（未找到）'}
                  </dd>
                </div>
                <div>
                  <dt>SHA-256 校验</dt>
                  <dd>
                    {modelState.info.matches_expected ? '与视觉服务期望哈希一致' : '与期望哈希不一致'}
                    {modelState.info.sha256 ? `（${modelState.info.sha256.slice(0, 16)}…）` : ''}
                  </dd>
                </div>
              </dl>
            ) : null}
            <p className="muted">
              检测框由本机视觉服务按 <code>/api/v1/model</code> 返回的权重实时推理（权重不入 git）。若上传 GWHD 2021 验证 / 测试集图片，请标注为“GWHD 2021 跨域基线预测示例（非本人田间实拍）”。
            </p>
            <p className="muted">
              口径：正式主线为 GPU 120 轮（主模型 YOLOv8n，与对照模型同数据、同划分、同评估协议），正式指标以仓库
              <code>experiments/E1-main-120</code> 与 <code>experiments/E6-compare</code> 归档结果为准。原
              <code>experiments/E1-cross-domain</code> 的 8 轮 CPU 结果仅作历史预实验（预算截断，非收敛），不作为正式主结果，也不代表国内田间泛化效果；test 只报不调。
            </p>
          </Card>
        </div>
      </div>
    </section>
  );
}
