import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import CalibrationCanvas from '../components/CalibrationCanvas';
import type { Corner } from '../components/CalibrationCanvas';
import { Badge, Card, PageHeader } from '../components/ui';
import { fetchPlotSamplePoints, fetchPlots, fetchSettings } from '../lib/api';
import type { GrowthStage, PlotRecord, SamplePointRecord } from '../lib/api';
import { GROWTH_STAGE_OPTIONS, localDateInputValue } from '../lib/growthStage';
import {
  VisionApiError,
  calibrateCoverage,
  checkVisionHealth,
  saveCalibrationSession,
} from '../lib/visionApi';

interface UploadedImage {
  url: string;
  name: string;
  width: number;
  height: number;
}

type CalibrationState =
  | { status: 'idle' }
  | { status: 'calling' }
  | { status: 'ok'; areaM2: number; homography: number[][] }
  | { status: 'error'; message: string };

type VisionHealth = 'checking' | 'online' | 'offline';

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '未知错误';
}

export default function CapturePage() {
  const navigate = useNavigate();
  const [image, setImage] = useState<UploadedImage | null>(null);
  const [corners, setCorners] = useState<Corner[]>([]);
  const [calibration, setCalibration] = useState<CalibrationState>({ status: 'idle' });
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [health, setHealth] = useState<VisionHealth>('checking');
  const [retryTick, setRetryTick] = useState(0);
  const objectUrlRef = useRef<string | null>(null);

  // 标定物尺寸来自系统设置（默认 210 × 297 mm，即竖放 A4）
  const [calWidthMm, setCalWidthMm] = useState(210);
  const [calHeightMm, setCalHeightMm] = useState(297);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);

  // 采集信息（可选）：关联地块 / 样点 / 拍摄日期 / 生育期，随会话带到检测页
  const [plots, setPlots] = useState<PlotRecord[]>([]);
  const [plotsError, setPlotsError] = useState<string | null>(null);
  const [plotId, setPlotId] = useState('');
  const [samplePoints, setSamplePoints] = useState<SamplePointRecord[]>([]);
  const [samplePointsError, setSamplePointsError] = useState<string | null>(null);
  const [samplePointId, setSamplePointId] = useState('');
  const [shootingDate, setShootingDate] = useState(localDateInputValue());
  const [growthStage, setGrowthStage] = useState<GrowthStage | ''>('');

  const probeVisionHealth = useCallback(() => {
    let cancelled = false;
    setHealth('checking');
    checkVisionHealth()
      .then(() => {
        if (!cancelled) setHealth('online');
      })
      .catch(() => {
        if (!cancelled) setHealth('offline');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => probeVisionHealth(), [probeVisionHealth]);

  useEffect(() => {
    let cancelled = false;
    fetchSettings()
      .then((settings) => {
        if (cancelled) return;
        if (settings.calibrationWidthMm > 0 && settings.calibrationHeightMm > 0) {
          setCalWidthMm(settings.calibrationWidthMm);
          setCalHeightMm(settings.calibrationHeightMm);
        }
      })
      .catch(() => {
        if (!cancelled) setSettingsNotice('读取系统设置失败，标定物尺寸暂按默认 210 × 297 mm（A4）处理。');
      });
    fetchPlots()
      .then((list) => {
        if (!cancelled) {
          setPlots(list);
          setPlotsError(null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setPlotsError(`读取地块列表失败：${errorMessage(error)}`);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setSamplePointId('');
    if (!plotId) {
      setSamplePoints([]);
      setSamplePointsError(null);
      return;
    }
    let cancelled = false;
    setSamplePointsError(null);
    fetchPlotSamplePoints(Number(plotId))
      .then((points) => {
        if (!cancelled) setSamplePoints(points);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setSamplePoints([]);
          setSamplePointsError(`读取样点失败：${errorMessage(error)}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [plotId]);

  useEffect(
    () => () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    },
    [],
  );

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadError(null);
    if (!file.type.startsWith('image/')) {
      setUploadError('请选择图片文件（JPG / PNG 等）');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError(`图片过大（${(file.size / 1024 / 1024).toFixed(1)} MB），请压缩到 20 MB 以内再上传`);
      return;
    }
    const url = URL.createObjectURL(file);
    const probe = new Image();
    probe.onload = () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = url;
      setImage({ url, name: file.name, width: probe.naturalWidth, height: probe.naturalHeight });
      setCorners([]);
      setCalibration({ status: 'idle' });
    };
    probe.onerror = () => {
      URL.revokeObjectURL(url);
      setUploadError('图片无法解码，请更换文件');
    };
    probe.src = url;
  };

  const cornerSignature = useMemo(
    () => corners.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(';'),
    [corners],
  );

  // 四个角点就绪（含拖动微调）后自动防抖调用 POST /api/v1/calibrate；
  // 拖拽过程中旧请求会被 AbortController 取消，只保留最后一次结果。
  useEffect(() => {
    if (!image) return;
    if (corners.length !== 4) {
      setCalibration({ status: 'idle' });
      return;
    }
    const controller = new AbortController();
    setCalibration({ status: 'calling' });
    const timer = window.setTimeout(() => {
      calibrateCoverage(
        {
          image_width: image.width,
          image_height: image.height,
          calibration_corners: corners.map(([x, y]) => [x, y]),
          plane_width_m: calWidthMm / 1000,
          plane_height_m: calHeightMm / 1000,
        },
        controller.signal,
      )
        .then((res) => {
          setCalibration({ status: 'ok', areaM2: res.coverage_area_m2, homography: res.homography });
          setHealth('online');
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          if (error instanceof VisionApiError && error.status === 0) setHealth('offline');
          setCalibration({
            status: 'error',
            message: error instanceof Error ? error.message : '标定请求失败',
          });
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // corners 通过 cornerSignature 精确追踪，避免同一坐标数组引用变化导致重复请求
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, cornerSignature, retryTick, calWidthMm, calHeightMm]);

  const canProceed = Boolean(image && calibration.status === 'ok');
  const selectedPlot = plots.find((plot) => String(plot.id) === plotId) ?? null;
  const selectedPoint = samplePoints.find((point) => String(point.id) === samplePointId) ?? null;

  const handleProceed = () => {
    if (!image || calibration.status !== 'ok') return;
    saveCalibrationSession({
      imageName: image.name,
      imageWidth: image.width,
      imageHeight: image.height,
      coverageAreaM2: calibration.areaM2,
      corners,
      savedAt: new Date().toISOString(),
      plotId: selectedPlot ? selectedPlot.id : null,
      plotCode: selectedPlot ? selectedPlot.code : null,
      plotName: selectedPlot ? selectedPlot.name : null,
      samplePointId: selectedPoint ? selectedPoint.id : null,
      samplePointCode: selectedPoint ? selectedPoint.code : null,
      shootingDate: shootingDate || null,
      growthStage: growthStage || null,
    });
    navigate('/detection');
  };

  const calibrationBadge = calibration.status === 'ok' ? (
    <Badge tone="done">标定成功 · 面积已算出</Badge>
  ) : calibration.status === 'calling' ? (
    <Badge tone="partial">正在调用 /api/v1/calibrate…</Badge>
  ) : calibration.status === 'error' ? (
    <Badge tone="danger">标定失败 · 请调整角点</Badge>
  ) : !image ? (
    <Badge tone="pending">等待上传俯拍图</Badge>
  ) : (
    <Badge tone="pending">待完成标定 · 已标记 {corners.length} / 4</Badge>
  );

  const sizeText = `${(calWidthMm / 1000).toFixed(3)} × ${(calHeightMm / 1000).toFixed(3)} m（${calWidthMm} × ${calHeightMm} mm）`;

  return (
    <section className="module-page">
      <PageHeader
        eyebrow="修订版 M2 · 采集与标定"
        title="图像采集与标定"
        lead="上传一张带标定物（默认 A4，可在系统设置中修改宽高）的俯拍图，输入关联地块、样点、拍摄日期与生育期，再依次点选 / 拖动标定物四个角点，由视觉服务 POST /api/v1/calibrate 求单应矩阵并返回画面覆盖的实际面积 S（m²）。完成四角标定后即可进入麦穗检测计数。"
        badge={
          <div className="header-badges">
            <Badge tone={health === 'online' ? 'done' : health === 'offline' ? 'danger' : 'pending'}>
              {health === 'online'
                ? '视觉服务在线'
                : health === 'offline'
                  ? '视觉服务未连接'
                  : '检测视觉服务中…'}
            </Badge>
            {calibrationBadge}
          </div>
        }
      />

      <div className="capture-grid">
        <Card
          title="1. 上传俯拍图并标记标定物四角"
          extra={
            <span className="card-extra-strong">
              已标记 {corners.length} / 4
            </span>
          }
        >
          <div className="capture-controls">
            <label className="button button-small" htmlFor="capture-file-input">
              {image ? '更换图片' : '选择俯拍图'}
            </label>
            <input
              id="capture-file-input"
              className="visually-hidden"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
            />
            <button
              className="button button-ghost button-small"
              type="button"
              disabled={!image || corners.length === 0 || calibration.status === 'calling'}
              onClick={() => setCorners((prev) => prev.slice(0, -1))}
            >
              撤销上一点
            </button>
            <button
              className="button button-ghost button-small"
              type="button"
              disabled={!image || corners.length === 0 || calibration.status === 'calling'}
              onClick={() => setCorners([])}
            >
              清空角点
            </button>
            <button
              className="button button-ghost button-small"
              type="button"
              onClick={() => probeVisionHealth()}
            >
              检测视觉服务
            </button>
          </div>

          {uploadError ? (
            <p className="error-text" role="alert">
              {uploadError}
            </p>
          ) : null}

          {health === 'offline' ? (
            <p className="error-text capture-health-error" role="alert">
              未连接视觉服务：请在 <code>vision/</code> 目录执行{' '}
              <code>uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000</code> 后重试。
            </p>
          ) : null}

          {image ? (
            <>
              <p className="muted capture-meta">
                {image.name} · {image.width} × {image.height} px · 依次点击标定物四个角（建议左上 → 右上 → 右下 → 左下），放置后可拖动微调
              </p>
              <CalibrationCanvas
                image={image}
                corners={corners}
                onCornersChange={setCorners}
                disabled={calibration.status === 'calling'}
              />
            </>
          ) : (
            <div className="upload-empty">
              <p>尚未选择图片</p>
              <p className="muted">
                点击“选择俯拍图”上传本地图片（JPG / PNG，≤ 20 MB）。图片只在浏览器内预览，不会上传到服务器保存。
              </p>
            </div>
          )}
        </Card>

        <div className="capture-side">
          <Card title="2. 关联采集信息（可选）" extra={<span className="card-extra-strong">带到检测页</span>}>
            <div className="form-grid">
              <label className="field">
                <span>关联地块</span>
                <select value={plotId} onChange={(event) => setPlotId(event.target.value)} disabled={plots.length === 0}>
                  <option value="">暂不选择（在检测页补充）</option>
                  {plots.map((plot) => (
                    <option key={plot.id} value={plot.id}>
                      {plot.code} · {plot.name}{plot.isDemo ? '（示例数据）' : ''}
                    </option>
                  ))}
                </select>
                {plotsError ? <small className="field-error">{plotsError}</small> : null}
                {!plotsError && plots.length === 0 ? <small>当前账号暂无地块，可先到“地块与样点管理”新建。</small> : null}
              </label>
              <label className="field">
                <span>采样点（样点）</span>
                <select
                  value={samplePointId}
                  onChange={(event) => setSamplePointId(event.target.value)}
                  disabled={!plotId || samplePoints.length === 0}
                >
                  <option value="">{plotId ? (samplePoints.length === 0 ? '该地块暂无样点' : '暂不选择样点') : '先选择地块'}</option>
                  {samplePoints.map((point) => (
                    <option key={point.id} value={point.id}>
                      {point.code}{point.locationDesc ? ` · ${point.locationDesc}` : ''}
                    </option>
                  ))}
                </select>
                {samplePointsError ? <small className="field-error">{samplePointsError}</small> : null}
                {!samplePointsError && selectedPlot ? (
                  <small>样点可在“地块与样点管理”中新增；同一地块下样点编号唯一。</small>
                ) : null}
              </label>
              <label className="field">
                <span>拍摄日期</span>
                <input type="date" value={shootingDate} onChange={(event) => setShootingDate(event.target.value)} />
                <small>保存检测记录时写入 shootingDate，趋势与密度对比优先按它排期。</small>
              </label>
              <label className="field">
                <span>生育期</span>
                <select
                  value={growthStage}
                  onChange={(event) => setGrowthStage(event.target.value as GrowthStage | '')}
                >
                  <option value="">未标注</option>
                  {GROWTH_STAGE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                <small>抽穗 / 扬花 / 灌浆 / 成熟；历史记录可为空，新采集建议选择。</small>
              </label>
            </div>
            {settingsNotice ? <p className="block-hint">{settingsNotice}</p> : null}
          </Card>

          <Card title="3. 标定结果" className="section-card" extra={<span className="card-extra-strong">POST /api/v1/calibrate</span>}>
            {calibration.status === 'idle' ? (
              <p className="state-panel" role="status">
                {image
                  ? `已标记 ${corners.length} / 4 个角点，请继续点选标定物其余角点；四个角点就绪后会自动计算覆盖面积 S。`
                  : '尚未选择俯拍图，上传图片后点击标定物四个角即可自动标定。'}
              </p>
            ) : null}

            {calibration.status === 'calling' ? (
              <p className="state-panel" role="status" aria-live="polite">
                正在向视觉服务提交四角像素坐标并计算单应矩阵…
              </p>
            ) : null}

            {calibration.status === 'error' ? (
              <>
                <p className="error-text" role="alert">
                  标定失败：{calibration.message}
                </p>
                <p className="muted">
                  常见原因：四点重合 / 三点共线 / 构成凹四边形（服务端返回 422），或视觉服务未启动。可拖动角点调整后自动重算，或点击重试。
                </p>
                <div className="form-actions">
                  <button
                    className="button button-small"
                    type="button"
                    disabled={corners.length !== 4}
                    onClick={() => setRetryTick((tick) => tick + 1)}
                  >
                    重新计算
                  </button>
                </div>
              </>
            ) : null}

            {calibration.status === 'ok' ? (
              <>
                <p className="result-label-dark">画面覆盖实际面积 S</p>
                <p className="result-big">
                  {calibration.areaM2.toFixed(4)}
                  <span className="result-unit-dark">m²</span>
                </p>
                <dl className="stat-row stat-row-light">
                  <div>
                    <dt>图像尺寸</dt>
                    <dd>
                      {image?.width} × {image?.height}
                    </dd>
                  </div>
                  <div>
                    <dt>标定物（系统设置）</dt>
                    <dd>{sizeText}</dd>
                  </div>
                  <div>
                    <dt>角点数</dt>
                    <dd>{corners.length}</dd>
                  </div>
                </dl>
                <p className="muted">单应矩阵 H（图像像素平面 → 标定物物理平面，单位 m）：</p>
                <div className="homography-grid" aria-label="单应矩阵">
                  {calibration.homography.flatMap((row, r) =>
                    row.map((value, c) => (
                      <span key={`${r}-${c}`}>{Number(value).toFixed(4)}</span>
                    )),
                  )}
                </div>
                <p className="muted">
                  由 <code>calibration.solve_calibration</code> 计算（与视觉库 35 项单元测试同口径）；拖动角点后会自动重新调用。
                </p>
              </>
            ) : null}
          </Card>

          <Card title="4. 进入麦穗检测计数" className="section-card">
            {canProceed ? (
              <>
                <p className="muted">
                  标定成功：覆盖面积 S = {calibration.status === 'ok' ? calibration.areaM2.toFixed(4) : ''} m²
                  已暂存到浏览器会话（sessionStorage），进入检测页后用于把穗数换算为每平方米穗数。
                </p>
                <p className="muted">
                  {selectedPlot
                    ? `采集信息：${selectedPlot.code} · ${selectedPlot.name}${selectedPoint ? ` / ${selectedPoint.code}` : ' / 未选样点'} / ${shootingDate || '未填拍摄日期'} / ${growthStage ? GROWTH_STAGE_OPTIONS.find((item) => item.value === growthStage)?.label : '未标注生育期'}`
                    : '尚未选择关联地块；可在检测页再选择地块、样点、拍摄日期与生育期。'}
                </p>
              </>
            ) : (
              <p className="muted" role="status">
                {!image
                  ? '完成上传俯拍图与标定物四角标定后，即可进入麦穗检测计数。'
                  : calibration.status === 'error'
                    ? '标定暂未成功，请调整角点或点击“重新计算”；标定成功后即可进入麦穗检测计数。'
                    : `已标记 ${corners.length} / 4 个角点，完成四角标定后即可进入麦穗检测计数。`}
              </p>
            )}
            <div className="form-actions">
              <button className="button" type="button" disabled={!canProceed} onClick={handleProceed}>
                进入麦穗检测计数
              </button>
            </div>
          </Card>
        </div>
      </div>

      <Card title="拍摄规范与标定说明" className="section-card">
        <ul className="check-list">
          <li>垂直俯拍：镜头尽量与地面平行，避免明显透视倾斜；标定物平铺在画面内，四个角完整可见、不被麦穗遮挡。</li>
          <li>画面覆盖区域落在有代表性的麦穗密集处，避开田埂、阴影、反光与积水；每个样点建议拍摄 3 个以上视野，便于后续做样点代表性检查。</li>
          <li>角点顺序任意（服务端会自动排序为左上 → 右上 → 右下 → 左下并校验凸四边形），但请按顺时针依次点选，便于核对。</li>
          <li>
            标定物尺寸读取系统设置（当前 {sizeText}）；默认按竖放 A4 纸（0.210 m × 0.297 m）请求 plane_width_m / plane_height_m，可在“系统设置”中修改后重新标定。
          </li>
          <li>本页只在浏览器会话中暂存标定面积 S 与采集信息，不单独写入数据库；在“麦穗检测计数”页点击“保存检测记录”时，会连同图片文件名、检测与修正后的计数一并写入 captures 与 detection_results。</li>
        </ul>
      </Card>
    </section>
  );
}
