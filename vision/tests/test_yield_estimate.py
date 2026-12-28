"""估产换算单元测试。运行：cd vision && python -m unittest discover -s tests -v"""
from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wheat_vision.yield_estimate import (  # noqa: E402
    MU_TO_M2,
    VarietyParams,
    estimate_yield,
    estimate_yield_from_density,
    spikes_per_mu,
    spikes_per_square_meter,
    summarize_frame_density,
    theoretical_yield_kg_per_mu,
)


def make_variety() -> VarietyParams:
    # 申报书验算示例：穗粒数 32，千粒重 45.1 g
    return VarietyParams(name="示例品种", grains_per_spike=32, thousand_grain_weight_g=45.1)


class FormulaTests(unittest.TestCase):
    def test_province_example(self):
        # 30.6 万穗/亩 × 32 粒 × 45.1 g ÷ 1,000,000 ≈ 441.6 kg/亩
        self.assertAlmostEqual(theoretical_yield_kg_per_mu(306000, 32, 45.1), 441.6192, places=4)

    def test_spikes_per_square_meter_and_mu(self):
        per_m2 = spikes_per_square_meter(500, 2.0)
        self.assertAlmostEqual(per_m2, 250.0)
        self.assertAlmostEqual(spikes_per_mu(per_m2), 250.0 * MU_TO_M2)
        self.assertAlmostEqual(MU_TO_M2, 666.7)


class EstimateYieldTests(unittest.TestCase):
    def test_single_frame_estimate(self):
        result = estimate_yield(500, 2.0, make_variety())
        per_mu = 250.0 * 666.7
        nominal = per_mu * 32 * 45.1 / 1_000_000

        self.assertEqual(result.variety_name, "示例品种")
        self.assertEqual(result.spike_count, 500)
        self.assertEqual(result.area_m2, 2.0)
        self.assertAlmostEqual(result.spikes_per_m2, 250.0)
        self.assertAlmostEqual(result.spikes_per_mu, per_mu)
        self.assertAlmostEqual(result.theoretical_yield_kg_per_mu, nominal)
        # 默认容差：穗粒数 ±15%，千粒重 ±10%
        self.assertAlmostEqual(result.yield_low_kg_per_mu, nominal * 0.85 * 0.90)
        self.assertAlmostEqual(result.yield_high_kg_per_mu, nominal * 1.15 * 1.10)

    def test_interval_equals_parameter_bounds(self):
        variety = make_variety()
        result = estimate_yield(500, 2.0, variety)
        low_by_formula = theoretical_yield_kg_per_mu(
            result.spikes_per_mu, 32 * 0.85, 45.1 * 0.90
        )
        high_by_formula = theoretical_yield_kg_per_mu(
            result.spikes_per_mu, 32 * 1.15, 45.1 * 1.10
        )
        self.assertAlmostEqual(result.yield_low_kg_per_mu, low_by_formula)
        self.assertAlmostEqual(result.yield_high_kg_per_mu, high_by_formula)

    def test_zero_spikes_gives_zero(self):
        result = estimate_yield(0, 1.5, make_variety())
        self.assertEqual(result.spikes_per_m2, 0.0)
        self.assertEqual(result.theoretical_yield_kg_per_mu, 0.0)
        self.assertEqual(result.yield_low_kg_per_mu, 0.0)
        self.assertEqual(result.yield_high_kg_per_mu, 0.0)

    def test_no_tolerance_means_zero_width_interval(self):
        variety = VarietyParams(
            name="实测参数",
            grains_per_spike=30,
            thousand_grain_weight_g=44,
            grains_tolerance=0.0,
            tgw_tolerance=0.0,
        )
        result = estimate_yield_from_density(300.0, variety)
        self.assertAlmostEqual(result.yield_low_kg_per_mu, result.theoretical_yield_kg_per_mu)
        self.assertAlmostEqual(result.yield_high_kg_per_mu, result.theoretical_yield_kg_per_mu)


class ValidationTests(unittest.TestCase):
    def test_invalid_spike_count_or_area(self):
        with self.assertRaises(ValueError):
            spikes_per_square_meter(-1, 1.0)
        with self.assertRaises(ValueError):
            spikes_per_square_meter(1.5, 1.0)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            spikes_per_square_meter(10, 0)
        with self.assertRaises(ValueError):
            spikes_per_square_meter(10, float("nan"))

    def test_invalid_variety_params(self):
        with self.assertRaises(ValueError):
            VarietyParams(name=" ", grains_per_spike=32, thousand_grain_weight_g=45)
        with self.assertRaises(ValueError):
            VarietyParams(name="x", grains_per_spike=-1, thousand_grain_weight_g=45)
        with self.assertRaises(ValueError):
            VarietyParams(name="x", grains_per_spike=32, thousand_grain_weight_g=0)
        with self.assertRaises(ValueError):
            VarietyParams(
                name="x", grains_per_spike=32, thousand_grain_weight_g=45, grains_tolerance=1.0
            )


class MultiFrameTests(unittest.TestCase):
    def test_summarize_three_frames(self):
        summary = summarize_frame_density([(100, 1.0), (120, 1.0), (110, 1.0)])
        self.assertEqual(summary.frames, 3)
        self.assertAlmostEqual(summary.mean_per_m2, 110.0)
        self.assertAlmostEqual(summary.std_per_m2, 10.0)
        self.assertAlmostEqual(summary.standard_error_per_m2, 10.0 / math.sqrt(3))

    def test_summarize_handles_different_areas(self):
        # 每平方米穗数分别为 100 与 200
        summary = summarize_frame_density([(100, 1.0), (100, 0.5)])
        self.assertAlmostEqual(summary.mean_per_m2, 150.0)
        self.assertAlmostEqual(summary.std_per_m2, math.sqrt(((100 - 150) ** 2 + (200 - 150) ** 2) / 1))

    def test_single_frame_has_zero_dispersion(self):
        summary = summarize_frame_density([(80, 2.0)])
        self.assertEqual(summary.frames, 1)
        self.assertAlmostEqual(summary.mean_per_m2, 40.0)
        self.assertEqual(summary.std_per_m2, 0.0)
        self.assertEqual(summary.standard_error_per_m2, 0.0)

    def test_empty_frames_raise(self):
        with self.assertRaises(ValueError):
            summarize_frame_density([])


if __name__ == "__main__":
    unittest.main()