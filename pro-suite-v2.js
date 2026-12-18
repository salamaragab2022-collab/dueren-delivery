/* ============================================================================
 * DÜREN DELIVERY PRO SUITE V2 — 9 ADVANCED FIELD FEATURES
 * 1. Monthly Timesheet Export (Stundenzettel CSV + Printable German Table)
 * 2. 06:00 Deadline Guard (Visual + Voice Early Warning)
 * 3. Personal Best & Pace Benchmark
 * 4. Live Düren Weather & 2-Hour Rain Alert (Open-Meteo, Zero API Key)
 * 5. Skip & Return Later Queue (Deferred Stops)
 * 6. Per-House Delivery History (Last 7–14 Days)
 * 7. Multi-Bezirk Switcher (ZU01055 + Vertretung Districts)
 * 8. Swipe-to-Deliver Cards + 5-Second Undo Toast
 * 9. Street & Stage Analytics (Slowest / Fastest Streets)
 * ============================================================================ */

(function () {
  'use strict';

  const K2 = {
    TIMESHEET: 'dueren_v2_timesheet_v1',
    HOUSE_HIST: 'dueren_v2_house_history_v1',
    SKIPPED: 'dueren_v2_skipped_v1',
    BEZIRKS: 'dueren_v2_bezirks_v1',
    ACTIVE_BEZIRK: 'dueren_v2_active_bezirk_v1',
    STREET_STATS: 'dueren_v2_street_stats_v1',
    DEADLINE: 'dueren_v2_deadline_v1',
  };

  window.PRO2 = {
    timesheet: [],     // [{ id, date, bezirk, startIso, endIso, startStr, endStr, durationMin, baseCount, letterCount, distanceM }]
    houseHistory: {},  // { [uid]: [{ date, time }] }
    skippedUids: [],   // [uid, ...]
    bezirks: {},       // { [code]: { name, stops, doneMap, letters } }
    activeBezirk: 'ZU01055',
    streetStats: {},   // { [street]: { totalSec, count } }
    lastDeliveryTs: null,
    deadlineHHMM: '06:00',
    deadlineWarned: false,
    undoState: null,
    undoTimer: null,
    weather: null,
  };

  function loadV2() {
    try {
      PRO2.timesheet = JSON.parse(localStorage.getItem(K2.TIMESHEET) || '[]');
      PRO2.houseHistory = JSON.parse(localStorage.getItem(K2.HOUSE_HIST) || '{}');
      PRO2.skippedUids = JSON.parse(localStorage.getItem(K2.SKIPPED) || '[]');
      PRO2.bezirks = JSON.parse(localStorage.getItem(K2.BEZIRKS) || '{}');
      PRO2.activeBezirk = localStorage.getItem(K2.ACTIVE_BEZIRK) || 'ZU01055';
      PRO2.streetStats = JSON.parse(localStorage.getItem(K2.STREET_STATS) || '{}');
      PRO2.deadlineHHMM = localStorage.getItem(K2.DEADLINE) || '06:00';
    } catch (e) {}
  }

  function saveTimesheet() { try { localStorage.setItem(K2.TIMESHEET, JSON.stringify(PRO2.timesheet.slice(0, 180))); } catch (e) {} }
  function saveHouseHist() { try { localStorage.setItem(K2.HOUSE_HIST, JSON.stringify(PRO2.houseHistory)); } catch (e) {} }
  function saveSkipped() { try { localStorage.setItem(K2.SKIPPED, JSON.stringify(PRO2.skippedUids)); } catch (e) {} }
  function saveBezirks() { try { localStorage.setItem(K2.BEZIRKS, JSON.stringify(PRO2.bezirks)); } catch (e) {} }
  function saveStreetStats() { try { localStorage.setItem(K2.STREET_STATS, JSON.stringify(PRO2.streetStats)); } catch (e) {} }

  // Called once app unlocks
  window.initProSuiteV2 = function () {
    loadV2();

    // Ensure primary Bezirk ZU01055 exists in registry
    if (!PRO2.bezirks['ZU01055']) {
      PRO2.bezirks['ZU01055'] = {
        name: 'ZU01055 — Düren-Arnoldsweiler (الأساسي)',
        stops: window.BASE_STOPS || [],
        doneMap: window.baseDone || {},
        letters: window.tempLetters || [],
      };
      saveBezirks();
    } else if (PRO2.activeBezirk !== 'ZU01055' && PRO2.bezirks[PRO2.activeBezirk]) {
      const b = PRO2.bezirks[PRO2.activeBezirk];
      window.BASE_STOPS = b.stops || [];
      window.baseDone = b.doneMap || {};
      window.tempLetters = b.letters || [];
      if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
      if (typeof window.rebuildMarkersAndUI === 'function') window.rebuildMarkersAndUI();
    }

    updateBezirkBadgeUI();
    const dlIn = document.getElementById('deadlineTimeInput');
    if (dlIn) dlIn.value = PRO2.deadlineHHMM;
    fetchDuerenWeather();
    if (!PRO2._timersStarted) {
      PRO2._timersStarted = true;
      setInterval(fetchDuerenWeather, 15 * 60 * 1000);
      setInterval(checkDeadlineGuard, 20 * 1000);
    }
    updatePersonalBestBadge();
    renderSkippedPill();
  };

  // --------------------------------------------------------------------------
  // 1. MONTHLY TIMESHEET (STUNDENZETTEL) RECORDING & EXPORT
  // --------------------------------------------------------------------------
  window.recordTimesheetEntry = function (startMs, endMs, baseCount, letterCount, distanceM) {
    if (!startMs) return;
    const sDate = new Date(startMs);
    const eDate = new Date(endMs || Date.now());
    const fmtTime = (d) => d.toTimeString().slice(0, 5);
    const durMin = Math.max(1, Math.round((eDate.getTime() - startMs) / 60000));

    PRO2.timesheet.unshift({
      id: 'ts_' + Date.now(),
      date: sDate.toISOString().slice(0, 10),
      bezirk: PRO2.activeBezirk,
      startIso: sDate.toISOString(),
      endIso: eDate.toISOString(),
      startStr: fmtTime(sDate),
      endStr: fmtTime(eDate),
      durationMin: durMin,
      baseCount: baseCount || 0,
      letterCount: letterCount || 0,
      distanceM: Math.round(distanceM || 0),
    });
    saveTimesheet();
    renderTimesheetUI();
    updatePersonalBestBadge();
  };

  window.renderTimesheetUI = function () {
    const monthIn = document.getElementById('timesheetMonthInput');
    const listEl = document.getElementById('timesheetRowsList');
    const sumEl = document.getElementById('timesheetMonthSummary');
    if (!listEl) return;

    const currentYM = new Date().toISOString().slice(0, 7);
    if (monthIn && !monthIn.value) monthIn.value = currentYM;
    const ym = monthIn ? monthIn.value : currentYM;

    const rows = PRO2.timesheet.filter((r) => r.date.startsWith(ym));
    const totalMin = rows.reduce((a, r) => a + (r.durationMin || 0), 0);
    const totalHrs = (totalMin / 60).toFixed(2);
    const totalBase = rows.reduce((a, r) => a + (r.baseCount || 0), 0);
    const totalLtr = rows.reduce((a, r) => a + (r.letterCount || 0), 0);

    if (sumEl) {
      sumEl.textContent = `إجمالي الشهر (${ym}): ${rows.length} وردية • ${totalHrs} ساعة (${totalMin} دقيقة) • ${totalBase} جريدة • ${totalLtr} جواب`;
    }

    if (rows.length === 0) {
      listEl.innerHTML = '<div class="text-center py-4 text-xs font-bold" style="color: var(--muted);">لا توجد ورديات مسجلة في هذا الشهر بعد — اضغط "إنهاء الوردية" بعد التوزيع ليتم التسجيل تلقائياً.</div>';
      return;
    }

    listEl.innerHTML = rows.map((r) => `
      <div class="p-2 rounded-xl border flex items-center justify-between gap-2 text-[11px]" style="background: var(--surface-2); border-color: var(--border);">
        <div>
          <div class="font-latin font-black">${r.date} • ${r.bezirk}</div>
          <div style="color: var(--muted);">⏰ ${r.startStr} → ${r.endStr} (${r.durationMin} د) • 📰 ${r.baseCount} • ✉️ ${r.letterCount}</div>
        </div>
        <button type="button" onclick="deleteTimesheetRow('${r.id}')" class="text-red-500 font-black px-1.5">🗑️</button>
      </div>
    `).join('');
  };

  window.deleteTimesheetRow = function (id) {
    PRO2.timesheet = PRO2.timesheet.filter((r) => r.id !== id);
    saveTimesheet();
    renderTimesheetUI();
  };

  window.exportStundenzettelCSV = function () {
    const ym = document.getElementById('timesheetMonthInput')?.value || new Date().toISOString().slice(0, 7);
    const rows = PRO2.timesheet.filter((r) => r.date.startsWith(ym)).reverse();
    if (rows.length === 0) {
      showToast('⚠️ لا توجد ورديات مسجلة لهذا الشهر للتصدير.');
      return;
    }

    let csv = '\uFEFFDatum;Bezirk;Beginn;Ende;Dauer (Min);Dauer (Std);Zeitungen;Briefe;Distanz (m)\n';
    let totalMin = 0;
    for (const r of rows) {
      totalMin += r.durationMin;
      csv += `${r.date};${r.bezirk};${r.startStr};${r.endStr};${r.durationMin};${(r.durationMin / 60).toFixed(2).replace('.', ',')};${r.baseCount};${r.letterCount};${r.distanceM}\n`;
    }
    csv += `GESAMT (${ym});;;;${totalMin};${(totalMin / 60).toFixed(2).replace('.', ',')};;;\n`;

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Stundenzettel_${PRO2.activeBezirk}_${ym}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('📄 تم تنزيل كشف الساعات الشهري (Stundenzettel CSV)!');
  };

  window.printStundenzettel = function () {
    const ym = document.getElementById('timesheetMonthInput')?.value || new Date().toISOString().slice(0, 7);
    const rows = PRO2.timesheet.filter((r) => r.date.startsWith(ym)).reverse();
    if (rows.length === 0) {
      showToast('⚠️ لا توجد ورديات مسجلة لهذا الشهر.');
      return;
    }
    const totalMin = rows.reduce((a, r) => a + r.durationMin, 0);
    const html = `
      <!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Stundenzettel ${ym}</title>
      <style>body{font-family:Arial,sans-serif;padding:24px;color:#111}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border:1px solid #333;padding:7px 8px;text-align:center;font-size:13px}th{background:#eee}.sig{margin-top:40px;display:flex;justify-content:space-between}</style>
      </head><body>
      <h2>Stundenzettel / Arbeitszeitnachweis — ${ym}</h2>
      <p><b>Bezirk:</b> ${PRO2.activeBezirk} &nbsp;|&nbsp; <b>Gesamtstunden:</b> ${(totalMin / 60).toFixed(2)} Std. (${totalMin} Min.)</p>
      <table><thead><tr><th>Datum</th><th>Bezirk</th><th>Beginn</th><th>Ende</th><th>Dauer (Min)</th><th>Stunden</th><th>Zeitungen</th><th>Briefe</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${r.date}</td><td>${r.bezirk}</td><td>${r.startStr}</td><td>${r.endStr}</td><td>${r.durationMin}</td><td>${(r.durationMin / 60).toFixed(2)}</td><td>${r.baseCount}</td><td>${r.letterCount}</td></tr>`).join('')}
      </tbody></table>
      <div class="sig"><div>Datum / Unterschrift Zusteller: _______________________</div><div>Unterschrift Gebietsleiter: _______________________</div></div>
      <script>window.print();</script></body></html>
    `;
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
  };

  // --------------------------------------------------------------------------
  // 2. 06:00 DEADLINE GUARD
  // --------------------------------------------------------------------------
  window.setDeadlineTarget = function (hhmm) {
    if (!/^\d{2}:\d{2}$/.test(hhmm)) return;
    PRO2.deadlineHHMM = hhmm;
    PRO2.deadlineWarned = false;
    localStorage.setItem(K2.DEADLINE, hhmm);
    checkDeadlineGuard();
    showToast(`⏰ تم ضبط الميعاد النهائي على ${hhmm}`);
  };

  window.checkDeadlineGuard = function () {
    const banner = document.getElementById('deadlineGuardBanner');
    if (!banner || !window.PRO || !PRO.shift.active || !PRO.shift.startTime) {
      if (banner) banner.classList.add('hidden');
      return;
    }

    const all = getAllUnifiedStops().filter((s) => !s.paused);
    const doneCount = all.filter((s) => s.done).length;
    const remCount = all.length - doneCount;
    if (remCount === 0 || doneCount < 3) {
      banner.classList.add('hidden');
      return;
    }

    const elapsedMs = Date.now() - PRO.shift.startTime;
    const msPerStop = elapsedMs / doneCount;
    const etaMs = Date.now() + remCount * msPerStop;

    const [dh, dm] = PRO2.deadlineHHMM.split(':').map(Number);
    const deadlineDate = new Date();
    deadlineDate.setHours(dh, dm, 0, 0);
    // Only evaluate if we're within 4 hours before deadline or past it
    const diffToDeadline = deadlineDate.getTime() - Date.now();
    if (diffToDeadline < -3600000 || diffToDeadline > 5 * 3600000) {
      banner.classList.add('hidden');
      return;
    }

    const lateMin = Math.round((etaMs - deadlineDate.getTime()) / 60000);
    if (lateMin > 0) {
      banner.classList.remove('hidden');
      banner.textContent = `⏰ تنبيه الميعاد (${PRO2.deadlineHHMM}): سرعتك الحالية هتأخرك ${lateMin} دقيقة! سرّع خطوتك شوية 💪`;
      if (!PRO2.deadlineWarned) {
        PRO2.deadlineWarned = true;
        if (typeof playSubtleChime === 'function') playSubtleChime();
        if (PRO.settings.voiceEnabled && typeof speakArabic === 'function') {
          speakArabic(`تنبيه، سرعتك الحالية ستؤخرك ${lateMin} دقيقة عن الميعاد النهائي`);
        }
      }
    } else {
      banner.classList.add('hidden');
    }
  };

  // --------------------------------------------------------------------------
  // 3. PERSONAL BEST & PACE BENCHMARK
  // --------------------------------------------------------------------------
  window.updatePersonalBestBadge = function () {
    const el = document.getElementById('personalBestBadge');
    if (!el) return;

    const sameBezirk = PRO2.timesheet.filter((r) => r.bezirk === PRO2.activeBezirk && r.baseCount >= 15);
    if (sameBezirk.length === 0) {
      el.classList.add('hidden');
      return;
    }

    const avgMin = sameBezirk.reduce((a, r) => a + r.durationMin, 0) / sameBezirk.length;
    const bestMin = Math.min(...sameBezirk.map((r) => r.durationMin));

    if (!window.PRO || !PRO.shift.active || !PRO.shift.startTime) {
      el.classList.remove('hidden');
      el.textContent = `🏆 أفضل وقت: ${bestMin} د`;
      return;
    }

    const all = getAllUnifiedStops().filter((s) => !s.paused);
    const doneCount = all.filter((s) => s.done).length;
    if (doneCount < 3 || all.length === 0) {
      el.classList.remove('hidden');
      el.textContent = `🏆 أفضل وقت: ${bestMin} د`;
      return;
    }

    const elapsedMin = (Date.now() - PRO.shift.startTime) / 60000;
    const projectedTotalMin = (elapsedMin / doneCount) * all.length;
    const delta = Math.round(avgMin - projectedTotalMin);

    el.classList.remove('hidden');
    if (delta >= 1) {
      el.textContent = `🔥 أسرع بـ ${delta} د`;
      el.className = 'px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black';
    } else if (delta <= -1) {
      el.textContent = `🐢 أبطأ بـ ${Math.abs(delta)} د`;
      el.className = 'px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black';
    } else {
      el.textContent = `⚡ نفس المتوسط (${Math.round(avgMin)} د)`;
      el.className = 'px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-black';
    }
  };

  // --------------------------------------------------------------------------
  // 4. LIVE DÜREN WEATHER & 2-HOUR RAIN ALERT (OPEN-METEO)
  // --------------------------------------------------------------------------
  window.fetchDuerenWeather = async function () {
    const pill = document.getElementById('weatherPill');
    if (!pill) return;
    try {
      const url = 'https://api.open-meteo.com/v1/forecast?latitude=50.8378&longitude=6.4852&current=temperature_2m,precipitation,weather_code&hourly=precipitation_probability&forecast_hours=3&timezone=Europe%2FBerlin';
      const res = await fetch(url);
      if (!res.ok) return;
      const d = await res.json();
      const temp = Math.round(d.current.temperature_2m);
      const rainNow = d.current.precipitation || 0;
      const probs = (d.hourly && d.hourly.precipitation_probability) || [0, 0, 0];
      const maxProb = Math.max(...probs.slice(0, 3));
      const code = d.current.weather_code || 0;

      let icon = '☀️';
      if (rainNow > 0 || maxProb >= 50 || code >= 51) icon = '🌧️';
      else if (code >= 45) icon = '🌫️';
      else if (code >= 2) icon = '⛅';

      PRO2.weather = { temp, rainNow, maxProb, icon };
      pill.classList.remove('hidden');
      pill.classList.add('flex');
      pill.innerHTML = `<span>${icon}</span><span class="font-latin">${temp}°C</span>${maxProb >= 40 ? `<span class="text-[10px] bg-blue-600 text-white px-1 rounded">${maxProb}% مطر</span>` : ''}`;
      pill.title = `طقس Düren الآن: ${temp}°C — احتمال مطر خلال الساعتين الجايين: ${maxProb}%`;

      if (maxProb >= 60 && !sessionStorage.getItem('rainAlertShown')) {
        sessionStorage.setItem('rainAlertShown', '1');
        showToast(`🌧️ تنبيه مطر في Düren (${maxProb}% خلال ساعتين) — جهّز أكياس حماية الجرائد!`, 4500);
      }
    } catch (e) {}
  };

  // --------------------------------------------------------------------------
  // 5. SKIP & RETURN LATER QUEUE
  // --------------------------------------------------------------------------
  window.toggleSkipStop = function (uid) {
    const idx = PRO2.skippedUids.indexOf(uid);
    if (idx === -1) {
      PRO2.skippedUids.push(uid);
      showToast('⏭️ تم تأجيل البيت لآخر الجولة — هفكرك بيه قبل ما تروّح!');
    } else {
      PRO2.skippedUids.splice(idx, 1);
      showToast('↩️ تم إرجاع البيت لقائمة التوزيع.');
    }
    saveSkipped();
    renderSkippedPill();
    if (typeof rebuildMarkersAndUI === 'function') rebuildMarkersAndUI();
  };

  window.isStopSkipped = function (uid) {
    return PRO2.skippedUids.includes(uid);
  };

  function renderSkippedPill() {
    const pill = document.getElementById('skippedCountBadge');
    if (pill) pill.textContent = PRO2.skippedUids.length;
  }

  // --------------------------------------------------------------------------
  // 6. PER-HOUSE DELIVERY HISTORY (LAST 14 DAYS)
  // --------------------------------------------------------------------------
  window.recordHouseDelivery = function (uid, street) {
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const time = now.toTimeString().slice(0, 5);

    if (!PRO2.houseHistory[uid]) PRO2.houseHistory[uid] = [];
    // Avoid duplicate entry for same day
    PRO2.houseHistory[uid] = PRO2.houseHistory[uid].filter((x) => x.date !== date);
    PRO2.houseHistory[uid].unshift({ date, time });
    PRO2.houseHistory[uid] = PRO2.houseHistory[uid].slice(0, 14);
    saveHouseHist();

    // Remove from skipped queue if it was deferred
    const sIdx = PRO2.skippedUids.indexOf(uid);
    if (sIdx !== -1) {
      PRO2.skippedUids.splice(sIdx, 1);
      saveSkipped();
      renderSkippedPill();
    }

    // Record street timing for Street Analytics (Feature #9)
    if (street && PRO2.lastDeliveryTs) {
      const diffSec = Math.round((Date.now() - PRO2.lastDeliveryTs) / 1000);
      if (diffSec >= 5 && diffSec <= 600) {
        if (!PRO2.streetStats[street]) PRO2.streetStats[street] = { totalSec: 0, count: 0 };
        PRO2.streetStats[street].totalSec += diffSec;
        PRO2.streetStats[street].count += 1;
        saveStreetStats();
      }
    }
    PRO2.lastDeliveryTs = Date.now();
    updatePersonalBestBadge();
    checkDeadlineGuard();
  };

  window.openHouseHistoryModal = function (uid, title) {
    const hist = (PRO2.houseHistory[uid] || []).slice(0, 7);
    const houseIssues = (window.PRO ? PRO.issues : []).filter((i) => i.uid === uid).slice(0, 5);

    document.getElementById('houseHistTitle').textContent = `🕒 سجل البيت: ${title}`;
    const body = document.getElementById('houseHistBody');

    let html = '<div class="text-xs font-black mb-1.5">📅 آخر 7 أيام تسليم:</div>';
    if (hist.length === 0) {
      html += '<div class="text-xs p-2 rounded-xl border mb-3" style="background: var(--surface-2); border-color: var(--border); color: var(--muted);">لم يتم تسجيل تسليمات سابقة لهذا البيت بعد.</div>';
    } else {
      html += '<div class="space-y-1 mb-3">' + hist.map((h) => `
        <div class="px-2.5 py-1.5 rounded-xl border flex justify-between text-xs font-bold" style="background: var(--surface-2); border-color: var(--border);">
          <span class="font-latin">${h.date}</span>
          <span class="text-[#137333] font-latin">✓ ${h.time}</span>
        </div>
      `).join('') + '</div>';
    }

    html += '<div class="text-xs font-black mb-1.5">⚠️ مشاكل سابقة عند هذا البيت:</div>';
    if (houseIssues.length === 0) {
      html += '<div class="text-xs p-2 rounded-xl border" style="background: var(--surface-2); border-color: var(--border); color: var(--muted);">لا توجد مشاكل مسجلة ✅</div>';
    } else {
      html += '<div class="space-y-1">' + houseIssues.map((iss) => `
        <div class="p-2 rounded-xl border border-red-200 bg-red-50 text-red-900 text-xs">
          <div class="font-black">${iss.date} (${iss.time}) — ${iss.reason}</div>
          ${iss.note ? `<div class="text-[11px]">${iss.note}</div>` : ''}
        </div>
      `).join('') + '</div>';
    }

    body.innerHTML = html;
    const m = document.getElementById('houseHistModal');
    m.classList.remove('hidden');
    m.classList.add('flex');
  };

  // --------------------------------------------------------------------------
  // 7. MULTI-BEZIRK SWITCHER (VERTRETUNG SUPPORT)
  // --------------------------------------------------------------------------
  function persistCurrentBezirk() {
    if (!PRO2.bezirks[PRO2.activeBezirk]) return;
    PRO2.bezirks[PRO2.activeBezirk].stops = window.BASE_STOPS || [];
    PRO2.bezirks[PRO2.activeBezirk].doneMap = window.baseDone || {};
    PRO2.bezirks[PRO2.activeBezirk].letters = window.tempLetters || [];
    saveBezirks();
  }

  window.switchBezirk = function (code) {
    if (!PRO2.bezirks[code] || code === PRO2.activeBezirk) return;
    persistCurrentBezirk();
    PRO2.activeBezirk = code;
    localStorage.setItem(K2.ACTIVE_BEZIRK, code);

    const target = PRO2.bezirks[code];
    window.BASE_STOPS = target.stops || [];
    window.baseDone = target.doneMap || {};
    window.tempLetters = target.letters || [];

    localStorage.setItem('dueren_pro_custom_stops_v1', JSON.stringify(window.BASE_STOPS));
    localStorage.setItem(window.BASE_DONE_KEY, JSON.stringify(window.baseDone));
    localStorage.setItem(window.TEMP_LETTERS_KEY, JSON.stringify(window.tempLetters));

    if (typeof window.rebuildAllBaseMarkers === 'function') window.rebuildAllBaseMarkers();
    if (typeof window.rebuildMarkersAndUI === 'function') window.rebuildMarkersAndUI();
    updateBezirkBadgeUI();
    renderBezirksTab();
    showToast(`🏘️ تم التبديل إلى منطقة: ${code}`);
  };

  window.createNewBezirk = function () {
    const code = (document.getElementById('newBezirkCodeIn')?.value || '').trim().toUpperCase();
    const name = (document.getElementById('newBezirkNameIn')?.value || '').trim() || code;
    if (!code) {
      showToast('⚠️ أدخل كود المنطقة (مثلاً ZU01056).');
      return;
    }
    if (PRO2.bezirks[code]) {
      showToast('⚠️ هذه المنطقة موجودة بالفعل.');
      return;
    }
    persistCurrentBezirk();
    PRO2.bezirks[code] = { name, stops: [], doneMap: {}, letters: [] };
    saveBezirks();
    document.getElementById('newBezirkCodeIn').value = '';
    document.getElementById('newBezirkNameIn').value = '';
    switchBezirk(code);
    showToast(`✅ تم إنشاء منطقة ${code} — يمكنك الآن إضافة مشتركينها أو استيراد CSV!`);
  };

  window.deleteBezirk = function (code) {
    if (code === 'ZU01055') {
      showToast('⚠️ لا يمكن حذف المنطقة الأساسية ZU01055.');
      return;
    }
    if (!confirm(`هل تريد حذف منطقة ${code}؟`)) return;
    delete PRO2.bezirks[code];
    saveBezirks();
    if (PRO2.activeBezirk === code) switchBezirk('ZU01055');
    renderBezirksTab();
  };

  function updateBezirkBadgeUI() {
    const el = document.getElementById('activeBezirkPillText');
    if (el) el.textContent = PRO2.activeBezirk;
  }

  window.renderBezirksTab = function () {
    const el = document.getElementById('bezirksListEl');
    if (!el) return;
    persistCurrentBezirk();
    el.innerHTML = Object.entries(PRO2.bezirks).map(([code, b]) => {
      const isActive = code === PRO2.activeBezirk;
      return `
        <div class="p-2.5 rounded-xl border flex items-center justify-between gap-2 ${isActive ? 'border-[#137333] bg-emerald-50/40' : ''}" style="${isActive ? '' : 'background: var(--surface-2); border-color: var(--border);'}">
          <div class="min-w-0">
            <div class="text-xs font-black">${isActive ? '🟢 ' : ''}${code}</div>
            <div class="text-[11px] truncate" style="color: var(--muted);">${b.name} (${(b.stops || []).length} بيت)</div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            ${isActive ? '<span class="px-2 py-1 rounded-lg bg-[#137333] text-white text-[10px] font-black">نشط</span>' : `<button type="button" onclick="switchBezirk('${code}')" class="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-black">تبديل</button>`}
            ${code !== 'ZU01055' ? `<button type="button" onclick="deleteBezirk('${code}')" class="px-2 py-1 rounded-lg bg-red-100 text-red-700 text-[11px] font-black">🗑️</button>` : ''}
          </div>
        </div>
      `;
    }).join('');
  };

  // --------------------------------------------------------------------------
  // 8. SWIPE-TO-DELIVER CARDS + 5-SECOND UNDO TOAST
  // --------------------------------------------------------------------------
  let touchStartX = 0, touchStartY = 0, activeSwipeCard = null;

  window.attachSwipeHandlers = function () {
    const list = document.getElementById('cardsList');
    if (!list || list.dataset.swipeBound) return;
    list.dataset.swipeBound = '1';

    list.addEventListener('touchstart', (e) => {
      const card = e.target.closest('[data-swipe-uid]');
      if (!card) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      activeSwipeCard = card;
      card.style.transition = 'none';
    }, { passive: true });

    list.addEventListener('touchmove', (e) => {
      if (!activeSwipeCard) return;
      const dx = e.touches[0].clientX - touchStartX;
      const dy = e.touches[0].clientY - touchStartY;
      if (Math.abs(dy) > Math.abs(dx)) {
        activeSwipeCard.style.transform = '';
        activeSwipeCard = null;
        return;
      }
      if (Math.abs(dx) > 12) {
        const clamped = Math.max(-110, Math.min(110, dx));
        activeSwipeCard.style.transform = `translateX(${clamped}px)`;
        activeSwipeCard.style.backgroundColor = clamped > 60 ? 'rgba(30,142,62,0.18)' : '';
      }
    }, { passive: true });

    list.addEventListener('touchend', (e) => {
      if (!activeSwipeCard) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const card = activeSwipeCard;
      activeSwipeCard = null;
      card.style.transition = 'transform 0.2s ease';
      card.style.transform = '';
      card.style.backgroundColor = '';

      if (dx > 75) {
        const isLetter = card.dataset.swipeLetter === '1';
        const id = isLetter ? card.dataset.swipeUid : Number(card.dataset.swipeId);
        const label = card.dataset.swipeLabel || '';
        if (isLetter) toggleTempLetter(id);
        else toggleBaseStop(id);
        showUndoBar(isLetter, id, label);
      }
    }, { passive: true });
  };

  window.showUndoBar = function (isLetter, id, label) {
    const bar = document.getElementById('undoBar');
    const txt = document.getElementById('undoBarText');
    if (!bar || !txt) return;
    PRO2.undoState = { isLetter, id };
    txt.textContent = `✓ تم تحديث: ${label}`;
    bar.classList.remove('hidden');
    bar.classList.add('flex');
    if (PRO2.undoTimer) clearTimeout(PRO2.undoTimer);
    PRO2.undoTimer = setTimeout(() => {
      bar.classList.add('hidden');
      bar.classList.remove('flex');
      PRO2.undoState = null;
    }, 5000);
  };

  window.triggerUndoDelivery = function () {
    if (!PRO2.undoState) return;
    const { isLetter, id } = PRO2.undoState;
    PRO2.undoState = null;
    if (PRO2.undoTimer) clearTimeout(PRO2.undoTimer);
    document.getElementById('undoBar')?.classList.add('hidden');
    if (isLetter) toggleTempLetter(id);
    else toggleBaseStop(id);
    showToast('↩️ تم التراجع بنجاح!');
  };

  // --------------------------------------------------------------------------
  // 9. STREET & STAGE ANALYTICS (SLOWEST / FASTEST STREETS)
  // --------------------------------------------------------------------------
  window.renderStreetAnalyticsUI = function () {
    const el = document.getElementById('streetAnalyticsList');
    if (!el) return;
    const entries = Object.entries(PRO2.streetStats)
      .filter(([, v]) => v.count > 0)
      .map(([street, v]) => ({
        street,
        avgSec: Math.round(v.totalSec / v.count),
        count: v.count,
      }))
      .sort((a, b) => b.avgSec - a.avgSec);

    if (entries.length === 0) {
      el.innerHTML = '<div class="text-center py-4 text-xs font-bold" style="color: var(--muted);">تظهر إحصائيات سرعة الشوارع تلقائياً أثناء التوزيع 📊</div>';
      return;
    }

    const maxSec = Math.max(1, entries[0].avgSec);
    el.innerHTML = entries.map((e, i) => {
      const pct = Math.min(100, Math.round((e.avgSec / maxSec) * 100));
      const badge = i === 0 ? '🐢 الأبطأ' : i === entries.length - 1 ? '⚡ الأسرع' : '';
      return `
        <div class="p-2 rounded-xl border space-y-1 text-xs" style="background: var(--surface-2); border-color: var(--border);">
          <div class="flex justify-between font-bold">
            <span class="font-latin">${e.street} ${badge}</span>
            <span class="font-latin">${e.avgSec} ث/بيت (${e.count})</span>
          </div>
          <div class="w-full h-1.5 rounded-full bg-slate-300 overflow-hidden">
            <div class="h-full ${i === 0 ? 'bg-red-500' : 'bg-[#1a73e8]'}" style="width: ${pct}%;"></div>
          </div>
        </div>
      `;
    }).join('');
  };
})();
