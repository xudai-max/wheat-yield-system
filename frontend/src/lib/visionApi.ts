/**
 * 视觉服务（FastAPI，vision/wheat_vision/service.py）客户端。
 * 默认走同源 /vision 前缀（由 Vite dev/preview 代理到 http://127.0.0.1:8000）；
 * 如需直连可在 .env 设置 VITE_VISION_API_BASE=http://127.0.0.1:8000（服务已开启本地 CORS）。
 */

export type VisionPoint = [number, number];

export interface CalibrationRequest {
  image_width: number;
  image_height: number;
  calibration_corners: VisionPoint[];
  plane_width_m?: number;
  plane_height_m?: number;
}

export interface CalibrationResponse {
  coverage_area_m2: number;
  homography: number[][];
}

export interface ModelInfoResponse {
  model_version: string;
  weights_path: string;
  exists: boolean;
  size_bytes: number | null;
  sha256: string | null;
  expected_sha256: string;
  matches_expected: boolean;
  loaded_detectors: number;
}

/** 检测框元组：[x1, y1, x2, y2, confidence]（原图像素坐标） */
export type DetectBoxTuple = [number, number, number, number, number];

export interface DetectResponse {
  model_version: string;
  weights_sha256: string;
  image_width: number;
  image_height: number;
  detected_count: number;
  mean_confidence: number;
  boxes: number[][];
  conf_threshold: number;
  iou_threshold: number;
  imgsz: number;
  elapsed_ms: number;
  is_gwhd_baseline: boolean;
}

export interface DetectOptions {
  conf: number;
  iou: number;
  imgsz?: number;
}

export interface SeedlingModelInfoResponse {
  model_version: string;
  weights_path: string;
  exists: boolean;
  size_bytes: number | null;
  sha256: string | null;
  tile_size: number;
  default_threshold: number;
  patch_size: number;
  nms_radius: number;
  val_metrics: {
    count_mae?: number;
    mean_relative_error?: number;
    recall_at_16px?: number;
    precision_at_16px?: number;
  } | null;
  count_basis: 'LEAF_TIP';
  is_basic_seedling_count: false;
  scope_note: string;
  loaded_detectors: number;
}

export interface SeedlingDetectResponse {
  model_version: string;
  weights_sha256: string;
  image_width: number;
  image_height: number;
  detected_count: number;
  mean_confidence: number;
  boxes: number[][];
  conf_threshold: number;
  nms_radius: number;
  candidates_evaluated: number;
  elapsed_ms: number;
  count_basis: 'LEAF_TIP';
  is_basic_seedling_count: false;
  scope_note: string;
}

export class VisionApiError extends Error {
  /** HTTP 状态码；0 表示网络层未连上视觉服务 */
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'VisionApiError';
    this.status = status;
  }
}

const VISION_BASE = (import.meta.env.VITE_VISION_API_BASE ?? '/vision').replace(/\/+$/, '');

function extractDetail(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const body = payload as { detail?: unknown; error?: unknown };
  if (typeof body.detail === 'string' && body.detail.trim()) return body.detail;
  if (Array.isArray(body.detail)) {
    const parts = body.detail
      .map((item) => {
        if (item && typeof item === 'object' && 'msg' in item) {
          return String((item as { msg: unknown }).msg);
        }
        return typeof item === 'string' ? item : '';
      })
      .filter(Boolean);
    if (parts.length > 0) return parts.join('；');
  }
  if (typeof body.error === 'string' && body.error.trim()) return body.error;
  return null;
}

