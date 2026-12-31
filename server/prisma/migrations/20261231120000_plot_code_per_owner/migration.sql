-- 地块编号改为同一账号（ownerId）下唯一：不同账号可各自使用相同编号
DROP INDEX `plots_code_key` ON `plots`;

CREATE UNIQUE INDEX `plots_ownerId_code_key` ON `plots`(`ownerId`, `code`);
