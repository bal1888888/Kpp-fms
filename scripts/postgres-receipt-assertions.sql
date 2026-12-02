-- Assertions run after the proposed migration has been applied.
DO $test$
DECLARE
  v_qty numeric;
  v_failed boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='stock_receipt_do_qty_valid'
      AND conrelid='public.stock_movements'::regclass
      AND NOT convalidated
  ) THEN
    RAISE EXCEPTION 'Expected stock_receipt_do_qty_valid to remain NOT VALID';
  END IF;

  SELECT private.kpp_stock_system_qty('2026-12-01',1,'MT01') INTO v_qty;
  IF v_qty IS DISTINCT FROM 1050::numeric THEN
    RAISE EXCEPTION 'Legacy DO stock helper expected 1050 L from raw sounding delta, got %',v_qty;
  END IF;

  SELECT private.kpp_stock_system_qty('2026-12-01',1,'MT02') INTO v_qty;
  IF v_qty IS NOT NULL THEN
    RAISE EXCEPTION 'Incomplete legacy DO sounding must return NULL, got %',v_qty;
  END IF;
  -- Exercise PL/pgSQL compilation of the receipt RPC without authorizing a write.
  IF (public.save_stock_receipt_do_safe(
        '00000000-0000-0000-0000-000000000001'::uuid,
        '{}'::jsonb,
        now()
      )->>'code') IS DISTINCT FROM '42501' THEN
    RAISE EXCEPTION 'Receipt RPC should compile and reject the unauthenticated fixture caller';
  END IF;
END;
$test$;

-- Attach the replaced guard function as production does, then exercise DO grouping.
CREATE TRIGGER test_receipt_do_guard
BEFORE INSERT OR UPDATE ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION private.kpp_guard_receipt_do_group();

INSERT INTO public.stock_movements(
  tanggal,shift,jenis,destination_storage,qty,transporter,document_reference,
  calculation_method,meter_start_liter,meter_end_liter,transporter_measured_qty,
  destination_liter_before,destination_liter_after,destination_measured_qty,
  measurement_loss_qty,do_qty_liter,do_final
) VALUES (
  '2026-12-02',1,'RECEIPT','MT01',800,'PT. DKA','DKA TEST 001',
  'RECEIPT_FLOWMETER_DO',0,1000,1000,100,900,800,200,10000,false
);

INSERT INTO public.stock_movements(
  tanggal,shift,jenis,destination_storage,qty,transporter,document_reference,
  calculation_method,meter_start_liter,meter_end_liter,transporter_measured_qty,
  destination_liter_before,destination_liter_after,destination_measured_qty,
  measurement_loss_qty,do_qty_liter,do_final
) VALUES (
  '2026-12-02',1,'RECEIPT','MT01',800,'PT DKA','DKA  TEST 001',
  'RECEIPT_FLOWMETER_DO',1000,2000,1000,900,1700,800,200,10000,true
);

DO $test$
DECLARE
  v_failed boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.stock_movements(
      tanggal,shift,jenis,destination_storage,qty,transporter,document_reference,
      calculation_method,meter_start_liter,meter_end_liter,transporter_measured_qty,
      destination_liter_before,destination_liter_after,destination_measured_qty,
      measurement_loss_qty,do_qty_liter,do_final
    ) VALUES (
      '2026-12-02',1,'RECEIPT','MT01',800,'PT DKA','DKA TEST 001',
      'RECEIPT_FLOWMETER_DO',2000,3000,1000,1700,2500,800,200,10000,false
    );
  EXCEPTION WHEN raise_exception THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'A further dump after do_final=true should be rejected';
  END IF;
END;
$test$;

-- Disable only the test trigger to prove the NOT VALID check still enforces new rows.
ALTER TABLE public.stock_movements DISABLE TRIGGER test_receipt_do_guard;
DO $test$
DECLARE
  v_failed boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.stock_movements(
      tanggal,shift,jenis,destination_storage,qty,transporter,document_reference,
      calculation_method,meter_start_liter,meter_end_liter,transporter_measured_qty,
      destination_liter_before,destination_liter_after,destination_measured_qty,
      measurement_loss_qty,do_qty_liter,do_final
    ) VALUES (
      '2026-12-02',1,'RECEIPT','MT01',799,'PT. TEST','BAD-DO-001',
      'RECEIPT_FLOWMETER_DO',0,1000,1000,100,900,800,200,10000,false
    );
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'New invalid DO receipt should fail the NOT VALID check constraint';
  END IF;
END;
$test$;
ALTER TABLE public.stock_movements ENABLE TRIGGER test_receipt_do_guard;

SELECT 'PostgreSQL receipt integration assertions passed' AS result;
