#!/usr/bin/env bash
# Run one GPU-120 stage on AutoDL/Linux. Bash 3+ compatible; no Windows paths.
# Usage: bash run_experiment.sh <main|compare> <preflight|smoke|train|eval|all>
# Env overrides: WHEAT_WORK_ROOT, WHEAT_DATA_ROOT, WHEAT_WEIGHTS_DIR, PYTHON, RUN_NAME, EPOCHS, WORKERS
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "usage: bash run_experiment.sh <main|compare> <preflight|smoke|train|eval|all>" >&2
  exit 2
fi
ROLE="$1"
STEP="$2"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
WORK_ROOT="${WHEAT_WORK_ROOT:-$REPO_ROOT}"
DATA_ROOT="${WHEAT_DATA_ROOT:-/root/autodl-tmp/wheat-data/gwhd2021_yolo}"
WEIGHTS_DIR="${WHEAT_WEIGHTS_DIR:-/root/autodl-tmp/wheat-data/weights}"
DATA_YAML="${DATA_YAML:-$DATA_ROOT/data-autodl.yaml}"
PYTHON="${PYTHON:-python}"
WORKERS="${WORKERS:-8}"
AMP="${AMP:-1}"

case "$ROLE" in
  main)
    EXPERIMENT_DIR="$WORK_ROOT/experiments/E1-main-120"
    MODEL_KEY="yolov8n"
    RUN_NAME="${RUN_NAME:-yolov8n_gpu_e120}"
    ;;
  compare)
    EXPERIMENT_DIR="$WORK_ROOT/experiments/E6-compare"
    MODEL_KEY="yolo11n"
    RUN_NAME="${RUN_NAME:-yolo11n_gpu_e120}"
    ;;
  *)
    echo "unknown role: $ROLE (expected main or compare)" >&2
    exit 2
    ;;
esac

WEIGHT="$WEIGHTS_DIR/$MODEL_KEY.pt"
LOGS_DIR="$EXPERIMENT_DIR/logs"
mkdir -p "$LOGS_DIR"

do_preflight() {
  echo "[preflight] role=$ROLE model=$MODEL_KEY"
  "$PYTHON" "$SCRIPT_DIR/preflight_gpu.py" \
    --model-key "$MODEL_KEY" \
    --experiment-dir "$EXPERIMENT_DIR" \
    --dataset-root "$DATA_ROOT" \
    --data-yaml "$DATA_YAML" \
    --weights-dir "$WEIGHTS_DIR"
}

do_smoke() {
  echo "[smoke] 1-epoch timing check for $MODEL_KEY (separate from formal 120-epoch run)"
  "$PYTHON" "$SCRIPT_DIR/train_gpu.py" \
    --model "$WEIGHT" --data "$DATA_YAML" --dataset-root "$DATA_ROOT" \
    --experiment-dir "$EXPERIMENT_DIR" --name "smoke_${MODEL_KEY}_e1" \
    --epochs 1 --imgsz 640 --batch 8 --seed 42 --device 0 --workers "$WORKERS" --amp "$AMP" \
    --smoke 2>&1 | tee "$LOGS_DIR/smoke_${MODEL_KEY}_e1.log"
}

do_train() {
  local epochs="${EPOCHS:-120}"
  echo "[train] role=$ROLE model=$MODEL_KEY epochs=$epochs run=$RUN_NAME"
  echo "        if this terminal may disconnect, run it inside tmux first (see gpu120/README.md)"
  "$PYTHON" "$SCRIPT_DIR/train_gpu.py" \
    --model "$WEIGHT" --data "$DATA_YAML" --dataset-root "$DATA_ROOT" \
    --experiment-dir "$EXPERIMENT_DIR" --name "$RUN_NAME" \
    --epochs "$epochs" --imgsz 640 --batch 8 --seed 42 --device 0 --workers "$WORKERS" --amp "$AMP" \
    2>&1 | tee "$LOGS_DIR/train_${RUN_NAME}.log"
}

do_eval() {
  local run_dir="$EXPERIMENT_DIR/runs/$RUN_NAME"
  local best="$run_dir/weights/best.pt"
  if [ ! -f "$best" ]; then
    echo "best.pt not found: $best" >&2
    exit 1
  fi
  echo "[eval] count protocol conf=0.25 iou=0.6 imgsz=640 max_det=1000 on val/test"
  "$PYTHON" "$SCRIPT_DIR/evaluate_counts.py" \
    --model "$best" --data-root "$DATA_ROOT" --splits val test \
    --imgsz 640 --conf 0.25 --iou 0.6 --batch 8 --max-det 1000 --device 0 \
    --out "$EXPERIMENT_DIR/count-metrics.json" \
    --pairs-out "$EXPERIMENT_DIR/per-image-counts.csv" \
    --run-dir "$run_dir" \
    2>&1 | tee "$LOGS_DIR/eval_counts_${RUN_NAME}.log"
  echo "[eval] detection validator defaults conf=0.001 iou=0.7 max_det=300 on val"
  "$PYTHON" "$SCRIPT_DIR/evaluate_detection.py" \
    --model "$best" --data-yaml "$DATA_YAML" --split val \
    --imgsz 640 --batch 8 --conf 0.001 --iou 0.7 --max-det 300 --device 0 \
    --out "$EXPERIMENT_DIR/detection-val-metrics.json" \
    --project "$EXPERIMENT_DIR/runs" \
    2>&1 | tee "$LOGS_DIR/eval_detection_val_${RUN_NAME}.log"
  echo "[eval] detection validator defaults conf=0.001 iou=0.7 max_det=300 on test (report only)"
  "$PYTHON" "$SCRIPT_DIR/evaluate_detection.py" \
    --model "$best" --data-yaml "$DATA_YAML" --split test \
    --imgsz 640 --batch 8 --conf 0.001 --iou 0.7 --max-det 300 --device 0 \
    --out "$EXPERIMENT_DIR/detection-test-metrics.json" \
    --project "$EXPERIMENT_DIR/runs" \
    2>&1 | tee "$LOGS_DIR/eval_detection_test_${RUN_NAME}.log"
}

case "$STEP" in
  preflight) do_preflight ;;
  smoke) do_smoke ;;
  train) do_train ;;
  eval) do_eval ;;
  all) do_preflight; do_train; do_eval ;;
  *)
    echo "unknown step: $STEP (expected preflight|smoke|train|eval|all)" >&2
    exit 2
    ;;
esac
