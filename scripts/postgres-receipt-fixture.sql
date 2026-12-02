-- Disposable PostgreSQL fixture for the receipt/sounding migration.
-- This schema contains only the objects touched by the migration's SQL paths.
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid LANGUAGE sql STABLE AS $uid$
  SELECT nullif(current_setting('test.uid', true), '')::uuid
$uid$;

CREATE OR REPLACE FUNCTION public.current_staff_role()
RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'admin'::text $$;

CREATE TABLE public.stock_opening (
  tanggal date NOT NULL,
  shift integer NOT NULL,
  storage text NOT NULL,
  qty numeric
);

CREATE TABLE public.stock_closing (
  tanggal date NOT NULL,
  shift integer NOT NULL,
  storage text NOT NULL,
  actual_qty numeric
);

CREATE TABLE public.storage_master (
  code text PRIMARY KEY,
  storage_type text,
  warehouse text,
  active boolean DEFAULT true,
  tera_profile jsonb,
  nominal_capacity_liter numeric
);

CREATE TABLE public.fuel_history (
  id bigserial PRIMARY KEY,
  tanggal date,
  shift integer,
  fuel_truck text,
  wh text,
  fuel numeric,
  duplicate_of_id bigint
);

CREATE TABLE public.fuelman_sessions (
  user_id uuid,
  status text,
  tanggal date,
  shift text
);

CREATE TABLE private.submission_receipts (
  scope text,
  request_id uuid,
  action text,
  payload_hash text,
  recorded_at timestamptz,
  response jsonb,
  received_at timestamptz DEFAULT now()
);

CREATE TABLE public.stock_movements (
  id bigserial PRIMARY KEY,
  tanggal date,
  jam time,
  arrival_at timestamptz,
  shift integer,
  jenis text,
  source_storage text,
  destination_storage text,
  qty numeric,
  operator text,
  transporter text,
  document_reference text,
  note text,
  calculation_method text,
  meter_start_liter numeric,
  meter_end_liter numeric,
  transporter_measured_qty numeric,
  source_height_before_cm numeric,
  source_liter_before numeric,
  source_height_after_cm numeric,
  source_liter_after numeric,
  destination_height_before_cm numeric,
  destination_liter_before numeric,
  destination_height_after_cm numeric,
  destination_liter_after numeric,
  source_measured_qty numeric,
  destination_measured_qty numeric,
  measurement_loss_qty numeric,
  tera_version text,
  do_qty_liter numeric,
  do_final boolean
);

INSERT INTO public.storage_master(code,storage_type,warehouse,active,tera_profile,nominal_capacity_liter)
VALUES
  ('MT01','MT','WH01',true,'{}'::jsonb,50000),
  ('MT02','MT','WH02',true,'{}'::jsonb,50000);

INSERT INTO public.stock_opening(tanggal,shift,storage,qty)
VALUES
  ('2026-12-01',1,'MT01',1000),
  ('2026-12-01',1,'MT02',1000);

-- Legacy DO row: old stored qty is 1,000 L, but physical sounding delta is 50 L.
-- It is deliberately inserted before the NOT VALID constraint is created.
INSERT INTO public.stock_movements(
  tanggal,shift,jenis,destination_storage,qty,transporter,document_reference,
  calculation_method,meter_start_liter,meter_end_liter,transporter_measured_qty,
  destination_liter_before,destination_liter_after,destination_measured_qty,
  measurement_loss_qty,do_qty_liter,do_final
) VALUES (
  '2026-12-01',1,'RECEIPT','MT01',1000,'Legacy Haulier','OLD-DO-01',
  'RECEIPT_FLOWMETER_DO',0,1000,1000,100,150,1000,NULL,10000,true
);

-- Incomplete legacy DO row must make the calculated balance unavailable.
INSERT INTO public.stock_movements(
  tanggal,shift,jenis,destination_storage,qty,transporter,document_reference,
  calculation_method,meter_start_liter,meter_end_liter,transporter_measured_qty,
  destination_liter_before,destination_liter_after,destination_measured_qty,
  measurement_loss_qty,do_qty_liter,do_final
) VALUES (
  '2026-12-01',1,'RECEIPT','MT02',501,'Legacy Haulier','OLD-DO-02',
  'RECEIPT_FLOWMETER_DO',0,500,500,NULL,NULL,500,NULL,10000,true
);
