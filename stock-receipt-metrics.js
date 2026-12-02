/* Shared, pure receipt calculations and retry identity rules for KPP-FMS. */
(function(root){
  'use strict';
  const round1=value=>Math.round((value+Number.EPSILON)*10)/10;
  const finite=value=>value!==null&&value!==undefined&&String(value).trim()!==''&&Number.isFinite(Number(value));
  const normalizeTransporter=value=>String(value||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
  const normalizeDocument=value=>String(value||'').trim().toUpperCase().replace(/\s+/g,'');
  function calculate({meterStart,meterEnd,soundingBefore,soundingAfter}){
    if(![meterStart,meterEnd,soundingBefore,soundingAfter].every(finite))return null;
    const start=Number(meterStart),end=Number(meterEnd),before=Number(soundingBefore),after=Number(soundingAfter);
    if(end<=start||after<=before)return null;
    const transporterQty=round1(end-start);
    const soundingQty=round1(after-before);
    return {transporterQty,soundingQty,receivingVariance:round1(transporterQty-soundingQty)};
  }
  function samePhysicalReceipt(left,right){
    if(!left||!right||left.calculation_method!=='RECEIPT_FLOWMETER_DO'||right.calculation_method!=='RECEIPT_FLOWMETER_DO')return false;
    if(normalizeTransporter(left.transporter)!==normalizeTransporter(right.transporter))return false;
    if(normalizeDocument(left.document_reference)!==normalizeDocument(right.document_reference))return false;
    const strings=['tanggal','jenis','destination_storage'];
    if(strings.some(key=>String(left[key]??'').trim().toUpperCase()!==String(right[key]??'').trim().toUpperCase()))return false;
    const numbers=['shift','meter_start_liter','meter_end_liter','destination_height_before_cm','destination_liter_before','destination_height_after_cm','destination_liter_after'];
    if(numbers.some(key=>!finite(left[key])||!finite(right[key])||Number(left[key])!==Number(right[key])))return false;
    return true;
  }
  function sameReceiptMetadata(left,right){
    return Number(left?.do_qty_liter)===Number(right?.do_qty_liter) &&
      left?.do_final===right?.do_final;
  }
  function stockReceiptQty(row){
    if(row?.calculation_method==='RECEIPT_FLOWMETER_DO'){
      const before=finite(row.destination_liter_before)?Number(row.destination_liter_before):null;
      const after=finite(row.destination_liter_after)?Number(row.destination_liter_after):null;
      if(before===null||after===null||after<=before)return null;
      return round1(after-before);
    }
    const measured=finite(row?.destination_measured_qty)?Number(row.destination_measured_qty):null;
    const qty=finite(row?.qty)?Number(row.qty):null;
    return measured??qty;
  }
  function historyReceiptMetrics(row){
    const flow=finite(row?.transporter_measured_qty)
      ? Number(row.transporter_measured_qty)
      : (finite(row?.meter_start_liter)&&finite(row?.meter_end_liter)
          ? round1(Number(row.meter_end_liter)-Number(row.meter_start_liter)) : null);
    const before=finite(row?.destination_liter_before)?Number(row.destination_liter_before):null;
    const after=finite(row?.destination_liter_after)?Number(row.destination_liter_after):null;
    const sounding=before!==null&&after!==null&&after>before?round1(after-before):null;
    return {
      transporter:flow,
      destination:sounding,
      // Always derive historical DO variance from raw physical readings.
      // measurement_loss_qty may contain a legacy Flow-vs-old-qty result.
      loss:flow===null||sounding===null?null:round1(flow-sounding)
    };
  }
  root.KPPReceiptMetrics={calculate,samePhysicalReceipt,sameReceiptMetadata,historyReceiptMetrics,stockReceiptQty};
})(typeof window!=='undefined'?window:globalThis);
