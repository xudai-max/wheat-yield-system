import ModulePlaceholder from '../components/ModulePlaceholder';

export default function SeedlingPage() {
  return (
    <ModulePlaceholder
      code="M5"
      title="基本苗计数与苗情记录"
      stage="阶段五 · 待开发"
      goal="冬前对出苗图像做小目标检测，统计基本苗密度并记录苗情等级，作为亩穗数的早期输入。"
      capabilities={[
        '复用麦穗检测的同构流程与标定换算，针对冬前小目标做迁移训练',
        '统计每平方米苗数，记录苗情等级',
        '同地块冬前基本苗与灌浆期穗数可在多期对比中并列查看',
      ]}
      acceptance={[
        '计数 MAE、与人工计数的一致率可评估',
        '苗情记录关联地块与采集时间',
        '评估基本苗模块对估产精度的贡献（实验 E3）',
      ]}
      badgeText="阶段五待开发"
      badgeTone="pending"
      note="基本苗计数与苗情记录属阶段五待开发：冬前小苗检测模型尚未训练，视觉服务无基本苗检测接口，服务端也没有 seedling_records 写入路由；本页不提供上传、计数或示例苗情数据。"
    />
  );
}
