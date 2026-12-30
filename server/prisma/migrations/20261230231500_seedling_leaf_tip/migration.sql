-- C1：苗期叶尖计数记录字段（叶子尖计数口径，个/m²；不再将 plantsPerM2 作为必填基本苗株数）
ALTER TABLE `seedling_records`
    MODIFY `plantsPerM2` DOUBLE NULL,
    ADD COLUMN `leafTipsPerM2` DOUBLE NULL,
    ADD COLUMN `rawCount` INTEGER NULL,
    ADD COLUMN `correctedCount` INTEGER NULL,
    ADD COLUMN `modelVersion` VARCHAR(191) NULL,
    ADD COLUMN `meanConfidence` DOUBLE NULL,
    ADD COLUMN `countBasis` VARCHAR(191) NOT NULL DEFAULT 'LEAF_TIP';
