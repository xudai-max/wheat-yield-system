#!/usr/bin/env python3
"""E4 敏感性分析：产量估算参数的扰动响应（穗粒数 ±15%、千粒重 ±10%）。

对应 docs/04-实验设计.md 的 E4；公式与误差区间复用 vision/wheat_vision/yield_estimate.py，
与系统前端计算器、视觉服务是同一套实现。

纯确定性计算：无随机数、无数据采样、无外部数据依赖。

口径：本实验中的"亩产"是由穗数推算的理论估算值，不是实测产量。

用法（在仓库任意位置均可）：
    python experiments/E4-sensitivity/scripts/run_sensitivity.py
结果默认写到 experiments/E4-sensitivity/results.json，并在终端打印摘要。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve()
REPO_ROOT = HERE.parents[3]
sys.path.insert(0, str(REPO_ROOT / "vision"))

from wheat_vision.yield_estimate import (  # noqa: E402
    DEFAULT_GRAINS_TOLERANCE,
    DEFAULT_TGW_TOLERANCE,
    MU_TO_M2,
    VarietyParams,
    estimate_yield_from_density,
    theoretical_yield_kg_per_mu,
)

TZ = timezone(timedelta(hours=8))

# 基准：中位田块示例（40 万穗/亩 × 33 粒 × 44 g），取自数据清单 §6.6 的建议口径。
# 它不是实测产量，也不是某个品种的审定值；由于三要素公式是一阶线性，相对变化幅度与基准取值无关。
BASELINE = {
    "label": "中位田块示例（40 万穗/亩 × 33 粒 × 44 g）",
    "spikes_per_mu_wan": 40.0,  # 万穗/亩
    "grains_per_spike": 33.0,  # 粒/穗
    "thousand_grain_weight_g": 44.0,  # g
}

GRAINS_TOL = DEFAULT_GRAINS_TOLERANCE  # 0.15，穗粒数 ±15%
TGW_TOL = DEFAULT_TGW_TOLERANCE  # 0.10，千粒重 ±10%

# 参照算例：河南主栽品种审定公告三要素（数据清单 §6.1 抄录，2026-12-29）
REFERENCE_CASES = [
    {
        "name": "郑麦1860",
        "spikes_per_mu_wan": 37.9,
        "grains_per_spike": 34.9,
        "thousand_grain_weight_g": 48.5,
        "published_theoretical_yield_kg_per_mu": 641.5,
        "source": "驻马店市农业农村局 2026-09-30 主导品种简介",
    },
    {
        "name": "郑麦136",
        "spikes_per_mu_wan": 41.0,
        "grains_per_spike": 31.6,
        "thousand_grain_weight_g": 45.1,
        "published_theoretical_yield_kg_per_mu": 584.3,
        "source": "驻马店市农业农村局 2026-09-30 主导品种简介",
    },
]


def point_yield(spikes_per_mu_wan: float, grains_per_spike: float, tgw_g: float) -> float:
    """点估计：亩产(kg/亩) = 亩穗数 × 穗粒数 × 千粒重 ÷ 1,000,000。"""
    return theoretical_yield_kg_per_mu(spikes_per_mu_wan * 10_000.0, grains_per_spike, tgw_g)


def perturb(base: float, factor: float) -> float:
    return base * factor


def make_row(label: str, factor_param: str, factor: float, base_yield: float, value: float) -> dict:
    delta_kg = value - base_yield
    delta_frac = value / base_yield - 1.0
    factor_change = factor - 1.0
    # 弹性系数 = (ΔY/Y) / (Δx/x)：一阶线性时恒为 1
    elasticity = delta_frac / factor_change if factor_change != 0 else 0.0
    return {
        "label": label,
        "parameter": factor_param,
        "factor": factor,
        "change_pct": round(factor_change * 100.0, 4),
        "yield_kg_per_mu": round(value, 4),
        "delta_kg_per_mu": round(delta_kg, 4),
        "delta_pct": round(delta_frac * 100.0, 4),
        "elasticity": round(elasticity, 6),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="E4 敏感性分析（产量估算参数扰动）")
    parser.add_argument(
        "--out",
        type=Path,
        default=REPO_ROOT / "experiments" / "E4-sensitivity" / "results.json",
        help="结果 JSON 输出路径",
    )
    args = parser.parse_args()

    spikes_wan = BASELINE["spikes_per_mu_wan"]
    grains = BASELINE["grains_per_spike"]
    tgw = BASELINE["thousand_grain_weight_g"]

    # 用共享库计算基准点估计与保守区间（与系统实际输出一致）
    spikes_per_m2 = spikes_wan * 10_000.0 / MU_TO_M2
    baseline_params = VarietyParams(
        name="中位田块示例", grains_per_spike=grains, thousand_grain_weight_g=tgw
    )
    baseline_est = estimate_yield_from_density(spikes_per_m2, baseline_params)
    base_yield = baseline_est.theoretical_yield_kg_per_mu

    # 单因素扰动（E4 设计项规定项）
    single_factor = [
        make_row("千粒重 +10%", "千粒重", 1.0 + TGW_TOL, base_yield, point_yield(spikes_wan, grains, tgw * (1.0 + TGW_TOL))),
        make_row("千粒重 −10%", "千粒重", 1.0 - TGW_TOL, base_yield, point_yield(spikes_wan, grains, tgw * (1.0 - TGW_TOL))),
        make_row("穗粒数 +15%", "穗粒数", 1.0 + GRAINS_TOL, base_yield, point_yield(spikes_wan, grains * (1.0 + GRAINS_TOL), tgw)),
        make_row("穗粒数 −15%", "穗粒数", 1.0 - GRAINS_TOL, base_yield, point_yield(spikes_wan, grains * (1.0 - GRAINS_TOL), tgw)),
    ]

    # 组合极值（保守区间的两端）：两者同时取下界 / 上界
    low_val = point_yield(spikes_wan, grains * (1.0 - GRAINS_TOL), tgw * (1.0 - TGW_TOL))
    high_val = point_yield(spikes_wan, grains * (1.0 + GRAINS_TOL), tgw * (1.0 + TGW_TOL))
    combined_extremes = {
        "low": {
            "label": "穗粒数 −15% 且 千粒重 −10%",
            "yield_kg_per_mu": round(low_val, 4),
            "delta_kg_per_mu": round(low_val - base_yield, 4),
            "delta_pct": round((low_val / base_yield - 1.0) * 100.0, 4),
            "matches_library_low": abs(low_val - baseline_est.yield_low_kg_per_mu) < 1e-9,
        },
        "high": {
            "label": "穗粒数 +15% 且 千粒重 +10%",
            "yield_kg_per_mu": round(high_val, 4),
            "delta_kg_per_mu": round(high_val - base_yield, 4),
            "delta_pct": round((high_val / base_yield - 1.0) * 100.0, 4),
            "matches_library_high": abs(high_val - baseline_est.yield_high_kg_per_mu) < 1e-9,
        },
    }

    # 2D 网格：穗粒数 3 档 × 千粒重 3 档（组合扰动全表）
    grains_factors = [1.0 - GRAINS_TOL, 1.0, 1.0 + GRAINS_TOL]
    tgw_factors = [1.0 - TGW_TOL, 1.0, 1.0 + TGW_TOL]
    grid_values = [
        [round(point_yield(spikes_wan, grains * gf, tgw * tf), 4) for tf in tgw_factors]
        for gf in grains_factors
    ]
    grid = {
        "grain_factors": grains_factors,
        "tgw_factors": tgw_factors,
        "yield_kg_per_mu_rows_by_grain_factor": grid_values,
        "note": "行=穗粒数倍率（0.85/1.00/1.15），列=千粒重倍率（0.90/1.00/1.10）",
    }

    # 补充（不属于 E4 规定项）：亩穗数 ±10% 的传递，说明计数/面积误差同样线性传递
    supplementary_spikes = [
        make_row("亩穗数 +10%（补充）", "亩穗数", 1.0 + 0.10, base_yield, point_yield(spikes_wan * 1.10, grains, tgw)),
        make_row("亩穗数 −10%（补充）", "亩穗数", 1.0 - 0.10, base_yield, point_yield(spikes_wan * 0.90, grains, tgw)),
    ]

    # 参照算例与公式校验（审定公告的三要素相乘应等于公告的理论亩产）
    reference_cases = []
    formula_validation = []
    for case in REFERENCE_CASES:
        value = point_yield(case["spikes_per_mu_wan"], case["grains_per_spike"], case["thousand_grain_weight_g"])
        published = case["published_theoretical_yield_kg_per_mu"]
        rounded_equal = round(value, 1) == round(published, 1)
        reference_cases.append(
            {
                "name": case["name"],
                "spikes_per_mu_wan": case["spikes_per_mu_wan"],
                "grains_per_spike": case["grains_per_spike"],
                "thousand_grain_weight_g": case["thousand_grain_weight_g"],
                "theoretical_yield_kg_per_mu": round(value, 4),
                "interval_low_kg_per_mu": round(value * (1 - GRAINS_TOL) * (1 - TGW_TOL), 4),
                "interval_high_kg_per_mu": round(value * (1 + GRAINS_TOL) * (1 + TGW_TOL), 4),
                "published_theoretical_yield_kg_per_mu": published,
                "source": case["source"],
            }
        )
        formula_validation.append(
            {
                "name": case["name"],
                "computed_kg_per_mu": round(value, 4),
                "published_kg_per_mu": published,
                "abs_diff": round(abs(value - published), 4),
                "rounded_to_0_1_equal": rounded_equal,
            }
        )

    script_sha = hashlib.sha256(HERE.read_bytes()).hexdigest()
    result = {
        "experiment": "E4",
        "title": "产量估算参数敏感性分析（理论估算值）",
        "generated_at": datetime.now(TZ).isoformat(timespec="seconds"),
        "script": "experiments/E4-sensitivity/scripts/run_sensitivity.py",
        "script_sha256": script_sha,
        "library": "vision/wheat_vision/yield_estimate.py",
        "formula": "亩产(kg/亩) = 亩穗数 × 穗粒数 × 千粒重(g) ÷ 1,000,000",
        "tolerances": {"grains_per_spike": GRAINS_TOL, "thousand_grain_weight": TGW_TOL},
        "baseline": {
            "label": BASELINE["label"],
            "spikes_per_mu_wan": spikes_wan,
            "spikes_per_mu": spikes_wan * 10_000.0,
            "grains_per_spike": grains,
            "thousand_grain_weight_g": tgw,
            "theoretical_yield_kg_per_mu": round(base_yield, 4),
            "interval_low_kg_per_mu": round(baseline_est.yield_low_kg_per_mu, 4),
            "interval_high_kg_per_mu": round(baseline_est.yield_high_kg_per_mu, 4),
            "interval_low_pct": round((baseline_est.yield_low_kg_per_mu / base_yield - 1.0) * 100.0, 4),
            "interval_high_pct": round((baseline_est.yield_high_kg_per_mu / base_yield - 1.0) * 100.0, 4),
        },
        "single_factor": single_factor,
        "combined_extremes": combined_extremes,
        "grid": grid,
        "supplementary_spikes_per_mu_pm10pct": supplementary_spikes,
        "reference_cases": reference_cases,
        "formula_validation": formula_validation,
        "caveats": [
            "本实验只扰动穗粒数与千粒重参数，不含检测计数误差与标定面积误差",
            "亩产为由穗数推算的理论估算值，不是实测产量",
            "容差默认值（穗粒数 ±15%、千粒重 ±10%）沿用系统与 docs/02 的口径，未用实测分布标定",
        ],
    }

    out_path = args.out
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )

    # 终端摘要
    b = result["baseline"]
    print(f"[E4] baseline: {b['spikes_per_mu_wan']} 万穗/亩 × {b['grains_per_spike']} 粒 × {b['thousand_grain_weight_g']} g")
    print(f"      理论亩产 = {b['theoretical_yield_kg_per_mu']} kg/亩；区间 [{b['interval_low_kg_per_mu']}, {b['interval_high_kg_per_mu']}]"
          f" ({b['interval_low_pct']:+.2f}% ~ {b['interval_high_pct']:+.2f}%)")
    for row in single_factor:
        print(f"      {row['label']}: {row['yield_kg_per_mu']} kg/亩 ({row['delta_pct']:+.2f}%)  弹性={row['elasticity']}")
    print(f"      组合下界: {combined_extremes['low']['yield_kg_per_mu']} ({combined_extremes['low']['delta_pct']:+.2f}%)  "
          f"组合上界: {combined_extremes['high']['yield_kg_per_mu']} ({combined_extremes['high']['delta_pct']:+.2f}%)")
    for v in formula_validation:
        print(f"      校验 {v['name']}: 计算 {v['computed_kg_per_mu']} vs 公告 {v['published_kg_per_mu']} -> {v['rounded_to_0_1_equal']}")
    print(f"[E4] 已写出 {out_path} (script sha256={script_sha[:12]}…)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())