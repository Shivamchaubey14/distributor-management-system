/*
  Warnings:

  - You are about to drop the column `dispatch_transporter` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `dispatch_vehicle_no` on the `orders` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE `orders` DROP COLUMN `dispatch_transporter`,
    DROP COLUMN `dispatch_vehicle_no`;

-- CreateTable
CREATE TABLE `dispatch_slips` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `slip_number` VARCHAR(20) NOT NULL,
    `order_id` INTEGER UNSIGNED NOT NULL,
    `transporter_name` VARCHAR(120) NOT NULL,
    `vehicle_no` VARCHAR(20) NOT NULL,
    `status` ENUM('ISSUED', 'CANCELLED') NOT NULL DEFAULT 'ISSUED',
    `cancel_reason` VARCHAR(255) NULL,
    `cancelled_at` DATETIME(3) NULL,
    `cancelled_by` VARCHAR(120) NULL,
    `created_by` INTEGER UNSIGNED NULL,
    `created_by_name` VARCHAR(120) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `dispatch_slips_slip_number_key`(`slip_number`),
    INDEX `dispatch_slips_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `dispatch_slip_items` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `slip_id` INTEGER UNSIGNED NOT NULL,
    `order_item_id` INTEGER UNSIGNED NOT NULL,
    `quantity` INTEGER UNSIGNED NOT NULL,

    INDEX `dispatch_slip_items_order_item_id_idx`(`order_item_id`),
    UNIQUE INDEX `dispatch_slip_items_slip_id_order_item_id_key`(`slip_id`, `order_item_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `dispatch_slips` ADD CONSTRAINT `dispatch_slips_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dispatch_slips` ADD CONSTRAINT `dispatch_slips_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dispatch_slip_items` ADD CONSTRAINT `dispatch_slip_items_slip_id_fkey` FOREIGN KEY (`slip_id`) REFERENCES `dispatch_slips`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dispatch_slip_items` ADD CONSTRAINT `dispatch_slip_items_order_item_id_fkey` FOREIGN KEY (`order_item_id`) REFERENCES `order_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
