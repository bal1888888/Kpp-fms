import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const read=(name)=>fs.readFileSync(path.join(root,name),"utf8");
const stock=read("stock.html");
const fuelman=read("fuelman.html");
const sounding=read("fuelman-quick-sonding.js");
const migration=read("supabase/migrations/20261220150000_fuelman_ft_session_scope_v1.sql");

test("Fuelman stock display is all MT plus the FT bound to the active session",()=>{
  assert.match(stock,/function visibleStoragesForAccount\(\)/);
  assert.match(stock,/row\.storage_type==="MT" \|\| String\(row\.code\|\|""\)\.toUpperCase\(\)===ft/);
  assert.match(stock,/renderStockCards\(visibleStock,"SISTEM"\)/);
  assert.match(stock,/KPP_ACTIVE_FUELMAN_SESSION=ACTIVE_FUELMAN_SESSION/);
});

test("Fuelman Opening and receipt destination are bound to the selected FT",()=>{
  assert.match(stock,/id==="transferSource" \|\| id==="editSource" \|\| id==="editDestination"/);
  assert.match(stock,/options=\[ft\]/);
  assert.match(stock,/Penerimaan Fuelman hanya boleh masuk ke FT/);
  assert.match(migration,/kpp_guard_fuelman_stock_session_scope/);
  assert.match(migration,/trg_kpp_fuelman_session_scope_immutable/);
  assert.match(migration,/Fuelman or management update sounding checks/);
  assert.match(migration,/Fuelman or management update MT outbound checks/);
  assert.match(migration,/kpp_stock_movement_fuelman_duty_guard/);
});

test("Fuelman transfer source remains unrestricted while destination is session-bound",()=>{
  assert.match(stock,/id==="transferSource"/);
  assert.match(stock,/get_fuelman_transfer_snapshot/);
  assert.match(stock,/Tujuan transfer Fuelman harus FT/);
  assert.match(migration,/Transfer source is intentionally unrestricted/);
  assert.match(migration,/v_destination <> upper\(trim\(coalesce\(v_session\.fuel_truck,''\)\)\)/);
});

test("Stock Cek Sonding reuses the Fuelman component and FT scope",()=>{
  assert.match(stock,/id="quickSondingPanel"/);
  assert.match(stock,/fuelman-quick-sonding\.js\?v=20261220-ft-scope1/);
  assert.match(sounding,/const isFuelmanDashboard = \/\(\?:\^\|\\\/\)fuelman\\\.html\$\/i\.test\(window\.location\.pathname\)/);
  assert.match(sounding,/rows = isFuelmanDashboard \? list : list\.filter\(item =>/);
  assert.match(sounding,/String\(activeFuelmanSession\?\.fuel_truck \|\| ""\)\.toUpperCase\(\)/);
  assert.match(migration,/kpp_guard_fuelman_sonding_session_scope/);
  assert.match(migration,/kpp_guard_fuelman_mt_outbound_session_scope/);
});

test("Fuel Shift movement list is limited to the active FT and active period",()=>{
  assert.match(stock,/const scopedMovements=/);
  assert.match(stock,/row\.source_storage\|\|""\)\.toUpperCase\(\)===boundFt/);
  assert.match(stock,/row\.destination_storage\|\|""\)\.toUpperCase\(\)===boundFt/);
  assert.match(stock,/String\(sourceFromFuel\(row\)\|\|""\)\.toUpperCase\(\)===boundFt/);
  assert.match(migration,/drop policy if exists kpp_fuel_history_select/);
  assert.match(migration,/fs\.tanggal=fuel_history\.tanggal/);
});

test("Fuelman Closing locks new inputs; only management roles can revise",()=>{
  assert.match(stock,/applyFuelmanClosingLock\(c\.data\|\|\[\]\)/);
  assert.match(stock,/applyFuelmanClosingLock\(\[\{storage:ACTIVE_FUELMAN_SESSION\.fuel_truck\}\]\)/);
  assert.match(sounding,/sessionLocked/);
  assert.match(migration,/FT .* sudah Closing|Storage sumber .* sudah Closing/);
  assert.match(migration,/create policy kpp_stock_closing_update[\s\S]*?using \(public\.current_staff_role\(\) in \('gl','admin'\)\)/);
  assert.match(migration,/create policy kpp_fuelman_sessions_update[\s\S]*?using \(public\.current_staff_role\(\) in \('gl','admin','atasan'\)\)/);
});

test("Admin/GL keep global stock and movement visibility",()=>{
  for(const table of ["stock_opening","stock_closing","stock_movements","fuel_history"]){
    assert.match(migration,new RegExp("public\\.current_staff_role\\(\\) in \\('gl','admin','atasan'\\)"));
  }
  assert.match(migration,/public\.current_staff_role\(\) in \('gl','admin','atasan'\)/);
});
