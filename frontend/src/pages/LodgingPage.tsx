import ModulePlaceholder from '../components/ModulePlaceholder';

export default function LodgingPage() {
  return (
    <ModulePlaceholder
      code="M7 · 扩展"
      title="倒伏评估与查勘报表"
      stage="阶段六 · 扩展模块原型"
      goal="对受灾地块图像做网格分类，输出倒伏率与四级等级，生成含地块、时间、倒伏率与图像指纹的查勘记录并导出 PDF。"
      capabilities={[
        '网格切分 + YOLOv8 分类，输出倒伏率与四级等级',
        '图像 SHA-256 指纹随查勘记录保存，防止重复用图',
        '查勘记录导出 PDF，含地块信息、拍摄时间、倒伏率与图像指纹',
      ]}
      acceptance={[
        '倒伏率 MAE 与分级 Kappa 可评估（实验 E5）',
        '约 300 张样本量限制在结论中明确标注',
        '不替代保险公司的现场查勘结论',
      ]}
      badgeText="扩展模块 · 仅原型"
      badgeTone="extension"
      note="扩展模块，仅原型：E5 倒伏实验尚未开始，无倒伏模型、无查勘记录落库与 PDF 导出接口；本页不提供上传、评估或任何示例倒伏率。"
    />
  );
}
