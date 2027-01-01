"""Python 视觉服务（FastAPI）。

启动（在 vision/ 目录下）::

    uvicorn wheat_vision.service:app --host 127.0.0.1 --port 8000

接口：
- ``GET  /health``
- ``GET  /api/v1/model``：E1 权重路径、是否存在、SHA-256 校验
- ``POST /api/v1/calibrate``：标定物四角像素坐标 → 画面覆盖面积
- ``POST /api/v1/yield/estimate``：穗数 + 校正面积 + 品种参数 → 亩穗数与理论亩产
- ``POST /api/v1/detect``：上传图像（multipart）→ E1 YOLOv8n 检测框、穗数与图像尺寸
- ``GET  /api/v1/seedling/model``：C1 苗期叶尖计数原型权重元信息
- ``POST /api/v1/detect-seedling``：上传苗期图像（multipart）→ 叶尖框与叶尖计数（个，未除面积）
- ``GET  /api/v1/lodging/model``：E5 倒伏评估原型权重元信息（网格、类别经验面积、val/test 指标）
- ``POST /api/v1/detect-lodging``：上传图像（multipart）→ 4×1 网格 + YOLOv8n-cls 分类 → 四级等级与倒伏率估算

E5 倒伏原型权重默认读取本机 ``D:\\datasets\\wheat\\lodging_e5\\lodging_yolov8n_cls.pt``，
可用环境变量 ``WHEAT_LODGING_MODEL_PATH`` 覆盖；模型为 Zenodo 3952422 300/1248 张分层抽样、
图像级 Grade 弱标注原型，倒伏率为等级-经验面积映射估算，不是像素级面积实测。

C1 叶尖原型权重默认读取::

    D:\\datasets\\wheat\\seedling_experiment\\leaftip_cnn.pt

可用环境变量 ``WHEAT_SEEDLING_MODEL_PATH`` 覆盖路径；该模型是“绿色骨架端点候选 +
TinyCNN 32×32 图像块分类器”，基于 LeafTip-RN 公开测试集小样本（16 张，12 训练 /
4 验证）训练，输出口径为“叶尖数（个）”，不等同于基本苗株数，样本量有限，
仅用于流程验证（不能在论文/答辩中作为大样本泛化精度结论）。
与之配套的 ``leaftip_model.json`` 记录推荐阈值与小样本验证指标（同目录自动读取）。

E1 正式主权重默认读取工作区同级 ``wheat-data/gpu120-results`` 下的 GPU 120 轮
``E1-main-120`` 产物（权重不入库）::

    <project-root>/wheat-data/gpu120-results/results-E1-main-120/E1-main-120/runs/yolov8n_gpu_e120/weights/best.pt

可用环境变量 ``WHEAT_MODEL_PATH`` 覆盖路径；默认推理参数与 E1 计数工作点一致
（conf=0.25、iou=0.6、imgsz=640、max_det=1000、device=cpu）。原 8 轮 CPU 预实验权重保留在
``D:\\datasets\\wheat\\e1_experiments\\E1-cross-domain\\runs\\yolov8n_full_e8\\weights\\best.pt``
作为历史证据，不再作为系统默认推理权重。

前端经 Vite 代理 ``/vision`` 访问（见 frontend/vite.config.ts）；若直接用
``VITE_VISION_API_BASE=http://127.0.0.1:8000`` 跨域访问，本服务已开启本地开发用 CORS。
标定角点由浏览器端在图片上点选/拖动得到（像素坐标），因此 ``/calibrate`` 只接收 JSON 角点、不需要上传原图。
"""
from __future__ import annotations

import hashlib
import json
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
from .leaf_tip import DEFAULT_NMS_RADIUS, DEFAULT_THRESHOLD, PATCH_SIZE, LeafTipDetector
from .lodging import CLASS_LABELS_CN, DEFAULT_GRID_COLS, DEFAULT_GRID_ROWS, DEFAULT_IMGSZ, LodgingClassifier
from .yield_estimate import VarietyParams, estimate_yield

