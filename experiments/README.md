# experiments 目录说明

本目录用于保存 E1～E5 五组实验的记录、汇总指标与图表（阶段二起逐步补充），**原始数据、模型权重与完整 `runs/` 目录不入库**。

约定每个实验一个子目录，例如：

```text
experiments/E1-cross-domain/
├─ README.md      # 目的、数据划分、训练命令、结论
├─ args.yaml      # 训练超参（ultralytics 输出）
├─ metrics.json   # mAP@0.5、计数 MAE、R² 等汇总
└─ figures/       # 混淆矩阵、PR 曲线等图表
```

实验设计见 `docs/04-实验设计.md`。每次实验请记录随机种子与模型权重来源（版本 / 校验值），保证结果可复现。