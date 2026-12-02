import test from 'node:test';
import assert from 'node:assert/strict';
import '../stock-receipt-metrics.js';

const metrics=globalThis.KPPReceiptMetrics;

test('receipt stock uses sounding quantity and records Flow Meter variance separately',()=>{
  const result=metrics.calculate({meterStart:1000,meterEnd:10800,soundingBefore:1000,soundingAfter:10750});
  assert.deepEqual(result,{transporterQty:9800,soundingQty:9750,receivingVariance:50});
});

test('legacy pending DO retry matches same physical receipt despite old derived quantities',()=>{
  const physical={
    tanggal:'2026-12-01',jam:'10:00',shift:1,jenis:'RECEIPT',destination_storage:'MT01',
    transporter:'PT. TEST',document_reference:'DO-001',calculation_method:'RECEIPT_FLOWMETER_DO',
    meter_start_liter:1000,meter_end_liter:10800,destination_height_before_cm:100,
    destination_liter_before:1000,destination_height_after_cm:120,destination_liter_after:10750,
    do_qty_liter:10000,do_final:false
  };
  const legacy={...physical,qty:9800,destination_measured_qty:9800,measurement_loss_qty:50};
  const corrected={...physical,qty:9750,destination_measured_qty:9750,measurement_loss_qty:50};
  assert.equal(metrics.samePhysicalReceipt(legacy,corrected),true);
  assert.equal(metrics.samePhysicalReceipt(legacy,{...corrected,destination_liter_after:10751}),false);
  assert.equal(metrics.samePhysicalReceipt(legacy,{...corrected,do_final:true}),true);
  assert.equal(metrics.sameReceiptMetadata(legacy,{...corrected,do_final:true}),false);
  assert.equal(metrics.sameReceiptMetadata(legacy,corrected),true);
});

test('legacy History variance ignores stale saved loss and uses raw sounding readings',()=>{
  const legacyRow={
    calculation_method:'RECEIPT_FLOWMETER_DO',
    meter_start_liter:1000,
    meter_end_liter:10800,
    transporter_measured_qty:9800,
    destination_measured_qty:9800,
    destination_liter_before:1000,
    destination_liter_after:10750,
    measurement_loss_qty:0
  };
  assert.deepEqual(metrics.historyReceiptMetrics(legacyRow),{
    transporter:9800,
    destination:9750,
    loss:50
  });
});
