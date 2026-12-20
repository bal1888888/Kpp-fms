create role anon;
create role authenticated;

create schema auth;
create schema private;

create function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;

create function public.current_staff_role() returns text
language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'') $$;

create table public.fuelman_sessions(
  id uuid primary key,user_id uuid not null,status text not null,duty_type text not null,
  tanggal date not null,shift text not null,fuel_truck text,created_at timestamptz not null default now()
);
create table public.storage_master(
  code text primary key,active boolean not null,storage_type text not null,
  tera_profile text,warehouse text
);
create table public.stock_opening(
  tanggal date not null,shift integer not null,storage text not null,qty numeric not null,
  primary key(tanggal,shift,storage)
);
create table public.stock_closing(
  tanggal date not null,shift integer not null,storage text not null,actual_qty numeric not null,
  session_id uuid,fuelman_user_id uuid,
  primary key(tanggal,shift,storage)
);
create table public.stock_movements(
  id bigint generated always as identity primary key,tanggal date not null,shift integer not null,
  jenis text not null,source_storage text,destination_storage text,qty numeric,
  source_measured_qty numeric,destination_measured_qty numeric
);
create table public.fuel_history(
  id bigint generated always as identity primary key,duplicate_of_id uuid,
  tanggal date not null,shift integer not null,fuel_truck text,wh text
);
create table public.fuelman_sonding_checks(
  id bigint generated always as identity primary key,user_id uuid not null,tanggal date not null,
  shift integer not null,storage text not null,status text not null default 'OPEN',
  source_type text,source_mt text,source_transporter text,
  before_front_cm numeric,before_rear_cm numeric,before_final_cm numeric,before_liters numeric,
  before_at timestamptz,after_at timestamptz,cancelled_at timestamptz
);
create table public.fuelman_mt_outbound_checks(
  id bigint generated always as identity primary key,user_id uuid not null,tanggal date not null,
  shift integer not null,storage_mt text not null,destination_ft text not null,status text not null default 'OPEN',
  before_front_cm numeric,before_rear_cm numeric,before_final_cm numeric,before_liters numeric,
  before_at timestamptz,after_at timestamptz,cancelled_at timestamptz
);

create function public.fuelman_sonding_check_immutable()
returns trigger language plpgsql as $body$ begin return new; end $body$;
create trigger trg_fuelman_sonding_check_immutable
before update on public.fuelman_sonding_checks
for each row execute function public.fuelman_sonding_check_immutable();

create function public.kpp_mt_outbound_immutable()
returns trigger language plpgsql as $body$ begin return new; end $body$;
create trigger trg_kpp_mt_outbound_immutable
before update on public.fuelman_mt_outbound_checks
for each row execute function public.kpp_mt_outbound_immutable();

create function private.kpp_stock_system_qty(p_tanggal date,p_shift integer,p_storage text)
returns numeric language sql stable security definer set search_path=''
as $$ select o.qty from public.stock_opening o
      where o.tanggal=p_tanggal and o.shift=p_shift and o.storage=p_storage $$;

create function public.kpp_stock_movement_fuelman_duty_guard()
returns trigger language plpgsql as $$ begin return new; end $$;
create trigger trg_kpp_stock_movement_fuelman_duty_guard
before insert on public.stock_movements
for each row execute function public.kpp_stock_movement_fuelman_duty_guard();

alter table public.fuelman_sessions enable row level security;
alter table public.stock_opening enable row level security;
alter table public.stock_closing enable row level security;
alter table public.stock_movements enable row level security;
alter table public.fuel_history enable row level security;
alter table public.fuelman_sonding_checks enable row level security;
alter table public.fuelman_mt_outbound_checks enable row level security;

create policy kpp_fuelman_sessions_select on public.fuelman_sessions
for select to authenticated using(user_id=auth.uid());
create policy kpp_fuelman_sessions_insert on public.fuelman_sessions
for insert to authenticated with check(true);
create policy kpp_fuelman_sessions_update on public.fuelman_sessions
for update to authenticated using(true) with check(true);