_DEFAULT_E1_GPU120_WEIGHTS = (
    Path(__file__).resolve().parents[3]
    / "wheat-data"
    / "gpu120-results"
    / "results-E1-main-120"
    / "E1-main-120"
    / "runs"
    / "yolov8n_gpu_e120"
    / "weights"
    / "best.pt"
)
DEFAULT_E1_WEIGHTS = Path(os.environ.get("WHEAT_MODEL_PATH", str(_DEFAULT_E1_GPU120_WEIGHTS)))
MODEL_VERSION = os.environ.get("WHEAT_MODEL_VERSION", "yolov8n-E1-main-120-gpu120")
EXPECTED_WEIGHTS_SHA256 = "e63fbd0916d91bee520677e23d92941be298741947fdc62c8833f8b505705b4c"

DEFAULT_SEEDLING_WEIGHTS = Path(
    os.environ.get(
        "WHEAT_SEEDLING_MODEL_PATH",
        r"D:\datasets\wheat\seedling_experiment\leaftip_cnn.pt",
    )
)
SEEDLING_MODEL_VERSION = os.environ.get("WHEAT_SEEDLING_MODEL_VERSION", "leaftip-skel-cnn-v1")
SEEDLING_TILE_SIZE = int(os.environ.get("WHEAT_SEEDLING_TILE_SIZE", "512"))  # 兼容旧前端字段，不再使用切块
SEEDLING_SCOPE_NOTE = (
    "C1 原型：基于 LeafTip-RN 公开测试集小样本（16 张，12 训练 / 4 验证）的苗期叶尖计数原型，"
    "方法为绿色骨架端点候选 + 轻量 CNN 32×32 图像块分类；输出为叶尖数（个），除以覆盖面积后口径为"
    "“苗期叶尖数（个/m²）”，不等同于基本苗株数；样本量有限、高置信度阈值下只能找回部分叶尖，"
    "仅用于流程验证与原型演示，不代表全量数据或国内麦田泛化精度。"
)

DEFAULT_LODGING_WEIGHTS = Path(
    os.environ.get(
        "WHEAT_LODGING_MODEL_PATH",
        r"D:\datasets\wheat\lodging_e5\lodging_yolov8n_cls.pt",
    )
)
LODGING_MODEL_VERSION = os.environ.get("WHEAT_LODGING_MODEL_VERSION", "yolov8n-cls-lodging-grid4x1-e12")
LODGING_SCOPE_NOTE = (
    "E5 扩展模块原型：基于 Zenodo 3952422（DOI 10.5281/zenodo.3952422，CC BY 4.0）"
    "300/1248 张分层抽样图像、图像级 Grade 弱标注训练的 YOLOv8n-cls 4×1 网格分类原型；"
    "输出倒伏率（由预测等级对应的训练集经验倒伏面积映射估算，%）与四级等级（未倒伏/轻度/中度/重度）。"
    "倒伏率为等级映射估算，不是像素级倒伏面积测量；样本量有限、仅课程原型验证，"
    "不代表全量数据或国内麦田泛化精度，不替代保险公司现场查勘结论；PDF 查勘报表导出尚未实现。"
)

_detector_cache: dict[tuple[str, float, float], SpikeDetector] = {}
_seedling_detector_cache: dict[tuple[str, float, float], LeafTipDetector] = {}
_lodging_classifier_cache: dict[str, LodgingClassifier] = {}
_weights_info_cache: dict[str, dict[str, object]] = {}
_seedling_weights_info_cache: dict[str, dict[str, object]] = {}
_lodging_weights_info_cache: dict[str, dict[str, object]] = {}
_seedling_meta_cache: dict[str, dict[str, object]] = {}
_lodging_meta_cache: dict[str, dict[str, object]] = {}


def _seedling_meta() -> dict[str, object]:
    """读取与权重同目录的 leaftip_model.json（推荐阈值、验证指标）；缺失时回退默认值。"""
    path = DEFAULT_SEEDLING_WEIGHTS.with_name("leaftip_model.json")
    key = str(path)
    if key not in _seedling_meta_cache:
        meta: dict[str, object] = {}
        if path.exists():
            try:
                meta = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                meta = {}
        _seedling_meta_cache[key] = meta
    return _seedling_meta_cache[key]


def _seedling_default_threshold() -> float:
    try:
        value = float(_seedling_meta().get("threshold", DEFAULT_THRESHOLD))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        value = DEFAULT_THRESHOLD
    return min(max(value, 0.01), 1.0)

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


