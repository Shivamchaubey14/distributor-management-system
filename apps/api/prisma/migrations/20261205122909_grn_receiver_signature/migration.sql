-- AlterTable
ALTER TABLE `grns` ADD COLUMN `receiver_signature` TEXT NULL,
    ADD COLUMN `receiver_signed_at` DATETIME(3) NULL,
    ADD COLUMN `receiver_signed_by` VARCHAR(120) NULL;
