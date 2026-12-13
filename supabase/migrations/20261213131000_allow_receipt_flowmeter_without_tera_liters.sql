-- Permit receipt posting by the flow-meter delta when sounding heights are
-- physically recorded but outside the calibrated tera curve. In that case
-- sounding liters and variance remain NULL; they are not fabricated.
ALTER TABLE public.stock_movements
  DROP CONSTRAINT IF EXISTS stock_receipt_do_qty_valid;

ALTER TABLE public.stock_movements
  ADD CONSTRAINT stock_receipt_do_qty_valid
  CHECK (
    calculation_method IS DISTINCT FROM 'RECEIPT_FLOWMETER_DO'
    OR (
      jenis = 'RECEIPT'
      AND do_qty_liter IS NOT NULL
      AND do_qty_liter = ANY (ARRAY[10000::numeric,16000::numeric,24000::numeric])
      AND do_final IS NOT NULL
      AND NULLIF(TRIM(BOTH FROM document_reference),'') IS NOT NULL
      AND transporter_measured_qty IS NOT NULL
      AND transporter_measured_qty > 0
      AND qty = transporter_measured_qty
      AND meter_start_liter IS NOT NULL
      AND meter_end_liter IS NOT NULL
      AND transporter_measured_qty = round(meter_end_liter-meter_start_liter,1)
      AND (
        (
          destination_measured_qty IS NOT NULL
          AND measurement_loss_qty IS NOT NULL
          AND destination_liter_before IS NOT NULL
          AND destination_liter_after IS NOT NULL
          AND destination_measured_qty = round(destination_liter_after-destination_liter_before,1)
          AND measurement_loss_qty = round(transporter_measured_qty-destination_measured_qty,1)
        )
        OR
        (
          destination_measured_qty IS NULL
          AND measurement_loss_qty IS NULL
          AND (destination_liter_before IS NULL OR destination_liter_after IS NULL)
          AND destination_height_before_cm IS NOT NULL
          AND destination_height_after_cm IS NOT NULL
        )
      )
    )
  ) NOT VALID;