def _seedling_weights_info(path: Path) -> dict[str, object]:
    """读取并缓存 C1 叶尖模型权重元信息（不依赖 E1 的预期哈希）。"""
    key = str(path)
    cached = _seedling_weights_info_cache.get(key)
    if cached is not None:
        return cached
    if not path.exists():
        info: dict[str, object] = {"exists": False, "size_bytes": None, "sha256": None}
    else:
        digest = hashlib.sha256()
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                digest.update(chunk)
        info = {"exists": True, "size_bytes": path.stat().st_size, "sha256": digest.hexdigest()}
    _seedling_weights_info_cache[key] = info
    return info


def _get_seedling_detector(path: Path, conf: float, nms_radius: float = DEFAULT_NMS_RADIUS) -> LeafTipDetector:
    key = (str(path), float(conf), float(nms_radius))
    detector = _seedling_detector_cache.get(key)
    if detector is None:
        detector = LeafTipDetector(model_path=path, conf=conf, nms_radius=nms_radius)
        _seedling_detector_cache[key] = detector
    return detector


class SeedlingModelInfoResponse(BaseModel):
    model_version: str
    weights_path: str
    exists: bool
    size_bytes: int | None
    sha256: str | None
    tile_size: int
    default_threshold: float = Field(description="leaftip_model.json 记录的推荐概率阈值")
    patch_size: int = PATCH_SIZE
    nms_radius: float = DEFAULT_NMS_RADIUS
    val_metrics: dict[str, float] | None = None
    count_basis: str = "LEAF_TIP"
    is_basic_seedling_count: bool = False
    scope_note: str
    loaded_detectors: int


@app.get("/api/v1/seedling/model", response_model=SeedlingModelInfoResponse)
def seedling_model_info() -> SeedlingModelInfoResponse:
    """C1 苗期叶尖模型就绪状态（只读文件元信息，不触发加载）。"""
    info = _seedling_weights_info(DEFAULT_SEEDLING_WEIGHTS)
    meta = _seedling_meta()
    metrics = meta.get("val_metrics")
    return SeedlingModelInfoResponse(
        model_version=SEEDLING_MODEL_VERSION,
        weights_path=str(DEFAULT_SEEDLING_WEIGHTS),
        exists=bool(info["exists"]),
        size_bytes=info["size_bytes"],  # type: ignore[arg-type]
        sha256=info["sha256"],  # type: ignore[arg-type]
        tile_size=SEEDLING_TILE_SIZE,
        default_threshold=_seedling_default_threshold(),
        val_metrics=metrics if isinstance(metrics, dict) else None,  # type: ignore[arg-type]
        scope_note=SEEDLING_SCOPE_NOTE,
        loaded_detectors=len(_seedling_detector_cache),
    )


class SeedlingDetectResponse(BaseModel):
    model_version: str
    weights_sha256: str
    image_width: int
    image_height: int
    detected_count: int = Field(description="叶尖检测框总数（个，未除以覆盖面积）")
    mean_confidence: float
    boxes: list[list[float]] = Field(description="叶尖检测框 [[x1, y1, x2, y2, confidence], ...]，原图像素坐标")
    conf_threshold: float
    nms_radius: float
    candidates_evaluated: int = Field(description="进入分类器的绿色骨架端点候选数")
    elapsed_ms: float
    count_basis: str = "LEAF_TIP"
    is_basic_seedling_count: bool = False
    scope_note: str


