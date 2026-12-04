-- AlterTable
ALTER TABLE `dispatch_slips` ADD COLUMN `driver_signature` TEXT NULL,
    ADD COLUMN `driver_signed_at` DATETIME(3) NULL;
