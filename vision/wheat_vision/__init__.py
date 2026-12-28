"""小麦产量预估系统 · 视觉与换算核心包。

- ``calibration``：标定物角点 → 单应矩阵 → 画面覆盖面积
- ``yield_estimate``：穗数 → 亩穗数 → 理论亩产与误差区间
- ``detector``：YOLOv8 推理封装（延迟导入 ultralytics）
- ``service``：FastAPI 视觉服务（需安装 fastapi / uvicorn）
"""
from .calibration import (
    A4_AREA_M2,
    A4_HEIGHT_M,
    A4_WIDTH_M,
    CalibrationError,
    CalibrationResult,
    apply_homography,
    compute_homography,
    order_quad,
    polygon_area,
    solve_calibration,
)
from .yield_estimate import (
    DEFAULT_GRAINS_TOLERANCE,
    DEFAULT_TGW_TOLERANCE,
    MU_TO_M2,
    DensitySummary,
    VarietyParams,
    YieldEstimate,
    estimate_yield,
    estimate_yield_from_density,
    spikes_per_mu,
    spikes_per_square_meter,
    summarize_frame_density,
    theoretical_yield_kg_per_mu,
)

__all__ = [
    "A4_AREA_M2",
    "A4_HEIGHT_M",
    "A4_WIDTH_M",
    "CalibrationError",
    "CalibrationResult",
    "DEFAULT_GRAINS_TOLERANCE",
    "DEFAULT_TGW_TOLERANCE",
    "DensitySummary",
    "MU_TO_M2",
    "VarietyParams",
    "YieldEstimate",
    "apply_homography",
    "compute_homography",
    "estimate_yield",
    "estimate_yield_from_density",
    "order_quad",
    "polygon_area",
    "solve_calibration",
    "spikes_per_mu",
    "spikes_per_square_meter",
    "summarize_frame_density",
    "theoretical_yield_kg_per_mu",
]