@app.post("/api/v1/detect-seedling", response_model=SeedlingDetectResponse)
async def detect_seedling(
    file: UploadFile = File(..., description="苗期俯拍图像（JPG / PNG）"),
    conf: float = Form(_seedling_default_threshold(), gt=0.0, le=1.0, description="叶尖分类概率阈值"),
) -> SeedlingDetectResponse:
    """C1 苗期叶尖计数原型：绿色骨架端点候选 + TinyCNN 图像块分类 + 14 px NMS，返回叶尖框与计数。"""
    info = _seedling_weights_info(DEFAULT_SEEDLING_WEIGHTS)
    if not info["exists"]:
        raise HTTPException(
            status_code=503,
            detail=(
                f"未找到 C1 叶尖模型权重：{DEFAULT_SEEDLING_WEIGHTS}。权重不入库，"
                "请确认本机实验产物存在，或用环境变量 WHEAT_SEEDLING_MODEL_PATH 指定路径。"
            ),
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="上传文件为空")

    try:
        import cv2
        import numpy as np
    except ImportError as exc:  # pragma: no cover
        raise HTTPException(
            status_code=503,
            detail=f"缺少图像解码依赖：{exc}，请执行 pip install -r vision/requirements.txt",
        ) from exc

    image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(status_code=400, detail="无法解码图像，请上传 JPG / PNG 等常见图片格式")
    height, width = image.shape[:2]

    detector = _get_seedling_detector(DEFAULT_SEEDLING_WEIGHTS, conf)
    started = time.perf_counter()
    try:
        result = detector.predict(image, conf=conf)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ImportError as exc:
        raise HTTPException(status_code=503, detail=f"缺少推理依赖：{exc}") from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    elapsed_ms = (time.perf_counter() - started) * 1000.0

    boxes: list[list[float]] = []
    confidences: list[float] = []
    for det in result.detections:
        x1, y1, x2, y2 = det.bbox_xyxy
        boxes.append(
            [
                round(max(0.0, min(width - 1.0, x1)), 2),
                round(max(0.0, min(height - 1.0, y1)), 2),
                round(max(0.0, min(width - 1.0, x2)), 2),
                round(max(0.0, min(height - 1.0, y2)), 2),
                round(det.confidence, 4),
            ]
        )
        confidences.append(det.confidence)

    mean_conf = sum(confidences) / len(confidences) if confidences else 0.0
    return SeedlingDetectResponse(
        model_version=SEEDLING_MODEL_VERSION,
        weights_sha256=str(info["sha256"] or ""),
        image_width=int(width),
        image_height=int(height),
        detected_count=len(boxes),
        mean_confidence=round(mean_conf, 4),
        boxes=boxes,
        conf_threshold=float(conf),
        nms_radius=float(detector.nms_radius),
        candidates_evaluated=int(detector.last_candidates_evaluated),
        elapsed_ms=round(elapsed_ms, 1),
        scope_note=SEEDLING_SCOPE_NOTE,
    )


def _lodging_weights_info(path: Path) -> dict[str, object]:
    """读取并缓存 E5 倒伏模型权重元信息（不依赖 E1 的预期哈希）。"""
    key = str(path)
    cached = _lodging_weights_info_cache.get(key)
    if cached is not None:
        return cached
    if not path.exists():
        info: dict[str, object] = {"exists": False, "size_bytes": None, "sha256": None}
    else:
        digest = hashlib.sha256()
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                digest.update(chunk)
        info = {"exists": True, "size_bytes": path.stat().st_size, "sha256": digest.hexdigest()}
    _lodging_weights_info_cache[key] = info
    return info


def _lodging_meta() -> dict[str, object]:
    """读取与权重同目录的 lodging_model.json（网格、类别经验面积、验证/测试指标）。"""
    path = DEFAULT_LODGING_WEIGHTS.with_name("lodging_model.json")
    key = str(path)
    if key not in _lodging_meta_cache:
        meta: dict[str, object] = {}
        if path.exists():
            try:
                meta = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                meta = {}
        _lodging_meta_cache[key] = meta
    return _lodging_meta_cache[key]


def _get_lodging_classifier(path: Path) -> LodgingClassifier:
    key = str(path)
    classifier = _lodging_classifier_cache.get(key)
    if classifier is None:
        classifier = LodgingClassifier(model_path=path)
        _lodging_classifier_cache[key] = classifier
    return classifier


class LodgingModelInfoResponse(BaseModel):
    model_version: str
    weights_path: str
    exists: bool
    size_bytes: int | None
    sha256: str | None
    grid_rows: int
    grid_cols: int
    imgsz: int
    classes: list[str]
    class_mean_area: dict[str, float]
    val_metrics: dict[str, float] | None = None
    test_metrics: dict[str, float] | None = None
    scope_note: str
    loaded_models: int


