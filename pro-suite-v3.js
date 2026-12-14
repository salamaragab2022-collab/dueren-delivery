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
