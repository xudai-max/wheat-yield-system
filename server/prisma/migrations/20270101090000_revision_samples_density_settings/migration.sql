-- 修订版 M4：样点管理、生育期、检测阈值快照、示例数据标记、按用户设置
-- 仅新增表/列/索引/外键，不改动既有行数据；历史记录的 shootingDate / growthStage / 阈值保持 NULL。

-- CreateTable
CREATE TABLE `user_settings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `confThreshold` DOUBLE NOT NULL DEFAULT 0.25,
    `iouThreshold` DOUBLE NOT NULL DEFAULT 0.6,
    `calibrationWidthMm` DOUBLE NOT NULL DEFAULT 210,
    `calibrationHeightMm` DOUBLE NOT NULL DEFAULT 297,
    `cvThresholdPercent` DOUBLE NOT NULL DEFAULT 15,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `user_settings_userId_key`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sample_points` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `plotId` INTEGER NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `locationDesc` VARCHAR(191) NULL,
    `sampledAt` DATETIME(3) NULL,
    `isDemo` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `sample_points_plotId_idx`(`plotId`),
    UNIQUE INDEX `sample_points_plotId_code_key`(`plotId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AlterTable
ALTER TABLE `plots` ADD COLUMN `isDemo` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `captures` ADD COLUMN `samplePointId` INTEGER NULL,
    ADD COLUMN `shootingDate` DATETIME(3) NULL,
    ADD COLUMN `growthStage` ENUM('HEADING', 'FLOWERING', 'FILLING', 'MATURITY') NULL,
    ADD COLUMN `isDemo` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `detection_results` ADD COLUMN `confThreshold` DOUBLE NULL,
    ADD COLUMN `iouThreshold` DOUBLE NULL;

-- CreateIndex
CREATE INDEX `captures_samplePointId_idx` ON `captures`(`samplePointId`);

-- AddForeignKey
ALTER TABLE `user_settings` ADD CONSTRAINT `user_settings_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sample_points` ADD CONSTRAINT `sample_points_plotId_fkey` FOREIGN KEY (`plotId`) REFERENCES `plots`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `captures` ADD CONSTRAINT `captures_samplePointId_fkey` FOREIGN KEY (`samplePointId`) REFERENCES `sample_points`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
