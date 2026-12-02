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

-- Prove the production RPC stores sounding delta as stock and Flow Meter variance separately.
SELECT set_config('test.uid','11111111-1111-4111-8111-111111111111',false);

DO $test$
DECLARE
  v_payload jsonb := jsonb_build_object(
    'operation_mode','LIVE','tanggal','2026-12-01','jam','10:00:00','shift',1,
    'jenis','RECEIPT','destination_storage','MT01','operator','TEST GL',
    'transporter','PT TEST','document_reference','NEW-DO-01',
    'calculation_method','RECEIPT_FLOWMETER_DO',
    'arrival_at','2026-12-01T10:00:00+07:00',
    'meter_start_liter',1000,'meter_end_liter',10800,
    'destination_height_before_cm',100,'destination_liter_before',1000,
    'destination_height_after_cm',120,'destination_liter_after',10750,
    'do_qty_liter',10000,'do_final',true,'tera_version','fixture-v1'
  );
  v_request_id uuid := '11111111-1111-4111-8111-111111111111';
  v_response jsonb;
  v_id bigint;
  v_qty numeric;
  v_destination numeric;
  v_flow numeric;
  v_variance numeric;
  v_count integer;
BEGIN
  v_response := public.save_stock_receipt_do_safe(v_request_id,v_payload,'2026-12-01T03:00:00Z');
  IF v_response->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Valid sounding-based receipt RPC failed: %',v_response;
  END IF;
  v_id := (v_response#>>'{data,movement_id}')::bigint;
  SELECT qty,destination_measured_qty,transporter_measured_qty,measurement_loss_qty
    INTO v_qty,v_destination,v_flow,v_variance
  FROM public.stock_movements WHERE id=v_id;
  IF v_qty IS DISTINCT FROM 9750::numeric
     OR v_destination IS DISTINCT FROM 9750::numeric
     OR v_flow IS DISTINCT FROM 9800::numeric
     OR v_variance IS DISTINCT FROM 50::numeric THEN
    RAISE EXCEPTION 'Expected stock=9750, flow=9800, variance=50; got stock %, destination %, flow %, variance %',
      v_qty,v_destination,v_flow,v_variance;
  END IF;
  v_response := public.save_stock_receipt_do_safe(v_request_id,v_payload,'2026-12-01T03:00:00Z');
  IF v_response->>'ok' IS DISTINCT FROM 'true'
     OR v_response->>'replayed' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Same request retry was not idempotent: %',v_response;
  END IF;
  SELECT count(*) INTO v_count FROM public.stock_movements
  WHERE document_reference='NEW-DO-01' AND transporter='PT TEST';
  IF v_count<>1 THEN
    RAISE EXCEPTION 'Idempotent retry inserted % receipt rows instead of 1',v_count;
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
      '2026-12-02',1,'RECEIPT','MT01',800,'PT DKA','DKA  TEST 001',
      'RECEIPT_FLOWMETER_DO',0,1000,1000,100,900,800,200,10000,false
    );
  EXCEPTION WHEN raise_exception THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'Exact duplicate physical unload should be rejected even with a new request ID';
  END IF;
END;
$test$;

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

-- Reopening a final unload must ignore the row being updated, but still retain
-- the original movement quantity and physical measurements.
DO $test$
DECLARE
  v_count integer;
  v_qty numeric;
  v_final boolean;
BEGIN
  UPDATE public.stock_movements
  SET do_final=false
  WHERE transporter='PT DKA'
    AND document_reference='DKA  TEST 001'
    AND do_final=true;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count<>1 THEN
    RAISE EXCEPTION 'Expected one final DO row to reopen, updated % rows',v_count;
  END IF;
  SELECT qty,do_final INTO v_qty,v_final
  FROM public.stock_movements
  WHERE transporter='PT DKA' AND document_reference='DKA  TEST 001';
  IF v_qty IS DISTINCT FROM 800::numeric OR v_final IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Reopen DO must only change final status, got qty %, final %',v_qty,v_final;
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
