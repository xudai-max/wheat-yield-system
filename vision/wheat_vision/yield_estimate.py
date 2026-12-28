"""由穗数推算亩穗数与理论亩产（三要素公式）。

公式::

    每平方米穗数 = 检测穗数 / 校正后面积
    亩穗数       = 每平方米穗数 * 666.7
    亩产(kg)     = 亩穗数 * 穗粒数 * 千粒重(g) / 1_000_000

口径提醒：亩产为"由穗数推算的理论值"，不是实测产量；穗粒数与千粒重按品种查表。
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

# 1 亩 ≈ 666.7 平方米（与申报书口径一致）
MU_TO_M2 = 666.7
DEFAULT_GRAINS_TOLERANCE = 0.15  # 穗粒数取品种均值，约 ±15%
DEFAULT_TGW_TOLERANCE = 0.10  # 千粒重取年均值，约 ±10%


@dataclass(frozen=True)
class VarietyParams:
    """品种参数：穗粒数与千粒重按品种查表，容差用于估算误差区间。"""

    name: str
    grains_per_spike: float
    thousand_grain_weight_g: float
    grains_tolerance: float = DEFAULT_GRAINS_TOLERANCE
    tgw_tolerance: float = DEFAULT_TGW_TOLERANCE

    def __post_init__(self) -> None:
        if not self.name.strip():
            raise ValueError("品种名称不能为空")
        if not (math.isfinite(self.grains_per_spike) and self.grains_per_spike > 0):
            raise ValueError("穗粒数必须为正数")
        if not (
            math.isfinite(self.thousand_grain_weight_g)
            and self.thousand_grain_weight_g > 0
        ):
            raise ValueError("千粒重必须为正数")
        if not (0.0 <= self.grains_tolerance < 1.0):
            raise ValueError("穗粒数容差应在 [0, 1) 内")
        if not (0.0 <= self.tgw_tolerance < 1.0):
            raise ValueError("千粒重容差应在 [0, 1) 内")


@dataclass(frozen=True)
class YieldEstimate:
    """一次估产结果（理论估算值）。"""

    variety_name: str
    spikes_per_m2: float
    spikes_per_mu: float
    grains_per_spike: float
    thousand_grain_weight_g: float
    theoretical_yield_kg_per_mu: float
    yield_low_kg_per_mu: float
    yield_high_kg_per_mu: float
    grains_tolerance: float
    tgw_tolerance: float
    spike_count: int | None = None
    area_m2: float | None = None


@dataclass(frozen=True)
class DensitySummary:
    """同一地块多个画面的穗密度统计（用于多画面取均值）。"""

    frames: int
    mean_per_m2: float
    std_per_m2: float  # 样本标准差（n - 1）；单画面为 0
    standard_error_per_m2: float  # 均值标准误 std / sqrt(n)；单画面为 0


def _require_positive(value: float, name: str) -> None:
    if not (math.isfinite(value) and value > 0):
        raise ValueError(f"{name}必须为正数，当前为 {value!r}")


def spikes_per_square_meter(spike_count: int, area_m2: float) -> float:
    """每平方米穗数 = 检测穗数 / 校正后面积。"""
    if isinstance(spike_count, bool) or int(spike_count) != spike_count:
        raise ValueError("穗数必须为整数")
    if spike_count < 0:
        raise ValueError("穗数不能为负数")
    _require_positive(area_m2, "面积")
    return spike_count / area_m2


def spikes_per_mu(per_square_meter: float) -> float:
    """亩穗数 = 每平方米穗数 × 666.7。"""
    if not (math.isfinite(per_square_meter) and per_square_meter >= 0):
        raise ValueError("每平方米穗数不能为负数")
    return per_square_meter * MU_TO_M2


def theoretical_yield_kg_per_mu(
    spikes_per_mu_value: float,
    grains_per_spike: float,
    thousand_grain_weight_g: float,
) -> float:
    """三要素公式：亩产(kg) = 亩穗数 × 穗粒数 × 千粒重(g) ÷ 1,000,000。"""
    if not (math.isfinite(spikes_per_mu_value) and spikes_per_mu_value >= 0):
        raise ValueError("亩穗数不能为负数")
    _require_positive(grains_per_spike, "穗粒数")
    _require_positive(thousand_grain_weight_g, "千粒重")
    return spikes_per_mu_value * grains_per_spike * thousand_grain_weight_g / 1_000_000


def estimate_yield_from_density(spikes_per_m2_value: float, variety: VarietyParams) -> YieldEstimate:
    """由每平方米穗数直接估算亩产（适合多画面取均值后的汇总结果）。"""
    per_mu = spikes_per_mu(spikes_per_m2_value)
    nominal = theoretical_yield_kg_per_mu(
        per_mu, variety.grains_per_spike, variety.thousand_grain_weight_g
    )
    low = nominal * (1.0 - variety.grains_tolerance) * (1.0 - variety.tgw_tolerance)
    high = nominal * (1.0 + variety.grains_tolerance) * (1.0 + variety.tgw_tolerance)
    return YieldEstimate(
        variety_name=variety.name,
        spikes_per_m2=spikes_per_m2_value,
        spikes_per_mu=per_mu,
        grains_per_spike=variety.grains_per_spike,
        thousand_grain_weight_g=variety.thousand_grain_weight_g,
        theoretical_yield_kg_per_mu=nominal,
        yield_low_kg_per_mu=low,
        yield_high_kg_per_mu=high,
        grains_tolerance=variety.grains_tolerance,
        tgw_tolerance=variety.tgw_tolerance,
    )


def estimate_yield(spike_count: int, area_m2: float, variety: VarietyParams) -> YieldEstimate:
    """由单画面检测穗数与校正面积估算亩产。"""
    per_m2 = spikes_per_square_meter(spike_count, area_m2)
    estimate = estimate_yield_from_density(per_m2, variety)
    # dataclasses.replace 也可，但显式重建更直观
    return YieldEstimate(
        variety_name=estimate.variety_name,
        spikes_per_m2=estimate.spikes_per_m2,
        spikes_per_mu=estimate.spikes_per_mu,
        grains_per_spike=estimate.grains_per_spike,
        thousand_grain_weight_g=estimate.thousand_grain_weight_g,
        theoretical_yield_kg_per_mu=estimate.theoretical_yield_kg_per_mu,
        yield_low_kg_per_mu=estimate.yield_low_kg_per_mu,
        yield_high_kg_per_mu=estimate.yield_high_kg_per_mu,
        grains_tolerance=estimate.grains_tolerance,
        tgw_tolerance=estimate.tgw_tolerance,
        spike_count=int(spike_count),
        area_m2=float(area_m2),
    )


def summarize_frame_density(frames: Sequence[tuple[int, float]]) -> DensitySummary:
    """同一地块多个画面 ``(穗数, 面积)`` 的穗密度均值与标准误。"""
    if not frames:
        raise ValueError("至少需要 1 个画面")
    densities = [spikes_per_square_meter(count, area) for count, area in frames]
    n = len(densities)
    mean = sum(densities) / n
    if n == 1:
        return DensitySummary(frames=1, mean_per_m2=mean, std_per_m2=0.0, standard_error_per_m2=0.0)
    variance = sum((d - mean) ** 2 for d in densities) / (n - 1)
    std = math.sqrt(variance)
    return DensitySummary(
        frames=n,
        mean_per_m2=mean,
        std_per_m2=std,
        standard_error_per_m2=std / math.sqrt(n),
    )