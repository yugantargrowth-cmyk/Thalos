-- Rollback for 016_bi_targets_and_revenue_types.sql
BEGIN;

ALTER TABLE leads DROP COLUMN IF EXISTS lost_reason;
ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_billing_type_valid;
ALTER TABLE clients DROP COLUMN IF EXISTS billing_type;
DELETE FROM public._schema_migrations WHERE version = '016';

COMMIT;
