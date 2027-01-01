import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// server/src/lib or server/dist/lib -> repo root -> project root (contains wheat-data)
const REPO_ROOT = path.resolve(HERE, '../../..');
const PROJECT_ROOT = path.resolve(REPO_ROOT, '..');

export type ModelWeightRole = 'active' | 'degraded';

export interface ModelWeightSpec {
  key: 'detection' | 'seedling' | 'lodging';
  label: string;
  role: ModelWeightRole;
  envVar: string;
  defaultPath: string;
  expectedSha256: string;
  expectedSizeBytes: number;
}

export interface ModelWeightStatus {
  key: ModelWeightSpec['key'];
  label: string;
  role: ModelWeightRole;
  envVar: string;
  path: string;
  exists: boolean;
  sizeBytes: number | null;
  expectedSizeBytes: number;
  sha256: string | null;
  expectedSha256: string;
  sizeMatches: boolean;
  sha256Matches: boolean;
  matchesExpected: boolean;
  ok: boolean;
  error: string | null;
}

export const MODEL_WEIGHT_SPECS: ModelWeightSpec[] = [
  {
    key: 'detection',
    label: 'E1 麦穗检测（YOLOv8n · GPU 120 轮）',
    role: 'active',
    envVar: 'WHEAT_MODEL_PATH',
    defaultPath: path.join(
      PROJECT_ROOT,
      'wheat-data',
      'gpu120-results',
      'results-E1-main-120',
      'E1-main-120',
      'runs',
      'yolov8n_gpu_e120',
      'weights',
      'best.pt',
    ),
    expectedSha256: 'e63fbd0916d91bee520677e23d92941be298741947fdc62c8833f8b505705b4c',
    expectedSizeBytes: 6516266,
  },
  {
    key: 'seedling',
    label: 'C1 苗期叶尖计数（已降级，仅保留）',
    role: 'degraded',
    envVar: 'WHEAT_SEEDLING_MODEL_PATH',
    defaultPath: 'D:\\datasets\\wheat\\seedling_experiment\\leaftip_cnn.pt',
    expectedSha256: '467ed7c81c023c9c3475d672f32e57d54f43655ca70fa38fecad8e62c32ec8b4',
    expectedSizeBytes: 66578,
  },
  {
    key: 'lodging',
    label: 'E5 倒伏评估（已降级，仅保留）',
    role: 'degraded',
    envVar: 'WHEAT_LODGING_MODEL_PATH',
    defaultPath: 'D:\\datasets\\wheat\\lodging_e5\\lodging_yolov8n_cls.pt',
    expectedSha256: '61734acf8375cf8e1d4f5c79491d2aaf178bed0d4c77944229bb718f0a3b9533',
    expectedSizeBytes: 2969672,
  },
];

export function resolveModelWeightPath(spec: ModelWeightSpec, env: NodeJS.ProcessEnv = process.env): string {
  const override = env[spec.envVar]?.trim();
  return override ? override : spec.defaultPath;
}

export async function sha256File(filePath: string): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export async function inspectModelWeights(
  specs: ModelWeightSpec[] = MODEL_WEIGHT_SPECS,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ ok: boolean; items: ModelWeightStatus[] }> {
  const items: ModelWeightStatus[] = [];
  for (const spec of specs) {
    const resolvedPath = resolveModelWeightPath(spec, env);
    const base: ModelWeightStatus = {
      key: spec.key,
      label: spec.label,
      role: spec.role,
      envVar: spec.envVar,
      path: resolvedPath,
      exists: false,
      sizeBytes: null,
      expectedSizeBytes: spec.expectedSizeBytes,
      sha256: null,
      expectedSha256: spec.expectedSha256,
      sizeMatches: false,
      sha256Matches: false,
      matchesExpected: false,
      ok: false,
      error: null,
    };
    try {
      const info = await stat(resolvedPath);
      if (!info.isFile()) {
        base.error = '目标存在但不是文件';
        items.push(base);
        continue;
      }
      base.exists = true;
      base.sizeBytes = info.size;
      base.sizeMatches = info.size === spec.expectedSizeBytes;
      const digest = await sha256File(resolvedPath);
      base.sha256 = digest;
      base.sha256Matches = digest === spec.expectedSha256;
      base.matchesExpected = base.sizeMatches && base.sha256Matches;
      base.ok = base.matchesExpected;
      if (!base.ok) {
        base.error = base.sizeMatches ? 'SHA-256 与预期不一致' : '文件大小与预期不一致';
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      base.error = code === 'ENOENT' ? '权重文件不存在' : error instanceof Error ? error.message : String(error);
    }
    items.push(base);
  }
  return { ok: items.every((item) => item.ok), items };
}
