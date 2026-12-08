-- =============================================================================
-- Rollback: 013_invoice_seq_and_tool_approval_alignment.down.sql
-- Non-destructive rollback of 013_invoice_seq_and_tool_approval_alignment.sql
-- =============================================================================

BEGIN;

UPDATE public.tools
SET requires_approval = FALSE
WHERE tool_id = 'build_invoice';

CREATE OR REPLACE FUNCTION public.next_invoice_number()
RETURNS TEXT AS $$
DECLARE
  yr TEXT := to_char(CURRENT_DATE, 'YYYY');
  cnt INTEGER;
BEGIN
  SELECT COUNT(*) + 1 INTO cnt FROM public.invoices WHERE invoice_number LIKE 'YG-' || yr || '-%';
  RETURN 'YG-' || yr || '-' || lpad(cnt::TEXT, 3, '0');
END;
$$ LANGUAGE plpgsql;

DELETE FROM public._schema_migrations WHERE version = '013';

COMMIT;