async function visionRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  const isJsonBody = typeof init?.body === 'string';
  try {
    response = await fetch(`${VISION_BASE}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(isJsonBody ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new VisionApiError(
      `无法连接视觉服务（${VISION_BASE}${path}）：${detail}。请在 vision/ 目录启动 uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000`,
      0,
    );
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const detail = extractDetail(payload) ?? (typeof payload === 'string' && payload.trim() ? payload.trim().slice(0, 200) : null);
    throw new VisionApiError(detail ?? `视觉服务请求失败（HTTP ${response.status}）`, response.status);
  }

  return payload as T;
}

export function checkVisionHealth(signal?: AbortSignal): Promise<{ status: string; service: string }> {
  return visionRequest<{ status: string; service: string }>('/health', { signal });
}

export function calibrateCoverage(req: CalibrationRequest, signal?: AbortSignal): Promise<CalibrationResponse> {
  return visionRequest<CalibrationResponse>('/api/v1/calibrate', {
    method: 'POST',
    body: JSON.stringify(req),
    signal,
  });
}

export function fetchModelInfo(): Promise<ModelInfoResponse> {
  return visionRequest<ModelInfoResponse>('/api/v1/model');
}

/** 上传图片到 POST /api/v1/detect（multipart），由 E1 best.pt 返回检测框与原始计数。 */
export function detectSpikes(file: File, options: DetectOptions, signal?: AbortSignal): Promise<DetectResponse> {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('conf', String(options.conf));
  form.append('iou', String(options.iou));
  if (options.imgsz != null) form.append('imgsz', String(options.imgsz));
  return visionRequest<DetectResponse>('/api/v1/detect', {
    method: 'POST',
    body: form,
    signal,
  });
}

/** C1 苗期叶尖模型信息（只读文件元信息）。 */
export function fetchSeedlingModelInfo(): Promise<SeedlingModelInfoResponse> {
  return visionRequest<SeedlingModelInfoResponse>('/api/v1/seedling/model');
}

/** 上传苗期图像到 POST /api/v1/detect-seedling，返回叶尖检测框（个，未除以面积）。 */
export function detectSeedlings(
  file: File,
  options: { conf: number },
  signal?: AbortSignal,
): Promise<SeedlingDetectResponse> {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('conf', String(options.conf));
  return visionRequest<SeedlingDetectResponse>('/api/v1/detect-seedling', {
    method: 'POST',
    body: form,
    signal,
  });
}

export interface LodgingModelInfoResponse {
  model_version: string;
  weights_path: string;
  exists: boolean;
  size_bytes: number | null;
  sha256: string | null;
  grid_rows: number;
  grid_cols: number;
  imgsz: number;
  classes: string[];
  class_mean_area: Record<string, number>;
  val_metrics: Record<string, number> | null;
  test_metrics: Record<string, number> | null;
  scope_note: string;
  loaded_models: number;
}

export interface LodgingTileResponse {
  tile_index: number;
  row: number;
  col: number;
  bbox: number[];
  predicted_class: string;
  confidence: number;
  probabilities: Record<string, number>;
}

export interface LodgingDetectResponse {
  model_version: string;
  weights_sha256: string;
  image_width: number;
  image_height: number;
  grid_rows: number;
  grid_cols: number;
  lodging_rate: number;
  level: string;
  confidence: number;
  probabilities: Record<string, number>;
  tiles: LodgingTileResponse[];
  elapsed_ms: number;
  is_prototype: boolean;
  scope_note: string;
}

/** E5 倒伏评估原型模型信息（只读文件元信息）。 */
export function fetchLodgingModelInfo(): Promise<LodgingModelInfoResponse> {
  return visionRequest<LodgingModelInfoResponse>('/api/v1/lodging/model');
}

/** 上传受灾地块图像到 POST /api/v1/detect-lodging，返回倒伏率估算、四级等级与网格图块预测。 */
export function detectLodging(file: File, signal?: AbortSignal): Promise<LodgingDetectResponse> {
  const form = new FormData();
  form.append('file', file, file.name);
  return visionRequest<LodgingDetectResponse>('/api/v1/detect-lodging', {
    method: 'POST',
    body: form,
    signal,
  });
}

import type { GrowthStage } from './api';

/** 浏览器会话级暂存：把标定结果交给检测页换算每平方米穗数（不落库、不持久化）。 */
export interface SavedCalibration {
  imageName: string;
  imageWidth: number;
  imageHeight: number;
  coverageAreaM2: number;
  corners: VisionPoint[];
  savedAt: string;
  /** 修订版：由采集页携带到检测页的表单元信息（均可缺省，兼容旧会话） */
  plotId?: number | null;
  plotCode?: string | null;
  plotName?: string | null;
  samplePointId?: number | null;
  samplePointCode?: string | null;
  shootingDate?: string | null;
  growthStage?: GrowthStage | null;
}

const CALIBRATION_KEY = 'wheat-yield:calibration:v1';

export function saveCalibrationSession(value: SavedCalibration): void {
  try {
    window.sessionStorage.setItem(CALIBRATION_KEY, JSON.stringify(value));
  } catch {
    // 隐私模式或配额不足时忽略：检测页会提示未找到标定结果
  }
}

const VALID_STAGES: GrowthStage[] = ['HEADING', 'FLOWERING', 'FILLING', 'MATURITY'];

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

export function loadCalibrationSession(): SavedCalibration | null {
  try {
    const raw = window.sessionStorage.getItem(CALIBRATION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedCalibration>;
    if (
      typeof parsed.coverageAreaM2 !== 'number' ||
      !Number.isFinite(parsed.coverageAreaM2) ||
      parsed.coverageAreaM2 <= 0 ||
      typeof parsed.imageWidth !== 'number' ||
      typeof parsed.imageHeight !== 'number'
    ) {
      return null;
    }
    return {
      imageName: typeof parsed.imageName === 'string' ? parsed.imageName : '未命名图片',
      imageWidth: parsed.imageWidth,
      imageHeight: parsed.imageHeight,
      coverageAreaM2: parsed.coverageAreaM2,
      corners: Array.isArray(parsed.corners) ? (parsed.corners as VisionPoint[]) : [],
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      plotId: typeof parsed.plotId === 'number' && Number.isInteger(parsed.plotId) ? parsed.plotId : null,
      plotCode: optionalString(parsed.plotCode),
      plotName: optionalString(parsed.plotName),
      samplePointId:
        typeof parsed.samplePointId === 'number' && Number.isInteger(parsed.samplePointId) ? parsed.samplePointId : null,
      samplePointCode: optionalString(parsed.samplePointCode),
      shootingDate: optionalString(parsed.shootingDate),
      growthStage: VALID_STAGES.includes(parsed.growthStage as GrowthStage)
        ? (parsed.growthStage as GrowthStage)
        : null,
    };
  } catch {
    return null;
  }
}

export function clearCalibrationSession(): void {
  try {
    window.sessionStorage.removeItem(CALIBRATION_KEY);
  } catch {
    // ignore
  }
}
