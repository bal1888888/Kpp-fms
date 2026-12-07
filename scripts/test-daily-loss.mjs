import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const context=vm.createContext({});
const file='daily-loss.js';
if(fs.existsSync(file))vm.runInContext(fs.readFileSync(file,'utf8'),context);
const api=()=>{assert.ok(context.KPPDailyLoss,'daily loss helper must be available');return context.KPPDailyLoss;};
const date='2026-10-23';
function fixture(){return {date,master:[],
 openings:[{storage:'FT0073',shift:1,qty:410},{storage:'FT0073',shift:2,qty:1185}],
 closings:[{storage:'FT0073',shift:1,actual_qty:1185},{storage:'FT0073',shift:2,actual_qty:975}],
 movements:[{shift:1,jenis:'RECEIPT',destination_storage:'FT0073',transporter_measured_qty:1000,destination_measured_qty:990,qty:1000,transporter:'PT DKA',document_reference:'DO-22',do_qty_liter:10000,do_final:true,destination_liter_before:0,destination_liter_after:990,calculation_method:'RECEIPT_FLOWMETER_DO'}],
 fuels:[{shift:'Shift 1',fuel_truck:'FT0073',fuel:200},{shift:'Shift 2',fuel_truck:'FT0073',fuel:200}]};}
test('daily receipt loss and both-shift working loss have independent correct denominators',()=>{
 const r=api().calculate(fixture());
 assert.equal(r.supply.qty,-9000);assert.equal(r.supply.percent,-90);assert.equal(r.working.qty,-25);assert.equal(r.working.percent,-6.25);
 assert.equal(r.working.status,'complete');
 assert.match(api().reportText(r),/23\/10\/2026/);assert.match(api().reportText(r),/WORKING GAIN \/ LOSS = LOSS -25 LTR \(6,25%\)/);
});
test('copy report keeps working total and breaks out shift 1 and shift 2 with independent percentages',()=>{
 const r=api().calculate(fixture());
 const text=api().reportText(r);
 assert.match(text,/WORKING GAIN \/ LOSS = LOSS -25 LTR \(6,25%\)\n  SHIFT 1 = LOSS -15 LTR \(7,5%\)\n  SHIFT 2 = LOSS -10 LTR \(5%\)/);
 const f=fixture();f.closings[1].actual_qty=1005;
 const gain=api().reportText(api().calculate(f));
 assert.match(gain,/WORKING GAIN \/ LOSS = GAIN \+5 LTR \(1,25%\)/);
 assert.match(gain,/SHIFT 2 = GAIN \+20 LTR \(10%\)/);
 const missing=fixture();missing.closings.pop();
 const incomplete=api().reportText(api().calculate(missing));
 assert.match(incomplete,/WORKING GAIN \/ LOSS = Belum lengkap/);
 assert.match(incomplete,/SHIFT 1 = LOSS -15 LTR \(7,5%\)/);
 assert.match(incomplete,/SHIFT 2 = Belum lengkap/);
});
test('Supply signed gain is positive actual flow - DO and uses weighted DO denominator',()=>{
 const f=fixture();
 f.movements[0].transporter_measured_qty=10100;
 f.movements.push({shift:2,jenis:'RECEIPT',destination_storage:'FT0073',transporter_measured_qty:10050,destination_measured_qty:9030,qty:9030,destination_liter_before:0,destination_liter_after:9030,transporter:'PT DKA',document_reference:'DO-23',do_qty_liter:10000,do_final:true,calculation_method:'RECEIPT_FLOWMETER_DO'});
 f.closings[1].actual_qty+=9060;
 const r=api().calculate(f);
 assert.equal(r.supply.qty,150);assert.equal(r.supply.percent,0.75);
 assert.equal(r.working.qty,5);
 assert.match(api().reportText(r),/SUPPLY GAIN \/ LOSS = GAIN \+150 LTR \(0,75%\)/);
});
test('missing either shift, one tank, malformed values or duplicate snapshot is incomplete',()=>{
 for(const mutate of [f=>f.closings.pop(),f=>f.openings.pop(),f=>f.openings[0].qty=null,f=>f.closings[1].actual_qty='',f=>f.closings.push({...f.closings[0]}),f=>f.movements.push({shift:2,jenis:'TRANSFER',source_storage:'MT06',destination_storage:'FT0073',qty:10}),f=>f.fuels[0].shift=3,f=>f.fuels[0].fuel='oops']){
  const f=fixture();mutate(f);const r=api().calculate(f);assert.equal(r.working.status,'incomplete');assert.equal(r.working.qty,null);assert.equal(r.working.percent,null);
 }
});
test('legacy receipts or missing DO details stay incomplete, never silently zero or old sonding loss',()=>{
 const f=fixture();
 delete f.movements[0].do_qty_liter;
 assert.equal(api().calculate(f).supply.status,'incomplete');
 f.movements[0].do_qty_liter=10000;
 f.movements[0].do_final=false;
 assert.equal(api().calculate(f).supply.status,'incomplete');
 f.movements[0].do_final=true;
 assert.equal(api().calculate(f).supply.qty,-9000);
 delete f.movements[0].transporter_measured_qty;
 assert.equal(api().calculate(f).supply.status,'incomplete');
});
test('no receipts and no usage never invent a percentage or divide by zero',()=>{
 const f=fixture();f.movements=[];f.fuels=[];
 const r=api().calculate(f);assert.equal(r.supply.status,'empty');assert.equal(r.supply.percent,null);assert.equal(r.working.percent,null);
 assert.match(api().reportText(r),/Tidak ada penerimaan/);assert.doesNotMatch(api().reportText(r),/NaN|Infinity/);
});
test('measured transfer is counted once and duplicate fuel ignored; revised ledger wins over stored system qty',()=>{
 const f=fixture();
 f.openings.push({shift:1,storage:'MT01',qty:1000},{shift:2,storage:'MT01',qty:900});
 f.closings.push({shift:1,storage:'MT01',actual_qty:900},{shift:2,storage:'MT01',actual_qty:900});
 f.movements.push({shift:1,jenis:'TRANSFER',source_storage:'MT01',destination_storage:'FT0073',source_measured_qty:100,destination_measured_qty:95,qty:100});
 f.closings[0].actual_qty+=95;f.openings[1].qty+=95;f.closings[1].actual_qty+=95;
 f.fuels.push({...f.fuels[0],duplicate_of_id:42});f.closings[0].system_qty=999999;
 assert.equal(api().calculate(f).working.qty,-25);
 f.fuels.push({shift:2,fuel_truck:'FT0073',fuel:5});assert.equal(api().calculate(f).working.qty,-20);
});
test('historical FT codes and warehouse mapping supported; unmapped fuel blocks working total',()=>{
 const f=fixture();f.master=[{code:'FT0073',storage_type:'FT',warehouse:'WH FT02',active:false}];
 f.fuels[0].fuel_truck='';f.fuels[0].wh='FT02';assert.equal(api().calculate(f).working.qty,-25);
 f.fuels[0].wh='UNKNOWN';assert.equal(api().calculate(f).working.status,'incomplete');
});
function fakeDb(tables,errorTable){
 const calls=[];
 return {calls,from(table){const q={table,filters:[]};calls.push(q);return {
 select(columns){q.columns=columns;return this;},eq(k,v){q.filters.push([k,v]);return this;},order(k){q.order=k;return this;},
 async range(a,b){q.range=[a,b];return table===errorTable?{error:new Error('read failed')}:{data:(tables[table]||[]).slice(a,b+1)};}
 };}};
}
test('loader paginates ordered one-day reads and reuses already deduplicated fuel',async()=>{
 const f=fixture();const receipts=Array.from({length:501},(_,i)=>({...f.movements[0],document_reference:'DO-'+i}));
 const db=fakeDb({stock_opening:f.openings,stock_closing:f.closings,stock_movements:receipts});
 const r=await api().load(db,date,f.fuels,f.master);
 assert.equal(r.supply.qty,-4509000);assert.equal(db.calls.filter(x=>x.table==='stock_movements').length,2);
 for(const q of db.calls){assert.equal(q.order,'id');assert.deepEqual(q.filters,[['tanggal',date]]);assert.notEqual(q.columns,'*');}
 assert.equal(db.calls.some(x=>x.table==='fuel_history'),false);
});
test('query errors do not masquerade as zero loss',async()=>{
 await assert.rejects(()=>api().load(fakeDb({},'stock_closing'),date,[],[]),/read failed/);
 const r=api().unavailable(date,'Gagal memuat');assert.match(api().reportText(r),/Gagal memuat/);assert.equal(r.working.qty,null);
});
test('a tank present in either shift requires both daily snapshots in both shifts',()=>{
 const f=fixture();f.openings.push({shift:1,storage:'MT01',qty:500});f.closings.push({shift:1,storage:'MT01',actual_qty:500});
 const r=api().calculate(f);assert.equal(r.working.status,'incomplete');assert.equal(r.working.qty,null);
});
test('an active Master tank missing from both snapshots keeps Working Loss incomplete',()=>{
 const f=fixture();
 f.master=[{code:'FT0073',active:true},{code:'MT01',active:true}];
 const r=api().calculate(f);
 assert.equal(r.working.status,'incomplete');
 assert.equal(r.working.qty,null);
});
test('explicit missing FT cannot be silently replaced by warehouse fallback',()=>{
 const f=fixture();f.master=[{code:'FT0073',storage_type:'FT',warehouse:'WH FT02'}];
 f.fuels[0].fuel_truck='FT0999';f.fuels[0].wh='FT02';
 assert.equal(api().calculate(f).working.status,'incomplete');
});
function periodFixture(){
 const first=fixture(),second=fixture();
 for(const key of ['openings','closings','movements','fuels']){
  first[key].forEach(r=>r.tanggal='2026-10-22');second[key].forEach(r=>r.tanggal='2026-10-23');
 }
 // Day 2: flow 9000 vs DO 10000; working shifts independently retain original fixture math.
 second.movements[0].transporter_measured_qty=9000;second.movements[0].destination_measured_qty=8970;second.movements[0].destination_liter_after=8970;second.movements[0].document_reference='DO-23';
 second.fuels[0].fuel=800;second.fuels[1].fuel=100;
 second.closings[0].actual_qty=8560;second.openings[1].qty=8560;second.closings[1].actual_qty=8470;
 const result={startDate:'2026-10-22',endDate:'2026-10-23',master:[]};
 for(const key of ['openings','closings','movements','fuels'])result[key]=[...first[key],...second[key]];
 return result;
}
test('MTD preserves total and splits working shifts with weighted own-shift percentages',()=>{
 assert.equal(typeof api().calculatePeriod,'function');
 const r=api().calculatePeriod(periodFixture());
 assert.equal(r.supply.qty,-10000);assert.equal(r.supply.percent,-50);
 assert.equal(r.workingByShift[1].qty,-35);assert.equal(r.workingByShift[1].percent,-3.5);
 assert.equal(r.workingByShift[2].qty,0);assert.equal(r.workingByShift[2].percent,0);
 assert.equal(r.working.qty,-35);assert.equal(r.working.percent,-2.692308);
});
test('MTD incomplete shift does not hide the other shift or supply; total stays incomplete',()=>{
 const f=periodFixture();f.closings=f.closings.filter(r=>!(r.shift===2&&r.tanggal==='2026-10-23'));
 const r=api().calculatePeriod(f);
 assert.equal(r.workingByShift[1].qty,-35);assert.equal(r.workingByShift[1].status,'complete');
 assert.equal(r.workingByShift[2].qty,null);assert.match(r.workingByShift[2].note,/1\/2/);
 assert.equal(r.working.qty,null);assert.equal(r.supply.qty,-10000);
});
test('MTD missing whole day is incomplete, not a zero-loss day',()=>{
 const f=periodFixture();f.startDate='2026-10-21';const r=api().calculatePeriod(f);
 assert.equal(r.working.status,'incomplete');assert.equal(r.workingByShift[1].status,'incomplete');
 assert.match(r.workingByShift[1].note,/2\/3/);
});
test('MTD retains gain and unavailable percent with zero own-shift usage',()=>{
 const f=periodFixture();f.fuels=f.fuels.filter(r=>Number(r.shift)!==2 && r.shift!=='Shift 2');
 f.closings.filter(r=>r.shift===2).forEach(r=>r.actual_qty=99999);
 const r=api().calculatePeriod(f);assert.ok(r.workingByShift[2].qty>0);assert.equal(r.workingByShift[2].percent,null);
});
test('period loader pages three range queries and does not re-fetch existing fuel',async()=>{
 const f=periodFixture();const calls=[];
 const db={from(table){const q={table,filters:[]};calls.push(q);return {
 select(){return this;},gte(k,v){q.filters.push(['gte',k,v]);return this;},lte(k,v){q.filters.push(['lte',k,v]);return this;},order(k){q.order=k;return this;},async range(a,b){
 const rows=table==='stock_opening'?f.openings:table==='stock_closing'?f.closings:f.movements;return {data:rows.slice(a,b+1)};
 }};}};
 const r=await api().loadPeriod(db,f.startDate,f.endDate,f.fuels,f.master);
 assert.equal(r.working.qty,-35);assert.equal(calls.length,3);
 for(const q of calls){assert.equal(q.order,'id');assert.deepEqual(q.filters,[['gte','tanggal',f.startDate],['lte','tanggal',f.endDate]]);}
});
test('Dashboard combines MTD supply with H-1 working total and independent shifts',()=>{
 assert.equal(typeof api().calculateDashboard,'function');
 const r=api().calculateDashboard(periodFixture());
 assert.equal(r.supply.qty,-10000);assert.equal(r.supply.percent,-50);
 assert.equal(r.workingDate,'2026-10-23');
 // Dashboard keeps MTD aggregates separate from the selected H-1 daily result.
 assert.equal(r.working.qty,-35);assert.equal(r.working.percent,-2.692308);
 assert.equal(r.dailyWorking.qty,-10);
 assert.equal(r.dailyWorkingByShift[1].qty,-20);assert.equal(r.dailyWorkingByShift[1].percent,-2.5);
 assert.equal(r.dailyWorkingByShift[2].qty,10);assert.equal(r.dailyWorkingByShift[2].percent,10);
});
test('missing older closing does not hide completed H-1 working results',()=>{
 const f=periodFixture();f.closings=f.closings.filter(r=>r.tanggal===f.endDate);
 const r=api().calculateDashboard(f);
 assert.equal(r.working.status,'incomplete'); // MTD remains incomplete because an older day is missing.
 assert.equal(r.dailyWorking.status,'complete'); // H-1 is independently complete.
 assert.equal(r.dailyWorking.qty,-10);assert.equal(r.supply.qty,-10000);
});

