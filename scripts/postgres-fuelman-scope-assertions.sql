select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
select set_config('request.jwt.claim.role','fuelman',false);
set role authenticated;

do $block$
declare n integer; snap jsonb;
begin
  select count(*) into n from public.stock_opening where tanggal='2026-12-20' and shift=1;
  if n<>3 then raise exception 'Fuelman stock opening scope expected 3 rows, got %',n; end if;
  if exists(select 1 from public.stock_opening where storage in ('FT0073','FT0075')) then
    raise exception 'Fuelman can read an unassigned FT opening.';
  end if;

  select count(*) into n from public.stock_movements where tanggal='2026-12-20' and shift=1;
  if n<>3 then raise exception 'Fuelman stock movement read scope expected 3 MT/assigned-FT rows, got %',n; end if;

  select count(*) into n from public.fuel_history where tanggal='2026-12-20' and shift=1;
  if n<>1 or not exists(select 1 from public.fuel_history where fuel_truck='FT0077') then
    raise exception 'Fuelman fuel history must show only assigned FT.';
  end if;

  snap:=public.get_fuelman_transfer_snapshot('2026-12-20',1,'FT0075','FT0077');
  if jsonb_array_length(snap->'rows')<>2
     or (snap->'rows'->0->>'system_qty')::numeric<>4000
     or (snap->'rows'->1->>'system_qty')::numeric<>5000 then
    raise exception 'Transfer source snapshot failed for an unrestricted source storage.';
  end if;

  -- Source can be any active storage; destination is the FT bound to the active session.
  insert into public.stock_movements(tanggal,shift,jenis,source_storage,destination_storage,qty)
  values('2026-12-20',1,'TRANSFER','FT0075','FT0077',100);
  begin
    insert into public.stock_movements(tanggal,shift,jenis,source_storage,destination_storage,qty)
    values('2026-12-20',1,'TRANSFER','MT01','FT0075',100);
    raise exception 'Expected unassigned destination FT to be blocked.';
  exception when sqlstate '42501' then null;
  end;

  -- Sounding can check any MT and only the selected FT.
  insert into public.fuelman_sonding_checks(user_id,tanggal,shift,storage)
  values(auth.uid(),'2026-12-20',1,'MT01');
  begin
    insert into public.fuelman_sonding_checks(user_id,tanggal,shift,storage)
    values(auth.uid(),'2026-12-20',1,'FT0075');
    raise exception 'Expected unassigned FT sounding to be blocked.';
  exception when sqlstate '42501' then null;
  end;

  insert into public.fuelman_mt_outbound_checks(user_id,tanggal,shift,storage_mt,destination_ft)
  values(auth.uid(),'2026-12-20',1,'MT01','FT0077');
  begin
    insert into public.fuelman_mt_outbound_checks(user_id,tanggal,shift,storage_mt,destination_ft)
    values(auth.uid(),'2026-12-20',1,'MT01','FT0075');
    raise exception 'Expected unassigned FT destination for MT sounding to be blocked.';
  exception when sqlstate '42501' then null;
  end;

  -- Opening/Closing writes are bound to the session FT; only the automatic next-shift carry-forward is allowed.
  begin
    insert into public.stock_opening(tanggal,shift,storage,qty)
    values('2026-12-20',1,'MT01',9999);
    raise exception 'Expected Fuelman MT Opening to be blocked.';
  exception when sqlstate '42501' then null;
  end;
  begin
    insert into public.stock_opening(tanggal,shift,storage,qty)
    values('2026-12-20',1,'FT0075',9999);
    raise exception 'Expected unassigned FT Opening to be blocked.';
  exception when sqlstate '42501' then null;
  end;
  begin
    insert into public.stock_closing(tanggal,shift,storage,actual_qty,session_id,fuelman_user_id)
    values('2026-12-20',1,'MT01',10000,'11111111-1111-4111-8111-111111111111',auth.uid());
    raise exception 'Expected Fuelman MT Closing to be blocked.';
  exception when sqlstate '42501' then null;
  end;

  insert into public.stock_closing(tanggal,shift,storage,actual_qty,session_id,fuelman_user_id)
  values('2026-12-20',1,'FT0077',6000,'11111111-1111-4111-8111-111111111111',auth.uid());

  insert into public.stock_opening(tanggal,shift,storage,qty)
  values('2026-12-20',2,'FT0077',6000);

  begin
    insert into public.stock_movements(tanggal,shift,jenis,source_storage,destination_storage,qty)
    values('2026-12-20',1,'TRANSFER','MT01','FT0077',100);
    raise exception 'Expected post-Closing transfer to be blocked.';
  exception when sqlstate '42501' then null;
  end;
  begin
    insert into public.fuelman_sonding_checks(user_id,tanggal,shift,storage)
    values(auth.uid(),'2026-12-20',1,'MT02');
    raise exception 'Expected post-Closing sounding to be blocked.';
  exception when sqlstate '42501' then null;
  end;

  -- Fuelman cannot revise Opening, Closing, or change the session FT directly.
  update public.stock_opening set qty=1 where tanggal='2026-12-20' and shift=1 and storage='FT0077';
  get diagnostics n = row_count;
  if n<>0 then raise exception 'Fuelman must not revise Opening directly.'; end if;
  update public.stock_closing set actual_qty=1 where tanggal='2026-12-20' and shift=1 and storage='FT0077';
  get diagnostics n = row_count;
  if n<>0 then raise exception 'Fuelman must not revise Closing directly.'; end if;
  update public.fuelman_sessions set fuel_truck='FT0075' where id='11111111-1111-4111-8111-111111111111';
  get diagnostics n = row_count;
  if n<>0 then raise exception 'Fuelman must not change the FT bound to the active session.'; end if;
end $block$;

reset role;
select set_config('request.jwt.claim.role','admin',false);
set role authenticated;
do $block$
declare n integer;
begin
  select count(*) into n from public.fuelman_sonding_checks;
  if n<1 then raise exception 'Admin must be able to read sounding evidence.'; end if;
  update public.fuelman_sonding_checks set storage='MT02'
  where user_id='22222222-2222-4222-8222-222222222222';
  get diagnostics n = row_count;
  if n<>1 then raise exception 'Admin must be able to revise sounding evidence.'; end if;
  update public.fuelman_mt_outbound_checks set destination_ft='FT0075'
  where user_id='22222222-2222-4222-8222-222222222222';
  get diagnostics n = row_count;
  if n<>1 then raise exception 'Admin must be able to revise MT outbound evidence.'; end if;
  begin
    update public.fuelman_sessions set fuel_truck='FT0075'
    where id='11111111-1111-4111-8111-111111111111';
    raise exception 'Expected active session FT to be immutable even for Admin.';
  exception when sqlstate '42501' then null;
  end;
  update public.stock_opening set qty=10001
  where tanggal='2026-12-20' and shift=1 and storage='MT01';
  get diagnostics n = row_count;
  if n<>1 then raise exception 'Admin must be able to revise Opening.'; end if;
  update public.stock_closing set actual_qty=6001
  where tanggal='2026-12-20' and shift=1 and storage='FT0077';
  get diagnostics n = row_count;
  if n<>1 then raise exception 'Admin must be able to revise Closing.'; end if;
  select count(*) into n from public.stock_opening where tanggal='2026-12-20' and shift=1;
  if n<>5 then raise exception 'Admin must retain all stock visibility, got %',n; end if;
  select count(*) into n from public.fuel_history where tanggal='2026-12-20' and shift=1;
  if n<>3 then raise exception 'Admin must retain all fuel history visibility, got %',n; end if;
end $block$;
reset role;
