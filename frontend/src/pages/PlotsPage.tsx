import ModulePlaceholder from '../components/ModulePlaceholder';

export default function PlotsPage() {
  return (
    <ModulePlaceholder
      code="M1"
      title="地块建档与品种参数"
      stage="阶段五 · 前端页面"
      goal="登记地块编号、面积、位置、品种与播期，维护各品种的穗粒数与千粒重参数，作为估产的输入。"
      capabilities={[
        '地块列表、新建、编辑与删除，字段含编号、面积（亩）、位置、品种、播期',
        '品种参数维护：穗粒数、千粒重及容差，可按实测值覆盖默认参数',
        '展示参数来源，估产记录保存参数快照',
      ]}
      acceptance={[
        '列表具备加载中、空数据、请求失败三种状态',
        '品种参数可追溯到地块与估产记录',
        '表单校验：面积、穗粒数、千粒重为正数，地块编号唯一',
      ]}
    />
  );
}