/**
 * 地块归属与角色可见性：
 * - FARMER：仅本人地块可读写；
 * - AGRI_STAFF：本人地块可读写，全部地块可读（只读查看他人地块）；
 * - ADMIN：全部地块可读写。
 * 读取越权返回 404（不暴露他人地块是否存在），写入越权返回 403。
 */
import type { Prisma } from '@prisma/client';

import type { AuthUser } from '../auth.js';
import { prisma } from './prisma.js';

export const plotInclude = {
  variety: true,
  owner: { select: { id: true, username: true, role: true } },
} satisfies Prisma.PlotInclude;

export type PlotWithRelations = Prisma.PlotGetPayload<{ include: typeof plotInclude }>;

type PlotAccessResult =
  | { plot: PlotWithRelations; status?: undefined; error?: undefined }
  | { plot: null; status: 403 | 404; error: string };

export async function findAccessiblePlot(
  plotId: number,
  user: AuthUser,
  mode: 'read' | 'write',
): Promise<PlotAccessResult> {
  const plot = await prisma.plot.findUnique({ where: { id: plotId }, include: plotInclude });
  if (!plot) {
    return { plot: null, status: 404, error: '地块不存在' };
  }
  if (user.role === 'ADMIN') {
    return { plot };
  }
  const isOwner = plot.ownerId === user.id;
  if (mode === 'write') {
    if (isOwner) return { plot };
    return { plot: null, status: 403, error: '无权操作该地块' };
  }
  if (isOwner || user.role === 'AGRI_STAFF') {
    return { plot };
  }
  return { plot: null, status: 404, error: '地块不存在或无权访问' };
}

/** 列表查询范围：农户仅本人，农技人员与管理员可查看全部。 */
export function plotListWhere(user: AuthUser): Prisma.PlotWhereInput {
  return user.role === 'FARMER' ? { ownerId: user.id } : {};
}