@app.get("/api/v1/lodging/model", response_model=LodgingModelInfoResponse)
def lodging_model_info() -> LodgingModelInfoResponse:
    """E5 倒伏评估原型模型就绪状态（只读文件元信息，不触发加载）。"""
    info = _lodging_weights_info(DEFAULT_LODGING_WEIGHTS)
    meta = _lodging_meta()
    return LodgingModelInfoResponse(
        model_version=str(meta.get("model_version", LODGING_MODEL_VERSION)),
        weights_path=str(DEFAULT_LODGING_WEIGHTS),
        exists=bool(info["exists"]),
        size_bytes=info["size_bytes"],  # type: ignore[arg-type]
        sha256=info["sha256"],  # type: ignore[arg-type]
        grid_rows=int(meta.get("grid_rows", DEFAULT_GRID_ROWS)),  # type: ignore[arg-type]
        grid_cols=int(meta.get("grid_cols", DEFAULT_GRID_COLS)),  # type: ignore[arg-type]
        imgsz=int(meta.get("imgsz", DEFAULT_IMGSZ)),  # type: ignore[arg-type]
        classes=[str(c) for c in meta.get("class_labels_cn", list(CLASS_LABELS_CN))],  # type: ignore[union-attr]
        class_mean_area={str(k): float(v) for k, v in (meta.get("class_mean_area") or {}).items()},  # type: ignore[union-attr]
        val_metrics=meta.get("val_metrics") if isinstance(meta.get("val_metrics"), dict) else None,  # type: ignore[arg-type]
        test_metrics=meta.get("test_metrics") if isinstance(meta.get("test_metrics"), dict) else None,  # type: ignore[arg-type]
        scope_note=LODGING_SCOPE_NOTE,
        loaded_models=len(_lodging_classifier_cache),
    )


class LodgingTileResponse(BaseModel):
    tile_index: int
    row: int
    col: int
    bbox: list[float] = Field(description="图块在原图的像素框 [x1, y1, x2, y2]")
    predicted_class: str
    confidence: float
    probabilities: dict[str, float]


class LodgingDetectResponse(BaseModel):
    model_version: str
    weights_sha256: str
    image_width: int
    image_height: int
    grid_rows: int
    grid_cols: int
    lodging_rate: float = Field(description="倒伏率估算（%，由预测等级对应训练集经验倒伏面积映射估算，不是像素级倒伏面积测量）")
    level: str
    confidence: float
    probabilities: dict[str, float]
    tiles: list[LodgingTileResponse]
    elapsed_ms: float
    is_prototype: bool = True
    scope_note: str


@app.post("/api/v1/detect-lodging", response_model=LodgingDetectResponse)
async def detect_lodging(file: UploadFile = File(..., description="受灾地块俯拍图像（JPG / PNG / TIFF 等）")) -> LodgingDetectResponse:
    """E5 倒伏评估原型：4×1 网格切分 + YOLOv8n-cls 分类，返回倒伏率估算与四级等级。"""
    info = _lodging_weights_info(DEFAULT_LODGING_WEIGHTS)
    if not info["exists"]:
        raise HTTPException(
            status_code=503,
            detail=(
                f"未找到 E5 倒伏模型权重：{DEFAULT_LODGING_WEIGHTS}。权重不入库，"
                "请确认本机实验产物存在，或用环境变量 WHEAT_LODGING_MODEL_PATH 指定路径。"
            ),
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="上传文件为空")

    try:
        import cv2
        import numpy as np
    except ImportError as exc:  # pragma: no cover
        raise HTTPException(
            status_code=503,
            detail=f"缺少图像解码依赖：{exc}，请执行 pip install -r vision/requirements.txt",
        ) from exc

    image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(status_code=400, detail="无法解码图像，请上传 JPG / PNG / TIFF 等常见图片格式")
    height, width = image.shape[:2]

    classifier = _get_lodging_classifier(DEFAULT_LODGING_WEIGHTS)
    started = time.perf_counter()
    try:
        result = classifier.predict(image)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ImportError as exc:
        raise HTTPException(status_code=503, detail=f"缺少推理依赖：{exc}") from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    meta = _lodging_meta()

    return LodgingDetectResponse(
        model_version=str(meta.get("model_version", LODGING_MODEL_VERSION)),
        weights_sha256=str(info["sha256"] or ""),
        image_width=int(width),
        image_height=int(height),
        grid_rows=int(meta.get("grid_rows", DEFAULT_GRID_ROWS)),  # type: ignore[arg-type]
        grid_cols=int(meta.get("grid_cols", DEFAULT_GRID_COLS)),  # type: ignore[arg-type]
        lodging_rate=result.lodging_rate,
        level=result.level,
        confidence=result.confidence,
        probabilities=result.probabilities,
        tiles=[
            LodgingTileResponse(
                tile_index=t.tile_index,
                row=t.row,
                col=t.col,
                bbox=[round(v, 2) for v in t.bbox],
                predicted_class=t.predicted_class,
                confidence=t.confidence,
                probabilities=t.probabilities,
            )
            for t in result.tiles
        ],
        elapsed_ms=round(elapsed_ms, 1),
        scope_note=LODGING_SCOPE_NOTE,
    )