"""Python 视觉服务（FastAPI）。

启动（在 vision/ 目录下）::

    uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000

接口：
- ``GET  /health``
- ``GET  /api/v1/model``：E1 权重路径、是否存在、SHA-256 校验
- ``POST /api/v1/calibrate``：标定物四角像素坐标 → 画面覆盖面积
- ``POST /api/v1/yield/estimate``：穗数 + 校正面积 + 品种参数 → 亩穗数与理论亩产
- ``POST /api/v1/detect``：上传图像（multipart）→ E1 YOLOv8n 检测框、穗数与图像尺寸

E1 权重默认读取本机实验产物（权重不入库）::

    D:\\datasets\\wheat\\e1_experiments\\E1-cross-domain\\runs\\yolov8n_full_e8\\weights\\best.pt

可用环境变量 ``WHEAT_MODEL_PATH`` 覆盖路径；默认推理参数与 E1 计数工作点一致
（conf=0.25、iou=0.6、imgsz=640、max_det=1000、device=cpu）。

前端经 Vite 代理 ``/vision`` 访问（见 frontend/vite.config.ts）；若直接用
``VITE_VISION_API_BASE=http://127.0.0.1:8000`` 跨域访问，本服务已开启本地开发用 CORS。
标定角点由浏览器端在图片上点选/拖动得到（像素坐标），因此 ``/calibrate`` 只接收 JSON 角点、不需要上传原图。
"""
from __future__ import annotations

import hashlib
import os
import time
from pathlib import Path

# Windows + Anaconda：numpy(MKL) 与 torch 各自携带一份 libiomp5md.dll，同一进程内先调用
# /detect（加载 torch）再调用 /calibrate（触发 MKL 线性代数）会以 OMP Error #15 崩溃。
# 这里在导入 numpy / torch 之前按官方提示设置开关，避免两套 OpenMP 运行时冲突。
os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .calibration import A4_HEIGHT_M, A4_WIDTH_M, CalibrationError, solve_calibration
from .detector import SpikeDetector
from .yield_estimate import VarietyParams, estimate_yield

DEFAULT_E1_WEIGHTS = Path(
    os.environ.get(
        "WHEAT_MODEL_PATH",
        r"D:\datasets\wheat\e1_experiments\E1-cross-domain\runs\yolov8n_full_e8\weights\best.pt",
    )
)
MODEL_VERSION = os.environ.get("WHEAT_MODEL_VERSION", "yolov8n-E1-e8")
EXPECTED_WEIGHTS_SHA256 = "5f46387c351c2b0b58d3aaf23f4155df54e877486f70bdb8da6372ea16684520"

_detector_cache: dict[tuple[str, float, float], SpikeDetector] = {}
_weights_info_cache: dict[str, dict[str, object]] = {}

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


def _weights_info(path: Path) -> dict[str, object]:
    """读取（并缓存）权重文件元信息：是否存在、大小、SHA-256 是否与 E1 best.pt 记录一致。"""
    key = str(path)
    cached = _weights_info_cache.get(key)
    if cached is not None:
        return cached
    if not path.exists():
        info: dict[str, object] = {
            "exists": False,
            "size_bytes": None,
            "sha256": None,
            "matches_expected": False,
        }
    else:
        digest = hashlib.sha256()
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                digest.update(chunk)
        sha = digest.hexdigest()
        info = {
            "exists": True,
            "size_bytes": path.stat().st_size,
            "sha256": sha,
            "matches_expected": sha == EXPECTED_WEIGHTS_SHA256,
        }
    _weights_info_cache[key] = info
    return info


def _get_detector(path: Path, conf: float, iou: float) -> SpikeDetector:
    key = (str(path), float(conf), float(iou))
    detector = _detector_cache.get(key)
    if detector is None:
        detector = SpikeDetector(model_path=path, conf=conf, iou=iou, device="cpu")
        _detector_cache[key] = detector
    return detector


