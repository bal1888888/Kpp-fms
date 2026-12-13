-- The live receipt UI uses RECEIPT_FLOWMETER_DO. Accept that method in
-- the generic movement RPC so the audited DO-group receipt path is reachable.
DO $$
DECLARE d text; old text; new text;
BEGIN
 SELECT pg_get_functiondef('public.save_stock_movement_safe(uuid,jsonb,timestamptz)'::regprocedure) INTO d;
 old := 'if v_transporter is null or v_method <> ''RECEIPT_FLOWMETER_VS_DESTINATION_TERA''';
 new := 'if v_transporter is null or v_method not in (''RECEIPT_FLOWMETER_VS_DESTINATION_TERA'',''RECEIPT_FLOWMETER_DO'')';
 IF strpos(d,old)>0 THEN d:=replace(d,old,new);
 ELSIF strpos(d,new)=0 THEN RAISE EXCEPTION 'Generic receipt method guard not found'; END IF;
 EXECUTE d;
END $$;
