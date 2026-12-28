import ModulePlaceholder from '../components/ModulePlaceholder';

export default function TrendPage() {
  return (
    <ModulePlaceholder
      code="M6"
      title="多期长势对比"
      stage="阶段五 · 前端页面"
      goal="将同一地块不同生育期的记录并列展示，呈现穗数与密度的变化趋势，支持导出对比图。"
      capabilities={[
        '按地块聚合冬前基本苗、灌浆期麦穗等各期记录',
        '并列卡片与趋势图展示穗数、密度的变化',
        '对比图导出，便于写入测产报告',
      ]}
      acceptance={[
        '至少覆盖冬前基本苗与灌浆期麦穗两个节点',
        '同一地块仅一次记录时给出提示，不误判趋势',
        '无记录时有空状态提示',
      ]}
    />
  );
}