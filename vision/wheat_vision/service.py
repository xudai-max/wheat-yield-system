"""Python 视觉服务（FastAPI）。

启动（在 vision/ 目录下）::

    uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000

接口：
- ``GET  /health``
- ``POST /api/v1/calibrate``：标定物四角像素坐标 → 画面覆盖面积
- ``POST /api/v1/yield/estimate``：穗数 + 校正面积 + 品种参数 → 亩穗数与理论亩产

前端经 Vite 代理 ``/vision`` 访问（见 frontend/vite.config.ts）；若直接用
``VITE_VISION_API_BASE=http://127.0.0.1:8000`` 跨域访问，本服务已开启本地开发用 CORS。
标定角点由浏览器端在图片上点选/拖动得到（像素坐标），因此 ``/calibrate`` 只接收 JSON 角点、不需要上传原图。
"""
from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .calibration import A4_HEIGHT_M, A4_WIDTH_M, CalibrationError, solve_calibration
from .yield_estimate import VarietyParams, estimate_yield

app = FastAPI(title="Wheat Vision Service", version="0.1.0")

# 本地开发用：允许前端开发服务器（Vite 5173 / 预览 4173）跨域调用视觉服务。
# 如部署到公网，应改为具体来源白名单。
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(CalibrationError)
async def _calibration_error_handler(_: Request, exc: CalibrationError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": str(exc)})


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "wheat-vision"}


class CalibrationRequest(BaseModel):
    image_width: int = Field(gt=0, description="图像宽度（像素）")
    image_height: int = Field(gt=0, description="图像高度（像素）")
    calibration_corners: list[list[float]] = Field(
        min_length=4, max_length=4, description="标定物四角像素坐标 [[x, y], ...]，顺序任意"
    )
    plane_width_m: float = Field(default=A4_WIDTH_M, gt=0, description="标定物实际宽度（米）")
    plane_height_m: float = Field(default=A4_HEIGHT_M, gt=0, description="标定物实际高度（米）")


class CalibrationResponse(BaseModel):
    coverage_area_m2: float
    homography: list[list[float]]


@app.post("/api/v1/calibrate", response_model=CalibrationResponse)
def calibrate(req: CalibrationRequest) -> CalibrationResponse:
    result = solve_calibration(
        calibration_corners=req.calibration_corners,
        image_size=(req.image_width, req.image_height),
        plane_width_m=req.plane_width_m,
        plane_height_m=req.plane_height_m,
    )
    return CalibrationResponse(
        coverage_area_m2=result.coverage_area_m2,
        homography=result.homography.tolist(),
    )


class VarietyInput(BaseModel):
    name: str = Field(min_length=1, description="品种名称")
    grains_per_spike: float = Field(gt=0, description="穗粒数")
    thousand_grain_weight_g: float = Field(gt=0, description="千粒重（克）")
    grains_tolerance: float = Field(default=0.15, ge=0, lt=1, description="穗粒数容差")
    tgw_tolerance: float = Field(default=0.10, ge=0, lt=1, description="千粒重容差")


class YieldEstimateRequest(BaseModel):
    spike_count: int = Field(ge=0, description="检测穗数（可经人工修正）")
    area_m2: float = Field(gt=0, description="标定后的画面覆盖面积（平方米）")
    variety: VarietyInput


class YieldEstimateResponse(BaseModel):
    variety_name: str
    spikes_per_m2: float
    spikes_per_mu: float
    theoretical_yield_kg_per_mu: float
    yield_low_kg_per_mu: float
    yield_high_kg_per_mu: float
    is_theoretical: bool = True


@app.post("/api/v1/yield/estimate", response_model=YieldEstimateResponse)
def yield_estimate(req: YieldEstimateRequest) -> YieldEstimateResponse:
    variety = VarietyParams(
        name=req.variety.name,
        grains_per_spike=req.variety.grains_per_spike,
        thousand_grain_weight_g=req.variety.thousand_grain_weight_g,
        grains_tolerance=req.variety.grains_tolerance,
        tgw_tolerance=req.variety.tgw_tolerance,
    )
    estimate = estimate_yield(req.spike_count, req.area_m2, variety)
    return YieldEstimateResponse(
        variety_name=estimate.variety_name,
        spikes_per_m2=estimate.spikes_per_m2,
        spikes_per_mu=estimate.spikes_per_mu,
        theoretical_yield_kg_per_mu=estimate.theoretical_yield_kg_per_mu,
        yield_low_kg_per_mu=estimate.yield_low_kg_per_mu,
        yield_high_kg_per_mu=estimate.yield_high_kg_per_mu,
    )