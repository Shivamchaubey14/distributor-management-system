-- CreateTable
CREATE TABLE `users` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_type` ENUM('STAFF', 'DISTRIBUTOR') NOT NULL,
    `distributor_id` INTEGER UNSIGNED NULL,
    `full_name` VARCHAR(120) NOT NULL,
    `mobile` VARCHAR(15) NOT NULL,
    `email` VARCHAR(190) NULL,
    `password_hash` VARCHAR(255) NULL,
    `pin_hash` VARCHAR(255) NULL,
    `two_factor_enabled` BOOLEAN NOT NULL DEFAULT false,
    `status` ENUM('ACTIVE', 'INACTIVE', 'LOCKED') NOT NULL DEFAULT 'ACTIVE',
    `preferred_language` ENUM('en', 'hi') NOT NULL DEFAULT 'en',
    `failed_login_count` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    `locked_until` DATETIME(3) NULL,
    `last_login_at` DATETIME(3) NULL,
    `page_access` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `users_distributor_id_key`(`distributor_id`),
    UNIQUE INDEX `users_mobile_key`(`mobile`),
    UNIQUE INDEX `users_email_key`(`email`),
    INDEX `users_user_type_status_idx`(`user_type`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `roles` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `name_en` VARCHAR(80) NOT NULL,
    `name_hi` VARCHAR(80) NULL,
    `description` VARCHAR(255) NULL,
    `is_system` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `roles_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `permissions` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(60) NOT NULL,
    `module` VARCHAR(40) NOT NULL,
    `description` VARCHAR(255) NULL,

    UNIQUE INDEX `permissions_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `role_permissions` (
    `role_id` INTEGER UNSIGNED NOT NULL,
    `permission_id` INTEGER UNSIGNED NOT NULL,

    INDEX `role_permissions_permission_id_idx`(`permission_id`),
    PRIMARY KEY (`role_id`, `permission_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `user_roles` (
    `user_id` INTEGER UNSIGNED NOT NULL,
    `role_id` INTEGER UNSIGNED NOT NULL,

    INDEX `user_roles_role_id_idx`(`role_id`),
    PRIMARY KEY (`user_id`, `role_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `user_route_scopes` (
    `user_id` INTEGER UNSIGNED NOT NULL,
    `route_id` INTEGER UNSIGNED NOT NULL,

    INDEX `user_route_scopes_route_id_idx`(`route_id`),
    PRIMARY KEY (`user_id`, `route_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `user_devices` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER UNSIGNED NOT NULL,
    `device_uid` VARCHAR(64) NOT NULL,
    `platform` ENUM('ANDROID', 'IOS', 'WEB') NOT NULL,
    `device_name` VARCHAR(100) NULL,
    `app_version` VARCHAR(20) NULL,
    `os_version` VARCHAR(40) NULL,
    `push_token` VARCHAR(255) NULL,
    `last_seen_at` DATETIME(3) NULL,
    `revoked_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `user_devices_user_id_device_uid_key`(`user_id`, `device_uid`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `refresh_tokens` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER UNSIGNED NOT NULL,
    `device_id` INTEGER UNSIGNED NULL,
    `token_hash` CHAR(64) NOT NULL,
    `family_id` CHAR(36) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `revoked_at` DATETIME(3) NULL,
    `revoked_reason` VARCHAR(40) NULL,
    `replaced_by_id` INTEGER UNSIGNED NULL,
    `created_ip` VARCHAR(45) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `refresh_tokens_token_hash_key`(`token_hash`),
    INDEX `refresh_tokens_family_id_idx`(`family_id`),
    INDEX `refresh_tokens_user_id_revoked_at_idx`(`user_id`, `revoked_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `otp_verifications` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `mobile` VARCHAR(15) NOT NULL,
    `purpose` ENUM('LOGIN', 'REGISTER', 'CHANGE_MOBILE', 'STAFF_2FA', 'RESET_PASSWORD') NOT NULL,
    `code_hash` VARCHAR(255) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `attempts` TINYINT UNSIGNED NOT NULL DEFAULT 0,
    `consumed_at` DATETIME(3) NULL,
    `request_ip` VARCHAR(45) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `otp_verifications_mobile_purpose_created_at_idx`(`mobile`, `purpose`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `routes` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `name_en` VARCHAR(100) NOT NULL,
    `name_hi` VARCHAR(100) NULL,
    `depot_name` VARCHAR(100) NULL,
    `city` VARCHAR(80) NULL,
    `district` VARCHAR(80) NULL,
    `state` VARCHAR(80) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `routes_code_key`(`code`),
    INDEX `routes_updated_at_idx`(`updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `delivery_cycles` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `name_en` VARCHAR(60) NOT NULL,
    `name_hi` VARCHAR(60) NULL,
    `cutoff_time` CHAR(5) NOT NULL,
    `cutoff_day_offset` TINYINT NOT NULL DEFAULT -1,
    `delivery_window_label` VARCHAR(60) NULL,
    `active_weekdays` JSON NOT NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `delivery_cycles_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `non_delivery_dates` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `date` DATE NOT NULL,
    `delivery_cycle_id` INTEGER UNSIGNED NULL,
    `route_id` INTEGER UNSIGNED NULL,
    `reason_en` VARCHAR(150) NOT NULL,
    `reason_hi` VARCHAR(150) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `non_delivery_dates_date_delivery_cycle_id_route_id_key`(`date`, `delivery_cycle_id`, `route_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `product_categories` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `name_en` VARCHAR(80) NOT NULL,
    `name_hi` VARCHAR(80) NULL,
    `icon_key` VARCHAR(40) NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `product_categories_code_key`(`code`),
    INDEX `product_categories_updated_at_idx`(`updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `units_of_measure` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(10) NOT NULL,
    `name_en` VARCHAR(40) NOT NULL,
    `name_hi` VARCHAR(40) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `units_of_measure_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `crate_types` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `name_en` VARCHAR(60) NOT NULL,
    `name_hi` VARCHAR(60) NULL,
    `colour_hex` CHAR(7) NULL,
    `image_key` VARCHAR(255) NULL,
    `capacity_units` INTEGER UNSIGNED NULL,
    `deposit_value` DECIMAL(10, 2) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `crate_types_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `document_types` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(30) NOT NULL,
    `name_en` VARCHAR(80) NOT NULL,
    `name_hi` VARCHAR(80) NULL,
    `is_mandatory` BOOLEAN NOT NULL DEFAULT false,
    `has_expiry` BOOLEAN NOT NULL DEFAULT false,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `document_types_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `app_settings` (
    `key` VARCHAR(100) NOT NULL,
    `value` JSON NOT NULL,
    `updated_by` INTEGER UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `support_faqs` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `question_en` VARCHAR(255) NOT NULL,
    `question_hi` VARCHAR(255) NULL,
    `answer_en` TEXT NOT NULL,
    `answer_hi` TEXT NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `products` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `sku` VARCHAR(40) NOT NULL,
    `category_id` INTEGER UNSIGNED NOT NULL,
    `name_en` VARCHAR(150) NOT NULL,
    `name_hi` VARCHAR(150) NULL,
    `description_en` TEXT NULL,
    `description_hi` TEXT NULL,
    `pack_size` DECIMAL(10, 3) NOT NULL,
    `uom_id` INTEGER UNSIGNED NOT NULL,
    `pack_type` VARCHAR(30) NOT NULL,
    `hsn_code` VARCHAR(10) NULL,
    `crate_type_id` INTEGER UNSIGNED NULL,
    `units_per_crate` INTEGER UNSIGNED NULL,
    `litres_per_crate` DECIMAL(8, 3) NULL,
    `min_order_qty` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `order_multiple` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `is_available` BOOLEAN NOT NULL DEFAULT true,
    `unavailable_reason_en` VARCHAR(150) NULL,
    `unavailable_reason_hi` VARCHAR(150) NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `products_sku_key`(`sku`),
    INDEX `products_category_id_is_active_sort_order_idx`(`category_id`, `is_active`, `sort_order`),
    INDEX `products_updated_at_idx`(`updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `product_images` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `storage_key` VARCHAR(255) NOT NULL,
    `variants` JSON NULL,
    `is_primary` BOOLEAN NOT NULL DEFAULT false,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `product_images_product_id_sort_order_idx`(`product_id`, `sort_order`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `product_prices` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `scope` ENUM('BASE', 'ROUTE', 'DISTRIBUTOR') NOT NULL,
    `scope_ref_id` INTEGER UNSIGNED NULL,
    `price` DECIMAL(12, 2) NOT NULL,
    `mrp` DECIMAL(12, 2) NULL,
    `retail_price` DECIMAL(12, 2) NULL,
    `purchase_price` DECIMAL(12, 2) NULL,
    `tax_rate` DECIMAL(5, 2) NOT NULL DEFAULT 0,
    `price_includes_tax` BOOLEAN NOT NULL DEFAULT true,
    `effective_from` DATETIME(3) NOT NULL,
    `effective_to` DATETIME(3) NULL,
    `created_by` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `product_prices_product_id_scope_scope_ref_id_effective_from_idx`(`product_id`, `scope`, `scope_ref_id`, `effective_from`),
    INDEX `product_prices_scope_scope_ref_id_idx`(`scope`, `scope_ref_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `price_list_versions` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `version` INTEGER UNSIGNED NOT NULL,
    `reason` VARCHAR(255) NULL,
    `created_by` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `price_list_versions_version_key`(`version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `distributors` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NULL,
    `firm_name` VARCHAR(150) NOT NULL,
    `owner_name` VARCHAR(120) NOT NULL,
    `mobile` VARCHAR(15) NOT NULL,
    `alt_mobile` VARCHAR(15) NULL,
    `email` VARCHAR(190) NULL,
    `gstin` VARCHAR(15) NULL,
    `pan` VARCHAR(10) NULL,
    `address_line1` VARCHAR(200) NOT NULL,
    `address_line2` VARCHAR(200) NULL,
    `locality` VARCHAR(100) NULL,
    `city` VARCHAR(80) NOT NULL,
    `district` VARCHAR(80) NOT NULL,
    `state` VARCHAR(80) NOT NULL,
    `pincode` CHAR(6) NOT NULL,
    `latitude` DECIMAL(9, 6) NULL,
    `longitude` DECIMAL(9, 6) NULL,
    `status` ENUM('PENDING_APPROVAL', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'REJECTED') NOT NULL DEFAULT 'PENDING_APPROVAL',
    `status_reason` VARCHAR(255) NULL,
    `primary_route_id` INTEGER UNSIGNED NULL,
    `opening_balance` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `opening_balance_date` DATE NULL,
    `approved_by` INTEGER UNSIGNED NULL,
    `approved_at` DATETIME(3) NULL,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `distributors_code_key`(`code`),
    UNIQUE INDEX `distributors_gstin_key`(`gstin`),
    INDEX `distributors_status_idx`(`status`),
    INDEX `distributors_primary_route_id_idx`(`primary_route_id`),
    INDEX `distributors_mobile_idx`(`mobile`),
    INDEX `distributors_updated_at_idx`(`updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `distributor_routes` (
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `route_id` INTEGER UNSIGNED NOT NULL,
    `assigned_by` INTEGER UNSIGNED NULL,
    `assigned_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `distributor_routes_route_id_idx`(`route_id`),
    PRIMARY KEY (`distributor_id`, `route_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `distributor_bank_accounts` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `account_holder` VARCHAR(120) NOT NULL,
    `account_number_enc` VARBINARY(256) NOT NULL,
    `account_key_id` VARCHAR(20) NOT NULL,
    `account_last4` CHAR(4) NOT NULL,
    `ifsc` CHAR(11) NOT NULL,
    `bank_name` VARCHAR(100) NULL,
    `branch_name` VARCHAR(100) NULL,
    `is_primary` BOOLEAN NOT NULL DEFAULT false,
    `verification_status` ENUM('PENDING', 'VERIFIED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `verified_by` INTEGER UNSIGNED NULL,
    `verified_at` DATETIME(3) NULL,
    `remarks` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `distributor_bank_accounts_distributor_id_idx`(`distributor_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `distributor_documents` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `document_type_id` INTEGER UNSIGNED NOT NULL,
    `document_number_masked` VARCHAR(40) NULL,
    `storage_key` VARCHAR(255) NOT NULL,
    `original_name` VARCHAR(255) NOT NULL,
    `mime_type` VARCHAR(100) NOT NULL,
    `size_bytes` INTEGER UNSIGNED NOT NULL,
    `expiry_date` DATE NULL,
    `status` ENUM('PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED', 'SUPERSEDED') NOT NULL DEFAULT 'PENDING',
    `verified_by` INTEGER UNSIGNED NULL,
    `verified_at` DATETIME(3) NULL,
    `remarks` VARCHAR(255) NULL,
    `uploaded_by` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `distributor_documents_distributor_id_document_type_id_status_idx`(`distributor_id`, `document_type_id`, `status`),
    INDEX `distributor_documents_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `distributor_change_requests` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `field_group` VARCHAR(30) NOT NULL,
    `old_value` JSON NULL,
    `new_value` JSON NOT NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `reviewed_by` INTEGER UNSIGNED NULL,
    `reviewed_at` DATETIME(3) NULL,
    `remarks` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `distributor_change_requests_distributor_id_status_idx`(`distributor_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `retailers` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `client_ref` CHAR(36) NULL,
    `shop_name` VARCHAR(150) NOT NULL,
    `owner_name` VARCHAR(120) NULL,
    `mobile` VARCHAR(15) NOT NULL,
    `alt_mobile` VARCHAR(15) NULL,
    `address` VARCHAR(255) NULL,
    `locality` VARCHAR(100) NULL,
    `city` VARCHAR(80) NULL,
    `pincode` CHAR(6) NULL,
    `route_id` INTEGER UNSIGNED NOT NULL,
    `latitude` DECIMAL(9, 6) NULL,
    `longitude` DECIMAL(9, 6) NULL,
    `location_accuracy_m` DECIMAL(7, 2) NULL,
    `location_captured_at` DATETIME(3) NULL,
    `location_captured_by` INTEGER UNSIGNED NULL,
    `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
    `status_reason` VARCHAR(255) NULL,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `retailers_code_key`(`code`),
    UNIQUE INDEX `retailers_client_ref_key`(`client_ref`),
    INDEX `retailers_distributor_id_status_idx`(`distributor_id`, `status`),
    INDEX `retailers_distributor_id_route_id_idx`(`distributor_id`, `route_id`),
    INDEX `retailers_distributor_id_mobile_idx`(`distributor_id`, `mobile`),
    INDEX `retailers_updated_at_idx`(`updated_at`),
    FULLTEXT INDEX `retailers_shop_name_owner_name_idx`(`shop_name`, `owner_name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `retailer_reassignments` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `retailer_id` INTEGER UNSIGNED NOT NULL,
    `from_distributor_id` INTEGER UNSIGNED NOT NULL,
    `to_distributor_id` INTEGER UNSIGNED NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `changed_by` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `retailer_reassignments_retailer_id_idx`(`retailer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `orders` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `order_number` VARCHAR(20) NULL,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `route_id` INTEGER UNSIGNED NOT NULL,
    `delivery_cycle_id` INTEGER UNSIGNED NOT NULL,
    `delivery_date` DATE NOT NULL,
    `status` ENUM('DRAFT', 'SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED', 'CANCELLED', 'REJECTED') NOT NULL DEFAULT 'DRAFT',
    `slot_key` VARCHAR(60) NULL,
    `total_quantity` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `subtotal` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `tax_total` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `grand_total` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `price_list_version` INTEGER UNSIGNED NOT NULL,
    `source` ENUM('MOBILE', 'WEB', 'ADMIN') NOT NULL,
    `revision` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `submitted_at` DATETIME(3) NULL,
    `confirmed_at` DATETIME(3) NULL,
    `dispatched_at` DATETIME(3) NULL,
    `delivered_at` DATETIME(3) NULL,
    `cancelled_at` DATETIME(3) NULL,
    `cancel_reason` VARCHAR(255) NULL,
    `reject_reason` VARCHAR(255) NULL,
    `override_reason` VARCHAR(255) NULL,
    `accepted_at` DATETIME(3) NULL,
    `accepted_by` INTEGER UNSIGNED NULL,
    `accepted_by_staff` BOOLEAN NOT NULL DEFAULT false,
    `acceptance_reason` VARCHAR(255) NULL,
    `created_by` INTEGER UNSIGNED NULL,
    `updated_by` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `orders_order_number_key`(`order_number`),
    UNIQUE INDEX `orders_slot_key_key`(`slot_key`),
    INDEX `orders_distributor_id_delivery_date_delivery_cycle_id_idx`(`distributor_id`, `delivery_date`, `delivery_cycle_id`),
    INDEX `orders_status_delivery_date_delivery_cycle_id_idx`(`status`, `delivery_date`, `delivery_cycle_id`),
    INDEX `orders_route_id_delivery_date_delivery_cycle_id_status_idx`(`route_id`, `delivery_date`, `delivery_cycle_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `order_items` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER UNSIGNED NOT NULL,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `sku_snapshot` VARCHAR(40) NOT NULL,
    `name_en_snapshot` VARCHAR(150) NOT NULL,
    `name_hi_snapshot` VARCHAR(150) NULL,
    `pack_label_snapshot` VARCHAR(40) NOT NULL,
    `quantity` INTEGER UNSIGNED NOT NULL,
    `unit_price` DECIMAL(12, 2) NOT NULL,
    `tax_rate` DECIMAL(5, 2) NOT NULL DEFAULT 0,
    `line_total` DECIMAL(14, 2) NOT NULL,
    `product_price_id` INTEGER UNSIGNED NULL,
    `dispatched_quantity` INTEGER UNSIGNED NULL,
    `delivered_quantity` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `order_items_product_id_idx`(`product_id`),
    UNIQUE INDEX `order_items_order_id_product_id_key`(`order_id`, `product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `order_status_history` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER UNSIGNED NOT NULL,
    `from_status` ENUM('DRAFT', 'SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED', 'CANCELLED', 'REJECTED') NULL,
    `to_status` ENUM('DRAFT', 'SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED', 'CANCELLED', 'REJECTED') NOT NULL,
    `event` ENUM('CHANGED', 'ACCEPTED', 'DISPATCH_CHANGED', 'PAID_CONFIRMED') NULL,
    `revision` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `changed_by` INTEGER UNSIGNED NULL,
    `actor_name` VARCHAR(120) NULL,
    `actor_type` ENUM('USER', 'SYSTEM') NOT NULL DEFAULT 'USER',
    `reason` VARCHAR(255) NULL,
    `diff` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `order_status_history_order_id_created_at_idx`(`order_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `order_window_extensions` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `delivery_date` DATE NOT NULL,
    `delivery_cycle_id` INTEGER UNSIGNED NOT NULL,
    `until` DATETIME(3) NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `created_by` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revoked_at` DATETIME(3) NULL,
    `revoked_by` INTEGER UNSIGNED NULL,

    INDEX `order_window_extensions_distributor_id_delivery_date_deliver_idx`(`distributor_id`, `delivery_date`, `delivery_cycle_id`),
    INDEX `order_window_extensions_delivery_date_idx`(`delivery_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `document_counters` (
    `scope` VARCHAR(20) NOT NULL,
    `period` VARCHAR(8) NOT NULL,
    `last_value` INTEGER UNSIGNED NOT NULL DEFAULT 0,

    PRIMARY KEY (`scope`, `period`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `payments` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `order_id` INTEGER UNSIGNED NULL,
    `payment_date` DATE NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `mode` ENUM('CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE') NOT NULL,
    `reference` VARCHAR(60) NULL,
    `note` VARCHAR(255) NULL,
    `intent_id` CHAR(36) NULL,
    `recorded_by` INTEGER UNSIGNED NULL,
    `recorded_by_name` VARCHAR(120) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `payments_intent_id_key`(`intent_id`),
    INDEX `payments_distributor_id_payment_date_idx`(`distributor_id`, `payment_date`),
    INDEX `payments_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `payment_intents` (
    `id` CHAR(36) NOT NULL,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `order_id` INTEGER UNSIGNED NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `reference` VARCHAR(35) NOT NULL,
    `status` ENUM('PENDING', 'PAID', 'EXPIRED') NOT NULL DEFAULT 'PENDING',
    `expires_at` DATETIME(3) NOT NULL,
    `paid_at` DATETIME(3) NULL,
    `utr` VARCHAR(30) NULL,
    `payer_name` VARCHAR(120) NULL,
    `payer_vpa` VARCHAR(100) NULL,
    `payee_name` VARCHAR(120) NULL,
    `due_amount` DECIMAL(14, 2) NULL,
    `paid_for_order` DECIMAL(14, 2) NULL,
    `from_credit` DECIMAL(14, 2) NULL,
    `credit_used` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `requested_by` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `payment_intents_reference_key`(`reference`),
    INDEX `payment_intents_distributor_id_status_idx`(`distributor_id`, `status`),
    INDEX `payment_intents_order_id_idx`(`order_id`),
    INDEX `payment_intents_status_expires_at_idx`(`status`, `expires_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `credit_applications` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `order_id` INTEGER UNSIGNED NOT NULL,
    `applied_on` DATE NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `credit_applications_distributor_id_applied_on_idx`(`distributor_id`, `applied_on`),
    INDEX `credit_applications_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `grns` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `grn_number` VARCHAR(20) NOT NULL,
    `status` ENUM('DRAFT', 'POSTED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `stock_date` DATE NOT NULL,
    `received_at` DATETIME(3) NOT NULL,
    `supplier_name` VARCHAR(120) NOT NULL,
    `transporter_name` VARCHAR(120) NOT NULL,
    `vehicle_no` VARCHAR(20) NOT NULL,
    `empty_crates_sent` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `remarks` VARCHAR(500) NULL,
    `milk_crates` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `product_crates` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `net_crates` INTEGER NOT NULL DEFAULT 0,
    `returned_crates` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `created_by` INTEGER UNSIGNED NULL,
    `created_by_name` VARCHAR(120) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `posted_by` INTEGER UNSIGNED NULL,
    `posted_at` DATETIME(3) NULL,
    `cancelled_by` INTEGER UNSIGNED NULL,
    `cancelled_at` DATETIME(3) NULL,
    `cancel_reason` VARCHAR(255) NULL,

    UNIQUE INDEX `grns_grn_number_key`(`grn_number`),
    INDEX `grns_stock_date_status_idx`(`stock_date`, `status`),
    INDEX `grns_received_at_idx`(`received_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `grn_lines` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `grn_id` INTEGER UNSIGNED NOT NULL,
    `kind` ENUM('RECEIVED', 'RETURNED') NOT NULL,
    `product_id` INTEGER UNSIGNED NULL,
    `name` VARCHAR(150) NOT NULL,
    `crates` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `pieces` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `is_milk` BOOLEAN NOT NULL DEFAULT false,
    `total_pieces` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `reason` VARCHAR(150) NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,

    INDEX `grn_lines_grn_id_kind_sort_order_idx`(`grn_id`, `kind`, `sort_order`),
    INDEX `grn_lines_product_id_idx`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `stock_adjustments` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `stock_date` DATE NOT NULL,
    `product_id` INTEGER UNSIGNED NOT NULL,
    `pieces` INTEGER NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `created_by` INTEGER UNSIGNED NULL,
    `created_by_name` VARCHAR(120) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `stock_adjustments_stock_date_product_id_idx`(`stock_date`, `product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `crate_transactions` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `txn_number` VARCHAR(20) NOT NULL,
    `client_ref` CHAR(36) NULL,
    `distributor_id` INTEGER UNSIGNED NOT NULL,
    `retailer_id` INTEGER UNSIGNED NULL,
    `order_id` INTEGER UNSIGNED NULL,
    `txn_type` ENUM('RETAILER_ISSUE', 'RETAILER_RETURN', 'DAIRY_ISSUE', 'DAIRY_RETURN', 'ADJUSTMENT') NOT NULL,
    `adjustment_party` ENUM('RETAILER', 'DISTRIBUTOR') NULL,
    `txn_date` DATE NOT NULL,
    `status` ENUM('SUBMITTED', 'VERIFIED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'SUBMITTED',
    `notes` VARCHAR(500) NULL,
    `verified_by` INTEGER UNSIGNED NULL,
    `verified_at` DATETIME(3) NULL,
    `verification_remarks` VARCHAR(255) NULL,
    `created_by` INTEGER UNSIGNED NULL,
    `created_by_name` VARCHAR(120) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `crate_transactions_txn_number_key`(`txn_number`),
    UNIQUE INDEX `crate_transactions_client_ref_key`(`client_ref`),
    INDEX `crate_transactions_distributor_id_txn_date_idx`(`distributor_id`, `txn_date`),
    INDEX `crate_transactions_retailer_id_txn_date_idx`(`retailer_id`, `txn_date`),
    INDEX `crate_transactions_status_idx`(`status`),
    INDEX `crate_transactions_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `crate_transaction_items` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `crate_transaction_id` INTEGER UNSIGNED NOT NULL,
    `crate_type_id` INTEGER UNSIGNED NOT NULL,
    `quantity` INTEGER NOT NULL,
    `verified_quantity` INTEGER NULL,

    INDEX `crate_transaction_items_crate_type_id_idx`(`crate_type_id`),
    UNIQUE INDEX `crate_transaction_items_crate_transaction_id_crate_type_id_key`(`crate_transaction_id`, `crate_type_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `crate_balances` (
    `party_type` ENUM('RETAILER', 'DISTRIBUTOR') NOT NULL,
    `party_id` INTEGER UNSIGNED NOT NULL,
    `crate_type_id` INTEGER UNSIGNED NOT NULL,
    `balance` INTEGER NOT NULL DEFAULT 0,
    `last_txn_id` INTEGER UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `crate_balances_crate_type_id_idx`(`crate_type_id`),
    PRIMARY KEY (`party_type`, `party_id`, `crate_type_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `notifications` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER UNSIGNED NOT NULL,
    `type` VARCHAR(50) NOT NULL,
    `title_en` VARCHAR(150) NOT NULL,
    `title_hi` VARCHAR(150) NULL,
    `body_en` VARCHAR(1000) NOT NULL,
    `body_hi` VARCHAR(1000) NULL,
    `entity_type` VARCHAR(40) NULL,
    `entity_id` VARCHAR(40) NULL,
    `data` JSON NULL,
    `read_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notifications_user_id_read_at_created_at_idx`(`user_id`, `read_at`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `announcements` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `title_en` VARCHAR(120) NOT NULL,
    `title_hi` VARCHAR(120) NOT NULL,
    `body_en` VARCHAR(1000) NOT NULL,
    `body_hi` VARCHAR(1000) NOT NULL,
    `target_kind` ENUM('ALL', 'ROUTES', 'DISTRIBUTORS') NOT NULL,
    `target_ids` JSON NULL,
    `recipient_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `published_at` DATETIME(3) NULL,
    `created_by` INTEGER UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `announcements_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `audit_logs` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `actor_user_id` INTEGER UNSIGNED NULL,
    `actor_type` ENUM('USER', 'SYSTEM') NOT NULL DEFAULT 'USER',
    `actor_name` VARCHAR(120) NULL,
    `action` VARCHAR(60) NOT NULL,
    `entity_type` VARCHAR(40) NOT NULL,
    `entity_id` VARCHAR(40) NOT NULL,
    `before` JSON NULL,
    `after` JSON NULL,
    `ip` VARCHAR(45) NULL,
    `user_agent` VARCHAR(255) NULL,
    `request_id` VARCHAR(40) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_logs_entity_type_entity_id_idx`(`entity_type`, `entity_id`),
    INDEX `audit_logs_actor_user_id_created_at_idx`(`actor_user_id`, `created_at`),
    INDEX `audit_logs_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `idempotency_keys` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER UNSIGNED NOT NULL,
    `idem_key` CHAR(36) NOT NULL,
    `method` VARCHAR(8) NOT NULL,
    `path` VARCHAR(255) NOT NULL,
    `request_hash` CHAR(64) NOT NULL,
    `response_status` SMALLINT UNSIGNED NOT NULL,
    `response_body` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expires_at` DATETIME(3) NOT NULL,

    INDEX `idempotency_keys_expires_at_idx`(`expires_at`),
    UNIQUE INDEX `idempotency_keys_user_id_idem_key_key`(`user_id`, `idem_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `outbox_events` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `event_type` VARCHAR(60) NOT NULL,
    `aggregate_type` VARCHAR(40) NOT NULL,
    `aggregate_id` VARCHAR(40) NOT NULL,
    `payload` JSON NOT NULL,
    `status` ENUM('PENDING', 'PROCESSED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `attempts` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    `last_error` VARCHAR(500) NULL,
    `available_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `outbox_events_status_available_at_idx`(`status`, `available_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `export_jobs` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `requested_by` INTEGER UNSIGNED NOT NULL,
    `report_code` VARCHAR(40) NOT NULL,
    `format` ENUM('XLSX', 'PDF') NOT NULL,
    `params` JSON NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'DONE', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `storage_key` VARCHAR(255) NULL,
    `row_count` INTEGER UNSIGNED NULL,
    `error` VARCHAR(500) NULL,
    `expires_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `export_jobs_requested_by_created_at_idx`(`requested_by`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- AddForeignKey
ALTER TABLE `users` ADD CONSTRAINT `users_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_permission_id_fkey` FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_route_scopes` ADD CONSTRAINT `user_route_scopes_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_route_scopes` ADD CONSTRAINT `user_route_scopes_route_id_fkey` FOREIGN KEY (`route_id`) REFERENCES `routes`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_devices` ADD CONSTRAINT `user_devices_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `refresh_tokens` ADD CONSTRAINT `refresh_tokens_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `refresh_tokens` ADD CONSTRAINT `refresh_tokens_device_id_fkey` FOREIGN KEY (`device_id`) REFERENCES `user_devices`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `non_delivery_dates` ADD CONSTRAINT `non_delivery_dates_delivery_cycle_id_fkey` FOREIGN KEY (`delivery_cycle_id`) REFERENCES `delivery_cycles`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `non_delivery_dates` ADD CONSTRAINT `non_delivery_dates_route_id_fkey` FOREIGN KEY (`route_id`) REFERENCES `routes`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `app_settings` ADD CONSTRAINT `app_settings_updated_by_fkey` FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `products` ADD CONSTRAINT `products_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `product_categories`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `products` ADD CONSTRAINT `products_uom_id_fkey` FOREIGN KEY (`uom_id`) REFERENCES `units_of_measure`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `products` ADD CONSTRAINT `products_crate_type_id_fkey` FOREIGN KEY (`crate_type_id`) REFERENCES `crate_types`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_images` ADD CONSTRAINT `product_images_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_prices` ADD CONSTRAINT `product_prices_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_prices` ADD CONSTRAINT `product_prices_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `price_list_versions` ADD CONSTRAINT `price_list_versions_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributors` ADD CONSTRAINT `distributors_primary_route_id_fkey` FOREIGN KEY (`primary_route_id`) REFERENCES `routes`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributors` ADD CONSTRAINT `distributors_approved_by_fkey` FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_routes` ADD CONSTRAINT `distributor_routes_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_routes` ADD CONSTRAINT `distributor_routes_route_id_fkey` FOREIGN KEY (`route_id`) REFERENCES `routes`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_routes` ADD CONSTRAINT `distributor_routes_assigned_by_fkey` FOREIGN KEY (`assigned_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_bank_accounts` ADD CONSTRAINT `distributor_bank_accounts_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_bank_accounts` ADD CONSTRAINT `distributor_bank_accounts_verified_by_fkey` FOREIGN KEY (`verified_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_documents` ADD CONSTRAINT `distributor_documents_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_documents` ADD CONSTRAINT `distributor_documents_document_type_id_fkey` FOREIGN KEY (`document_type_id`) REFERENCES `document_types`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_documents` ADD CONSTRAINT `distributor_documents_verified_by_fkey` FOREIGN KEY (`verified_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_documents` ADD CONSTRAINT `distributor_documents_uploaded_by_fkey` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_change_requests` ADD CONSTRAINT `distributor_change_requests_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `distributor_change_requests` ADD CONSTRAINT `distributor_change_requests_reviewed_by_fkey` FOREIGN KEY (`reviewed_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `retailers` ADD CONSTRAINT `retailers_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `retailers` ADD CONSTRAINT `retailers_route_id_fkey` FOREIGN KEY (`route_id`) REFERENCES `routes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `retailers` ADD CONSTRAINT `retailers_location_captured_by_fkey` FOREIGN KEY (`location_captured_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `retailer_reassignments` ADD CONSTRAINT `retailer_reassignments_retailer_id_fkey` FOREIGN KEY (`retailer_id`) REFERENCES `retailers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `retailer_reassignments` ADD CONSTRAINT `retailer_reassignments_from_distributor_id_fkey` FOREIGN KEY (`from_distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `retailer_reassignments` ADD CONSTRAINT `retailer_reassignments_to_distributor_id_fkey` FOREIGN KEY (`to_distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `retailer_reassignments` ADD CONSTRAINT `retailer_reassignments_changed_by_fkey` FOREIGN KEY (`changed_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_route_id_fkey` FOREIGN KEY (`route_id`) REFERENCES `routes`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_delivery_cycle_id_fkey` FOREIGN KEY (`delivery_cycle_id`) REFERENCES `delivery_cycles`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_accepted_by_fkey` FOREIGN KEY (`accepted_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_updated_by_fkey` FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_product_price_id_fkey` FOREIGN KEY (`product_price_id`) REFERENCES `product_prices`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_status_history` ADD CONSTRAINT `order_status_history_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_status_history` ADD CONSTRAINT `order_status_history_changed_by_fkey` FOREIGN KEY (`changed_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_window_extensions` ADD CONSTRAINT `order_window_extensions_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_window_extensions` ADD CONSTRAINT `order_window_extensions_delivery_cycle_id_fkey` FOREIGN KEY (`delivery_cycle_id`) REFERENCES `delivery_cycles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_window_extensions` ADD CONSTRAINT `order_window_extensions_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_window_extensions` ADD CONSTRAINT `order_window_extensions_revoked_by_fkey` FOREIGN KEY (`revoked_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_intent_id_fkey` FOREIGN KEY (`intent_id`) REFERENCES `payment_intents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_recorded_by_fkey` FOREIGN KEY (`recorded_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_intents` ADD CONSTRAINT `payment_intents_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_intents` ADD CONSTRAINT `payment_intents_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_intents` ADD CONSTRAINT `payment_intents_requested_by_fkey` FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `credit_applications` ADD CONSTRAINT `credit_applications_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `credit_applications` ADD CONSTRAINT `credit_applications_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `grns` ADD CONSTRAINT `grns_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `grns` ADD CONSTRAINT `grns_posted_by_fkey` FOREIGN KEY (`posted_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `grns` ADD CONSTRAINT `grns_cancelled_by_fkey` FOREIGN KEY (`cancelled_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `grn_lines` ADD CONSTRAINT `grn_lines_grn_id_fkey` FOREIGN KEY (`grn_id`) REFERENCES `grns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `grn_lines` ADD CONSTRAINT `grn_lines_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_adjustments` ADD CONSTRAINT `stock_adjustments_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stock_adjustments` ADD CONSTRAINT `stock_adjustments_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crate_transactions` ADD CONSTRAINT `crate_transactions_distributor_id_fkey` FOREIGN KEY (`distributor_id`) REFERENCES `distributors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crate_transactions` ADD CONSTRAINT `crate_transactions_retailer_id_fkey` FOREIGN KEY (`retailer_id`) REFERENCES `retailers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crate_transactions` ADD CONSTRAINT `crate_transactions_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crate_transactions` ADD CONSTRAINT `crate_transactions_verified_by_fkey` FOREIGN KEY (`verified_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crate_transactions` ADD CONSTRAINT `crate_transactions_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crate_transaction_items` ADD CONSTRAINT `crate_transaction_items_crate_transaction_id_fkey` FOREIGN KEY (`crate_transaction_id`) REFERENCES `crate_transactions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crate_transaction_items` ADD CONSTRAINT `crate_transaction_items_crate_type_id_fkey` FOREIGN KEY (`crate_type_id`) REFERENCES `crate_types`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crate_balances` ADD CONSTRAINT `crate_balances_crate_type_id_fkey` FOREIGN KEY (`crate_type_id`) REFERENCES `crate_types`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `announcements` ADD CONSTRAINT `announcements_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_actor_user_id_fkey` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `idempotency_keys` ADD CONSTRAINT `idempotency_keys_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `export_jobs` ADD CONSTRAINT `export_jobs_requested_by_fkey` FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written (DATABASE_DESIGN.md §6): what Prisma does not model.
-- Tables use utf8mb4_0900_ai_ci (above) for Devanagari and accent-insensitive
-- search; Prisma would otherwise create them with utf8mb4_unicode_ci.
-- ---------------------------------------------------------------------------

-- FR-ORD-08 / D-03: one live order per distributor, delivery date, cycle and
-- route. slot_key is filled by MySQL while the order occupies the slot and is
-- NULL for drafts, cancellations and rejections; the unique index on it
-- (orders_slot_key_key) then refuses a second live order. The application
-- never writes this column.
ALTER TABLE `orders`
  MODIFY `slot_key` VARCHAR(60) GENERATED ALWAYS AS (
    CASE WHEN `status` IN ('SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED')
      THEN CONCAT(`distributor_id`, '|', `delivery_date`, '|', `delivery_cycle_id`, '|', `route_id`)
    END
  ) STORED NULL;

-- Rules the database enforces as well as the services.
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_quantity_positive` CHECK (`quantity` > 0);
ALTER TABLE `payments` ADD CONSTRAINT `payments_amount_positive` CHECK (`amount` > 0);
ALTER TABLE `credit_applications` ADD CONSTRAINT `credit_applications_amount_positive` CHECK (`amount` > 0);
ALTER TABLE `payment_intents` ADD CONSTRAINT `payment_intents_amount_positive` CHECK (`amount` > 0);
ALTER TABLE `stock_adjustments` ADD CONSTRAINT `stock_adjustments_pieces_nonzero` CHECK (`pieces` <> 0);
ALTER TABLE `delivery_cycles` ADD CONSTRAINT `delivery_cycles_cutoff_time_format` CHECK (`cutoff_time` REGEXP '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- The audit log is append-only. Its triggers need administrator rights while
-- MySQL binary logging is on, so they are not part of this migration: an
-- administrator runs prisma/sql/audit-append-only.sql once per database.
