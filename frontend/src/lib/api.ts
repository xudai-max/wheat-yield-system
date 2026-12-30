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

export interface TrendPoint {
  captureId: number;
  type: 'SPIKE' | 'SEEDLING';
  label: string;
  capturedAt: string;
  modelVersion: string | null;
  detectedCount: number | null;
  correctedCount: number | null;
  coverageAreaM2: number | null;
  perM2: number | null;
  perM2Basis: 'LEAF_TIP' | 'RECORDED_SEEDLING' | 'COUNT_DIV_AREA' | null;
  meanConfidence: number | null;
  seedlingGrade: string | null;
  countBasis?: 'LEAF_TIP' | 'SPIKE';
}

export interface PlotTrendResponse {
  plot: {
    id: number;
    code: string;
    name: string;
    areaMu: number;
    variety: { id: number; name: string } | null;
  };
  countBasisNote?: string;
  points: TrendPoint[];
}

/** 查询某地块的多期长势记录（苗期叶尖 / 灌浆期麦穗）。 */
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
