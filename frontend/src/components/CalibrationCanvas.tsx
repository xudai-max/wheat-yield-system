import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

export interface CanvasImage {
  url: string;
  name: string;
  width: number;
  height: number;
}

export type Corner = [number, number];

interface CalibrationCanvasProps {
  image: CanvasImage;
  corners: Corner[];
  onCornersChange: (corners: Corner[]) => void;
  disabled?: boolean;
}

/**
 * 标定物四角标记画布：
 * - 鼠标 / 触摸统一用 Pointer Events：在图片上点按依次添加 4 个角点；
 * - 已放置的角点可按住拖动微调（坐标自动夹取到图片范围内，并换算为原图像素坐标）；
 * - 角点数组长度达到 4 后不再新增，只允许拖动或由外部清空重标。
 */
export default function CalibrationCanvas({ image, corners, onCornersChange, disabled = false }: CalibrationCanvasProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<number | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);

  const toImagePoint = (clientX: number, clientY: number): Corner | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((clientX - rect.left) / rect.width) * image.width;
    const y = ((clientY - rect.top) / rect.height) * image.height;
    const clampedX = Math.min(image.width, Math.max(0, x));
    const clampedY = Math.min(image.height, Math.max(0, y));
    return [Math.round(clampedX * 10) / 10, Math.round(clampedY * 10) / 10];
  };

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || dragRef.current !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (corners.length >= 4) return;
    const point = toImagePoint(event.clientX, event.clientY);
    if (!point) return;
    onCornersChange([...corners, point]);
  };

  const startDrag = (index: number) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = index;
    setDraggingIndex(index);
  };

  const moveDrag = (index: number) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragRef.current !== index) return;
    event.stopPropagation();
    const point = toImagePoint(event.clientX, event.clientY);
    if (!point) return;
    const next = corners.slice();
    next[index] = point;
    onCornersChange(next);
  };

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragRef.current === null) return;
    event.stopPropagation();
    dragRef.current = null;
    setDraggingIndex(null);
  };

  const pointsAttr = corners.map(([x, y]) => `${x},${y}`).join(' ');

  return (
    <div
      ref={stageRef}
      className={`calib-stage${disabled ? ' is-disabled' : ''}`}
      onPointerDown={handleStagePointerDown}
      data-corners={corners.length}
    >
      <img className="calib-image" src={image.url} alt={`待标定俯拍图：${image.name}`} draggable={false} />

      <svg
        className="calib-lines"
        viewBox={`0 0 ${image.width} ${image.height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {corners.length >= 2 && corners.length < 4 ? (
          <polyline className="calib-polyline" points={pointsAttr} vectorEffect="non-scaling-stroke" />
        ) : null}
        {corners.length === 4 ? (
          <polygon className="calib-polygon" points={pointsAttr} vectorEffect="non-scaling-stroke" />
        ) : null}
      </svg>

      {corners.map(([x, y], index) => (
        <button
          key={index}
          type="button"
          className={`calib-marker${draggingIndex === index ? ' is-dragging' : ''}`}
          style={{ left: `${(x / image.width) * 100}%`, top: `${(y / image.height) * 100}%` }}
          aria-label={`角点 ${index + 1}（按住拖动可微调）`}
          title={`角点 ${index + 1}：(${x.toFixed(1)}, ${y.toFixed(1)}) px`}
          onPointerDown={startDrag(index)}
          onPointerMove={moveDrag(index)}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {index + 1}
        </button>
      ))}
    </div>
  );
}
