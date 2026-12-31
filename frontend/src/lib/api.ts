import { clearAuth, getToken, notifyAuthChange } from './auth';
import type { AuthRole, AuthUser } from './auth';

/**
 * 服务端 REST API 封装（Fastify，默认 http://127.0.0.1:3000，经 Vite 代理的 /api 访问）。
 * 字段与 server/prisma/schema.prisma、server/src/routes/*.ts 保持一致。
 * 除 /health、GET /varieties、/auth/register、/auth/login 外，请求自动带 Bearer 令牌；
 * 收到 401 时清空本地登录态并通知 AuthProvider 跳转登录页。
 * 不引入额外依赖；错误统一抛 ApiError，页面据此区分“未连通 / 401 / 409 / 500”等状态。
 */

export interface VarietyRecord {
  id: number;
  name: string;
  grainsPerSpike: number;
  thousandGrainWeightG: number;
  grainsTolerance: number;
  tgwTolerance: number;
  approvalNo: string | null;
  spikesPerMuWan: number | null;
  theoreticalYieldKgPerMu: number | null;
  source: string | null;
  sourceUrl: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlotOwner {
  id: number;
  username: string;
  role: AuthRole;
}

export type GrowthStage = 'HEADING' | 'FLOWERING' | 'FILLING' | 'MATURITY';

export interface PlotRecord {
  id: number;
  code: string;
  name: string;
  areaMu: number;
  location: string | null;
  sowingDate: string | null;
  varietyId: number | null;
  ownerId: number | null;
  owner: PlotOwner | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  variety: VarietyRecord | null;
}

export interface PlotPayload {
  code: string;
  name: string;
  areaMu: number;
  location?: string;
  varietyId?: number;
  sowingDate?: string;
}

export class ApiError extends Error {
  /** HTTP 状态码；0 表示网络层未连上服务端 */
  status: number;
  issues?: unknown;

  constructor(message: string, status: number, issues?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.issues = issues;
  }
}

const API_BASE = '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const tokenAtRequest = getToken();
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(tokenAtRequest ? { Authorization: `Bearer ${tokenAtRequest}` } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`无法连接服务端（/api）：${detail}`, 0);
  }

  if (response.status === 204) {
    return undefined as T;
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
    // 业务接口 401：令牌过期/失效 → 清空本地登录态并通知 AuthProvider 回登录页；登录/注册接口自身的 401 不清空
    if (response.status === 401 && path !== '/auth/login' && path !== '/auth/register') {
      if (tokenAtRequest && getToken() === tokenAtRequest) {
        clearAuth();
        notifyAuthChange();
      }
    }
    let message = `请求失败（HTTP ${response.status}）`;
    let issues: unknown;
    if (payload && typeof payload === 'object') {
      const body = payload as { error?: unknown; message?: unknown; issues?: unknown };
      if (typeof body.error === 'string' && body.error.trim()) message = body.error;
      else if (typeof body.message === 'string' && body.message.trim()) message = body.message;
      issues = body.issues;
    } else if (typeof payload === 'string' && payload.trim()) {
      message = payload.trim().slice(0, 200);
    }
    throw new ApiError(message, response.status, issues);
  }

  return payload as T;
}

export interface AuthResponse {
  user: AuthUser;
  token: string;
}

/** 注册：服务端固定创建 FARMER 账号并返回令牌（不接受客户端指定角色）。 */
export function registerAccount(payload: { username: string; password: string }): Promise<AuthResponse> {
  return request<AuthResponse>('/auth/register', { method: 'POST', body: JSON.stringify(payload) });
}

export function loginAccount(payload: { username: string; password: string }): Promise<AuthResponse> {
  return request<AuthResponse>('/auth/login', { method: 'POST', body: JSON.stringify(payload) });
}

export function fetchMe(): Promise<AuthUser> {
  return request<AuthUser>('/auth/me');
}

export function fetchVarieties(): Promise<VarietyRecord[]> {
  return request<VarietyRecord[]>('/varieties');
}

export function fetchPlots(): Promise<PlotRecord[]> {
  return request<PlotRecord[]>('/plots');
}

export function fetchPlot(id: number): Promise<PlotRecord> {
  return request<PlotRecord>(`/plots/${id}`);
}

