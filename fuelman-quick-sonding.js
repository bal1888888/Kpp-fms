/* KPP-FMS Quick Sonding: read-only shortcut on Fuelman dashboard. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const panel = $("quickSondingPanel");
  // The shared component has different scope rules on the two pages.
  // Fuelman dashboard Cek Sonding is independent; Stock remains session-bound.
  const isFuelmanDashboard = /(?:^|\/)fuelman\.html$/i.test(window.location.pathname);
  if (!panel) return;
  const content = $("quickSondingContent"), toggle = $("quickSondingToggle");
  const storage = $("quickSondingStorage"), front = $("quickSondingFront"), rear = $("quickSondingRear");
  const averageOut = $("quickSondingAverage"), finalOut = $("quickSondingFinal");
  const litersOut = $("quickSondingLiters"), status = $("quickSondingStatus");
  const copy = $("quickSondingCopy"), reset = $("quickSondingReset");
  const purposeInputs = [...document.querySelectorAll('input[name="quickSondingPurpose"]')];
  const sourceBox = $("quickSondingSourceBox"), sourceSelect = $("quickSondingSource");
  const transporterBox = $("quickSondingTransporterBox"), transporterInput = $("quickSondingTransporter");
  const transporterPick = $("quickSondingTransporterPick");
  const normalizeTransporter = () => String(transporterInput.value || "").trim().replace(/\s+/g, " ").toUpperCase();
  let transporterDebounce = null;
  const purpose = () => purposeInputs.find(input => input.checked)?.value || "";
  const needsSource = () => purpose() === "BEFORE" || purpose() === "AFTER";
  const workArea = $("quickSondingWorkArea"), modeTitle = $("quickSondingModeTitle");
  const intro = $("quickSondingIntro");
  let profile = null, rows = [], ready = false, loading = null;
  let activeFuelmanSession = null, sessionLocked = false;
  const steps = $("quickSondingSteps"), stepHint = $("quickSondingStepHint");
  const savedBefore = $("quickSondingSavedBefore"), deltaBox = $("quickSondingDelta");
  const saveBefore = $("quickSondingSaveBefore"), saveAfter = $("quickSondingSaveAfter");
  let evidence = null, evidenceRequest = 0, evidenceLoading = false, evidenceBusy = false;
  let evidenceLoadedKey = "";
  // Only display a completed cycle's volume while that cycle was just finished
  // in this open form. Older completed records remain in Supabase history.
  let justCompletedId = null;
  const inputDrafts = new Map();
  let activeDraftKey = "";

  window.addEventListener("kpp-fuelman-session-changed",()=>{
    ready=false;
    loading=null;
    rows=[];
    activeFuelmanSession=window.KPP_ACTIVE_FUELMAN_SESSION||null;
    if(panel && !panel.classList.contains("hidden")){
      load().catch(error=>message(error.message||error,true));
    }
  });
  function draftKey() {
    if (!purpose()) return "";
    const origin = selectedOrigin();
    return [purpose(),storage.value,needsSource() ? (origin?.type || sourceSelect.value) : "",
      needsSource() ? (origin?.source || "") : ""].join("|");
  }
  function stashDraft() {
    if (activeDraftKey) inputDrafts.set(activeDraftKey, {front:front.value,rear:rear.value});
  }
  function restoreDraft() {
    activeDraftKey = draftKey();
    const draft = inputDrafts.get(activeDraftKey);
    front.value = draft?.front ?? "";
    rear.value = draft?.rear ?? "";
  }
  function updateModeUI() {
    const selected = purpose();
    workArea.hidden = !selected;
    if (!selected) {
      intro.textContent = "Pilih pekerjaan yang mau dilakukan.";
    } else if (selected === "BEFORE") {
      intro.textContent = "1 • Ukur solar sebelum transfer.";
      modeTitle.textContent = storage.value.startsWith("MT")
        ? (sourceSelect.value === "TRANSPORTIR"
          ? "TAHAP 1: MT menerima dari Transportir. Isi nama dan ukur MT SEBELUM bongkar."
          : "TAHAP 1: Pilih MT lalu FT tujuan atau Transportir. Ukur MT SEBELUM.")
        : "TAHAP 1: Pilih FT dan asal solar (MT/Transportir), lalu isi sonding SEBELUM.";
    } else if (selected === "AFTER") {
      intro.textContent = "2 • Ukur solar setelah transfer.";
      modeTitle.textContent = storage.value.startsWith("MT")
        ? (sourceSelect.value === "TRANSPORTIR"
          ? "TAHAP 2: Ukur MT SESUDAH menerima dari Transportir. Data SEBELUM dari web."
          : "TAHAP 2: Ukur MT SESUDAH transfer ke FT tujuan yang sama.")
        : "TAHAP 2: Pilih FT dan asal yang sama. Data SEBELUM diambil dari web.";
    } else {
      intro.textContent = "Cek cepat volume solar.";
      modeTitle.textContent = "Pilih tangki dan masukkan hasil sonding. Tidak perlu menyimpan.";
    }
    renderSteps();
  }
  const cm = n => Number(n).toLocaleString("id-ID", {minimumFractionDigits:1,maximumFractionDigits:3}) + " cm";
  const liter = n => Number(n).toLocaleString("id-ID", {maximumFractionDigits:1}) + " L";
  const fmtCmPair = (a,b) => Number(a).toLocaleString("id-ID",{minimumFractionDigits:1,maximumFractionDigits:3}) +
    " / " + Number(b).toLocaleString("id-ID",{minimumFractionDigits:1,maximumFractionDigits:3}) + " cm";
  function message(text, isError = false) {
    status.textContent = text;
    status.classList.toggle("error", isError);
  }
  function clearResult() {
    averageOut.textContent = finalOut.textContent = litersOut.textContent = "—";
    copy.disabled = true;
  }
  function selectedOrigin() {
    if (!needsSource()) return null;
    if (sourceSelect.value === "TRANSPORTIR") {
      const name = normalizeTransporter();
      const tank = rows.find(row => row.code === storage.value && row.active !== false &&
        (row.storage_type === "FT" || row.storage_type === "MT"));
      return tank && name.length >= 2 && name.length <= 80
        ? {type:"TRANSPORTIR",source:name} : null;
    }
    if (storage.value.startsWith("MT")) {
      const ft = rows.find(row => row.code === sourceSelect.value && row.storage_type === "FT" && row.active !== false);
      return ft ? {type:"FT_DEST",source:ft.code} : null;
    }
    const mt = rows.find(row => row.code === sourceSelect.value &&
      row.storage_type === "MT" && row.active !== false);
    return mt && storage.value !== mt.code ? {type:"MT",source:mt.code} : null;
  }
  function originDescription(origin) {
    return origin?.type === "TRANSPORTIR" ? "Transportir " + origin.source : origin?.source || "";
  }
  function syncSource() {
    const required = needsSource();
    const outbound = storage.value.startsWith("MT");
    const label = $("quickSondingSourceLabel");
    if (label) label.textContent = outbound
      ? (sourceSelect.value === "TRANSPORTIR" ? "🛢️ Dari Transportir mana?" : "🛢️ Ke FT / Dari Transportir?")
      : "🚛 Dari mana?";
    sourceBox.hidden = !required;
    const previous = sourceSelect.value;
    const valid = rows.filter(row => row.storage_type === (outbound ? "FT" : "MT") &&
      row.active !== false && row.code !== storage.value);
    sourceSelect.replaceChildren(
      new Option(outbound ? "-- Pilih FT tujuan atau Transportir --" : "-- Pilih asal solar --", ""),
      ...valid.map(row => new Option(row.code, row.code)),
      new Option("🚛 Transportir (isi manual)", "TRANSPORTIR")
    );
    if (valid.some(row => row.code === previous) || previous === "TRANSPORTIR")
      sourceSelect.value = previous;
    sourceSelect.disabled = !ready || !required;
    transporterBox.hidden = !required || sourceSelect.value !== "TRANSPORTIR";
    transporterInput.disabled = transporterBox.hidden;
    const activeTransporter = required && sourceSelect.value === "TRANSPORTIR";
    transporterPick.classList.toggle("is-active", activeTransporter);
    transporterPick.setAttribute("aria-pressed", String(activeTransporter));
    transporterPick.hidden = false;
    transporterPick.disabled = !ready || !required;
    if (label && outbound && activeTransporter) label.textContent = "🛢️ Dari Transportir mana?";
  }
  const checkTable = ctx => ctx?.sourceType === "FT_DEST"
    ? "fuelman_mt_outbound_checks" : "fuelman_sonding_checks";
  const pairedSourceField = ctx => ctx?.sourceType === "FT_DEST" ? "destination_ft"
    : ctx?.sourceType === "TRANSPORTIR" ? "source_transporter" : "source_mt";
  const pairDirection = ctx => ctx?.sourceType === "FT_DEST" ? "ke" : "dari";
  const physicalTransferDiff = (ctx,beforeLiters,afterLiters) =>
    ctx?.sourceType === "FT_DEST" ? beforeLiters - afterLiters : afterLiters - beforeLiters;
  function stageContext() {
    const op = window.KPPTime?.operationalShift?.();
    const userId = window.KPP_SESSION?.user?.id;
    const shift = Number(String(op?.shift ?? "").replace(/[^0-9]/g, ""));
    const origin = selectedOrigin();
    if (!userId || !op?.tanggal || ![1, 2].includes(shift) ||
        !storage.value || !rows.some(row => row.code === storage.value) || !origin) return null;
    return {userId, tanggal:op.tanggal, shift,
      storage:storage.value, source:origin.source, sourceType:origin.type,
      key:[userId,op.tanggal,shift,storage.value,origin.type,origin.source].join("|")};
  }
  function hasMeasurement() {
    return !!storage.value && front.value !== "" && rear.value !== "" &&
      Number.isFinite(Number(front.value.replace(",", "."))) &&
      Number.isFinite(Number(rear.value.replace(",", "."))) &&
      Number(front.value.replace(",", ".")) >= 0 && Number(rear.value.replace(",", ".")) >= 0;
  }
  function renderSteps() {
    const mode = purpose(), ctx = stageContext();
    steps.hidden = mode !== "BEFORE" && mode !== "AFTER";
    if (steps.hidden) return;
    const valid = !!ctx && evidenceLoadedKey === ctx.key && hasMeasurement() && ready && !evidenceBusy && !evidenceLoading;
    stepHint.textContent = mode === "BEFORE"
      ? "LANGKAH 1 / 2 • Simpan hasil SEBELUM"
      : "LANGKAH 2 / 2 • Isi sonding SESUDAH, lalu simpan";
    saveBefore.hidden = mode !== "BEFORE";
    saveAfter.hidden = mode !== "AFTER";
    saveBefore.disabled = sessionLocked || mode !== "BEFORE" || !valid || evidence?.status === "OPEN";
    saveAfter.disabled = sessionLocked || mode !== "AFTER" || !valid || evidence?.status !== "OPEN";
    deltaBox.hidden = true;
    if (!ctx) {
      savedBefore.textContent = sourceSelect.value === "TRANSPORTIR"
        ? "Ketik nama Transportir terlebih dahulu."
        : storage.value.startsWith("MT") ? "Pilih FT tujuan atau Transportir."
        : "Pilih FT dan asal solar.";
      return;
    }
    if (evidenceLoading || evidenceLoadedKey !== ctx.key) {
      savedBefore.textContent = "Mengambil hasil pengecekan sebelumnya dari Supabase...";
      return;
    }
    if (!evidence) {
      savedBefore.textContent = mode === "BEFORE"
        ? "Belum ada catatan. Ukur dan tekan SIMPAN SEBELUM."
        : "Tidak ada data SEBELUM. Isi sonding SESUDAH lalu SALIN HASIL (tanpa Total TF).";
      return;
    }
    const beforeText = "SEBELUM " + pairDirection(ctx) + " " + originDescription(ctx && {type:ctx.sourceType,source:ctx.source}) +
      " • " + liter(evidence.before_liters) +
      " (depan " + cm(evidence.before_front_cm) + " / belakang " + cm(evidence.before_rear_cm) + ")";
    if (evidence.status === "OPEN") {
      savedBefore.textContent = beforeText + " • Lanjut ke SESUDAH.";
      if (mode === "BEFORE") stepHint.textContent = "LANGKAH 1 SUDAH SELESAI • Pilih SESUDAH TRANSFER";
    } else {
      // Do not present an old completed transfer as the result of blank inputs.
      if (mode !== "AFTER" || justCompletedId !== evidence.id) {
        savedBefore.textContent = mode === "BEFORE"
          ? "Pengecekan sebelumnya sudah selesai. Isi sonding baru, lalu SIMPAN SEBELUM."
          : "Tidak ada data SEBELUM yang aktif. Hasil sonding SESUDAH boleh disalin tanpa Total TF.";
        return;
      }
      savedBefore.textContent = beforeText + " • SESUDAH baru saja disimpan.";
      const diff = physicalTransferDiff(ctx,Number(evidence.before_liters),Number(evidence.after_liters));
      deltaBox.hidden = false;
      deltaBox.textContent = "SESUDAH: " + liter(evidence.after_liters) +
        " • TOTAL TF (dari sonding): " + (diff >= 0 ? "+" : "−") + liter(Math.abs(diff)) +
        " (catatan pengecekan, bukan transfer resmi).";
    }
  }
  function resumeAfterSavedBefore(ctx) {
    if (!ctx || purpose() !== "BEFORE" || evidence?.status !== "OPEN" ||
        evidenceLoadedKey !== ctx.key || stageContext()?.key !== ctx.key) return false;
    const afterChoice = purposeInputs.find(input => input.value === "AFTER");
    if (!afterChoice) return false;
    // Existing BEFORE is immutable. Never allow it to be entered twice.
    // An in-progress AFTER draft remains separate and can be restored.
    inputDrafts.delete(activeDraftKey);
    afterChoice.checked = true;
    syncSource();
    restoreDraft();
    updateModeUI();
    calculate();
    message("✓ SEBELUM sudah tersimpan (" + liter(evidence.before_liters) +
      "). Sekarang isi sonding SESUDAH, lalu SIMPAN SESUDAH.");
    return true;
  }
  async function fetchEvidence() {
    const seq = ++evidenceRequest, ctx = stageContext();
    evidence = null; evidenceLoadedKey = ""; evidenceLoading = !!ctx && needsSource();
    renderSteps();
    if (!ctx || !needsSource()) { evidenceLoading = false; renderSteps(); return; }
    try {
      let query = window.KPP.db.from(checkTable(ctx))
        .select("id,status,before_front_cm,before_rear_cm,before_liters,after_front_cm,after_rear_cm,after_liters,before_at")
        .eq("user_id",ctx.userId).eq("tanggal",ctx.tanggal).eq("shift",ctx.shift);
      query = ctx.sourceType === "FT_DEST" ? query.eq("storage_mt",ctx.storage)
        : query.eq("storage",ctx.storage).eq("source_type",ctx.sourceType);
      const {data,error} = await query.eq(pairedSourceField(ctx),ctx.source)
        .order("before_at",{ascending:false}).limit(10);
      if (error) throw error;
      if (seq !== evidenceRequest || stageContext()?.key !== ctx.key) return;
      evidence = (data || []).find(row => row.status === "OPEN") ||
        (data || []).find(row => row.status === "COMPLETED") || null;
      evidenceLoadedKey = ctx.key;
    } catch (error) {
      if (seq !== evidenceRequest) return;
      message("Gagal mengambil cek sonding dari web: " + (error.message || error), true);
      evidenceLoadedKey = "";
    } finally {
      if (seq === evidenceRequest) {
        evidenceLoading = false;
        if (!resumeAfterSavedBefore(ctx)) renderSteps();
      }
    }
  }
  async function saveStage(stage) {
    if (evidenceBusy || evidenceLoading) return;
    if (!stageContext() || evidenceLoadedKey !== stageContext().key) {
      message("Data pengecekan sebelumnya belum terverifikasi. Periksa FT dan asal solar, lalu coba lagi.", true);
      return;
    }
    const ctx = stageContext();
    const result = calculate();
    if (!ctx || !result) {
      message("Pilih storage, asal solar, dan isi hasil sonding fisik dengan benar.", true);
      return;
    }
    if (stage === "BEFORE" && (purpose() !== "BEFORE" || evidence?.status === "OPEN")) return;
    if (stage === "AFTER" && (purpose() !== "AFTER" || evidence?.status !== "OPEN")) {
      message("Simpan hasil SEBELUM terlebih dahulu untuk FT dan asal solar yang sama.", true);
      return;
    }
    const savedId = evidence?.id;
    evidenceBusy = true;
    renderSteps();
    message(stage === "BEFORE" ? "Menyimpan sonding SEBELUM ke web..." : "Menyimpan sonding SESUDAH ke web...");
    try {
      if (stageContext()?.key !== ctx.key) throw new Error("Pilihan storage/asal berubah, simpan dibatalkan.");
      let response;
      if (stage === "BEFORE") {
        const pairDetails = ctx.sourceType === "FT_DEST"
          ? {storage_mt:ctx.storage,destination_ft:ctx.source}
          : {storage:ctx.storage,source_type:ctx.sourceType,
             source_mt:ctx.sourceType === "MT" ? ctx.source : null,
             source_transporter:ctx.sourceType === "TRANSPORTIR" ? ctx.source : null};
        response = await window.KPP.db.from(checkTable(ctx)).insert({
          user_id:ctx.userId,tanggal:ctx.tanggal,shift:ctx.shift,
          ...pairDetails,
          before_front_cm:result.front,before_rear_cm:result.rear,
          before_final_cm:result.finalHeight,before_liters:result.liters
        }).select("id").single();
      } else {
        response = await window.KPP.db.from(checkTable(ctx))
          .update({
            after_front_cm:result.front,after_rear_cm:result.rear,
            after_final_cm:result.finalHeight,after_liters:result.liters,
            after_at:new Date().toISOString(),status:"COMPLETED"
          })
          .eq("id",savedId).eq("user_id",ctx.userId).eq("status","OPEN")
          .select("id").maybeSingle();
      }
      if (response.error) throw response.error;
      if (!response.data?.id) throw new Error("Server belum mengonfirmasi penyimpanan, periksa riwayat terlebih dahulu.");
      if (stageContext()?.key !== ctx.key) {
        message("Hasil tersimpan, tetapi pilihan sudah berubah. Pilih ulang pasangan yang sama untuk melihatnya.");
        return;
      }
      if (stage === "BEFORE") {
        justCompletedId = null;
        // Never reuse the BEFORE measurement as the AFTER input.
        inputDrafts.delete(activeDraftKey);
        inputDrafts.delete(["AFTER",ctx.storage,ctx.sourceType,ctx.source].join("|"));
        const afterOption = purposeInputs.find(input => input.value === "AFTER");
        if (afterOption) afterOption.checked = true;
        syncSource();
        restoreDraft();
        updateModeUI();
        clearResult();
        message("✓ SEBELUM tersimpan di web. Sekarang ukur SESUDAH transfer.");
      } else {
        justCompletedId = response.data.id;
        message("✓ SEBELUM dan SESUDAH sudah tersimpan di web. Hasil perbandingan siap dibaca.");
      }
    } catch (error) {
      const errorText=String(error.message||error);
      if(/sudah Closing|sudah closing|Closing baru dikunci/i.test(errorText)){
        sessionLocked=true;
        storage.disabled=sourceSelect.disabled=transporterInput.disabled=transporterPick.disabled=true;
        front.disabled=rear.disabled=saveBefore.disabled=saveAfter.disabled=reset.disabled=true;
        message("FT sudah Closing. Cek sonding dan pencatatan baru dikunci; revisi hanya Admin/GL.",true);
      }else{
        message("Belum dapat memastikan penyimpanan: " + errorText +
          ". Jangan ulangi sebelum memeriksa catatan yang sudah ada.", true);
      }
    } finally {
      evidenceBusy = false;
      await fetchEvidence();
    }
  }
  saveBefore.addEventListener("click", () => void saveStage("BEFORE"));
  saveAfter.addEventListener("click", () => void saveStage("AFTER"));
  function number(field) {
    const s = String(field.value || "").trim().replace(",", ".");
    if (!s) return null;
    const value = Number(s);
    if (!Number.isFinite(value) || value < 0) throw new Error("Sonding harus berupa angka 0 atau lebih.");
    return value;
  }
  function calculate() {
    clearResult();
    renderSteps();
    if (!ready) return null;
    if (!storage.value || front.value === "" || rear.value === "") {
      message("Pilih storage dan isi sonding depan serta belakang.");
      return null;
    }
    try {
      const a = number(front), b = number(rear);
      if (a === null || b === null) return null;
      const average = (a + b) / 2;
      // Identical to the Stock checker: round DOWN to 0.1 cm before tera lookup.
      const finalHeight = Math.floor((average + 1e-8) * 10) / 10;
      const tera = window.KPPStorage.lookup(window.KPP_TERA, rows, storage.value, finalHeight);
      if (!Number.isFinite(tera.liters)) throw new Error("Nilai tera tidak valid.");
      averageOut.textContent = cm(average);
      finalOut.textContent = cm(finalHeight);
      litersOut.textContent = liter(tera.liters);
      // A current physical sounding can be copied even without saved BEFORE.
      // Wait for an active lookup to finish so Total TF is never inferred from a stale record.
      const ctx = stageContext();
      const linkedBefore = purpose() === "AFTER" && ctx &&
        evidenceLoadedKey === ctx.key &&
        (evidence?.status === "OPEN" ||
          (evidence?.status === "COMPLETED" && justCompletedId === evidence.id));
      copy.disabled = !purpose() || (needsSource() && !selectedOrigin()) ||
        (purpose() === "AFTER" && evidenceLoading);
      message(copy.disabled
        ? (purpose() === "AFTER" && evidenceLoading
            ? "Memeriksa data SEBELUM di web..."
            : sourceSelect.value === "TRANSPORTIR"
              ? (!(storage.value.startsWith("FT") || storage.value.startsWith("MT"))
                  ? "Pilih MT atau FT yang akan disonding terlebih dahulu."
                  : "Isi nama Transportir (2–80 karakter).")
              : "Pilih asal solar.")
        : purpose() === "AFTER" && !linkedBefore
          ? "✓ Sonding siap disalin tanpa Total TF karena data SEBELUM tidak tersedia. SIMPAN SESUDAH tetap memerlukan tahap SEBELUM."
          : "✓ Hasil tera siap. Simpan atau salin sesuai kebutuhan.");
      renderSteps();
      return {code:storage.value, front:a, rear:b, average, finalHeight, liters:tera.liters};
    } catch (error) {
      message(error.message || "Gagal menghitung sonding.", true);
      return null;
    }
  }
  async function load() {
    if (ready) return;
    if (loading) return loading;
    storage.disabled = front.disabled = rear.disabled = true;
    message("Memuat Master MT/FT dan tabel tera...");
    loading = (async () => {
      if (!window.KPP?.db || !window.KPP_TERA || !window.KPPStorage)
        throw new Error("Koneksi data sonding belum siap.");
      const list = await window.KPPStorage.load(window.KPP.db, {activeOnly:true});
      if (!list.length) throw new Error("Master MT/FT kosong.");
      if(profile?.role==="fuelman"){
        activeFuelmanSession=window.KPP_ACTIVE_FUELMAN_SESSION||null;
        if(!activeFuelmanSession && window.KPP_SESSION?.user?.id){
          const sessionResult=await window.KPP.db.from("fuelman_sessions")
            .select("id,user_id,tanggal,shift,duty_type,fuel_truck,status")
            .eq("user_id",window.KPP_SESSION.user.id).eq("status","ACTIVE")
            .order("created_at",{ascending:false}).limit(1).maybeSingle();
          if(sessionResult.error)throw sessionResult.error;
          activeFuelmanSession=sessionResult.data||null;
          window.KPP_ACTIVE_FUELMAN_SESSION=activeFuelmanSession;
        }
        // Cek Sonding is an independent inspection tool, not part of Stock.
        // It must remain available before Start Shift and across every active MT/FT.
        // If a session exists, retain it only for the existing closing/lock checks.
        if(activeFuelmanSession){
          activeFuelmanSession={...activeFuelmanSession,duty_type:activeFuelmanSession.duty_type||"FUELMAN"};
          window.KPP_ACTIVE_FUELMAN_SESSION=activeFuelmanSession;
        }
      }
      // Built-in MT/FT tera tables are already loaded from tera-data_v1_aug2026.js.
      // Custom curves are an optional override; a missing table or denied SELECT
      // must not block the standard Fuelman sounding form from opening.
      const customCurveResult = await window.KPP.db.from("storage_tera_curves").select("storage_code,points");
      if (customCurveResult.error) {
        console.warn("Tabel tera custom tidak tersedia; memakai tabel tera bawaan:", customCurveResult.error.message);
      } else {
        for (const curve of customCurveResult.data || []) {
          try {
            window.KPP_TERA.setCustomCurve(curve.storage_code,curve.points);
          } catch (curveError) {
            console.warn("Kurva tera custom dilewati:",curve.storage_code,curveError.message);
          }
        }
      }
      // Fuelman dashboard: all active MT/FT are available for physical checks.
      // Stock page: retain the original MT + active-session FT restriction.
      rows = isFuelmanDashboard ? list : list.filter(item =>
        item.storage_type === "MT" || String(item.code || "").toUpperCase() ===
          String(activeFuelmanSession?.fuel_truck || "").toUpperCase());
      sessionLocked=false;
      if(!isFuelmanDashboard && profile?.role==="fuelman" && activeFuelmanSession?.duty_type==="FUELMAN"){
        const shiftNo=activeFuelmanSession.shift==="Shift 1"?1:2;
        const closingResult=await window.KPP.db.from("stock_closing").select("storage")
          .eq("tanggal",activeFuelmanSession.tanggal).eq("shift",shiftNo)
          .eq("storage",activeFuelmanSession.fuel_truck).maybeSingle();
        if(closingResult.error)throw closingResult.error;
        sessionLocked=!!closingResult.data;
      }
      const old = storage.value;
      const options = rows.slice().sort((a,b) =>
        (a.storage_type === b.storage_type ? a.code.localeCompare(b.code) :
          a.storage_type === "MT" ? -1 : 1));
      storage.replaceChildren(new Option("-- Pilih Storage MT / FT --", ""),
        ...options.map(item => new Option(window.KPPStorage.label(item), item.code)));
      if (options.some(item => item.code === old)) storage.value = old;
      ready = true;
      storage.disabled = false;
      front.disabled = rear.disabled = sessionLocked;
      syncSource();
      restoreDraft();
      updateModeUI();
      calculate();
      if(sessionLocked){
        saveBefore.disabled=saveAfter.disabled=true;
        reset.disabled=true;
        message("FT sudah Closing. Cek sonding dan pencatatan baru dikunci; revisi hanya Admin/GL.",true);
      }else{
        await fetchEvidence();
      }
    })().catch(error => {
      storage.replaceChildren(new Option("Gagal memuat tabel tera", ""));
      message("Tabel tera gagal dimuat: " + (error.message || error) + ". Tutup lalu buka panel untuk mencoba lagi.", true);
      throw error;
    }).finally(() => { loading = null; });
    return loading;
  }
  toggle.addEventListener("click", () => {
    const opening = content.hidden;
    content.hidden = !opening;
    toggle.setAttribute("aria-expanded", String(opening));
    toggle.textContent = opening ? "SEMBUNYIKAN −" : "TAMPILKAN ＋";
    if (opening) void load().catch(() => {});
  });
  function onChoiceChange() {
    justCompletedId = null;
    stashDraft();
    syncSource();
    restoreDraft();
    updateModeUI();
    calculate();
    void fetchEvidence();
  }
  storage.addEventListener("change", onChoiceChange);
  // Make the three purpose tiles reliably clickable on desktop and mobile.
  // Explicitly handle the tile click instead of relying only on native label/radio behavior.
  purposeInputs.forEach(input => input.addEventListener("change", onChoiceChange));
  document.querySelectorAll(".fuel-quick-choice").forEach(tile => {
    tile.style.cursor = "pointer";
    tile.style.pointerEvents = "auto";
    tile.addEventListener("click", event => {
      event.preventDefault();
      const input = tile.querySelector('input[name="quickSondingPurpose"]');
      if (!input || input.checked) return;
      input.checked = true;
      input.dispatchEvent(new Event("change", {bubbles:true}));
    });
  });
  sourceSelect.addEventListener("change", onChoiceChange);
  transporterPick.addEventListener("click", () => {
    if (!ready || !needsSource()) return;
    sourceSelect.value = "TRANSPORTIR";
    onChoiceChange();
    if (storage.value.startsWith("FT") || storage.value.startsWith("MT")) {
      transporterInput.focus();
    } else {
      message("Pilih MT atau FT yang akan disonding, kemudian tulis nama Transportir.", true);
      storage.focus();
    }
  });
  transporterInput.addEventListener("input", () => {
    activeDraftKey = draftKey();
    calculate();
    if (transporterDebounce) clearTimeout(transporterDebounce);
    transporterDebounce = setTimeout(() => { void fetchEvidence(); }, 400);
  });
  transporterInput.addEventListener("change", () => {
    if (transporterDebounce) clearTimeout(transporterDebounce);
    void fetchEvidence();
  });
  front.addEventListener("input", calculate);
  rear.addEventListener("input", calculate);
  function clearLocalForm() {
    // Invalidate stale queries so an old response cannot repopulate the cleaned form.
    ++evidenceRequest;
    if (transporterDebounce) clearTimeout(transporterDebounce);
    transporterDebounce = null;
    evidence = null;
    evidenceLoadedKey = "";
    evidenceLoading = false;
    justCompletedId = null;
    inputDrafts.clear();
    activeDraftKey = "";
    purposeInputs.forEach(input => { input.checked = false; });
    storage.value = "";
    sourceSelect.value = "";
    transporterInput.value = "";
    front.value = rear.value = "";
    syncSource();
    clearResult();
    savedBefore.textContent = "Pilih FT dan asal solar untuk mulai.";
    deltaBox.hidden = true;
    updateModeUI();
  }
  reset.addEventListener("click", async () => {
    if (evidenceBusy) {
      message("Masih ada proses simpan/batal yang berjalan. Coba lagi setelah selesai.", true);
      return;
    }
    // If the selected pair has an OPEN row, cancel it explicitly on the server.
    // COMPLETED records must never be deleted or rewritten.
    const ctx = stageContext();
    evidenceBusy = true;
    reset.disabled = true;
    ++evidenceRequest; // Ignore earlier lookup responses from a different selection.
    try {
      if (ctx && needsSource()) {
        let query = window.KPP.db.from(checkTable(ctx)).select("id,status")
          .eq("user_id",ctx.userId).eq("tanggal",ctx.tanggal).eq("shift",ctx.shift);
        query = ctx.sourceType === "FT_DEST" ? query.eq("storage_mt",ctx.storage)
          : query.eq("storage",ctx.storage).eq("source_type",ctx.sourceType);
        const {data,error} = await query.eq(pairedSourceField(ctx),ctx.source)
          .eq("status","OPEN").limit(1);
        if (error) throw error;
        if (stageContext()?.key !== ctx.key) {
          throw new Error("FT atau sumber berubah. BERSIHKAN dibatalkan untuk keamanan.");
        }
        if (data?.length) {
          const ok = window.confirm(
            "Batalkan pengecekan SEBELUM yang tersimpan untuk " +
            ctx.storage + " dari " + originDescription({type:ctx.sourceType,source:ctx.source}) +
            "?\n\nCatatan ini akan ditandai DIBATALKAN di Supabase. " +
            "Pilih FT dan sumber yang sama untuk mulai pengecekan baru."
          );
          if (!ok) {
            message("Batal membersihkan. Data SEBELUM masih tersimpan dan bisa dilanjutkan.");
            return;
          }
          const response = await window.KPP.db.from(checkTable(ctx))
            .update({status:"CANCELLED",cancelled_at:new Date().toISOString()})
            .eq("id",data[0].id).eq("user_id",ctx.userId).eq("status","OPEN")
            .select("id").maybeSingle();
          if (response.error) throw response.error;
          if (!response.data?.id) {
            throw new Error("Pengecekan sudah berubah di server. Periksa lagi sebelum mengulang.");
          }
        }
      }
      clearLocalForm();
      message("✓ Bersih. Pengecekan aktif telah dibatalkan bila ada. Kamu bisa mulai lagi dengan FT/asal yang sama.");
    } catch (error) {
      message("Gagal reset: " + (error.message || error) +
        ". Form dan catatan belum dibersihkan. Periksa koneksi.", true);
      // Re-read server state before any subsequent save/cancel.
      void fetchEvidence();
    } finally {
      evidenceBusy = false;
      reset.disabled = false;
      renderSteps();
    }
  });
  copy.addEventListener("click", async () => {
    const result = calculate();
    if (!result) return;
    if (needsSource() && !selectedOrigin()) {
      message(sourceSelect.value === "TRANSPORTIR"
        ? "Isi nama Transportir minimal 2 karakter sebelum menyalin hasil."
        : "Pilih asal solar sebelum menyalin hasil.", true);
      (sourceSelect.value === "TRANSPORTIR" ? transporterInput : sourceSelect).focus();
      return;
    }
    // No BEFORE record is required for a standalone AFTER clipboard report.
    // The strict link is still required by SIMPAN SESUDAH, not by SALIN HASIL.
    if (purpose() === "AFTER" && evidenceLoading) {
      message("Sedang memeriksa data SEBELUM. Coba salin setelah pemeriksaan selesai.");
      return;
    }
    const op = window.KPPTime.operationalShift();
    const outbound = selectedOrigin()?.type === "FT_DEST";
    const transferStatus = purpose() === "BEFORE" ? (outbound ? "SEBELUM TRANFER KE" : "SEBELUM TRANFER DARI")
      : purpose() === "AFTER" ? (outbound ? "SESUDAH TRANFER KE" : "SESUDAH TRANFER DARI") : null;
    const tankLabel = result.code.replace(/^(FT|MT)/i, (_, prefix) => prefix.toUpperCase() + " ");
    // The difference below is physical sonding evidence, not an official transfer quantity.
    const ctx = stageContext();
    const hasBefore = purpose() === "AFTER" && ctx &&
      evidenceLoadedKey === ctx.key && evidence?.before_liters != null &&
      (evidence.status === "OPEN" ||
        (evidence.status === "COMPLETED" && justCompletedId === evidence.id));
    const volumeChange = hasBefore ? physicalTransferDiff(ctx,Number(evidence.before_liters),result.liters) : null;
    const report = [
      "HASIL CEK SONDING " + tankLabel +
        (transferStatus ? " " + transferStatus + " " + originDescription(selectedOrigin()) : ""),
      "Fuelman: " + String(profile?.display_name || profile?.username || "-") +
        " | Shift: " + op.shift,
      "Tanggal shift: " + op.tanggal,
      "Depan /" + Number(result.front).toLocaleString("id-ID",{minimumFractionDigits:1,maximumFractionDigits:3}) +
        "  Belakang: / " + Number(result.rear).toLocaleString("id-ID",{minimumFractionDigits:1,maximumFractionDigits:3}) + " cm",
      "Rata-rata: " + cm(result.average),
      "Hasil tera: " + liter(result.liters),
      ...(volumeChange === null ? [] : [
        "Total TF: " + (volumeChange >= 0 ? "+" : "-") + liter(Math.abs(volumeChange))
      ])
    ].join("\n");
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(report);
      else {
        const field = document.createElement("textarea");
        field.value = report;
        field.style.cssText = "position:fixed;left:-9999px";
        document.body.appendChild(field);
        field.select();
        const ok = document.execCommand("copy");
        field.remove();
        if (!ok) throw new Error("Perangkat tidak memberikan izin clipboard.");
      }
      message("✓ Hasil sonding disalin.");
    } catch (error) {
      message("Gagal menyalin: " + (error.message || error), true);
    }
  });
  document.addEventListener("kpp-auth-ready", event => {
    profile = event.detail.profile;
    panel.classList.remove("hidden");
  });
})();