-- CreateTable
CREATE TABLE `users` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `username` VARCHAR(191) NOT NULL,
    `passwordHash` VARCHAR(191) NOT NULL,
    `role` ENUM('FARMER', 'AGRI_STAFF', 'ADMIN') NOT NULL DEFAULT 'FARMER',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `users_username_key`(`username`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `varieties` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(191) NOT NULL,
    `grainsPerSpike` DOUBLE NOT NULL,
    `thousandGrainWeightG` DOUBLE NOT NULL,
    `grainsTolerance` DOUBLE NOT NULL DEFAULT 0.15,
    `tgwTolerance` DOUBLE NOT NULL DEFAULT 0.10,
    `approvalNo` VARCHAR(191) NULL,
    `spikesPerMuWan` DOUBLE NULL,
    `theoreticalYieldKgPerMu` DOUBLE NULL,
    `source` VARCHAR(191) NULL,
    `sourceUrl` VARCHAR(191) NULL,
    `note` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `varieties_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `plots` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `areaMu` DOUBLE NOT NULL,
    `location` VARCHAR(191) NULL,
    `sowingDate` DATETIME(3) NULL,
    `varietyId` INTEGER NULL,
    `ownerId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `plots_code_key`(`code`),
    INDEX `plots_ownerId_idx`(`ownerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `captures` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `plotId` INTEGER NOT NULL,
    `type` ENUM('SPIKE', 'SEEDLING', 'LODGING') NOT NULL,
    `imagePath` VARCHAR(191) NOT NULL,
    `imageHash` CHAR(64) NOT NULL,
    `width` INTEGER NOT NULL,
    `height` INTEGER NOT NULL,
    `shootingHeightCm` DOUBLE NULL,
    `coverageAreaM2` DOUBLE NULL,
    `calibrationJson` JSON NULL,
    `status` ENUM('UPLOADED', 'CALIBRATED', 'DETECTED', 'FAILED') NOT NULL DEFAULT 'UPLOADED',
    `capturedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `captures_plotId_type_capturedAt_idx`(`plotId`, `type`, `capturedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `detection_results` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `captureId` INTEGER NOT NULL,
    `modelVersion` VARCHAR(191) NOT NULL,
    `detectedCount` INTEGER NOT NULL,
    `correctedCount` INTEGER NULL,
    `boxesJson` JSON NOT NULL,
    `meanConfidence` DOUBLE NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `detection_results_captureId_key`(`captureId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `seedling_records` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `captureId` INTEGER NOT NULL,
    `plantsPerM2` DOUBLE NOT NULL,
    `seedlingGrade` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `seedling_records_captureId_key`(`captureId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `yield_estimates` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `plotId` INTEGER NOT NULL,
    `captureId` INTEGER NULL,
    `spikesPerM2` DOUBLE NULL,
    `spikesPerMu` DOUBLE NOT NULL,
    `grainsPerSpike` DOUBLE NOT NULL,
    `thousandGrainWeightG` DOUBLE NOT NULL,
    `yieldKgPerMu` DOUBLE NOT NULL,
    `yieldLowKgPerMu` DOUBLE NOT NULL,
    `yieldHighKgPerMu` DOUBLE NOT NULL,
    `parameterSource` VARCHAR(191) NULL,
    `isTheoretical` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `yield_estimates_captureId_key`(`captureId`),
    INDEX `yield_estimates_plotId_createdAt_idx`(`plotId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `lodging_reports` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `captureId` INTEGER NOT NULL,
    `plotId` INTEGER NOT NULL,
    `lodgingRate` DOUBLE NOT NULL,
    `level` VARCHAR(191) NOT NULL,
    `imageFingerprint` CHAR(64) NOT NULL,
    `pdfPath` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `lodging_reports_captureId_key`(`captureId`),
    INDEX `lodging_reports_plotId_idx`(`plotId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `plots` ADD CONSTRAINT `plots_varietyId_fkey` FOREIGN KEY (`varietyId`) REFERENCES `varieties`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `plots` ADD CONSTRAINT `plots_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `captures` ADD CONSTRAINT `captures_plotId_fkey` FOREIGN KEY (`plotId`) REFERENCES `plots`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `detection_results` ADD CONSTRAINT `detection_results_captureId_fkey` FOREIGN KEY (`captureId`) REFERENCES `captures`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `seedling_records` ADD CONSTRAINT `seedling_records_captureId_fkey` FOREIGN KEY (`captureId`) REFERENCES `captures`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `yield_estimates` ADD CONSTRAINT `yield_estimates_plotId_fkey` FOREIGN KEY (`plotId`) REFERENCES `plots`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `yield_estimates` ADD CONSTRAINT `yield_estimates_captureId_fkey` FOREIGN KEY (`captureId`) REFERENCES `captures`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lodging_reports` ADD CONSTRAINT `lodging_reports_captureId_fkey` FOREIGN KEY (`captureId`) REFERENCES `captures`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lodging_reports` ADD CONSTRAINT `lodging_reports_plotId_fkey` FOREIGN KEY (`plotId`) REFERENCES `plots`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
