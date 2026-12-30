-- E5 倒伏评估扩展原型：补充模型版本、平均置信度、网格图块预测，并增加图像指纹唯一约束防重复用图
ALTER TABLE `lodging_reports` ADD COLUMN `modelVersion` VARCHAR(128) NULL,
    ADD COLUMN `meanConfidence` DOUBLE NULL,
    ADD COLUMN `tilesJson` JSON NULL;

CREATE UNIQUE INDEX `lodging_reports_imageFingerprint_key` ON `lodging_reports`(`imageFingerprint`);
