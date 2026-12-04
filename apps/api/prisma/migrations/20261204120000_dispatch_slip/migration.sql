-- Dispatch slip (DEC-071): the transporter and vehicle printed on it.

-- AlterTable
ALTER TABLE `orders` ADD COLUMN `dispatch_transporter` VARCHAR(120) NULL,
    ADD COLUMN `dispatch_vehicle_no` VARCHAR(20) NULL;
