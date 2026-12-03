-- Monitoring (DEC-070): errors grouped like issues, incidents, heartbeats.

-- CreateTable
CREATE TABLE `system_errors` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `fingerprint` CHAR(40) NOT NULL,
    `source` VARCHAR(20) NOT NULL,
    `message` VARCHAR(500) NOT NULL,
    `stack` TEXT NULL,
    `location` VARCHAR(255) NULL,
    `count` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `first_seen_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `last_seen_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `last_request_id` VARCHAR(64) NULL,
    `resolved_at` DATETIME(3) NULL,
    `alerted_at` DATETIME(3) NULL,

    UNIQUE INDEX `system_errors_fingerprint_key`(`fingerprint`),
    INDEX `system_errors_last_seen_at_idx`(`last_seen_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `system_incidents` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `component` VARCHAR(40) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `message` VARCHAR(500) NOT NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `resolved_at` DATETIME(3) NULL,

    INDEX `system_incidents_component_resolved_at_idx`(`component`, `resolved_at`),
    INDEX `system_incidents_started_at_idx`(`started_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `system_heartbeats` (
    `name` VARCHAR(40) NOT NULL,
    `beat_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
