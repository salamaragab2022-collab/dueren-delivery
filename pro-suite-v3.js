/* ============================================================================
 * DÜREN DELIVERY PRO SUITE V3:
 * 1. Travel Modes (Walk 25m / Bike 45m / Car 65m) — ETA, Proximity & Persisted
 * 2. Full Bilingual AR / DE Toggle (UI + German Manager Reports) — Persisted
 * 3. Daily Newspaper Change-Sheet Scanner (Änderungsliste — 1–2+ Pages OCR)
 *    Parses Zugang/Neu, Urlaub/Pause, Abgang, Street, HNr, Name, Prod & Note
 * ============================================================================ */

(function () {
  'use strict';

  const K3 = {
    TRAVEL_MODE: 'dueren_v3_travel_mode_v1',
    LANG: 'dueren_v3_lang_v1',
  };

  const TRAVEL_MODES = {
    walk: { key: 'walk', icon: '🚶', ar: 'مشي', de: 'Zu Fuß', speedMpm: 75, proxM: 25, osrm: 'foot' },
    bike: { key: 'bike', icon: '🚴', ar: 'عجلة', de: 'Fahrrad', speedMpm: 240, proxM: 45, osrm: 'bike' },
    car:  { key: 'car',  icon: '🚗', ar: 'سيارة', de: 'Auto', speedMpm: 450, proxM: 65, osrm: 'driving' },
  };
  const MODE_ORDER = ['walk', 'bike', 'car'];

  window.PRO3 = {
    travelMode: 'walk',
    lang: 'ar',
    sheetRows: [], // [{ id, action: 'add'|'pause'|'remove', street, hnr, subscriber, prod, count, note, pauseFrom, pauseUntil }]
  };

  function loadV3() {
    try {
      const m = localStorage.getItem(K3.TRAVEL_MODE);
      if (m && TRAVEL_MODES[m]) PRO3.travelMode = m;
      const l = localStorage.getItem(K3.LANG);
      if (l === 'ar' || l === 'de') PRO3.lang = l;
    } catch (e) {}
  }

  window.initProSuiteV3 = function () {
    loadV3();
    applyTravelModeUI(false);
    applyLanguageUI(false);
  };

  // --------------------------------------------------------------------------
  // 1. TRAVEL MODES (WALK / BIKE / CAR)
  // --------------------------------------------------------------------------
  window.getActiveTravelMode = function () {
    return TRAVEL_MODES[PRO3.travelMode] || TRAVEL_MODES.walk;
  };

  window.cycleTravelMode = function () {
    const idx = MODE_ORDER.indexOf(PRO3.travelMode);
    PRO3.travelMode = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    try { localStorage.setItem(K3.TRAVEL_MODE, PRO3.travelMode); } catch (e) {}
    applyTravelModeUI(true);
    if (typeof rebuildMarkersAndUI === 'function') rebuildMarkersAndUI();
  };

  function applyTravelModeUI(notify) {
    const cfg = getActiveTravelMode();
    window.DYNAMIC_PROXIMITY_METERS = cfg.proxM;

    const pill = document.getElementById('travelModePill');
    if (pill) {
      const label = PRO3.lang === 'de' ? cfg.de : cfg.ar;
      pill.innerHTML = `<span>${cfg.icon}</span><span>${label}</span>`;
    }

    const alertPill = document.getElementById('alertPill');
    if (alertPill && window.proximityAlertsEnabled !== false) {
      alertPill.innerHTML = PRO3.lang === 'de'
        ? `<span>🔔</span><span>Alarm ${cfg.proxM}m</span>`
        : `<span>🔔</span><span>تنبيه ${cfg.proxM}م</span>`;
    }

    if (notify) {
      const msg = PRO3.lang === 'de'
        ? `${cfg.icon} Modus: ${cfg.de} (Alarm ${cfg.proxM}m)`
        : `${cfg.icon} وضع الحركة: ${cfg.ar} (تنبيه الاقتراب ${cfg.proxM} متر)`;
      showToast(msg);
    }
  }

  // --------------------------------------------------------------------------
  // 2. FULL BILINGUAL AR / DE SWITCH (PERSISTED)
  // --------------------------------------------------------------------------
  const UI_STRINGS = {
    ar: {
      navDoneBtn: '✓ تم — التالي',
      scanLetterBtn: 'تصوير جواب',
      sheetScanBtn: 'ورقة التغييرات',
      routeBtn: 'ترتيب المسار',
      voiceBtn: 'صوت',
      compassBtn: 'بوصلة',
      wakeBtn: 'منع القفل',
      gloveBtn: 'وضع الفجر',
      torchBtn: 'كشاف',
      toolsBtn: 'أدوات احترافية',
      newDayBtn: 'يوم جديد',
      lockBtn: 'قفل',
      simBtn: 'محاكاة موقع',
      searchPlaceholder: 'ابحث بالشارع، رقم البيت (1a, 10)، أو اسم المشترك...',
      tabAll: 'الكل',
      tabRem: 'المتبقي',
      tabBase: '🗞️ الأساسية',
      tabSpecial: '⚠️ تنبيهات',
      tabPaused: '🏖️ إجازة',
      proTitle: '⚙️ الأدوات الاحترافية (Düren Pro)',
      langBadge: 'DE',
    },
    de: {
      navDoneBtn: '✓ Erledigt — Weiter',
      scanLetterBtn: 'Brief scannen',
      sheetScanBtn: 'Änderungsliste',
      routeBtn: 'Route optimieren',
      voiceBtn: 'Sprache',
      compassBtn: 'Kompass',
      wakeBtn: 'Display an',
      gloveBtn: 'Nachtmodus',
      torchBtn: 'Licht',
      toolsBtn: 'Pro-Tools',
      newDayBtn: 'Neuer Tag',
      lockBtn: 'Sperren',
      simBtn: 'Simulation',
      searchPlaceholder: 'Suche nach Straße, Hausnr. (1a, 10) oder Name...',
      tabAll: 'Alle',
      tabRem: 'Offen',
      tabBase: '🗞️ Stamm',
      tabSpecial: '⚠️ Hinweise',
      tabPaused: '🏖️ Urlaub',
      proTitle: '⚙️ Zusteller Pro-Tools (Düren)',
      langBadge: 'AR',
    },
  };

  window.toggleAppLanguage = function () {
    PRO3.lang = PRO3.lang === 'ar' ? 'de' : 'ar';
    try { localStorage.setItem(K3.LANG, PRO3.lang); } catch (e) {}
    applyLanguageUI(true);
    if (typeof rebuildMarkersAndUI === 'function') rebuildMarkersAndUI();
  };

  function applyLanguageUI(notify) {
    const isDe = PRO3.lang === 'de';
    const t = UI_STRINGS[PRO3.lang];
    document.documentElement.lang = PRO3.lang;
    document.documentElement.dir = isDe ? 'ltr' : 'rtl';

    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setText('navDoneBtn', t.navDoneBtn);
    setText('langPillText', t.langBadge);
    setText('lblScanLetter', t.scanLetterBtn);
    setText('lblSheetScan', t.sheetScanBtn);
    setText('lblOptimizeRoute', t.routeBtn);
    setText('lblVoicePill', t.voiceBtn);
    setText('lblCompassPill', t.compassBtn);
    setText('lblWakePill', t.wakeBtn);
    setText('lblGlovePill', t.gloveBtn);
    setText('lblTorchPill', t.torchBtn);
    setText('lblProTools', t.toolsBtn);
    setText('lblNewDay', t.newDayBtn);
    setText('lblLockApp', t.lockBtn);
    setText('proModalTitle', t.proTitle);

    const searchIn = document.getElementById('searchInput');
    if (searchIn) searchIn.placeholder = t.searchPlaceholder;

    applyTravelModeUI(false);

    if (notify) {
      showToast(isDe ? '🌐 Sprache auf Deutsch (DE) umgestellt' : '🌐 تم تحويل اللغة إلى العربية (AR)');
    }
  }

  // German Manager Report Builder (used when lang === 'de' or via DE button)
  window.buildGermanShiftReport = function () {
    const all = getAllUnifiedStops();
    const baseActive = all.filter((s) => !s.isLetter && !s.paused);
    const pausedCount = all.filter((s) => !s.isLetter && s.paused).length;
    const doneBase = baseActive.filter((s) => s.done).length;
    const letters = all.filter((s) => s.isLetter);
    const doneLetters = letters.filter((s) => s.done).length;
    const today = new Date().toISOString().slice(0, 10);
    const todayIssues = (window.PRO ? PRO.issues : []).filter((x) => x.date === today);
    const bezirk = window.PRO2 ? PRO2.activeBezirk : 'ZU01055';

    let txt = `📰 Zustellbericht — Bezirk ${bezirk}\n`;
    txt += `📅 Datum: ${today}\n`;
    txt += `✅ Zeitungen zugestellt: ${doneBase} / ${baseActive.length}\n`;
    if (pausedCount > 0) txt += `🏖️ Urlaub / Unterbrechung: ${pausedCount}\n`;
    txt += `✉️ Zusatzbriefe zugestellt: ${doneLetters} / ${letters.length}\n`;
    if (todayIssues.length > 0) {
      txt += `\n⚠️ Vorkommnisse / Nicht zustellbar (${todayIssues.length}):\n`;
      todayIssues.forEach((iss, i) => {
        txt += `${i + 1}. ${iss.address} (${iss.time} Uhr) — ${iss.reason}${iss.note ? ' | ' + iss.note : ''}\n`;
      });
    } else {
      txt += `\n✅ Keine Vorkommnisse / Reklamationen.\n`;
    }
    return txt;
  };

  window.shareGermanReportWhatsApp = function () {
    const txt = buildGermanShiftReport();
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank');
  };

  // --------------------------------------------------------------------------
  // 3. DAILY NEWSPAPER CHANGE-SHEET SCANNER (ÄNDERUNGSLISTE — 1–2+ PAGES)
  // --------------------------------------------------------------------------
  window.openSheetScannerModal = function () {
    const m = document.getElementById('sheetScannerModal');
    if (!m) return;
    m.classList.remove('hidden');
    m.classList.add('flex');
    renderSheetRowsUI();
  };

  window.closeSheetScannerModal = function () {
    const m = document.getElementById('sheetScannerModal');
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
  };

  function convertGermanDate(ddmmyyyy) {
    const m = ddmmyyyy.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
    if (!m) return '';
    let y = m[3];
    if (y.length === 2) y = '20' + y;
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  function parseChangeSheetText(rawText) {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.replace(/[|_~*•«»<>[\]{}]+/g, ' ').replace(/\s+/g, ' ').trim())
      .filter((l) => l.length >= 4);

    const results = [];
    const streetRegex =
      /([A-ZÄÖÜa-zäöüß\-\.\s]{3,36}?(?:str\.|straße|strasse|weg|platz|allee|gasse|ring|damm|ufer|hof|pfad|kamp|busch|feld|berg|garten|acker|driesch))\s+(\d{1,3}\s*[a-zA-Z]?)/i;
    const prodRegex = /\b(AZ\s*DN|DN\s*AZ|AZ|FAZ|SZ|BILD|WELT|WAMS|KSTA|RHEINISCHE|SONNTAG|EXPRESS|HANDELSBLATT)\b/i;

    let currentSectionAction = 'add';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Detect section headers on German newspaper sheets
      if (/\b(urlaub|unterbrechung|pause|vorübergehend\s*eingestellt)\b/i.test(line)) {
        currentSectionAction = 'pause';
      } else if (/\b(abgang|abgänge|kündigung|ende|nicht\s*mehr|eingestellt|keine\s*zustellung)\b/i.test(line)) {
        currentSectionAction = 'remove';
      } else if (/\b(zugang|zugänge|neukunde|neu|nachlieferung|probeabo|wiederaufnahme)\b/i.test(line)) {
        currentSectionAction = 'add';
      }

      const sm = line.match(streetRegex);
      if (!sm) continue;

      const street = typeof normalizeStreetName === 'function' ? normalizeStreetName(sm[1]) : sm[1].trim();
      const hnr = sm[2].replace(/\s+/g, '');

      // Combine neighboring lines (above and below) to find Name, Product, Dates & Notes
      const ctx = [lines[i - 1] || '', line, lines[i + 1] || ''].join(' | ');
      let action = currentSectionAction;
      if (/\b(urlaub|unterbrechung|pause)\b/i.test(line)) action = 'pause';
      else if (/\b(abgang|kündigung|ende|keine\s*zustellung)\b/i.test(line)) action = 'remove';
      else if (/\b(zugang|neu|probeabo|nachlieferung)\b/i.test(line)) action = 'add';

      // Extract product
      const pm = ctx.match(prodRegex);
      const prod = pm ? pm[1].toUpperCase().replace(/\s+/g, ' ') : 'AZ DN';

      // Extract count (e.g., 2x or "2 Stk")
      const cm = line.match(/\b([2-9])\s*(?:x|stk|ex)\b/i);
      const count = cm ? parseInt(cm[1], 10) : 1;

      // Extract Urlaub dates (e.g., 15.12.2026 - 22.12.2026)
      const dates = ctx.match(/\d{1,2}\.\d{1,2}\.\d{2,4}/g) || [];
      let pauseFrom = '';
      let pauseUntil = '';
      if (action === 'pause' && dates.length >= 1) {
        pauseFrom = convertGermanDate(dates[0]);
        pauseUntil = dates.length >= 2 ? convertGermanDate(dates[1]) : pauseFrom;
      }

      // Extract subscriber name (text on same line excluding street/hnr/prod, or previous line)
      let nameCandidate = line
        .replace(sm[0], ' ')
        .replace(prodRegex, ' ')
        .replace(/\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g, ' ')
        .replace(/\b(zugang|abgang|urlaub|neu|pause|unterbrechung|bezirk|zu\d+|523\d{2}|düren)\b/gi, ' ')
        .replace(/[^A-ZÄÖÜa-zäöüß\-\,\s&]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (nameCandidate.length < 3 && i > 0 && !streetRegex.test(lines[i - 1])) {
        const prev = lines[i - 1]
          .replace(/\b(zugang|abgang|urlaub|neu|pause|bezirk|zu\d+|datum|seite|blatt)\b/gi, ' ')
          .replace(/[^A-ZÄÖÜa-zäöüß\-\,\s&]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (prev.length >= 3 && prev.length <= 42) nameCandidate = prev;
      }

      // Extract note if next line has delivery hint
      let note = '';
      if (i + 1 < lines.length && /(briefkasten|rohr|tor|tür|hinter|links|rechts|klingel|eingang|treppe|garage)/i.test(lines[i + 1])) {
        note = lines[i + 1];
      }

      // Deduplicate same street+hnr within this scan
      if (!results.some((r) => r.street.toLowerCase() === street.toLowerCase() && r.hnr.toLowerCase() === hnr.toLowerCase())) {
        results.push({
          id: 'sh_' + Date.now() + '_' + results.length,
          action,
          street,
          hnr,
          subscriber: nameCandidate || 'مشترك جديد',
          prod,
          count,
          note,
          pauseFrom,
          pauseUntil,
        });
      }
    }

    return results;
  }

  window.handleChangeSheetPhotos = async function (e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const status = document.getElementById('sheetOcrStatus');
    const rawBox = document.getElementById('sheetRawText');
    status.classList.remove('hidden');
    status.className = 'text-xs font-bold p-2.5 rounded-xl bg-blue-50 text-[#1967d2] border border-blue-200';
    status.textContent = `⏳ جاري تحسين وقراءة ${files.length} ورقة (Änderungsliste)...`;

    try {
      await ensureTesseractLoaded();
      const worker = await Tesseract.createWorker('deu');
      let allText = '';

      for (let i = 0; i < files.length; i++) {
        status.textContent = `⏳ جاري قراءة الورقة ${i + 1} من ${files.length}...`;
        const dataUrl = await new Promise((res) => {
          const r = new FileReader();
          r.onload = (ev) => res(ev.target.result);
          r.readAsDataURL(files[i]);
        });
        const enhanced = await enhanceForOCR(dataUrl);
        const ret = await worker.recognize(enhanced);
        allText += `\n--- صفحة ${i + 1} ---\n` + ret.data.text;
      }

      await worker.terminate();

      if (rawBox) {
        rawBox.value = allText.trim();
        rawBox.classList.remove('hidden');
      }

      const parsed = parseChangeSheetText(allText);
      PRO3.sheetRows = [...PRO3.sheetRows, ...parsed];
      renderSheetRowsUI();

      if (parsed.length > 0) {
        status.className = 'text-xs font-bold p-2.5 rounded-xl bg-emerald-50 text-[#137333] border border-emerald-200';
        status.textContent = `✅ تم استخراج ${parsed.length} عنوان/تغيير من الورق! راجعهم واضغط "تطبيق الكل على الخريطة".`;
      } else {
        status.className = 'text-xs font-bold p-2.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-300';
        status.textContent = '⚠️ لم يتضح جدول عناوين تلقائياً — راجع النص المستخرج بالأسفل أو أضف سطر يدوياً.';
      }
    } catch (err) {
      status.className = 'text-xs font-bold p-2.5 rounded-xl bg-red-50 text-red-800 border border-red-200';
      status.textContent = '⚠️ تعذر تشغيل القارئ الآلي للورقة — يمكنك إضافة السطور يدوياً بالأسفل.';
    }
  };

  window.addManualSheetRow = function () {
    PRO3.sheetRows.push({
      id: 'sh_' + Date.now(),
      action: 'add',
      street: '',
      hnr: '',
      subscriber: '',
      prod: 'AZ DN',
      count: 1,
      note: '',
      pauseFrom: '',
      pauseUntil: '',
    });
    renderSheetRowsUI();
  };

  window.renderSheetRowsUI = function () {
    const list = document.getElementById('sheetParsedList');
    const applyBtn = document.getElementById('applySheetBtn');
    if (!list) return;

    if (PRO3.sheetRows.length === 0) {
      list.innerHTML = '<div class="text-center py-4 text-xs font-bold" style="color: var(--muted);">صوّر الورقتين (أو اختر صورهم) وسيتم استخراج كل الأسماء والعناوين والجرائد الجديدة هنا تلقائياً 📄</div>';
      if (applyBtn) applyBtn.classList.add('hidden');
      return;
    }

    if (applyBtn) applyBtn.classList.remove('hidden');

    list.innerHTML = PRO3.sheetRows.map((row, idx) => `
      <div class="p-2.5 rounded-xl border space-y-1.5 text-xs" style="background: var(--surface-2); border-color: var(--border);">
        <div class="flex items-center justify-between gap-2">
          <select onchange="PRO3.sheetRows[${idx}].action = this.value; renderSheetRowsUI();" class="px-2 py-1 rounded-lg border text-xs font-black" style="background: var(--surface); border-color: var(--border);">
            <option value="add" ${row.action === 'add' ? 'selected' : ''}>➕ جريدة جديدة (Zugang)</option>
            <option value="pause" ${row.action === 'pause' ? 'selected' : ''}>🏖️ إجازة (Urlaub)</option>
            <option value="remove" ${row.action === 'remove' ? 'selected' : ''}>❌ إيقاف (Abgang)</option>
          </select>
          <button type="button" onclick="PRO3.sheetRows.splice(${idx},1); renderSheetRowsUI();" class="text-red-500 font-black px-1.5">✕</button>
        </div>

        <div class="grid grid-cols-3 gap-1.5">
          <input type="text" value="${row.street}" list="duerenStreets" dir="ltr" placeholder="الشارع (Straße)" onchange="PRO3.sheetRows[${idx}].street = this.value" class="col-span-2 px-2 py-1.5 rounded-lg border font-latin font-bold" style="background: var(--surface); border-color: var(--border);" />
          <input type="text" value="${row.hnr}" dir="ltr" placeholder="رقم" onchange="PRO3.sheetRows[${idx}].hnr = this.value" class="px-2 py-1.5 rounded-lg border font-latin font-bold" style="background: var(--surface); border-color: var(--border);" />
        </div>

        <div class="grid grid-cols-3 gap-1.5">
          <input type="text" value="${row.subscriber}" placeholder="اسم المشترك" onchange="PRO3.sheetRows[${idx}].subscriber = this.value" class="col-span-2 px-2 py-1.5 rounded-lg border font-bold" style="background: var(--surface); border-color: var(--border);" />
          <input type="text" value="${row.prod}" dir="ltr" placeholder="AZ DN" onchange="PRO3.sheetRows[${idx}].prod = this.value" class="px-2 py-1.5 rounded-lg border font-latin font-bold" style="background: var(--surface); border-color: var(--border);" />
        </div>

        ${row.action === 'pause' ? `
          <div class="grid grid-cols-2 gap-1.5">
            <input type="date" value="${row.pauseFrom}" onchange="PRO3.sheetRows[${idx}].pauseFrom = this.value" class="px-2 py-1 rounded-lg border text-[11px]" style="background: var(--surface); border-color: var(--border);" />
            <input type="date" value="${row.pauseUntil}" onchange="PRO3.sheetRows[${idx}].pauseUntil = this.value" class="px-2 py-1 rounded-lg border text-[11px]" style="background: var(--surface); border-color: var(--border);" />
          </div>
        ` : `
          <input type="text" value="${row.note}" placeholder="ملاحظة (اختياري)" onchange="PRO3.sheetRows[${idx}].note = this.value" class="w-full px-2 py-1 rounded-lg border text-[11px]" style="background: var(--surface); border-color: var(--border);" />
        `}
      </div>
    `).join('');
  };

  window.applyParsedSheetChanges = async function () {
    if (PRO3.sheetRows.length === 0) return;
    const btn = document.getElementById('applySheetBtn');
    btn.disabled = true;
    btn.textContent = '⏳ جاري تحديد مواقع العناوين وتطبيق التغييرات...';

    let added = 0, paused = 0, removed = 0;

    for (const row of PRO3.sheetRows) {
      const street = typeof normalizeStreetName === 'function' ? normalizeStreetName(row.street || '') : (row.street || '').trim();
      const hnr = (row.hnr || '').trim();
      if (!street || !hnr) continue;

      const existingIdx = window.BASE_STOPS.findIndex(
        (s) => s.street.toLowerCase() === street.toLowerCase() && s.hnr.toLowerCase() === hnr.toLowerCase()
      );

      if (row.action === 'remove') {
        if (existingIdx !== -1) {
          window.BASE_STOPS.splice(existingIdx, 1);
          removed++;
        }
      } else if (row.action === 'pause') {
        if (existingIdx !== -1) {
          const today = new Date().toISOString().slice(0, 10);
          window.BASE_STOPS[existingIdx].pauseFrom = row.pauseFrom || today;
          window.BASE_STOPS[existingIdx].pauseUntil = row.pauseUntil || today;
          paused++;
        }
      } else {
        // Add new subscriber (or update existing)
        if (existingIdx !== -1) {
          window.BASE_STOPS[existingIdx].subscriber = row.subscriber || window.BASE_STOPS[existingIdx].subscriber;
          window.BASE_STOPS[existingIdx].prod = row.prod || window.BASE_STOPS[existingIdx].prod;
          if (row.note) {
            window.BASE_STOPS[existingIdx].note = row.note;
            window.BASE_STOPS[existingIdx].special = true;
          }
          added++;
        } else {
          const coords = await geocodeDuerenAddress(street, hnr);
          if (!coords) continue;
          const nextId = window.BASE_STOPS.reduce((m, x) => Math.max(m, x.id), 0) + 1;
          window.BASE_STOPS.push({
            id: nextId,
            stage: 1,
            street,
            hnr,
            subscriber: row.subscriber || 'مشترك جديد',
            prod: row.prod || 'AZ DN',
            count: row.count || 1,
            note: row.note || 'جريدة جديدة (Zugang)',
            special: true,
            lat: coords.lat,
            lng: coords.lng,
          });
          added++;
        }
      }
    }

    localStorage.setItem('dueren_pro_custom_stops_v1', JSON.stringify(window.BASE_STOPS));
    if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
    if (typeof window.rebuildMarkersAndUI === 'function') rebuildMarkersAndUI();

    PRO3.sheetRows = [];
    renderSheetRowsUI();
    btn.disabled = false;
    btn.textContent = '✓ تطبيق كل التغييرات على الخريطة والقائمة';
    closeSheetScannerModal();

    showToast(`📄 تم التطبيق! (+${added} جديد • 🏖️ ${paused} إجازة • ❌ ${removed} إيقاف)`, 4500);
  };
})();