test('one DO split across MT and FT uses DO only once; unfinished DO never generates fake loss',()=>{
 const basic={startDate:'2026-10-26',endDate:'2026-10-27',openings:[],closings:[],fuels:[],master:[]};
 const movements=[
  {tanggal:'2026-10-26',jenis:'RECEIPT',transporter:'PT. DKA',document_reference:'DO-100',
   do_qty_liter:16000,do_final:false,calculation_method:'RECEIPT_FLOWMETER_DO',destination_storage:'MT01',transporter_measured_qty:9600},
  {tanggal:'2026-10-27',jenis:'RECEIPT',transporter:'PT DKA',document_reference:'do-100',
   do_qty_liter:16000,do_final:true,calculation_method:'RECEIPT_FLOWMETER_DO',destination_storage:'FT0073',transporter_measured_qty:6350}
 ];
 const incomplete=api().calculatePeriod({...basic,movements:movements.slice(0,1)});
 assert.equal(incomplete.supply.status,'incomplete');
 const result=api().calculatePeriod({...basic,movements});
 assert.equal(result.supply.qty,-50);
 assert.equal(result.supply.base,16000);
 assert.equal(result.supply.percent,-0.3125);
 assert.match(api().reportText({date:'2026-10-27',supply:result.supply,working:{status:'incomplete',note:'Belum lengkap'},workingByShift:{}}),/LOSS -50 LTR \(0,31%\)/);
 movements[1].transporter_measured_qty=6500;
 assert.equal(api().calculatePeriod({...basic,movements}).supply.qty,100);
 assert.match(api().reportText({date:'2026-10-27',supply:api().calculatePeriod({...basic,movements}).supply,working:{status:'incomplete',note:'Belum lengkap'},workingByShift:{}}),/GAIN \+100 LTR \(0,63%\)/);
});