export function createPlot(payload: PlotPayload): Promise<PlotRecord> {
  return request<PlotRecord>('/plots', { method: 'POST', body: JSON.stringify(payload) });
}

export function updatePlot(id: number, payload: Partial<PlotPayload>): Promise<PlotRecord> {
  return request<PlotRecord>(`/plots/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export function deletePlot(id: number): Promise<void> {
  return request<void>(`/plots/${id}`, { method: 'DELETE' });
}

export interface DetectionPayload {
  plotId: number;
  type?: 'SPIKE' | 'SEEDLING' | 'LODGING';
  imagePath: string;
  imageHash: string;
  width: number;
  height: number;
  coverageAreaM2?: number;
  modelVersion: string;
  detectedCount: number;
  correctedCount?: number;
  meanConfidence?: number;
  boxes: [number, number, number, number, number][];
  /** 修订版 M4：可选关联样点、实际拍摄日期、生育期与阈值快照；历史调用可不传 */
  samplePointId?: number | null;
  shootingDate?: string | null;
  growthStage?: GrowthStage | null;
  confThreshold?: number;
  iouThreshold?: number;
}

export interface DetectionSaved {
  captureId: number;
  detection: {
    id: number;
    captureId: number;
    modelVersion: string;
    detectedCount: number;
    correctedCount: number | null;
    meanConfidence: number | null;
    confThreshold: number | null;
    iouThreshold: number | null;
    createdAt: string;
  };
}

export interface PlotDetectionItem {
  captureId: number;
  detectionId: number;
  type: 'SPIKE' | 'SEEDLING' | 'LODGING';
  capturedAt: string;
  imagePath: string;
  imageHash: string;
  width: number;
  height: number;
  coverageAreaM2: number | null;
  modelVersion: string;
  detectedCount: number;
  correctedCount: number | null;
  meanConfidence: number | null;
  confThreshold: number | null;
  iouThreshold: number | null;
  samplePointId: number | null;
  samplePointCode: string | null;
  shootingDate: string | null;
  growthStage: GrowthStage | null;
  isDemo: boolean;
  boxCount: number;
  detectionCreatedAt: string;
}

export interface PlotDetectionsResponse {
  plot: {
    id: number;
    code: string;
    name: string;
    areaMu: number;
    variety: { id: number; name: string } | null;
  };
  records: PlotDetectionItem[];
}

/** 查询某地块已落库的检测记录（A-2 导出数据源）。 */
export function fetchPlotDetections(plotId: number): Promise<PlotDetectionsResponse> {
  return request<PlotDetectionsResponse>(`/plots/${plotId}/detections`);
}

/** 保存检测记录（服务端事务写入 captures + detection_results；图像二进制不落库）。 */
export function createDetectionRecord(payload: DetectionPayload): Promise<DetectionSaved> {
  return request<DetectionSaved>('/detections', { method: 'POST', body: JSON.stringify(payload) });
}

// ===== 修订版 M4：样点管理、样点代表性、系统设置、穗密度对比 =====

export interface SamplePointRecord {
  id: number;
  plotId: number;
  code: string;
  locationDesc: string | null;
  sampledAt: string | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  captureCount: number;
}

export interface SamplePointPayload {
  code: string;
  locationDesc?: string | null;
  sampledAt?: string | null;
}

export function fetchPlotSamplePoints(plotId: number): Promise<SamplePointRecord[]> {
  return request<SamplePointRecord[]>(`/plots/${plotId}/sample-points`);
}

export function createSamplePoint(plotId: number, payload: SamplePointPayload): Promise<SamplePointRecord> {
  return request<SamplePointRecord>(`/plots/${plotId}/sample-points`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateSamplePoint(
  samplePointId: number,
  payload: Partial<SamplePointPayload>,
): Promise<SamplePointRecord> {
  return request<SamplePointRecord>(`/sample-points/${samplePointId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteSamplePoint(samplePointId: number): Promise<void> {
  return request<void>(`/sample-points/${samplePointId}`, { method: 'DELETE' });
}

export interface SettingsRecord {
  confThreshold: number;
  iouThreshold: number;
  calibrationWidthMm: number;
  calibrationHeightMm: number;
  cvThresholdPercent: number;
  updatedAt: string;
  defaults: SettingsValues;
}

export interface SettingsValues {
  confThreshold: number;
  iouThreshold: number;
  calibrationWidthMm: number;
  calibrationHeightMm: number;
  cvThresholdPercent: number;
}

export function fetchSettings(): Promise<SettingsRecord> {
  return request<SettingsRecord>('/settings');
}

export function updateSettings(payload: SettingsValues): Promise<SettingsRecord> {
  return request<SettingsRecord>('/settings', { method: 'PUT', body: JSON.stringify(payload) });
}

export function resetDefaultSettings(): Promise<SettingsRecord> {
  return request<SettingsRecord>('/settings/reset-defaults', { method: 'POST' });
}

export interface ClearRecordsCounts {
  plots: number;
  samplePoints: number;
  captures: number;
  detectionResults: number;
  seedlingRecords: number;
  yieldEstimates: number;
  lodgingReports: number;
}

export interface ClearRecordsResponse {
  cleared: boolean;
  preview: boolean;
  requiredConfirmText: string;
  counts: ClearRecordsCounts;
}

/** 清空业务记录：不传 confirm 为预览将删条数；传 confirm:"清空记录" 才真正删除当前用户业务记录。 */
export function clearOwnRecords(payload: { confirm?: string; dryRun?: boolean } = {}): Promise<ClearRecordsResponse> {
  return request<ClearRecordsResponse>('/settings/clear-records', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface RepresentativenessSample {
  samplePointId: number;
  samplePointCode: string;
  captureId: number;
  date: string;
  dateKey: string;
  count: number;
  coverageAreaM2: number;
  densityPerM2: number;
  isDemo: boolean;
}

export interface RepresentativenessOutlier extends RepresentativenessSample {
  leaveOneOutCvPercent: number | null;
  cvDropPercent: number | null;
}

export interface RepresentativenessGroup {
  growthStage: GrowthStage | null;
  growthStageLabel: string;
  n: number;
  thresholdPercent: number;
  status: 'INSUFFICIENT' | 'OK' | 'HIGH_VARIATION';
  message: string | null;
  meanDensityPerM2: number | null;
  sampleStdDev: number | null;
  cvPercent: number | null;
  minDensityPerM2: number | null;
  maxDensityPerM2: number | null;
  outliers: RepresentativenessOutlier[];
  samples: RepresentativenessSample[];
  suggestion: string;
}

export interface PlotRepresentativenessResponse {
  plot: {
    id: number;
    code: string;
    name: string;
    areaMu: number;
    isDemo: boolean;
    variety: { id: number; name: string } | null;
  };
  cvThresholdPercent: number;
  groupBy: 'PLOT_GROWTH_STAGE';
  observationCount: number;
  rawValidCaptureCount: number;
  groups: RepresentativenessGroup[];
  notes: string[];
}

export function fetchPlotRepresentativeness(
  plotId: number,
  growthStage?: GrowthStage,
): Promise<PlotRepresentativenessResponse> {
  const query = growthStage ? `?growthStage=${growthStage}` : '';
  return request<PlotRepresentativenessResponse>(`/plots/${plotId}/representativeness${query}`);
}

export type DensityGroupBy = 'PLOT' | 'VARIETY' | 'GROWTH_STAGE';

export interface DensityComparePoint {
  captureId: number;
  samplePointId: number | null;
  samplePointCode: string | null;
  date: string;
  dateKey: string;
  count: number;
  coverageAreaM2: number;
  densityPerM2: number;
  isDemo: boolean;
}

export interface DensityCompareGroup {
  key: string;
  label: string;
  meta: {
    plotId?: number;
    varietyId?: number | null;
    growthStage?: GrowthStage | null;
  };
  n: number;
  meanDensityPerM2: number | null;
  sampleStdDev: number | null;
  cvPercent: number | null;
  minDensityPerM2: number | null;
  maxDensityPerM2: number | null;
  points: DensityComparePoint[];
}

export interface DensityTrendSeries {
  key: string;
  label: string;
  points: Array<{
    date: string;
    n: number;
    meanDensityPerM2: number;
    minDensityPerM2: number;
    maxDensityPerM2: number;
  }>;
}

export interface DensityCompareResponse {
  groupBy: DensityGroupBy;
  filters: {
    plotId: number | null;
    varietyId: number | null;
    growthStage: GrowthStage | null;
  };
  cvThresholdPercent: number;
  unit: string;
  observationCount: number;
  rawValidCaptureCount: number;
  groups: DensityCompareGroup[];
  trend: DensityTrendSeries[];
  notes: string[];
}

export interface DensityCompareQuery {
  groupBy?: DensityGroupBy;
  plotId?: number;
  varietyId?: number;
  growthStage?: GrowthStage;
}

export function fetchDensityCompare(params: DensityCompareQuery = {}): Promise<DensityCompareResponse> {
  const search = new URLSearchParams();
  if (params.groupBy) search.set('groupBy', params.groupBy);
  if (params.plotId != null) search.set('plotId', String(params.plotId));
  if (params.varietyId != null) search.set('varietyId', String(params.varietyId));
  if (params.growthStage) search.set('growthStage', params.growthStage);
  const query = search.toString();
  return request<DensityCompareResponse>(`/density-compare${query ? `?${query}` : ''}`);
}

export interface TrendPoint {
  captureId: number;
  type: 'SPIKE';
  label: string;
  capturedAt: string;
  shootingDate: string | null;
  effectiveDate: string;
  growthStage: GrowthStage | null;
  samplePointId: number | null;
  samplePointCode: string | null;
  isDemo: boolean;
  modelVersion: string | null;
  detectedCount: number | null;
  correctedCount: number | null;
  coverageAreaM2: number | null;
  perM2: number | null;
  perM2Basis: 'COUNT_DIV_AREA' | null;
  meanConfidence: number | null;
  confThreshold: number | null;
  iouThreshold: number | null;
}

export interface PlotTrendResponse {
  plot: {
    id: number;
    code: string;
    name: string;
    areaMu: number;
    isDemo?: boolean;
    variety: { id: number; name: string } | null;
  };
  countBasisNote?: string;
  points: TrendPoint[];
}

/** 查询某地块的多期麦穗密度记录（仅 SPIKE，单地块多期）。 */
export function fetchPlotTrend(plotId: number): Promise<PlotTrendResponse> {
  return request<PlotTrendResponse>(`/plots/${plotId}/trend`);
}

export interface SeedlingPayload {
  plotId: number;
  imagePath: string;
  imageHash: string;
  width: number;
  height: number;
  coverageAreaM2: number;
  rawCount: number;
  correctedCount: number;
  modelVersion: string;
  meanConfidence?: number;
  areaSource: 'CALIBRATION' | 'MANUAL';
}

export interface SeedlingRecordSaved {
  captureId: number;
  seedlingRecord: {
    id: number;
    captureId: number;
    leafTipsPerM2: number | null;
    rawCount: number | null;
    correctedCount: number | null;
    modelVersion: string | null;
    meanConfidence: number | null;
    seedlingGrade: string;
    countBasis: string;
    createdAt: string;
  };
  countBasisNote: string;
}

export interface PlotSeedlingItem {
  captureId: number;
  seedlingRecordId: number;
  capturedAt: string;
  imagePath: string;
  imageHash: string;
  width: number;
  height: number;
  coverageAreaM2: number | null;
  areaSource: 'CALIBRATION' | 'MANUAL' | null;
  rawCount: number | null;
  correctedCount: number | null;
  leafTipsPerM2: number | null;
  seedlingGrade: string;
  modelVersion: string | null;
  meanConfidence: number | null;
  countBasis: string;
  createdAt: string;
}

export interface PlotSeedlingsResponse {
  plot: {
    id: number;
    code: string;
    name: string;
    areaMu: number;
    variety: { id: number; name: string } | null;
  };
  countBasisNote: string;
  gradeNote: string;
  records: PlotSeedlingItem[];
}

/** 查询某地块已落库的苗期叶尖计数记录（C1）。 */
export function fetchPlotSeedlings(plotId: number): Promise<PlotSeedlingsResponse> {
  return request<PlotSeedlingsResponse>(`/plots/${plotId}/seedlings`);
}

/** 保存苗期叶尖计数记录（服务端事务写入 captures(type=SEEDLING) + seedling_records）。 */
export function createSeedlingRecord(payload: SeedlingPayload): Promise<SeedlingRecordSaved> {
  return request<SeedlingRecordSaved>('/seedlings', { method: 'POST', body: JSON.stringify(payload) });
}

export interface LodgingTileRecord {
  tileIndex: number;
  row: number;
  col: number;
  bbox: [number, number, number, number];
  predictedClass: string;
  confidence: number;
  probabilities: Record<string, number>;
}

export interface LodgingReportPayload {
  plotId: number;
  imagePath: string;
  imageHash: string;
  width: number;
  height: number;
  modelVersion: string;
  lodgingRate: number;
  level: string;
  meanConfidence?: number;
  gridRows?: number;
  gridCols?: number;
  tiles: LodgingTileRecord[];
}

export interface LodgingReportSaved {
  captureId: number;
  report: {
    id: number;
    plotId: number;
    captureId: number;
    lodgingRate: number;
    level: string;
    imageFingerprint: string;
    modelVersion: string | null;
    meanConfidence: number | null;
    tiles: LodgingTileRecord[];
    pdfPath: string | null;
    createdAt: string;
  };
  rateNote: string;
  scopeNote: string;
}

export interface PlotLodgingItem {
  captureId: number;
  reportId: number;
  capturedAt: string;
  imagePath: string;
  imageFingerprint: string;
  width: number;
  height: number;
  modelVersion: string | null;
  lodgingRate: number;
  level: string;
  meanConfidence: number | null;
  tiles: LodgingTileRecord[];
  pdfPath: string | null;
  pdfAvailable: boolean;
  createdAt: string;
}

export interface PlotLodgingReportsResponse {
  plot: {
    id: number;
    code: string;
    name: string;
    areaMu: number;
    variety: { id: number; name: string } | null;
  };
  levels: string[];
  rateNote: string;
  levelNote: string;
  scopeNote: string;
  records: PlotLodgingItem[];
}

/** 查询某地块已落库的倒伏查勘记录（E5 扩展原型）。 */
export function fetchPlotLodgingReports(plotId: number): Promise<PlotLodgingReportsResponse> {
  return request<PlotLodgingReportsResponse>(`/plots/${plotId}/lodging-reports`);
}

/** 保存倒伏查勘记录（服务端事务写入 captures(type=LODGING) + lodging_reports；同图指纹重复返回 409）。 */
export function createLodgingReport(payload: LodgingReportPayload): Promise<LodgingReportSaved> {
  return request<LodgingReportSaved>('/lodging-reports', { method: 'POST', body: JSON.stringify(payload) });
}

export interface YieldEstimatePayload {
  /** 亩穗数（穗/亩） */
  spikesPerMu: number;
  /** 穗粒数（粒/穗） */
  grainsPerSpike: number;
  /** 千粒重（克） */
  thousandGrainWeightG: number;
  /** 穗粒数容差，0~1 小数（如 0.15 表示 ±15%） */
  grainsTolerance: number;
  /** 千粒重容差，0~1 小数 */
  tgwTolerance: number;
  /** 参数来源与口径说明快照（≤180 字符） */
  parameterSource?: string;
}

export interface YieldEstimateItem {
  id: number;
  plotId: number;
  captureId: number | null;
  spikesPerM2: number | null;
  spikesPerMu: number;
  grainsPerSpike: number;
  thousandGrainWeightG: number;
  yieldKgPerMu: number;
  yieldLowKgPerMu: number;
  yieldHighKgPerMu: number;
  parameterSource: string | null;
  isTheoretical: boolean;
  createdAt: string;
}

export interface PlotYieldEstimatesResponse {
  plot: {
    id: number;
    code: string;
    name: string;
    areaMu: number;
    variety: { id: number; name: string } | null;
  };
  records: YieldEstimateItem[];
}

/** 查询某地块已保存的估产记录（A-3 导出数据源）。 */
export function fetchPlotYieldEstimates(plotId: number): Promise<PlotYieldEstimatesResponse> {
  return request<PlotYieldEstimatesResponse>(`/plots/${plotId}/yield-estimates`);
}

/** 保存估产记录：服务端按三要素公式复算并落库参数快照。 */
export function createYieldEstimate(
  plotId: number,
  payload: YieldEstimatePayload,
): Promise<{ record: YieldEstimateItem }> {
  return request<{ record: YieldEstimateItem }>(`/plots/${plotId}/yield-estimates`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
