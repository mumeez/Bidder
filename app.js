/* ════════════════════════════════════════════════════════════════
   Bidder — Application Controller
   ════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  const P = window.BidderPricing;
  const STORAGE_KEY = 'bidder-estimates';
  const LEGACY_STORAGE_KEY = 'eldritch-estimates';
  const SETTINGS_KEY = 'bidder-settings';
  const THEME_KEY = 'bidder-theme';

  const THEMES = [
    { id: 'eldritch', name: 'Eldritch', group: 'dark', bg: '#1D1F32', surface: '#262942', accent: '#37F499', sec: '#04D1F9' },
    { id: 'abyssal', name: 'Abyssal Diver', group: 'dark', bg: '#131D2B', surface: '#1D2B40', accent: '#22D3EE', sec: '#37F499' },
    { id: 'catppuccin-mocha', name: 'Catppuccin Mocha', group: 'dark', bg: '#1E1E2E', surface: '#2A2B3D', accent: '#CBA6F7', sec: '#89B4FA' },
    { id: 'rosepine', name: 'Rosé Pine', group: 'dark', bg: '#191724', surface: '#26233A', accent: '#EBBCBA', sec: '#9CCFD8' },
    { id: 'eink-night', name: 'E-Ink Night', group: 'dark', bg: '#1A1B19', surface: '#272824', accent: '#C8B99B', sec: '#A9B8A3' },
    { id: 'eink-paper', name: 'E-Ink Paper', group: 'light', bg: '#EDE9DF', surface: '#FAF8F3', accent: '#2D6A4F', sec: '#3A6B7C' },
    { id: 'rosepine-dawn', name: 'Rosé Pine Dawn', group: 'light', bg: '#F4ECE3', surface: '#FFFBF7', accent: '#9A4D63', sec: '#286983' },
    { id: 'abyssal-daylight', name: 'Abyssal Daylight', group: 'light', bg: '#EBF2F8', surface: '#FFFFFF', accent: '#0F766E', sec: '#0284C7' },
  ];

  const LEGACY_THEME_MAP = {
    default: 'eldritch',
    dracula: 'eldritch',
    gruvbox: 'eink-night',
    eink: 'eink-paper',
  };

  const ICON_PATHS = {
    craftsman: 'assets/icons/BidderIcon-Lookout-Craftsman.png',
    architect: 'assets/icons/BidderIcon-Lookout-Architect.png',
    foreman: 'assets/icons/BidderIcon-Lookout-Foreman.png',
    draftsman: 'assets/icons/BidderIcon-Lookout-Draftsman.png',
  };

  let appSettings = loadAppSettings();
  let state = P.createDefaultState(appSettings);
  let materialsData = [];
  let caCodesData = [];
  let editingItemId = null;
  let acActiveIndex = -1;
  let paletteActiveIndex = 0;
  let ambientCanvas = null;
  let lastSavedLabel = 'Unsaved draft';
  let storageUnreadable = false;
  let dirty = false;
  let draft;
  const removedItems = [];
  const uid = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
  const activeEstimates = () => getSavedEstimates().filter(x => !x.trashed);


  const calcState = {
    display: '0',
    prev: null,
    op: null,
    lastOp: null,
    lastOperand: null,
    resetNext: false,
  };

  const $ = (id) => document.getElementById(id);

  // ── Initialization ──

  document.addEventListener('DOMContentLoaded', async () => {
    if (typeof isTauri === 'function' && isTauri() && navigator.platform.toLowerCase().includes('mac')) {
      document.body.classList.add('is-tauri-macos');
    }

    initCanvas();
    applyTheme(loadSavedTheme(), false);
    applyAppIcon(appSettings.appIcon);
    await loadDatasets();
    bindEvents();
    const shared = { uid, getState: () => state, markDirty, showToast };
    window.BidderLibrary.init({ ...shared, applyTemplate, refresh() {
      syncInputsFromState();
      renderAll();
      markDirty();
      window.BidderWorkspace.select('estimate');
    }});
    window.BidderProposal.init({ ...shared, getSettings: () => appSettings,
      getSavedEstimates, revise, refresh: renderAll });
    window.BidderWorkspace.init();
    setupRecovery();
    syncInputsFromState();
    renderAll();
    updateAllCalcs();
  });

  function initCanvas() {
    const canvas = $('bg-canvas');
    if (canvas && window.AmbientCanvasEngine) {
      ambientCanvas = new window.AmbientCanvasEngine(canvas);
      ambientCanvas.setMode(appSettings.canvasMode || 'subtle');
    }
  }

  async function loadDatasets() {
    try {
      const [matRes, codeRes] = await Promise.all([
        fetch('data/materials.json'),
        fetch('data/ca-codes.json'),
      ]);
      if (matRes.ok) {
        const json = await matRes.json();
        if (Array.isArray(json.items)) {
          materialsData = json.items;
        } else if (Array.isArray(json)) {
          materialsData = json;
        } else if (json && typeof json === 'object') {
          materialsData = Object.entries(json).flatMap(([category, list]) =>
            Array.isArray(list) ? list.map((item) => Object.assign({ category }, item)) : []
          );
        }
      }
      if (codeRes.ok) {
        const json = await codeRes.json();
        const rawCodes = Array.isArray(json.codes) ? json.codes : Array.isArray(json) ? json : [];
        caCodesData = rawCodes.map((c) => ({
          code: c.code || '',
          section: c.section || '',
          title: c.title || '',
          summary: c.summary || c.description || '',
          keywords: Array.isArray(c.keywords) ? c.keywords : [],
        }));
      }
    } catch (err) {
      showToast('Offline datasets could not be loaded.');
    }
    populateCategorySelect();
  }

  function populateCategorySelect() {
    const sel = $('item-category');
    if (!sel) return;
    const cats = [...new Set(materialsData.map((m) => m.category).filter(Boolean))].sort();
    sel.innerHTML = '<option value="">All categories…</option>';
    for (const c of cats) {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      sel.appendChild(opt);
    }
  }

  // ── Settings & Theme Persistence ──

  function loadAppSettings() {
    try {
      const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return Object.assign({}, P.DEFAULT_APP_SETTINGS, raw);
    } catch {
      return Object.assign({}, P.DEFAULT_APP_SETTINGS);
    }
  }

  function saveAppSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(appSettings));
    } catch {
      showToast('Could not save settings (storage full).');
    }
  }

  function loadSavedTheme() {
    let saved;
    try { saved = localStorage.getItem(THEME_KEY) || localStorage.getItem('eldritch-theme'); }
    catch { return 'eldritch'; }
    const mapped = LEGACY_THEME_MAP[saved] || saved;
    return THEMES.some((t) => t.id === mapped) ? mapped : 'eldritch';
  }

  function applyTheme(themeId, animate = true) {
    const id = THEMES.some((t) => t.id === themeId) ? themeId : 'eldritch';
    document.documentElement.setAttribute('data-theme', id);
    try { localStorage.setItem(THEME_KEY, id); } catch { showToast('Theme unavailable after restart.'); }
    if (ambientCanvas) {
      if (animate) {
        ambientCanvas.setTheme(id);
      } else {
        ambientCanvas.theme = id;
        ambientCanvas.refreshColors();
        ambientCanvas.renderFrame();
      }
    }
    renderThemeSwatches();
  }

  function applyAppIcon(iconId) {
    const id = Object.hasOwn(ICON_PATHS, iconId) ? iconId : 'architect';
    appSettings.appIcon = id;
    const src = ICON_PATHS[id];
    const headerIcon = $('header-app-icon');
    const sidebarIcon = $('settings-sidebar-icon');
    const favicon = $('app-favicon');
    if (headerIcon) headerIcon.src = src;
    if (sidebarIcon) sidebarIcon.src = src;
    if (favicon) favicon.href = src;
    document.querySelectorAll('#icon-picker-grid .icon-option').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.iconId === id);
      btn.setAttribute('aria-pressed', String(btn.dataset.iconId === id));
    });
    const core = window.__TAURI__?.core;
    if (core?.invoke && /Mac/i.test(navigator.platform)) {
      core.invoke('set_dock_icon', {icon:id}).catch(() => {
        showToast('The toolbar changed, but macOS could not update the Dock icon.');
      });
    }
  }

  // ── Saved Estimates Storage (with legacy migration & Quota handling) ──

  function getSavedEstimates() {
    storageUnreadable = false;
    let currentRaw = null;
    try {
      currentRaw = localStorage.getItem(STORAGE_KEY);
    } catch {
      storageUnreadable = true;
      return [];
    }

    if (currentRaw !== null) {
      try {
        const parsed = JSON.parse(currentRaw);
        if (Array.isArray(parsed) && parsed.every(x => x && typeof x === 'object' && !Array.isArray(x))) return parsed;
        storageUnreadable = true;
      } catch {
        storageUnreadable = true;
      }
      showToast('Saved estimates storage is unreadable; automatic overwrite disabled.');
      return [];
    }

    try {
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyRaw !== null) {
        const parsed = JSON.parse(legacyRaw);
        if (Array.isArray(parsed) && parsed.every(x => x && typeof x === 'object' && !Array.isArray(x))) {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
          } catch {
            // Keep returning readable legacy records even if migration write hits quota
          }
          return parsed;
        }
        storageUnreadable = true;
      }
    } catch {
      storageUnreadable = true;
    }
    return [];
  }

  function persistSavedEstimates(list, replacesDraft = false) {
    if (storageUnreadable) {
      showToast('Saved estimates unavailable. Nothing was overwritten.');
      return false;
    }
    try {
      const json = JSON.stringify(list);
      const write = () => localStorage.setItem(STORAGE_KEY, json);
      try { write(); }
      catch (err) {
        if (!replacesDraft || !draft || err.name !== 'QuotaExceededError') throw err;
        draft.retrySave(write);
      }
      return true;
    } catch (err) {
      if (err && err.name === 'QuotaExceededError') {
        showToast('Storage full. Changes weren’t saved. Back up your estimates before freeing space.');
      } else {
        showToast('Failed to save to local storage.');
      }
      return false;
    }
  }

  // ── Event Binding (Zero inline onclicks) ──

  function bindEvents() {
    // Mode segmented control
    $('mode-btn-simple').addEventListener('click', () => setMode(false));
    $('mode-btn-advanced').addEventListener('click', () => setMode(true));

    // Top toolbar actions
    $('btn-new').addEventListener('click', newEstimate);
    $('btn-save').addEventListener('click', openSaveModal);
    $('btn-load').addEventListener('click', openLoadModal);
    $('btn-print-preview').addEventListener('click', openPrintPreview);
    $('btn-export').addEventListener('click', exportClientHTML);
    $('btn-export-obsidian').addEventListener('click', exportToObsidian);
    $('btn-settings').addEventListener('click', openSettingsModal);
    $('btn-command-palette').addEventListener('click', openCommandPalette);

    // Project inputs
    const bindField = (id, key, isNum = false) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('input', () => {
        state[key] = isNum ? P.clampNum(el.value, 0, 100000, 0) : el.value;
        if (key === 'projectName') {
          $('header-project-name').textContent = state.projectName.trim() || 'Untitled Estimate';
        }
        markDirty();
      });
    };
    bindField('project-name', 'projectName');
    bindField('customer-name', 'customerName');
    bindField('estimate-date', 'estimateDate');
    bindField('customer-email', 'customerEmail');
    bindField('customer-phone', 'customerPhone');
    bindField('customer-address', 'customerAddress');
    bindField('estimate-notes', 'notes');
    bindField('project-notes', 'projectNotes');
    bindField('crew-size', 'crewSize', true);
    bindField('project-duration', 'projectDuration', true);
    bindField('project-start', 'projectStart');
    bindField('crew-notes', 'crewNotes');

    $('project-status').addEventListener('change', (e) => {
      state.projectStatus = e.target.value;
      $('status-dot').setAttribute('data-status', state.projectStatus);
      markDirty();
    });

    // Item search autocomplete
    const itemSearch = $('item-search');
    itemSearch.addEventListener('input', () => renderAutocomplete(itemSearch.value));
    itemSearch.addEventListener('focus', () => {
      if (itemSearch.value.trim()) renderAutocomplete(itemSearch.value);
    });
    itemSearch.addEventListener('keydown', (e) => {
      const list = $('autocomplete-results');
      const items = list.querySelectorAll('.autocomplete-item');
      if (!list.classList.contains('open') || items.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        acActiveIndex = (acActiveIndex + 1) % items.length;
        updateAcActive(items);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        acActiveIndex = (acActiveIndex - 1 + items.length) % items.length;
        updateAcActive(items);
      } else if (e.key === 'Enter' && acActiveIndex >= 0) {
        e.preventDefault();
        selectAutocompleteItem(items[acActiveIndex]);
      } else if (e.key === 'Escape') {
        list.classList.remove('open');
      }
    });

    $('autocomplete-results').addEventListener('mousedown', (e) => {
      const itemEl = e.target.closest('.autocomplete-item');
      if (itemEl) {
        e.preventDefault();
        selectAutocompleteItem(itemEl);
      }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.autocomplete-wrapper')) {
        $('autocomplete-results').classList.remove('open');
      }
      if (!e.target.closest('.summary-add-wrap')) {
        $('fee-popover').hidden = true;
      }
    });

    // Add / Edit item
    $('btn-add-item').addEventListener('click', addOrSaveItem);
    $('btn-cancel-edit').addEventListener('click', cancelEditItem);

    $('group-items').addEventListener('change', renderItems);
    $('undo-item').addEventListener('click', () => {
      const removed = removedItems.pop();
      if (!removed) return;
      state.items.splice(removed.index, 0, removed.item);
      renderItems();
      renderSummary();
      markDirty();
    });
    $('items-tbody').addEventListener('input', event => {
      const input = event.target;
      const field = input.dataset.field;
      if (!input.validity.valid || !['qty','unitPrice'].includes(field)) return;
      const item = state.items.find(x => x.id === input.dataset.id);
      if (!item || item[field] === input.valueAsNumber) return;
      item[field] = input.valueAsNumber;
      const row = input.closest('tr');
      row.querySelector('.sell').textContent = P.formatCurrency(P.computeItemLine(item, state.pricing).total);
      const key = $('group-items').value;
      if (key !== 'none') {
        const groups = itemGroups(key);
        const label = groupLabel(item, key);
        $('items-tbody').querySelectorAll('.group-row strong').forEach(el => {
          if (el.dataset.label === label) el.textContent = groupTotal(groups.get(label));
        });
      }
      renderSummary();
      markDirty();
    });
    $('items-tbody').addEventListener('focusout', event => {
      const input = event.target;
      if (!input.matches('.line-field')) return;
      const item = state.items.find(x => x.id === input.dataset.id);
      if (!item) return;
      if (!input.validity.valid) showToast('Invalid amount. Restored the last valid value.');
      input.value = inlineValue(item, input.dataset.field);
    });

    // Delegated table actions
    $('items-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const id = btn.dataset.id;
      if (btn.dataset.action === 'duplicate-item') {
        const index = state.items.findIndex(x => x.id === id);
        if (index < 0) return;
        state.items.splice(index + 1, 0, {...state.items[index], id:uid()});
        renderItems();
        renderSummary();
        markDirty();
      }
      if (btn.dataset.action === 'edit-item') startEditItem(id);
      if (btn.dataset.action === 'delete-item') deleteItem(id);
    });

    // Attachments
    $('btn-add-attachment').addEventListener('click', async () => {
      if (typeof isTauri === 'function' && isTauri()) {
        try {
          const owner = state;
          const files = await tauriOpenAttachments();
          if (owner !== state) return;
          if (files && files.length) {
            files.forEach((f) => {
              const clean = P.sanitizeAttachment(f);
              if (clean) state.attachments.push(clean);
            });
            renderAttachments();
            markDirty();
          }
        } catch (err) {
          showToast(err.message || 'Could not read attachment.');
        }
      } else {
        $('attachment-input').click();
      }
    });

    $('attachment-input').addEventListener('change', (e) => {
      handleAttachmentFiles(e.target.files);
      e.target.value = '';
    });

    $('attachment-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="remove-attachment"]');
      if (!btn) return;
      state.attachments = state.attachments.filter((a) => a.id !== btn.dataset.id);
      renderAttachments();
      markDirty();
    });

    // Subcontractors, Equipment, Permits, Change Orders
    $('btn-add-sub').addEventListener('click', addSubcontractor);
    $('btn-add-equip').addEventListener('click', addEquipment);
    $('btn-add-permit').addEventListener('click', addPermit);
    $('btn-add-change').addEventListener('click', addChangeOrder);

    $('sub-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="delete-sub"]');
      if (!btn) return;
      state.subcontractors = state.subcontractors.filter((x) => x.id !== btn.dataset.id);
      renderSubs();
      renderSummary();
      markDirty();
    });

    $('equip-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="delete-equip"]');
      if (!btn) return;
      state.equipment = state.equipment.filter((x) => x.id !== btn.dataset.id);
      renderEquip();
      renderSummary();
      markDirty();
    });

    $('permit-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="delete-permit"]');
      if (!btn) return;
      state.permits = state.permits.filter((x) => x.id !== btn.dataset.id);
      renderPermits();
      renderSummary();
      markDirty();
    });

    $('change-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const id = btn.dataset.id;
      if (btn.dataset.action === 'toggle-change') {
        const c = state.changeOrders.find((x) => x.id === id);
        if (c) {
          const order = ['pending', 'approved', 'rejected'];
          c.status = order[(order.indexOf(c.status) + 1) % order.length];
          renderChangeOrders();
          renderSummary();
          markDirty();
        }
      } else if (btn.dataset.action === 'delete-change') {
        state.changeOrders = state.changeOrders.filter((x) => x.id !== id);
        renderChangeOrders();
        renderSummary();
        markDirty();
      }
    });

    // Section toggles
    const bindSectionToggle = (elId, secKey, bodyId) => {
      $(elId).addEventListener('change', (e) => {
        state.sections[secKey].enabled = e.target.checked;
        $(bodyId).style.opacity = e.target.checked ? '1' : '0.45';
        renderSummary();
        markDirty();
      });
    };
    bindSectionToggle('toggle-sec-subs', 'subcontractors', 'body-sec-subs');
    bindSectionToggle('toggle-sec-equip', 'equipment', 'body-sec-equip');
    bindSectionToggle('toggle-sec-permits', 'permits', 'body-sec-permits');
    bindSectionToggle('toggle-sec-changes', 'changeOrders', 'body-sec-changes');

    // CA Code Search
    $('code-search-input').addEventListener('input', (e) => renderCodeSearch(e.target.value));
    $('code-search-results').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="attach-code"]');
      if (!btn) return;
      attachCodeRef(btn.dataset.code, btn.dataset.section);
    });
    $('attached-codes-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="remove-code"]');
      if (!btn) return;
      state.codeRefs = state.codeRefs.filter((r) => `${r.code}:${r.section}` !== btn.dataset.key);
      renderAttachedCodes();
      markDirty();
    });

    // Estimate Summary Fee Toggles & Inputs
    $('btn-toggle-fee-menu').addEventListener('click', () => {
      const pop = $('fee-popover');
      pop.hidden = !pop.hidden;
      syncFeePopoverChecks();
    });

    $('fee-popover').addEventListener('change', (e) => {
      const key = e.target.dataset.feeToggle;
      if (!key || !state.pricing[key]) return;
      state.pricing[key].enabled = e.target.checked;
      syncPricingInputs();
      renderItems();
      renderSummary();
      markDirty();
    });

    $('btn-add-custom-fee').addEventListener('click', () => {
      $('fee-popover').hidden = true;
      openCustomFeeModal();
    });

    const bindPricingToggle = (toggleId, key, extraCb) => {
      $(toggleId).addEventListener('change', (e) => {
        state.pricing[key].enabled = e.target.checked;
        syncPricingInputs();
        if (extraCb) extraCb();
        renderSummary();
        markDirty();
      });
    };

    bindPricingToggle('toggle-markup', 'markup', renderItems);
    bindPricingToggle('toggle-waste', 'waste', renderItems);
    bindPricingToggle('toggle-labor', 'labor');
    bindPricingToggle('toggle-overhead', 'overhead');
    bindPricingToggle('toggle-profit', 'profit');
    bindPricingToggle('toggle-discount', 'discount');
    bindPricingToggle('toggle-tax', 'tax');

    $('markup-percent').addEventListener('input', (e) => {
      state.pricing.markup.rate = P.clampNum(e.target.value, 0, 500, 0);
      renderItems();
      renderSummary();
      markDirty();
    });
    $('waste-percent').addEventListener('input', (e) => {
      state.pricing.waste.rate = P.clampNum(e.target.value, 0, 100, 0);
      renderItems();
      renderSummary();
      markDirty();
    });
    $('toggle-per-item-override').addEventListener('change', (e) => {
      state.pricing.markup.perItemOverride = e.target.checked;
      state.pricing.waste.perItemOverride = e.target.checked;
      renderItems();
      renderSummary();
      markDirty();
    });
    $('labor-hours').addEventListener('input', (e) => {
      state.pricing.labor.hours = P.clampNum(e.target.value, 0, 100000, 0);
      renderSummary();
      markDirty();
    });
    $('hourly-rate-slider').addEventListener('input', (e) => {
      state.pricing.labor.rate = P.clampNum(e.target.value, 15, 250, 75);
      $('hourly-rate-display').textContent = `$${state.pricing.labor.rate}/hr`;
      renderSummary();
      markDirty();
    });
    $('overhead-percent').addEventListener('input', (e) => {
      state.pricing.overhead.rate = P.clampNum(e.target.value, 0, 200, 0);
      renderSummary();
      markDirty();
    });
    $('profit-percent').addEventListener('input', (e) => {
      state.pricing.profit.rate = P.clampNum(e.target.value, 0, 99.9, 0);
      renderSummary();
      markDirty();
    });
    $('btn-profit-mode').addEventListener('click', () => {
      state.pricing.profit.calcMode = state.pricing.profit.calcMode === 'margin' ? 'markup' : 'margin';
      syncPricingInputs();
      renderSummary();
      markDirty();
    });
    $('discount-value').addEventListener('input', (e) => {
      state.pricing.discount.value = P.clampNum(e.target.value, 0, 10000000, 0);
      renderSummary();
      markDirty();
    });
    $('btn-discount-type').addEventListener('click', () => {
      state.pricing.discount.type = state.pricing.discount.type === 'fixed' ? 'percent' : 'fixed';
      syncPricingInputs();
      renderSummary();
      markDirty();
    });
    $('tax-percent').addEventListener('input', (e) => {
      state.pricing.tax.rate = P.clampNum(e.target.value, 0, 30, 0);
      renderSummary();
      markDirty();
    });
    $('tax-applies-to').addEventListener('change', (e) => {
      state.pricing.tax.appliesTo = e.target.value;
      renderSummary();
      markDirty();
    });

    // Custom fees delegated events
    $('custom-fees-list').addEventListener('change', (e) => {
      const id = e.target.dataset.id;
      const fee = state.customFees.find((f) => f.id === id);
      if (!fee) return;
      if (e.target.dataset.role === 'toggle') fee.enabled = e.target.checked;
      if (e.target.dataset.role === 'value') fee.value = P.clampNum(e.target.value, 0, 10000000, 0);
      renderCustomFees();
      renderSummary();
      markDirty();
    });
    $('custom-fees-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="delete-custom-fee"]');
      if (!btn) return;
      state.customFees = state.customFees.filter((f) => f.id !== btn.dataset.id);
      renderCustomFees();
      renderSummary();
      markDirty();
    });

    // Custom Fee Modal
    $('cf-type').addEventListener('change', (e) => {
      $('cf-applies-wrap').style.display = e.target.value === 'percent' ? 'block' : 'none';
    });
    $('btn-save-custom-fee').addEventListener('click', () => {
      const label = $('cf-label').value.trim();
      const type = $('cf-type').value;
      const value = P.clampNum($('cf-value').value, 0, 10000000, 0);
      const appliesTo = $('cf-applies').value;
      if (!label) {
        showToast('Enter a fee name.');
        return;
      }
      state.customFees.push({
        id: `cf-${Date.now().toString(36)}`,
        label,
        enabled: true,
        type,
        value,
        appliesTo,
      });
      closeModal();
      renderCustomFees();
      renderSummary();
      markDirty();
    });

    // Calculators
    document.querySelectorAll('.calc-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchCalcTab(tab.dataset.calc));
    });

    document.querySelectorAll('[data-calc-add]').forEach((btn) => {
      btn.addEventListener('click', () => addCalcResultToEstimate(btn.dataset.calcAdd));
    });

    const calcInputs = [
      'calc-dw-width', 'calc-dw-length', 'calc-dw-height', 'calc-dw-sheet', 'calc-dw-waste', 'calc-dw-doors', 'calc-dw-ceiling',
      'calc-con-length', 'calc-con-width', 'calc-con-depth',
      'calc-lum-length', 'calc-lum-spacing', 'calc-lum-walls',
      'calc-pt-width', 'calc-pt-length', 'calc-pt-height', 'calc-pt-windows', 'calc-pt-doors', 'calc-pt-coats', 'calc-pt-ceiling',
      'calc-fl-width', 'calc-fl-length', 'calc-fl-waste', 'calc-fl-price', 'calc-fl-name',
    ];
    calcInputs.forEach((id) => {
      const el = $(id);
      if (el) {
        el.addEventListener('input', updateAllCalcs);
        el.addEventListener('change', updateAllCalcs);
      }
    });

    document.querySelector('.basic-calc-buttons').addEventListener('click', (e) => {
      const btn = e.target.closest('.calc-btn');
      if (btn) handleBasicCalcAction(btn.dataset.action);
    });

    $('calc-basic').addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      const keyMap = {
        '0': '0', '1': '1', '2': '2', '3': '3', '4': '4',
        '5': '5', '6': '6', '7': '7', '8': '8', '9': '9',
        '.': 'decimal', '+': 'add', '-': 'subtract', '*': 'multiply', '/': 'divide',
        '%': 'percent', 'Enter': 'equals', '=': 'equals', 'Backspace': 'backspace', 'Escape': 'ac',
      };
      if (keyMap[e.key]) {
        e.preventDefault();
        handleBasicCalcAction(keyMap[e.key]);
      }
    });

    // Modals close
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', closeModal);
    });
    $('modal-overlay').addEventListener('click', (e) => {
      if (e.target === $('modal-overlay')) closeModal();
    });

    // Save / Load / Backup
    $('modal-save-confirm').addEventListener('click', () => saveCurrentEstimate(false));
    $('modal-save-as-new').addEventListener('click', () => saveCurrentEstimate(true));
    $('btn-export-saves').addEventListener('click', exportSavesToFile);
    $('btn-import-saves').addEventListener('click', triggerImportBackup);
    $('file-input-saves').addEventListener('change', handleBackupFileInput);

    $('saved-estimates').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="delete-save"]');
      if (btn) setTrashed(btn.dataset.id, true);
    });

    $('load-estimates').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      if (btn.dataset.action === 'restore-save') setTrashed(btn.dataset.id, false);
      if (btn.dataset.action === 'load-save') loadEstimateById(btn.dataset.id);
      if (btn.dataset.action === 'delete-save') setTrashed(btn.dataset.id, true);
    });

    // Print Preview
    $('preview-audience').addEventListener('change', refreshPrintPreviewFrame);
    $('btn-preview-export').addEventListener('click', () => exportClientHTML($('preview-audience').value === 'internal'));
    $('btn-preview-print').addEventListener('click', () => {
      const frame = $('preview-iframe');
      if (!frame || !frame.contentWindow) return;
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch (err) {
        showToast('Print failed: ' + (err.message || 'Unable to access preview frame.'));
      }
    });

    // Settings Modal
    document.querySelectorAll('.settings-nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.settings-nav-item').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.settings-pane').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        $(`settings-pane-${btn.dataset.settingsTab}`).classList.add('active');
      });
    });

    $('btn-settings-done').addEventListener('click', closeModal);
    $('btn-settings-backup').addEventListener('click', exportSavesToFile);
    $('btn-settings-restore').addEventListener('click', triggerImportBackup);

    const bindSetting = (id, key, isBool = false, isNum = false) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener(isBool ? 'change' : 'input', () => {
        appSettings[key] = isBool ? el.checked : isNum ? P.clampNum(el.value, 0, 1000, 0) : el.value;
        saveAppSettings();
      });
    };
    bindSetting('set-default-rate', 'defaultHourlyRate', false, true);
    bindSetting('set-default-markup', 'defaultMarkupRate', false, true);
    bindSetting('set-default-waste', 'defaultWasteRate', false, true);
    bindSetting('set-default-tax', 'defaultTaxRate', false, true);
    bindSetting('set-default-profit', 'defaultProfitRate', false, true);
    bindSetting('set-company-name', 'companyName');
    bindSetting('set-company-phone', 'companyPhone');
    bindSetting('set-company-email', 'companyEmail');

    $('set-canvas-mode').addEventListener('change', (e) => {
      appSettings.canvasMode = e.target.value;
      saveAppSettings();
      if (ambientCanvas) ambientCanvas.setMode(appSettings.canvasMode);
    });

    $('icon-picker-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('.icon-option');
      if (!btn) return;
      applyAppIcon(btn.dataset.iconId);
      saveAppSettings();
    });

    // Command Palette
    $('palette-input').addEventListener('input', () => {
      paletteActiveIndex = 0;
      renderPaletteResults($('palette-input').value);
    });
    $('palette-input').addEventListener('keydown', (e) => {
      const rows = $('palette-results').querySelectorAll('.palette-item');
      if (e.key === 'ArrowDown' && rows.length) {
        e.preventDefault();
        paletteActiveIndex = (paletteActiveIndex + 1) % rows.length;
        rows.forEach((r, i) => r.classList.toggle('active', i === paletteActiveIndex));
      } else if (e.key === 'ArrowUp' && rows.length) {
        e.preventDefault();
        paletteActiveIndex = (paletteActiveIndex - 1 + rows.length) % rows.length;
        rows.forEach((r, i) => r.classList.toggle('active', i === paletteActiveIndex));
      } else if (e.key === 'Enter' && rows[paletteActiveIndex]) {
        e.preventDefault();
        rows[paletteActiveIndex].click();
      }
    });
    $('palette-results').addEventListener('click', (e) => {
      const row = e.target.closest('.palette-item');
      if (row && typeof row._run === 'function') row._run();
    });

    // Global Keyboard Shortcuts
    document.addEventListener('keydown', (e) => {
      if ($('draft-dialog').open) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCommandPalette();
      } else if (mod && e.key === ',') {
        e.preventDefault();
        openSettingsModal();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        openSaveModal();
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        newEstimate();
      } else if (mod && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        openPrintPreview();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        exportClientHTML();
      } else if (e.key === 'Escape' && !$('modal-overlay').classList.contains('modal-hidden')) {
        closeModal();
      }
    });
  }

  // ── Mode & State Sync ──

  function setMode(isAdvanced) {
    state.advancedMode = Boolean(isAdvanced);
    document.body.classList.toggle('mode-advanced', state.advancedMode);
    $('mode-btn-simple').classList.toggle('active', !state.advancedMode);
    $('mode-btn-advanced').classList.toggle('active', state.advancedMode);
    $('items-table').classList.toggle('hide-markup-col', !state.advancedMode);
    $('sb-mode').textContent = state.advancedMode ? 'Advanced' : 'Simple';
    syncPricingInputs();
    renderSummary();
  }

  function syncInputsFromState() {
    $('project-name').value = state.projectName;
    $('header-project-name').textContent = state.projectName.trim() || 'Untitled Estimate';
    $('customer-name').value = state.customerName;
    $('estimate-date').value = state.estimateDate;
    $('customer-email').value = state.customerEmail;
    $('customer-phone').value = state.customerPhone;
    $('customer-address').value = state.customerAddress;
    $('estimate-notes').value = state.notes;
    $('project-notes').value = state.projectNotes;
    $('project-status').value = state.projectStatus;
    $('status-dot').setAttribute('data-status', state.projectStatus);
    $('crew-size').value = state.crewSize;
    $('project-duration').value = state.projectDuration;
    $('project-start').value = state.projectStart;
    $('crew-notes').value = state.crewNotes;

    $('toggle-sec-subs').checked = state.sections.subcontractors.enabled;
    $('toggle-sec-equip').checked = state.sections.equipment.enabled;
    $('toggle-sec-permits').checked = state.sections.permits.enabled;
    $('toggle-sec-changes').checked = state.sections.changeOrders.enabled;

    window.BidderProposal.sync();
    setMode(state.advancedMode);
    syncPricingInputs();
  }

  function syncPricingInputs() {
    const p = state.pricing;
    $('toggle-markup').checked = p.markup.enabled;
    $('markup-percent').value = p.markup.rate;
    $('markup-percent').disabled = !p.markup.enabled;
    $('row-markup').classList.toggle('is-disabled', !p.markup.enabled);

    $('toggle-waste').checked = p.waste.enabled;
    $('waste-percent').value = p.waste.rate;
    $('waste-percent').disabled = !p.waste.enabled;
    $('row-waste').classList.toggle('is-disabled', !p.waste.enabled);

    $('toggle-per-item-override').checked = p.markup.perItemOverride;

    $('toggle-labor').checked = p.labor.enabled;
    $('labor-hours').value = p.labor.hours;
    $('labor-hours').disabled = !p.labor.enabled;
    $('hourly-rate-slider').value = p.labor.rate;
    $('hourly-rate-slider').disabled = !p.labor.enabled;
    $('hourly-rate-display').textContent = `$${p.labor.rate}/hr`;
    $('row-labor').classList.toggle('is-disabled', !p.labor.enabled);

    $('toggle-overhead').checked = p.overhead.enabled;
    $('overhead-percent').value = p.overhead.rate;
    $('overhead-percent').disabled = !p.overhead.enabled;
    $('row-overhead').classList.toggle('is-disabled', !p.overhead.enabled);

    $('toggle-profit').checked = p.profit.enabled;
    $('profit-percent').value = p.profit.rate;
    $('profit-percent').disabled = !p.profit.enabled;
    $('btn-profit-mode').textContent = p.profit.calcMode === 'margin' ? 'Margin' : 'Markup';
    $('row-profit').classList.toggle('is-disabled', !p.profit.enabled);

    $('toggle-discount').checked = p.discount.enabled;
    $('discount-value').value = p.discount.value;
    $('discount-value').disabled = !p.discount.enabled;
    $('btn-discount-type').textContent = p.discount.type === 'fixed' ? '$' : '%';
    $('row-discount').classList.toggle('is-disabled', !p.discount.enabled);

    $('toggle-tax').checked = p.tax.enabled;
    $('tax-percent').value = p.tax.rate;
    $('tax-percent').disabled = !p.tax.enabled;
    $('tax-applies-to').value = p.tax.appliesTo;
    $('tax-applies-to').disabled = !p.tax.enabled;
    $('row-tax').classList.toggle('is-disabled', !p.tax.enabled);

    // Visibility in Simple Mode: show enabled adjustments so nothing is ever hidden from Grand Total
    $('row-waste').style.display = state.advancedMode || p.waste.enabled ? 'grid' : 'none';
    $('row-overhead').style.display = state.advancedMode || p.overhead.enabled ? 'grid' : 'none';
    $('row-profit').style.display = state.advancedMode || p.profit.enabled ? 'grid' : 'none';
    $('section-overhead-profit').style.display =
      state.advancedMode || p.overhead.enabled || p.profit.enabled ? 'flex' : 'none';
  }

  function syncFeePopoverChecks() {
    document.querySelectorAll('#fee-popover [data-fee-toggle]').forEach((cb) => {
      const key = cb.dataset.feeToggle;
      cb.checked = Boolean(state.pricing[key]?.enabled);
    });
  }

  // ── Autocomplete & Line Items ──

  function renderAutocomplete(query) {
    const list = $('autocomplete-results');
    const q = query.trim().toLowerCase();
    const cat = $('item-category').value;

    let matches = materialsData.filter((m) => {
      if (cat && m.category !== cat) return false;
      if (!q) return true;
      return (m.name || '').toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q);
    });

    matches = matches.slice(0, 18);
    acActiveIndex = -1;

    if (!matches.length) {
      list.classList.remove('open');
      list.innerHTML = '';
      return;
    }

    list.innerHTML = matches
      .map(
        (m, idx) => `
      <div class="autocomplete-item" data-idx="${idx}" data-name="${P.escapeAttr(m.name)}" data-cat="${P.escapeAttr(m.category)}" data-price="${Number(m.price || 0)}" data-unit="${P.escapeAttr(m.unit || 'ea')}">
        <span>${P.escapeHtml(m.name)} <small style="color:var(--text-muted)">(${P.escapeHtml(m.category)})</small></span>
        <span class="ac-price">${P.formatCurrency(m.price)} / ${P.escapeHtml(m.unit || 'ea')}</span>
      </div>`
      )
      .join('');
    list.classList.add('open');
  }

  function updateAcActive(items) {
    items.forEach((el, i) => el.classList.toggle('active', i === acActiveIndex));
    if (items[acActiveIndex]) items[acActiveIndex].scrollIntoView({ block: 'nearest' });
  }

  function selectAutocompleteItem(el) {
    $('item-search').value = el.dataset.name;
    $('item-category').value = el.dataset.cat;
    $('item-unit-price').value = Number(el.dataset.price || 0).toFixed(2);
    $('item-unit').value = el.dataset.unit || 'ea';
    $('autocomplete-results').classList.remove('open');
    $('item-qty').focus();
  }

  function addOrSaveItem() {
    const name = $('item-search').value.trim();
    const qty = Number($('item-qty').value);
    const unitPrice = Number($('item-unit-price').value);
    const unit = $('item-unit').value.trim() || 'ea';
    const category = $('item-category').value || 'General';
    const laborCategory = $('item-category-labor').value || 'general';
    const rawMarkup = $('item-markup').value.trim();
    const rawWaste = $('item-waste').value.trim();

    if (!name) {
      showToast('Enter a material or item name.');
      return;
    }
    if (!$('item-qty').value || !$('item-unit-price').value || !Number.isFinite(qty) || qty < 0 ||
        qty > 1000000 || !Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 10000000) {
      showToast('Enter quantity from 0 to 1,000,000 and cost from $0 to $10,000,000.');
      return;
    }

    const itemObj = {
      id: editingItemId || `it-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      category,
      room: $('item-room').value.trim(),
      name,
      qty,
      unitPrice,
      unit,
      laborCategory,
      markup: rawMarkup !== '' ? P.clampNum(rawMarkup, 0, 500, 10) : null,
      waste: rawWaste !== '' ? P.clampNum(rawWaste, 0, 100, 10) : null,
      includesWaste: false,
    };

    if (editingItemId) {
      const idx = state.items.findIndex((i) => i.id === editingItemId);
      if (idx >= 0) {
        itemObj.includesWaste = state.items[idx].includesWaste;
        state.items[idx] = itemObj;
      }
      cancelEditItem();
    } else {
      state.items.push(itemObj);
      resetItemForm();
    }

    renderItems();
    renderSummary();
    markDirty();
  }

  function startEditItem(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    editingItemId = id;
    renderItems();
    $('item-room').value = item.room || '';
    if (![...$('item-category').options].some(option => option.value === item.category)) {
      $('item-category').add(new Option(item.category, item.category));
    }
    $('item-category').value = item.category;
    $('item-search').value = item.name;
    $('item-qty').value = item.qty;
    $('item-unit-price').value = String(item.unitPrice);
    $('item-unit').value = item.unit;
    $('item-category-labor').value = item.laborCategory || 'general';
    $('item-markup').value = item.markup ?? '';
    $('item-waste').value = item.waste !== null ? item.waste : '';
    $('btn-add-item').textContent = 'Save';
    $('btn-cancel-edit').style.display = 'inline-flex';
    $('item-search').focus();
  }

  function cancelEditItem() {
    editingItemId = null;
    renderItems();
    $('btn-add-item').textContent = '+ Add';
    $('btn-cancel-edit').style.display = 'none';
    resetItemForm();
  }

  function resetItemForm() {
    $('item-search').value = '';
    $('item-room').value = '';
    $('item-qty').value = '1';
    $('item-unit-price').value = '0.00';
    $('item-unit').value = 'ea';
    $('item-markup').value = '';
    $('item-waste').value = '';
  }

  function deleteItem(id) {
    if (editingItemId === id) cancelEditItem();
    const index = state.items.findIndex(i => i.id === id);
    if (index < 0) return;
    removedItems.push({index, item:state.items.splice(index, 1)[0]});
    renderItems();
    renderSummary();
    markDirty();
  }

  // ── Renderers ──

  function renderAll() {
    renderItems();
    renderAttachments();
    renderSubs();
    renderEquip();
    renderPermits();
    renderChangeOrders();
    renderCustomFees();
    renderAttachedCodes();
    renderSummary();
  }

  function groupLabel(item, key) {
    if (key === 'room') return item.room || 'No room assigned';
    if (key === 'trade') return item.laborCategory || 'general';
    return key === 'category' ? item.category : '';
  }

  function itemGroups(key) {
    const groups = new Map();
    for (const item of state.items) {
      const name = groupLabel(item, key);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(item);
    }
    return groups;
  }

  function groupTotal(items) {
    return P.formatCurrency(items.reduce((sum, x) => sum + P.computeItemLine(x, state.pricing).total, 0));
  }

  function inlineValue(item, field) {
    const value = item[field];
    if (field === 'unitPrice' && Number(value.toFixed(2)) === value) return value.toFixed(2);
    return value;
  }

  function lineField(item, field, label, max) {
    const value = inlineValue(item, field);
    return `<input type="number" class="line-field" required min="0" max="${max}" step="any"
      aria-label="${label} for ${P.escapeAttr(item.name)}" data-id="${P.escapeAttr(item.id)}"
      data-field="${field}" value="${value}" ${editingItemId === item.id ? 'disabled' : ''}>`;
  }

  function renderItems() {
    $('undo-item').disabled = !removedItems.length;
    const tbody = $('items-tbody');
    const empty = $('table-empty');
    $('items-count-badge').textContent = `${state.items.length} ${state.items.length === 1 ? 'item' : 'items'}`;

    if (!state.items.length) {
      tbody.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';

    const key = $('group-items').value;
    tbody.innerHTML = [...itemGroups(key)].map(([name, items]) => {
      const header = key === 'none' ? '' : `<tr class="group-row"><td colspan="8">
        ${P.escapeHtml(name)} <strong data-label="${P.escapeAttr(name)}">${groupTotal(items)}</strong></td></tr>`;
      return header + items.map(item => {
        const line = P.computeItemLine(item, state.pricing);
        return `
        <tr>
          <td>${P.escapeHtml(item.category)}</td>
          <td>${P.escapeHtml(item.name)}${item.includesWaste ? ' <small style="color:var(--text-muted)">(incl. waste)</small>' : ''}</td>
          <td class="num-cell">${lineField(item, 'qty', 'Quantity', 1000000)}</td>
          <td>${P.escapeHtml(item.unit)}</td>
          <td class="num-cell">${lineField(item, 'unitPrice', 'Unit cost', 10000000)}</td>
          <td class="td-markup num-cell">${line.markupRate}%</td>
          <td class="num-cell"><strong class="sell">${P.formatCurrency(line.total)}</strong></td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn btn-sm" data-action="edit-item" data-id="${P.escapeAttr(item.id)}">Edit</button>
              <button type="button" class="btn btn-sm" data-action="duplicate-item" data-id="${P.escapeAttr(item.id)}" title="Duplicate" aria-label="Duplicate ${P.escapeAttr(item.name)}">
                <svg viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="2"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M5 16H3V3H16V5"/></svg></button>
              <button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-item" data-id="${P.escapeAttr(item.id)}" title="Remove" aria-label="Remove ${P.escapeAttr(item.name)}">
                <svg viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="2"><path d="M3 6H21M9 6V3H15V6M6 6L7 21H17L18 6M10 10V17M14 10V17"/></svg></button>
            </div>
          </td>
        </tr>`;
      }).join('');
    }).join('');
  }

  function renderAttachments() {
    const grid = $('attachment-grid');
    if (!state.attachments.length) {
      grid.innerHTML = '<div class="attachment-empty">No attachments yet</div>';
      return;
    }
    grid.innerHTML = state.attachments
      .map((a) => {
        const isImg = P.isSafeImageDataUri(a.data);
        return `
        <div class="attachment-thumb">
          ${
            isImg
              ? `<img src="${P.escapeAttr(a.data)}" alt="${P.escapeAttr(a.name)}" />`
              : `<div class="attachment-file-badge">${P.escapeHtml((a.name.split('.').pop() || 'FILE').toUpperCase())}</div>`
          }
          <span class="attachment-name" title="${P.escapeAttr(a.name)}">${P.escapeHtml(a.name)}</span>
          <button type="button" class="attachment-remove" data-action="remove-attachment" data-id="${P.escapeAttr(a.id)}" title="Remove">&times;</button>
        </div>`;
      })
      .join('');
  }

  function handleAttachmentFiles(fileList) {
    const owner = state;
    for (const file of fileList || []) {
      if (file.size > 4 * 1024 * 1024) {
        showToast(`${file.name} exceeds 4 MB browser storage limit.`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (owner !== state) return;
        const clean = P.sanitizeAttachment({
          id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          type: file.type,
          data: reader.result,
          size: file.size,
        });
        if (!clean) {
          showToast(`Unsupported or unsafe file format: ${file.name}`);
          return;
        }
        state.attachments.push(clean);
        renderAttachments();
        markDirty();
      };
      reader.readAsDataURL(file);
    }
  }

  function addSubcontractor() {
    const name = $('sub-name').value.trim();
    const cost = P.clampNum($('sub-cost').value, 0, 10000000, 0);
    const license = $('sub-license').value.trim();
    if (!name) return;
    state.subcontractors.push({ id: `sub-${Date.now().toString(36)}`, name, cost, license });
    $('sub-name').value = '';
    $('sub-cost').value = '0';
    $('sub-license').value = '';
    renderSubs();
    renderSummary();
    markDirty();
  }

  function renderSubs() {
    $('sub-tbody').innerHTML = state.subcontractors
      .map(
        (s) => `<tr>
        <td>${P.escapeHtml(s.name)}</td>
        <td class="num-cell">${P.formatCurrency(s.cost)}</td>
        <td>${P.escapeHtml(s.license || '—')}</td>
        <td class="row-actions"><button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-sub" data-id="${P.escapeAttr(s.id)}">&times;</button></td>
      </tr>`
      )
      .join('');
  }

  function addEquipment() {
    const name = $('equip-name').value.trim();
    const cost = P.clampNum($('equip-cost').value, 0, 10000000, 0);
    if (!name) return;
    state.equipment.push({ id: `eq-${Date.now().toString(36)}`, name, cost });
    $('equip-name').value = '';
    $('equip-cost').value = '0';
    renderEquip();
    renderSummary();
    markDirty();
  }

  function renderEquip() {
    $('equip-tbody').innerHTML = state.equipment
      .map(
        (e) => `<tr>
        <td>${P.escapeHtml(e.name)}</td>
        <td class="num-cell">${P.formatCurrency(e.cost)}</td>
        <td class="row-actions"><button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-equip" data-id="${P.escapeAttr(e.id)}">&times;</button></td>
      </tr>`
      )
      .join('');
  }

  function addPermit() {
    const name = $('permit-name').value.trim();
    const cost = P.clampNum($('permit-cost').value, 0, 10000000, 0);
    if (!name) return;
    state.permits.push({ id: `pm-${Date.now().toString(36)}`, name, cost });
    $('permit-name').value = '';
    $('permit-cost').value = '0';
    renderPermits();
    renderSummary();
    markDirty();
  }

  function renderPermits() {
    $('permit-tbody').innerHTML = state.permits
      .map(
        (p) => `<tr>
        <td>${P.escapeHtml(p.name)}</td>
        <td class="num-cell">${P.formatCurrency(p.cost)}</td>
        <td class="row-actions"><button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-permit" data-id="${P.escapeAttr(p.id)}">&times;</button></td>
      </tr>`
      )
      .join('');
  }

  function addChangeOrder() {
    const desc = $('change-desc').value.trim();
    const amount = P.clampNum($('change-amount').value, 0, 10000000, 0);
    if (!desc) return;
    state.changeOrders.push({
      id: `co-${Date.now().toString(36)}`,
      desc,
      amount,
      status: 'pending',
      date: P.getLocalDateISO(),
    });
    $('change-desc').value = '';
    $('change-amount').value = '0';
    renderChangeOrders();
    renderSummary();
    markDirty();
  }

  function renderChangeOrders() {
    $('change-tbody').innerHTML = state.changeOrders
      .map(
        (c) => `<tr>
        <td>${P.escapeHtml(c.desc)}</td>
        <td class="num-cell">${P.formatCurrency(c.amount)}</td>
        <td><button type="button" class="status-badge-btn" data-action="toggle-change" data-id="${P.escapeAttr(c.id)}" data-status="${P.escapeAttr(c.status)}">${P.escapeHtml(c.status)}</button></td>
        <td class="row-actions"><button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-change" data-id="${P.escapeAttr(c.id)}">&times;</button></td>
      </tr>`
      )
      .join('');
  }

  function renderCustomFees() {
    const section = $('section-custom-fees');
    const list = $('custom-fees-list');
    if (!state.customFees.length) {
      section.hidden = true;
      list.innerHTML = '';
      return;
    }
    section.hidden = false;
    const calc = P.computeEstimate(state);
    list.innerHTML = calc.customFeesBreakdown
      .map(
        (f) => `
      <div class="custom-fee-item ${f.enabled ? '' : 'is-disabled'}">
        <label class="switch switch-sm">
          <input type="checkbox" data-role="toggle" data-id="${P.escapeAttr(f.id)}" ${f.enabled ? 'checked' : ''} />
          <span class="slider"></span>
        </label>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${P.escapeAttr(f.label)}">${P.escapeHtml(f.label)}</span>
        <input type="number" class="summary-input" data-role="value" data-id="${P.escapeAttr(f.id)}" value="${f.value}" min="0" step="0.5" ${f.enabled ? '' : 'disabled'} />
        <span class="summary-value">${P.formatCurrency(f.amount)}</span>
        <button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-custom-fee" data-id="${P.escapeAttr(f.id)}">&times;</button>
      </div>`
      )
      .join('');
  }

  function renderSummary() {
    const c = P.computeEstimate(state);

    $('sum-materials').textContent = P.formatCurrency(c.materialsSubtotal);
    $('sum-markup').textContent = P.formatCurrency(c.markupAmount);
    $('sum-waste').textContent = P.formatCurrency(c.wasteAmount);
    $('sum-materials-total').textContent = P.formatCurrency(c.materialsTotal);
    $('sum-labor').textContent = P.formatCurrency(c.laborTotal);

    $('sum-subcontractors').textContent = P.formatCurrency(c.subsTotal);
    $('sum-equipment').textContent = P.formatCurrency(c.equipTotal);
    $('sum-permits').textContent = P.formatCurrency(c.permitsTotal);
    const hasOtherDirect = c.subsTotal > 0 || c.equipTotal > 0 || c.permitsTotal > 0;
    $('adv-other-summary').hidden = !state.advancedMode && !hasOtherDirect;

    $('sum-overhead').textContent = P.formatCurrency(c.overheadAmount);
    $('sum-profit').textContent = P.formatCurrency(c.profitAmount);
    $('sum-discount').textContent = c.discountAmount > 0 ? `-${P.formatCurrency(c.discountAmount)}` : '$0.00';
    $('sum-tax').textContent = P.formatCurrency(c.taxAmount);

    const hasApprovedChanges = c.approvedChangeOrdersTotal > 0;
    $('sum-row-changes').hidden = !hasApprovedChanges;
    $('sum-changes').textContent = P.formatCurrency(c.approvedChangeOrdersTotal);

    $('sum-grand').textContent = P.formatCurrency(c.grandTotal);

    // Status bar
    $('sb-items').textContent = `${state.items.length} ${state.items.length === 1 ? 'item' : 'items'}`;
    $('sb-labor').textContent = `${state.pricing.labor.enabled ? state.pricing.labor.hours : 0}h labor`;
    $('sb-total').textContent = `Total ${P.formatCurrency(c.grandTotal)}`;

    renderCustomFees();
    window.BidderProposal.updateTotals();
  }

  // ── CA Building Code Search ──

  function renderCodeSearch(query) {
    const container = $('code-search-results');
    const q = query.trim().toLowerCase();
    if (!q) {
      container.innerHTML = '';
      return;
    }
    const hits = caCodesData
      .filter(
        (c) =>
          (c.code || '').toLowerCase().includes(q) ||
          (c.section || '').toLowerCase().includes(q) ||
          (c.title || '').toLowerCase().includes(q) ||
          (c.summary || '').toLowerCase().includes(q) ||
          (c.keywords || []).some((k) => String(k).toLowerCase().includes(q))
      )
      .slice(0, 10);

    if (!hits.length) {
      container.innerHTML = '<div class="muted-label" style="padding:6px 0;">No matching California code references.</div>';
      return;
    }

    container.innerHTML = hits
      .map(
        (c) => `
      <div class="code-result-item">
        <div>
          <span class="code-tag">${P.escapeHtml(c.code)} ${P.escapeHtml(c.section)}</span>
          <strong style="margin-left:6px;">${P.escapeHtml(c.title)}</strong>
          <div style="font-size:11.5px;color:var(--text-secondary);margin-top:3px;">${P.escapeHtml(c.summary)}</div>
        </div>
        <button type="button" class="btn btn-sm" data-action="attach-code" data-code="${P.escapeAttr(c.code)}" data-section="${P.escapeAttr(c.section)}">+ Attach</button>
      </div>`
      )
      .join('');
  }

  function attachCodeRef(code, section) {
    const found = caCodesData.find((c) => c.code === code && c.section === section);
    if (!found) return;
    const key = `${found.code}:${found.section}`;
    if (!state.codeRefs.some((r) => `${r.code}:${r.section}` === key)) {
      state.codeRefs.push({
        code: found.code,
        section: found.section,
        title: found.title,
        summary: found.summary,
      });
      const noteLine = `[${found.code} ${found.section}] ${found.title}: ${found.summary}`;
      state.notes = state.notes ? `${state.notes}\n${noteLine}` : noteLine;
      $('estimate-notes').value = state.notes;
      renderAttachedCodes();
      markDirty();
      showToast(`Attached ${found.code} ${found.section}`);
    }
  }

  function renderAttachedCodes() {
    $('code-refs-badge').textContent = `${state.codeRefs.length} attached`;
    $('attached-codes-list').innerHTML = state.codeRefs
      .map(
        (r) => `
      <span class="attached-code-chip">
        <strong>${P.escapeHtml(r.code)} ${P.escapeHtml(r.section)}</strong>
        <span>${P.escapeHtml(r.title)}</span>
        <button type="button" data-action="remove-code" data-key="${P.escapeAttr(`${r.code}:${r.section}`)}">&times;</button>
      </span>`
      )
      .join('');
  }

  // ── Calculators ──

  function switchCalcTab(name) {
    document.querySelectorAll('.calc-tab').forEach((t) => t.classList.toggle('active', t.dataset.calc === name));
    document.querySelectorAll('.calc-pane').forEach((p) => {
      p.style.display = p.id === `calc-${name}` ? 'block' : 'none';
    });
  }

  function updateAllCalcs() {
    const dw = P.calcDrywall({
      width: $('calc-dw-width').value,
      length: $('calc-dw-length').value,
      height: $('calc-dw-height').value,
      sheetSqft: $('calc-dw-sheet').value,
      wastePct: $('calc-dw-waste').value,
      openings: $('calc-dw-doors').value,
      includeCeiling: $('calc-dw-ceiling').checked,
    });
    $('calc-dw-result').innerHTML = `Sheets needed: <strong>${dw.sheets}</strong> | Total: <strong>${P.formatCurrency(dw.totalCost)}</strong>`;

    const con = P.calcConcrete({
      length: $('calc-con-length').value,
      width: $('calc-con-width').value,
      depthInches: $('calc-con-depth').value,
    });
    $('calc-con-result').innerHTML = `Cubic yards: <strong>${con.cuYd}</strong> | 80lb bags: <strong>${con.bags80lb}</strong> | Total: <strong>${P.formatCurrency(con.totalCost)}</strong>`;

    const lum = P.calcLumber({
      wallLength: $('calc-lum-length').value,
      spacingIn: $('calc-lum-spacing').value,
      numWalls: $('calc-lum-walls').value,
    });
    $('calc-lum-result').innerHTML = `Studs: <strong>${lum.studs}</strong> | Plates: <strong>${lum.plates}</strong> | Total: <strong>${P.formatCurrency(lum.totalCost)}</strong>`;

    const pt = P.calcPaint({
      width: $('calc-pt-width').value,
      length: $('calc-pt-length').value,
      height: $('calc-pt-height').value,
      windows: $('calc-pt-windows').value,
      doors: $('calc-pt-doors').value,
      coats: $('calc-pt-coats').value,
      includeCeiling: $('calc-pt-ceiling').checked,
    });
    $('calc-pt-result').innerHTML = `Gallons needed: <strong>${pt.gallons}</strong> | Total: <strong>${P.formatCurrency(pt.totalCost)}</strong>`;

    const fl = P.calcFlooring({
      width: $('calc-fl-width').value,
      length: $('calc-fl-length').value,
      wastePct: $('calc-fl-waste').value,
      unitPrice: $('calc-fl-price').value,
      name: $('calc-fl-name').value,
    });
    $('calc-fl-result').innerHTML = `Total sq ft: <strong>${fl.totalSqft}</strong> | Total: <strong>${P.formatCurrency(fl.totalCost)}</strong>`;
  }

  function addCalcResultToEstimate(type) {
    if (editingItemId) cancelEditItem();
    const uid = () => `it-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    if (type === 'drywall') {
      const dw = P.calcDrywall({
        width: $('calc-dw-width').value,
        length: $('calc-dw-length').value,
        height: $('calc-dw-height').value,
        sheetSqft: $('calc-dw-sheet').value,
        wastePct: $('calc-dw-waste').value,
        openings: $('calc-dw-doors').value,
        includeCeiling: $('calc-dw-ceiling').checked,
      });
      if (dw.sheets <= 0) return;
      state.items.push({ id: uid(), category: 'Drywall', name: dw.itemName, qty: dw.sheets, unitPrice: dw.unitPrice, unit: dw.unit, laborCategory: 'drywall', markup: null, waste: null, includesWaste: dw.includesWaste });
    } else if (type === 'concrete') {
      const con = P.calcConcrete({
        length: $('calc-con-length').value,
        width: $('calc-con-width').value,
        depthInches: $('calc-con-depth').value,
      });
      if (con.bags80lb <= 0) return;
      state.items.push({ id: uid(), category: 'Concrete', name: con.itemName, qty: con.bags80lb, unitPrice: con.bagPrice, unit: con.unit, laborCategory: 'general', markup: null, waste: null, includesWaste: false });
    } else if (type === 'lumber') {
      const lum = P.calcLumber({
        wallLength: $('calc-lum-length').value,
        spacingIn: $('calc-lum-spacing').value,
        numWalls: $('calc-lum-walls').value,
      });
      if (lum.studs > 0) {
        state.items.push({ id: uid(), category: 'Lumber', name: '2x4x8 Framing Stud', qty: lum.studs, unitPrice: lum.studPrice, unit: 'ea', laborCategory: 'framing', markup: null, waste: null, includesWaste: false });
      }
      if (lum.plates > 0) {
        state.items.push({ id: uid(), category: 'Lumber', name: '2x4x8 Top/Bottom Plate', qty: lum.plates, unitPrice: lum.platePrice, unit: 'ea', laborCategory: 'framing', markup: null, waste: null, includesWaste: false });
      }
    } else if (type === 'paint') {
      const pt = P.calcPaint({
        width: $('calc-pt-width').value,
        length: $('calc-pt-length').value,
        height: $('calc-pt-height').value,
        windows: $('calc-pt-windows').value,
        doors: $('calc-pt-doors').value,
        coats: $('calc-pt-coats').value,
        includeCeiling: $('calc-pt-ceiling').checked,
      });
      if (pt.gallons <= 0) return;
      state.items.push({ id: uid(), category: 'Paint', name: pt.itemName, qty: pt.gallons, unitPrice: pt.unitPrice, unit: pt.unit, laborCategory: 'painting', markup: null, waste: null, includesWaste: false });
    } else if (type === 'flooring') {
      const fl = P.calcFlooring({
        width: $('calc-fl-width').value,
        length: $('calc-fl-length').value,
        wastePct: $('calc-fl-waste').value,
        unitPrice: $('calc-fl-price').value,
        name: $('calc-fl-name').value,
      });
      if (fl.totalSqft <= 0) return;
      state.items.push({ id: uid(), category: 'Flooring', name: fl.itemName, qty: fl.totalSqft, unitPrice: fl.unitPrice, unit: fl.unit, laborCategory: 'flooring', markup: null, waste: null, includesWaste: fl.includesWaste });
    }

    renderItems();
    renderSummary();
    markDirty();
    showToast(`Added ${type} calculation to estimate.`);
  }

  function handleBasicCalcAction(action) {
    const disp = $('basic-calc-display');
    if (action === 'ac') {
      calcState.display = '0';
      calcState.prev = null;
      calcState.op = null;
      calcState.lastOp = null;
      calcState.lastOperand = null;
      calcState.resetNext = false;
    } else if (action === 'c') {
      calcState.display = '0';
    } else if (action === 'backspace') {
      calcState.display = calcState.display.length > 1 ? calcState.display.slice(0, -1) : '0';
    } else if (/^\d$/.test(action)) {
      if (calcState.resetNext || calcState.display === '0' || calcState.display === 'Error') {
        calcState.display = action;
        calcState.resetNext = false;
      } else {
        calcState.display += action;
      }
    } else if (action === 'decimal') {
      if (calcState.resetNext) {
        calcState.display = '0.';
        calcState.resetNext = false;
      } else if (!calcState.display.includes('.')) {
        calcState.display += '.';
      }
    } else if (action === 'negate') {
      const v = parseFloat(calcState.display);
      if (Number.isFinite(v) && v !== 0) calcState.display = String(-v);
    } else if (action === 'percent') {
      const v = parseFloat(calcState.display);
      if (Number.isFinite(v)) calcState.display = String(Number((v / 100).toPrecision(12)));
    } else if (['add', 'subtract', 'multiply', 'divide'].includes(action)) {
      const cur = parseFloat(calcState.display);
      if (calcState.prev !== null && calcState.op && !calcState.resetNext) {
        const res = evalOp(calcState.prev, cur, calcState.op);
        calcState.display = res === null ? 'Error' : String(res);
        calcState.prev = res;
      } else {
        calcState.prev = cur;
      }
      calcState.op = action;
      calcState.resetNext = true;
    } else if (action === 'equals') {
      const cur = parseFloat(calcState.display);
      if (calcState.op && calcState.prev !== null) {
        calcState.lastOp = calcState.op;
        calcState.lastOperand = cur;
        const res = evalOp(calcState.prev, cur, calcState.op);
        calcState.display = res === null ? 'Error' : String(res);
        calcState.prev = res;
        calcState.op = null;
        calcState.resetNext = true;
      } else if (calcState.lastOp && calcState.lastOperand !== null) {
        const res = evalOp(cur, calcState.lastOperand, calcState.lastOp);
        calcState.display = res === null ? 'Error' : String(res);
        calcState.prev = res;
        calcState.resetNext = true;
      }
    }
    disp.textContent = calcState.display;
  }

  function evalOp(a, b, op) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    let res = 0;
    if (op === 'add') res = a + b;
    if (op === 'subtract') res = a - b;
    if (op === 'multiply') res = a * b;
    if (op === 'divide') {
      if (b === 0) return null;
      res = a / b;
    }
    return Number(res.toPrecision(12));
  }

  // ── Save / Load / Backup / New ──

  function setupRecovery() {
    const failed = () => { $('sb-saved').textContent = 'Draft recovery unavailable · Save manually'; };
    try {
      draft = window.BidderRecords.recovery(localStorage, failed);
      const copy = draft.read();
      if (copy) {
        state = P.normalizeEstimateState(copy, appSettings);
        dirty = true;
        $('sb-saved').textContent = 'Recovered draft · Unsaved changes';
        showToast('Recovered your working copy. Save to update the estimate.');
      }
    } catch { failed(); }
    window.addEventListener('pagehide', () => draft?.flush());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) draft?.flush();
    });
  }

  function replaceEstimate(next, label) {
    draft?.clear();
    dirty = false;
    removedItems.length = 0;
    for (const input of document.querySelectorAll('#sub-card input:not([type=checkbox]), #equip-card input:not([type=checkbox]), #permit-card input:not([type=checkbox]), #change-card input:not([type=checkbox])')) {
      input.value = input.defaultValue;
    }
    $('item-category').value = '';
    $('item-category-labor').value = 'general';
    cancelEditItem();
    state = next;
    $('sb-saved').textContent = label;
    syncInputsFromState();
    renderAll();
    closeModal();
    window.BidderWorkspace.select('estimate');
  }

  function guardChanges(proceed) {
    if (!dirty && !editingItemId && !$('item-search').value.trim()) return proceed();
    const dialog = $('draft-dialog');
    dialog.returnValue = 'cancel';
    $('draft-message').textContent = 'Save changes to ' + (state.projectName || 'this estimate') +
      ' before switching? Discard removes your working copy.';
    dialog.onclose = () => {
      if (dialog.returnValue === 'discard') proceed();
      if (dialog.returnValue === 'save') {
        if (editingItemId || $('item-search').value.trim()) {
          window.BidderWorkspace.select('estimate');
          closeModal();
          showToast('Finish or cancel the pending line item before saving.');
          $('item-search').focus();
          return;
        }
        if (saveCurrentEstimate(false, state.saveName || state.projectName || 'Untitled Estimate')) proceed();
      }
    };
    dialog.showModal();
  }

  function newEstimate() {
    guardChanges(() => replaceEstimate(P.createDefaultState(appSettings), 'Unsaved draft'));
  }

  function applyTemplate(template) {
    guardChanges(() => {
      replaceEstimate(P.normalizeEstimateState(template, appSettings), 'New from template');
      markDirty();
    });
  }

  function revise() {
    if (editingItemId || $('item-search').value.trim()) {
      window.BidderWorkspace.select('estimate');
      $('item-search').focus();
      return showToast('Finish or cancel the pending item before creating a revision.');
    }
    const list = getSavedEstimates();
    const original = list.some(x => x.id === state.id && !x.trashed)
      ? state : {...state, id:uid()};
    const previous = original === state ? list : window.BidderRecords.upsert(
      list, original, state.projectName || 'Estimate', original.id);
    const versions = window.BidderRecords.revision(previous, original, uid());
    if (!persistSavedEstimates(versions, true)) return;
    const next = versions[0];
    replaceEstimate(next, 'Saved ' + next.saveName);
    window.BidderWorkspace.select('proposal');
    showToast('Saved a new revision. The previous version is unchanged.');
  }

  function openModal(modalId) {
    $('modal-overlay').classList.remove('modal-hidden');
    document.querySelectorAll('#modal-overlay .modal').forEach((m) => {
      m.style.display = m.id === modalId ? (m.id === 'settings-modal' ? 'grid' : m.id === 'preview-modal' ? 'flex' : 'block') : 'none';
    });
  }

  function closeModal() {
    $('modal-overlay').classList.add('modal-hidden');
    document.querySelectorAll('#modal-overlay .modal').forEach((m) => {
      m.style.display = 'none';
    });
  }

  function openSaveModal() {
    $('save-name').value = state.saveName || state.projectName || `Estimate — ${P.formatUSDate(state.estimateDate)}`;
    const archived = activeEstimates().some(x => x.id === state.id && x.archived);
    $('modal-save-confirm').textContent = archived ? 'Save revision' : 'Save';
    $('modal-save-as-new').style.display = state.id ? 'inline-flex' : 'none';
    renderSavedList();
    openModal('save-modal');
  }

  function saveCurrentEstimate(asNew, nameOverride) {
    const name = nameOverride || $('save-name').value.trim() || state.projectName || 'Untitled Estimate';
    const list = getSavedEstimates();
    const existing = list.find(x => x.id === state.id && !x.trashed);
    if (existing?.archived && !asNew) {
      revise();
      return state.id !== existing.id;
    }
    const id = asNew || !existing ? uid() : existing.id;
    const proposal = asNew
      ? {...state.proposal, number:window.BidderProposal.nextNumber(list), revision:1}
      : state.proposal;
    const next = window.BidderRecords.upsert(list, {...state, proposal}, name, id);
    if (!persistSavedEstimates(next, true)) return false;
    state.id = id;
    state.proposal = proposal;
    state.saveName = name;
    window.BidderProposal.sync();
    dirty = false;
    draft?.clear();
    lastSavedLabel = 'Saved ' + new Date().toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'});
    $('sb-saved').textContent = lastSavedLabel;
    closeModal();
    showToast('Saved “' + name + '”');
    return true;
  }

  function renderSavedList() {
    const list = activeEstimates();
    const el = $('saved-estimates');
    if (!list.length) {
      el.innerHTML = '<div class="muted-label">No saved estimates yet.</div>';
      return;
    }
    el.innerHTML = list
      .map((s) => {
        const norm = P.normalizeEstimateState(s, appSettings);
        const total = P.computeEstimate(norm).grandTotal;
        const label = norm.saveName || norm.projectName || 'Untitled';
        return `
        <div class="save-item">
          <div>
            <strong>${P.escapeHtml(label)}${s.archived ? " · Previous revision" : ""}</strong>
            <div class="save-item-meta">${P.escapeHtml(P.formatUSDate(norm.estimateDate))} · ${P.formatCurrency(total)}</div>
          </div>
          <button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-save" data-id="${P.escapeAttr(s.id)}" title="Move to Trash">Trash</button>
        </div>`;
      })
      .join('');
  }

  function openLoadModal() {
    const all = getSavedEstimates();
    const list = all.filter(x => !x.trashed);
    const el = $('load-estimates');
    if (!list.length) {
      el.innerHTML = '<div class="muted-label">No saved estimates found.</div>';
    } else {
      el.innerHTML = list
        .map((s) => {
          const norm = P.normalizeEstimateState(s, appSettings);
          const total = P.computeEstimate(norm).grandTotal;
          const label = norm.saveName || norm.projectName || 'Untitled';
          return `
          <div class="save-item">
            <div>
              <strong>${P.escapeHtml(label)}${s.archived ? " · Previous revision" : ""}</strong>
              <div class="save-item-meta">${P.escapeHtml(norm.customerName || 'No client')} · ${P.escapeHtml(P.formatUSDate(norm.estimateDate))} · ${P.formatCurrency(total)}</div>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-sm btn-primary" data-action="load-save" data-id="${P.escapeAttr(s.id)}">Load</button>
              <button type="button" class="btn btn-sm btn-danger-ghost" data-action="delete-save" data-id="${P.escapeAttr(s.id)}" title="Move to Trash">Trash</button>
            </div>
          </div>`;
        })
        .join('');
    }
    const trash = all.filter(x => x.trashed);
    if (trash.length) {
      el.insertAdjacentHTML('beforeend', '<details><summary>Trash (' + trash.length + ')</summary>' +
        trash.map(x => `<div class="save-item">${P.escapeHtml(x.saveName || x.projectName || 'Untitled')}
          <button type="button" class="btn btn-sm" data-action="restore-save" data-id="${P.escapeAttr(x.id)}">Restore</button></div>`).join('') + '</details>');
    }
    openModal('load-modal');
  }

  function loadEstimateById(id) {
    guardChanges(() => {
      const found = activeEstimates().find(s => s.id === id);
      if (!found) return showToast('Estimate unavailable.');
      const next = P.normalizeEstimateState(found, appSettings);
      replaceEstimate(next, 'Loaded ' + (next.saveName || 'estimate'));
    });
  }

  function setTrashed(id, trashed) {
    const list = getSavedEstimates();
    const entry = list.find(x => x.id === id);
    if (!entry) return;
    entry.trashed = trashed;
    if (!persistSavedEstimates(list)) return;
    if (trashed && state.id === id) {
      state.id = null;
      markDirty();
    }
    renderSavedList();
    if ($('load-modal').style.display !== 'none') openLoadModal();
    showToast(trashed ? 'Moved to Trash. Restore from Load.' : 'Estimate restored.');
  }

  async function exportSavesToFile() {
    const list = getSavedEstimates();
    const filename = `bidder-backup-${P.getLocalDateISO()}.json`;
    try {
      if (storageUnreadable) throw Error('Cannot read saved estimates.');
      const json = JSON.stringify({ app: 'Bidder', exportedAt: new Date().toISOString(),
        estimates: list, library: window.BidderLibrary.backup() }, null, 2);
      const saved = await tauriSaveFile(filename, json, 'application/json');
      if (saved) showToast('Backup exported.');
    } catch (err) {
      showToast('Backup export failed: ' + (err.message || err));
    }
  }

  async function triggerImportBackup() {
    if (typeof isTauri === 'function' && isTauri()) {
      try {
        const parsed = await tauriOpenFile();
        if (parsed) importParsedBackup(parsed);
      } catch (err) {
        showToast(err.message || 'Invalid backup file.');
      }
    } else {
      $('file-input-saves').click();
    }
  }

  function handleBackupFileInput(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        importParsedBackup(parsed);
      } catch {
        showToast('Failed to parse backup JSON.');
      }
    };
    reader.readAsText(file);
  }

  function importParsedBackup(parsed) {
    const incoming = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.estimates) ? parsed.estimates : null;
    if (!window.BidderRecords.validBackup(incoming)) {
      showToast('Backup file has an unrecognized structure.');
      return;
    }
    const normalized = incoming.map(raw => ({ ...P.normalizeEstimateState(raw, appSettings), trashed: raw.trashed === true, archived: raw.archived === true }));
    const existing = getSavedEstimates();
    const merged = window.BidderRecords.merge(existing, normalized, uid);
    const added = merged.length - existing.length;
    if (persistSavedEstimates(merged)) {
      const ok = window.BidderLibrary.importBackup(parsed.library);
      showToast(ok ? `Imported ${added} estimate(s). Skipped ${normalized.length - added} matching IDs.` : 'Estimates imported, but library failed.');
      openLoadModal();
    }
  }

  // ── Client HTML Export & Sandboxed Print Preview ──

  function openPrintPreview() {
    $('preview-audience').value = 'client';
    refreshPrintPreviewFrame();
    openModal('preview-modal');
  }

  function refreshPrintPreviewFrame() {
    const internal = $('preview-audience').value === 'internal';
    $('btn-preview-export').textContent = internal ? 'Export internal HTML' : 'Export client HTML';
    try {
      $('preview-iframe').srcdoc = window.BidderProposal.render(state, appSettings, internal, P);
      $('btn-preview-print').disabled = $('btn-preview-export').disabled = false;
    } catch (err) {
      $('preview-iframe').srcdoc = '<p style="font:16px system-ui;padding:30px;">'+P.escapeHtml(err.message)+'</p>';
      $('btn-preview-print').disabled = $('btn-preview-export').disabled = true;
    }
  }

  async function exportClientHTML(audience) {
    // The toolbar also calls this as an event handler. Only a literal true opts in.
    const internal = audience === true;
    const slug = (state.projectName.trim() || 'bidder-estimate').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const label = internal ? 'INTERNAL' : 'client';
    try {
      const html = window.BidderProposal.render(state, appSettings, internal, P);
      const filename = `${slug}-${label}-r${state.proposal.revision}-${P.getLocalDateISO()}.html`;
      const saved = await tauriSaveFile(filename, html, 'text/html');
      if (saved) showToast(internal ? 'Internal worksheet exported.' : 'Client proposal exported.');
    } catch (err) {
      showToast('HTML export failed: ' + (err.message || err));
    }
  }

  // ── Obsidian Markdown Export ──

  async function exportToObsidian() {
    const c = P.computeEstimate(state);
    const title = state.projectName.trim() || 'Untitled Estimate';
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const lines = [
      '---',
      `title: "${P.escapeYaml(title)}"`,
      `client: "${P.escapeYaml(state.customerName || '')}"`,
      `date: "${P.escapeYaml(state.estimateDate)}"`,
      `status: "${P.escapeYaml(state.projectStatus)}"`,
      `grand_total: ${c.grandTotal.toFixed(2)}`,
      'tags: [bidder, estimate, construction]',
      '---',
      '',
      `# ${P.escapeMdLine(title)}`,
      '',
      `- **Date:** ${P.formatUSDate(state.estimateDate)}`,
      `- **Client:** ${P.escapeMdLine(state.customerName || '—')}`,
      `- **Status:** ${P.escapeMdLine(state.projectStatus)}`,
      '',
      '## Materials & Line Items',
      '',
      '| Category | Item | Qty | Unit | Unit Price | Total |',
      '| --- | --- | ---: | --- | ---: | ---: |',
    ];

    for (const item of state.items) {
      const line = P.computeItemLine(item, state.pricing);
      lines.push(
        `| ${P.escapeMd(item.category)} | ${P.escapeMd(item.name)} | ${item.qty} | ${P.escapeMd(item.unit)} | ${P.formatCurrency(item.unitPrice)} | ${P.formatCurrency(line.total)} |`
      );
    }

    lines.push('', '## Estimate Summary', '');
    lines.push('| Line | Amount |', '| --- | ---: |');
    lines.push(`| Materials Subtotal | ${P.formatCurrency(c.materialsSubtotal)} |`);
    if (c.markupAmount > 0) lines.push(`| Markup (${state.pricing.markup.rate}%) | ${P.formatCurrency(c.markupAmount)} |`);
    if (c.wasteAmount > 0) lines.push(`| Waste (${state.pricing.waste.rate}%) | ${P.formatCurrency(c.wasteAmount)} |`);
    if (c.laborTotal > 0) lines.push(`| Labor (${c.laborHours}h @ ${P.formatCurrency(c.hourlyRate)}/hr) | ${P.formatCurrency(c.laborTotal)} |`);
    if (c.subsTotal > 0) lines.push(`| Subcontractors | ${P.formatCurrency(c.subsTotal)} |`);
    if (c.equipTotal > 0) lines.push(`| Equipment | ${P.formatCurrency(c.equipTotal)} |`);
    if (c.permitsTotal > 0) lines.push(`| Permits & Fees | ${P.formatCurrency(c.permitsTotal)} |`);
    if (c.overheadAmount > 0) lines.push(`| Overhead (${state.pricing.overhead.rate}%) | ${P.formatCurrency(c.overheadAmount)} |`);
    if (c.profitAmount > 0) lines.push(`| Profit (${state.pricing.profit.rate}% ${state.pricing.profit.calcMode}) | ${P.formatCurrency(c.profitAmount)} |`);
    for (const f of c.customFeesBreakdown) {
      if (f.enabled && f.amount > 0) lines.push(`| ${P.escapeMd(f.label)} | ${P.formatCurrency(f.amount)} |`);
    }
    if (c.discountAmount > 0) lines.push(`| Discount | -${P.formatCurrency(c.discountAmount)} |`);
    if (c.taxAmount > 0) lines.push(`| Sales Tax (${state.pricing.tax.rate}%) | ${P.formatCurrency(c.taxAmount)} |`);
    if (c.approvedChangeOrdersTotal > 0) lines.push(`| Approved Change Orders | ${P.formatCurrency(c.approvedChangeOrdersTotal)} |`);
    lines.push(`| **Grand Total** | **${P.formatCurrency(c.grandTotal)}** |`);

    if (state.subcontractors.length) {
      lines.push('', '## Subcontractors', '', '| Trade | Cost | License |', '| --- | ---: | --- |');
      for (const s of state.subcontractors) {
        lines.push(`| ${P.escapeMd(s.name)} | ${P.formatCurrency(s.cost)} | ${P.escapeMd(s.license || '—')} |`);
      }
    }

    if (state.codeRefs.length) {
      lines.push('', '## California Building Code References', '', '| Code | Section | Title | Summary |', '| --- | --- | --- | --- |');
      for (const r of state.codeRefs) {
        lines.push(`| ${P.escapeMd(r.code)} | ${P.escapeMd(r.section)} | ${P.escapeMd(r.title)} | ${P.escapeMd(r.summary)} |`);
      }
    }

    if (state.projectNotes.trim()) {
      lines.push('', '## Scope & Notes', '', state.projectNotes.trim());
    }

    if (state.attachments.length) {
      lines.push('', '## Attachments', '');
      for (const a of state.attachments) {
        if (P.isSafeImageDataUri(a.data)) {
          lines.push(`![${P.escapeMd(a.name)}](${a.data})`);
        } else {
          lines.push(`- ${P.escapeMd(a.name)}`);
        }
      }
    }

    lines.push('', `> Exported from Bidder on ${P.formatUSTimestamp(new Date())}`);
    try {
      const saved = await tauriSaveFile(`${slug}-${P.getLocalDateISO()}.md`, lines.join('\n'), 'text/markdown');
      if (saved) showToast('Obsidian Markdown exported.');
    } catch (err) {
      showToast('Obsidian export failed: ' + (err.message || err));
    }
  }

  // ── Settings Modal & Swatches ──

  function openSettingsModal() {
    $('set-default-rate').value = appSettings.defaultHourlyRate;
    $('set-default-markup').value = appSettings.defaultMarkupRate;
    $('set-default-waste').value = appSettings.defaultWasteRate;
    $('set-default-tax').value = appSettings.defaultTaxRate;
    $('set-default-profit').value = appSettings.defaultProfitRate;
    $('set-company-name').value = appSettings.companyName || '';
    $('set-company-phone').value = appSettings.companyPhone || '';
    $('set-company-email').value = appSettings.companyEmail || '';
    $('set-canvas-mode').value = appSettings.canvasMode || 'subtle';
    renderThemeSwatches();
    openModal('settings-modal');
  }

  function renderThemeSwatches() {
    const current = document.documentElement.getAttribute('data-theme') || 'eldritch';
    const buildGrid = (group, containerId) => {
      const container = $(containerId);
      if (!container) return;
      container.innerHTML = '';
      for (const t of THEMES.filter((x) => x.group === group)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `theme-swatch-card ${t.id === current ? 'active' : ''}`;
        btn.innerHTML = `
          <div class="swatch-preview" style="background:${t.bg};">
            <span style="width:28px;height:10px;border-radius:2px;background:${t.surface};"></span>
            <span class="swatch-dots">
              <span style="background:${t.accent};"></span>
              <span style="background:${t.sec};"></span>
            </span>
          </div>
          <span class="swatch-name">${P.escapeHtml(t.name)}</span>
        `;
        btn.addEventListener('click', () => applyTheme(t.id, true));
        container.appendChild(btn);
      }
    };
    buildGrid('dark', 'theme-grid-dark');
    buildGrid('light', 'theme-grid-light');
  }

  function openCustomFeeModal() {
    $('cf-label').value = '';
    $('cf-type').value = 'fixed';
    $('cf-value').value = '0';
    $('cf-applies-wrap').style.display = 'none';
    openModal('custom-fee-modal');
    setTimeout(() => $('cf-label').focus(), 20);
  }

  // ── ⌘K Command Palette ──

  function openCommandPalette() {
    $('palette-input').value = '';
    paletteActiveIndex = 0;
    renderPaletteResults('');
    openModal('palette-modal');
    setTimeout(() => $('palette-input').focus(), 20);
  }

  function renderPaletteResults(query) {
    const container = $('palette-results');
    const q = query.trim().toLowerCase();
    const entries = [];

    // Actions
    const actions = [
      { cat: 'Action', label: 'New Estimate (⌘N)', run: () => { closeModal(); newEstimate(); } },
      { cat: 'Action', label: 'Save Estimate (⌘S)', run: () => openSaveModal() },
      { cat: 'Action', label: 'Load Estimate', run: () => openLoadModal() },
      { cat: 'Action', label: 'Print / PDF Preview (⌘P)', run: () => openPrintPreview() },
      { cat: 'Action', label: 'Export Client HTML (⌘⇧E)', run: () => { closeModal(); exportClientHTML(); } },
      { cat: 'Action', label: 'Export Obsidian Markdown', run: () => { closeModal(); exportToObsidian(); } },
      { cat: 'Action', label: 'Toggle Simple / Advanced Mode', run: () => { closeModal(); setMode(!state.advancedMode); } },
      { cat: 'Action', label: 'Open Settings (⌘,)', run: () => openSettingsModal() },
    ];
    for (const a of actions) {
      if (!q || a.label.toLowerCase().includes(q)) entries.push(a);
    }

    // Themes
    for (const t of THEMES) {
      const label = `Theme: ${t.name}`;
      if (!q || label.toLowerCase().includes(q)) {
        entries.push({ cat: 'Theme', label, run: () => { applyTheme(t.id, true); closeModal(); } });
      }
    }

    // Materials (when searching or top few)
    if (q) {
      materialsData
        .filter((m) => (m.name || '').toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q))
        .slice(0, 8)
        .forEach((m) => {
          entries.push({
            cat: 'Add Material',
            label: `${m.name} (${P.formatCurrency(m.price)} / ${m.unit || 'ea'})`,
            run: () => {
              state.items.push({
                id: `it-${Date.now().toString(36)}`,
                category: m.category || 'General',
                name: m.name,
                qty: 1,
                unitPrice: Number(m.price || 0),
                unit: m.unit || 'ea',
                laborCategory: 'general',
                markup: null,
                waste: null,
                includesWaste: false,
              });
              renderItems();
              renderSummary();
              markDirty();
              closeModal();
              showToast(`Added ${m.name}`);
            },
          });
        });

      caCodesData
        .filter((c) => (c.code + ' ' + c.section + ' ' + c.title).toLowerCase().includes(q))
        .slice(0, 5)
        .forEach((c) => {
          entries.push({
            cat: 'CA Code',
            label: `${c.code} ${c.section} — ${c.title}`,
            run: () => {
              attachCodeRef(c.code, c.section);
              closeModal();
            },
          });
        });
    }

    container.innerHTML = '';
    if (!entries.length) {
      container.innerHTML = '<div class="muted-label" style="padding:10px;">No matching commands, materials, or codes.</div>';
      return;
    }

    entries.slice(0, 16).forEach((entry, i) => {
      const div = document.createElement('div');
      div.className = `palette-item ${i === paletteActiveIndex ? 'active' : ''}`;
      div.innerHTML = `<span>${P.escapeHtml(entry.label)}</span><span class="palette-item-cat">${P.escapeHtml(entry.cat)}</span>`;
      div._run = entry.run;
      container.appendChild(div);
    });
  }

  // ── Helpers ──

  function markDirty() {
    dirty = true;
    $('sb-saved').textContent = draft ? 'Unsaved changes' : 'Recovery unavailable · Save manually';
    draft?.schedule(state);
  }

  let toastTimer = null;
  function showToast(msg) {
    let toast = document.querySelector('.toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'toast';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.style.display = 'none';
    }, 2800);
  }
})();