class ModelInfoResponse(BaseModel):
    model_version: str
    weights_path: str
    exists: bool
    size_bytes: int | None
    sha256: str | None
    expected_sha256: str
    matches_expected: bool
    loaded_detectors: int


@app.get("/api/v1/model", response_model=ModelInfoResponse)
def model_info() -> ModelInfoResponse:
    """E1 权重就绪状态（不触发模型加载，只读取文件元信息）。"""
    info = _weights_info(DEFAULT_E1_WEIGHTS)
    return ModelInfoResponse(
        model_version=MODEL_VERSION,
        weights_path=str(DEFAULT_E1_WEIGHTS),
        exists=bool(info["exists"]),
        size_bytes=info["size_bytes"],  # type: ignore[arg-type]
        sha256=info["sha256"],  # type: ignore[arg-type]
        expected_sha256=EXPECTED_WEIGHTS_SHA256,
        matches_expected=bool(info["matches_expected"]),
        loaded_detectors=len(_detector_cache),
    )


class DetectResponse(BaseModel):
    model_version: str
    weights_sha256: str
    image_width: int
    image_height: int
    detected_count: int
    mean_confidence: float
    boxes: list[list[float]] = Field(description="检测框 [[x1, y1, x2, y2, confidence], ...]，像素坐标 xyxy")
    conf_threshold: float
    iou_threshold: float
    imgsz: int
    elapsed_ms: float
    is_gwhd_baseline: bool = True


@app.post("/api/v1/detect", response_model=DetectResponse)
async def detect(
    file: UploadFile = File(..., description="待检测图像（JPG / PNG）"),
    conf: float = Form(0.25, gt=0.0, le=1.0, description="置信度阈值（E1 计数工作点 0.25）"),
    iou: float = Form(0.6, gt=0.0, le=1.0, description="NMS IoU 阈值（E1 计数工作点 0.6）"),
    imgsz: int = Form(640, ge=64, le=1920, description="推理输入尺寸（E1 为 640）"),
) -> DetectResponse:
    """使用 E1 best.pt 对上传图像做麦穗检测，返回原始计数、检测框与图像尺寸。"""
    info = _weights_info(DEFAULT_E1_WEIGHTS)
    if not info["exists"]:
        raise HTTPException(
            status_code=503,
            detail=(
                f"未找到 E1 权重：{DEFAULT_E1_WEIGHTS}。权重不入库，"
                "请确认本机实验产物存在，或用环境变量 WHEAT_MODEL_PATH 指定路径。"
            ),
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="上传文件为空")

    try:
        import cv2
        import numpy as np
    except ImportError as exc:  # pragma: no cover - 依赖缺失时的提示
        raise HTTPException(
            status_code=503,
            detail=f"缺少图像解码依赖：{exc}，请执行 pip install -r vision/requirements.txt",
        ) from exc

    image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(status_code=400, detail="无法解码图像，请上传 JPG / PNG 等常见图片格式")
    height, width = image.shape[:2]

    detector = _get_detector(DEFAULT_E1_WEIGHTS, conf, iou)
    started = time.perf_counter()
    try:
        # E1 计数工作点：conf=0.25、iou=0.6、imgsz=640、max_det=1000、device=cpu
        result = detector.predict(image, imgsz=imgsz, max_det=1000)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    elapsed_ms = (time.perf_counter() - started) * 1000.0

    boxes = [
        [
            round(d.bbox_xyxy[0], 2),
            round(d.bbox_xyxy[1], 2),
            round(d.bbox_xyxy[2], 2),
            round(d.bbox_xyxy[3], 2),
            round(d.confidence, 4),
        ]
        for d in result.detections
    ]
    return DetectResponse(
        model_version=MODEL_VERSION,
        weights_sha256=str(info["sha256"] or ""),
        image_width=int(width),
        image_height=int(height),
        detected_count=len(boxes),
        mean_confidence=round(result.mean_confidence(), 4),
        boxes=boxes,
        conf_threshold=float(conf),
        iou_threshold=float(iou),
        imgsz=int(imgsz),
        elapsed_ms=round(elapsed_ms, 1),
    )