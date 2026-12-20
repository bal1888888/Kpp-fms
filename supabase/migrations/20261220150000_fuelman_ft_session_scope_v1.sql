-- Fuelman FT session scope: read visibility, transaction destination, and post-closing guards.
-- Admin/GL/Atasan retain the existing global operational access.
begin;

create or replace function public.kpp_stock_movement_fuelman_duty_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := coalesce(public.current_staff_role(),'');
  v_session public.fuelman_sessions%rowtype;
  v_shift integer;
begin
  if v_role <> 'fuelman' then
    return new;
  end if;

  select * into v_session
  from public.fuelman_sessions s
  where s.user_id = auth.uid()
    and s.status = 'ACTIVE'
  order by s.created_at desc
  limit 1;

  if not found then
    raise exception 'Shift Fuelman belum ACTIVE.' using errcode='42501';
  end if;

  v_shift := case v_session.shift when 'Shift 1' then 1 when 'Shift 2' then 2 else null end;
  if v_shift is null
     or new.tanggal is distinct from v_session.tanggal
     or new.shift is distinct from v_shift then
    raise exception 'Transaksi hanya boleh dicatat pada periode shift ACTIVE milik Fuelman.' using errcode='42501';
  end if;

  if v_session.duty_type = 'FUELMAN' then
    if nullif(upper(trim(coalesce(v_session.fuel_truck,''))),'') is null
       or upper(trim(coalesce(new.destination_storage,''))) <> upper(trim(v_session.fuel_truck)) then
      raise exception 'Fuelman hanya boleh memilih FT tujuan sesuai FT yang dikunci saat Start Shift (%).',v_session.fuel_truck
        using errcode='42501';
    end if;
    if upper(trim(coalesce(new.jenis,''))) not in ('RECEIPT','TRANSFER') then
      raise exception 'Fuelman hanya boleh mencatat Penerimaan Transportir atau Transfer Storage.' using errcode='42501';
    end if;
    if exists(
      select 1 from public.stock_closing c
      where c.tanggal=v_session.tanggal and c.shift=v_shift
        and upper(trim(c.storage))=upper(trim(v_session.fuel_truck))
    ) then
      raise exception 'FT % sudah Closing. Transaksi baru dikunci; revisi hanya Admin/GL.',v_session.fuel_truck using errcode='42501';
    end if;
    -- Transfer source is intentionally unrestricted. Only the destination is session-bound.
    return new;
  end if;

  if v_session.duty_type <> 'PIC_TRANSFER' then
    raise exception 'Tugas shift Fuelman tidak valid.' using errcode='42501';
  end if;

  if upper(trim(coalesce(new.jenis,''))) not in ('RECEIPT','TRANSFER') then
    raise exception 'PIC BONGKAR hanya boleh mencatat Penerimaan Transportir atau Transfer Storage.' using errcode='42501';
  end if;

  return new;
end;
$function$;