create policy kpp_stock_opening_select on public.stock_opening
for select to authenticated using(true);
create policy kpp_stock_opening_insert on public.stock_opening
for insert to authenticated with check(true);
create policy kpp_stock_opening_update on public.stock_opening
for update to authenticated using(true) with check(true);

create policy kpp_stock_closing_select on public.stock_closing
for select to authenticated using(true);
create policy kpp_stock_closing_insert on public.stock_closing
for insert to authenticated with check(true);
create policy kpp_stock_closing_update on public.stock_closing
for update to authenticated using(true) with check(true);

create policy kpp_stock_movements_select on public.stock_movements
for select to authenticated using(true);
create policy kpp_stock_movements_insert on public.stock_movements
for insert to authenticated with check(true);

create policy kpp_fuel_history_select on public.fuel_history
for select to authenticated using(true);

create policy "Fuelman reads own sounding checks" on public.fuelman_sonding_checks
for select to authenticated using(user_id=auth.uid());
create policy kpp_fuelman_sonding_insert on public.fuelman_sonding_checks
for insert to authenticated with check(user_id=auth.uid());
create policy "Fuelman completes own sounding check" on public.fuelman_sonding_checks
for update to authenticated using(user_id=auth.uid() and status='OPEN') with check(user_id=auth.uid() and status in ('COMPLETED','CANCELLED'));

create policy "Fuelman views own MT outbound checks" on public.fuelman_mt_outbound_checks
for select to authenticated using(user_id=auth.uid());
create policy kpp_fuelman_mt_outbound_insert on public.fuelman_mt_outbound_checks
for insert to authenticated with check(user_id=auth.uid());
create policy "Fuelman completes or cancels own MT outbound checks" on public.fuelman_mt_outbound_checks
for update to authenticated using(user_id=auth.uid() and status='OPEN') with check(user_id=auth.uid() and status in ('COMPLETED','CANCELLED'));

grant usage on schema public,auth,private to authenticated;
grant execute on function auth.uid() to authenticated;
grant execute on function public.current_staff_role() to authenticated;
grant select on public.storage_master to authenticated;
grant select,insert,update on public.fuelman_sessions,public.stock_opening,public.stock_closing,
  public.stock_movements,public.fuel_history,public.fuelman_sonding_checks,
  public.fuelman_mt_outbound_checks to authenticated;
grant usage,select on all sequences in schema public to authenticated;

insert into public.storage_master(code,active,storage_type,tera_profile,warehouse) values
('MT01',true,'MT','TEST','MT01'),
('MT02',true,'MT','TEST','MT02'),
('FT0073',true,'FT','TEST','FT73'),
('FT0075',true,'FT','TEST','FT75'),
('FT0077',true,'FT','TEST','FT77');

insert into public.fuelman_sessions(id,user_id,status,duty_type,tanggal,shift,fuel_truck)
values('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222',
'ACTIVE','FUELMAN','2026-12-20','Shift 1','FT0077');

insert into public.stock_opening(tanggal,shift,storage,qty) values
('2026-12-20',1,'MT01',10000),
('2026-12-20',1,'MT02',12000),
('2026-12-20',1,'FT0073',3000),
('2026-12-20',1,'FT0075',4000),
('2026-12-20',1,'FT0077',5000);

insert into public.stock_movements(tanggal,shift,jenis,source_storage,destination_storage,qty) values
('2026-12-20',1,'TRANSFER','MT01','MT02',100),
('2026-12-20',1,'TRANSFER','FT0075','MT02',200),
('2026-12-20',1,'TRANSFER','FT0073','FT0075',300),
('2026-12-20',1,'TRANSFER','FT0075','FT0077',400);

insert into public.fuel_history(tanggal,shift,fuel_truck,wh) values
('2026-12-20',1,'FT0077','FT77'),
('2026-12-20',1,'FT0075','FT75'),
('2026-12-20',1,'FT0073','FT73');
