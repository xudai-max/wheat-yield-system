"""标定与面积换算：由标定物角点求单应矩阵，得到画面覆盖的实际面积（m²）。

典型流程::

    corners = [(x1, y1), (x2, y2), (x3, y3), (x4, y4)]  # 标定物（如 A4 纸）四角像素坐标
    result = solve_calibration(calibration_corners=corners, image_size=(4000, 3000))
    result.coverage_area_m2  # 画面覆盖的实际面积

约定：
- 图像坐标系：原点在左上角，x 向右、y 向下，单位为像素；
- 物理平面坐标系：原点在标定物左上角，x 向右、y 向下，单位为米；
- 标定物默认按竖放在画面中的 A4 纸处理（宽 0.210 m，高 0.297 m）。
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

import numpy as np

A4_WIDTH_M = 0.210
A4_HEIGHT_M = 0.297
A4_AREA_M2 = A4_WIDTH_M * A4_HEIGHT_M

Point = tuple[float, float]


class CalibrationError(ValueError):
    """标定失败：角点数量不对、角点退化、面积非法等。"""


@dataclass(frozen=True)
class CalibrationResult:
    """一次标定的结果。"""

    homography: np.ndarray  # 3x3，图像像素平面 -> 标定物所在物理平面（米）
    plane_width_m: float
    plane_height_m: float
    image_width: int
    image_height: int
    coverage_area_m2: float  # 画面四角映射回物理平面后围成的面积


def order_quad(points: Sequence[Sequence[float]]) -> np.ndarray:
    """把任意顺序的四个角点排成 ``[左上, 右上, 右下, 左下]``。

    做法：先绕质心按屏幕坐标下的顺时针角度排序，再旋转到以最靠近左上角的点
    （x + y 最小）为起点，最后校验四个点构成凸四边形。
    """
    pts = np.asarray(points, dtype=np.float64)
    if pts.shape != (4, 2):
        raise CalibrationError(f"需要恰好 4 个二维角点，实际 shape={pts.shape}")
    if not np.all(np.isfinite(pts)):
        raise CalibrationError("角点坐标包含非有限值")

    center = pts.mean(axis=0)
    rel = pts - center
    if np.any(np.hypot(rel[:, 0], rel[:, 1]) < 1e-9):
        raise CalibrationError("角点与质心重合或存在重合点，无法排序")

    # 屏幕坐标（y 向下）中，角度升序对应视觉上的顺时针顺序
    order = np.argsort(np.arctan2(rel[:, 1], rel[:, 0]))
    ordered = pts[order]
    start = int(np.argmin(ordered.sum(axis=1)))
    ordered = np.roll(ordered, -start, axis=0)

    # 连续三点叉积应同为正（凸四边形，顺时针）
    for i in range(4):
        a, b, c = ordered[i], ordered[(i + 1) % 4], ordered[(i + 2) % 4]
        cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        if cross <= 0:
            raise CalibrationError("角点不构成凸四边形（存在凹点、共线或自交）")
    return ordered


def compute_homography(
    src: Sequence[Sequence[float]], dst: Sequence[Sequence[float]]
) -> np.ndarray:
    """用 DLT 求 3x3 单应矩阵 ``H``，满足 ``dst ~ H @ src``（齐次坐标）。"""
    src_pts = np.asarray(src, dtype=np.float64)
    dst_pts = np.asarray(dst, dtype=np.float64)
    if src_pts.shape != (4, 2) or dst_pts.shape != (4, 2):
        raise CalibrationError("求解单应矩阵需要 4 对二维点")
    if not (np.all(np.isfinite(src_pts)) and np.all(np.isfinite(dst_pts))):
        raise CalibrationError("点坐标包含非有限值")

    rows = []
    for (x, y), (u, v) in zip(src_pts, dst_pts):
        rows.append([-x, -y, -1.0, 0.0, 0.0, 0.0, u * x, u * y, u])
        rows.append([0.0, 0.0, 0.0, -x, -y, -1.0, v * x, v * y, v])
    a = np.asarray(rows, dtype=np.float64)

    _, singular, vt = np.linalg.svd(a)
    if singular.size < 8 or singular[7] <= 1e-10 * singular[0]:
        raise CalibrationError("点集退化（存在重合或三点共线），无法求解单应矩阵")

    h = vt[-1].reshape(3, 3)
    if abs(h[2, 2]) < 1e-12:
        raise CalibrationError("单应矩阵退化，无法归一化")
    return h / h[2, 2]


def apply_homography(homography: np.ndarray, points: Sequence[Sequence[float]]) -> np.ndarray:
    """把一组二维点经单应矩阵映射到目标平面，返回 ``(N, 2)`` 数组。"""
    h = np.asarray(homography, dtype=np.float64)
    if h.shape != (3, 3):
        raise CalibrationError(f"单应矩阵应为 3x3，实际 shape={h.shape}")
    pts = np.asarray(points, dtype=np.float64).reshape(-1, 2)
    homogeneous = np.hstack([pts, np.ones((len(pts), 1), dtype=np.float64)])
    mapped = homogeneous @ h.T
    w = mapped[:, 2:3]
    if np.any(np.abs(w) < 1e-12):
        raise CalibrationError("映射结果位于无穷远（齐次坐标 w≈0）")
    return mapped[:, :2] / w


def polygon_area(points: Sequence[Sequence[float]]) -> float:
    """用鞋带公式求多边形面积（取绝对值）。"""
    pts = np.asarray(points, dtype=np.float64).reshape(-1, 2)
    if len(pts) < 3:
        return 0.0
    x, y = pts[:, 0], pts[:, 1]
    return float(abs(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))) / 2.0)


def solve_calibration(
    calibration_corners: Sequence[Sequence[float]],
    image_size: tuple[int, int],
    *,
    plane_width_m: float = A4_WIDTH_M,
    plane_height_m: float = A4_HEIGHT_M,
) -> CalibrationResult:
    """由标定物四角像素坐标与图像尺寸，求画面覆盖的实际面积。

    参数
    ----
    calibration_corners:
        标定物四个角点在图像中的像素坐标，顺序任意（内部会排序为左上→右上→右下→左下）。
    image_size:
        ``(宽, 高)``，单位像素。
    plane_width_m / plane_height_m:
        标定物实际尺寸（米），默认 A4 纸 0.210 × 0.297。
    """
    if len(image_size) != 2:
        raise CalibrationError("image_size 应为 (宽, 高)")
    image_width, image_height = int(image_size[0]), int(image_size[1])
    if image_width <= 0 or image_height <= 0:
        raise CalibrationError("图像尺寸必须为正整数")
    if plane_width_m <= 0 or plane_height_m <= 0:
        raise CalibrationError("标定物尺寸必须为正数")

    ordered = order_quad(calibration_corners)
    target = np.array(
        [
            [0.0, 0.0],
            [plane_width_m, 0.0],
            [plane_width_m, plane_height_m],
            [0.0, plane_height_m],
        ],
        dtype=np.float64,
    )
    homography = compute_homography(ordered, target)

    image_corners = np.array(
        [[0.0, 0.0], [image_width, 0.0], [image_width, image_height], [0.0, image_height]],
        dtype=np.float64,
    )
    coverage_quad = apply_homography(homography, image_corners)
    coverage_area = polygon_area(coverage_quad)
    if not np.isfinite(coverage_area) or coverage_area <= 0:
        raise CalibrationError("计算得到的覆盖面积非法，请检查标定物角点")

    return CalibrationResult(
        homography=homography,
        plane_width_m=float(plane_width_m),
        plane_height_m=float(plane_height_m),
        image_width=image_width,
        image_height=image_height,
        coverage_area_m2=coverage_area,
    )