/* ============================================================================
 * DÜREN DELIVERY PRO — ALL 20 PROFESSIONAL FIELD FEATURES
 * Modular extension for Düren-Arnoldsweiler (Bezirk ZU01055) PWA
 * ============================================================================ */

(function () {
  'use strict';

  // --------------------------------------------------------------------------
  // STORAGE KEYS
  // --------------------------------------------------------------------------
  const K = {
    SESSION_AUTH: 'dueren_pro_auth_remember_v1',
    CUSTOM_STOPS: 'dueren_pro_custom_stops_v1',
    MAILBOX_PHOTOS: 'dueren_pro_mailbox_photos_v1',
    ISSUES: 'dueren_pro_issues_v1',
    SHIFT_STATE: 'dueren_pro_shift_v1',
    SHIFT_HISTORY: 'dueren_pro_shift_history_v1',
    SETTINGS: 'dueren_pro_settings_v1',
  };

  // --------------------------------------------------------------------------
  // PRO STATE
  // --------------------------------------------------------------------------
  window.PRO = {
    unlocked: false,
    settings: {
      voiceEnabled: false,
      compassEnabled: true,
      wakeLockEnabled: false,
      gloveMode: false,
      autoCheckin5m: false,
      targetDeadline: '06:00',
    },
    mailboxPhotos: {}, // { [stopUid]: dataUrl }
    issues: [],        // [{ id, uid, address, subscriber, reason, note, photo, lat, lng, time, date }]
    shift: {
      active: false,
      startTime: null,
      distanceM: 0,
      lastPos: null,
      deliveredTimestamps: [],
    },
    shiftHistory: [],
    batchQueue: [],    // [{ id, dataUrl, name, street, hnr, urgent, status }]
    wakeLockSentinel: null,
    torchStream: null,
    torchActive: false,
    headingDeg: 0,
    lastSpokenUid: null,
    arrivalDismissedUids: new Set(),
    optimizedOrder: null, // array of uids when route is optimized
  };

  function loadProStorage() {
    try {
      const s = JSON.parse(localStorage.getItem(K.SETTINGS) || '{}');
      Object.assign(PRO.settings, s);
      if (!localStorage.getItem('dueren_v21_auto_compass_gps')) {
        PRO.settings.compassEnabled = true;
        saveProSettings();
        localStorage.setItem('dueren_v21_auto_compass_gps', '1');
      }
      PRO.mailboxPhotos = JSON.parse(localStorage.getItem(K.MAILBOX_PHOTOS) || '{}');
      PRO.issues = JSON.parse(localStorage.getItem(K.ISSUES) || '[]');
      const sh = JSON.parse(localStorage.getItem(K.SHIFT_STATE) || 'null');
      if (sh) Object.assign(PRO.shift, sh);
      PRO.shiftHistory = JSON.parse(localStorage.getItem(K.SHIFT_HISTORY) || '[]');
    } catch (e) {}
  }

  function saveProSettings() {
    try { localStorage.setItem(K.SETTINGS, JSON.stringify(PRO.settings)); } catch (e) {}
  }
  function saveMailboxPhotos() {
    try { localStorage.setItem(K.MAILBOX_PHOTOS, JSON.stringify(PRO.mailboxPhotos)); } catch (e) {
      showToast('⚠️ مساحة التخزين ممتلئة — احذف بعض الصور القديمة.');
    }
  }
  function saveIssues() {
    try { localStorage.setItem(K.ISSUES, JSON.stringify(PRO.issues)); } catch (e) {}
  }
  function saveShift() {
    try { localStorage.setItem(K.SHIFT_STATE, JSON.stringify(PRO.shift)); } catch (e) {}
  }
  function saveShiftHistory() {
    try { localStorage.setItem(K.SHIFT_HISTORY, JSON.stringify(PRO.shiftHistory.slice(0, 60))); } catch (e) {}
  }

  // --------------------------------------------------------------------------
  // FEATURE #17: AES-256-CBC + HMAC-SHA256 DECRYPTION & PASSWORD LOCK
  // --------------------------------------------------------------------------
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function decryptAppPayload(password) {
    const p = window.ENCRYPTED_APP_PAYLOAD;
    if (!p) throw new Error('Encrypted payload missing');

    const normalized = String(password || '').trim().toLowerCase();
    const enc = new TextEncoder();
    const salt = b64ToBytes(p.salt);
    const iv = b64ToBytes(p.iv);
    const expectedMac = b64ToBytes(p.mac);
    const ct = b64ToBytes(p.ct);

    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(normalized),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );

    const derivedBits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: salt, iterations: p.iter, hash: 'SHA-256' },
      baseKey,
      512
    );

    const derived = new Uint8Array(derivedBits);
    const aesRaw = derived.slice(0, 32);
    const hmacRaw = derived.slice(32, 64);

    // Verify HMAC-SHA256 over salt || iv || ct
    const macInput = new Uint8Array(salt.length + iv.length + ct.length);
    macInput.set(salt, 0);
    macInput.set(iv, salt.length);
    macInput.set(ct, salt.length + iv.length);

    const hmacKey = await crypto.subtle.importKey(
      'raw',
      hmacRaw,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const valid = await crypto.subtle.verify('HMAC', hmacKey, expectedMac, macInput);
    if (!valid) {
      throw new Error('INVALID_PASSWORD');
    }

    const aesKey = await crypto.subtle.importKey(
      'raw',
      aesRaw,
      { name: 'AES-CBC' },
      false,
      ['decrypt']
    );

    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: iv }, aesKey, ct);
    const jsonStr = new TextDecoder().decode(plainBuf);
    return JSON.parse(jsonStr);
  }

  window.submitPasswordUnlock = async function (e) {
    if (e) e.preventDefault();
    const input = document.getElementById('lockPassInput');
    const errEl = document.getElementById('lockErrorMsg');
    const btn = document.getElementById('lockSubmitBtn');
    const remember = document.getElementById('lockRememberCheck')?.checked;
    const pass = (input?.value || '').trim();

    if (!pass) {
      errEl.textContent = '⚠️ من فضلك أدخل كلمة السر.';
      errEl.classList.remove('hidden');
      return;
    }

    btn.disabled = true;
    btn.textContent = '⏳ جاري فك التشفير...';
    errEl.classList.add('hidden');

    try {
      const data = await decryptAppPayload(pass);
      // Always require password on every open (never persist session auth)
      try { localStorage.removeItem(K.SESSION_AUTH); } catch (ex) {}
      try { sessionStorage.removeItem(K.SESSION_AUTH); } catch (ex) {}
      completeUnlock(data);
    } catch (err) {
      errEl.textContent = '❌ كلمة السر غير صحيحة — حاول مرة أخرى.';
      errEl.classList.remove('hidden');
      if (input) {
        input.value = '';
        input.focus();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = '🔓 فتح التطبيق';
    }
  };

  function completeUnlock(decryptedData) {
    PRO.unlocked = true;
    loadProStorage();

    // Load custom/modified stops if user edited or imported them
    let stops = decryptedData.BASE_STOPS;
    try {
      const savedCustom = JSON.parse(localStorage.getItem(K.CUSTOM_STOPS) || 'null');
      if (Array.isArray(savedCustom) && savedCustom.length > 0) {
        stops = savedCustom;
      }
    } catch (e) {}

    // Hide lock screen
    const lockEl = document.getElementById('lockScreen');
    if (lockEl) lockEl.classList.add('hidden');

    // Initialize main app with decrypted data
    if (typeof window.initAppWithData === 'function') {
      window.initAppWithData({
        HOME: decryptedData.HOME,
        PICKUP: decryptedData.PICKUP,
        EXCLUDED: decryptedData.EXCLUDED,
        BASE_STOPS: stops,
      });
    }

    // Apply saved pro UI settings & re-bind persisted sensors
    applyProSettingsUI();
    if (PRO.settings.compassEnabled) {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        // Silent iOS launch: start compass loop using GPS Course-Over-Ground (no annoying permission popup on tap!)
        startCompassLoop();
      } else {
        window.addEventListener('deviceorientationabsolute', handleDeviceOrientation, true);
        window.addEventListener('deviceorientation', handleDeviceOrientation, true);
        startCompassLoop();
      }
    }
    if (PRO.settings.wakeLockEnabled) {
      requestWakeLock();
      window.addEventListener('pointerdown', () => {
        if (PRO.settings.wakeLockEnabled && !PRO.wakeLockSentinel) requestWakeLock();
      }, { once: true });
    }
    updateShiftBar();
    startShiftTicker();
    if (typeof window.initProSuiteV2 === 'function') window.initProSuiteV2();
    if (typeof window.initProSuiteV3 === 'function') window.initProSuiteV3();
    if (typeof window.initFieldPack === 'function') window.initFieldPack();
    if (typeof window.attachSwipeHandlers === 'function') window.attachSwipeHandlers();
  }

  window.tryAutoUnlock = async function () {
    // Always show password lock screen on every open
    try { localStorage.removeItem(K.SESSION_AUTH); } catch (e) {}
    try { sessionStorage.removeItem(K.SESSION_AUTH); } catch (e) {}
  };

  // Auto-lock immediately whenever the app is closed / backgrounded on iPhone PWA or browser
  // (Guards against iOS native file/photo picker so uploading Zustellbuch never locks you out!)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && PRO.unlocked && !window._isPickingFileOrCamera) {
      try { localStorage.removeItem(K.SESSION_AUTH); } catch (e) {}
      try { sessionStorage.removeItem(K.SESSION_AUTH); } catch (e) {}
      PRO.unlocked = false;
      const lockEl = document.getElementById('lockScreen');
      const inp = document.getElementById('lockPassInput');
      const err = document.getElementById('lockErrorMsg');
      if (inp) inp.value = '';
      if (err) err.classList.add('hidden');
      if (lockEl) lockEl.classList.remove('hidden');
    }
  });
  window.addEventListener('focus', () => {
    setTimeout(() => { window._isPickingFileOrCamera = false; }, 1200);
  });

  window.lockAppNow = function () {
    localStorage.removeItem(K.SESSION_AUTH);
    sessionStorage.removeItem(K.SESSION_AUTH);
    PRO.unlocked = false;
    location.reload();
  };

  // --------------------------------------------------------------------------
  // FEATURE #9 HELPER: URLAUB / PAUSE CHECK
  // --------------------------------------------------------------------------
  window.isStopPausedToday = function (stop) {
    if (!stop || !stop.pauseFrom || !stop.pauseUntil) return false;
    const today = new Date().toISOString().slice(0, 10);
    return today >= stop.pauseFrom && today <= stop.pauseUntil;
  };

  // --------------------------------------------------------------------------
  // FEATURE #1: AUTO ROUTE OPTIMIZATION (TSP NEAREST-NEIGHBOR + 2-OPT)
  // --------------------------------------------------------------------------
  window.optimizeRouteNow = function () {
    if (typeof getAllUnifiedStops !== 'function') return;
    const remaining = getAllUnifiedStops().filter((s) => !s.done && !s.paused && s.lat && s.lng);
    if (remaining.length < 2) {
      showToast('✓ لا توجد محطات كافية لإعادة الترتيب.');
      return;
    }

    const startLat = window.userPos ? window.userPos.lat : window.HOME.lat;
    const startLng = window.userPos ? window.userPos.lng : window.HOME.lng;

    // Calculate original distance
    let origDist = distMeters(startLat, startLng, remaining[0].lat, remaining[0].lng);
    for (let i = 0; i < remaining.length - 1; i++) {
      origDist += distMeters(remaining[i].lat, remaining[i].lng, remaining[i + 1].lat, remaining[i + 1].lng);
    }

    // Nearest-neighbor starting from current position (urgent letters prioritized slightly)
    const pool = [...remaining];
    const route = [];
    let curLat = startLat, curLng = startLng;

    while (pool.length > 0) {
      let bestIdx = 0;
      let bestScore = Infinity;
      for (let i = 0; i < pool.length; i++) {
        const d = distMeters(curLat, curLng, pool[i].lat, pool[i].lng);
        const score = pool[i].urgent ? d * 0.75 : d;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      const next = pool.splice(bestIdx, 1)[0];
      route.push(next);
      curLat = next.lat;
      curLng = next.lng;
    }

    // 2-Opt local search improvement
    let improved = true;
    let passes = 0;
    while (improved && passes < 40) {
      improved = false;
      passes++;
      for (let i = 0; i < route.length - 2; i++) {
        for (let k = i + 1; k < route.length - 1; k++) {
          const a = i === 0 ? { lat: startLat, lng: startLng } : route[i - 1];
          const b = route[i];
          const c = route[k];
          const d = route[k + 1];
          const curD = distMeters(a.lat, a.lng, b.lat, b.lng) + distMeters(c.lat, c.lng, d.lat, d.lng);
          const newD = distMeters(a.lat, a.lng, c.lat, c.lng) + distMeters(b.lat, b.lng, d.lat, d.lng);
          if (newD + 1 < curD) {
            const rev = route.slice(i, k + 1).reverse();
            route.splice(i, k - i + 1, ...rev);
            improved = true;
          }
        }
      }
    }

    // New distance
    let newDist = distMeters(startLat, startLng, route[0].lat, route[0].lng);
    for (let i = 0; i < route.length - 1; i++) {
      newDist += distMeters(route[i].lat, route[i].lng, route[i + 1].lat, route[i + 1].lng);
    }

    PRO.optimizedOrder = route.map((r) => r.uid);

    // Keep only the single blue line to the next target (do not draw full loop)
    rebuildMarkersAndUI();
    const savedM = Math.max(0, Math.round(origDist - newDist));
    showToast(`🔀 تم ترتيب ${route.length} محطة بأقصر مسار! (${Math.round(newDist)} م — وفّرت ${savedM} م)`, 4200);
    if (PRO.settings.voiceEnabled) {
      speakArabic(`تم ترتيب المسار. أقرب محطة الآن ${route[0].street} رقم ${route[0].hnr}`);
    }
  };

  // --------------------------------------------------------------------------
  // FEATURE #2: VOICE GUIDANCE (WEB SPEECH API TTS)
  // --------------------------------------------------------------------------
  window.speakArabic = function (text) {
    try {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ar-EG';
      u.rate = 1.05;
      u.pitch = 1.0;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  };

  window.toggleVoiceGuidance = function () {
    PRO.settings.voiceEnabled = !PRO.settings.voiceEnabled;
    saveProSettings();
    applyProSettingsUI();
    if (PRO.settings.voiceEnabled) {
      showToast('🔊 تم تفعيل التوجيه الصوتي!');
      if (window.currentNavTarget) {
        announceStop(window.currentNavTarget);
      } else {
        speakArabic('تم تفعيل التوجيه الصوتي');
      }
    } else {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      showToast('🔇 تم إيقاف التوجيه الصوتي.');
    }
  };

  window.announceStop = function (stop) {
    if (!PRO.settings.voiceEnabled || !stop) return;
    const isDe = window.PRO3 && PRO3.lang === 'de';
    if (isDe) {
      let msg = stop.isLetter
        ? `${stop.urgent ? 'Achtung Einschreiben. ' : 'Zusatzbrief. '}${stop.street} Nummer ${stop.hnr}`
        : `Nächstes Haus ${stop.street} Nummer ${stop.hnr}`;
      if (stop.count > 1) msg += `. Achtung, ${stop.count} Zeitungen`;
      if (stop.note && !stop.isLetter) msg += `. Hinweis: ${stop.note}`;
      try {
        if ('speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(msg);
          u.lang = 'de-DE';
          u.rate = 1.05;
          window.speechSynthesis.speak(u);
        }
      } catch (e) {}
      return;
    }
    let msg = stop.isLetter
      ? `${stop.urgent ? 'تنبيه جواب مهم. ' : 'جواب مؤقت. '}${stop.street} رقم ${stop.hnr}`
      : `البيت التالي ${stop.street} رقم ${stop.hnr}`;
    if (stop.count > 1) msg += `. انتبه، ${stop.count} جرائد`;
    if (stop.note && !stop.isLetter) msg += `. ملاحظة: ${stop.note.replace(/\([^)]*\)/g, '')}`;
    speakArabic(msg);
  };

  // --------------------------------------------------------------------------
  // FEATURE #3: 3-LAYER HYBRID PRO COMPASS (SENSOR + QUATERNION + GPS COURSE)
  // --------------------------------------------------------------------------
  let rawHeadingTarget = 0;
  let smoothHeadingUnwrapped = 0;
  let hasAbsoluteSensor = false;
  let lastHardwareCompassTs = 0;
  let prevGpsForHeading = null;
  let absSensorInstance = null;
  let compassRafId = null;

  function computeBearingDeg(lat1, lon1, lat2, lon2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const dLon = toRad(lon2 - lon1);
    const y = Math.sin(dLon) * Math.cos(toRad(lat2));
    const x =
      Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
      Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  function headingToCardinal(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
  }

  function startAbsoluteOrientationSensor() {
    if (absSensorInstance) return;
    if (typeof window.AbsoluteOrientationSensor !== 'function') return;
    try {
      const sensor = new window.AbsoluteOrientationSensor({ frequency: 30, referenceFrame: 'screen' });
      sensor.addEventListener('reading', () => {
        if (!PRO.settings.compassEnabled || !sensor.quaternion) return;
        const [x, y, z, w] = sensor.quaternion;
        const siny = 2 * (w * z + x * y);
        const cosy = 1 - 2 * (y * y + z * z);
        const yawDeg = (Math.atan2(siny, cosy) * 180) / Math.PI;
        rawHeadingTarget = (360 - yawDeg + 360) % 360;
        hasAbsoluteSensor = true;
        lastHardwareCompassTs = Date.now();
      });
      sensor.addEventListener('error', () => {
        absSensorInstance = null;
      });
      sensor.start();
      absSensorInstance = sensor;
    } catch (e) {
      absSensorInstance = null;
    }
  }

  function stopAbsoluteOrientationSensor() {
    if (absSensorInstance) {
      try { absSensorInstance.stop(); } catch (e) {}
      absSensorInstance = null;
    }
  }

  function handleDeviceOrientation(ev) {
    if (!PRO.settings.compassEnabled) return;
    if (ev.type === 'deviceorientationabsolute' && ev.alpha !== null) {
      hasAbsoluteSensor = true;
    } else if (ev.type === 'deviceorientation' && hasAbsoluteSensor && typeof ev.webkitCompassHeading !== 'number') {
      return;
    }

    let heading = null;
    if (typeof ev.webkitCompassHeading === 'number' && !isNaN(ev.webkitCompassHeading)) {
      heading = ev.webkitCompassHeading;
    } else if (ev.alpha !== null && !isNaN(ev.alpha)) {
      const screenAngle = (window.screen && window.screen.orientation && window.screen.orientation.angle) || window.orientation || 0;
      heading = (360 - ev.alpha + screenAngle + 360) % 360;
    }
    if (heading === null) return;
    rawHeadingTarget = heading;
    lastHardwareCompassTs = Date.now();
  }

  let lastCompassFrameTs = 0;
  let lastRenderedHeading = -999;
  let lastRenderedDegInt = -999;
  let lastRenderedSensorLive = null;

  function startCompassLoop() {
    startAbsoluteOrientationSensor();
    const dial = document.getElementById('proCompassDial');
    if (dial) {
      dial.classList.remove('hidden');
      dial.classList.add('flex');
    }
    const targetDot = document.getElementById('compassTargetBearing');
    if (targetDot) targetDot.classList.remove('hidden');
    if (compassRafId) cancelAnimationFrame(compassRafId);
    const step = (ts) => {
      if (!PRO.settings.compassEnabled) {
        compassRafId = null;
        return;
      }
      // Throttle to ~20fps max so mobile CPU & button taps stay 100% instant
      if (ts - lastCompassFrameTs >= 50) {
        lastCompassFrameTs = ts;
        const currentMod = ((smoothHeadingUnwrapped % 360) + 360) % 360;
        let delta = ((rawHeadingTarget - currentMod + 540) % 360) - 180;
        if (Math.abs(delta) > 0.4) {
          smoothHeadingUnwrapped += delta * 0.22;
        }

        const normDeg = ((smoothHeadingUnwrapped % 360) + 360) % 360;
        PRO.headingDeg = normDeg;
        if (Math.abs(smoothHeadingUnwrapped - lastRenderedHeading) >= 0.4) {
          lastRenderedHeading = smoothHeadingUnwrapped;
          renderCompassVisuals(smoothHeadingUnwrapped, normDeg);
        }
      }
      compassRafId = requestAnimationFrame(step);
    };
    compassRafId = requestAnimationFrame(step);
  }

  function renderCompassVisuals(unwrappedDeg, normDeg) {
    // 1. Rotate Google-Maps style blue radar cone smoothly on the user's GPS dot
    const cone = document.getElementById('userHeadingArrow');
    if (cone) {
      cone.style.transform = `rotate(${unwrappedDeg.toFixed(1)}deg)`;
    }

    // 2. Rotate Compass Dial ring (NO classList mutations inside loop!)
    const ring = document.getElementById('compassRoseRing');
    if (ring) ring.style.transform = `rotate(${-unwrappedDeg.toFixed(1)}deg)`;

    const degInt = Math.round(normDeg);
    const sensorLive = Date.now() - lastHardwareCompassTs < 4000;
    if (degInt !== lastRenderedDegInt || sensorLive !== lastRenderedSensorLive) {
      lastRenderedDegInt = degInt;
      lastRenderedSensorLive = sensorLive;
      const degTxt = document.getElementById('compassDegText');
      if (degTxt) {
        degTxt.textContent = `${degInt}° ${headingToCardinal(degInt)}`;
        degTxt.style.color = sensorLive ? '#34d399' : '#fbbf24';
      }
    }

    const targetDot = document.getElementById('compassTargetBearing');
    if (targetDot && window.userPos && window.currentNavTarget) {
      const bearing = computeBearingDeg(
        window.userPos.lat,
        window.userPos.lng,
        window.currentNavTarget.lat,
        window.currentNavTarget.lng
      );
      const relBearing = bearing - normDeg;
      targetDot.style.transform = `rotate(${relBearing.toFixed(1)}deg)`;
      if (targetDot.style.display === 'none') targetDot.style.display = '';
    }
  }

  function applyCompassRotation(deg) {
    if (typeof deg === 'number' && !isNaN(deg)) {
      rawHeadingTarget = deg;
    }
    if (!PRO.settings.compassEnabled) {
      stopAbsoluteOrientationSensor();
      if (compassRafId) {
        cancelAnimationFrame(compassRafId);
        compassRafId = null;
      }
      const mapEl = document.getElementById('map');
      if (mapEl) {
        mapEl.style.transition = 'transform 0.35s ease';
        mapEl.style.transform = '';
      }
      const dial = document.getElementById('proCompassDial');
      if (dial) {
        dial.classList.add('hidden');
        dial.classList.remove('flex');
      }
    }
  }

  window.toggleCompassMode = async function () {
    if (!PRO.settings.compassEnabled) {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        try {
          const perm = await DeviceOrientationEvent.requestPermission();
          if (perm !== 'granted') {
            showToast('⚠️ لم يتم منح صلاحية البوصلة — سيتم استخدام اتجاه الـ GPS أثناء الحركة.');
          }
        } catch (e) {}
      }
      PRO.settings.compassEnabled = true;
      hasAbsoluteSensor = false;
      window.addEventListener('deviceorientationabsolute', handleDeviceOrientation, true);
      window.addEventListener('deviceorientation', handleDeviceOrientation, true);
      startCompassLoop();
      showToast('🧭 تم تفعيل البوصلة الاحترافية (حساس الموبايل + اتجاه الـ GPS)');
    } else {
      PRO.settings.compassEnabled = false;
      window.removeEventListener('deviceorientationabsolute', handleDeviceOrientation, true);
      window.removeEventListener('deviceorientation', handleDeviceOrientation, true);
      applyCompassRotation(0);
      showToast('🧭 تم إيقاف دوران البوصلة.');
    }
    saveProSettings();
    applyProSettingsUI();
  };

  // --------------------------------------------------------------------------
  // FEATURE #4: AUTO-ARRIVAL BIG OVERLAY (<= 10m) & AUTO-CHECK-IN (<= 5m)
  // --------------------------------------------------------------------------
  window.checkArrivalOverlay = function (lat, lng) {
    const target = window.currentNavTarget;
    const overlay = document.getElementById('arrivalOverlay');
    if (!target || !overlay) return;

    const d = distMeters(lat, lng, target.lat, target.lng);

    // Voice announce at 30m once per stop
    if (d <= 30 && PRO.lastSpokenUid !== target.uid) {
      PRO.lastSpokenUid = target.uid;
      if (PRO.settings.voiceEnabled) announceStop(target);
    }

    // Optional hands-free auto-check-in at <= 5m
    if (PRO.settings.autoCheckin5m && d <= 5 && !target.done) {
      if (typeof playSubtleChime === 'function') playSubtleChime();
      completeCurrentNavStop();
      showToast(`⚡ تسليم تلقائي (5م): ${target.street} ${target.hnr}`);
      overlay.classList.add('hidden');
      return;
    }

    if (d <= 12 && !PRO.arrivalDismissedUids.has(target.uid)) {
      document.getElementById('arrHnr').textContent = target.hnr;
      document.getElementById('arrStreet').textContent = `${target.street} ${target.hnr}`;
      document.getElementById('arrSub').textContent = `${target.subscriber} • ${target.prod}`;
      document.getElementById('arrDist').textContent = `${Math.round(d)} م`;

      const noteEl = document.getElementById('arrNote');
      if (target.note) {
        noteEl.textContent = `⚠️ ${target.note}`;
        noteEl.classList.remove('hidden');
      } else {
        noteEl.classList.add('hidden');
      }

      const photoEl = document.getElementById('arrMailboxPhoto');
      const photoUrl = PRO.mailboxPhotos[target.uid];
      if (photoUrl) {
        photoEl.src = photoUrl;
        photoEl.classList.remove('hidden');
      } else {
        photoEl.classList.add('hidden');
      }

      overlay.classList.remove('hidden');
    } else if (d > 22) {
      overlay.classList.add('hidden');
    }
  };

  window.dismissArrivalOverlay = function () {
    if (window.currentNavTarget) PRO.arrivalDismissedUids.add(window.currentNavTarget.uid);
    document.getElementById('arrivalOverlay')?.classList.add('hidden');
  };

  // --------------------------------------------------------------------------
  // FEATURE #5: SCREEN WAKE LOCK API
  // --------------------------------------------------------------------------
  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) {
      showToast('⚠️ المتصفح لا يدعم منع قفل الشاشة تلقائياً.');
      return false;
    }
    try {
      PRO.wakeLockSentinel = await navigator.wakeLock.request('screen');
      PRO.wakeLockSentinel.addEventListener('release', () => {
        if (PRO.settings.wakeLockEnabled && document.visibilityState === 'visible') {
          requestWakeLock();
        }
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && PRO.settings.wakeLockEnabled) {
      requestWakeLock();
    }
  });

  window.toggleWakeLock = async function () {
    if (!PRO.settings.wakeLockEnabled) {
      const ok = await requestWakeLock();
      if (ok) {
        PRO.settings.wakeLockEnabled = true;
        showToast('☀️ تم تفعيل منع قفل الشاشة طول الوردية!');
      }
    } else {
      PRO.settings.wakeLockEnabled = false;
      if (PRO.wakeLockSentinel) {
        try { await PRO.wakeLockSentinel.release(); } catch (e) {}
        PRO.wakeLockSentinel = null;
      }
      showToast('🌙 تم إيقاف منع قفل الشاشة.');
    }
    saveProSettings();
    applyProSettingsUI();
  };

  // --------------------------------------------------------------------------
  // FEATURE #6: GLOVE & EARLY-MORNING NIGHT MODE
  // --------------------------------------------------------------------------
  window.toggleGloveMode = function () {
    PRO.settings.gloveMode = !PRO.settings.gloveMode;
    saveProSettings();
    applyProSettingsUI();
    showToast(PRO.settings.gloveMode ? '🧤 تم تفعيل وضع الفجر والقفازات (أزرار كبيرة + إضاءة ليلية)' : '☀️ تم إيقاف وضع الفجر والقفازات.');
  };

  // --------------------------------------------------------------------------
  // FEATURE #7: IN-APP FLASHLIGHT (HARDWARE TORCH + SCREEN TORCH FALLBACK)
  // --------------------------------------------------------------------------
  window.toggleFlashlight = async function () {
    if (PRO.torchActive) {
      if (PRO.torchStream) {
        PRO.torchStream.getTracks().forEach((t) => t.stop());
        PRO.torchStream = null;
      }
      PRO.torchActive = false;
      document.getElementById('screenTorchOverlay')?.classList.add('hidden');
      applyProSettingsUI();
      showToast('🔦 تم إطفاء الكشاف.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      const track = stream.getVideoTracks()[0];
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.torch) {
        await track.applyConstraints({ advanced: [{ torch: true }] });
        PRO.torchStream = stream;
        PRO.torchActive = true;
        applyProSettingsUI();
        showToast('🔦 تم تشغيل كشاف الموبايل!');
        return;
      } else {
        stream.getTracks().forEach((t) => t.stop());
      }
    } catch (e) {}

    // Graceful fallback: bright white screen torch
    PRO.torchActive = true;
    document.getElementById('screenTorchOverlay')?.classList.remove('hidden');
    applyProSettingsUI();
  };

  // --------------------------------------------------------------------------
  // FEATURE #8: SHIFT TIMER, PACE, DISTANCE WALKED & ETA
  // --------------------------------------------------------------------------
  window.onProLocationUpdate = function (lat, lng, heading) {
    if (PRO.shift.active && PRO.shift.lastPos) {
      const stepM = distMeters(PRO.shift.lastPos.lat, PRO.shift.lastPos.lng, lat, lng);
      if (stepM >= 2 && stepM <= 250) {
        PRO.shift.distanceM += stepM;
        saveShift();
      }
    }
    if (PRO.shift.active) {
      PRO.shift.lastPos = { lat, lng };
    }
    // GPS Course-Over-Ground fallback when hardware magnetometer is unavailable or idle
    if (PRO.settings.compassEnabled) {
      const hardwareActive = Date.now() - lastHardwareCompassTs < 3000;
      if (!hardwareActive) {
        if (typeof heading === 'number' && !isNaN(heading) && heading >= 0) {
          applyCompassRotation(heading);
        } else if (prevGpsForHeading) {
          const movedM = distMeters(prevGpsForHeading.lat, prevGpsForHeading.lng, lat, lng);
          if (movedM >= 3 && movedM <= 200) {
            const course = computeBearingDeg(prevGpsForHeading.lat, prevGpsForHeading.lng, lat, lng);
            applyCompassRotation(course);
            prevGpsForHeading = { lat, lng };
          }
        } else {
          prevGpsForHeading = { lat, lng };
        }
      } else {
        prevGpsForHeading = { lat, lng };
      }
    }
    checkArrivalOverlay(lat, lng);
    updateShiftBar();
    if (typeof window.updateWideShiftDeliverBar === 'function') window.updateWideShiftDeliverBar();
  };

  let autoResetShiftTimer = null;

  window.cancelAutoShiftReset = function () {
    if (autoResetShiftTimer) {
      clearTimeout(autoResetShiftTimer);
      autoResetShiftTimer = null;
    }
  };

  window.onProDeliveryEvent = function (isDone) {
    if (!isDone) {
      cancelAutoShiftReset();
    } else {
      if (!PRO.shift.active) {
        PRO.shift.active = true;
        PRO.shift.startTime = Date.now();
        PRO.shift.distanceM = 0;
        PRO.shift.deliveredTimestamps = [];
      }
      PRO.shift.deliveredTimestamps.push(Date.now());
      saveShift();

      // Check if ALL active stops & letters are now delivered -> Auto-End & Reset after 5s grace period
      setTimeout(() => {
        if (typeof getAllUnifiedStops !== 'function') return;
        const all = getAllUnifiedStops().filter((s) => !s.paused);
        const remaining = all.filter((s) => !s.done);
        if (all.length > 0 && remaining.length === 0) {
          cancelAutoShiftReset();
          showToast('🎉 تم تسليم آخر عنوان! سيتم حفظ ساعاتك وتصفير اليوم تلقائياً خلال 5 ثواني...', 5000);
          autoResetShiftTimer = setTimeout(() => {
            autoResetShiftTimer = null;
            if (PRO.shift.active) {
              toggleShiftTimer();
            }
          }, 5000);
        }
      }, 100);
    }
    updateShiftBar();
    if (typeof window.updateWideShiftDeliverBar === 'function') window.updateWideShiftDeliverBar();
  };

  window.toggleShiftTimer = function () {
    try {
      if (!PRO.shift.active) {
        PRO.shift.active = true;
        PRO.shift.startTime = Date.now();
        PRO.shift.distanceM = 0;
        PRO.shift.lastPos = window.userPos ? { ...window.userPos } : null;
        PRO.shift.deliveredTimestamps = [];
        saveShift();
        showToast('⏱️ بدأت الوردية — بالتوفيق!');
      } else {
        const startSnapshot = PRO.shift.startTime || Date.now();
        const distSnapshot = PRO.shift.distanceM || 0;

        // Immediately flip state to inactive FIRST so the button can NEVER get stuck!
        PRO.shift.active = false;
        PRO.shift.startTime = null;
        PRO.shift.distanceM = 0;
        PRO.shift.lastPos = null;
        PRO.optimizedOrder = null;
        saveShift();

        try {
          const all = typeof getAllUnifiedStops === 'function' ? getAllUnifiedStops() : [];
          const doneBase = all.filter((s) => !s.isLetter && !s.paused && s.done).length;
          const doneLetters = all.filter((s) => s.isLetter && s.done).length;
          saveCurrentShiftToHistory();
          if (typeof window.recordTimesheetEntry === 'function') {
            window.recordTimesheetEntry(startSnapshot, Date.now(), doneBase, doneLetters, distSnapshot);
          }
        } catch (e) {}

        // Complete end-of-day reset: restore pins, clear temp letters, skipped queue, breadcrumb, and reset bag counter!
        try {
          window.baseDone = {};
          localStorage.setItem(window.BASE_DONE_KEY, '{}');
          window.tempLetters = [];
          localStorage.setItem(window.TEMP_LETTERS_KEY, '[]');
          if (window.PRO2) {
            PRO2.skippedUids = [];
            localStorage.setItem('dueren_v2_skipped_v1', '[]');
          }
          if (typeof window.clearTodaysWorkSheetLoaded === 'function') window.clearTodaysWorkSheetLoaded();
          if (typeof window.clearBreadcrumbTrail === 'function') window.clearBreadcrumbTrail();
          if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
          if (typeof window.rebuildMarkersAndUI === 'function') window.rebuildMarkersAndUI();
          if (typeof window.fitFullRoute === 'function') window.fitFullRoute();
        } catch (e) {}

        showToast('🏁 تم إنهاء وتصفير اليوم بالكامل (مع حفظ ساعاتك) — كل شيء رجع زي الأول!');
      }
    } finally {
      try { updateShiftBar(); } catch (e) {}
      try { if (typeof window.updateWideShiftDeliverBar === 'function') window.updateWideShiftDeliverBar(); } catch (e) {}
    }
  };

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function updateShiftBar() {
    const el = document.getElementById('shiftLiveBar');
    if (!el || typeof getAllUnifiedStops !== 'function') return;

    const all = getAllUnifiedStops().filter((s) => !s.paused);
    const doneCount = all.filter((s) => s.done).length;
    const remCount = all.length - doneCount;

    const elapsedMs = PRO.shift.startTime ? Date.now() - PRO.shift.startTime : 0;
    const elapsedHrs = elapsedMs / 3600000;
    const pace = elapsedHrs > 0.015 && doneCount > 0 ? Math.round(doneCount / elapsedHrs) : 0;

    let etaStr = '--:--';
    if (remCount === 0 && doneCount > 0) {
      etaStr = 'تم ✓';
    } else if (pace > 0) {
      const remMs = (remCount / pace) * 3600000;
      const etaDate = new Date(Date.now() + remMs);
      etaStr = etaDate.toTimeString().slice(0, 5);
    }

    const isDeShift = window.PRO3 && PRO3.lang === 'de';
    const kmStr = PRO.shift.distanceM >= 1000
      ? `${(PRO.shift.distanceM / 1000).toFixed(2)} ${isDeShift ? 'km' : 'كم'}`
      : `${Math.round(PRO.shift.distanceM)} ${isDeShift ? 'm' : 'م'}`;

    document.getElementById('shiftTimeVal').textContent = PRO.shift.startTime ? formatDuration(elapsedMs) : '00:00';
    document.getElementById('shiftPaceVal').textContent = pace > 0 ? `${pace}${isDeShift ? '/Std' : '/س'}` : '--';
    document.getElementById('shiftDistVal').textContent = kmStr;
    document.getElementById('shiftEtaVal').textContent = etaStr === 'تم ✓' && isDeShift ? 'Fertig ✓' : etaStr;

    const btn = document.getElementById('shiftStartBtn');
    if (btn) {
      const wantText = PRO.shift.active ? (isDeShift ? '⏹️ Ende' : '⏹️ إنهاء') : (isDeShift ? '▶️ Start' : '▶️ ابدأ');
      const wantCls = PRO.shift.active
        ? 'px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-black'
        : 'px-2 py-0.5 rounded-full bg-[#137333] text-white text-[10px] font-black';
      if (btn.textContent !== wantText) btn.textContent = wantText;
      if (btn.className !== wantCls) btn.className = wantCls;
    }
  }

  let shiftTickerId = null;
  function startShiftTicker() {
    if (shiftTickerId) clearInterval(shiftTickerId);
    shiftTickerId = setInterval(() => {
      if (PRO.shift.active) updateShiftBar();
    }, 1000);
  }

  // --------------------------------------------------------------------------
  // FEATURE #9: SUBSCRIBER CRUD + URLAUB (PAUSE DATES)
  // --------------------------------------------------------------------------
  window.openSubscriberModal = function (stopId = null) {
    const modal = document.getElementById('subscriberModal');
    const title = document.getElementById('subModalTitle');
    const delBtn = document.getElementById('subDeleteBtn');

    if (stopId !== null) {
      const s = window.BASE_STOPS.find((x) => x.id === stopId);
      if (!s) return;
      title.textContent = `✏️ تعديل مشترك #${s.id}`;
      document.getElementById('subEditId').value = s.id;
      document.getElementById('subNameIn').value = s.subscriber || '';
      document.getElementById('subStreetIn').value = s.street || '';
      document.getElementById('subHnrIn').value = s.hnr || '';
      document.getElementById('subProdIn').value = s.prod || 'AZ DN';
      document.getElementById('subCountIn').value = s.count || 1;
      document.getElementById('subStageIn').value = s.stage || 1;
      document.getElementById('subNoteIn').value = s.note || '';
      if (document.getElementById('subSideIn')) document.getElementById('subSideIn').value = s.side || '';
      if (document.getElementById('subMailboxTypeIn')) document.getElementById('subMailboxTypeIn').value = s.mailboxType || '';
      document.getElementById('subPauseFromIn').value = s.pauseFrom || '';
      document.getElementById('subPauseUntilIn').value = s.pauseUntil || '';
      delBtn.classList.remove('hidden');
    } else {
      title.textContent = '➕ إضافة مشترك جديد';
      document.getElementById('subEditId').value = '';
      document.getElementById('subNameIn').value = '';
      document.getElementById('subStreetIn').value = '';
      document.getElementById('subHnrIn').value = '';
      document.getElementById('subProdIn').value = 'AZ DN';
      document.getElementById('subCountIn').value = 1;
      document.getElementById('subStageIn').value = 1;
      document.getElementById('subNoteIn').value = '';
      document.getElementById('subPauseFromIn').value = '';
      document.getElementById('subPauseUntilIn').value = '';
      delBtn.classList.add('hidden');
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');
  };

  window.closeSubscriberModal = function () {
    const modal = document.getElementById('subscriberModal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  };

  window.saveSubscriberForm = async function () {
    const idVal = document.getElementById('subEditId').value;
    const subscriber = document.getElementById('subNameIn').value.trim() || 'مشترك';
    const street = normalizeStreetName(document.getElementById('subStreetIn').value.trim());
    const hnr = document.getElementById('subHnrIn').value.trim();
    const prod = document.getElementById('subProdIn').value.trim() || 'AZ DN';
    const count = Math.max(1, parseInt(document.getElementById('subCountIn').value, 10) || 1);
    const stage = parseInt(document.getElementById('subStageIn').value, 10) || 1;
    const note = document.getElementById('subNoteIn').value.trim();
    const side = document.getElementById('subSideIn')?.value || '';
    const mailboxType = document.getElementById('subMailboxTypeIn')?.value || '';
    const pauseFrom = document.getElementById('subPauseFromIn').value || '';
    const pauseUntil = document.getElementById('subPauseUntilIn').value || '';

    if (!street || !hnr) {
      showToast('⚠️ أدخل اسم الشارع ورقم البيت.');
      return;
    }

    const btn = document.getElementById('subSaveBtn');
    btn.disabled = true;
    btn.textContent = '⏳ جاري الحفظ...';

    try {
      if (idVal) {
        const idx = window.BASE_STOPS.findIndex((x) => x.id === Number(idVal));
        if (idx !== -1) {
          const old = window.BASE_STOPS[idx];
          let lat = old.lat, lng = old.lng;
          if (old.street !== street || old.hnr !== hnr) {
            const c = await geocodeDuerenAddress(street, hnr);
            if (c) { lat = c.lat; lng = c.lng; }
          }
          window.BASE_STOPS[idx] = {
            ...old,
            subscriber, street, hnr, prod, count, stage, note, side, mailboxType,
            special: note.length > 0 || count > 1,
            pauseFrom, pauseUntil, lat, lng,
          };
        }
      } else {
        const coords = await geocodeDuerenAddress(street, hnr);
        if (!coords) {
          showToast('⚠️ لم يتم العثور على العنوان في Düren.');
          btn.disabled = false;
          btn.textContent = '💾 حفظ المشترك';
          return;
        }
        const nextId = window.BASE_STOPS.reduce((m, x) => Math.max(m, x.id), 0) + 1;
        window.BASE_STOPS.push({
          id: nextId,
          stage, street, hnr, subscriber, prod, count, note, side, mailboxType,
          special: note.length > 0 || count > 1,
          pauseFrom, pauseUntil,
          lat: coords.lat,
          lng: coords.lng,
        });
      }

      localStorage.setItem(K.CUSTOM_STOPS, JSON.stringify(window.BASE_STOPS));
      if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
      rebuildMarkersAndUI();
      closeSubscriberModal();
      renderProSubscribersList();
      showToast('✅ تم حفظ بيانات المشترك بنجاح!');
    } finally {
      btn.disabled = false;
      btn.textContent = '💾 حفظ المشترك';
    }
  };

  window.deleteSubscriberCurrent = function () {
    const idVal = Number(document.getElementById('subEditId').value);
    if (!idVal) return;
    if (!confirm('هل أنت متأكد من حذف هذا المشترك من القائمة؟')) return;
    window.BASE_STOPS = window.BASE_STOPS.filter((x) => x.id !== idVal);
    localStorage.setItem(K.CUSTOM_STOPS, JSON.stringify(window.BASE_STOPS));
    if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
    rebuildMarkersAndUI();
    closeSubscriberModal();
    renderProSubscribersList();
    showToast('🗑️ تم حذف المشترك.');
  };

  // --------------------------------------------------------------------------
  // FEATURE #10: MAILBOX PHOTO HINTS
  // --------------------------------------------------------------------------
  let pendingPhotoUid = null;

  window.triggerMailboxPhoto = function (uid) {
    pendingPhotoUid = uid;
    document.getElementById('mailboxPhotoInput')?.click();
  };

  window.handleMailboxPhotoSelected = function (e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !pendingPhotoUid) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxW = 480;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const thumb = c.toDataURL('image/jpeg', 0.65);
        PRO.mailboxPhotos[pendingPhotoUid] = thumb;
        saveMailboxPhotos();
        rebuildMarkersAndUI();
        showToast('📷 تم حفظ صورة مكان صندوق البريد!');
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  window.viewMailboxPhoto = function (uid, title) {
    const url = PRO.mailboxPhotos[uid];
    if (!url) return;
    document.getElementById('photoViewerTitle').textContent = `📷 صندوق البريد: ${title}`;
    document.getElementById('photoViewerImg').src = url;
    document.getElementById('photoViewerDelBtn').onclick = () => {
      delete PRO.mailboxPhotos[uid];
      saveMailboxPhotos();
      document.getElementById('photoViewerModal').classList.add('hidden');
      rebuildMarkersAndUI();
      showToast('🗑️ تم حذف صورة الصندوق.');
    };
    const m = document.getElementById('photoViewerModal');
    m.classList.remove('hidden');
    m.classList.add('flex');
  };

  // --------------------------------------------------------------------------
  // FEATURE #11: DELIVERY ISSUE LOG (REKLAMATION SHIELD)
  // --------------------------------------------------------------------------
  let pendingIssuePhoto = '';

  window.openIssueModal = function (uid, address, subscriber) {
    pendingIssuePhoto = '';
    document.getElementById('issueUidIn').value = uid;
    document.getElementById('issueAddrLabel').textContent = `${address} — ${subscriber}`;
    document.getElementById('issueAddrIn').value = address;
    document.getElementById('issueSubIn').value = subscriber;
    document.getElementById('issueReasonIn').value = 'صندوق مقفول / Briefkasten verschlossen';
    document.getElementById('issueNoteIn').value = '';
    document.getElementById('issuePhotoPreview').classList.add('hidden');

    const m = document.getElementById('issueModal');
    m.classList.remove('hidden');
    m.classList.add('flex');
  };

  window.closeIssueModal = function () {
    const m = document.getElementById('issueModal');
    m.classList.add('hidden');
    m.classList.remove('flex');
  };

  window.handleIssuePhotoSelected = function (e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxW = 540;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        pendingIssuePhoto = c.toDataURL('image/jpeg', 0.65);
        const prev = document.getElementById('issuePhotoPreview');
        prev.src = pendingIssuePhoto;
        prev.classList.remove('hidden');
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  window.saveIssueEntry = function () {
    const entry = {
      id: 'iss_' + Date.now(),
      uid: document.getElementById('issueUidIn').value,
      address: document.getElementById('issueAddrIn').value,
      subscriber: document.getElementById('issueSubIn').value,
      reason: document.getElementById('issueReasonIn').value,
      note: document.getElementById('issueNoteIn').value.trim(),
      photo: pendingIssuePhoto,
      lat: window.userPos ? window.userPos.lat : null,
      lng: window.userPos ? window.userPos.lng : null,
      time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
      date: new Date().toISOString().slice(0, 10),
    };
    PRO.issues.unshift(entry);
    saveIssues();
    closeIssueModal();
    renderProIssuesList();
    showToast('🛡️ تم تسجيل المشكلة مع الوقت والموقع كإثبات!');
  };

  window.deleteIssueEntry = function (id) {
    PRO.issues = PRO.issues.filter((x) => x.id !== id);
    saveIssues();
    renderProIssuesList();
  };

  // --------------------------------------------------------------------------
  // FEATURE #12: IMPORT UPDATED LIST (CSV / TEXT PASTE)
  // --------------------------------------------------------------------------
  window.handleImportFile = function (e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      document.getElementById('importCsvText').value = ev.target.result;
    };
    reader.readAsText(file, 'UTF-8');
  };

  window.runListImport = async function (mode) {
    const raw = (document.getElementById('importCsvText').value || '').trim();
    if (!raw) {
      showToast('⚠️ الصق القائمة أو اختر ملف CSV أولاً.');
      return;
    }

    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const statusEl = document.getElementById('importStatus');
    statusEl.classList.remove('hidden');
    statusEl.textContent = `⏳ جاري استيراد وتحديد مواقع ${lines.length} سطر...`;

    const imported = [];
    let nextId = mode === 'replace' ? 1 : window.BASE_STOPS.reduce((m, x) => Math.max(m, x.id), 0) + 1;

    for (let i = 0; i < lines.length; i++) {
      const parts = lines[i].split(/[;,\t]/).map((p) => p.trim());
      if (parts.length < 2) continue;
      if (/^street|شارع|straße$/i.test(parts[0])) continue; // skip header row

      const street = normalizeStreetName(parts[0]);
      const hnr = parts[1];
      const subscriber = parts[2] || 'مشترك';
      const prod = parts[3] || 'AZ DN';
      const note = parts[4] || '';

      const existing = window.BASE_STOPS.find(
        (s) => s.street.toLowerCase() === street.toLowerCase() && s.hnr.toLowerCase() === hnr.toLowerCase()
      );
      let lat = existing ? existing.lat : null;
      let lng = existing ? existing.lng : null;
      if (!lat || !lng) {
        const c = await geocodeDuerenAddress(street, hnr);
        if (c) { lat = c.lat; lng = c.lng; }
      }
      if (!lat || !lng) continue;

      imported.push({
        id: nextId++,
        stage: ((imported.length % 4) + 1),
        street, hnr, subscriber, prod,
        count: /2x|\+/i.test(prod) ? 2 : 1,
        note,
        special: note.length > 0,
        lat, lng,
      });
      statusEl.textContent = `⏳ تم تجهيز ${imported.length} / ${lines.length}...`;
    }

    if (imported.length === 0) {
      statusEl.textContent = '⚠️ لم يتم التعرف على عناوين صالحة. الصيغة: Street;Hnr;Name;Prod;Note';
      return;
    }

    if (mode === 'replace') {
      window.BASE_STOPS = imported;
    } else {
      window.BASE_STOPS = [...window.BASE_STOPS, ...imported];
    }

    localStorage.setItem(K.CUSTOM_STOPS, JSON.stringify(window.BASE_STOPS));
    if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
    rebuildMarkersAndUI();
    renderProSubscribersList();
    statusEl.textContent = `✅ تم استيراد ${imported.length} عنوان بنجاح!`;
    showToast(`📥 تم استيراد ${imported.length} مشترك بنجاح!`);
  };

  // --------------------------------------------------------------------------
  // FEATURE #13 & #16: BATCH LETTER SCANNER + URGENT PRIORITY
  // --------------------------------------------------------------------------
  window.handleBatchImages = async function (e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const status = document.getElementById('ocrStatus');
    status.classList.remove('hidden');
    status.className = 'text-xs font-bold p-2.5 rounded-xl bg-blue-50 text-[#1967d2] border border-blue-200';
    status.textContent = `⏳ جاري قراءة ${files.length} جوابات بالتتالي...`;

    try {
      await ensureTesseractLoaded();
      const worker = await Tesseract.createWorker('deu');

      for (let i = 0; i < files.length; i++) {
        status.textContent = `⏳ جاري قراءة الجواب ${i + 1} من ${files.length}...`;
        const dataUrl = await new Promise((res) => {
          const r = new FileReader();
          r.onload = (ev) => res(ev.target.result);
          r.readAsDataURL(files[i]);
        });
        const enhanced = await enhanceForOCR(dataUrl);
        const ret = await worker.recognize(enhanced);
        const parsed = parseGermanEnvelope(ret.data.text);
        PRO.batchQueue.push({
          id: 'bq_' + Date.now() + '_' + i,
          name: parsed.name || 'مستلم جواب',
          street: parsed.street || '',
          hnr: parsed.hnr || '',
          urgent: /einschreiben|wichtig|eilig/i.test(ret.data.text),
        });
        renderBatchQueueUI();
      }

      await worker.terminate();
      status.className = 'text-xs font-bold p-2.5 rounded-xl bg-emerald-50 text-[#137333] border border-emerald-200';
      status.textContent = `✅ تم مسح ${files.length} جوابات! راجعهم واضغط "إضافة كل الجوابات للخريطة".`;
    } catch (err) {
      status.className = 'text-xs font-bold p-2.5 rounded-xl bg-red-50 text-red-800 border border-red-200';
      status.textContent = '⚠️ تعذر تشغيل المسح المتتالي — يمكنك الإضافة يدوياً أو بالصوت.';
    }
  };

  window.renderBatchQueueUI = function () {
    const box = document.getElementById('batchQueueBox');
    const list = document.getElementById('batchQueueList');
    if (!box || !list) return;

    if (PRO.batchQueue.length === 0) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    list.innerHTML = PRO.batchQueue
      .map((item, idx) => `
        <div class="p-2 rounded-xl border text-xs space-y-1" style="background: var(--surface-2); border-color: var(--border);">
          <div class="flex items-center justify-between gap-1">
            <span class="font-black">#${idx + 1}</span>
            <label class="flex items-center gap-1 text-[11px] font-bold text-red-600 cursor-pointer">
              <input type="checkbox" ${item.urgent ? 'checked' : ''} onchange="PRO.batchQueue[${idx}].urgent = this.checked" />
              🚨 مهم
            </label>
            <button type="button" onclick="PRO.batchQueue.splice(${idx},1); renderBatchQueueUI();" class="text-red-500 font-black px-1">✕</button>
          </div>
          <div class="grid grid-cols-3 gap-1">
            <input type="text" value="${item.street}" placeholder="الشارع" dir="ltr" onchange="PRO.batchQueue[${idx}].street = this.value" class="col-span-2 px-2 py-1 rounded-lg border text-xs font-latin" style="background: var(--surface); border-color: var(--border);" />
            <input type="text" value="${item.hnr}" placeholder="رقم" dir="ltr" onchange="PRO.batchQueue[${idx}].hnr = this.value" class="px-2 py-1 rounded-lg border text-xs font-latin" style="background: var(--surface); border-color: var(--border);" />
          </div>
          <input type="text" value="${item.name}" placeholder="اسم المستلم" onchange="PRO.batchQueue[${idx}].name = this.value" class="w-full px-2 py-1 rounded-lg border text-xs" style="background: var(--surface); border-color: var(--border);" />
        </div>
      `)
      .join('');
  };

  window.commitBatchQueue = async function () {
    if (PRO.batchQueue.length === 0) return;
    const btn = document.getElementById('commitBatchBtn');
    btn.disabled = true;
    btn.textContent = '⏳ جاري تحديد المواقع وإضافة الكل...';

    let added = 0;
    for (const item of PRO.batchQueue) {
      const street = normalizeStreetName(item.street || '');
      const hnr = (item.hnr || '').trim();
      if (!street || !hnr) continue;
      const coords = await geocodeDuerenAddress(street, hnr);
      if (!coords) continue;

      window.tempLetters.push({
        id: 'ltr_' + Date.now() + '_' + added,
        subscriber: item.name || 'مستلم جواب',
        street, hnr,
        urgent: !!item.urgent,
        lat: coords.lat,
        lng: coords.lng,
        done: false,
        date: new Date().toISOString().slice(0, 10),
      });
      added++;
    }

    localStorage.setItem(window.TEMP_LETTERS_KEY, JSON.stringify(window.tempLetters));
    PRO.batchQueue = [];
    renderBatchQueueUI();
    btn.disabled = false;
    btn.textContent = '✓ إضافة كل الجوابات للخريطة';
    closeScannerModal();
    rebuildMarkersAndUI();
    showToast(`✉️ تمت إضافة ${added} جوابات للخريطة دفعة واحدة!`);
  };

  // --------------------------------------------------------------------------
  // FEATURE #15: VOICE-TO-LETTER (SPEECH RECOGNITION)
  // --------------------------------------------------------------------------
  window.startVoiceToLetter = function () {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showToast('⚠️ المتصفح لا يدعم الإدخال الصوتي — جرّب Chrome.');
      return;
    }

    const rec = new SR();
    rec.lang = 'de-DE';
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    showToast('🎤 تكلّم الآن: قل اسم الشارع ورقم البيت (مثلاً Bürgewaldstraße 12)...', 4000);

    rec.onresult = (event) => {
      const transcript = (event.results[0][0].transcript || '').trim();
      const m = transcript.match(/^(.+?)\s+(\d{1,3}\s*[a-zA-Z]?)$/);
      if (m) {
        const street = normalizeStreetName(m[1]);
        const hnr = m[2].replace(/\s+/g, '');
        document.getElementById('letterStreetInput').value = street;
        document.getElementById('letterHnrInput').value = hnr;
        showToast(`🎤 تم التقاط العنوان: ${street} ${hnr}`);
      } else {
        document.getElementById('letterStreetInput').value = normalizeStreetName(transcript);
        showToast(`🎤 تم سماع: "${transcript}" — أكمل رقم البيت.`);
      }
    };

    rec.onerror = () => {
      showToast('⚠️ لم يتم سماع الصوت — تأكد من صلاحية الميكروفون.');
    };

    rec.start();
  };

  // --------------------------------------------------------------------------
  // FEATURE #18: PRE-CACHE OFFLINE MAP AREA (DÜREN-ARNOLDSWEILER)
  // --------------------------------------------------------------------------
  function lon2tile(lon, zoom) {
    return Math.floor(((lon + 180) / 360) * Math.pow(2, zoom));
  }
  function lat2tile(lat, zoom) {
    return Math.floor(
      ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) *
        Math.pow(2, zoom)
    );
  }

  window.precacheOfflineMapArea = async function () {
    const btn = document.getElementById('precacheMapBtn');
    const progWrap = document.getElementById('precacheProgWrap');
    const progBar = document.getElementById('precacheProgBar');
    const progTxt = document.getElementById('precacheProgText');

    btn.disabled = true;
    progWrap.classList.remove('hidden');

    // Düren-Arnoldsweiler bounding box
    const minLat = 50.831, maxLat = 50.844, minLng = 6.478, maxLng = 6.494;
    const urls = [];
    for (const z of [15, 16, 17, 18]) {
      const xMin = lon2tile(minLng, z), xMax = lon2tile(maxLng, z);
      const yMin = lat2tile(maxLat, z), yMax = lat2tile(minLat, z);
      for (let x = xMin; x <= xMax; x++) {
        for (let y = yMin; y <= yMax; y++) {
          urls.push(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
        }
      }
    }

    let done = 0;
    const total = urls.length;
    progTxt.textContent = `جاري تحميل 0 / ${total} مربع خريطة...`;

    const cache = 'caches' in window ? await caches.open('dueren-zu01055-tiles-v3') : null;
    const batchSize = 6;
    for (let i = 0; i < total; i += batchSize) {
      const slice = urls.slice(i, i + batchSize);
      await Promise.all(
        slice.map(async (u) => {
          try {
            const res = await fetch(u, { mode: 'cors' });
            if (cache && (res.ok || res.type === 'opaque')) {
              await cache.put(u, res.clone());
            }
          } catch (e) {}
          done++;
        })
      );
      const pct = Math.round((done / total) * 100);
      progBar.style.width = `${pct}%`;
      progTxt.textContent = `تم تحميل ${done} / ${total} مربع خريطة (${pct}%)`;
    }

    btn.disabled = false;
    showToast('✅ تم تحميل خريطة Düren-Arnoldsweiler بالكامل للعمل بدون إنترنت!', 4500);
  };

  // --------------------------------------------------------------------------
  // FEATURE #19: END-OF-SHIFT REPORT + HISTORY + WHATSAPP EXPORT
  // --------------------------------------------------------------------------
  function buildShiftReportText() {
    const all = getAllUnifiedStops();
    const baseActive = all.filter((s) => !s.isLetter && !s.paused);
    const pausedCount = all.filter((s) => !s.isLetter && s.paused).length;
    const doneBase = baseActive.filter((s) => s.done).length;
    const letters = all.filter((s) => s.isLetter);
    const doneLetters = letters.filter((s) => s.done).length;
    const today = new Date().toISOString().slice(0, 10);
    const todayIssues = PRO.issues.filter((x) => x.date === today);
    const elapsedMs = PRO.shift.startTime ? Date.now() - PRO.shift.startTime : 0;
    const kmStr = PRO.shift.distanceM >= 1000
      ? `${(PRO.shift.distanceM / 1000).toFixed(2)} كم`
      : `${Math.round(PRO.shift.distanceM)} م`;

    let txt = `📰 تقرير وردية التوزيع — Düren ZU01055\n`;
    txt += `📅 التاريخ: ${today}\n`;
    txt += `✅ الجرائد الأساسية: ${doneBase} / ${baseActive.length}\n`;
    if (pausedCount > 0) txt += `🏖️ في إجازة (Urlaub): ${pausedCount}\n`;
    txt += `✉️ الجوابات المؤقتة: ${doneLetters} / ${letters.length}\n`;
    txt += `⏱️ مدة الوردية: ${formatDuration(elapsedMs)}\n`;
    txt += `🚶 المسافة المقطوعة: ${kmStr}\n`;
    if (todayIssues.length > 0) {
      txt += `\n⚠️ المشاكل المسجلة (${todayIssues.length}):\n`;
      todayIssues.forEach((iss, i) => {
        txt += `${i + 1}. ${iss.address} (${iss.time}) — ${iss.reason}${iss.note ? ': ' + iss.note : ''}\n`;
      });
    }
    return txt;
  }

  function saveCurrentShiftToHistory() {
    const all = getAllUnifiedStops();
    const baseActive = all.filter((s) => !s.isLetter && !s.paused);
    const doneBase = baseActive.filter((s) => s.done).length;
    const doneLetters = all.filter((s) => s.isLetter && s.done).length;
    PRO.shiftHistory.unshift({
      date: new Date().toISOString().slice(0, 10),
      time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
      doneBase,
      totalBase: baseActive.length,
      doneLetters,
      durationMs: PRO.shift.startTime ? Date.now() - PRO.shift.startTime : 0,
      distanceM: Math.round(PRO.shift.distanceM || 0),
    });
    saveShiftHistory();
  }

  window.copyShiftReport = async function () {
    const txt = buildShiftReportText();
    try {
      await navigator.clipboard.writeText(txt);
      showToast('📋 تم نسخ تقرير الوردية!');
    } catch (e) {
      showToast('⚠️ تعذر النسخ التلقائي.');
    }
  };

  window.shareShiftWhatsApp = function () {
    const txt = buildShiftReportText();
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank');
  };

  // --------------------------------------------------------------------------
  // FEATURE #20: FULL BACKUP & RESTORE (JSON)
  // --------------------------------------------------------------------------
  window.exportFullBackup = function () {
    const bundle = {
      app: 'dueren-delivery-pro',
      version: 3,
      exportedAt: new Date().toISOString(),
      BASE_STOPS: window.BASE_STOPS,
      baseDone: window.baseDone,
      tempLetters: window.tempLetters,
      settings: PRO.settings,
      mailboxPhotos: PRO.mailboxPhotos,
      issues: PRO.issues,
      shiftHistory: PRO.shiftHistory,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dueren-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('💾 تم تنزيل ملف النسخة الاحتياطية!');
  };

  window.importFullBackup = function (e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const b = JSON.parse(ev.target.result);
        if (!b || !Array.isArray(b.BASE_STOPS)) throw new Error('Invalid');
        window.BASE_STOPS = b.BASE_STOPS;
        localStorage.setItem(K.CUSTOM_STOPS, JSON.stringify(b.BASE_STOPS));
        if (b.baseDone) {
          window.baseDone = b.baseDone;
          localStorage.setItem(window.BASE_DONE_KEY, JSON.stringify(b.baseDone));
        }
        if (b.tempLetters) {
          window.tempLetters = b.tempLetters;
          localStorage.setItem(window.TEMP_LETTERS_KEY, JSON.stringify(b.tempLetters));
        }
        if (b.settings) { Object.assign(PRO.settings, b.settings); saveProSettings(); }
        if (b.mailboxPhotos) { PRO.mailboxPhotos = b.mailboxPhotos; saveMailboxPhotos(); }
        if (b.issues) { PRO.issues = b.issues; saveIssues(); }
        if (b.shiftHistory) { PRO.shiftHistory = b.shiftHistory; saveShiftHistory(); }

        if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
        applyProSettingsUI();
        rebuildMarkersAndUI();
        showToast('✅ تم استرجاع النسخة الاحتياطية بنجاح!');
      } catch (err) {
        showToast('❌ ملف النسخة الاحتياطية غير صالح.');
      }
    };
    reader.readAsText(file, 'UTF-8');
  };

  // --------------------------------------------------------------------------
  // PRO TOOLS MODAL & TABS UI
  // --------------------------------------------------------------------------
  window.openProToolsModal = function (tab = 'tools') {
    const m = document.getElementById('proToolsModal');
    m.classList.remove('hidden');
    m.classList.add('flex');
    switchProTab(tab);
  };

  window.closeProToolsModal = function () {
    const m = document.getElementById('proToolsModal');
    m.classList.add('hidden');
    m.classList.remove('flex');
  };

  window.switchProTab = function (tab) {
    ['tools', 'subs', 'bezirks', 'issues', 'report', 'offline', 'dev'].forEach((t) => {
      document.getElementById(`proPane_${t}`)?.classList.toggle('hidden', t !== tab);
      const btn = document.getElementById(`proTab_${t}`);
      if (btn) {
        btn.className = t === tab
          ? 'shrink-0 px-3 py-1.5 rounded-full text-xs font-black bg-[#137333] text-white'
          : 'shrink-0 px-3 py-1.5 rounded-full text-xs font-bold border';
      }
    });
    if (tab === 'subs') renderProSubscribersList();
    if (tab === 'bezirks' && typeof renderBezirksTab === 'function') renderBezirksTab();
    if (tab === 'issues') renderProIssuesList();
    if (tab === 'report') {
      renderProReportTab();
      if (typeof renderTimesheetUI === 'function') renderTimesheetUI();
      if (typeof renderStreetAnalyticsUI === 'function') renderStreetAnalyticsUI();
    }
    if (tab === 'dev' && typeof refreshDevDiagnostics === 'function') refreshDevDiagnostics();
  };

  function renderProSubscribersList() {
    const el = document.getElementById('proSubsList');
    if (!el || !Array.isArray(window.BASE_STOPS)) return;
    el.innerHTML = window.BASE_STOPS.map((s) => {
      const paused = isStopPausedToday(s);
      const hasPhoto = !!PRO.mailboxPhotos[`base_${s.id}`];
      return `
        <div class="p-2.5 rounded-xl border flex items-center justify-between gap-2" style="background: var(--surface-2); border-color: var(--border);">
          <div class="min-w-0 flex-1">
            <div class="font-latin text-xs font-black truncate" dir="ltr" style="text-align:right;">
              #${s.id} • ${s.street} ${s.hnr} ${paused ? '🏖️' : ''} ${hasPhoto ? '📷' : ''}
            </div>
            <div class="text-[11px] truncate" style="color: var(--muted);">
              ${s.subscriber} (${s.prod})${paused ? ` — إجازة حتى ${s.pauseUntil}` : ''}
            </div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" onclick="triggerMailboxPhoto('base_${s.id}')" class="px-2 py-1 rounded-lg bg-blue-100 text-blue-800 text-[11px] font-black" title="صورة الصندوق">📷</button>
            <button type="button" onclick="openSubscriberModal(${s.id})" class="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 text-[11px] font-black">✏️ تعديل</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderProIssuesList() {
    const el = document.getElementById('proIssuesList');
    if (!el) return;
    if (PRO.issues.length === 0) {
      el.innerHTML = '<div class="text-center py-6 text-xs font-bold" style="color: var(--muted);">لا توجد مشاكل مسجلة حتى الآن ✅</div>';
      return;
    }
    el.innerHTML = PRO.issues.map((iss) => `
      <div class="p-2.5 rounded-xl border space-y-1" style="background: var(--surface-2); border-color: var(--border);">
        <div class="flex items-center justify-between gap-2">
          <span class="font-latin text-xs font-black">${iss.address}</span>
          <div class="flex items-center gap-1.5">
            <span class="text-[10px] font-bold" style="color: var(--muted);">${iss.date} • ${iss.time}</span>
            <button type="button" onclick="deleteIssueEntry('${iss.id}')" class="text-red-500 text-xs font-black">🗑️</button>
          </div>
        </div>
        <div class="text-xs font-extrabold text-red-600">⚠️ ${iss.reason}</div>
        ${iss.note ? `<div class="text-[11px]">${iss.note}</div>` : ''}
        ${iss.lat ? `<div class="text-[10px] font-latin" style="color: var(--muted);">GPS: ${iss.lat.toFixed(5)}, ${iss.lng.toFixed(5)}</div>` : ''}
        ${iss.photo ? `<img src="${iss.photo}" class="w-full max-h-32 object-cover rounded-lg border mt-1" />` : ''}
      </div>
    `).join('');
  }

  function renderProReportTab() {
    const pre = document.getElementById('proReportPreview');
    if (pre) {
      pre.textContent = (window.PRO3 && PRO3.lang === 'de' && typeof buildGermanShiftReport === 'function')
        ? buildGermanShiftReport()
        : buildShiftReportText();
    }

    const histEl = document.getElementById('proShiftHistoryList');
    if (!histEl) return;
    if (PRO.shiftHistory.length === 0) {
      histEl.innerHTML = '<div class="text-center py-3 text-[11px]" style="color: var(--muted);">لا يوجد سجل ورديات سابقة بعد</div>';
      return;
    }
    histEl.innerHTML = PRO.shiftHistory.slice(0, 10).map((h) => `
      <div class="p-2 rounded-xl border flex items-center justify-between text-[11px]" style="background: var(--surface-2); border-color: var(--border);">
        <span class="font-black">📅 ${h.date} (${h.time})</span>
        <span>📰 ${h.doneBase}/${h.totalBase} • ✉️ ${h.doneLetters} • ⏱️ ${formatDuration(h.durationMs)}</span>
      </div>
    `).join('');
  }

  function applyProSettingsUI() {
    // Keep Dark Mode always active as requested by user
    document.body.classList.toggle('glove-mode', PRO.settings.gloveMode);
    document.body.classList.add('dark-ui');

    const setPill = (id, active, activeCls, idleCls) => {
      const el = document.getElementById(id);
      if (el) el.className = active ? activeCls : idleCls;
    };

    const baseIdle = 'shrink-0 bg-white text-slate-800 border border-slate-300 rounded-full px-3 py-1.5 text-xs font-extrabold shadow-md flex items-center gap-1 transition';
    setPill('voicePill', PRO.settings.voiceEnabled, 'shrink-0 bg-indigo-600 text-white border border-indigo-700 rounded-full px-3 py-1.5 text-xs font-extrabold shadow-md flex items-center gap-1 transition', baseIdle);
    setPill('compassPill', PRO.settings.compassEnabled, 'shrink-0 bg-sky-600 text-white border border-sky-700 rounded-full px-3 py-1.5 text-xs font-extrabold shadow-md flex items-center gap-1 transition', baseIdle);
    setPill('wakePill', PRO.settings.wakeLockEnabled, 'shrink-0 bg-amber-500 text-slate-950 border border-amber-600 rounded-full px-3 py-1.5 text-xs font-extrabold shadow-md flex items-center gap-1 transition', baseIdle);
    setPill('glovePill', PRO.settings.gloveMode, 'shrink-0 bg-slate-900 text-amber-300 border border-amber-400 rounded-full px-3 py-1.5 text-xs font-extrabold shadow-md flex items-center gap-1 transition', baseIdle);
    setPill('torchPill', PRO.torchActive, 'shrink-0 bg-yellow-300 text-slate-950 border border-yellow-500 rounded-full px-3 py-1.5 text-xs font-black shadow-md flex items-center gap-1 transition', baseIdle);

    const autoChk = document.getElementById('autoCheckinToggle');
    if (autoChk) autoChk.checked = !!PRO.settings.autoCheckin5m;
  }

  window.toggleAutoCheckinSetting = function (checked) {
    PRO.settings.autoCheckin5m = !!checked;
    saveProSettings();
    showToast(checked ? '⚡ تم تفعيل التسليم التلقائي عند 5 متر' : 'تم إيقاف التسليم التلقائي.');
  };

  window.resetProDataToFactory = function () {
    if (!confirm('هل تريد استعادة قائمة الـ 32 مشترك الأصلية؟')) return;
    localStorage.removeItem(K.CUSTOM_STOPS);
    location.reload();
  };

  // --------------------------------------------------------------------------
  // DEVELOPER MODE DIAGNOSTICS, LIVE ERROR LOGGER & iOS COMPASS HELPER
  // --------------------------------------------------------------------------
  const devErrors = [];
  window.addEventListener('error', (ev) => {
    devErrors.unshift(`[${new Date().toTimeString().slice(0, 8)}] ${ev.message} (${ev.lineno || 0})`);
    if (devErrors.length > 30) devErrors.pop();
  });
  window.addEventListener('unhandledrejection', (ev) => {
    devErrors.unshift(`[${new Date().toTimeString().slice(0, 8)}] Promise: ${ev.reason}`);
    if (devErrors.length > 30) devErrors.pop();
  });

  window.refreshDevDiagnostics = async function () {
    const sumEl = document.getElementById('devDiagSummary');
    const errEl = document.getElementById('devErrorLogBox');
    if (!sumEl) return;

    const ua = navigator.userAgent || '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;

    let lsBytes = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        lsBytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
      }
    } catch (e) {}

    let cacheInfo = 'N/A';
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        cacheInfo = keys.join(', ') || 'Empty';
      }
    } catch (e) {}

    const lines = [
      `Version: v33 (Production PWA)`,
      `Device: ${isIOS ? 'iOS / iPhone' : /Android/i.test(ua) ? 'Android' : 'Desktop'} | Standalone: ${isStandalone ? 'YES' : 'NO'}`,
      `Online: ${navigator.onLine ? 'YES' : 'OFFLINE'} | Protocol: ${location.protocol}`,
      `GPS: ${window.userPos ? `${window.userPos.lat.toFixed(5)}, ${window.userPos.lng.toFixed(5)}` : 'Waiting...'}`,
      `Compass: ${PRO.settings.compassEnabled ? 'ON' : 'OFF'} | Heading: ${Math.round(PRO.headingDeg || 0)}° | HW Sensor: ${Date.now() - lastHardwareCompassTs < 4000 ? 'ACTIVE' : 'GPS-Fallback'}`,
      `Stops: ${(window.BASE_STOPS || []).length} base | ${(window.tempLetters || []).length} letters | ${(window.PRO3?.excludedList || []).length} excluded`,
      `LocalStorage: ${(lsBytes / 1024).toFixed(1)} KB`,
      `Caches: ${cacheInfo}`,
    ];
    sumEl.textContent = lines.join('\n');
    if (errEl) {
      errEl.textContent = devErrors.length > 0 ? devErrors.join('\n') : 'No JS errors recorded ✅';
    }
  };

  window.testIosCompassPermission = async function () {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res === 'granted') {
          PRO.settings.compassEnabled = true;
          saveProSettings();
          window.addEventListener('deviceorientationabsolute', handleDeviceOrientation, true);
          window.addEventListener('deviceorientation', handleDeviceOrientation, true);
          startCompassLoop();
          showToast('✅ تم تفعيل صلاحية البوصلة على الآيفون بنجاح!');
        } else {
          showToast('⚠️ تم رفض صلاحية البوصلة في Safari.');
        }
      } catch (e) {
        showToast('⚠️ تعذر طلب الصلاحية — تأكد من فتح التطبيق عبر HTTPS.');
      }
    } else {
      PRO.settings.compassEnabled = true;
      saveProSettings();
      startCompassLoop();
      showToast('🧭 تم تنشيط البوصلة مباشرة!');
    }
    refreshDevDiagnostics();
  };

  window.forceClearPwaCacheAndReload = async function () {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch (e) {}
    location.replace(location.pathname + '?v=' + Date.now());
  };
})();
