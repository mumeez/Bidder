// Personal library. Keep reusable parts separate from named estimates and drafts.
(function () {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const P = node ? require('./pricing.js') : window.BidderPricing;
  const key = 'bidder-library-v1';
  const kinds = ['material', 'assembly', 'template'];
  const uid = () => 'item-' + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join('-');
  const esc = P.escapeHtml;
  const validText = v => typeof v === 'string' && v.trim().length > 0;
  const within = (v, max) => Number.isFinite(v) && v >= 0 && v <= max;
  let app, card, records = [], kind = 'material', editing = null;

  function prepare(raw) {
    if (!validText(raw?.id) || !validText(raw.name) || !kinds.includes(raw.kind) ||
        !Array.isArray(raw.items) || (raw.kind === 'material' && raw.items.length !== 1) ||
        raw.items.some(i => !validText(i?.name) || !within(i.qty, 1000000) || !within(i.unitPrice, 10000000))) {
      throw Error('Check library names, quantities and costs.');
    }
    if (raw.kind === 'assembly' && (!within(raw.hours, 100000) || (!raw.items.length && !raw.hours))) {
      throw Error('Select at least one item or enter labor hours.');
    }
    if (raw.kind === 'template' && !raw.pricing?.labor) throw Error('Missing template pricing.');
    // Only normalized items and standard pricing can cross the job boundary.
    const {items, pricing} = P.normalizeEstimateState({items:raw.items, pricing:raw.pricing});
    items.forEach((item, index) => { item.id = String(index); });
    const entry = {id:raw.id, name:raw.name.trim(), kind:raw.kind, items,
      updated: typeof raw.updated === 'string' ? raw.updated : '', favorite:raw.favorite === true};
    if (raw.kind === 'material') {
      entry.supplier = String(raw.supplier || '');
      items[0].name = entry.name;
    } else if (raw.kind === 'template') {
      entry.pricing = pricing;
      entry.advancedMode = !!raw.advancedMode;
    } else entry.hours = raw.hours;
    return entry;
  }

  function instantiate(entry, factor = 1) {
    const copy = prepare(entry);
    if (!factor || !within(factor, 1000000)) throw Error('Enter a positive quantity up to 1,000,000.');
    for (const item of copy.items) {
      item.id = uid();
      item.qty = Number((item.qty * factor).toFixed(8));
      if (!within(item.qty, 1000000)) throw Error('Result exceeds the item quantity limit.');
    }
    if (entry.kind === 'template') return {items:copy.items, pricing:copy.pricing, advancedMode:copy.advancedMode};
    const hours = Number(((copy.hours || 0) * factor).toFixed(8));
    if (!within(hours,100000)) throw Error('Result exceeds the labor limit.');
    return {items:copy.items, hours};
  }

  function validate(list) {
    if (!Array.isArray(list) || new Set(list.map(r => r?.id)).size !== list.length) throw Error('Invalid library.');
    return list.map(prepare);
  }

  function backup() {
    const raw = localStorage.getItem(key);
    return raw === null ? [] : validate(JSON.parse(raw));
  }

  function importBackup(raw) {
    if (raw === undefined) return true;
    try {
      const current = backup();
      const ids = new Set(current.map(r => r.id));
      const merged = current.concat(validate(raw).filter(r => !ids.has(r.id)));
      localStorage.setItem(key, JSON.stringify(merged));
      records = merged;
      if (card) sync();
      return true;
    } catch {
      return false;
    }
  }

  function persist(next, resetForm = true) {
    if (JSON.stringify(backup()) !== JSON.stringify(records)) throw Error('Library changed. Reopen the tab before saving.');
    const clean = validate(next);
    try { localStorage.setItem(key, JSON.stringify(clean)); }
    catch { throw Error('Library save failed. Check local storage space.'); }
    records = clean;
    if (resetForm) {
      editing = null;
      renderForm();
    }
    renderList();
  }

  function init(api) {
    app = api;
    card = document.getElementById('library-card');
    card.innerHTML = `
      <div class="card-header"><h2>Library</h2>
        <select aria-label="Library collection" id="lib-kind">
          <option value="material">Price book</option>
          <option value="assembly">Assemblies</option>
          <option value="template">Templates</option>
        </select>
      </div>
      <div class="card-body">
        <form id="lib-form"></form>
        <input id="lib-search" type="text" aria-label="Search library" placeholder="Search this collection…">
        <div id="lib-list"></div>
      </div>`;
    el('kind').onchange = () => {
      kind = el('kind').value;
      el('search').value = '';
      sync();
    };
    el('search').oninput = renderList;
    el('form').onsubmit = e => {
      e.preventDefault();
      attempt(() => save(new FormData(e.target)));
    };
    card.addEventListener('click', event => {
      const btn = event.target.closest('[data-lib]');
      if (btn) attempt(() => handle(btn));
    });
    sync();
  }

  const el = name => document.getElementById('lib-' + name);
  function attempt(action) {
    try { action(); }
    catch (err) { app.showToast(err.message); }
  }
  function sync() {
    if (!card) return;
    editing = null;
    try { records = backup(); }
    catch {
      el('form').replaceChildren();
      el('list').textContent = 'Cannot read the library. Existing records are protected.';
      records = [];
      return;
    }
    renderForm();
    renderList();
  }
  function renderForm() {
    const s = app.getState();
    const assemble = kind === 'assembly';
    const item = editing?.items[0];
    const text = (name,label,value='',required='') =>
      `<label class="form-group">${label}<input type="text" name="${name}" value="${esc(value)}" ${required}></label>`;
    let extra;
    if (kind === 'material') {
      extra = `${text('category','Category',item?.category || 'General')}
        ${text('supplier','Supplier',editing?.supplier)}
        ${text('unit','Unit',item?.unit || 'ea','required')}
        <label class="form-group">Unit cost ($)<input type="number" name="price" required min="0" max="10000000" step="any" value="${item?.unitPrice ?? ''}"></label>`;
    } else if (assemble) {
      extra = `<label class="form-group">Labor hours per assembly
          <input type="number" name="hours" min="0" max="100000" step="any" required value="${s.pricing.labor.enabled ? s.pricing.labor.hours : 0}"></label>
        <fieldset><legend>Include from this estimate</legend>
        ${s.items.map(i => `<label><input name="lines" type="checkbox" value="${esc(i.id)}" checked>
          ${esc(i.name)} · ${esc(i.qty)} ${esc(i.unit)}</label>`).join('') || 'Add materials in Estimate or save labor only.'}
        </fieldset>
        <small>Each copy adds these quantities and hours at the destination job’s labor rate.</small>`;
    } else {
      extra = `<small>Start another job with these ${s.items.length} line items and current pricing, including labor. Customer details, notes, files, other costs and custom fees stay with this job.</small>`;
    }
    el('form').innerHTML = `${text('name', kind === 'material' ? 'Material name' : assemble ? 'Assembly name' : 'Template name', editing?.name, 'required')}
      ${extra}
      <button class="btn btn-primary" type="submit">${editing ? 'Save changes' : 'Save ' + kind}</button>
      ${editing ? '<button type="button" class="btn" data-lib="cancel">Cancel</button>' : ''}`;
  }

  function save(data) {
    const s = app.getState();
    const record = {id:editing?.id || uid(), kind, name:data.get('name'), updated:P.getLocalDateISO(), favorite:editing?.favorite};
    if (kind === 'material') {
      record.supplier = data.get('supplier').trim();
      record.items = [{id:record.id, name:record.name, category:data.get('category').trim(), unit:data.get('unit').trim(),
        qty:1, unitPrice:Number(data.get('price'))}];
      if (!record.items[0].unit) throw Error('Enter a unit.');
    } else if (kind === 'assembly') {
      record.items = data.getAll('lines').map(id => s.items.find(item => item.id === id));
      record.hours = Number(data.get('hours'));
    } else {
      record.items = s.items;
      record.pricing = s.pricing;
      record.advancedMode = s.advancedMode;
    }
    el('search').value = '';
    persist([record, ...records.filter(r => r.id !== record.id)]);
    app.showToast('Saved to your library.');
  }

  function renderList() {
    const query = el('search').value.trim().toLowerCase();
    const rows = records.filter(r => r.kind === kind && [r.name,r.supplier,...r.items.map(i => i.name + ' ' + i.category)]
      .join(' ').toLowerCase().includes(query)).sort((a,b) => Number(b.favorite) - Number(a.favorite));
    el('list').innerHTML = rows.map(r => {
      const m = r.items[0];
      const info = kind === 'material'
        ? [m.category, P.formatCurrency(m.unitPrice) + ' / ' + m.unit, r.supplier, r.updated].filter(Boolean).join(' · ')
        : r.items.length + ' items · ' + (r.hours ?? (r.pricing.labor.enabled ? r.pricing.labor.hours : 0)) + ' h';
      return `<div class="lib-entry" data-key="${esc(r.id)}">
        <button type="button" class="btn btn-sm" data-lib="star" aria-label="Favorite ${esc(r.name)}" aria-pressed="${r.favorite}">${r.favorite ? '★' : '☆'}</button>
        <div class="lib-name"><strong>${esc(r.name)}</strong><small>${esc(info)}</small>
          ${kind !== 'material' && r.items.length ? `<details><summary>Included items</summary>${r.items.map(i=>`<small>${esc(i.name)} · ${i.qty} ${esc(i.unit)} × ${P.formatCurrency(i.unitPrice)}</small>`).join('')}</details>` : ''}
        </div>
        ${kind === 'template' ? '' : `<label>Qty <input type="number" min="0" step="any" value="1" aria-label="Quantity for ${esc(r.name)}"></label>`}
        <button type="button" class="btn btn-sm btn-primary" data-lib="add">${kind === 'template' ? 'Start new estimate' : '+ Add'}</button>
        ${kind === 'material' ? '<button type="button" class="btn btn-sm" data-lib="edit">Edit</button>' : ''}
        <button type="button" class="btn btn-sm" data-lib="remove">Remove</button>
      </div>`;
    }).join('') || (query ? 'No matches.' : 'Nothing saved in this collection yet.');
  }

  function handle(btn) {
    const row = btn.closest('.lib-entry');
    const r = records.find(record => record.id === row?.dataset.key);
    switch (btn.dataset.lib) {
      case 'cancel':
      case 'edit':
        editing = r || null;
        renderForm();
        el('form').elements.namedItem('name').focus();
        break;
      case 'remove':
        if (confirm('Remove “' + r.name + '” from your library? Existing estimates will stay unchanged.')) {
          persist(records.filter(record => record !== r), editing?.id === r.id);
        }
        break;
      case 'star':
        persist(records.map(record => record === r ? {...r, favorite:!r.favorite} : record), false);
        if (editing) editing = records.find(record => record.id === editing.id);
        break;
      case 'add': {
        if (r.kind === 'template') return app.applyTemplate(instantiate(r));
        const s = app.getState();
        const {items,hours} = instantiate(r, Number(row.querySelector('input').value));
        const labor = s.pricing.labor;
        if (hours && !labor.enabled) throw Error('Enable labor in the estimate before adding this assembly.');
        if (labor.hours + hours > 100000) throw Error('This assembly exceeds the labor hour limit.');
        s.items = s.items.concat(items);
        labor.hours = Number((labor.hours + hours).toFixed(8));
        app.refresh();
        break;
      }
    }
  }

  const api = {init, sync, backup, importBackup};
  if (node) module.exports = {...api, prepare, instantiate};
  else window.BidderLibrary = api;
})();
