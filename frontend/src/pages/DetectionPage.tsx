import ModulePlaceholder from '../components/ModulePlaceholder';

export default function DetectionPage() {
  return (
    <ModulePlaceholder
      code="M3"
      title="麦穗检测与计数"
      stage="阶段二～三 · 模型与计数"
      goal="基于 YOLOv8 检测画面中的麦穗并计数，按校正后面积换算每平方米穗数，支持人工修正漏检、误检后重新统计。"
      capabilities={[
        '上传校正后图像，调用 Python 检测服务（yolov8n，输入 640，CPU 可运行）',
        '检测框叠加图与穗数明细同屏展示',
        '人工补框、删框后重算，同时保留模型原始计数与修正后计数',
        '记录模型版本、置信度阈值与平均置信度',
      ]}
      acceptance={[
        '结果页显示检测框叠加图与穗数明细',
        '人工修正后可重算并留痕',
        '每平方米穗数 = 修正后穗数 ÷ 校正后面积',
      ]}
    />
  );
}