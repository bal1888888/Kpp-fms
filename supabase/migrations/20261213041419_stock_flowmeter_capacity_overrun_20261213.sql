-- KPP-FMS stock quantity policy
-- Receipt and transfer stock quantities follow flow meter deltas.
-- Sounding deltas are retained as audit/comparison fields only.
-- Nominal capacity is a warning threshold, never a posting limit.

DO $migration$
DECLARE
  d text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_get_functiondef('public.save_stock_receipt_do_safe(uuid,jsonb,timestamptz)'::regprocedure) INTO d;
  v_old := '    -- Flow meter is an audit/comparison measurement only. Physical MT sounding' || E'\n' ||
           '    -- determines the quantity added to stock; DO is the supply-loss benchmark.' || E'\n' ||
           '    v_transporter_qty:=round(v_meter_end-v_meter_start,1);' || E'\n' ||
           '    v_destination_qty:=round(v_destination_liter_after-v_destination_liter_before,1);' || E'\n' ||
           '    v_loss:=round(v_transporter_qty-v_destination_qty,1);';
  v_new := '    -- Flow meter is the sole book-quantity basis; sounding is physical audit only.' || E'\n' ||
           '    v_transporter_qty:=round(v_meter_end-v_meter_start,1);' || E'\n' ||
           '    v_loss:=round(v_transporter_qty-round(v_destination_liter_after-v_destination_liter_before,1),1);' || E'\n' ||
           '    v_destination_qty:=v_transporter_qty;';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,v_new)=0 THEN RAISE EXCEPTION 'Receipt flow-meter formula mismatch'; END IF;
  v_old := '      if v_current_qty+v_destination_qty > coalesce((select s.nominal_capacity_liter from public.storage_master s where s.code=v_destination),999999999) then' || E'\n' ||
           '        raise exception ''Penerimaan membuat stock tujuan % melebihi kapasitas. Stock sekarang: %, penerimaan: %.'',v_destination,v_current_qty,v_destination_qty;' || E'\n' ||
           '      end if;' || E'\n';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,''); END IF;
  v_old := '      null,v_destination_qty,v_loss,v_tera_version,v_do_qty,v_do_final';
  v_new := '      null,round(v_destination_liter_after-v_destination_liter_before,1),v_loss,v_tera_version,v_do_qty,v_do_final';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,v_new)=0 THEN RAISE EXCEPTION 'Receipt sounding audit field mismatch'; END IF;
  EXECUTE d;

  SELECT pg_get_functiondef('public.save_stock_movement_safe(uuid,jsonb,timestamptz)'::regprocedure) INTO d;
  -- Legacy receipt route: post flow meter; retain sounding as audit.
  v_old := '    v_transporter_qty:=round(v_meter_end-v_meter_start,1);' || E'\n' ||
           '    v_destination_qty:=round(v_destination_liter_after-v_destination_liter_before,1);' || E'\n' ||
           '    v_loss:=round(v_transporter_qty-v_destination_qty,1);';
  v_new := '    v_transporter_qty:=round(v_meter_end-v_meter_start,1);' || E'\n' ||
           '    v_loss:=round(v_transporter_qty-round(v_destination_liter_after-v_destination_liter_before,1),1);' || E'\n' ||
           '    v_destination_qty:=v_transporter_qty;';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,v_new)=0 THEN RAISE EXCEPTION 'Generic receipt flow-meter formula mismatch'; END IF;
  v_old := '    if v_mode=''LIVE'' and v_destination_qty > coalesce((select s.nominal_capacity_liter from public.storage_master s where s.code=v_destination), 999999999) then' || E'\n' ||
           '      raise exception ''Stock tujuan % melebihi kapasitas pada mode LIVE.'', v_destination;' || E'\n' ||
           '    end if;' || E'\n';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,''); END IF;
  v_old := '      null,v_destination_qty,v_loss,v_tera_version';
  v_new := '      null,round(v_destination_liter_after-v_destination_liter_before,1),v_loss,v_tera_version';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,v_new)=0 THEN RAISE EXCEPTION 'Generic receipt audit field mismatch'; END IF;

  -- Sounding is a comparator, so its direction cannot block a measured receipt.
  v_old := '       or v_meter_end<=v_meter_start or v_destination_height_after<=v_destination_height_before' || E'\n' ||
           '       or v_destination_liter_after<=v_destination_liter_before then';
  v_new := '       or v_meter_end<=v_meter_start then';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,'v_destination_height_after<=v_destination_height_before')>0 THEN
    RAISE EXCEPTION 'Generic receipt still blocks sounding direction';
  END IF;

  -- Transfer book qty is flow meter; measured audit columns keep actual sounding deltas.
  v_old := '       or v_meter_end<=v_meter_start' || E'\n' ||
           '       or v_source_height_after>=v_source_height_before or v_source_liter_after>=v_source_liter_before' || E'\n' ||
           '       or v_destination_height_after<=v_destination_height_before or v_destination_liter_after<=v_destination_liter_before then';
  v_new := '       or v_meter_end<=v_meter_start then';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,'v_source_height_after>=v_source_height_before')>0 OR strpos(d,'v_destination_height_after<=v_destination_height_before')>0 THEN
    RAISE EXCEPTION 'Transfer still blocks sounding direction';
  END IF;
  v_old := '      v_transporter_qty,v_transporter_qty,v_loss,v_tera_version';
  v_new := '      round(v_source_liter_before-v_source_liter_after,1),round(v_destination_liter_after-v_destination_liter_before,1),v_loss,v_tera_version';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,v_new)=0 THEN RAISE EXCEPTION 'Transfer sounding audit fields mismatch'; END IF;
  EXECUTE d;

  SELECT pg_get_functiondef('private.kpp_guard_receipt_do_group()'::regprocedure) INTO d;
  d:=replace(d,'     OR new.destination_liter_after <= new.destination_liter_before' || E'\n','');
  v_old := '     OR new.qty IS DISTINCT FROM new.destination_measured_qty';
  v_new := '     OR new.qty IS DISTINCT FROM new.transporter_measured_qty';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,v_new)=0 THEN RAISE EXCEPTION 'Receipt guard qty must equal flow meter'; END IF;
  d:=replace(d,
    'Qty stock wajib mengikuti kenaikan sounding MT. Flow Meter hanya pembanding; Receiving Variance = Flow Meter - sounding.',
    'Qty stock wajib mengikuti delta Flow Meter. Sounding MT hanya pembanding; Receiving Variance = Flow Meter - sounding.');
  EXECUTE d;

  SELECT pg_get_functiondef('private.kpp_stock_system_qty(date,integer,text)'::regprocedure) INTO d;
  v_old := '  IF EXISTS (' || E'\n' ||
           '    SELECT 1 FROM public.stock_movements m' || E'\n' ||
           '    WHERE m.tanggal=p_tanggal AND m.shift=p_shift' || E'\n' ||
           '      AND m.jenis=''RECEIPT''' || E'\n' ||
           '      AND upper(trim(coalesce(m.destination_storage,'''')))=v_storage' || E'\n' ||
           '      AND m.calculation_method=''RECEIPT_FLOWMETER_DO''' || E'\n' ||
           '      AND (' || E'\n' ||
           '        m.destination_liter_before IS NULL' || E'\n' ||
           '        OR m.destination_liter_after IS NULL' || E'\n' ||
           '        OR m.destination_liter_before IN (''NaN''::numeric,''Infinity''::numeric,''-Infinity''::numeric)' || E'\n' ||
           '        OR m.destination_liter_after IN (''NaN''::numeric,''Infinity''::numeric,''-Infinity''::numeric)' || E'\n' ||
           '        OR m.destination_liter_after<=m.destination_liter_before' || E'\n' ||
           '      )' || E'\n' ||
           '  ) THEN' || E'\n' ||
           '    RETURN NULL;' || E'\n' ||
           '  END IF;' || E'\n' || E'\n';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,''); END IF;
  v_old := '      THEN CASE' || E'\n' ||
           '        WHEN m.calculation_method=''RECEIPT_FLOWMETER_DO''' || E'\n' ||
           '        THEN round(m.destination_liter_after-m.destination_liter_before,1)' || E'\n' ||
           '        ELSE coalesce(m.destination_measured_qty,m.qty,0)' || E'\n' ||
           '      END';
  v_new := '      THEN coalesce(m.qty,0)';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,v_new)=0 THEN RAISE EXCEPTION 'Receipt stock balance must sum qty'; END IF;
  v_old := 'THEN coalesce(m.destination_measured_qty,m.qty,0) ELSE 0 END';
  v_new := 'THEN coalesce(m.qty,0) ELSE 0 END';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,v_new)=0 THEN RAISE EXCEPTION 'Transfer-in stock balance must sum qty'; END IF;
  v_old := 'THEN coalesce(m.source_measured_qty,m.qty,0) ELSE 0 END';
  v_new := 'THEN coalesce(m.qty,0) ELSE 0 END';
  IF strpos(d,v_old)>0 THEN d:=replace(d,v_old,v_new);
  ELSIF strpos(d,v_new)=0 THEN RAISE EXCEPTION 'Transfer-out stock balance must sum qty'; END IF;
  EXECUTE d;

  SELECT pg_get_functiondef('public.kpp_guard_measured_stock_movement()'::regprocedure) INTO d;
  v_old := '''TRANSFER_SOURCE_AND_DESTINATION_TERA''';
  v_new := '''TRANSFER_SOURCE_AND_DESTINATION_TERA'',' || E'\n    ''TRANSFER_FLOWMETER_WITH_SOUNDING_AUDIT''';
  IF strpos(d,v_new)=0 THEN
    IF strpos(d,v_old)=0 THEN RAISE EXCEPTION 'Measured transfer role guard marker missing'; END IF;
    d:=replace(d,v_old,v_new);
  END IF;
  EXECUTE d;
END
$migration$;
