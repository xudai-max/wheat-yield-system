import { useRef } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type DetectTool = 'browse' | 'add' | 'remove';

export interface DetectBoxItem {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** 模型置信度；人工补框为 null */
  conf: number | null;
  source: 'model' | 'manual';
}

interface DetectionOverlayProps {
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  boxes: DetectBoxItem[];
  tool: DetectTool;
  onAddBox: (point: [number, number]) => void;
  onRemoveBox: (id: string) => void;
}

/**
 * 检测框叠加层：
 * - 模型原始框：实线麦黄色；人工补框：虚线橙色；
 * - browse：仅查看；add：点击画面空白处添加一个人工补框；remove：点击检测框删除该框。
 */
export default function DetectionOverlay({
  imageUrl,
  imageWidth,
  imageHeight,
  boxes,
  tool,
  onAddBox,
  onRemoveBox,
}: DetectionOverlayProps) {
  const stageRef = useRef<HTMLDivElement>(null);

  const toImagePoint = (clientX: number, clientY: number): [number, number] | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((clientX - rect.left) / rect.width) * imageWidth;
    const y = ((clientY - rect.top) / rect.height) * imageHeight;
    return [Math.min(imageWidth, Math.max(0, x)), Math.min(imageHeight, Math.max(0, y))];
  };

  const handleStageClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (tool !== 'add') return;
    const point = toImagePoint(event.clientX, event.clientY);
    if (point) onAddBox(point);
  };

  const handleBoxClick = (id: string) => (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (tool === 'remove') onRemoveBox(id);
  };

  return (
    <div
      ref={stageRef}
      className={`detection-stage tool-${tool}`}
      data-tool={tool}
      onClick={handleStageClick}
    >
      <img
        className="detection-image"
        src={imageUrl}
        alt="待检测麦穗俯拍图"
        draggable={false}
      />
      {boxes.map((box) => {
        const width = Math.max(0, box.x2 - box.x1);
        const height = Math.max(0, box.y2 - box.y1);
        const label = box.source === 'manual' ? '人工' : box.conf != null ? `${Math.round(box.conf * 100)}%` : '模型';
        return (
          <button
            key={box.id}
            type="button"
            className={`detect-box detect-box-${box.source}`}
            style={{
              left: `${(box.x1 / imageWidth) * 100}%`,
              top: `${(box.y1 / imageHeight) * 100}%`,
              width: `${(width / imageWidth) * 100}%`,
              height: `${(height / imageHeight) * 100}%`,
            }}
            title={
              box.source === 'manual'
                ? `人工补框（${box.x1.toFixed(0)}, ${box.y1.toFixed(0)}）-（${box.x2.toFixed(0)}, ${box.y2.toFixed(0)}）`
                : `模型框 conf=${box.conf?.toFixed(3)}（${box.x1.toFixed(0)}, ${box.y1.toFixed(0)}）-（${box.x2.toFixed(0)}, ${box.y2.toFixed(0)}）`
            }
            aria-label={`${box.source === 'manual' ? '人工补框' : '模型检测框'}，置信度 ${box.conf != null ? box.conf.toFixed(2) : '人工'}`}
            onClick={handleBoxClick(box.id)}
          >
            <span className="detect-box-label">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
