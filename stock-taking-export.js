/* KPP-FMS Stock Taking Excel Export v1
 * Read-only export. No database writes.
 */
(function(){
  "use strict";
  const $ = id => document.getElementById(id);
  const num = v => v===null || v===undefined || v==="" ? 0 : (Number(v)||0);
  const round1 = v => Math.round((num(v)+Number.EPSILON)*10)/10;
  const text = v => v===null || v===undefined || v==="" ? "-" : String(v);
  const timeKey = v => String(v||"").slice(0,8);
  const dateLabel = v => {
    const p=String(v||"").split("-");
    return p.length===3 ? p[2]+"-"+p[1]+"-"+p[0] : text(v);
  };
  function addTitle(ws,title,lastCol,sub){
    ws.mergeCells(1,1,1,lastCol); ws.getCell(1,1).value="PT. KALIMANTAN PRIMA PERSADA";
    ws.getCell(1,1).font={bold:true,size:16,color:{argb:"FF0F766E"}};
    ws.getCell(1,1).alignment={horizontal:"center"};
    ws.mergeCells(2,1,2,lastCol); ws.getCell(2,1).value=title;
    ws.getCell(2,1).font={bold:true,size:13,color:{argb:"FFFFFFFF"}};
    ws.getCell(2,1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF0F172A"}};
    ws.getCell(2,1).alignment={horizontal:"center"};
    ws.mergeCells(3,1,3,lastCol); ws.getCell(3,1).value=sub;
    ws.getCell(3,1).font={italic:true,size:10,color:{argb:"FF475569"}};
    ws.getRow(1).height=25; ws.getRow(2).height=23;
  }
  function styleHeader(row){
    row.eachCell(c=>{c.font={bold:true,color:{argb:"FFFFFFFF"}};c.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF334155"}};c.alignment={vertical:"middle",horizontal:"center",wrapText:true};c.border={bottom:{style:"thin",color:{argb:"FFCBD5E1"}}};});
    row.height=32;
  }
  function styleBody(ws,from,to,cols){
    for(let r=from;r<=to;r++){
      ws.getRow(r).eachCell(c=>{
        c.alignment={vertical:"center",wrapText:true};
        c.border={bottom:{style:"hair",color:{argb:"FFE2E8F0"}}};
        if(r%2===0)c.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF8FAFC"}};
      });
    }
    for(let c=1;c<=cols;c++) ws.getColumn(c).width=Math.max(ws.getColumn(c).width||10,12);
  }
  function setWidths(ws,widths){widths.forEach((w,i)=>ws.getColumn(i+1).width=w);}
  function fuelStorage(row,storageRows){
    const ft=String(row.fuel_truck||"").trim().toUpperCase();
    const direct=storageRows.find(x=>x.storage_type==="FT" && x.code===ft);
    if(direct)return direct.code;
    const wh=window.KPPStorage?.normalizeWarehouse(row.wh)||String(row.wh||"").trim().toUpperCase();
    const match=storageRows.find(x=>x.storage_type==="FT" && (window.KPPStorage?.whCode(x)||"")===wh);
    return match?.code||"";
  }
  function movementQty(row,field){return row[field]!==null && row[field]!==undefined ? num(row[field]) : num(row.qty);}
  function excelDate(date,time){
    const p=String(date||"").split("-").map(Number),t=String(time||"00:00:00").split(":").map(Number);
    if(p.length!==3||!p.every(Number.isFinite))return text(date)+" "+text(time);
    return new Date(Date.UTC(p[0],p[1]-1,p[2],t[0]||0,t[1]||0,t[2]||0));
  }
  function previousOperationalDate(value){
    const parts=String(value||"").split("-").map(Number);
    if(parts.length!==3||!parts.every(Number.isFinite))return "";
    const d=new Date(parts[0],parts[1]-1,parts[2]);
    d.setDate(d.getDate()-1);
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  }
  let EXCELJS_LOAD_PROMISE=null;
  function loadExcelJs(){
    if(window.ExcelJS)return Promise.resolve(window.ExcelJS);
    if(EXCELJS_LOAD_PROMISE)return EXCELJS_LOAD_PROMISE;
    EXCELJS_LOAD_PROMISE=new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      script.src="https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js";
      script.async=true;
      script.onload=()=>window.ExcelJS?resolve(window.ExcelJS):reject(new Error("ExcelJS tidak tersedia"));
      script.onerror=()=>reject(new Error("Library Excel gagal dimuat. Periksa koneksi internet."));
      document.head.appendChild(script);
    }).catch(error=>{EXCELJS_LOAD_PROMISE=null;throw error;});
    return EXCELJS_LOAD_PROMISE;
  }
  async function fetchPeriod(table,date,shift){
    const {data,error}=await db.from(table).select("*").eq("tanggal",date).eq("shift",shift);
    if(error)throw new Error("Gagal membaca "+table+": "+error.message);
    return data||[];
  }
  function buildBalances(storageRows,opening,movements,fuel,closing){
    const map={};
    storageRows.forEach(s=>map[s.code]={code:s.code,name:s.display_name||s.code,opening:null,receipt:0,transferIn:0,transferOut:0,usage:0,book:null,actual:null,diff:null,capacity:num(s.nominal_capacity_liter)});
    opening.forEach(r=>{if(map[r.storage])map[r.storage].opening=num(r.qty);});
    Object.values(map).forEach(x=>{if(x.opening!==null)x.book=x.opening;});
    movements.forEach(r=>{
      if(r.jenis==="RECEIPT" && map[r.destination_storage]){
        const q=movementQty(r,"destination_measured_qty");map[r.destination_storage].receipt+=q;
        if(map[r.destination_storage].book!==null)map[r.destination_storage].book+=q;
      }
      if(r.jenis==="TRANSFER"){
        const sq=movementQty(r,"source_measured_qty"),dq=movementQty(r,"destination_measured_qty");
        if(map[r.source_storage]){map[r.source_storage].transferOut+=sq;if(map[r.source_storage].book!==null)map[r.source_storage].book-=sq;}
        if(map[r.destination_storage]){map[r.destination_storage].transferIn+=dq;if(map[r.destination_storage].book!==null)map[r.destination_storage].book+=dq;}
      }
    });
    fuel.forEach(r=>{
      const source=fuelStorage(r,storageRows);
      if(source&&map[source]){map[source].usage+=num(r.fuel);if(map[source].book!==null)map[source].book-=num(r.fuel);}
    });
    closing.forEach(r=>{if(map[r.storage]){map[r.storage].actual=r.actual_qty===null?null:num(r.actual_qty);map[r.storage].diff=map[r.storage].actual===null||map[r.storage].book===null?null:round1(map[r.storage].actual-map[r.storage].book);}});
    return Object.values(map);
  }
  function addSummarySheet(wb,name,title,date,shift,storageRows,opening,movements,fuel,closing){
    const rows=buildBalances(storageRows,opening,movements,fuel,closing);
    const ws=wb.addWorksheet(name,{
      views:[{state:"frozen",ySplit:5,xSplit:1,showGridLines:false}],
      properties:{tabColor:{argb:"FF0F766E"}}
    });
    addTitle(ws,title,11,"Tanggal: "+dateLabel(date)+" | Shift: "+shift+" | Volume dalam liter (L)");
    ws.getRow(1).height=28;
    ws.getRow(2).height=27;
    ws.getRow(3).height=21;
    ws.getRow(3).getCell(1).alignment={horizontal:"center",vertical:"middle"};
    const headers=["STORAGE","KAPASITAS (L)","STOCK OPENING (L)","PENERIMAAN (L)","TRANSFER MASUK (L)","TRANSFER KELUAR (L)","PEMAKAIAN (L)","STOCK SISTEM (L)","STOCK AKTUAL (L)","SELISIH AKTUAL - SISTEM (L)","CATATAN"];
    ws.addRow([]);
    ws.addRow(headers);
    const header=ws.getRow(5);
    styleHeader(header);
    header.height=42;
    const headerBands={
      1:"FF0F766E",2:"FF1E3A5F",3:"FF1E3A5F",4:"FF0F766E",
      5:"FF256D85",6:"FF256D85",7:"FFB45309",8:"FF1D4ED8",
      9:"FF0F766E",10:"FFB45309",11:"FF475569"
    };
    header.eachCell((cell,col)=>{
      cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:headerBands[col]||"FF334155"}};
      cell.font={bold:true,color:{argb:"FFFFFFFF"},size:10};
      cell.alignment={vertical:"middle",horizontal:"center",wrapText:true};
      cell.border={
        top:{style:"medium",color:{argb:"FF0B2538"}},
        bottom:{style:"medium",color:{argb:"FF0F766E"}},
        left:{style:"thin",color:{argb:"FFCBD5E1"}},
        right:{style:"thin",color:{argb:"FFCBD5E1"}}
      };
    });
    rows.forEach((r,i)=>{
      const n=i+6;
      ws.addRow([r.code,r.capacity,r.opening,r.receipt,r.transferIn,r.transferOut,r.usage,
        r.opening===null?null:{formula:`C${n}+D${n}+E${n}-F${n}-G${n}`},
        r.actual,r.diff,r.opening===null?"Saldo sistem tidak dihitung tanpa opening":"" ]);
    });
    const totalRow=rows.length+6;
    ws.addRow(["TOTAL", {formula:`SUM(B6:B${totalRow-1})`},{formula:`SUM(C6:C${totalRow-1})`},{formula:`SUM(D6:D${totalRow-1})`},{formula:`SUM(E6:E${totalRow-1})`},{formula:`SUM(F6:F${totalRow-1})`},{formula:`SUM(G6:G${totalRow-1})`},{formula:`SUM(H6:H${totalRow-1})`},{formula:`SUM(I6:I${totalRow-1})`},{formula:`SUM(J6:J${totalRow-1})`},""]);
    setWidths(ws,[13,15,17,15,16,16,15,16,16,20,36]);
    styleBody(ws,6,totalRow,11);
    for(let row=6;row<=totalRow;row++){
      const current=ws.getRow(row);
      current.height=row===totalRow?28:25;
      current.eachCell((cell,col)=>{
        const isTotal=row===totalRow;
        const isFT=row<totalRow&&String(rows[row-6]?.code||"").startsWith("FT");
        cell.border={
          top:{style:isTotal?"medium":"thin",color:{argb:isTotal?"FF0F766E":"FFD6E0EA"}},
          bottom:{style:isTotal?"double":"thin",color:{argb:isTotal?"FF0F766E":"FFD6E0EA"}},
          left:{style:"thin",color:{argb:"FFE2E8F0"}},
          right:{style:"thin",color:{argb:"FFE2E8F0"}}
        };
        if(!isTotal&&row%2===1)cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF0F7FA"}};
        if(!isTotal&&isFT&&col===1){
          cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFE0F2FE"}};
          cell.font={bold:true,color:{argb:"FF075985"}};
        }
        if(!isTotal&&!isFT&&row<totalRow&&col===1){
          cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFE6FFFB"}};
          cell.font={bold:true,color:{argb:"FF115E59"}};
        }
        cell.alignment={vertical:"middle",horizontal:col===1||col>=11?"left":"right",wrapText:true};
        if(col===1)cell.font={bold:row===totalRow,color:{argb:"FF0F172A"}};
      });
    }
    for(let col=2;col<=10;col++){
      for(let row=6;row<=totalRow;row++){
        const cell=ws.getCell(row,col);
        cell.numFmt='#,##0.0;[Red](#,##0.0);-';
      }
    }
    for(let row=6;row<totalRow;row++){
      const diff=ws.getCell(row,10);
      if(typeof diff.value==="number"&&diff.value<0)diff.font={bold:true,color:{argb:"FFDC2626"}};
      else if(typeof diff.value==="number"&&diff.value>0)diff.font={bold:true,color:{argb:"FF15803D"}};
    }
    const total=ws.getRow(totalRow);
    total.font={bold:true,color:{argb:"FF0F172A"}};
    total.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFDCE7F5"}};
    total.height=27;
    total.eachCell(cell=>{
      cell.border={top:{style:"medium",color:{argb:"FF0F766E"}},bottom:{style:"double",color:{argb:"FF94A3B8"}}};
    });
    ws.autoFilter={from:{row:5,column:1},to:{row:totalRow-1,column:11}};
    const receipts=movements.filter(r=>r.jenis==="RECEIPT").sort((a,b)=>
      String(a.created_at||"").localeCompare(String(b.created_at||""))||
      timeKey(a.jam).localeCompare(timeKey(b.jam))||String(a.id).localeCompare(String(b.id))
    );
    const sectionTitle=totalRow+3, receiptHeader=sectionTitle+1;
    ws.mergeCells(sectionTitle,1,sectionTitle,11);
    const titleCell=ws.getCell(sectionTitle,1);
    titleCell.value="RINCIAN PENERIMAAN DARI TRANSPORTIR";
    titleCell.font={bold:true,color:{argb:"FFFFFFFF"},size:11};
    titleCell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF0F766E"}};
    titleCell.alignment={horizontal:"left",vertical:"middle"};
    ws.getRow(sectionTitle).height=24;
    const receiptHeaders=["TANGGAL","JAM","SHIFT","TRANSPORTIR","NO. DO / PO","TANGKI TUJUAN","FLOW AWAL BONGKAR (L)","FLOW AKHIR BONGKAR (L)","HASIL FLOW BONGKAR (L)","QTY DO (L)","VOLUME MASUK TANGKI (L)"];
    ws.getRow(receiptHeader).values=receiptHeaders;
    const rh=ws.getRow(receiptHeader);
    rh.height=38;
    rh.eachCell(cell=>{
      cell.font={bold:true,color:{argb:"FFFFFFFF"},size:9};
      cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF245B70"}};
      cell.alignment={horizontal:"center",vertical:"middle",wrapText:true};
      cell.border={top:{style:"thin",color:{argb:"FFCBD5E1"}},bottom:{style:"medium",color:{argb:"FF0F766E"}},left:{style:"thin",color:{argb:"FFCBD5E1"}},right:{style:"thin",color:{argb:"FFCBD5E1"}}};
    });
    receipts.forEach((r,index)=>{
      const rr=ws.addRow([
        dateLabel(r.tanggal||date),r.jam||"-",shift,r.transporter||"-",
        r.document_reference||"-",r.destination_storage||"-",
        r.meter_start_liter??null,r.meter_end_liter??null,
        r.transporter_measured_qty!==null&&r.transporter_measured_qty!==undefined
          ? num(r.transporter_measured_qty)
          : (r.meter_start_liter==null||r.meter_end_liter==null?null:round1(num(r.meter_end_liter)-num(r.meter_start_liter))),
        r.do_qty_liter??null,movementQty(r,"destination_measured_qty")
      ]);
      rr.height=22;
      rr.eachCell({includeEmpty:true},(cell,col)=>{
        cell.alignment={vertical:"middle",horizontal:col>=7?"right":"left",wrapText:true};
        cell.border={top:{style:"thin",color:{argb:"FFE2E8F0"}},bottom:{style:"thin",color:{argb:"FFE2E8F0"}},left:{style:"thin",color:{argb:"FFE2E8F0"}},right:{style:"thin",color:{argb:"FFE2E8F0"}}};
        if(index%2===1)cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF0F7FA"}};
      });
      for(let col=7;col<=11;col++)rr.getCell(col).numFmt='#,##0.0;[Red](#,##0.0);-';
    });
    if(!receipts.length){
      ws.mergeCells(receiptHeader+1,1,receiptHeader+1,11);
      ws.getCell(receiptHeader+1,1).value="Tidak ada transaksi penerimaan transportir pada shift/periode ini.";
      ws.getCell(receiptHeader+1,1).font={italic:true,color:{argb:"FF64748B"}};
    }
    ws.pageSetup={
      paperSize:ws.PAPER_A4,
      orientation:"landscape",
      fitToPage:true,
      fitToWidth:1,
      fitToHeight:0,
      margins:{left:0.2,right:0.2,top:0.4,bottom:0.4,header:0.2,footer:0.2}
    };
    ws.headerFooter={oddFooter:"&LPT. KALIMANTAN PRIMA PERSADA&CStock Taking&RHalaman &P dari &N"};
    return rows;
  }
  function detailRows(date,shift,movements,fuel,storageRows){
    const out=[];
    movements.forEach(r=>{
      if(r.jenis==="RECEIPT"){
        out.push({date,shift,jam:r.jam,createdAt:r.created_at,jenis:"PENERIMAAN",dari:r.transporter||"TRANSPORTIR",ke:r.destination_storage,qty:movementQty(r,"destination_measured_qty"),qtyRef:r.qty,flowStart:r.meter_start_liter,flowEnd:r.meter_end_liter,flowQty:r.transporter_measured_qty,doQty:r.do_qty_liter,tankHeightBefore:r.destination_height_before_cm,tankHeightAfter:r.destination_height_after_cm,tankLiterBefore:r.destination_liter_before,tankLiterAfter:r.destination_liter_after,po:r.document_reference,transporter:r.transporter,operator:r.operator,unit:"",hm:"",fuelman:"",id:"MOV-"+r.id,note:r.note||""});
      }else if(r.jenis==="TRANSFER"){
        out.push({date,shift,jam:r.jam,createdAt:r.created_at,jenis:"TRANSFER",dari:r.source_storage,ke:r.destination_storage,qty:movementQty(r,"source_measured_qty"),qtyRef:movementQty(r,"destination_measured_qty"),flowStart:"",flowEnd:"",flowQty:"",doQty:"",tankHeightBefore:"",tankHeightAfter:"",tankLiterBefore:"",tankLiterAfter:"",po:r.document_reference,transporter:"",operator:r.operator,unit:"",hm:"",fuelman:"",id:"MOV-"+r.id,note:r.note||""});
      }else{
        out.push({date,shift,jam:r.jam,createdAt:r.created_at,jenis:r.jenis,dari:r.source_storage||"",ke:r.destination_storage||"",qty:num(r.qty),qtyRef:"",po:r.document_reference,transporter:r.transporter,operator:r.operator,unit:"",hm:"",fuelman:"",id:"MOV-"+r.id,note:r.note||""});
      }
    });
    fuel.forEach(r=>{
      const source=fuelStorage(r,storageRows);
      out.push({date,shift,jam:r.jam,createdAt:r.created_at,jenis:"PENGISIAN UNIT",dari:source,ke:r.unit,qty:num(r.fuel),qtyRef:"",flowStart:"",flowEnd:"",flowQty:"",doQty:"",tankHeightBefore:"",tankHeightAfter:"",tankLiterBefore:"",tankLiterAfter:"",po:"",transporter:"",operator:r.operator,unit:r.unit,hm:r.hm_awal!==null&&r.hm_akhir!==null?String(r.hm_awal)+" → "+String(r.hm_akhir):"",fuelman:r.fuelman_name||r.fuelman_username||"",id:"FUEL-"+r.id,note:"WH "+text(r.wh)});
    });
    return out.sort((a,b)=>String(a.createdAt||"").localeCompare(String(b.createdAt||""))||timeKey(a.jam).localeCompare(timeKey(b.jam))||String(a.id).localeCompare(String(b.id)));
  }
  function addDetailSheet(wb,details,date){
    const ws=wb.addWorksheet("DETAIL PERGERAKAN",{views:[{state:"frozen",ySplit:5,showGridLines:false}]});
    addTitle(ws,"DETAIL PERGERAKAN SOLAR",25,"Tanggal operasional: "+dateLabel(date)+" | Flow bongkaran transportir dipisahkan dari flow operasional FT Fuelman.");
    ws.addRow([]);ws.addRow(["TGL OPERASIONAL","WAKTU TRANSAKSI WIB","JAM INPUT","SHIFT","JENIS TRANSAKSI","DARI / SUMBER","KE / TUJUAN","VOLUME UTAMA (L)","VOLUME PEMBANDING (L)","FLOW BONGKARAN AWAL (L)","FLOW BONGKARAN AKHIR (L)","HASIL FLOW BONGKARAN (L)","QTY DO (L)","SONDING TANGKI AWAL (CM)","SONDING TANGKI AKHIR (CM)","VOLUME TANGKI AWAL (L)","VOLUME TANGKI AKHIR (L)","PO / DO","TRANSPORTIR","UNIT","HM","OPERATOR","FUELMAN","ID TRANSAKSI","CATATAN"]);
    styleHeader(ws.getRow(5));
    details.forEach(r=>{let waktu=r.createdAt||"";if(waktu){const d=new Date(waktu);waktu=Number.isNaN(d.getTime())?"":new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",dateStyle:"short",timeStyle:"medium"}).format(d);}ws.addRow([dateLabel(r.date),waktu||"WAKTU TIDAK TERCATAT",r.jam||"JAM TIDAK TERCATAT",r.shift,r.jenis,r.dari||"-",r.ke||"-",r.qty,r.qtyRef,r.flowStart,r.flowEnd,r.flowQty,r.doQty,r.tankHeightBefore,r.tankHeightAfter,r.tankLiterBefore,r.tankLiterAfter,r.po||"",r.transporter||"",r.unit||"",r.hm||"",r.operator||"",r.fuelman||"",r.id,r.note||""]);});
    setWidths(ws,[14,24,14,9,20,20,20,19,22,16,16,20,16,20,20,20,20,20,20,22,22,16,20,20,38]);
    styleBody(ws,6,details.length+5,25);
    for(let r=6;r<=details.length+5;r++){ws.getCell(r,8).numFmt='#,##0.0';ws.getCell(r,9).numFmt='#,##0.0';}
    ws.autoFilter={from:{row:5,column:1},to:{row:Math.max(5,details.length+5),column:25}};
  }
  function addFlowSheet(wb,flow,date){
    const ws=wb.addWorksheet("FLOWMETER",{views:[{state:"frozen",ySplit:5,showGridLines:false}]});
    addTitle(ws,"FLOWMETER FT - SESI FUELMAN",8,"Tanggal: "+dateLabel(date)+" | Flow Awal dan Akhir dari sesi Fuelman pada FT yang dipilih. Terpisah dari flow bongkaran transportir.");
    ws.addRow([]);ws.addRow(["TANGGAL","SHIFT","FT DIPILIH FUELMAN","FLOW AWAL FT (L)","FLOW AKHIR FT (L)","PEMAKAIAN FLOW FT (L)","MULAI SESI FUELMAN","SELESAI SESI FUELMAN"]);
    styleHeader(ws.getRow(5));
    flow.forEach(r=>ws.addRow([dateLabel(r.tanggal),r.shift,r.fuel_truck,r.meter_start,r.meter_end,r.meter_end===null||r.meter_end===undefined?null:round1(num(r.meter_end)-num(r.meter_start)),r.started_at||"",r.ended_at||""]));
    setWidths(ws,[14,10,18,18,18,20,26,26]);styleBody(ws,6,flow.length+5,8);
  }
  async function exportStockTaking(){
    const btn=$("dailyStockTakingExportBtn");
    if(btn){btn.disabled=true;btn.textContent="MENYIAPKAN EXCEL...";}
    try{
      const reportDate=$("reportDate")?.value;
      const date=previousOperationalDate(reportDate);
      if(!date||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("Pilih Tanggal Report terlebih dahulu.");
      if(!window.KPP_SESSION?.user)throw new Error("Sesi login belum siap.");
      const Excel=await loadExcelJs();
      const {data:storageRows,error:storageError}=await db.from("storage_master").select("code,storage_type,display_name,warehouse,nominal_capacity_liter,active,sort_order").eq("active",true).order("sort_order",{ascending:true});
      if(storageError)throw new Error("Gagal membaca Master Storage: "+storageError.message);
      if(!storageRows?.length)throw new Error("Master Storage aktif kosong.");
      const periods=[1,2];
      const result={};
      for(const sh of periods){
        const [opening,movements,fuel,closing,flow]=await Promise.all([
          fetchPeriod("stock_opening",date,sh),
          fetchPeriod("stock_movements",date,sh),
          fetchPeriod("fuel_history",date,sh),
          fetchPeriod("stock_closing",date,sh),
          fetchPeriod("ft_shift_flowmeter",date,sh)
        ]);
        result[sh]={opening,movements,fuel:fuel.filter(x=>!x.duplicate_of_id),closing,flow};
      }
      const wb=new Excel.Workbook();wb.creator="KPP Fuel Management System";wb.company="PT. KALIMANTAN PRIMA PERSADA";wb.subject="Stock Taking Harian";wb.created=new Date();
      const periodText="Tanggal "+dateLabel(date)+" | Diekspor "+new Date().toLocaleString("id-ID");
      addSummarySheet(wb,"SHIFT 1","STOCK TAKING SHIFT 1",date,1,storageRows,result[1].opening,result[1].movements,result[1].fuel,result[1].closing);
      addSummarySheet(wb,"SHIFT 2","STOCK TAKING SHIFT 2",date,2,storageRows,result[2].opening,result[2].movements,result[2].fuel,result[2].closing);
      const combinedOpening=result[1].opening;
      const combinedMovements=[...result[1].movements,...result[2].movements];
      const combinedFuel=[...result[1].fuel,...result[2].fuel];
      const combinedClosing=result[2].closing;
      addSummarySheet(wb,"GABUNGAN","STOCK TAKING GABUNGAN 1 HARI",date,"1 + 2",storageRows,combinedOpening,combinedMovements,combinedFuel,combinedClosing);
      const details=[...detailRows(date,1,result[1].movements,result[1].fuel,storageRows),...detailRows(date,2,result[2].movements,result[2].fuel,storageRows)]
        .sort((a,b)=>String(a.createdAt||"").localeCompare(String(b.createdAt||""))||timeKey(a.jam).localeCompare(timeKey(b.jam))||a.shift-b.shift||String(a.id).localeCompare(String(b.id)));
      addDetailSheet(wb,details,date);
      addFlowSheet(wb,[...result[1].flow,...result[2].flow],date);
      const buffer=await wb.xlsx.writeBuffer();
      const blob=new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
      const url=URL.createObjectURL(blob),a=document.createElement("a");
      a.href=url;a.download="KPP_STOCK_TAKING_"+date+"_SHIFT1-2.xlsx";document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
      if(typeof showCopyToast==="function")showCopyToast("Excel Stock Taking H-1 berhasil dibuat. Periksa sheet GABUNGAN dan DETAIL PERGERAKAN.");
      else alert("Excel Stock Taking berhasil dibuat.");
    }catch(err){
      console.error("Stock Taking export failed:",err);
      alert("Download Stock Taking H-1 gagal: "+(err?.message||err));
    }finally{if(btn){btn.disabled=false;btn.textContent="DOWNLOAD STOCK TAKING EXCEL H-1";}}
  }
  function installButton(){
    const button=$("dailyStockTakingExportBtn");
    if(!button||button.dataset.exportBound==="1")return;
    button.dataset.exportBound="1";
    button.addEventListener("click",exportStockTaking);
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",installButton,{once:true});else installButton();
  window.KPPExportStockTaking=exportStockTaking;
})();