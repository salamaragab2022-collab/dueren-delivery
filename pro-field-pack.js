/* ============================================================================
 * DÜREN DELIVERY PRO — FIELD PACK (24 PRO FEATURES, CLEAN MODULAR EXTENSION)
 * Features: #3 Breadcrumb, #5 After-Next, #6 L/R Side, #7 Bearing Arrow,
 * #8 Stage Filters, #9 Street View, #10 Auto-Reroute, #11 Combined Newspaper+Letter,
 * #13 Excluded Alarm, #15 Mailbox Type, #20 2x Double-Check, #22 Dark OCR Boost,
 * #23 Scanner Flash, #24 Letters-by-Street, #25 Paper-Type Pin Color,
 * #27 Tap-on-Map Unlocated Letter, #29 Offline Subscriber Match,
 * #32 Rain-Lock Guard, #33 Auto Dawn/Day, #35 Bike HUD Mode,
 * #36 Live Remaining Bag Counter, #38 Hide Done Pins, #39 Pin Size,
 * #48 Route Walkthrough Playback
 * ============================================================================ */

(function () {
  'use strict';

  const KF = {
    SETTINGS: 'dueren_fp_settings_v1',
    BREADCRUMB: 'dueren_fp_breadcrumb_v1',
  };

  window.FP = {
    settings: {
      breadcrumbEnabled: true,
      autoReroute: true,
      autoDawnTheme: false,
      hideDonePins: false,
      pinSize: 'normal', // 'normal' | 'large' | 'xlarge'
    },
    breadcrumbPts: [],
    breadcrumbLine: null,
    excludedAlertedKeys: new Set(),
    rainLocked: false,
    bikeHudOpen: false,
    tapToPlaceLetter: null, // { name, street, hnr, urgent }
    walkthroughTimer: null,
    walkthroughIdx: 0,
    pendingDoubleCheckStopId: null,
    scannerTorchOn: false,
  };

  function loadFP() {
    try {
      const s = JSON.parse(localStorage.getItem(KF.SETTINGS) || '{}');
      Object.assign(FP.settings, s);
      // One-time v32 upgrade: keep delivered pins visible in solid green ✓ (do not hide them)
      if (!localStorage.getItem('dueren_v32_green_done_pins')) {
        FP.settings.autoReroute = true;
        FP.settings.hideDonePins = false;
        saveFPSettings();
        localStorage.setItem('dueren_v32_green_done_pins', '1');
      }
      const today = new Date().toISOString().slice(0, 10);
      const bc = JSON.parse(localStorage.getItem(KF.BREADCRUMB) || 'null');
      if (bc && bc.date === today && Array.isArray(bc.pts)) {
        FP.breadcrumbPts = bc.pts;
      }
    } catch (e) {}
  }

  function saveFPSettings() {
    try { localStorage.setItem(KF.SETTINGS, JSON.stringify(FP.settings)); } catch (e) {}
  }

  function saveBreadcrumb() {
    try {
      const today = new Date().toISOString().slice(0, 10);
      localStorage.setItem(KF.BREADCRUMB, JSON.stringify({ date: today, pts: FP.breadcrumbPts.slice(-500) }));
    } catch (e) {}
  }

  window.initFieldPack = function () {
    loadFP();
    // Always Dark Mode by default as requested
    document.body.classList.add('dark-ui');
    applyPinSizeUI();
    applyHideDonePins();
    applyAutoDawnTheme();
    syncFieldPackControlsUI();
    if (FP.settings.breadcrumbEnabled && FP.breadcrumbPts.length > 1 && window.map) {
      drawBreadcrumbLine();
    }
    updateRemainingBagBar();
    updateWideShiftDeliverBar();
  };

  // --------------------------------------------------------------------------
  // WIDE ONE-TAP SHIFT DELIVERY BAR (APPEARS WHEN SHIFT STARTS WITH ▶️ ابدأ)
  // --------------------------------------------------------------------------
  window.updateWideShiftDeliverBar = function () {
    const bar = document.getElementById('wideShiftDeliverBar');
    if (!bar) return;
    const isShiftActive = !!(window.PRO && PRO.shift && PRO.shift.active);
    const target = window.currentNavTarget;

    if (!isShiftActive) {
      bar.classList.add('hidden');
      return;
    }

    bar.classList.remove('hidden');

    if (!target) {
      document.getElementById('wsbHnr').textContent = '🎉';
      document.getElementById('wsbStreet').textContent = 'تم تسليم جميع العناوين!';
      document.getElementById('wsbSub').textContent = 'اضغط ⏹️ إنهاء لحفظ الوردية';
      document.getElementById('wsbNote').classList.add('hidden');
      document.getElementById('wsbActionHint').textContent = 'مكتمل ✓';
      return;
    }

    const isLtr = !!target.isLetter;
    document.getElementById('wsbHnr').textContent = target.hnr;
    document.getElementById('wsbHnr').style.backgroundColor = isLtr ? '#d93025' : '#10b981';
    document.getElementById('wsbHnr').style.color = isLtr ? '#ffffff' : '#052e16';
    document.getElementById('wsbStreet').textContent = `${target.street} ${target.hnr}`;
    const sideIcon = target.side === 'L' ? ' ⬅️' : target.side === 'R' ? ' ➡️' : '';
    const mbIcon = target.mailboxType ? ` ${target.mailboxType}` : '';
    document.getElementById('wsbSub').textContent = `👤 ${target.subscriber} • ${target.prod}${sideIcon}${mbIcon}`;
    document.getElementById('wsbActionHint').textContent = 'اضغط هنا للتسليم ← التالي ✓';

    const noteEl = document.getElementById('wsbNote');
    if (target.note) {
      noteEl.textContent = isLtr ? `✉️ ${target.note}` : `⚠️ ${target.note}`;
      noteEl.classList.remove('hidden');
    } else {
      noteEl.classList.add('hidden');
    }
  };

  window.tapWideShiftBarDeliver = function () {
    const target = window.currentNavTarget;
    if (!target) return;
    if (!target.isLetter && (target.count || 1) > 1 && typeof requestStopToggleWithDoubleCheck === 'function') {
      requestStopToggleWithDoubleCheck(target.id);
      return;
    }
    completeCurrentNavStop();
    if (window.currentNavTarget && window.map) {
      window.map.flyTo([window.currentNavTarget.lat, window.currentNavTarget.lng], 18, { duration: 0.55 });
    }
    updateWideShiftDeliverBar();
  };

  // --------------------------------------------------------------------------
  // #3: LIVE GPS BREADCRUMB TRAIL
  // --------------------------------------------------------------------------
  function drawBreadcrumbLine() {
    if (!window.map) return;
    if (!FP.settings.breadcrumbEnabled) {
      if (FP.breadcrumbLine) {
        try { window.map.removeLayer(FP.breadcrumbLine); } catch (e) {}
        FP.breadcrumbLine = null;
      }
      return;
    }
    if (FP.breadcrumbPts.length < 2) return;
    if (!FP.breadcrumbLine) {
      FP.breadcrumbLine = L.polyline(FP.breadcrumbPts, {
        color: '#10b981',
        weight: 4,
        opacity: 0.72,
        dashArray: '4, 6',
      }).addTo(window.map);
    } else {
      FP.breadcrumbLine.setLatLngs(FP.breadcrumbPts);
    }
  }

  window.recordBreadcrumbPoint = function (lat, lng) {
    if (!FP.settings.breadcrumbEnabled) return;
    const last = FP.breadcrumbPts[FP.breadcrumbPts.length - 1];
    if (!last || distMeters(last[0], last[1], lat, lng) >= 6) {
      FP.breadcrumbPts.push([lat, lng]);
      saveBreadcrumb();
      drawBreadcrumbLine();
    }
  };

  window.clearBreadcrumbTrail = function () {
    FP.breadcrumbPts = [];
    saveBreadcrumb();
    if (FP.breadcrumbLine && window.map) {
      try { window.map.removeLayer(FP.breadcrumbLine); } catch (e) {}
      FP.breadcrumbLine = null;
    }
  };

  // --------------------------------------------------------------------------
  // #5: NEXT + AFTER-NEXT PREVIEW & #7 LIVE BEARING ARROW & #35 BIKE HUD SYNC
  // --------------------------------------------------------------------------
  function calcBearing(lat1, lon1, lat2, lon2) {
    const r = (d) => (d * Math.PI) / 180;
    const dL = r(lon2 - lon1);
    const y = Math.sin(dL) * Math.cos(r(lat2));
    const x = Math.cos(r(lat1)) * Math.sin(r(lat2)) - Math.sin(r(lat1)) * Math.cos(r(lat2)) * Math.cos(dL);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  window.updateNextAndHudExtras = function (target, remainingList) {
    // #5 After-Next Preview
    const afterEl = document.getElementById('navAfterNext');
    if (afterEl) {
      if (target && Array.isArray(remainingList) && remainingList.length > 1) {
        const others = remainingList.filter((x) => x.uid !== target.uid);
        let after = others[0];
        let bestD = distMeters(target.lat, target.lng, after.lat, after.lng);
        for (const o of others) {
          const d = distMeters(target.lat, target.lng, o.lat, o.lng);
          if (d < bestD) { bestD = d; after = o; }
        }
        const sideTag = after.side === 'L' ? ' ⬅️' : after.side === 'R' ? ' ➡️' : '';
        const isDe = window.PRO3 && PRO3.lang === 'de';
        afterEl.textContent = isDe
          ? `⏭️ Danach: ${after.street} ${after.hnr}${sideTag} (${Math.round(bestD)}m)`
          : `⏭️ بعدها: ${after.street} ${after.hnr}${sideTag} (${Math.round(bestD)} م)`;
        afterEl.classList.remove('hidden');
      } else {
        afterEl.classList.add('hidden');
      }
    }

    // #7 Live Bearing Arrow in Nav Box & Bike HUD
    const arrowEl = document.getElementById('navBearingArrow');
    const hudArrow = document.getElementById('bikeHudArrow');
    if (target && window.userPos) {
      const bearing = calcBearing(window.userPos.lat, window.userPos.lng, target.lat, target.lng);
      const rel = bearing - ((window.PRO && PRO.headingDeg) || 0);
      if (arrowEl) {
        arrowEl.style.transform = `rotate(${rel.toFixed(0)}deg)`;
        arrowEl.classList.remove('hidden');
      }
      if (hudArrow) hudArrow.style.transform = `rotate(${rel.toFixed(0)}deg)`;
    } else if (arrowEl) {
      arrowEl.classList.add('hidden');
    }

    // #11 Combined Newspaper + Letter Alert check
    const comboEl = document.getElementById('navComboBadge');
    if (comboEl) {
      if (target && hasCombinedStop(target)) {
        comboEl.classList.remove('hidden');
      } else {
        comboEl.classList.add('hidden');
      }
    }

    // #35 Bike HUD Sync
    if (FP.bikeHudOpen && target) {
      document.getElementById('bikeHudHnr').textContent = target.hnr;
      document.getElementById('bikeHudStreet').textContent = `${target.street} ${target.hnr}`;
      document.getElementById('bikeHudSub').textContent = `${target.subscriber} • ${target.prod}${target.side === 'L' ? ' ⬅️ شمال' : target.side === 'R' ? ' ➡️ يمين' : ''}`;
      document.getElementById('bikeHudDist').textContent = document.getElementById('navDistTime')?.textContent || '';
      const hudNote = document.getElementById('bikeHudNote');
      if (target.note) {
        hudNote.textContent = `⚠️ ${target.note}`;
        hudNote.classList.remove('hidden');
      } else {
        hudNote.classList.add('hidden');
      }
    }

    // #36 Update Live Remaining Bag Counter & Wide Shift Bar
    updateRemainingBagBar();
    updateWideShiftDeliverBar();
  };

  // --------------------------------------------------------------------------
  // #11: COMBINED STOP DETECTOR (NEWSPAPER + LETTER AT SAME HOUSE)
  // --------------------------------------------------------------------------
  window.hasCombinedStop = function (item) {
    if (!item || !item.street || !item.hnr) return false;
    const st = item.street.toLowerCase();
    const hn = item.hnr.toLowerCase();
    if (item.isLetter) {
      return (window.BASE_STOPS || []).some(
        (s) => !window.baseDone[s.id] && s.street.toLowerCase() === st && s.hnr.toLowerCase() === hn
      );
    } else {
      return (window.tempLetters || []).some(
        (l) => !l.done && l.street.toLowerCase() === st && l.hnr.toLowerCase() === hn
      );
    }
  };

  // --------------------------------------------------------------------------
  // #13: EXCLUDED HOUSE PROXIMITY ALARM (18m WARNING!)
  // --------------------------------------------------------------------------
  window.checkExcludedProximityAlarm = function (lat, lng) {
    const list = (window.PRO3 && PRO3.excludedList) || [];
    for (const ex of list) {
      if (!ex.lat || !ex.lng) continue;
      const key = `${ex.street}_${ex.hnr}`;
      const d = distMeters(lat, lng, ex.lat, ex.lng);
      if (d <= 20 && !FP.excludedAlertedKeys.has(key)) {
        FP.excludedAlertedKeys.add(key);
        if (navigator.vibrate) navigator.vibrate([250, 100, 250, 100, 350]);
        if (typeof playSubtleChime === 'function') playSubtleChime();
        const msg = `🚫 انتبه! ${ex.address || (ex.street + ' ' + ex.hnr)} عنوان مستبعد — لا توزع هنا!`;
        showToast(msg, 5500);
        if (window.PRO && PRO.settings.voiceEnabled && typeof speakArabic === 'function') {
          speakArabic(`تحذير! البيت رقم ${ex.hnr} مستبعد. لا توزع هنا!`);
        }
      } else if (d > 40) {
        FP.excludedAlertedKeys.delete(key);
      }
    }
  };

  // --------------------------------------------------------------------------
  // #10: AUTO-REROUTE ON OUT-OF-ORDER DELIVERY
  // --------------------------------------------------------------------------
  window.maybeAutoReroute = function () {
    if (!FP.settings.autoReroute) return;
    if (typeof optimizeRouteNow === 'function') {
      optimizeRouteNow();
    }
  };

  // --------------------------------------------------------------------------
  // #20: DOUBLE-CHECK CONFIRMATION MODAL FOR 2x HOUSES (e.g. AZ DN + FAZ)
  // --------------------------------------------------------------------------
  window.requestStopToggleWithDoubleCheck = function (stopId) {
    const stop = (window.BASE_STOPS || []).find((s) => s.id === stopId);
    if (!stop || window.baseDone[stopId] || (stop.count || 1) <= 1) {
      toggleBaseStop(stopId);
      return;
    }
    FP.pendingDoubleCheckStopId = stopId;
    document.getElementById('dcAddrTitle').textContent = `${stop.street} ${stop.hnr} — ${stop.subscriber}`;
    const parts = (stop.prod || 'AZ DN').split(/\s*\+\s*/).filter(Boolean);
    const items = parts.length > 1 ? parts : Array.from({ length: stop.count }, (_, i) => `${stop.prod} #${i + 1}`);
    document.getElementById('dcItemsList').innerHTML = items.map((p, i) => `
      <label class="flex items-center gap-2.5 p-2.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs font-black cursor-pointer">
        <input type="checkbox" class="dc-item-chk w-5 h-5 accent-[#137333]" checked />
        <span>📰 ${p}</span>
      </label>
    `).join('');
    const m = document.getElementById('doubleCheckModal');
    m.classList.remove('hidden');
    m.classList.add('flex');
  };

  window.confirmDoubleCheckDelivery = function () {
    const id = FP.pendingDoubleCheckStopId;
    FP.pendingDoubleCheckStopId = null;
    document.getElementById('doubleCheckModal').classList.add('hidden');
    if (id) toggleBaseStop(id);
  };

  // --------------------------------------------------------------------------
  // #23: IN-CAMERA FLASHLIGHT TOGGLE INSIDE SCANNER
  // --------------------------------------------------------------------------
  window.toggleScannerTorch = async function () {
    const stream = window.activeStream;
    if (!stream) {
      showToast('⚠️ افتح المعاينة الحية أولاً لتشغيل فلاش الكاميرا.');
      return;
    }
    try {
      const track = stream.getVideoTracks()[0];
      FP.scannerTorchOn = !FP.scannerTorchOn;
      await track.applyConstraints({ advanced: [{ torch: FP.scannerTorchOn }] });
      showToast(FP.scannerTorchOn ? '🔦 تم تشغيل فلاش الكاميرا' : '🔦 تم إطفاء الفلاش');
    } catch (e) {
      showToast('⚠️ جهازك لا يدعم تشغيل الفلاش مع معاينة المتصفح.');
    }
  };

  // --------------------------------------------------------------------------
  // #27: TAP-ON-MAP PLACEMENT FOR UNLOCATED LETTERS
  // --------------------------------------------------------------------------
  window.startTapToPlaceLetter = function (letterDraft) {
    FP.tapToPlaceLetter = letterDraft;
    closeScannerModal();
    showToast(`👆 اضغط على مكان (${letterDraft.street} ${letterDraft.hnr}) على الخريطة لوضع الدبوس!`, 6000);
    document.getElementById('map')?.classList.add('manual-sim-cursor');
  };

  window.handleMapClickForFieldPack = function (latlng) {
    if (!FP.tapToPlaceLetter) return false;
    const draft = FP.tapToPlaceLetter;
    FP.tapToPlaceLetter = null;
    document.getElementById('map')?.classList.remove('manual-sim-cursor');

    const newLetter = {
      id: 'ltr_' + Date.now(),
      subscriber: draft.name,
      street: draft.street,
      hnr: draft.hnr,
      urgent: !!draft.urgent,
      lat: latlng.lat,
      lng: latlng.lng,
      done: false,
      date: new Date().toISOString().slice(0, 10),
    };
    window.tempLetters.push(newLetter);
    localStorage.setItem(window.TEMP_LETTERS_KEY, JSON.stringify(window.tempLetters));
    rebuildMarkersAndUI();
    showToast(`✉️ تم وضع دبوس الجواب (${draft.street} ${draft.hnr}) بنجاح!`);
    return true;
  };

  // --------------------------------------------------------------------------
  // #29: INSTANT OFFLINE MATCH LETTER TO EXISTING SUBSCRIBER
  // --------------------------------------------------------------------------
  window.matchExistingSubscriberOffline = function (street, hnr, name) {
    const normSt = (v) => (v || '').toLowerCase().replace(/str\.?$/i, 'straße').replace(/strasse$/i, 'straße').replace(/[^a-zäöüß]/g, '');
    const normHn = (v) => (v || '').toLowerCase().replace(/\s+/g, '');
    const st = normSt(street);
    const hn = normHn(hnr);
    if (!st || !hn) return null;
    // STRICT: Only match an existing stop if BOTH street AND exact house number match!
    // Never match by name alone (e.g. "Hans" or "Karl" would jump to a completely different house!)
    const exact = (window.BASE_STOPS || []).find(
      (s) => normSt(s.street) === st && normHn(s.hnr) === hn
    );
    if (exact) return { lat: exact.lat, lng: exact.lng, matched: true, exact: true };
    return null;
  };

  // --------------------------------------------------------------------------
  // #32: RAIN-LOCK TOUCH GUARD
  // --------------------------------------------------------------------------
  window.toggleRainLock = function () {
    FP.rainLocked = !FP.rainLocked;
    const ov = document.getElementById('rainLockOverlay');
    if (ov) {
      ov.classList.toggle('hidden', !FP.rainLocked);
      ov.classList.toggle('flex', FP.rainLocked);
    }
    if (FP.rainLocked) {
      syncRainLockCard();
      showToast('🌧️ تم قفل لمس الشاشة ضد المطر — فقط زر التسليم شغال!');
    } else {
      showToast('☀️ تم إلغاء قفل المطر.');
    }
  };

  function syncRainLockCard() {
    const t = window.currentNavTarget;
    if (!t) return;
    const el = document.getElementById('rainLockTargetText');
    if (el) el.textContent = `${t.street} ${t.hnr} — ${t.subscriber}`;
  }

  window.rainLockDeliverNext = function () {
    completeCurrentNavStop();
    setTimeout(syncRainLockCard, 120);
  };

  // --------------------------------------------------------------------------
  // #33: AUTO DAWN/DAY THEME SWITCH
  // --------------------------------------------------------------------------
  function applyAutoDawnTheme() {
    if (!FP.settings.autoDawnTheme) return;
    const hr = new Date().getHours();
    const min = new Date().getMinutes();
    const isDarkTime = hr >= 21 || hr < 6 || (hr === 6 && min < 45);
    document.body.classList.toggle('dark-ui', isDarkTime);
  }

  // --------------------------------------------------------------------------
  // #35: BIKE HUD FOCUS MODE
  // --------------------------------------------------------------------------
  window.toggleBikeHudMode = function () {
    FP.bikeHudOpen = !FP.bikeHudOpen;
    const el = document.getElementById('bikeHudOverlay');
    if (el) {
      el.classList.toggle('hidden', !FP.bikeHudOpen);
      el.classList.toggle('flex', FP.bikeHudOpen);
    }
    if (FP.bikeHudOpen && window.currentNavTarget) {
      updateNextAndHudExtras(window.currentNavTarget, []);
    }
  };

  // --------------------------------------------------------------------------
  // #36: LIVE REMAINING BAG COUNTER (ONLY SHOWS COUNT AFTER TODAY'S SHEET IS LOADED)
  // --------------------------------------------------------------------------
  window.isTodaysWorkSheetLoaded = function () {
    try {
      const today = new Date().toISOString().slice(0, 10);
      return localStorage.getItem('dueren_sheet_loaded_date') === today;
    } catch (e) {
      return false;
    }
  };

  window.markTodaysWorkSheetLoaded = function () {
    try {
      const today = new Date().toISOString().slice(0, 10);
      localStorage.setItem('dueren_sheet_loaded_date', today);
    } catch (e) {}
    updateRemainingBagBar();
  };

  window.clearTodaysWorkSheetLoaded = function () {
    try { localStorage.removeItem('dueren_sheet_loaded_date'); } catch (e) {}
    updateRemainingBagBar();
  };

  window.updateRemainingBagBar = function () {
    const el = document.getElementById('pickupBundleBar');
    if (!el) return;
    const isDe = window.PRO3 && PRO3.lang === 'de';

    if (!isTodaysWorkSheetLoaded()) {
      el.innerHTML = isDe
        ? `<button type="button" onclick="openSheetScannerModal()" class="w-full text-left underline decoration-dotted">📄 Tages-Zustellbuch scannen, um die genaue Zeitungsanzahl anzuzeigen</button>`
        : `<button type="button" onclick="openSheetScannerModal()" class="w-full text-right underline decoration-dotted">📄 صوّر وحمّل ورقة العمل (Zustellbuch) لحساب عدد الجرائد في شنطتك اليوم</button>`;
      return;
    }

    const remainingBase = (window.BASE_STOPS || []).filter(
      (s) => !window.baseDone[s.id] && !(typeof isStopPausedToday === 'function' && isStopPausedToday(s))
    );
    const remainingLetters = (window.tempLetters || []).filter((l) => !l.done).length;
    const counts = {};
    let totalCopies = 0;

    for (const s of remainingBase) {
      const prodStr = (s.prod || 'AZ DN').trim();
      const parts = prodStr.split(/\s*\+\s*/).filter(Boolean);
      if (parts.length > 1) {
        parts.forEach((p) => { counts[p] = (counts[p] || 0) + 1; totalCopies += 1; });
      } else {
        const c = Math.max(1, Number(s.count) || 1);
        counts[prodStr] = (counts[prodStr] || 0) + c;
        totalCopies += c;
      }
    }

    const breakdown = Object.entries(counts).map(([p, n]) => `${n}× ${p}`).join(' + ') || '0';
    const ltrTxt = remainingLetters > 0 ? (isDe ? ` + ${remainingLetters} Briefe` : ` + ${remainingLetters} جواب`) : '';

    el.innerHTML = isDe
      ? `<span>🎒 <b>Noch in der Tasche:</b> <span class="font-latin">${breakdown}${ltrTxt}</span> (<b>${totalCopies} Ztg.</b>)</span>`
      : `<span>🎒 <b>باقي في شنطتك الآن:</b> <span class="font-latin">${breakdown}${ltrTxt}</span> (<b>${totalCopies} جريدة</b>)</span>`;
  };

  // --------------------------------------------------------------------------
  // #38: HIDE DONE PINS TOGGLE & #39 PIN SIZE SELECTOR
  // --------------------------------------------------------------------------
  window.toggleHideDonePins = function (val) {
    FP.settings.hideDonePins = typeof val === 'boolean' ? val : !FP.settings.hideDonePins;
    saveFPSettings();
    applyHideDonePins();
    syncFieldPackControlsUI();
    showToast(FP.settings.hideDonePins ? '👁️ تم إخفاء الدبابيس المُسلّمة من الخريطة' : '👁️ تم إظهار جميع الدبابيس');
  };

  window.applyHideDonePins = function () {
    const hide = !!FP.settings.hideDonePins;
    if (window.baseMarkers && window.BASE_STOPS) {
      window.BASE_STOPS.forEach((s) => {
        const m = window.baseMarkers[s.id];
        if (!m) return;
        const done = !!window.baseDone[s.id];
        if (m._icon) m._icon.style.display = hide && done ? 'none' : '';
      });
    }
    if (window.letterMarkers && window.tempLetters) {
      window.tempLetters.forEach((l) => {
        const m = window.letterMarkers[l.id];
        if (!m) return;
        if (m._icon) m._icon.style.display = hide && l.done ? 'none' : '';
      });
    }
  };

  window.setPinSizeMode = function (size) {
    FP.settings.pinSize = size;
    saveFPSettings();
    applyPinSizeUI();
    showToast(`📍 حجم الدبابيس: ${size === 'xlarge' ? 'ضخم' : size === 'large' ? 'كبير' : 'عادي'}`);
  };

  function applyPinSizeUI() {
    const scale = FP.settings.pinSize === 'xlarge' ? 1.38 : FP.settings.pinSize === 'large' ? 1.18 : 1;
    document.documentElement.style.setProperty('--pin-scale', String(scale));
  }

  // --------------------------------------------------------------------------
  // #48: ROUTE WALKTHROUGH PLAYBACK (TRAINING MODE FOR NEW BEZIRK)
  // --------------------------------------------------------------------------
  window.toggleRouteWalkthrough = function () {
    if (FP.walkthroughTimer) {
      clearInterval(FP.walkthroughTimer);
      FP.walkthroughTimer = null;
      showToast('⏹️ تم إيقاف الجولة التدريبية.');
      return;
    }

    const stops = (window.BASE_STOPS || []).filter(
      (s) => !(typeof isStopPausedToday === 'function' && isStopPausedToday(s))
    );
    if (stops.length === 0) return;

    closeProToolsModal();
    FP.walkthroughIdx = 0;
    showToast('▶️ بدأت الجولة التدريبية (بيت ورا بيت لحفظ الشوارع — اضغط مرة تانية للإيقاف)', 4000);

    const visitNext = () => {
      if (FP.walkthroughIdx >= stops.length) {
        clearInterval(FP.walkthroughTimer);
        FP.walkthroughTimer = null;
        showToast('🏁 انتهت الجولة التدريبية بنجاح!');
        return;
      }
      const s = stops[FP.walkthroughIdx++];
      window.map.flyTo([s.lat, s.lng], 18, { duration: 0.7 });
      setTimeout(() => {
        if (window.baseMarkers && window.baseMarkers[s.id]) window.baseMarkers[s.id].openPopup();
      }, 650);
    };

    visitNext();
    FP.walkthroughTimer = setInterval(visitNext, 2600);
  };

  // Settings toggles helper
  window.setFPBoolSetting = function (key, val) {
    FP.settings[key] = !!val;
    saveFPSettings();
    if (key === 'breadcrumbEnabled') drawBreadcrumbLine();
    if (key === 'autoDawnTheme') applyAutoDawnTheme();
    syncFieldPackControlsUI();
  };

  function syncFieldPackControlsUI() {
    const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = !!v; };
    setChk('fpBreadcrumbChk', FP.settings.breadcrumbEnabled);
    setChk('fpAutoRerouteChk', FP.settings.autoReroute);
    setChk('fpAutoDawnChk', FP.settings.autoDawnTheme);
    setChk('fpHideDoneChk', FP.settings.hideDonePins);
    const ps = document.getElementById('fpPinSizeSel');
    if (ps) ps.value = FP.settings.pinSize || 'normal';
  }
})();