create or replace function public.get_fuelman_transfer_snapshot(
  p_tanggal date,
  p_shift integer,
  p_source_storage text,
  p_destination_storage text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := coalesce(public.current_staff_role(),'');
  v_session public.fuelman_sessions%rowtype;
  v_source text := upper(trim(coalesce(p_source_storage,'')));
  v_destination text := upper(trim(coalesce(p_destination_storage,'')));
  v_source_qty numeric;
  v_destination_qty numeric;
  v_source_opening boolean;
  v_destination_opening boolean;
  v_source_closing boolean;
  v_destination_closing boolean;
begin
  if auth.uid() is null or v_role <> 'fuelman' then
    raise exception 'Snapshot transfer khusus sesi Fuelman aktif.' using errcode='42501';
  end if;

  select * into v_session
  from public.fuelman_sessions s
  where s.user_id=auth.uid() and s.status='ACTIVE'
  order by s.created_at desc
  limit 1;

  if not found or v_session.duty_type <> 'FUELMAN' then
    raise exception 'Sesi Fuelman FT tidak aktif.' using errcode='42501';
  end if;

  if p_tanggal is distinct from v_session.tanggal
     or p_shift is distinct from (case v_session.shift when 'Shift 1' then 1 when 'Shift 2' then 2 else null end)
     or v_destination <> upper(trim(coalesce(v_session.fuel_truck,''))) then
    raise exception 'Transfer harus menggunakan periode dan FT tujuan sesuai sesi aktif.' using errcode='42501';
  end if;

  if v_source='' or v_destination='' or v_source=v_destination then
    raise exception 'Storage sumber dan tujuan transfer tidak valid.';
  end if;

  if not exists(select 1 from public.storage_master sm where sm.code=v_source and sm.active=true and sm.tera_profile is not null)
     or not exists(select 1 from public.storage_master sm where sm.code=v_destination and sm.active=true and sm.tera_profile is not null) then
    raise exception 'Storage sumber atau tujuan tidak aktif / belum memiliki profil tera.';
  end if;

  select exists(select 1 from public.stock_opening o where o.tanggal=p_tanggal and o.shift=p_shift and o.storage=v_source),
         exists(select 1 from public.stock_opening o where o.tanggal=p_tanggal and o.shift=p_shift and o.storage=v_destination),
         exists(select 1 from public.stock_closing c where c.tanggal=p_tanggal and c.shift=p_shift and c.storage=v_source),
         exists(select 1 from public.stock_closing c where c.tanggal=p_tanggal and c.shift=p_shift and c.storage=v_destination)
  into v_source_opening,v_destination_opening,v_source_closing,v_destination_closing;

  if not v_source_opening then raise exception 'Opening sumber % belum ada untuk shift ini.',v_source; end if;
  if not v_destination_opening then raise exception 'Opening tujuan % belum ada untuk shift ini.',v_destination; end if;
  if v_source_closing then raise exception 'Storage sumber % sudah Closing.',v_source; end if;
  if v_destination_closing then raise exception 'FT tujuan % sudah Closing.',v_destination; end if;

  v_source_qty := private.kpp_stock_system_qty(p_tanggal,p_shift,v_source);
  v_destination_qty := private.kpp_stock_system_qty(p_tanggal,p_shift,v_destination);
  if v_source_qty is null or v_destination_qty is null then
    raise exception 'Saldo sistem sumber atau tujuan belum dapat diverifikasi.';
  end if;

  return jsonb_build_object(
    'ok',true,
    'rows',jsonb_build_array(
      jsonb_build_object('storage',v_source,'opening_exists',true,'system_qty',v_source_qty,'closing',false),
      jsonb_build_object('storage',v_destination,'opening_exists',true,'system_qty',v_destination_qty,'closing',false)
    )
  );
end;
$function$;

revoke all on function public.get_fuelman_transfer_snapshot(date,integer,text,text) from public, anon;
grant execute on function public.get_fuelman_transfer_snapshot(date,integer,text,text) to authenticated;

create or replace function public.kpp_guard_fuelman_sonding_session_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := coalesce(public.current_staff_role(),'');
  v_session public.fuelman_sessions%rowtype;
  v_shift integer;
  v_storage_type text;
begin
  if v_role <> 'fuelman' then return new; end if;
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception 'Cek sonding hanya boleh dicatat oleh akun Fuelman sendiri.' using errcode='42501';
  end if;

  select * into v_session
  from public.fuelman_sessions s
  where s.user_id=auth.uid() and s.status='ACTIVE'
  order by s.created_at desc
  limit 1;

  if not found then raise exception 'Sesi Fuelman belum ACTIVE.' using errcode='42501'; end if;
  v_shift := case v_session.shift when 'Shift 1' then 1 when 'Shift 2' then 2 else null end;
  if v_shift is null or new.tanggal is distinct from v_session.tanggal or new.shift is distinct from v_shift then
    raise exception 'Cek sonding hanya boleh pada periode shift ACTIVE.' using errcode='42501';
  end if;

  if v_session.duty_type='FUELMAN' then
    select sm.storage_type into v_storage_type from public.storage_master sm
    where sm.code=upper(trim(coalesce(new.storage,''))) and sm.active=true;
    if v_storage_type is null or not (
      v_storage_type='MT' or upper(trim(new.storage))=upper(trim(v_session.fuel_truck))
    ) then
      raise exception 'Fuelman hanya boleh cek seluruh MT dan FT pilihannya (%).',v_session.fuel_truck using errcode='42501';
    end if;
    if exists(select 1 from public.stock_closing c
      where c.tanggal=v_session.tanggal and c.shift=v_shift and c.storage=v_session.fuel_truck) then
      raise exception 'FT % sudah Closing. Cek sonding baru dikunci; revisi melalui Admin/GL.',v_session.fuel_truck using errcode='42501';
    end if;
  elsif v_session.duty_type='PIC_TRANSFER' then
    -- Keep the existing PIC_TRANSFER sounding scope unchanged.
    return new;
  else
    raise exception 'Tugas shift Fuelman tidak valid.' using errcode='42501';
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_kpp_fuelman_sonding_session_scope on public.fuelman_sonding_checks;
create trigger trg_kpp_fuelman_sonding_session_scope
before insert or update on public.fuelman_sonding_checks
for each row execute function public.kpp_guard_fuelman_sonding_session_scope();

create or replace function public.kpp_guard_fuelman_mt_outbound_session_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := coalesce(public.current_staff_role(),'');
  v_session public.fuelman_sessions%rowtype;
  v_shift integer;
begin
  if v_role <> 'fuelman' then return new; end if;
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception 'Cek sonding hanya boleh dicatat oleh akun Fuelman sendiri.' using errcode='42501';
  end if;

  select * into v_session from public.fuelman_sessions s
  where s.user_id=auth.uid() and s.status='ACTIVE'
  order by s.created_at desc limit 1;
  if not found then raise exception 'Sesi Fuelman belum ACTIVE.' using errcode='42501'; end if;

  v_shift := case v_session.shift when 'Shift 1' then 1 when 'Shift 2' then 2 else null end;
  if v_shift is null or new.tanggal is distinct from v_session.tanggal or new.shift is distinct from v_shift then
    raise exception 'Cek sonding MT hanya boleh pada periode shift ACTIVE.' using errcode='42501';
  end if;

  if not exists(select 1 from public.storage_master sm
    where sm.code=upper(trim(coalesce(new.storage_mt,''))) and sm.active=true and sm.storage_type='MT') then
    raise exception 'Cek sonding keluar wajib menggunakan MT aktif.' using errcode='42501';
  end if;

  if v_session.duty_type='FUELMAN' then
    if upper(trim(coalesce(new.destination_ft,''))) <> upper(trim(coalesce(v_session.fuel_truck,''))) then
      raise exception 'Cek sonding MT hanya boleh dipasangkan dengan FT pilihan Fuelman (%).',v_session.fuel_truck using errcode='42501';
    end if;
    if exists(select 1 from public.stock_closing c
      where c.tanggal=v_session.tanggal and c.shift=v_shift and c.storage=v_session.fuel_truck) then
      raise exception 'FT % sudah Closing. Cek sonding baru dikunci; revisi melalui Admin/GL.',v_session.fuel_truck using errcode='42501';
    end if;
  elsif v_session.duty_type='PIC_TRANSFER' then
    if not exists(select 1 from public.storage_master sm
      where sm.code=upper(trim(coalesce(new.destination_ft,''))) and sm.active=true and sm.storage_type='FT') then
      raise exception 'Tujuan cek sonding PIC TRANSFER harus FT aktif.' using errcode='42501';
    end if;
  else
    raise exception 'Tugas shift Fuelman tidak valid.' using errcode='42501';
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_kpp_fuelman_mt_outbound_session_scope on public.fuelman_mt_outbound_checks;
create trigger trg_kpp_fuelman_mt_outbound_session_scope
before insert or update on public.fuelman_mt_outbound_checks
for each row execute function public.kpp_guard_fuelman_mt_outbound_session_scope();

create or replace function public.kpp_guard_fuelman_stock_session_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := coalesce(public.current_staff_role(),'');
  v_session public.fuelman_sessions%rowtype;
  v_shift integer;
  v_next_shift integer;
  v_next_date date;
  v_type text;
  v_storage text := upper(trim(coalesce(new.storage,'')));
  v_is_current_period boolean;
  v_is_carry_forward boolean := false;
begin
  if v_role <> 'fuelman' then return new; end if;
  if auth.uid() is null then raise exception 'Akun Fuelman tidak terautentikasi.' using errcode='42501'; end if;

  select * into v_session from public.fuelman_sessions s
  where s.user_id=auth.uid() and s.status='ACTIVE'
  order by s.created_at desc limit 1;
  if not found then raise exception 'Sesi Fuelman belum ACTIVE.' using errcode='42501'; end if;

  v_shift := case v_session.shift when 'Shift 1' then 1 when 'Shift 2' then 2 else null end;
  if v_shift is null then raise exception 'Shift Fuelman tidak valid.' using errcode='42501'; end if;
  if v_shift=1 then v_next_date:=v_session.tanggal; v_next_shift:=2;
  else v_next_date:=v_session.tanggal+1; v_next_shift:=1; end if;

  v_is_current_period := new.tanggal=v_session.tanggal and new.shift=v_shift;
  if tg_table_name='stock_opening' and not v_is_current_period then
    v_is_carry_forward := new.tanggal=v_next_date and new.shift=v_next_shift
      and exists(
        select 1 from public.stock_closing c
        where c.tanggal=v_session.tanggal and c.shift=v_shift
          and c.storage=v_storage and c.actual_qty=new.qty
          and c.session_id=v_session.id and c.fuelman_user_id=auth.uid()
      );
  end if;

  if not v_is_current_period and not v_is_carry_forward then
    raise exception 'Opening/Closing hanya boleh dicatat pada periode shift ACTIVE atau Opening carry-forward hasil Closing shift ini.' using errcode='42501';
  end if;

  select sm.storage_type into v_type from public.storage_master sm
  where sm.code=v_storage and sm.active=true;
  if v_type is null then raise exception 'Storage % tidak aktif.',v_storage; end if;

  if v_session.duty_type='FUELMAN' then
    if v_type<>'FT' or v_storage<>upper(trim(coalesce(v_session.fuel_truck,''))) then
      raise exception 'Fuelman hanya boleh Opening/Closing FT pilihannya (%).',v_session.fuel_truck using errcode='42501';
    end if;
    if tg_table_name='stock_opening' and v_is_current_period and exists(
      select 1 from public.stock_closing c
      where c.tanggal=v_session.tanggal and c.shift=v_shift and c.storage=v_session.fuel_truck
    ) then
      raise exception 'FT % sudah Closing. Opening baru tidak diizinkan.',v_session.fuel_truck using errcode='42501';
    end if;
    if tg_table_name='stock_closing' then
      if (to_jsonb(new)->>'session_id')::uuid is distinct from v_session.id
         or (to_jsonb(new)->>'fuelman_user_id')::uuid is distinct from auth.uid() then
        raise exception 'Closing harus terikat ke session Fuelman dan user yang aktif.' using errcode='42501';
      end if;
    end if;
  elsif v_session.duty_type='PIC_TRANSFER' then
    if v_type<>'MT' then raise exception 'PIC TRANSFER hanya boleh Opening/Closing MT aktif.' using errcode='42501'; end if;
    if tg_table_name='stock_closing' then
      if (to_jsonb(new)->>'session_id')::uuid is distinct from v_session.id
         or (to_jsonb(new)->>'fuelman_user_id')::uuid is distinct from auth.uid() then
        raise exception 'Closing PIC harus terikat ke session dan user yang aktif.' using errcode='42501';
      end if;
    end if;
  else
    raise exception 'Tugas shift Fuelman tidak valid.' using errcode='42501';
  end if;
  return new;
end;
$function$;

create or replace function public.kpp_guard_fuelman_session_scope_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.status='ACTIVE' and (
    old.user_id is distinct from new.user_id
    or old.tanggal is distinct from new.tanggal
    or old.shift is distinct from new.shift
    or old.duty_type is distinct from new.duty_type
    or old.fuel_truck is distinct from new.fuel_truck
  ) then
    raise exception 'FT, Fuelman, tanggal, shift, dan jenis tugas terkunci selama sesi ACTIVE sampai Closing/End Shift.' using errcode='42501';
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_kpp_fuelman_session_scope_immutable on public.fuelman_sessions;
create trigger trg_kpp_fuelman_session_scope_immutable
before update on public.fuelman_sessions
for each row execute function public.kpp_guard_fuelman_session_scope_immutable();

drop trigger if exists trg_kpp_fuelman_stock_opening_session_scope on public.stock_opening;
create trigger trg_kpp_fuelman_stock_opening_session_scope
before insert or update on public.stock_opening
for each row execute function public.kpp_guard_fuelman_stock_session_scope();

drop trigger if exists trg_kpp_fuelman_stock_closing_session_scope on public.stock_closing;
create trigger trg_kpp_fuelman_stock_closing_session_scope
before insert or update on public.stock_closing
for each row execute function public.kpp_guard_fuelman_stock_session_scope();

-- Fuelman reads only the active period and the storage scope assigned to that session.
-- PIC_TRANSFER keeps its existing broad stock workspace; management roles remain global.
drop policy if exists kpp_stock_opening_select on public.stock_opening;
create policy kpp_stock_opening_select on public.stock_opening
for select to authenticated
using (
  public.current_staff_role() in ('gl','admin','atasan')
  or exists (
    select 1 from public.fuelman_sessions fs
    where fs.user_id=auth.uid() and fs.status='ACTIVE'
      and (
        fs.duty_type='PIC_TRANSFER'
        or (
          fs.duty_type='FUELMAN'
          and (
            upper(trim(stock_opening.storage))=upper(trim(fs.fuel_truck))
            or exists(select 1 from public.storage_master sm
              where sm.code=stock_opening.storage and sm.active=true and sm.storage_type='MT')
          )
        )
      )
  )
);

drop policy if exists kpp_stock_closing_select on public.stock_closing;
create policy kpp_stock_closing_select on public.stock_closing
for select to authenticated
using (
  public.current_staff_role() in ('gl','admin','atasan')
  or exists (
    select 1 from public.fuelman_sessions fs
    where fs.user_id=auth.uid() and fs.status='ACTIVE'
      and (
        fs.duty_type='PIC_TRANSFER'
        or (
          fs.duty_type='FUELMAN'
          and (
            upper(trim(stock_closing.storage))=upper(trim(fs.fuel_truck))
            or exists(select 1 from public.storage_master sm
              where sm.code=stock_closing.storage and sm.active=true and sm.storage_type='MT')
          )
        )
      )
  )
);

drop policy if exists kpp_stock_movements_select on public.stock_movements;
create policy kpp_stock_movements_select on public.stock_movements
for select to authenticated
using (
  public.current_staff_role() in ('gl','admin','atasan')
  or exists (
    select 1 from public.fuelman_sessions fs
    where fs.user_id=auth.uid() and fs.status='ACTIVE'
      and (
        fs.duty_type='PIC_TRANSFER'
        or (
          fs.duty_type='FUELMAN'
          and fs.tanggal=stock_movements.tanggal
          and fs.shift='Shift '||stock_movements.shift::text
          and (
            upper(trim(coalesce(stock_movements.source_storage,'')))=upper(trim(fs.fuel_truck))
            or upper(trim(coalesce(stock_movements.destination_storage,'')))=upper(trim(fs.fuel_truck))
            or exists(select 1 from public.storage_master sm
              where sm.code=stock_movements.source_storage and sm.active=true and sm.storage_type='MT')
            or exists(select 1 from public.storage_master sm
              where sm.code=stock_movements.destination_storage and sm.active=true and sm.storage_type='MT')
          )
        )
      )
  )
);

drop policy if exists kpp_fuel_history_select on public.fuel_history;
create policy kpp_fuel_history_select on public.fuel_history
for select to authenticated
using (
  duplicate_of_id is null
  and (
    public.current_staff_role() in ('gl','admin','atasan')
    or exists (
      select 1 from public.fuelman_sessions fs
      where fs.user_id=auth.uid() and fs.status='ACTIVE'
        and (
          fs.duty_type='PIC_TRANSFER'
          or (
            fs.duty_type='FUELMAN'
            and fs.tanggal=fuel_history.tanggal
            and fs.shift='Shift '||fuel_history.shift::text
            and (
              upper(trim(coalesce(fuel_history.fuel_truck,'')))=upper(trim(fs.fuel_truck))
              or exists(select 1 from public.storage_master sm
                where sm.code=fs.fuel_truck and sm.active=true
                  and regexp_replace(upper(coalesce(sm.warehouse,'')),'[^A-Z0-9]','','g')
                    = regexp_replace(upper(coalesce(fuel_history.wh,'')),'[^A-Z0-9]','','g')
                  and coalesce(fuel_history.wh,'')<>''
              )
            )
          )
        )
    )
  )
);

-- Management revisions bypass the Fuelman-only immutable evidence fields.
create or replace function public.fuelman_sonding_check_immutable()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if public.current_staff_role() in ('gl','admin','atasan') then
    return new;
  end if;
  if old.user_id is distinct from new.user_id
    or old.tanggal is distinct from new.tanggal
    or old.shift is distinct from new.shift
    or old.storage is distinct from new.storage
    or old.source_type is distinct from new.source_type
    or old.source_mt is distinct from new.source_mt
    or old.source_transporter is distinct from new.source_transporter
    or old.before_front_cm is distinct from new.before_front_cm
    or old.before_rear_cm is distinct from new.before_rear_cm
    or old.before_final_cm is distinct from new.before_final_cm
    or old.before_liters is distinct from new.before_liters
    or old.before_at is distinct from new.before_at
    or old.status <> 'OPEN'
    or new.status not in ('COMPLETED','CANCELLED')
    or old.cancelled_at is not null
    or (new.status='COMPLETED' and (new.after_at is null or new.cancelled_at is not null))
    or (new.status='CANCELLED' and (new.cancelled_at is null or new.after_at is not null)) then
    raise exception 'Hasil sonding awal tidak dapat diubah. Hanya boleh menyelesaikan atau membatalkan pengecekan aktif.';
  end if;
  return new;
end;
$function$;

create or replace function public.kpp_mt_outbound_immutable()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if public.current_staff_role() in ('gl','admin','atasan') then
    return new;
  end if;
  if old.user_id is distinct from new.user_id
    or old.tanggal is distinct from new.tanggal
    or old.shift is distinct from new.shift
    or old.storage_mt is distinct from new.storage_mt
    or old.destination_ft is distinct from new.destination_ft
    or old.before_front_cm is distinct from new.before_front_cm
    or old.before_rear_cm is distinct from new.before_rear_cm
    or old.before_final_cm is distinct from new.before_final_cm
    or old.before_liters is distinct from new.before_liters
    or old.before_at is distinct from new.before_at
    or old.status <> 'OPEN'
    or new.status not in ('COMPLETED','CANCELLED')
    or old.cancelled_at is not null
    or (new.status='COMPLETED' and (new.after_at is null or new.cancelled_at is not null))
    or (new.status='CANCELLED' and (new.cancelled_at is null or new.after_at is not null)) then
    raise exception 'Bukti sonding MT sebelum bersifat tetap, hanya dapat dilengkapi atau dibatalkan.';
  end if;
  return new;
end;
$function$;

-- Management can review and revise sounding evidence after a Fuelman shift is closed.
drop policy if exists "Fuelman reads own sounding checks" on public.fuelman_sonding_checks;
create policy "Fuelman and management read sounding checks" on public.fuelman_sonding_checks
for select to authenticated
using (
  public.current_staff_role() in ('gl','admin','atasan')
  or user_id=auth.uid()
);

drop policy if exists "Fuelman completes own sounding check" on public.fuelman_sonding_checks;
create policy "Fuelman or management update sounding checks" on public.fuelman_sonding_checks
for update to authenticated
using (
  public.current_staff_role() in ('gl','admin','atasan')
  or (user_id=auth.uid() and status='OPEN')
)
with check (
  public.current_staff_role() in ('gl','admin','atasan')
  or (user_id=auth.uid() and status in ('COMPLETED','CANCELLED'))
);

drop policy if exists "Fuelman views own MT outbound checks" on public.fuelman_mt_outbound_checks;
create policy "Fuelman and management read MT outbound checks" on public.fuelman_mt_outbound_checks
for select to authenticated
using (
  public.current_staff_role() in ('gl','admin','atasan')
  or user_id=auth.uid()
);

drop policy if exists "Fuelman completes or cancels own MT outbound checks" on public.fuelman_mt_outbound_checks;
create policy "Fuelman or management update MT outbound checks" on public.fuelman_mt_outbound_checks
for update to authenticated
using (
  public.current_staff_role() in ('gl','admin','atasan')
  or (user_id=auth.uid() and status='OPEN')
)
with check (
  public.current_staff_role() in ('gl','admin','atasan')
  or (user_id=auth.uid() and status in ('COMPLETED','CANCELLED'))
);

-- Fuelman can create the initial Opening/Closing through the guarded RPC,
-- but cannot directly revise those records or mutate the session's FT assignment.
drop policy if exists kpp_stock_opening_update on public.stock_opening;
create policy kpp_stock_opening_update on public.stock_opening
for update to authenticated
using (public.current_staff_role() in ('gl','admin','atasan'))
with check (public.current_staff_role() in ('gl','admin','atasan'));

drop policy if exists kpp_stock_closing_update on public.stock_closing;
create policy kpp_stock_closing_update on public.stock_closing
for update to authenticated
using (public.current_staff_role() in ('gl','admin'))
with check (public.current_staff_role() in ('gl','admin'));

drop policy if exists kpp_fuelman_sessions_insert on public.fuelman_sessions;
create policy kpp_fuelman_sessions_insert on public.fuelman_sessions
for insert to authenticated
with check (public.current_staff_role() in ('gl','admin','atasan'));

drop policy if exists kpp_fuelman_sessions_update on public.fuelman_sessions;
create policy kpp_fuelman_sessions_update on public.fuelman_sessions
for update to authenticated
using (public.current_staff_role() in ('gl','admin','atasan'))
with check (public.current_staff_role() in ('gl','admin','atasan'));

commit;
