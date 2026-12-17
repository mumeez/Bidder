/* ════════════════════════════════════════════════════════════════
   Bidder Pricing & Calculation Engine (UMD: Browser + Node.js)
   Single source of truth for state normalization, toggleable fees,
   estimate waterfall math, trade calculators, escaping, and US dates.
   ════════════════════════════════════════════════════════════════ */

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.BidderPricing = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const Proposal = typeof module !== 'undefined' && module.exports ? require('./proposal.js') : window.BidderProposal;

  // ── Safe String & Escaping Helpers ──

  function escapeHtml(str) {
    const s = String(str ?? '');
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(str) {
    return escapeHtml(str);
  }

  function escapeMd(str) {
    return String(str ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/\|/g, '\\|')
      .replace(/\r?\n/g, ' ')
      .replace(/\[/g, '\\[')
      .replace(/\]/g, '\\]');
  }

  function escapeMdLine(str) {
    return String(str ?? '')
      .replace(/\r?\n/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\[/g, '\\[')
      .replace(/\]/g, '\\]')
      .trim();
  }

  function escapeYaml(str) {
    return String(str ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r?\n/g, ' ');
  }

  // ── Local US Date & Time Helpers (Never UTC slice) ──

  function getLocalDateISO(date) {
    const d = date instanceof Date ? date : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatUSDate(isoStr, style) {
    if (!isoStr || typeof isoStr !== 'string') return '';
    const match = isoStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return String(isoStr);
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const d = new Date(year, month, day);
    if (Number.isNaN(d.getTime())) return String(isoStr);
    if (style === 'numeric') {
      return `${String(month + 1).padStart(2, '0')}/${String(day).padStart(2, '0')}/${year}`;
    }
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  function formatUSTimestamp(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    if (Number.isNaN(d.getTime())) return '';
    const datePart = d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const timePart = d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    return `${datePart} at ${timePart}`;
  }

  function formatCurrency(val) {
    const num = Number.isFinite(Number(val)) ? Number(val) : 0;
    return (
      '$' +
      num.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    );
  }

  // ── Numeric & Attachment Validation Helpers ──

  function clampNum(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    let out = n;
    if (typeof min === 'number' && out < min) out = min;
    if (typeof max === 'number' && out > max) out = max;
    return out;
  }

  function safeCeil(val) {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return Math.ceil(Number(val.toFixed(9)));
  }

  const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
  const SAFE_IMAGE_DATA_RE = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i;
  const SAFE_DOC_DATA_RE = /^data:(application\/pdf|text\/plain|text\/csv|application\/msword|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|application\/vnd\.ms-excel|application\/octet-stream);base64,[A-Za-z0-9+/=]+$/i;

  function isSafeImageDataUri(uri) {
    return typeof uri === 'string' && SAFE_IMAGE_DATA_RE.test(uri.trim());
  }

  function decodedBase64Bytes(dataUri) {
    const commaIdx = dataUri.indexOf(',');
    if (commaIdx < 0) return 0;
    const b64 = dataUri.slice(commaIdx + 1).replace(/\s+/g, '');
    const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
  }

  function sanitizeAttachment(att) {
    if (!att || typeof att !== 'object') return null;
    const rawData = typeof att.data === 'string' ? att.data.trim() : '';
    const type = String(att.type || 'application/octet-stream');
    const isImage = isSafeImageDataUri(rawData);
    const isDoc = SAFE_DOC_DATA_RE.test(rawData);
    if (!isImage && !isDoc) return null;
    const actualBytes = decodedBase64Bytes(rawData);
    if (actualBytes > MAX_ATTACHMENT_BYTES) return null;
    return {
      id: String(att.id || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
      name: String(att.name || 'attachment').slice(0, 180),
      type: isImage ? type : (type.startsWith('image/') ? 'application/octet-stream' : type),
      data: rawData,
      size: actualBytes,
    };
  }

  // ── Default Settings & Estimate State ──

  const DEFAULT_APP_SETTINGS = {
    defaultHourlyRate: 75,
    defaultMarkupRate: 10,
    defaultWasteRate: 10,
    defaultTaxRate: 7,
    defaultProfitRate: 20,
    companyName: '',
    companyPhone: '',
    companyEmail: '',
    showInternalInClientExport: false,
    canvasMode: 'subtle', // 'subtle' | 'static' | 'off'
    appIcon: 'architect', // 'architect' | 'craftsman' | 'foreman' | 'draftsman'
  };

  function createDefaultState(settings) {
    const s = Object.assign({}, DEFAULT_APP_SETTINGS, settings || {});
    return {
      id: null,
      proposal: Proposal.normalize(),
      saveName: '',
      projectName: '',
      customerName: '',
      estimateDate: getLocalDateISO(),
      customerEmail: '',
      customerPhone: '',
      customerAddress: '',
      notes: '',
      projectNotes: '',
      projectStatus: 'estimating',
      crewSize: 1,
      projectDuration: 1,
      projectStart: getLocalDateISO(),
      crewNotes: '',
      advancedMode: false,
      items: [],
      subcontractors: [],
      equipment: [],
      permits: [],
      changeOrders: [],
      attachments: [],
      codeRefs: [],
      pricing: {
        markup: { enabled: true, rate: clampNum(s.defaultMarkupRate, 0, 500, 10), perItemOverride: false },
        waste: { enabled: false, rate: clampNum(s.defaultWasteRate, 0, 100, 10), perItemOverride: false },
        labor: { enabled: true, hours: 0, rate: clampNum(s.defaultHourlyRate, 0, 1000, 75) },
        overhead: { enabled: false, rate: 10 },
        profit: { enabled: false, rate: clampNum(s.defaultProfitRate, 0, 99.9, 20), calcMode: 'markup' },
        discount: { enabled: false, value: 0, type: 'percent' },
        tax: { enabled: false, rate: clampNum(s.defaultTaxRate, 0, 30, 7), appliesTo: 'materials_after_discount' },
      },
      sections: {
        subcontractors: { enabled: true },
        equipment: { enabled: true },
        permits: { enabled: true },
        changeOrders: { enabled: true },
      },
      customFees: [],
    };
  }

  function normalizeEstimateState(raw, settings) {
    const base = createDefaultState(settings);
    if (!raw || typeof raw !== 'object') return base;

    base.proposal = Proposal.normalize(raw.proposal);
    base.id = raw.id ? String(raw.id) : null;
    base.saveName = String(raw.saveName ?? raw.savedName ?? '');
    base.projectName = String(raw.projectName || '');
    base.customerName = String(raw.customerName || '');
    const rawDate = raw.estimateDate ?? raw.date;
    base.estimateDate = typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? rawDate
      : getLocalDateISO();
    base.customerEmail = String(raw.customerEmail || '');
    base.customerPhone = String(raw.customerPhone || '');
    base.customerAddress = String(raw.customerAddress || '');
    base.notes = String(raw.notes || '');
    base.projectNotes = String(raw.projectNotes || '');
    base.projectStatus = ['estimating', 'proposal', 'active', 'change', 'completed'].includes(raw.projectStatus)
      ? raw.projectStatus
      : 'estimating';
    base.crewSize = clampNum(raw.crewSize, 1, 500, 1);
    base.projectDuration = clampNum(raw.projectDuration, 0.5, 3650, 1);
    base.projectStart = typeof raw.projectStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.projectStart)
      ? raw.projectStart
      : base.estimateDate;
    base.crewNotes = String(raw.crewNotes || '');
    base.advancedMode = Boolean(raw.advancedMode);

    // Pricing: support both new nested `pricing` object and legacy flat fields
    if (raw.pricing && typeof raw.pricing === 'object') {
      const p = raw.pricing;
      if (p.markup) {
        base.pricing.markup = {
          enabled: Boolean(p.markup.enabled),
          rate: clampNum(p.markup.rate, 0, 500, 10),
          perItemOverride: Boolean(p.markup.perItemOverride),
        };
      }
      if (p.waste) {
        base.pricing.waste = {
          enabled: Boolean(p.waste.enabled),
          rate: clampNum(p.waste.rate, 0, 100, 10),
          perItemOverride: Boolean(p.waste.perItemOverride),
        };
      }
      if (p.labor) {
        base.pricing.labor = {
          enabled: p.labor.enabled !== false,
          hours: clampNum(p.labor.hours, 0, 100000, 0),
          rate: clampNum(p.labor.rate, 0, 1000, 75),
        };
      }
      if (p.overhead) {
        base.pricing.overhead = {
          enabled: Boolean(p.overhead.enabled),
          rate: clampNum(p.overhead.rate, 0, 200, 10),
        };
      }
      if (p.profit) {
        base.pricing.profit = {
          enabled: Boolean(p.profit.enabled),
          rate: clampNum(p.profit.rate, 0, 99.9, 20),
          calcMode: p.profit.calcMode === 'margin' ? 'margin' : 'markup',
        };
      }
      if (p.discount) {
        base.pricing.discount = {
          enabled: Boolean(p.discount.enabled),
          value: clampNum(p.discount.value, 0, 10000000, 0),
          type: p.discount.type === 'fixed' ? 'fixed' : 'percent',
        };
      }
      if (p.tax) {
        base.pricing.tax = {
          enabled: Boolean(p.tax.enabled),
          rate: clampNum(p.tax.rate, 0, 30, 7),
          appliesTo: ['materials', 'materials_after_discount', 'subtotal'].includes(p.tax.appliesTo)
            ? p.tax.appliesTo
            : 'materials_after_discount',
        };
      }
    } else {
      // Legacy migration
      const adv = Boolean(raw.advancedMode);
      const legacyMarkup = clampNum(raw.markupPercent, 0, 500, 10);
      const legacyWaste = clampNum(raw.wastePercent, 0, 100, 0);
      const legacyOverhead = clampNum(raw.overheadPercent, 0, 200, 0);
      const legacyProfit = clampNum(raw.profitPercent, 0, 500, 0);
      const legacyDiscount = clampNum(raw.discountPercent, 0, 100, 0);

      base.pricing.markup = { enabled: legacyMarkup > 0, rate: legacyMarkup, perItemOverride: adv };
      base.pricing.waste = { enabled: adv && legacyWaste > 0, rate: legacyWaste || 10, perItemOverride: adv };
      base.pricing.labor = {
        enabled: true,
        hours: clampNum(raw.laborHours, 0, 100000, 0),
        rate: clampNum(raw.hourlyRate, 0, 1000, 75),
      };
      base.pricing.overhead = { enabled: adv && legacyOverhead > 0, rate: legacyOverhead };
      base.pricing.profit = { enabled: adv && legacyProfit > 0, rate: legacyProfit || 20, calcMode: 'markup' };
      base.pricing.discount = { enabled: legacyDiscount > 0, value: legacyDiscount, type: 'percent' };
      base.pricing.tax = {
        enabled: Boolean(raw.taxEnabled),
        rate: clampNum(raw.taxPercent, 0, 30, 7),
        appliesTo: 'materials_after_discount',
      };
    }

    if (raw.sections && typeof raw.sections === 'object') {
      base.sections = {
        subcontractors: { enabled: raw.sections.subcontractors?.enabled !== false },
        equipment: { enabled: raw.sections.equipment?.enabled !== false },
        permits: { enabled: raw.sections.permits?.enabled !== false },
        changeOrders: { enabled: raw.sections.changeOrders?.enabled !== false },
      };
    }

    base.items = Array.isArray(raw.items)
      ? raw.items.map((it) => ({
          id: String(it?.id || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
          room: String(it?.room || ''),
          category: String(it?.category || 'General'),
          name: String(it?.name || 'Item'),
          qty: clampNum(it?.qty, 0, 1000000, 1),
          unitPrice: clampNum(it?.unitPrice, 0, 10000000, 0),
          unit: String(it?.unit || 'ea'),
          laborCategory: String(it?.laborCategory || 'general'),
          markup: it?.markup !== undefined && it?.markup !== null ? clampNum(it.markup, 0, 500, base.pricing.markup.rate) : null,
          waste: it?.waste !== undefined && it?.waste !== null ? clampNum(it.waste, 0, 100, base.pricing.waste.rate) : null,
          includesWaste: Boolean(it?.includesWaste),
        }))
      : [];

    base.subcontractors = Array.isArray(raw.subcontractors)
      ? raw.subcontractors.map((s) => ({
          id: String(s?.id || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
          name: String(s?.name || 'Subcontractor'),
          cost: clampNum(s?.cost, 0, 10000000, 0),
          license: String(s?.license || ''),
        }))
      : [];

    base.equipment = Array.isArray(raw.equipment)
      ? raw.equipment.map((e) => ({
          id: String(e?.id || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
          name: String(e?.name || 'Equipment'),
          cost: clampNum(e?.cost, 0, 10000000, 0),
        }))
      : [];

    base.permits = Array.isArray(raw.permits)
      ? raw.permits.map((p) => ({
          id: String(p?.id || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
          name: String(p?.name || 'Permit / Fee'),
          cost: clampNum(p?.cost, 0, 10000000, 0),
        }))
      : [];

    base.changeOrders = Array.isArray(raw.changeOrders)
      ? raw.changeOrders.map((c) => ({
          id: String(c?.id || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
          desc: String(c?.desc ?? c?.description ?? 'Change Order'),
          amount: clampNum(c?.amount, 0, 10000000, 0),
          status: ['pending', 'approved', 'rejected'].includes(c?.status) ? c.status : 'pending',
          date: String(c?.date || getLocalDateISO()),
        }))
      : [];

    base.customFees = Array.isArray(raw.customFees)
      ? raw.customFees.map((f) => ({
          id: String(f?.id || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
          label: String(f?.label || 'Custom Fee'),
          enabled: f?.enabled !== false,
          type: f?.type === 'percent' ? 'percent' : 'fixed',
          value: clampNum(f?.value, 0, 10000000, 0),
          appliesTo: f?.appliesTo === 'direct' ? 'direct' : 'subtotal',
        }))
      : [];

    base.attachments = Array.isArray(raw.attachments)
      ? raw.attachments.map(sanitizeAttachment).filter(Boolean)
      : [];

    // Never share a selected logo or photo by an ambiguous imported ID.
    const seen = new Set();
    for (const attachment of base.attachments) {
      if (seen.has(attachment.id)) {
        if (base.proposal.logo === attachment.id) base.proposal.logo = '';
        base.proposal.photos = base.proposal.photos.filter(id => id !== attachment.id);
        while (seen.has(attachment.id)) attachment.id += '-copy';
      }
      seen.add(attachment.id);
    }
    base.codeRefs = Array.isArray(raw.codeRefs)
      ? raw.codeRefs
          .filter((r) => r && typeof r === 'object')
          .map((r) => ({
            code: String(r.code || ''),
            section: String(r.section || ''),
            title: String(r.title || ''),
            summary: String(r.summary || ''),
          }))
      : [];

    return base;
  }

  // ── Unified Estimate Calculation Waterfall ──

  function computeItemLine(item, pricing) {
    const qty = clampNum(item?.qty, 0, 1000000, 0);
    const unitPrice = clampNum(item?.unitPrice, 0, 10000000, 0);
    const base = qty * unitPrice;

    const markupOn = Boolean(pricing?.markup?.enabled);
    const markupRate = markupOn
      ? pricing.markup.perItemOverride && item?.markup !== null && item?.markup !== undefined
        ? clampNum(item.markup, 0, 500, pricing.markup.rate)
        : clampNum(pricing.markup.rate, 0, 500, 0)
      : 0;

    // Avoid double-counting waste on items generated by calculators that already baked waste in
    const wasteOn = Boolean(pricing?.waste?.enabled) && !item?.includesWaste;
    const wasteRate = wasteOn
      ? pricing.waste.perItemOverride && item?.waste !== null && item?.waste !== undefined
        ? clampNum(item.waste, 0, 100, pricing.waste.rate)
        : clampNum(pricing.waste.rate, 0, 100, 0)
      : 0;

    const markupAmount = base * (markupRate / 100);
    const wasteAmount = base * (wasteRate / 100);
    const total = base + markupAmount + wasteAmount;

    return {
      base,
      markupRate,
      markupAmount,
      wasteRate,
      wasteAmount,
      total,
    };
  }

  function computeEstimate(state) {
    const s = state || createDefaultState();
    const p = s.pricing || createDefaultState().pricing;
    const sec = s.sections || createDefaultState().sections;

    let materialsSubtotal = 0;
    let markupAmount = 0;
    let wasteAmount = 0;
    const itemBreakdowns = [];

    for (const item of s.items || []) {
      const line = computeItemLine(item, p);
      materialsSubtotal += line.base;
      markupAmount += line.markupAmount;
      wasteAmount += line.wasteAmount;
      itemBreakdowns.push({ id: item.id, ...line });
    }

    const materialsTotal = materialsSubtotal + markupAmount + wasteAmount;

    const laborHours = clampNum(p.labor?.hours, 0, 100000, 0);
    const hourlyRate = clampNum(p.labor?.rate, 0, 1000, 75);
    const laborTotal = p.labor?.enabled !== false ? laborHours * hourlyRate : 0;

    const subsTotal =
      sec.subcontractors?.enabled !== false
        ? (s.subcontractors || []).reduce((sum, x) => sum + clampNum(x.cost, 0, 10000000, 0), 0)
        : 0;
    const equipTotal =
      sec.equipment?.enabled !== false
        ? (s.equipment || []).reduce((sum, x) => sum + clampNum(x.cost, 0, 10000000, 0), 0)
        : 0;
    const permitsTotal =
      sec.permits?.enabled !== false
        ? (s.permits || []).reduce((sum, x) => sum + clampNum(x.cost, 0, 10000000, 0), 0)
        : 0;

    const directSubtotal = materialsTotal + laborTotal + subsTotal + equipTotal + permitsTotal;

    const overheadRate = clampNum(p.overhead?.rate, 0, 200, 0);
    const overheadAmount = p.overhead?.enabled ? directSubtotal * (overheadRate / 100) : 0;

    const profitBase = directSubtotal + overheadAmount;
    const profitRate = clampNum(p.profit?.rate, 0, 99.9, 0);
    const profitMode = p.profit?.calcMode === 'margin' ? 'margin' : 'markup';
    let profitAmount = 0;
    if (p.profit?.enabled && profitRate > 0) {
      if (profitMode === 'margin') {
        profitAmount = profitRate < 100 ? profitBase / (1 - profitRate / 100) - profitBase : 0;
      } else {
        profitAmount = profitBase * (profitRate / 100);
      }
    }

    const preCustomSubtotal = profitBase + profitAmount;

    const customFeesBreakdown = (s.customFees || []).map((fee) => {
      const enabled = fee?.enabled !== false;
      const val = clampNum(fee?.value, 0, 10000000, 0);
      let amount = 0;
      if (enabled) {
        if (fee?.type === 'percent') {
          const base = fee?.appliesTo === 'direct' ? directSubtotal : preCustomSubtotal;
          amount = base * (val / 100);
        } else {
          amount = val;
        }
      }
      return {
        id: fee.id,
        label: fee.label,
        enabled,
        type: fee.type === 'percent' ? 'percent' : 'fixed',
        value: val,
        appliesTo: fee.appliesTo === 'direct' ? 'direct' : 'subtotal',
        amount,
      };
    });

    const customFeesTotal = customFeesBreakdown.reduce((sum, f) => sum + f.amount, 0);
    const subtotalBeforeDiscount = preCustomSubtotal + customFeesTotal;

    let discountAmount = 0;
    if (p.discount?.enabled) {
      const dVal = clampNum(p.discount.value, 0, 10000000, 0);
      if (p.discount.type === 'fixed') {
        discountAmount = Math.min(dVal, subtotalBeforeDiscount);
      } else {
        discountAmount = subtotalBeforeDiscount * (Math.min(dVal, 100) / 100);
      }
    }

    const subtotalAfterDiscount = Math.max(0, subtotalBeforeDiscount - discountAmount);

    let taxAmount = 0;
    if (p.tax?.enabled) {
      const taxRate = clampNum(p.tax.rate, 0, 30, 0);
      const appliesTo = p.tax.appliesTo || 'materials_after_discount';
      let taxableBase = 0;
      if (appliesTo === 'subtotal') {
        taxableBase = subtotalAfterDiscount;
      } else if (appliesTo === 'materials') {
        taxableBase = materialsTotal;
      } else {
        // 'materials_after_discount': reduce materials proportionally if discount applied
        if (subtotalBeforeDiscount > 0 && discountAmount > 0) {
          const ratio = subtotalAfterDiscount / subtotalBeforeDiscount;
          taxableBase = Math.max(0, materialsTotal * ratio);
        } else {
          taxableBase = materialsTotal;
        }
      }
      taxAmount = taxableBase * (taxRate / 100);
    }

    const baseEstimateTotal = subtotalAfterDiscount + taxAmount;

    const approvedChangeOrdersTotal =
      sec.changeOrders?.enabled !== false
        ? (s.changeOrders || [])
            .filter((c) => c.status === 'approved')
            .reduce((sum, c) => sum + clampNum(c.amount, 0, 10000000, 0), 0)
        : 0;

    const grandTotal = baseEstimateTotal + approvedChangeOrdersTotal;

    return {
      itemBreakdowns,
      materialsSubtotal,
      markupAmount,
      wasteAmount,
      materialsTotal,
      laborHours,
      hourlyRate,
      laborTotal,
      subsTotal,
      equipTotal,
      permitsTotal,
      directSubtotal,
      overheadAmount,
      profitAmount,
      customFeesBreakdown,
      customFeesTotal,
      subtotalBeforeDiscount,
      discountAmount,
      subtotalAfterDiscount,
      taxAmount,
      baseEstimateTotal,
      approvedChangeOrdersTotal,
      grandTotal,
    };
  }

  // ── Pure Trade Calculators ──

  const DRYWALL_PRICES = { 32: 15.98, 36: 18.48, 40: 20.98 };

  function calcDrywall(params) {
    const width = clampNum(params?.width, 0, 10000, 0);
    const length = clampNum(params?.length, 0, 10000, 0);
    const height = clampNum(params?.height, 0, 100, 0);
    const sheetSqft = [32, 36, 40].includes(Number(params?.sheetSqft)) ? Number(params.sheetSqft) : 32;
    const wastePct = clampNum(params?.wastePct, 0, 100, 0);
    const openings = clampNum(params?.openings, 0, 500, 0);
    const includeCeiling = params?.includeCeiling !== false;

    const wallArea = 2 * (width + length) * height;
    const ceilingArea = includeCeiling ? width * length : 0;
    const netArea = Math.max(0, wallArea + ceilingArea - openings * 21);
    const totalArea = (netArea * (100 + wastePct)) / 100;
    const sheets = totalArea > 0 ? safeCeil(totalArea / sheetSqft) : 0;
    const unitPrice = DRYWALL_PRICES[sheetSqft] || 15.98;
    const totalCost = sheets * unitPrice;

    const label = sheetSqft === 32 ? '4x8' : sheetSqft === 36 ? '4x9' : '4x10';
    return {
      sheets,
      unitPrice,
      totalCost,
      sheetLabel: label,
      itemName: `${label} Drywall Sheet`,
      unit: 'sheet',
      includesWaste: wastePct > 0,
    };
  }

  function calcConcrete(params) {
    const length = clampNum(params?.length, 0, 10000, 0);
    const width = clampNum(params?.width, 0, 10000, 0);
    const depthInches = clampNum(params?.depthInches, 0, 120, 0);

    const cuFt = length * width * (depthInches / 12);
    const cuYd = cuFt / 27;
    const bags80lb = cuFt > 0 ? safeCeil(cuFt / 0.6) : 0;
    const bagPrice = 6.98;
    const totalCost = bags80lb * bagPrice;

    return {
      cuYd: Number(cuYd.toFixed(2)),
      bags80lb,
      bagPrice,
      totalCost,
      itemName: 'Concrete Mix (80lb bag)',
      unit: 'bag',
      includesWaste: false,
    };
  }

  function calcLumber(params) {
    const wallLength = clampNum(params?.wallLength, 0, 10000, 0);
    const spacingIn = Number(params?.spacingIn) === 24 ? 24 : 16;
    const numWalls = clampNum(params?.numWalls, 0, 1000, 0);

    if (wallLength <= 0 || numWalls <= 0) {
      return {
        studs: 0,
        plates: 0,
        studPrice: 3.98,
        platePrice: 4.48,
        totalCost: 0,
      };
    }

    const studsPerWall = safeCeil((wallLength * 12) / spacingIn) + 1;
    const studs = studsPerWall * numWalls;
    const plates = safeCeil((wallLength * 3) / 8) * numWalls; // bottom + double top plate (8ft lengths)
    const studPrice = 3.98;
    const platePrice = 4.48;
    const totalCost = studs * studPrice + plates * platePrice;

    return {
      studs,
      plates,
      studPrice,
      platePrice,
      totalCost,
    };
  }

  function calcPaint(params) {
    const width = clampNum(params?.width, 0, 10000, 0);
    const length = clampNum(params?.length, 0, 10000, 0);
    const height = clampNum(params?.height, 0, 100, 0);
    const windows = clampNum(params?.windows, 0, 500, 0);
    const doors = clampNum(params?.doors, 0, 500, 0);
    const coats = clampNum(params?.coats, 1, 10, 2);
    const includeCeiling = params?.includeCeiling !== false;

    const wallArea = 2 * (width + length) * height;
    const ceilingArea = includeCeiling ? width * length : 0;
    const netArea = Math.max(0, wallArea + ceilingArea - windows * 15 - doors * 21);
    const gallons = netArea > 0 ? safeCeil((netArea * coats) / 350) : 0;
    const unitPrice = 42.98;
    const totalCost = gallons * unitPrice;

    return {
      gallons,
      unitPrice,
      totalCost,
      itemName: 'Interior Paint (1 gal)',
      unit: 'gal',
      includesWaste: false,
    };
  }

  function calcFlooring(params) {
    const width = clampNum(params?.width, 0, 10000, 0);
    const length = clampNum(params?.length, 0, 10000, 0);
    const wastePct = clampNum(params?.wastePct, 0, 100, 0);
    const unitPrice = clampNum(params?.unitPrice, 0, 10000, 0);
    const name = String(params?.name || 'Flooring Material').trim() || 'Flooring Material';

    const baseSqft = width * length;
    const totalSqft = safeCeil((baseSqft * (100 + wastePct)) / 100);
    const totalCost = totalSqft * unitPrice;

    return {
      totalSqft,
      unitPrice,
      totalCost,
      itemName: name,
      unit: 'sqft',
      includesWaste: wastePct > 0,
    };
  }

  return {
    DEFAULT_APP_SETTINGS,
    escapeHtml,
    escapeAttr,
    escapeMd,
    escapeMdLine,
    escapeYaml,
    safeCeil,
    getLocalDateISO,
    formatUSDate,
    formatUSTimestamp,
    formatCurrency,
    clampNum,
    isSafeImageDataUri,
    sanitizeAttachment,
    createDefaultState,
    normalizeEstimateState,
    computeItemLine,
    computeEstimate,
    calcDrywall,
    calcConcrete,
    calcLumber,
    calcPaint,
    calcFlooring,
  };
});
