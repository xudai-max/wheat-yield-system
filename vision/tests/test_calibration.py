"""标定与面积换算单元测试。运行：cd vision && python -m unittest discover -s tests -v"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wheat_vision.calibration import (  # noqa: E402
    A4_HEIGHT_M,
    A4_WIDTH_M,
    CalibrationError,
    apply_homography,
    compute_homography,
    order_quad,
    polygon_area,
    solve_calibration,
)


class OrderQuadTests(unittest.TestCase):
    def test_orders_shuffled_corners_clockwise_from_top_left(self):
        shuffled = [(90, 80), (10, 10), (90, 10), (10, 80)]
        ordered = order_quad(shuffled)
        expected = np.array([[10, 10], [90, 10], [90, 80], [10, 80]], dtype=float)
        np.testing.assert_array_equal(ordered, expected)

    def test_rejects_wrong_number_of_points(self):
        with self.assertRaises(CalibrationError):
            order_quad([(0, 0), (1, 0), (1, 1)])

    def test_rejects_non_convex_quad(self):
        with self.assertRaises(CalibrationError):
            order_quad([(0, 0), (10, 0), (10, 10), (2, 2)])

    def test_rejects_non_finite_values(self):
        with self.assertRaises(CalibrationError):
            order_quad([(0, 0), (float("nan"), 0), (1, 1), (0, 1)])


class HomographyTests(unittest.TestCase):
    def test_polygon_area(self):
        self.assertAlmostEqual(polygon_area([(0, 0), (2, 0), (2, 3), (0, 3)]), 6.0)
        self.assertAlmostEqual(polygon_area([(0, 0), (2, 0), (0, 2)]), 2.0)

    def test_homography_maps_source_to_destination(self):
        src = [(120, 80), (520, 70), (560, 650), (90, 610)]
        dst = [(0, 0), (A4_WIDTH_M, 0), (A4_WIDTH_M, A4_HEIGHT_M), (0, A4_HEIGHT_M)]
        h = compute_homography(src, dst)
        mapped = apply_homography(h, src)
        np.testing.assert_allclose(mapped, dst, atol=1e-9)

    def test_degenerate_collinear_points_raise(self):
        src = [(0, 0), (1, 0), (2, 0), (3, 0)]
        dst = [(0, 0), (1, 0), (1, 1), (0, 1)]
        with self.assertRaises(CalibrationError):
            compute_homography(src, dst)


class SolveCalibrationTests(unittest.TestCase):
    def setUp(self):
        # 2000 像素/米，A4 纸在 4000x3000 图像中的位置
        self.image_size = (4000, 3000)
        self.corners = [(1000, 800), (1420, 800), (1420, 1394), (1000, 1394)]

    def test_axis_aligned_coverage_area(self):
        result = solve_calibration(self.corners, self.image_size)
        # 画面 4000x3000 像素，按 2000 像素/米 折算为 2.0 m x 1.5 m = 3.0 m²
        self.assertAlmostEqual(result.coverage_area_m2, 3.0, places=9)
        self.assertEqual(result.image_width, 4000)
        self.assertEqual(result.image_height, 3000)

    def test_corner_order_does_not_matter(self):
        shuffled = [self.corners[2], self.corners[0], self.corners[3], self.corners[1]]
        r1 = solve_calibration(self.corners, self.image_size)
        r2 = solve_calibration(shuffled, self.image_size)
        self.assertAlmostEqual(r1.coverage_area_m2, r2.coverage_area_m2, places=9)
        np.testing.assert_allclose(r1.homography, r2.homography, atol=1e-9)

    def test_perspective_view_recovers_plane_area(self):
        # 人为构造带透视的 平面(米) -> 像素 单应矩阵
        h_plane_to_pixel = np.array(
            [
                [1600.0, 120.0, 900.0],
                [40.0, 1750.0, 500.0],
                [0.04, 0.01, 1.0],
            ]
        )
        plane_corners = np.array(
            [
                [0.0, 0.0],
                [A4_WIDTH_M, 0.0],
                [A4_WIDTH_M, A4_HEIGHT_M],
                [0.0, A4_HEIGHT_M],
            ]
        )
        pixel_corners = apply_homography(h_plane_to_pixel, plane_corners)

        result = solve_calibration(pixel_corners.tolist(), self.image_size)

        # 独立计算期望面积：图像四角经逆矩阵映射回物理平面
        image_corners = np.array([[0, 0], [4000, 0], [4000, 3000], [0, 3000]], dtype=float)
        expected_quad = apply_homography(np.linalg.inv(h_plane_to_pixel), image_corners)
        expected_area = polygon_area(expected_quad)
        self.assertAlmostEqual(result.coverage_area_m2, expected_area, places=6)

        # 单应矩阵应把标定物四角准确映回 [0,0]..[W,H]
        mapped = apply_homography(result.homography, pixel_corners)
        np.testing.assert_allclose(mapped, plane_corners, atol=1e-6)

    def test_custom_plane_size(self):
        corners = [(100, 100), (600, 100), (600, 600), (100, 600)]
        result = solve_calibration(
            corners, (1000, 1000), plane_width_m=0.5, plane_height_m=0.5
        )
        # 标定物 0.5 m 占 500 像素 -> 1000 像素 = 1 m -> 画面 1 m x 1 m
        self.assertAlmostEqual(result.coverage_area_m2, 1.0, places=9)

    def test_invalid_inputs_raise(self):
        with self.assertRaises(CalibrationError):
            solve_calibration(self.corners, (0, 3000))
        with self.assertRaises(CalibrationError):
            solve_calibration(self.corners, self.image_size, plane_width_m=-1)
        with self.assertRaises(CalibrationError):
            solve_calibration([(0, 0), (1, 1), (2, 2), (3, 3)], self.image_size)


if __name__ == "__main__":
    unittest.main()