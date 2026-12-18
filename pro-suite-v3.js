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
    EXCLUDED_LIST: 'dueren_v3_excluded_list_v1',
  };

  const TRAVEL_MODES = {
    bike: { key: 'bike', icon: '🚴', ar: 'عجلة', de: 'Fahrrad', speedMpm: 240, proxM: 45, osrm: 'bike', gmaps: 'bicycling', routeBase: 'https://routing.openstreetmap.de/routed-bike/route/v1/driving' },
    walk: { key: 'walk', icon: '🚶', ar: 'مشي', de: 'Zu Fuß', speedMpm: 75, proxM: 25, osrm: 'foot', gmaps: 'walking', routeBase: 'https://routing.openstreetmap.de/routed-foot/route/v1/driving' },
    car:  { key: 'car',  icon: '🚗', ar: 'سيارة', de: 'Auto', speedMpm: 450, proxM: 65, osrm: 'driving', gmaps: 'driving', routeBase: 'https://routing.openstreetmap.de/routed-car/route/v1/driving' },
  };
  const MODE_ORDER = ['bike', 'walk', 'car'];

  window.PRO3 = {
    travelMode: 'bike',
    lang: 'ar',
    sheetRows: [], // [{ id, action: 'add'|'pause'|'remove', street, hnr, subscriber, prod, count, note, pauseFrom, pauseUntil }]
    excludedList: [],
    excludedMarkers: [],
    pickupAlertShown: false,
  };

  function loadV3() {
    try {
      const m = localStorage.getItem(K3.TRAVEL_MODE);
      if (m && TRAVEL_MODES[m]) PRO3.travelMode = m;
      if (!localStorage.getItem('dueren_v27_default_bike')) {
        PRO3.travelMode = 'bike';
        localStorage.setItem(K3.TRAVEL_MODE, 'bike');
        localStorage.setItem('dueren_v27_default_bike', '1');
      }
      const l = localStorage.getItem(K3.LANG);
      if (l === 'ar' || l === 'de') PRO3.lang = l;
      const ex = JSON.parse(localStorage.getItem(K3.EXCLUDED_LIST) || 'null');
      if (Array.isArray(ex) && ex.length > 0) PRO3.excludedList = ex;
    } catch (e) {}
  }

  window.initProSuiteV3 = function () {
    loadV3();
    if (PRO3.excludedList.length === 0 && window.EXCLUDED && window.EXCLUDED.address) {
      PRO3.excludedList = [{
        street: 'Ricarda-Huch-Straße',
        hnr: '14',
        address: window.EXCLUDED.address,
        subscriber: window.EXCLUDED.subscriber || '',
        note: window.EXCLUDED.note || 'keine Zustellung',
        lat: window.EXCLUDED.lat,
        lng: window.EXCLUDED.lng,
      }];
    }
    applyTravelModeUI(false);
    applyLanguageUI(false);
    renderPickupBundleCounter();
    rebuildExcludedMarkersAndBanner();
  };

  // --------------------------------------------------------------------------
  // FEATURE A: PICKUP BUNDLE COUNTER (EXACT NEWSPAPERS NEEDED AT ABLADESTELLE)
  // --------------------------------------------------------------------------
  window.computePickupBundleSummary = function () {
    const active = (window.BASE_STOPS || []).filter(
      (s) => !(typeof isStopPausedToday === 'function' && isStopPausedToday(s))
    );
    const counts = {};
    let totalCopies = 0;

    for (const s of active) {
      const prodStr = (s.prod || 'AZ DN').trim();
      const parts = prodStr.split(/\s*\+\s*/).filter(Boolean);
      if (parts.length > 1) {
        parts.forEach((p) => {
          counts[p] = (counts[p] || 0) + 1;
          totalCopies += 1;
        });
      } else {
        const c = Math.max(1, Number(s.count) || 1);
        counts[prodStr] = (counts[prodStr] || 0) + c;
        totalCopies += c;
      }
    }

    const pausedCount = (window.BASE_STOPS || []).length - active.length;
    return { counts, totalCopies, activeHouses: active.length, pausedCount };
  };

  window.renderPickupBundleCounter = function () {
    if (typeof window.updateRemainingBagBar === 'function') {
      window.updateRemainingBagBar();
      return;
    }
  };

  window.checkPickupBundleProximity = function (lat, lng) {
    if (PRO3.pickupAlertShown || !window.PICKUP || !window.PICKUP.lat) return;
    const d = distMeters(lat, lng, window.PICKUP.lat, window.PICKUP.lng);
    if (d <= 45) {
      PRO3.pickupAlertShown = true;
      const { counts, totalCopies } = computePickupBundleSummary();
      const breakdown = Object.entries(counts).map(([p, n]) => `${n}× ${p}`).join(' + ');
      const msg = PRO3.lang === 'de'
        ? `📦 Abladestelle erreicht! Heute benötigt: ${breakdown} (${totalCopies} Zeitungen)`
        : `📦 وصلت لنقطة الاستلام! العدد المطلوب اليوم: ${breakdown} (${totalCopies} جريدة)`;
      showToast(msg, 5500);
    }
  };

  // --------------------------------------------------------------------------
  // FEATURE B: DYNAMIC EXCLUDED (KEINE ZUSTELLUNG) MAP PINS & TOP BANNER
  // --------------------------------------------------------------------------
  window.rebuildExcludedMarkersAndBanner = function () {
    if (!window.map) return;

    // Remove old dynamic excluded markers
    PRO3.excludedMarkers.forEach((m) => { try { window.map.removeLayer(m); } catch (e) {} });
    PRO3.excludedMarkers = [];

    // Hide legacy single excludedMarker if present so there's no duplicate pin
    if (window.legacyExcludedMarker) {
      try { window.map.removeLayer(window.legacyExcludedMarker); } catch (e) {}
      window.legacyExcludedMarker = null;
    }

    const isDe = PRO3.lang === 'de';

    PRO3.excludedList.forEach((ex) => {
      if (!ex.lat || !ex.lng) return;
      const m = L.marker([ex.lat, ex.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="gmaps-excluded-pill">🚫 ${ex.hnr || '!'}</div>`,
          iconSize: [54, 24],
          iconAnchor: [27, 12],
        }),
        zIndexOffset: 720,
      })
        .addTo(window.map)
        .bindPopup(
          `<div class="p-1"><div class="font-black text-red-500 text-sm">🚫 ${isDe ? 'Keine Zustellung!' : 'عنوان مستبعد — لا توزع هنا!'}</div><div class="font-latin text-xs font-black mt-1" dir="ltr">${ex.address || (ex.street + ' ' + ex.hnr)}</div>${ex.subscriber ? `<div class="font-latin text-xs mt-0.5" dir="ltr">👤 ${ex.subscriber}</div>` : ''}<div class="mt-1.5 text-xs bg-red-50 text-red-800 p-1.5 rounded-lg border border-red-200 font-bold">⛔ ${ex.note || 'keine Zustellung'}</div></div>`
        );
      PRO3.excludedMarkers.push(m);
    });

    const exBanner = document.getElementById('excludedBannerText');
    if (exBanner) {
      if (PRO3.excludedList.length === 0) {
        exBanner.innerHTML = isDe ? '<span>✅ Keine ausgeschlossenen Adressen</span>' : '<span>✅ لا توجد عناوين مستبعدة</span>';
      } else {
        const prefix = isDe
          ? `🚫 Keine Zustellung (${PRO3.excludedList.length}): `
          : `🚫 مستبعد لا توزع (${PRO3.excludedList.length}): `;
        const itemsTxt = PRO3.excludedList
          .map((e) => `${e.address || (e.street + ' ' + e.hnr)}${e.subscriber ? ' (' + e.subscriber + ')' : ''}`)
          .join(' • ');
        exBanner.innerHTML = `<span>${prefix}</span><span class="font-latin font-black" dir="ltr">${itemsTxt}</span>`;
      }
    }
  };

  let excludedFocusIdx = 0;
  window.focusExcludedAddressDynamic = function () {
    if (!PRO3.excludedList.length || !window.map) return;
    const idx = excludedFocusIdx % PRO3.excludedList.length;
    excludedFocusIdx++;
    const ex = PRO3.excludedList[idx];
    if (typeof setMobileTab === 'function' && window.innerWidth < 768) setMobileTab('map');
    setTimeout(() => {
      window.map.flyTo([ex.lat, ex.lng], 18, { duration: 0.6 });
      setTimeout(() => {
        if (PRO3.excludedMarkers[idx]) PRO3.excludedMarkers[idx].openPopup();
      }, 350);
    }, 120);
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
  // 2. FULL BILINGUAL AR / DE ENGINE (100% OF APP UI + DYNAMIC CONTENT)
  // --------------------------------------------------------------------------
  window.tr = function (ar, de) {
    return (window.PRO3 && PRO3.lang === 'de') ? de : ar;
  };

  // Exact phrase dictionary for every static label, button, modal, and placeholder
  const AR_TO_DE = [
    ['تطبيق التوزيع المحمي', 'Geschützte Zusteller-App'],
    ['بيانات المشتركين مشفّرة بالكامل (AES-256) — أدخل كلمة السر للفتح', 'Abonnentendaten sind AES-256 verschlüsselt — Passwort eingeben'],
    ['أدخل كلمة السر...', 'Passwort eingeben...'],
    ['تذكرني على هذا الجهاز', 'Auf diesem Gerät angemeldet bleiben'],
    ['🔓 فتح التطبيق', '🔓 App entsperren'],
    ['🔦 إطفاء الكشاف', '🔦 Taschenlampe ausschalten'],
    ['🎯 وصلت للبيت!', '🎯 Haus erreicht!'],
    ['✓ تم التسليم الآن', '✓ Jetzt zugestellt'],
    ['⚠️ مشكلة', '⚠️ Problem'],
    ['✓ تم — التالي', '✓ Erledigt — Weiter'],
    ['بدون نت', 'Offline'],
    ['🔔 تنبيه اقتراب خاص', '🔔 Besonderer Zustellhinweis'],
    ['تصوير جواب', 'Brief scannen'],
    ['ورقة التغييرات', 'Änderungsliste'],
    ['ترتيب المسار', 'Route optimieren'],
    ['صوت', 'Sprache'],
    ['بوصلة', 'Kompass'],
    ['منع القفل', 'Display an'],
    ['وضع الفجر', 'Nachtmodus'],
    ['كشاف', 'Licht'],
    ['أدوات احترافية', 'Pro-Tools'],
    ['محاكاة موقع', 'Simulation'],
    ['تثبيت التطبيق', 'App installieren'],
    ['يوم جديد', 'Neuer Tag'],
    ['قفل', 'Sperren'],
    ['مسح جواب', 'Brief scannen'],
    ['موقعه', 'Zeigen'],
    ['▶️ ابدأ', '▶️ Start'],
    ['⏹️ إنهاء', '⏹️ Ende'],
    ['⬆️ تكبير', '⬆️ Liste'],
    ['⬇️ الخريطة', '⬇️ Karte'],
    ['ابحث بالشارع، رقم البيت (1a, 10)، أو اسم المشترك...', 'Suche nach Straße, Hausnr. (1a, 10) oder Name...'],
    ['الكل', 'Alle'],
    ['المتبقي', 'Offen'],
    ['✉️ الجوابات (', '✉️ Briefe ('],
    ['🗞️ الأساسية (32)', '🗞️ Stamm (32)'],
    ['⚠️ تنبيهات', '⚠️ Hinweise'],
    ['🏖️ إجازة', '🏖️ Urlaub'],
    ['⏭️ مؤجّل (', '⏭️ Später ('],
    ['📷 تصوير جواب (إضافة مؤقتة لليوم فقط)', '📷 Brief scannen (nur für heute)'],
    ['كاميرا الهاتف', 'Handykamera'],
    ['معاينة حية', 'Live-Kamera'],
    ['مسح متتالي (دفعة)', 'Stapel-Scan (mehrere)'],
    ['إضافة بالصوت', 'Per Sprache'],
    ['📚 قائمة المسح المتتالي (راجع ثم أضف الكل):', '📚 Stapel-Scan Liste (prüfen & alle hinzufügen):'],
    ['✓ إضافة كل الجوابات للخريطة', '✓ Alle Briefe zur Karte hinzufügen'],
    ['ضع الاسم والعنوان داخل الإطار', 'Name & Adresse im Rahmen platzieren'],
    ['📸 التقاط وقراءة العنوان', '📸 Foto aufnehmen & erkennen'],
    ['اسم المستلم (Name)', 'Empfänger (Name)'],
    ['مثال: Müller, Thomas', 'z.B. Müller, Thomas'],
    ['اسم الشارع (Straße)', 'Straße'],
    ['رقم البيت (HNr)', 'Hausnr. (HNr)'],
    ['🚨 جواب مهم / بريد مسجل (Einschreiben — أولوية قصوى)', '🚨 Wichtig / Einschreiben (höchste Priorität)'],
    ['✓ إضافة الجواب للخريطة الآن', '✓ Brief jetzt zur Karte hinzufügen'],
    ['بداية يوم جديد (تصفير القائمة)', 'Neuen Arbeitstag starten (Zurücksetzen)'],
    ['سيتم تصفير علامات التوزيع للعناوين الأساسية الـ 32 مع الإبقاء عليها محفوظة بالكامل.', 'Alle Zustell-Häkchen der Stamm-Adressen werden zurückgesetzt. Die Adressen bleiben gespeichert.'],
    ['تأكيد وبدء اليوم', 'Bestätigen & starten'],
    ['إلغاء', 'Abbrechen'],
    ['⚙️ الأدوات الاحترافية (Düren Pro)', '⚙️ Zusteller Pro-Tools (Düren)'],
    ['⚡ الأدوات', '⚡ Werkzeuge'],
    ['🏠 المشتركين', '🏠 Abonnenten'],
    ['🏘️ المناطق', '🏘️ Bezirke'],
    ['🛡️ المشاكل', '🛡️ Probleme'],
    ['📊 الساعات والتقرير', '📊 Stunden & Bericht'],
    ['💾 أوفلاين ونسخ', '💾 Offline & Backup'],
    ['ترتيب أقصر مسار (TSP)', 'Kürzeste Route berechnen (TSP)'],
    ['توجيه صوتي بالسماعة', 'Sprachansage (Kopfhörer)'],
    ['دوران الخريطة بالبوصلة', 'Karte mit Kompass drehen'],
    ['منع قفل الشاشة', 'Bildschirm aktiv halten'],
    ['وضع الفجر والقفازات', 'Nacht- & Handschuhmodus'],
    ['تشغيل كشاف الموبايل', 'Taschenlampe einschalten'],
    ['⚡ التسليم التلقائي عند الوصول (5 متر)', '⚡ Auto-Zustellung bei Ankunft (5m)'],
    ['يعلم البيت "تم" تلقائياً لما توصل على بُعد 5 متر', 'Markiert automatisch als erledigt bei unter 5m Abstand'],
    ['⏰ حارس الميعاد النهائي (Deadline Guard)', '⏰ Frist-Wächter (Deadline 06:00)'],
    ['ينبهك بدري لو سرعتك هتأخرك عن الميعاد', 'Warnt rechtzeitig bei drohender Verspätung'],
    ['🔒 قفل التطبيق الآن بكلمة السر', '🔒 App jetzt mit Passwort sperren'],
    ['➕ إضافة مشترك جديد', '➕ Neuen Abonnenten hinzufügen'],
    ['📥 استيراد CSV', '📥 CSV importieren'],
    ['📥 استيراد قائمة محدثة (الصيغة: Street;Hnr;Name;Prod;Note)', '📥 Liste importieren (Format: Straße;HNr;Name;Produkt;Hinweis)'],
    ['➕ دمج مع القائمة', '➕ Zur Liste hinzufügen'],
    ['🔄 استبدال القائمة', '🔄 Liste ersetzen'],
    ['➕ إضافة منطقة جديدة (Vertretung)', '➕ Neuen Bezirk anlegen (Vertretung)'],
    ['اسم المنطقة', 'Bezirksname'],
    ['➕ إنشاء والتبديل إليها', '➕ Erstellen & wechseln'],
    ['📄 كشف الساعات الشهري (Stundenzettel)', '📄 Monatlicher Stundenzettel'],
    ['⬇️ تصدير Excel / CSV', '⬇️ Excel / CSV exportieren'],
    ['🖨️ طباعة / PDF للشركة', '🖨️ Drucken / PDF für Arbeitgeber'],
    ['📊 إحصائيات سرعة الشوارع (الأبطأ والأسرع):', '📊 Straßen-Geschwindigkeit (Langsamste / Schnellste):'],
    ['📝 تقرير اليوم السريع:', '📝 Tagesbericht:'],
    ['📋 نسخ التقرير', '📋 Bericht kopieren'],
    ['💬 واتساب (عربي)', '💬 WhatsApp (AR)'],
    ['🇩🇪 إرسال تقرير ألماني رسمي للمدير (واتساب)', '🇩🇪 Offiziellen Bericht senden (WhatsApp DE)'],
    ['📅 سجل الورديات السابقة:', '📅 Letzte Schichten:'],
    ['🗺️ تحميل خريطة Düren-Arnoldsweiler للعمل أوفلاين', '🗺️ Karte Düren-Arnoldsweiler offline speichern'],
    ['اضغط هنا وأنت على الواي فاي لتحميل شوارع المنطقة كلها (زوم 15 إلى 18) عشان الخريطة تشتغل بدون نت نهائياً.', 'Im WLAN antippen, um alle Straßen (Zoom 15–18) für den kompletten Offline-Betrieb zu laden.'],
    ['⬇️ تحميل خريطة المنطقة الآن', '⬇️ Offline-Karte jetzt herunterladen'],
    ['💾 النسخ الاحتياطي والاسترجاع (Backup / Restore)', '💾 Datensicherung & Wiederherstellung (Backup)'],
    ['⬇️ تنزيل نسخة احتياطية', '⬇️ Backup herunterladen'],
    ['⬆️ استرجاع نسخة', '⬆️ Backup einspielen'],
    ['♻️ استعادة قائمة الـ 32 مشترك الأصلية', '♻️ Originale 32 Stamm-Adressen wiederherstellen'],
    ['✏️ تعديل مشترك', '✏️ Abonnent bearbeiten'],
    ['اسم المشترك', 'Name des Abonnenten'],
    ['الشارع', 'Straße'],
    ['رقم البيت', 'Hausnr.'],
    ['الجريدة', 'Zeitung'],
    ['العدد', 'Anzahl'],
    ['المرحلة', 'Etappe'],
    ['ملاحظة خاصة (اختياري)', 'Zustellhinweis (optional)'],
    ['مثلاً: الصندوق خلف الباب', 'z.B. Briefkasten hinter der Tür'],
    ['🏖️ إيقاف مؤقت / إجازة (Urlaub — اختياري)', '🏖️ Urlaub / Unterbrechung (optional)'],
    ['من تاريخ', 'Von Datum'],
    ['حتى تاريخ', 'Bis Datum'],
    ['💾 حفظ المشترك', '💾 Speichern'],
    ['🛡️ تسجيل مشكلة (إثبات Reklamation)', '🛡️ Problem melden (Reklamations-Nachweis)'],
    ['سبب المشكلة', 'Grund des Problems'],
    ['تفاصيل إضافية (اختياري)...', 'Zusätzliche Details (optional)...'],
    ['📷 إرفاق صورة إثبات (اختياري)', '📷 Beweisfoto anhängen (optional)'],
    ['💾 حفظ المشكلة مع الوقت وGPS', '💾 Problem mit Zeit & GPS speichern'],
    ['📄 ماسح ورقة الجرائد اليومية (Änderungsliste)', '📄 Änderungsliste-Scanner (Tagesblätter)'],
    ['📸 تصوير ورقة بالكاميرا', '📸 Blatt fotografieren'],
    ['📚 اختيار ورقتين أو أكثر', '📚 2+ Blätter auswählen'],
    ['📋 العناوين والأسماء المستخرجة (قابلة للتعديل):', '📋 Erkannte Änderungen (bearbeitbar):'],
    ['➕ إضافة سطر', '➕ Zeile hinzufügen'],
    ['✓ تطبيق كل التغييرات على الخريطة والقائمة', '✓ Alle Änderungen auf Karte & Liste anwenden'],
    ['📷 صورة صندوق البريد', '📷 Briefkasten-Foto'],
    ['🗑️ حذف الصورة', '🗑️ Foto löschen'],
    ['🕒 سجل البيت', '🕒 Haus-Verlauf'],
    ['↩️ تراجع', '↩️ Rückgängig'],
    ['✓ تم التسليم', '✓ Zugestellt'],
    ['الخريطة', 'Karte'],
    ['القائمة', 'Liste'],
    ['الماسح', 'Scanner'],
    ['الأدوات', 'Tools'],
    ['📷 اختر نوع المسح بالكاميرا', '📷 Scan-Modus wählen'],
    ['ورقة التغييرات اليومية (Zustellbuch)', 'Tages-Zustellbuch scannen'],
    ['تصوير جواب مؤقت (Brief / Einschreiben)', 'Zusatzbrief / Einschreiben scannen'],
  ];

  const origTextMap = new WeakMap();
  const origAttrMap = new WeakMap();

  function translateStaticDOM(toGerman) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || parent.tagName === 'SCRIPT' || parent.tagName === 'STYLE') continue;
      if (!origTextMap.has(node)) {
        origTextMap.set(node, node.nodeValue);
      }
      const orig = origTextMap.get(node);
      if (!toGerman) {
        if (node.nodeValue !== orig) node.nodeValue = orig;
      } else {
        let next = orig;
        for (const [ar, de] of AR_TO_DE) {
          if (next.includes(ar)) {
            next = next.split(ar).join(de);
          }
        }
        if (node.nodeValue !== next) node.nodeValue = next;
      }
    }

    document.querySelectorAll('input[placeholder], textarea[placeholder]').forEach((el) => {
      if (!origAttrMap.has(el)) origAttrMap.set(el, el.getAttribute('placeholder') || '');
      const orig = origAttrMap.get(el);
      if (!toGerman) {
        el.setAttribute('placeholder', orig);
      } else {
        let next = orig;
        for (const [ar, de] of AR_TO_DE) {
          if (next.includes(ar)) next = next.split(ar).join(de);
        }
        el.setAttribute('placeholder', next);
      }
    });
  }

  window.toggleAppLanguage = function () {
    PRO3.lang = PRO3.lang === 'ar' ? 'de' : 'ar';
    try { localStorage.setItem(K3.LANG, PRO3.lang); } catch (e) {}
    applyLanguageUI(true);
    if (typeof rebuildMarkersAndUI === 'function') rebuildMarkersAndUI();
    if (typeof renderSheetRowsUI === 'function') renderSheetRowsUI();
  };

  function applyLanguageUI(notify) {
    const isDe = PRO3.lang === 'de';
    document.documentElement.lang = PRO3.lang;
    document.documentElement.dir = isDe ? 'ltr' : 'rtl';
    document.title = isDe
      ? 'Zusteller-Karte — Düren ZU01055'
      : 'خريطة جوجل لتوزيع الجرائد والجوابات — Düren ZU01055';

    const langBadge = document.getElementById('langPillText');
    if (langBadge) langBadge.textContent = isDe ? 'AR' : 'DE';

    translateStaticDOM(isDe);
    applyTravelModeUI(false);

    if (notify) {
      showToast(isDe ? '🌐 Sprache komplett auf Deutsch (DE) umgestellt' : '🌐 تم تحويل التطبيق بالكامل إلى العربية (AR)');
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
      .filter((l) => l.length >= 2);

    const results = [];
    const streetWithHnrRegex =
      /([A-ZÄÖÜa-zäöüß\-\.\s]{3,36}?(?:str\.|straße|strasse|weg|platz|allee|gasse|ring|damm|ufer|hof|pfad|kamp|busch|feld|berg|garten|acker|driesch))\s+(\d{1,3}\s*[a-zA-Z]?)/i;
    const streetHeaderOnlyRegex =
      /^(?:düren\s+)?([A-ZÄÖÜa-zäöüß\-\.\s]{3,36}?(?:str\.?|straße|strasse|straBe|strabe|weg|platz|allee|gasse|ring|damm|ufer|hof|pfad|kamp|busch|feld|berg|garten|acker|driesch))[\.\,\s]*$/i;
    const zustellbuchRowRegex =
      /^(\d{1,3}\s*[a-zA-Z]?)\s+(A[Z2]\s*[DO0]N|DN\s*AZ|AZDN|AZ|FAZ|FAS|SZ|BILD|WELT|WAMS|KSTA|EXPRESS|RHEINISCHE|SONNTAG|HANDELSBLATT)\b\s*(.*)$/i;
    const prodRegex = /\b(AZ\s*DN|DN\s*AZ|AZ|FAZ|FAS|SZ|BILD|WELT|WAMS|KSTA|RHEINISCHE|SONNTAG|EXPRESS|HANDELSBLATT)\b/i;
    const noteStartRegex = /\b(Ztg\.?|Bitte|Briefkasten|Rohr|Tor|Tür|Kiste|hinter|links|rechts|Klingel|Eingang|Garage)\b.*$/i;

    let currentSectionAction = 'add';
    let currentStreet = '';

    function pushOrMergeRow(entry) {
      const existing = results.find(
        (r) =>
          r.street.toLowerCase() === entry.street.toLowerCase() &&
          r.hnr.toLowerCase() === entry.hnr.toLowerCase() &&
          r.action === entry.action
      );
      if (existing) {
        existing.count = (existing.count || 1) + (entry.count || 1);
        if (entry.prod && !existing.prod.includes(entry.prod)) {
          existing.prod = `${existing.prod} + ${entry.prod}`;
        }
        if (entry.subscriber && !existing.subscriber.includes(entry.subscriber)) {
          existing.subscriber = `${existing.subscriber} & ${entry.subscriber}`;
        }
        if (entry.note && !existing.note.includes(entry.note)) {
          existing.note = existing.note ? `${existing.note} | ${entry.note}` : entry.note;
        }
        return;
      }
      // Flag whether this address is brand new compared to current BASE_STOPS
      const inBase = (window.BASE_STOPS || []).some(
        (s) =>
          s.street.toLowerCase() === entry.street.toLowerCase() &&
          s.hnr.toLowerCase() === entry.hnr.toLowerCase()
      );
      entry.isNewComparedToBase = !inBase && entry.action === 'add';
      results.push(entry);
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Skip table headers & metadata lines from Zustellbuch
      if (/^(zustellbuch|bezirk|abladestelle|ort|straße|hnr\s+prod|seite\s*\d|düren\s*,?\s*$|^düren$)/i.test(line)) {
        continue;
      }

      // Detect section dividers (especially Zustellbuch's "Für die folgenden Adressen findet keine Zustellung")
      if (/(keine\s*zustellung|findet\s*keine|abgang|abgänge|kündigung|eingestellt)/i.test(line)) {
        currentSectionAction = 'remove';
        currentStreet = '';
        continue;
      }
      if (/\b(urlaub|unterbrechung|pause|vorübergehend)\b/i.test(line)) {
        currentSectionAction = 'pause';
      } else if (/\b(zugang|zugänge|neukunde|nachlieferung|probeabo|wiederaufnahme)\b/i.test(line)) {
        currentSectionAction = 'add';
      }

      // 1) Zustellbuch street header line (e.g., "Auf dem Driesch", "Bürgewaldstr.", "Eichendorffstr.")
      const sh = line.match(streetHeaderOnlyRegex);
      if (sh && !/\d/.test(line)) {
        currentStreet = typeof normalizeStreetName === 'function' ? normalizeStreetName(sh[1]) : sh[1].trim();
        continue;
      }
      // Also detect known Düren street headers even if OCR dropped a dot or umlaut
      if (!/\d/.test(line) && typeof KNOWN_STREETS !== 'undefined' && typeof streetStemFolded === 'function') {
        const cleanedHdr = line.replace(/^düren\s+/i, '').trim();
        const foldedHdr = streetStemFolded(cleanedHdr);
        if (foldedHdr.length >= 4) {
          const hitKs = KNOWN_STREETS.find((ks) => streetStemFolded(ks) === foldedHdr);
          if (hitKs) {
            currentStreet = hitKs;
            continue;
          }
        }
      }

      // 2) Zustellbuch subscriber row under currentStreet (e.g., "1 a AZ DN Schumacher, Hans Ztg bitte ganz...")
      const zr = line.match(zustellbuchRowRegex);
      if (zr && currentStreet) {
        const hnr = zr[1].replace(/\s+/g, '');
        const prod = zr[2].toUpperCase().replace(/\s+/g, ' ');
        let rest = (zr[3] || '').trim();

        let note = '';
        const nm = rest.match(noteStartRegex);
        if (nm) {
          note = nm[0].trim();
          rest = rest.slice(0, nm.index).trim();
        }
        const subscriber = rest
          .replace(/[^A-ZÄÖÜa-zäöüß\-\,\s&]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim() || 'مشترك جديد';

        const dates = line.match(/\d{1,2}\.\d{1,2}\.\d{2,4}/g) || [];
        let pauseFrom = '', pauseUntil = '';
        if (currentSectionAction === 'pause' && dates.length >= 1) {
          pauseFrom = convertGermanDate(dates[0]);
          pauseUntil = dates.length >= 2 ? convertGermanDate(dates[1]) : pauseFrom;
        }

        pushOrMergeRow({
          id: 'sh_' + Date.now() + '_' + results.length,
          action: currentSectionAction,
          street: currentStreet,
          hnr,
          subscriber,
          prod,
          count: 1,
          note,
          pauseFrom,
          pauseUntil,
        });
        continue;
      }

      // 3) Fallback: single-line "Street HNr ..." format (Änderungsliste)
      const sm = line.match(streetWithHnrRegex);
      if (!sm) continue;

      const street = typeof normalizeStreetName === 'function' ? normalizeStreetName(sm[1]) : sm[1].trim();
      const hnr = sm[2].replace(/\s+/g, '');
      const ctx = [lines[i - 1] || '', line, lines[i + 1] || ''].join(' | ');

      let action = currentSectionAction;
      if (/\b(urlaub|unterbrechung|pause)\b/i.test(line)) action = 'pause';
      else if (/\b(abgang|kündigung|ende|keine\s*zustellung)\b/i.test(line)) action = 'remove';
      else if (/\b(zugang|neu|probeabo|nachlieferung)\b/i.test(line)) action = 'add';

      const pm = ctx.match(prodRegex);
      const prod = pm ? pm[1].toUpperCase().replace(/\s+/g, ' ') : 'AZ DN';
      const cm = line.match(/\b([2-9])\s*(?:x|stk|ex)\b/i);
      const count = cm ? parseInt(cm[1], 10) : 1;

      const dates = ctx.match(/\d{1,2}\.\d{1,2}\.\d{2,4}/g) || [];
      let pauseFrom = '', pauseUntil = '';
      if (action === 'pause' && dates.length >= 1) {
        pauseFrom = convertGermanDate(dates[0]);
        pauseUntil = dates.length >= 2 ? convertGermanDate(dates[1]) : pauseFrom;
      }

      let nameCandidate = line
        .replace(sm[0], ' ')
        .replace(prodRegex, ' ')
        .replace(/\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g, ' ')
        .replace(/\b(zugang|abgang|urlaub|neu|pause|unterbrechung|bezirk|zu\d+|523\d{2}|düren)\b/gi, ' ')
        .replace(/[^A-ZÄÖÜa-zäöüß\-\,\s&]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      let note = '';
      const nm2 = line.match(noteStartRegex);
      if (nm2) note = nm2[0].trim();

      pushOrMergeRow({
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

    // Sort brand-new / pause / remove entries to the top so user sees changes immediately!
    results.sort((a, b) => {
      const score = (x) => (x.isNewComparedToBase ? 0 : x.action !== 'add' ? 1 : 2);
      return score(a) - score(b);
    });

    return results;
  }

  function compressSheetImageForAI(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1800;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  async function tryGeminiZustellbuchOCR(dataUrls) {
    const apiKey = (localStorage.getItem('dueren_gemini_ocr_key_v1') || '').trim();
    if (!apiKey || !dataUrls.length) return null;
    try {
      const parts = [
        {
          text: `You are reading German newspaper delivery sheet(s) ("Zustellbuch" for Bezirk ZU01055, Düren-Arnoldsweiler).
Extract EVERY SINGLE subscriber delivery row from ALL attached page image(s).
Rules:
1. Street names appear as bold section headers above their rows (e.g. "Auf dem Driesch", "Bürgewaldstr.", "Ricarda-Huch-Str.", "Thomas-Mann-Str.", "Hermann-Hesse-Str.", "Stefan-Zweig-Str.", "Talstr.", "Borchertstr.", "Eichendorffstr."). Expand "str." to "straße" (e.g. "Bürgewaldstraße", "Talstraße", "Borchertstraße", "Ricarda-Huch-Straße").
2. Each row under a street has: House Number (HNr, e.g. "40", "1a", "10"), Product (Prod., e.g. "AZ DN", "FAZ", "FAS"), Subscriber Name (Abonnent, e.g. "Krop, Achim"), and optional Delivery Note (Zust.-Hinweis).
3. Rows ABOVE the divider line "Für die folgenden Adressen findet keine Zustellung..." have action: "add".
4. Rows BELOW "Für die folgenden Adressen findet keine Zustellung..." have action: "remove".
5. If a house appears twice (e.g. Borchertstr. 10 AZ DN and Borchertstr. 10 FAZ), return BOTH rows separately so the app counts both newspapers accurately.
6. Return ONLY valid JSON with this exact schema:
{"rows":[{"action":"add","street":"","hnr":"","prod":"AZ DN","subscriber":"","note":""}]}`
        }
      ];

      for (const du of dataUrls) {
        const compressed = await compressSheetImageForAI(du);
        const b64 = compressed.split(',')[1];
        if (b64) {
          parts.push({ inline_data: { mime_type: 'image/jpeg', data: b64 } });
        }
      }

      if (typeof window.callGeminiGenerateContent !== 'function') return null;
      const sheetPayload = {
        contents: [{ parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0,
          thinkingConfig: { thinkingBudget: 0 },
        },
      };
      let call = await window.callGeminiGenerateContent(sheetPayload);
      if (!call.ok && /thinking/i.test(call.error || '')) {
        delete sheetPayload.generationConfig.thinkingConfig;
        call = await window.callGeminiGenerateContent(sheetPayload);
      }
      if (!call.ok || !call.text) {
        const b = document.getElementById('sheetAiKeyStatusBadge');
        if (b && call.error && call.error !== 'NO_KEY') {
          b.className = 'text-[11px] font-black text-red-300';
          b.textContent = `❌ خطأ AI: ${call.error}`;
          b.classList.remove('hidden');
        }
        return null;
      }
      const cleanedTxt = call.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const obj = JSON.parse(cleanedTxt);
      if (!obj || !Array.isArray(obj.rows) || obj.rows.length === 0) return null;

      // Merge duplicate houses (e.g. Borchertstr 10 AZ DN + FAZ -> count: 2) and flag new vs BASE_STOPS
      const merged = [];
      for (const r of obj.rows) {
        const street = typeof normalizeStreetName === 'function' ? normalizeStreetName(r.street || '') : (r.street || '').trim();
        const hnr = String(r.hnr || '').replace(/\s+/g, '').trim();
        if (!street || !hnr) continue;
        const action = r.action === 'remove' ? 'remove' : r.action === 'pause' ? 'pause' : 'add';
        const prod = (r.prod || 'AZ DN').toUpperCase().replace(/\s+/g, ' ').trim();
        const subscriber = (r.subscriber || 'مشترك جديد').trim();
        const note = (r.note || '').trim();

        const ex = merged.find(
          (m) => m.street.toLowerCase() === street.toLowerCase() && m.hnr.toLowerCase() === hnr.toLowerCase() && m.action === action
        );
        if (ex) {
          ex.count = (ex.count || 1) + 1;
          if (prod && !ex.prod.includes(prod)) ex.prod += ' + ' + prod;
          if (subscriber && !ex.subscriber.includes(subscriber)) ex.subscriber += ' & ' + subscriber;
          if (note && !ex.note.includes(note)) ex.note = ex.note ? ex.note + ' | ' + note : note;
        } else {
          const inBase = (window.BASE_STOPS || []).some(
            (s) => s.street.toLowerCase() === street.toLowerCase() && s.hnr.toLowerCase() === hnr.toLowerCase()
          );
          merged.push({
            id: 'sh_' + Date.now() + '_' + merged.length,
            action,
            street,
            hnr,
            subscriber,
            prod,
            count: 1,
            note,
            pauseFrom: '',
            pauseUntil: '',
            isNewComparedToBase: !inBase && action === 'add',
          });
        }
      }
      merged.sort((a, b) => {
        const score = (x) => (x.isNewComparedToBase ? 0 : x.action !== 'add' ? 1 : 2);
        return score(a) - score(b);
      });
      return merged;
    } catch (e) {
      return null;
    }
  }

  window.handleChangeSheetPhotos = async function (e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const status = document.getElementById('sheetOcrStatus');
    const rawBox = document.getElementById('sheetRawText');
    status.classList.remove('hidden');
    status.className = 'text-xs font-bold p-2.5 rounded-xl bg-blue-50 text-[#1967d2] border border-blue-200';
    status.textContent = `⏳ جاري قراءة ${files.length} ورقة (Zustellbuch) وحساب العدد والعناوين...`;

    try {
      // Read all uploaded/photographed sheets to dataUrls
      const dataUrls = [];
      for (let i = 0; i < files.length; i++) {
        const du = await new Promise((res) => {
          const r = new FileReader();
          r.onload = (ev) => res(ev.target.result);
          r.readAsDataURL(files[i]);
        });
        dataUrls.push(du);
      }

      // Path A: Gemini 2.5 Flash Vision (99.9% accuracy on full A4 Zustellbuch tables!)
      let parsed = await tryGeminiZustellbuchOCR(dataUrls);
      let viaAI = !!parsed;
      let allText = '';

      // Path B: Upgraded Offline Tesseract Fallback (with Bradley B&W + eng fallback)
      if (!parsed || parsed.length === 0) {
        await ensureTesseractLoaded();
        let worker;
        try {
          worker = await Tesseract.createWorker('deu');
        } catch (errDeu) {
          worker = await Tesseract.createWorker('eng');
        }
        try {
          await worker.setParameters({ tessedit_pageseg_mode: '4' });
        } catch (e2) {}

        for (let i = 0; i < dataUrls.length; i++) {
          status.textContent = `⏳ جاري قراءة الورقة ${i + 1} من ${dataUrls.length} (أوفلاين)...`;
          const enhanced = await enhanceForOCR(dataUrls[i]);
          let ret = await worker.recognize(enhanced);
          let pageText = (ret.data && ret.data.text) ? ret.data.text : '';
          if (parseChangeSheetText(pageText).length < 3 && typeof binarizeBradleyForOCR === 'function') {
            const bin = await binarizeBradleyForOCR(dataUrls[i]);
            const ret2 = await worker.recognize(bin.dataUrl);
            const t2 = (ret2.data && ret2.data.text) ? ret2.data.text : '';
            if (parseChangeSheetText(t2).length > parseChangeSheetText(pageText).length) {
              pageText = t2;
            }
          }
          allText += `\n--- صفحة ${i + 1} ---\n` + pageText;
        }
        await worker.terminate();

        if (rawBox && allText.trim()) {
          rawBox.value = allText.trim();
          rawBox.classList.remove('hidden');
        }
        parsed = parseChangeSheetText(allText);
      }

      // Merge newly scanned rows into PRO3.sheetRows without duplicating already-scanned pages
      for (const row of parsed) {
        const dup = PRO3.sheetRows.find(
          (x) => x.street.toLowerCase() === row.street.toLowerCase() && x.hnr.toLowerCase() === row.hnr.toLowerCase() && x.action === row.action
        );
        if (!dup) PRO3.sheetRows.push(row);
      }

      renderSheetRowsUI();
      computeMissingFromSheet(PRO3.sheetRows);

      const deliverRows = PRO3.sheetRows.filter((r) => r.action === 'add');
      const totalPapers = deliverRows.reduce((acc, r) => acc + (r.count || 1), 0);
      const newCount = deliverRows.filter((r) => r.isNewComparedToBase).length;
      const exclCount = PRO3.sheetRows.filter((r) => r.action === 'remove').length;

      if (PRO3.sheetRows.length > 0) {
        status.className = 'text-xs font-bold p-2.5 rounded-xl bg-emerald-50 text-[#137333] border border-emerald-200';
        status.textContent = `${viaAI ? '✨ AI ' : '✅ '}تمت قراءة الورق: ${totalPapers} جريدة (${deliverRows.length} بيت) • 🆕 ${newCount} جديد • 🚫 ${exclCount} لا توزع — اضغط "تطبيق الكل" بالأسفل!`;
      } else {
        status.className = 'text-xs font-bold p-2.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-300';
        status.textContent = '⚠️ لم يتضح الجدول — فعّل مفتاح ✨ AI 99% لقراءة ورق الـ Zustellbuch بدقة كاملة، أو قرّب الكاميرا من الجدول.';
      }
    } catch (err) {
      status.className = 'text-xs font-bold p-2.5 rounded-xl bg-red-50 text-red-800 border border-red-200';
      status.textContent = '⚠️ تعذر قراءة الورقة — تأكد من وضوح الصورة أو تفعيل ✨ AI 99%.';
    }
  };

  // Silent Cancellation / Missing from Today's Zustellbuch Detector (Gap #3)
  window.computeMissingFromSheet = function (scannedRows) {
    const box = document.getElementById('sheetMissingBox');
    const list = document.getElementById('sheetMissingList');
    if (!box || !list) return;

    const activeScanned = scannedRows.filter((r) => r.action === 'add');
    // Only run missing-diff when scanning a full sheet (>= 6 stops) so partial 1-line notes don't false-alarm
    if (activeScanned.length < 6) {
      box.classList.add('hidden');
      return;
    }

    const activeBase = (window.BASE_STOPS || []).filter(
      (s) => !(typeof isStopPausedToday === 'function' && isStopPausedToday(s))
    );

    const missing = activeBase.filter((b) => {
      const bSt = b.street.toLowerCase();
      const bHn = b.hnr.toLowerCase();
      return !scannedRows.some(
        (r) => (r.street || '').toLowerCase() === bSt && (r.hnr || '').toLowerCase() === bHn
      );
    });

    if (missing.length === 0) {
      box.classList.add('hidden');
      return;
    }

    box.classList.remove('hidden');
    list.innerHTML = missing.map((s) => `
      <div id="missRow_${s.id}" class="p-2 rounded-xl bg-white border border-amber-200 flex items-center justify-between gap-2 text-xs text-slate-900">
        <div class="min-w-0">
          <div class="font-latin font-black truncate" dir="ltr" style="text-align:right;">#${s.id} • ${s.street} ${s.hnr}</div>
          <div class="text-[11px] text-slate-600 truncate">👤 ${s.subscriber}</div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button type="button" onclick="quickPauseMissingStop(${s.id})" class="px-2 py-1 rounded-lg bg-amber-400 text-slate-950 text-[10px] font-black">🏖️ إجازة اليوم</button>
          <button type="button" onclick="quickExcludeMissingStop(${s.id})" class="px-2 py-1 rounded-lg bg-red-600 text-white text-[10px] font-black">❌ مستبعد</button>
        </div>
      </div>
    `).join('');
  };

  window.quickPauseMissingStop = function (stopId) {
    const s = (window.BASE_STOPS || []).find((x) => x.id === stopId);
    if (!s) return;
    const today = new Date().toISOString().slice(0, 10);
    s.pauseFrom = today;
    s.pauseUntil = today;
    localStorage.setItem('dueren_pro_custom_stops_v1', JSON.stringify(window.BASE_STOPS));
    document.getElementById(`missRow_${stopId}`)?.remove();
    if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
    if (typeof window.renderPickupBundleCounter === 'function') renderPickupBundleCounter();
    if (typeof window.rebuildMarkersAndUI === 'function') rebuildMarkersAndUI();
    showToast(`🏖️ تم تعيين ${s.street} ${s.hnr} كإجازة لليوم فقط`);
  };

  window.quickExcludeMissingStop = function (stopId) {
    const idx = (window.BASE_STOPS || []).findIndex((x) => x.id === stopId);
    if (idx === -1) return;
    const s = window.BASE_STOPS[idx];
    window.BASE_STOPS.splice(idx, 1);
    PRO3.excludedList.push({
      street: s.street,
      hnr: s.hnr,
      address: `${s.street} ${s.hnr}, 52353 Düren`,
      subscriber: s.subscriber,
      note: 'اختفى من ورقة اليوم (إلغاء صامت)',
      lat: s.lat,
      lng: s.lng,
    });
    localStorage.setItem('dueren_pro_custom_stops_v1', JSON.stringify(window.BASE_STOPS));
    try { localStorage.setItem(K3.EXCLUDED_LIST, JSON.stringify(PRO3.excludedList)); } catch (e) {}
    document.getElementById(`missRow_${stopId}`)?.remove();
    if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
    if (typeof window.rebuildExcludedMarkersAndBanner === 'function') rebuildExcludedMarkersAndBanner();
    if (typeof window.renderPickupBundleCounter === 'function') renderPickupBundleCounter();
    if (typeof window.rebuildMarkersAndUI === 'function') rebuildMarkersAndUI();
    showToast(`🚫 تم نقل ${s.street} ${s.hnr} للمستبعدين`);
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
          <div class="flex items-center gap-1.5">
            ${row.isNewComparedToBase ? '<span class="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-black">🆕 جديد</span>' : ''}
            <select onchange="PRO3.sheetRows[${idx}].action = this.value; renderSheetRowsUI();" class="px-2 py-1 rounded-lg border text-xs font-black" style="background: var(--surface); border-color: var(--border);">
              <option value="add" ${row.action === 'add' ? 'selected' : ''}>➕ جريدة (Zugang / Stamm)</option>
              <option value="pause" ${row.action === 'pause' ? 'selected' : ''}>🏖️ إجازة (Urlaub)</option>
              <option value="remove" ${row.action === 'remove' ? 'selected' : ''}>❌ لا توزع (keine Zustellung)</option>
            </select>
          </div>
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

      const existingIdx = window.BASE_STOPS.findIndex((s) => {
        const stA = typeof streetStemFolded === 'function' ? streetStemFolded(s.street) : (s.street || '').toLowerCase();
        const stB = typeof streetStemFolded === 'function' ? streetStemFolded(street) : street.toLowerCase();
        return stA === stB && (s.hnr || '').toLowerCase().replace(/\s+/g, '') === hnr.toLowerCase().replace(/\s+/g, '');
      });

      if (row.action === 'remove') {
        let exLat = null, exLng = null;
        if (existingIdx !== -1) {
          exLat = window.BASE_STOPS[existingIdx].lat;
          exLng = window.BASE_STOPS[existingIdx].lng;
          window.BASE_STOPS.splice(existingIdx, 1);
          removed++;
        } else {
          const c = await geocodeDuerenAddress(street, hnr);
          if (c) { exLat = c.lat; exLng = c.lng; }
          removed++;
        }
        // Add to dynamic Excluded (keine Zustellung) list + map pin!
        const alreadyEx = PRO3.excludedList.some(
          (e) =>
            (e.street || '').toLowerCase() === street.toLowerCase() &&
            (e.hnr || '').toLowerCase() === hnr.toLowerCase()
        );
        if (!alreadyEx && exLat && exLng) {
          PRO3.excludedList.push({
            street,
            hnr,
            address: `${street} ${hnr}, 52353 Düren`,
            subscriber: row.subscriber || '',
            note: row.note || 'keine Zustellung (من ورقة اليوم)',
            lat: exLat,
            lng: exLng,
          });
        }
      } else if (row.action === 'pause') {
        if (existingIdx !== -1) {
          const today = new Date().toISOString().slice(0, 10);
          window.BASE_STOPS[existingIdx].pauseFrom = row.pauseFrom || today;
          window.BASE_STOPS[existingIdx].pauseUntil = row.pauseUntil || today;
          paused++;
        }
      } else {
        // If this address was previously excluded, remove it from excludedList!
        PRO3.excludedList = PRO3.excludedList.filter(
          (e) =>
            !(
              (e.street || '').toLowerCase() === street.toLowerCase() &&
              (e.hnr || '').toLowerCase() === hnr.toLowerCase()
            )
        );
        // Add new subscriber (or update existing)
        if (existingIdx !== -1) {
          window.BASE_STOPS[existingIdx].subscriber = row.subscriber || window.BASE_STOPS[existingIdx].subscriber;
          window.BASE_STOPS[existingIdx].prod = row.prod || window.BASE_STOPS[existingIdx].prod;
          window.BASE_STOPS[existingIdx].count = row.count || 1;
          // Clear any old today-pause if they are back on today's sheet!
          delete window.BASE_STOPS[existingIdx].pauseFrom;
          delete window.BASE_STOPS[existingIdx].pauseUntil;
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

    // If a full daily Zustellbuch (>= 6 delivery rows) was scanned, auto-pause any old stops NOT on today's sheet
    // so today's map & bag count match today's exact Zustellbuch 100%!
    const scannedAddRows = PRO3.sheetRows.filter((r) => r.action === 'add' && r.street && r.hnr);
    if (scannedAddRows.length >= 6) {
      const todayStr = new Date().toISOString().slice(0, 10);
      const normKey = (st, hn) =>
        (typeof streetStemFolded === 'function' ? streetStemFolded(st) : (st || '').toLowerCase()) +
        '|' +
        (hn || '').toLowerCase().replace(/\s+/g, '');
      const scannedSet = new Set(scannedAddRows.map((r) => normKey(r.street, r.hnr)));
      for (const s of window.BASE_STOPS) {
        if (!scannedSet.has(normKey(s.street, s.hnr))) {
          s.pauseFrom = todayStr;
          s.pauseUntil = todayStr;
          paused++;
        }
      }
    }

    localStorage.setItem('dueren_pro_custom_stops_v1', JSON.stringify(window.BASE_STOPS));
    // Also sync into active Bezirk registry (pro-suite-v2) so reloads NEVER overwrite with stale stops!
    try {
      const bz = JSON.parse(localStorage.getItem('dueren_pro2_bezirks_v1') || '{}');
      const act = localStorage.getItem('dueren_pro2_active_bezirk_v1') || 'ZU01055';
      if (bz[act]) {
        bz[act].stops = window.BASE_STOPS;
        localStorage.setItem('dueren_pro2_bezirks_v1', JSON.stringify(bz));
      }
    } catch (e) {}
    try { localStorage.setItem(K3.EXCLUDED_LIST, JSON.stringify(PRO3.excludedList)); } catch (e) {}
    if (typeof window.markTodaysWorkSheetLoaded === 'function') window.markTodaysWorkSheetLoaded();
    if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
    if (typeof window.rebuildExcludedMarkersAndBanner === 'function') rebuildExcludedMarkersAndBanner();
    if (typeof window.renderPickupBundleCounter === 'function') renderPickupBundleCounter();
    if (typeof window.rebuildMarkersAndUI === 'function') rebuildMarkersAndUI();

    PRO3.sheetRows = [];
    renderSheetRowsUI();
    btn.disabled = false;
    btn.textContent = '✓ تطبيق وحفظ كل العناوين على الخريطة والقائمة';
    closeSheetScannerModal();

    showToast(`📄 تم الحفظ والتطبيق! (${added} في جدول اليوم • 🏖️ ${paused} غير موجود اليوم • ❌ ${removed} لا توزع)`, 5000);
  };
})();
