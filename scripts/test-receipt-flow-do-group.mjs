import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=p=>fs.readFileSync(p,'utf8');
const page=read('stock.html'),api=read('daily-loss.js');
const migration=read('supabase/migrations/202612020001_fix_receipt_stock_quantity_from_sounding.sql');
test('receipt form requires shared DO reference and nominal qty with completion marker',()=>{
 for(const id of ['receiptReference','receiptDoQty','receiptDoFinal','receiptMeterStart','receiptMeterEnd'])assert.match(page,new RegExp('id="'+id+'"'));
 for(const v of ['10000','16000','24000'])assert.match(page,new RegExp('<option value="'+v+'">'));
 assert.match(page,/if\(!document_reference\)/);
 assert.match(page,/do_final=document\.getElementById\("receiptDoFinal"\)\.value==="true"/);
 assert.match(page,/qty:measurement\.tankQty/);
 assert.match(page,/destination_measured_qty:measurement\.tankQty/);
 assert.match(page,/measurement_loss_qty:measurement\.loss/);
 assert.match(page,/calculation_method:"RECEIPT_FLOWMETER_DO"/);
 assert.match(page,/rpcName=request\.payload\?\.calculation_method==="RECEIPT_FLOWMETER_DO"/);
 assert.match(page,/const soundingDelta=hasRawSounding/);
 assert.match(page,/Receiving Variance \(Flow Meter - Sonding\)/);
 assert.doesNotMatch(page,/LIHAT SUPPLY PER DO/);
});
test('new RPC is backward compatible and server computes authoritative sounding stock',()=>{
 assert.match(migration,/save_stock_receipt_do_safe/);
 assert.match(migration,/v_destination_qty:=round\(v_destination_liter_after-v_destination_liter_before,1\);/);
 assert.match(migration,/v_loss:=round\(v_transporter_qty-v_destination_qty,1\);/);
 assert.match(migration,/new\.qty IS DISTINCT FROM new\.destination_measured_qty/);
 assert.match(migration,/new\.destination_measured_qty IS DISTINCT FROM round\(new\.destination_liter_after - new\.destination_liter_before, 1\)/);
 assert.match(migration,/new\.measurement_loss_qty IS DISTINCT FROM round\(new\.transporter_measured_qty - new\.destination_measured_qty, 1\)/);
 assert.match(migration,/\) NOT VALID;/);
 assert.match(migration,/v_do_final := nullif\(trim\(coalesce\(p_payload->>'do_final',''\)\),''\)::boolean;/);
 assert.match(migration,/v_do_qty,v_do_final/);
 assert.match(migration,/CREATE OR REPLACE FUNCTION private\\.kpp_stock_system_qty/);
 assert.match(migration,/round\\(m\\.destination_liter_after-m\\.destination_liter_before,1\\)/);
 assert.match(migration,/v_current_qty\\+v_destination_qty > coalesce/);
 assert.match(migration,/destination_height_before in \\('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric\\)/);

 assert.match(migration,/kpp_guard_receipt_do_group/);
 assert.match(migration,/prior_receipt\.do_final IS TRUE/);
 assert.match(migration,/v_document_reference is null or v_do_qty is null or v_do_qty not in \(10000,16000,24000\) or v_do_final is null/);
 assert.doesNotMatch(migration,/DROP TABLE|DELETE FROM public\.stock_movements|UPDATE public\.stock_movements/i);
});
test('supply grouping does not reuse sounding difference or multiply DO by two destination posts',()=>{
 assert.match(api,/function calculateSupplyDO/);
 assert.match(api,/r\.jenis==='RECEIPT'&&r\.calculation_method==='RECEIPT_FLOWMETER_DO'/);
 assert.match(api,/const key=transporter\+'\|'\+document/);
 assert.match(api,/group\.flow\+=flow/);
 assert.match(api,/group\.final\+\+/);
 assert.match(api,/const totalDo=all\.reduce\(\(n,g\)=>n\+g\.doQty,0\)/);
 assert.match(api,/sign:'actual-minus-do'/);
 assert.match(api,/supply:calculateSupplyDO\(movements\.filter/);
});

test('working loss uses raw MT sounding delta for legacy DO receipts',async()=>{
 await import('../daily-loss.js');
 const result=globalThis.KPPDailyLoss.calculate({
  date:'2026-12-01',
  openings:[{tanggal:'2026-12-01',shift:1,storage:'MT01',qty:1000}],
  closings:[{tanggal:'2026-12-01',shift:1,storage:'MT01',actual_qty:1100}],
  movements:[{
   id:1,tanggal:'2026-12-01',shift:1,jenis:'RECEIPT',
   destination_storage:'MT01',qty:1000,destination_measured_qty:1000,
   destination_liter_before:100,destination_liter_after:150,
   calculation_method:'RECEIPT_FLOWMETER_DO'
  }],
  fuels:[],
  master:[{code:'MT01',active:true}]
 });
 assert.equal(result.workingByShift[1].status,'complete');
 assert.equal(result.workingByShift[1].qty,-50);
});
