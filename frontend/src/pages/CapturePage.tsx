import ModulePlaceholder from '../components/ModulePlaceholder';

export default function CapturePage() {
  return (
    <ModulePlaceholder
      code="M2"
      title="图像采集与标定"
      stage="阶段三 · 标定与面积换算"
      goal="提供垂直俯拍引导与取景提示，自动识别 A4 标定物角点并完成透视校正，输出画面覆盖的实际面积。"
      capabilities={[
        '拍摄页取景框与水平仪提示，角度偏离超过阈值时提示重拍',
        '上传支持失败重试，标定物四角定位后调用视觉服务 /api/v1/calibrate 求单应矩阵与覆盖面积',
        '标定物未识别时不允许进入计数，避免无标定导致的面积换算错误',
      ]}
      acceptance={[
        '标定物未识别时阻断计数流程',
        '面积换算结果与 vision 单元测试口径一致',
        '拍摄高度、标定物尺寸随图像一并留档',
      ]}
    />
  );
}