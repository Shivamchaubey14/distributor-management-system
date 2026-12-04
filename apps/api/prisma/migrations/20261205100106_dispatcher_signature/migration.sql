-- AlterTable
ALTER TABLE `dispatch_slips` ADD COLUMN `dispatcher_signature` TEXT NULL,
    ADD COLUMN `dispatcher_signed_at` DATETIME(3) NULL,
    ADD COLUMN `dispatcher_signed_by` VARCHAR(120) NULL;
