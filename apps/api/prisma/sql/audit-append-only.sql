-- The audit log is append-only (DATABASE_DESIGN.md §3.7): nothing may change
-- or remove an entry, not even the application.
--
-- Run once per database by an administrator, after the first migration:
--   mysql -u root -p dms < apps/api/prisma/sql/audit-append-only.sql
-- (Creating a trigger needs administrator rights while binary logging is on,
-- which the application's own user `dms` does not have.)

DROP TRIGGER IF EXISTS `audit_logs_no_update`;
DROP TRIGGER IF EXISTS `audit_logs_no_delete`;

CREATE TRIGGER `audit_logs_no_update` BEFORE UPDATE ON `audit_logs`
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is append-only';

CREATE TRIGGER `audit_logs_no_delete` BEFORE DELETE ON `audit_logs`
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is append-only';
