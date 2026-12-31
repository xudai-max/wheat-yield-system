import type { UserSetting } from '@prisma/client';

import { prisma } from './prisma.js';

/** 修订版 M4：系统设置默认值（按用户保存，未建行时自动创建）。 */
export const DEFAULT_SETTINGS = {
  confThreshold: 0.25,
  iouThreshold: 0.6,
  calibrationWidthMm: 210,
  calibrationHeightMm: 297,
  cvThresholdPercent: 15,
} as const;

export type SettingsValues = {
  confThreshold: number;
  iouThreshold: number;
  calibrationWidthMm: number;
  calibrationHeightMm: number;
  cvThresholdPercent: number;
};

export type SettingsResponse = SettingsValues & {
  updatedAt: string;
  defaults: SettingsValues;
};

export function serializeSettings(row: UserSetting): SettingsResponse {
  return {
    confThreshold: row.confThreshold,
    iouThreshold: row.iouThreshold,
    calibrationWidthMm: row.calibrationWidthMm,
    calibrationHeightMm: row.calibrationHeightMm,
    cvThresholdPercent: row.cvThresholdPercent,
    updatedAt: row.updatedAt.toISOString(),
    defaults: { ...DEFAULT_SETTINGS },
  };
}

/** 读取当前用户设置；不存在时按默认值创建一行（幂等）。 */
export async function getOrCreateSettings(userId: number): Promise<UserSetting> {
  return prisma.userSetting.upsert({
    where: { userId },
    update: {},
    create: { userId, ...DEFAULT_SETTINGS },
  });
}
