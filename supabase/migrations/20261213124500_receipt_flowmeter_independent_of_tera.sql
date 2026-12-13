-- Receipt sounding can remain physically recorded even when the height is
-- outside the calibrated tera curve. Flow-meter delta remains the stock qty.
DO $$
DECLARE d text; old text; new text;
BEGIN
  SELECT pg_get_functiondef('public.save_stock_receipt_do_safe(uuid,jsonb,timestamptz)'::regprocedure) INTO d;
  old := '       or v_destination_height_before is null or v_destination_height_after is null' || E'\n' ||
         '       or v_destination_liter_before is null or v_destination_liter_after is null then';
  new := '       or v_destination_height_before is null or v_destination_height_after is null then';
  IF strpos(d,old)>0 THEN d:=replace(d,old,new);
  ELSIF strpos(d,'or v_destination_liter_before is null or v_destination_liter_after is null then')>0 THEN RAISE EXCEPTION 'Receipt RPC validation pattern mismatch'; END IF;
  EXECUTE d;

  SELECT pg_get_functiondef('public.save_stock_movement_safe(uuid,jsonb,timestamptz)'::regprocedure) INTO d;
  IF strpos(d,old)>0 THEN d:=replace(d,old,new);
  ELSIF strpos(d,'or v_destination_liter_before is null or v_destination_liter_after is null then')>0 THEN RAISE EXCEPTION 'Movement RPC validation pattern mismatch'; END IF;
  EXECUTE d;

  SELECT pg_get_functiondef('private.kpp_guard_receipt_do_group()'::regprocedure) INTO d;
  old := '     OR new.destination_liter_before IS NULL' || E'\n' ||
         '     OR new.destination_liter_after IS NULL' || E'\n' ||
         '     OR new.transporter_measured_qty IS NULL' || E'\n' ||
         '     OR new.destination_measured_qty IS NULL' || E'\n' ||
         '     OR new.measurement_loss_qty IS NULL' || E'\n' ||
         '     OR new.meter_end_liter <= new.meter_start_liter' || E'\n' ||
         '     OR new.transporter_measured_qty IS DISTINCT FROM round(new.meter_end_liter - new.meter_start_liter, 1)' || E'\n' ||
         '     OR new.destination_measured_qty IS DISTINCT FROM round(new.destination_liter_after - new.destination_liter_before, 1)' || E'\n' ||
         '     OR new.qty IS DISTINCT FROM new.transporter_measured_qty' || E'\n' ||
         '     OR new.measurement_loss_qty IS DISTINCT FROM round(new.transporter_measured_qty - new.destination_measured_qty, 1) THEN';
  new := '     OR new.transporter_measured_qty IS NULL' || E'\n' ||
         '     OR new.meter_end_liter <= new.meter_start_liter' || E'\n' ||
         '     OR new.transporter_measured_qty IS DISTINCT FROM round(new.meter_end_liter - new.meter_start_liter, 1)' || E'\n' ||
         '     OR new.qty IS DISTINCT FROM new.transporter_measured_qty' || E'\n' ||
         '     OR ((new.destination_liter_before IS NULL OR new.destination_liter_after IS NULL)' || E'\n' ||
         '         AND (new.destination_measured_qty IS NOT NULL OR new.measurement_loss_qty IS NOT NULL))' || E'\n' ||
         '     OR (new.destination_liter_before IS NOT NULL AND new.destination_liter_after IS NOT NULL' || E'\n' ||
         '         AND (new.destination_measured_qty IS DISTINCT FROM round(new.destination_liter_after - new.destination_liter_before, 1)' || E'\n' ||
         '              OR new.measurement_loss_qty IS DISTINCT FROM round(new.transporter_measured_qty - new.destination_measured_qty, 1))) THEN';
  IF strpos(d,old)>0 THEN d:=replace(d,old,new);
  ELSIF strpos(d,new)=0 THEN RAISE EXCEPTION 'Receipt audit trigger pattern mismatch'; END IF;
  EXECUTE d;
END $$;
