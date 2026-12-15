/* ============================================================================
 * DÜREN DELIVERY PRO — FLAGSHIP 4-TAB BOTTOM NAVIGATION & CLEAN MAP CONTROLS
 * Keeps 100% of existing features & IDs intact while giving an uncluttered UI
 * ============================================================================ */
(function () {
  'use strict';

  const TAB_KEY = 'dueren_v4_mobile_tab_v1';
  let toolbarOpen = false;

  window.setMobileTab = function (tab) {
    const valid = tab === 'list' ? 'list' : 'map';
    document.body.classList.remove('mobile-tab-map', 'mobile-tab-list');
    document.body.classList.add(`mobile-tab-${valid}`);
    try { localStorage.setItem(TAB_KEY, valid); } catch (e) {}

    document.querySelectorAll('.pro-bnav-btn').forEach((b) => b.classList.remove('is-active'));
    const activeBtn = document.getElementById(valid === 'list' ? 'bnavList' : 'bnavMap');
    if (activeBtn) activeBtn.classList.add('is-active');

    if (valid === 'map' && window.map) {
      setTimeout(() => window.map.invalidateSize(), 120);
    }
  };

  window.toggleMapQuickToolbar = function () {
    toolbarOpen = !toolbarOpen;
    const tb = document.getElementById('topMapToolbar');
    const btn = document.getElementById('edgeMoreBtn');
    if (tb) tb.classList.toggle('toolbar-collapsed', !toolbarOpen);
    if (btn) btn.classList.toggle('is-active', toolbarOpen);
  };

  window.openScanHubModal = function () {
    const m = document.getElementById('scanHubModal');
    if (!m) return;
    m.classList.remove('hidden');
    m.classList.add('flex');
  };

  window.closeScanHubModal = function () {
    const m = document.getElementById('scanHubModal');
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
  };

  function initFlagshipNav() {
    const savedTab = localStorage.getItem(TAB_KEY) || 'map';
    setMobileTab(savedTab);

    // Keep map unobstructed by default on mobile; user can tap ⚡ to open full strip anytime
    const tb = document.getElementById('topMapToolbar');
    if (tb && window.innerWidth < 768) {
      tb.classList.add('toolbar-collapsed');
      toolbarOpen = false;
    }
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initFlagshipNav);
  } else {
    initFlagshipNav();
  }
})();
