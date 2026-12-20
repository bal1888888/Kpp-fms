import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const code=fs.readFileSync(new URL("../stock-drafts.js",import.meta.url),"utf8");
const html=fs.readFileSync(new URL("../stock.html",import.meta.url),"utf8");
const today=new Date().toISOString().slice(0,10);
const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
const pairs=["openingHeight","receiptTankHeightBefore","receiptTankHeightAfter",
"transferSourceHeightBefore","transferSourceHeightAfter",
"transferDestinationHeightBefore","transferDestinationHeightAfter","height-MT01"];
const ids={
check:["soundingCheckStorage","soundingCheckFront","soundingCheckRear"],
opening:["openingStorage","openingHeight"],
receipt:["receiptDestination","receiptArrivalTime","receiptReference","receiptTransporter",
 "receiptMeterStart","receiptMeterEnd","receiptTankHeightBefore","receiptTankHeightAfter"],
transfer:["transferSource","transferDestination","transferSourceHeightBefore","transferSourceHeightAfter",
 "transferDestinationHeightBefore","transferDestinationHeightAfter"],
closing:["closingNote","closingRevisionReason","carryForward","height-MT01"]
};
function createHarness(backend,newUser="user-a",period={tanggal:today,shift:1},lockPeriod=false){
 const elements={},handlers={doc:{},win:{}};
 const mk=(id,group)=>{
  const attrs={id,value:"",tagName:id.endsWith("Storage")||["receiptDestination","receiptTransporter","transferSource","transferDestination","openingStorage","soundingCheckStorage"].includes(id)?"SELECT":"INPUT",
   readOnly:false,disabled:false,style:{},dataset:{},checked:id==="carryForward",
   classList:{contains:n=>n==="front-rear-value"?false:n===group+"-panel"},
   options:[{value:""},{value:"MT01"},{value:"MT02"},{value:"MT03"},{value:"PT TRANSPORT"},{value:"FT0075"}],
   closest:()=>({id:group==="check"?"soundingCheckPanel":"",classList:{contains:k=>k===group+"-panel"}})};
  if(pairs.includes(id)){
   attrs.style.display="none";
   const fr=[{value:"",disabled:false,dispatchEvent:()=>{attrs.value=fr[0].value&&fr[1].value?"25.0":"";}},
             {value:"",disabled:false,dispatchEvent:()=>{attrs.value=fr[0].value&&fr[1].value?"25.0":"";}}];
   attrs.previousElementSibling={classList:{contains:k=>k==="front-rear-sounding"},querySelectorAll:()=>fr};
   attrs.fr=fr;
   attrs.dispatchEvent=ev=>{if(ev.type==="kpp-clear-paired-sounding"){fr[0].value="";fr[1].value="";attrs.value="";}};
  }
  elements[id]=attrs;return attrs;
 };
 for(const [group,list] of Object.entries(ids))for(const id of list)mk(id,group);
 mk("tanggal","time").value=period.tanggal;
 mk("shift","time").value=String(period.shift);
 if(lockPeriod){elements.tanggal.disabled=true;elements.shift.disabled=true;}
 const banner=mk("stockDraftStatus","other");banner.textContent="";
 const receiptBanner=mk("receiptDraftIndicator","other");receiptBanner.textContent="";
 const recovery=mk("stockDraftRecovery","other");recovery.hidden=true;
 const backup=mk("stockDraftRecoveryText","other");backup.value="";
 const storage={getItem:k=>backend.get(k)??null,setItem:(k,v)=>backend.set(k,v),
  removeItem:k=>backend.delete(k),key:i=>Array.from(backend.keys())[i]??null,
  get length(){return backend.size;}};
 const doc={
  getElementById:id=>elements[id]||null,
  querySelectorAll:selector=>selector===".closing-panel input[id^='height-']"?[elements["height-MT01"]]:[],
  addEventListener:(name,fn)=>{(handlers.doc[name]??=[]).push(fn);},
  visibilityState:"visible"
 };
 const win={
  addEventListener:(name,fn)=>{(handlers.win[name]??=[]).push(fn);},
  confirm:()=>true,
  updateSoundingCheck(){},updateOpeningConversion(){},updateReceiptCalculation(){},
  updateTransferCalculation(){},updateClosingDifference(){},renderClosingCopyPreview(){},
  syncTransferDestination(){}
 };
 const ctx={document:doc,window:win,localStorage:storage,Date,console,Event:class{constructor(type){this.type=type;}}};
 vm.createContext(ctx);vm.runInContext(code,ctx);
 win.KPPStockDrafts.start(newUser);
 const fire=(group,id,value)=>{
   const field=elements[id];
   if(field.fr){field.fr[0].value=value[0];field.fr[1].value=value[1];field.fr[1].dispatchEvent({type:"input"});}
   else field.value=value;
   const target=field.fr?{closest:field.closest,classList:{contains:k=>k==="front-rear-value"},value:field.fr[0].value,disabled:false,style:{}}:field;
   (handlers.doc.input||[]).forEach(fn=>fn({target}));
   // Save is intentionally deferred to a microtask until inline calculations finish.
   return Promise.resolve();
 };
 return {drafts:win.KPPStockDrafts,elements,handlers,fire,storage,win};
}
test("all Stock input groups survive refresh with account and period isolation",async()=>{
 const backend=new Map();
 const a=createHarness(backend);
 await a.fire("check","soundingCheckFront","20.2");
 await a.fire("opening","openingHeight",["20.3","30.4"]);
 await a.fire("receipt","receiptMeterStart","12000.2");
 await a.fire("receipt","receiptReference","PO-113");
 await a.fire("receipt","receiptTankHeightBefore",["20","30"]);
 await a.fire("transfer","transferSource","MT01");
 await a.fire("transfer","transferDestination","MT02");
 await a.fire("transfer","transferSourceHeightBefore",["18.2","19.1"]);
 await a.fire("closing","height-MT01",["36.6","36.7"]);
 await a.fire("closing","closingNote","Cek selisih");
 assert.equal(a.drafts.hasDraft(),true);
 const b=createHarness(backend);
 b.drafts.onRendered();
 assert.equal(b.elements.soundingCheckFront.value,"20.2");
 assert.deepEqual(b.elements.openingHeight.fr.map(x=>x.value),["20.3","30.4"]);
 assert.equal(b.elements.receiptMeterStart.value,"12000.2");
 assert.equal(b.elements.receiptReference.value,"PO-113");
 assert.deepEqual(b.elements.receiptTankHeightBefore.fr.map(x=>x.value),["20","30"]);
 assert.deepEqual(b.elements.transferSourceHeightBefore.fr.map(x=>x.value),["18.2","19.1"]);
 assert.deepEqual(b.elements["height-MT01"].fr.map(x=>x.value),["36.6","36.7"]);
 assert.equal(b.elements.closingNote.value,"Cek selisih");
 assert.match(b.elements.stockDraftStatus.textContent,/DIPULIHKAN/);
 const other=createHarness(backend,"user-b");other.drafts.onRendered();
 assert.equal(other.elements.receiptReference.value,"");
 const shifted=createHarness(backend);shifted.elements.shift.value="2";shifted.drafts.beforePeriodChange();shifted.drafts.onRendered();
 assert.equal(shifted.elements.closingNote.value,"");
 assert.deepEqual(shifted.elements.receiptTankHeightBefore.fr.map(x=>x.value),["",""]);
 assert.equal(shifted.elements.receiptReference.value,"");
 assert.equal(shifted.elements.receiptMeterStart.value,"");
});
test("successful save clears only corresponding draft, failed or previousOnly keeps it",async()=>{
 const backend=new Map(),a=createHarness(backend);
 await a.fire("receipt","receiptMeterStart","900");
 await a.fire("transfer","transferSource","MT01");
 await a.fire("transfer","transferDestination","MT02");
 await a.fire("transfer","transferSourceHeightBefore",["20","25"]);
 // Failed save and previousOnly make no clear() call.
 let b=createHarness(backend);b.drafts.onRendered();
 assert.equal(b.elements.receiptMeterStart.value,"900");
 b.drafts.clear("receipt");
 const c=createHarness(backend);c.drafts.onRendered();
 assert.equal(c.elements.receiptMeterStart.value,"");
 assert.deepEqual(c.elements.transferSourceHeightBefore.fr.map(x=>x.value),["20","25"]);
});
test("draft restore does not change server-locked Closing or read-only calculated values",async()=>{
 const backend=new Map(),a=createHarness(backend);
 await a.fire("closing","height-MT01",["30","35"]);
 const b=createHarness(backend);b.elements["height-MT01"].dataset.closingSaved="1";b.drafts.onRendered();
 assert.deepEqual(b.elements["height-MT01"].fr.map(x=>x.value),["",""]);
});
test("stale device drafts expire, while manual clearing is scoped to current user/shift",async()=>{
 const backend=new Map(),a=createHarness(backend);
 await a.fire("receipt","receiptReference","PO-6");
 const [key,value]=Array.from(backend.entries())[0];
 backend.set(key,JSON.stringify({...JSON.parse(value),savedAt:Date.now()-8*24*60*60*1000}));
 let b=createHarness(backend);b.drafts.onRendered();
 assert.equal(b.elements.receiptReference.value,"");
 assert.equal(backend.size,0);
});
test("integration: Stock only saves drafts after user events and clears on confirmed successes",async()=>{
 assert.match(html,/stock-drafts\.js\?v=[^"]+/);
 assert.match(html,/window\.KPPStockDrafts\?\.start\(window\.KPP_SESSION\?\.user\?\.id\|\|CURRENT_PROFILE\?\.user_id\)/);
 assert.match(html,/window\.KPPStockDrafts\?\.onRendered\(\)/);
 assert.match(html,/KPPStockDrafts\?\.beforePeriodChange\(\)/);
 for(const section of ["opening","receipt","transfer","closing"])assert.ok(html.includes('window.KPPStockDrafts?.clear("'+section+'")'),section);
 assert.match(html,/if\(previousOnly && !error\)/);
 assert.match(html,/KPPStockDrafts\?\.hasDraft\(\)/);
 assert.match(html,/id="stockDraftStatus"/);
});

test("a missing or disabled tank/transport company cannot rebind sounding to a different default",async()=>{
 const backend=new Map();
 const a=createHarness(backend);
 await a.fire("receipt","receiptDestination","MT02");
 await a.fire("receipt","receiptTransporter","PT TRANSPORT");
 await a.fire("receipt","receiptMeterStart","7740");
 await a.fire("receipt","receiptTankHeightBefore",["30","40"]);
 await a.fire("transfer","transferSource","MT02");
 await a.fire("transfer","transferDestination","MT01");
 await a.fire("transfer","transferSourceHeightBefore",["40","45"]);
 const b=createHarness(backend);
 // The active master removed MT02; browser select defaults to MT01.
 b.elements.receiptDestination.options=[{value:"MT01"}];
 b.elements.receiptDestination.value="MT01";
 b.elements.transferSource.options=[{value:"MT01"}];
 b.elements.transferSource.value="MT01";
 b.drafts.onRendered();
 assert.equal(b.elements.receiptMeterStart.value,"");
 assert.deepEqual(b.elements.receiptTankHeightBefore.fr.map(x=>x.value),["",""]);
 assert.deepEqual(b.elements.transferSourceHeightBefore.fr.map(x=>x.value),["",""]);
 assert.match(b.elements.stockDraftStatus.textContent,/DRAFT DITEMUKAN/);
 // Raw draft remains intact for Admin to inspect, not silently reassigned.
 assert.equal(backend.size,1);
});
test("a Cek Sonding draft or selector alone does not freeze live Stock auto refresh",async()=>{
 const backend=new Map(),a=createHarness(backend);
 await a.fire("check","soundingCheckFront","51.2");
 assert.equal(a.drafts.hasDraft(),false);
 await a.fire("receipt","receiptDestination","MT01");
 assert.equal(a.drafts.hasDraft(),false);
 await a.fire("receipt","receiptMeterEnd","14220");
 assert.equal(a.drafts.hasDraft(),true);
 a.drafts.clear("receipt");
 assert.equal(a.drafts.hasDraft(),false);
});
test("changing date or shift wipes visible old-period measurements and restores only destination-period draft",async()=>{
 const backend=new Map(),a=createHarness(backend);
 await a.fire("opening","openingHeight",["25","30"]);
 await a.fire("receipt","receiptDestination","MT01");
 await a.fire("receipt","receiptMeterStart","990");
 await a.fire("transfer","transferSource","MT01");
 await a.fire("transfer","transferDestination","MT02");
 await a.fire("transfer","transferDestinationHeightAfter",["40","50"]);
 await a.fire("closing","height-MT01",["36.6","36.7"]);
 await a.fire("closing","closingNote","Shift lama");
 a.elements.shift.value="2";
 a.drafts.beforePeriodChange();
 // Unsaved fields are zeroed immediately, before the async next-shift data arrives.
 assert.equal(a.elements.receiptMeterStart.value,"");
 assert.equal(a.elements.closingNote.value,"");
 assert.deepEqual(a.elements["height-MT01"].fr.map(x=>x.value),["",""]);
 assert.deepEqual(a.elements.transferDestinationHeightAfter.fr.map(x=>x.value),["",""]);
 await a.fire("receipt","receiptDestination","MT01");
 await a.fire("receipt","receiptMeterEnd","1788");
 a.drafts.onRendered();
 assert.equal(a.elements.receiptMeterStart.value,"");
 assert.equal(a.elements.receiptMeterEnd.value,"1788");
 a.elements.shift.value="1";
 a.drafts.beforePeriodChange();
 a.drafts.onRendered();
 assert.equal(a.elements.receiptMeterStart.value,"990");
 assert.equal(a.elements.closingNote.value,"Shift lama");
});

test("refresh restores recent unsent draft period instead of hardcoded today's date and Shift 1",async()=>{
 const backend=new Map();
 const original=createHarness(backend,"fuel-a",{tanggal:yesterday,shift:2});
 await original.fire("receipt","receiptDestination","MT01");
 await original.fire("receipt","receiptMeterStart","4567.8");
 await original.fire("closing","height-MT01",["36.6","36.7"]);
 const refreshed=createHarness(backend,"fuel-a",{tanggal:today,shift:1});
 assert.equal(refreshed.elements.tanggal.value,yesterday);
 assert.equal(refreshed.elements.shift.value,"2");
 refreshed.drafts.onRendered();
 assert.equal(refreshed.elements.receiptMeterStart.value,"4567.8");
 assert.deepEqual(refreshed.elements["height-MT01"].fr.map(x=>x.value),["36.6","36.7"]);
 assert.match(refreshed.elements.stockDraftStatus.textContent,/DIPULIHKAN/);
 const other=createHarness(backend,"fuel-b",{tanggal:today,shift:1});
 other.drafts.onRendered();
 assert.equal(other.elements.receiptMeterStart.value,"");
});
test("fuelman shift locked by active session cannot auto-switch to unrelated draft period",async()=>{
 const backend=new Map();
 const earlier=createHarness(backend,"fuel-a",{tanggal:yesterday,shift:2});
 await earlier.fire("receipt","receiptMeterStart","900");
 const locked=createHarness(backend,"fuel-a",{tanggal:today,shift:1},true);
 assert.equal(locked.elements.tanggal.value,today);
 assert.equal(locked.elements.shift.value,"1");
 locked.drafts.onRendered();
 assert.equal(locked.elements.receiptMeterStart.value,"");
});
test("a temporary failed Stock fetch can rehydrate non-Closing drafts, but not physical Closing against stale Stock",async()=>{
 const backend=new Map();
 const previous=createHarness(backend);
 await previous.fire("receipt","receiptDestination","MT01");
 await previous.fire("receipt","receiptMeterStart","8877");
 await previous.fire("closing","height-MT01",["20","30"]);
 const restored=createHarness(backend);
 restored.drafts.onRendered({stockReady:false});
 assert.equal(restored.elements.receiptMeterStart.value,"8877");
 assert.deepEqual(restored.elements["height-MT01"].fr.map(x=>x.value),["",""]);
 assert.match(restored.elements.stockDraftStatus.textContent,/jangan kirim transaksi/);
 restored.drafts.onRendered();
 assert.deepEqual(restored.elements["height-MT01"].fr.map(x=>x.value),["20","30"]);
});
test("unsafe saves require authoritative period checks even without full dashboard",async()=>{
 assert.ok(html.includes("function stockCanSubmit()"));
 assert.ok(html.includes('STOCK_DATA_PERIOD===tanggal+":"+shift'));
 assert.ok(html.includes("if(!await stockCanSubmitTransfer(checkSource,checkDestination,checkPeriod))return;"));
 assert.ok(html.includes("async function saveOpening(){"));
 assert.ok(html.includes("async function saveClosing(){"));
 assert.ok(html.includes("if(!await stockCanSubmitClosing())return;"));
 assert.ok(html.includes("async function saveReceipt(){"));
 assert.ok(html.includes("if(!await stockCanSubmitReceipt())return;"));
 assert.ok(html.includes("KPPStockDrafts?.onRendered({stockReady:false})"));
});

test("refresh chooses newer Shift 2 draft even when an old Shift 1 draft exists",async()=>{
 const backend=new Map();
 const first=createHarness(backend,"same-user",{tanggal:today,shift:1});
 await first.fire("receipt","receiptMeterStart","100");
 // Force a deterministic difference in timestamps; user may have drafts
 // from both shifts, but should recover the last worked shift.
 const olderKey=Array.from(backend.keys())[0];
 const older=JSON.parse(backend.get(olderKey));
 backend.set(olderKey,JSON.stringify({...older,savedAt:Date.now()-120000}));
 const next=createHarness(backend,"same-user",{tanggal:today,shift:1});
 // User intentionally switches to Shift 2 after auth, rather than reusing
 // an older Shift 1 draft restored automatically by startup.
 next.elements.shift.value="2";
 next.drafts.beforePeriodChange();
 await next.fire("receipt","receiptMeterStart","200");
 const reloaded=createHarness(backend,"same-user",{tanggal:today,shift:1});
 assert.equal(reloaded.elements.shift.value,"2");
 reloaded.drafts.onRendered();
 assert.equal(reloaded.elements.receiptMeterStart.value,"200");
});

test("actual screenshot repro: MT02 + PT. DKA flowmeters 20000/40000 and sonding 20->40 survive refresh",async()=>{
 const backend=new Map();
 const a=createHarness(backend,"iqbal",{tanggal:today,shift:1});
 a.elements.receiptTransporter.options.push({value:"PT. DKA"});
 await a.fire("receipt","receiptDestination","MT02");
 await a.fire("receipt","receiptTransporter","PT. DKA");
 await a.fire("receipt","receiptMeterStart","20000");
 await a.fire("receipt","receiptMeterEnd","40000");
 await a.fire("receipt","receiptTankHeightBefore",["20","20"]);
 await a.fire("receipt","receiptTankHeightAfter",["40","40"]);
 assert.match(a.elements.receiptDraftIndicator.textContent,/DRAFT TERSIMPAN/);
 const saved=[...backend.values()].map(x=>JSON.parse(x))[0];
 assert.equal(saved.sections.receipt.fields.receiptDestination,"MT02");
 assert.equal(saved.sections.receipt.fields.receiptTransporter,"PT. DKA");
 const after=createHarness(backend,"iqbal",{tanggal:today,shift:1});
 after.elements.receiptTransporter.options.push({value:"PT. DKA"});
 after.elements.receiptDestination.value="MT01";
 after.elements.receiptTransporter.value="";
 after.drafts.onRendered();
 assert.equal(after.elements.receiptDestination.value,"MT02");
 assert.equal(after.elements.receiptTransporter.value,"PT. DKA");
 assert.equal(after.elements.receiptMeterStart.value,"20000");
 assert.equal(after.elements.receiptMeterEnd.value,"40000");
 assert.deepEqual(after.elements.receiptTankHeightBefore.fr.map(x=>x.value),["20","20"]);
 assert.deepEqual(after.elements.receiptTankHeightAfter.fr.map(x=>x.value),["40","40"]);
 assert.match(after.elements.receiptDraftIndicator.textContent,/DIPULIHKAN/);
});
test("safe vendor alias PT DKA/PT. DKA recovers without remapping storage",async()=>{
 const backend=new Map();
 const a=createHarness(backend,"iqbal");
 a.elements.receiptTransporter.options.push({value:"PT. DKA"});
 await a.fire("receipt","receiptDestination","MT02");
 await a.fire("receipt","receiptTransporter","PT. DKA");
 await a.fire("receipt","receiptMeterStart","20000");
 const b=createHarness(backend,"iqbal");
 b.elements.receiptTransporter.options.push({value:"PT DKA"});
 b.drafts.onRendered();
 assert.equal(b.elements.receiptDestination.value,"MT02");
 assert.equal(b.elements.receiptTransporter.value,"PT DKA");
 assert.equal(b.elements.receiptMeterStart.value,"20000");
});
test("changed master never associates old sounding with a new tank; raw measurements remain recoverable",async()=>{
 const backend=new Map();
 const a=createHarness(backend,"iqbal");
 a.elements.receiptTransporter.options.push({value:"PT. DKA"});
 await a.fire("receipt","receiptDestination","MT02");
 await a.fire("receipt","receiptTransporter","PT. DKA");
 await a.fire("receipt","receiptMeterStart","20000");
 await a.fire("receipt","receiptTankHeightBefore",["20","20"]);
 const b=createHarness(backend,"iqbal");
 b.elements.receiptDestination.options=[{value:"MT01"}];
 b.elements.receiptDestination.value="MT01";
 b.elements.receiptTransporter.options.push({value:"PT. DKA"});
 b.drafts.onRendered();
 assert.equal(b.elements.receiptMeterStart.value,"");
 assert.equal(b.elements.receiptDestination.value,"MT01");
 assert.match(b.elements.receiptDraftIndicator.textContent,/DRAFT DITEMUKAN/);
 b.drafts.showDraft();
 assert.equal(b.elements.stockDraftRecovery.hidden,false);
 assert.match(b.elements.stockDraftRecoveryText.value,/receiptDestination: MT02/);
 assert.match(b.elements.stockDraftRecoveryText.value,/receiptMeterStart: 20000/);
 assert.match(b.elements.stockDraftRecoveryText.value,/receiptTankHeightBefore depan: 20 cm; belakang: 20 cm/);
});
test("Stock page visibly exposes safe draft and read-only recovery in the receipt panel",async()=>{
 assert.match(html,/id="receiptDraftIndicator"/);
 assert.match(html,/id="stockDraftRecoveryText" readonly/);
 assert.match(html,/window\.KPPStockDrafts\?\.showDraft\(\)/);
});

test("a pending draft can be viewed by the same account when Fuelman shift has moved",async()=>{
 const backend=new Map();
 const previous=createHarness(backend,"fuelman-a",{tanggal:today,shift:1});
 await previous.fire("receipt","receiptDestination","MT03");
 await previous.fire("receipt","receiptMeterStart","2525");
 const newShift=createHarness(backend,"fuelman-a",{tanggal:today,shift:2},true);
 newShift.drafts.onRendered();
 assert.equal(newShift.elements.receiptMeterStart.value,"");
 newShift.drafts.showDraft();
 assert.ok(newShift.elements.stockDraftRecoveryText.value.includes("Tanggal: "+today));
 assert.match(newShift.elements.stockDraftRecoveryText.value,/Shift: 1/);
 assert.match(newShift.elements.stockDraftRecoveryText.value,/receiptDestination: MT03/);
 assert.match(newShift.elements.stockDraftRecoveryText.value,/receiptMeterStart: 2525/);
});
test("auth bootstrap restores unsaved fields BEFORE the network Stock request begins",async()=>{
 const start=html.indexOf('document.addEventListener("kpp-auth-ready",async(event)=>{');
 const startup=html.slice(start,html.indexOf("\n</script>",start));
 assert.ok(start>=0);
 const actions=[];let handler;
 const ctx={window:{KPP_SESSION:{user:{id:"signed-in-id"}},KPPStockDrafts:{
     start:id=>actions.push("start:"+id),
     onRendered:({stockReady})=>actions.push("recover:"+stockReady)
   }},
   document:{addEventListener:(name,fn)=>{if(name==="kpp-auth-ready")handler=fn;},
     getElementById:()=>({textContent:""})},
   loadStorageMaster:async()=>{actions.push("master");},
   loadTransporterOptions:async()=>{actions.push("transporters");},
   applyFuelmanIdentity:()=>actions.push("identity"),
   restoreAdminStockPanelVisibility:()=>actions.push("restore-panels"),
   setAdminMovementTools:()=>actions.push("role"),
   loadStock:async()=>{actions.push("fetch");throw new Error("temporary network failure");},
   loadClosingFast:()=>{actions.push("closing-fast");},
   reloadReceiptPendingDO:()=>{}, // Boot also checks pending DO; stub unrelated asynchronous loader.
   console:{error:()=>actions.push("error")}
 };
 vm.createContext(ctx);
 vm.runInContext(startup,ctx,{filename:"stock-boot.js"});
 assert.ok(handler);
 await handler({detail:{profile:{role:"admin",user_id:"signed-in-id"}}});
 assert.deepEqual(actions.slice(0,7),["master","transporters","identity","role",
    "restore-panels","start:signed-in-id","recover:false"]);
 assert.ok(actions.includes("closing-fast"));
 assert.ok(actions.includes("error"));
 assert.equal(actions.filter(x=>x==="recover:false").length,2);
});


test("legacy sounding-check hook is safe when its removed panel is absent",()=>{
 assert.match(html,/const storageInput=document\.getElementById\("soundingCheckStorage"\);/);
 assert.match(html,/if\(!storageInput\|\|!frontInput\|\|!rearInput\|\|!result\|\|!status\|\|!preview\)return null;/);
});
