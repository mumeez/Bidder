/* Proposal data is stored with its estimate. Private costs never enter the client document. */
(function () {
  'use strict';

  const array = value => Array.isArray(value) ? value : [];
  // Match formatCurrency's two-decimal, half-away-from-zero display for both signs.
  const fixed = new Intl.NumberFormat('en-US', {useGrouping:false, minimumFractionDigits:2, maximumFractionDigits:2});
  const cents = amount => Number(fixed.format(amount).replace('.', ''));
  function nextNumber(records) {
    const maximum = records.reduce((last, record) => {
      const n = String(record?.proposal?.number || '');
      return /^\d{1,14}$/.test(n) ? Math.max(last,Number(n)) : last;
    },1000);
    return String(maximum+1);
  }
  const sum = rows => rows.reduce((total, row) => total + cents(row.amount), 0);
  function normalize(value) {
    const raw = value || {};
    function rows(list) {
      return array(list).filter(r => typeof r?.label === 'string' && r.label.trim() &&
        Number.isFinite(r.amount) && r.amount > 0 && r.amount <= 1e7)
        .map(r => ({label:r.label.trim(), amount:cents(r.amount) / 100}));
    }
    return {
      number: String(raw.number || ''),
      revision: Number.isSafeInteger(raw.revision) && raw.revision > 0 ? raw.revision : 1,
      validUntil: /^\d{4}-\d\d-\d\d$/.test(raw.validUntil) ? raw.validUntil : '',
      layout: raw.layout === 'summary' ? 'summary' : 'detail',
      logo: String(raw.logo || ''),
      photos: array(raw.photos).map(String),
      terms: String(raw.terms || ''),
      signature: raw.signature !== false,
      footer: raw.footer !== false,
      options: rows(raw.options),
      payments: rows(raw.payments),
      expenses: rows(raw.expenses)
    };
  }

  function costs(state, P) {
    const c = P.computeEstimate(state);
    const budget = cents(c.materialsSubtotal + c.wasteAmount + c.laborTotal + c.subsTotal + c.equipTotal + c.permitsTotal);
    const actual = sum(state.proposal.expenses);
    return {budget:budget / 100, actual:actual / 100, variance:(budget - actual) / 100};
  }

  function render(state, settings, internal, P) {
    const p = normalize(state.proposal);
    const c = P.computeEstimate(state);
    const e = P.escapeHtml;
    const money = P.formatCurrency;
    const balance = cents(c.grandTotal) - sum(p.payments);
    if (!internal && balance < 0) throw new Error('Scheduled payments exceed the total. Adjust them in Proposal.');
    if (!internal && p.validUntil && p.validUntil < state.estimateDate) throw new Error('Choose a validity date on or after the estimate date in Proposal.');

    const title = state.projectName.trim() || 'Construction estimate';
    const contact = fields => fields.filter(Boolean).map(e).join(' · ');
    const images = state.attachments.filter(a => P.isSafeImageDataUri(a.data));
    const logo = images.find(a => a.id === p.logo);
    const photos = images.filter(a => p.photos.includes(a.id));
    const detail = internal || p.layout === 'detail';
    let lineRows = detail ? state.items.map((item,i) => {
      const line = c.itemBreakdowns[i];
      return `<tr><td>${e(item.name)}<small>${contact([item.room,item.category])}</small></td>
        <td class="num">${e(item.qty)} ${e(item.unit)}</td>
        ${internal ? `<td class="num">${money(item.unitPrice)}</td><td class="num">${line.markupRate}%</td><td class="num">${line.wasteRate}%</td>` : ''}
        <td class="num">${money(line.total)}</td></tr>`;
    }).join('') : '';
    if (lineRows) {
      const difference = cents(c.materialsTotal) - c.itemBreakdowns.reduce((n,line) => n+cents(line.total),0);
      if (difference) lineRows += `<tr><td colspan="${internal ? 5 : 2}">Line rounding</td><td class="num">${difference < 0 ? '−' : ''}${money(Math.abs(difference)/100)}</td></tr>`;
    }
    function row(label, value) {
      return `<tr><td>${e(label)}</td><td class="num">${value < 0 ? '−' : ''}${money(Math.abs(value))}</td></tr>`;
    }
    const summary = [];
    function add(label, amount) {
      if (amount) summary.push({label,amount});
    }
    if (internal) {
      add('Material cost', c.materialsSubtotal);
      add('Material markup', c.markupAmount);
      add('Waste', c.wasteAmount);
    } else add('Materials',c.materialsTotal);
    add(internal ? `Labor · ${c.laborHours} hr at ${money(c.hourlyRate)}/hr` : 'Labor',c.laborTotal);
    add('Subcontractors',c.subsTotal);
    add('Equipment',c.equipTotal);
    add('Permits and fees',c.permitsTotal);
    if (internal) {
      add('Overhead',c.overheadAmount);
      add('Profit',c.profitAmount);
    } else add('Project management and general conditions',c.overheadAmount + c.profitAmount);
    for (const fee of c.customFeesBreakdown) if (fee.enabled) add(fee.label,fee.amount);
    add('Discount',-c.discountAmount);
    add(`Sales tax (${state.pricing.tax.rate}%)`,c.taxAmount);
    add('Approved changes',c.approvedChangeOrdersTotal);
    const list = rows => rows.map(r => row(r.label,r.amount)).join('');
    const rounding = (cents(c.grandTotal) - sum(summary)) / 100;
    const breakdown = (heading, rows, tail = '') => rows.length ? `<h3>${heading}</h3><table>${list(rows)}${tail}</table>` : '';
    const note = (heading, text) => text.trim() ? `<h3>${heading}</h3><p>${e(text)}</p>` : '';
    const budget = internal ? costs(state,P) : null;

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${internal ? 'INTERNAL · ' : ''}${e(title)}</title>
<style>
body{margin:36px auto;padding:0 32px;max-width:840px;font:13px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;color:#1b2726;overflow-wrap:anywhere}
header,.identity,.sign{display:flex;justify-content:space-between;align-items:center;gap:18px}
header{border-bottom:3px solid #236455;padding-bottom:20px;margin-bottom:20px}
header img{max-width:90px;max-height:72px}
header aside{text-align:right;flex-shrink:0}
small,footer{display:block;color:#54615f;font-size:12px}
h1{font-size:24px;margin:0;line-height:1.25}
h3{margin:20px 0 6px;font-size:14px;color:#236455;break-after:avoid}
p{white-space:pre-wrap;margin:4px 0}
table{width:100%;border-collapse:collapse;margin:10px 0 16px}
tr,.sign,.totals,img{break-inside:avoid}
th,td{border-bottom:1px solid #d2ddda;text-align:left;padding:6px 4px}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.totals{width:min(380px,100%);margin-left:auto}
.grand td{border-top:2px solid #236455;color:#194b40;font-size:18px;font-weight:bold}
.sign{margin-top:52px;padding-top:6px;border-top:1px solid}
.photo{width:45%;max-height:230px;object-fit:contain;margin:8px}
footer{margin-top:32px}
.watermark{position:fixed;top:42%;left:12%;font:bold 13vw sans-serif;color:rgba(149,33,15,.12);transform:rotate(-30deg)}
@media print{body{margin:0;padding:0;font-size:11px}}
</style></head><body>
${internal ? '<div class="watermark">INTERNAL</div><strong>INTERNAL · Private worksheet</strong>' : ''}
<header><div class="identity">${logo ? `<img src="${e(logo.data)}" alt="Company logo">` : ''}
<div><h1>${e(title)}</h1><strong>${e(settings.companyName)}</strong>
<small>${contact([settings.companyPhone,settings.companyEmail])}</small></div></div>
<aside><strong>Estimate ${p.number ? '#'+e(p.number) : ''} · Rev ${p.revision}</strong>
<small>${e(P.formatUSDate(state.estimateDate))}</small>
${p.validUntil ? 'Valid through '+e(P.formatUSDate(p.validUntil)) : ''}</aside></header>
<strong>${e(state.customerName)}</strong><small>${contact([state.customerPhone,state.customerEmail,state.customerAddress])}</small>
${note('Scope of work',state.projectNotes)}
${lineRows ? `<h3>Materials and line items</h3><table><thead><tr><th>Description</th><th class="num">Quantity</th>
${internal ? '<th class="num">Unit cost</th><th class="num">Markup</th><th class="num">Waste</th>' : ''}
<th class="num">Total</th></tr></thead><tbody>${lineRows}</tbody></table>` : ''}
<table class="totals">${list(summary)}${rounding ? row('Rounding',rounding) : ''}
<tr class="grand"><td>Total</td><td class="num">${money(c.grandTotal)}</td></tr></table>
${breakdown('Optional upgrades · excluded from total',p.options)}
${breakdown('Payment schedule',p.payments,balance > 0 ? row('On completion',balance/100) : '')}
${note('Terms and exclusions',p.terms)}
${photos.map(a => `<img class="photo" src="${e(a.data)}" alt="Project photo">`).join('')}
${internal ? note('Private notes', state.notes) + breakdown('Actual expenses',p.expenses,
  row('Direct cost budget',budget.budget)+row('Spent',budget.actual)+row('Remaining',budget.variance)) :
  p.signature ? '<div class="sign"><span>Accepted by · signature</span><span>Date</span></div>' : ''}
${p.footer ? '<footer>Prepared with Bidder</footer>' : ''}
</body></html>`;
  }

  function renderMarkdown(state, P) {
    const p = normalize(state.proposal);
    const c = P.computeEstimate(state);
    const money = P.formatCurrency;
    const title = (state.projectName || '').trim() || 'Untitled Estimate';
    const balance = cents(c.grandTotal) - sum(p.payments);

    const lines = [
      '---',
      `title: "${P.escapeYaml(title)}"`,
      ...(p.number ? [`estimate_number: "${P.escapeYaml(p.number)}"`] : []),
      `revision: ${p.revision}`,
      `client: "${P.escapeYaml(state.customerName || '')}"`,
      `date: "${P.escapeYaml(state.estimateDate)}"`,
      ...(p.validUntil ? [`valid_until: "${P.escapeYaml(p.validUntil)}"`] : []),
      `status: "${P.escapeYaml(state.projectStatus)}"`,
      `grand_total: ${c.grandTotal.toFixed(2)}`,
      'tags: [bidder, estimate, construction]',
      '---',
      '',
      `# ${P.escapeMdLine(title)}`,
      '',
      `- **Estimate:** ${p.number ? '#' + P.escapeMdLine(p.number) + ' · ' : ''}Rev ${p.revision}`,
      `- **Date:** ${P.formatUSDate(state.estimateDate)}`,
      ...(p.validUntil ? [`- **Valid Through:** ${P.formatUSDate(p.validUntil)}`] : []),
      `- **Client:** ${P.escapeMdLine(state.customerName || '—')}`,
      `- **Status:** ${P.escapeMdLine(state.projectStatus)}`,
      '',
      '## Materials & Line Items',
      '',
      '| Room | Category | Item | Qty | Unit | Unit Price | Total |',
      '| --- | --- | --- | ---: | --- | ---: | ---: |',
    ];

    for (const item of state.items || []) {
      const line = P.computeItemLine(item, state.pricing);
      lines.push(
        `| ${P.escapeMd(item.room || '—')} | ${P.escapeMd(item.category)} | ${P.escapeMd(item.name)} | ${item.qty} | ${P.escapeMd(item.unit)} | ${money(item.unitPrice)} | ${money(line.total)} |`
      );
    }

    lines.push('', '## Estimate Summary', '', '| Line | Amount |', '| --- | ---: |');
    lines.push(`| Materials Subtotal | ${money(c.materialsSubtotal)} |`);
    if (c.markupAmount > 0) lines.push(`| Markup (${state.pricing.markup.rate}%) | ${money(c.markupAmount)} |`);
    if (c.wasteAmount > 0) lines.push(`| Waste (${state.pricing.waste.rate}%) | ${money(c.wasteAmount)} |`);
    if (c.laborTotal > 0) lines.push(`| Labor (${c.laborHours}h @ ${money(c.hourlyRate)}/hr) | ${money(c.laborTotal)} |`);
    if (c.subsTotal > 0) lines.push(`| Subcontractors | ${money(c.subsTotal)} |`);
    if (c.equipTotal > 0) lines.push(`| Equipment | ${money(c.equipTotal)} |`);
    if (c.permitsTotal > 0) lines.push(`| Permits & Fees | ${money(c.permitsTotal)} |`);
    if (c.overheadAmount > 0) lines.push(`| Overhead (${state.pricing.overhead.rate}%) | ${money(c.overheadAmount)} |`);
    if (c.profitAmount > 0) lines.push(`| Profit (${state.pricing.profit.rate}% ${state.pricing.profit.calcMode}) | ${money(c.profitAmount)} |`);
    for (const f of c.customFeesBreakdown) {
      if (f.enabled && f.amount > 0) lines.push(`| ${P.escapeMd(f.label)} | ${money(f.amount)} |`);
    }
    if (c.discountAmount > 0) lines.push(`| Discount | -${money(c.discountAmount)} |`);
    if (c.taxAmount > 0) lines.push(`| Sales Tax (${state.pricing.tax.rate}%) | ${money(c.taxAmount)} |`);
    if (c.approvedChangeOrdersTotal > 0) lines.push(`| Approved Change Orders | ${money(c.approvedChangeOrdersTotal)} |`);
    lines.push(`| **Grand Total** | **${money(c.grandTotal)}** |`);

    if (p.options.length) {
      lines.push('', '## Optional Upgrades (Excluded from Total)', '', '| Upgrade | Amount |', '| --- | ---: |');
      for (const opt of p.options) {
        lines.push(`| ${P.escapeMd(opt.label)} | ${money(opt.amount)} |`);
      }
    }

    if (p.payments.length) {
      lines.push('', '## Payment Schedule', '', '| Milestone | Amount |', '| --- | ---: |');
      for (const pay of p.payments) {
        lines.push(`| ${P.escapeMd(pay.label)} | ${money(pay.amount)} |`);
      }
      if (balance > 0) {
        lines.push(`| On completion | ${money(balance / 100)} |`);
      }
    }

    if ((state.subcontractors || []).length) {
      lines.push('', '## Subcontractors', '', '| Trade | Cost | License |', '| --- | ---: | --- |');
      for (const s of state.subcontractors) {
        lines.push(`| ${P.escapeMd(s.name)} | ${money(s.cost)} | ${P.escapeMd(s.license || '—')} |`);
      }
    }

    if ((state.codeRefs || []).length) {
      lines.push('', '## California Building Code References', '', '| Code | Section | Title | Summary |', '| --- | --- | --- | --- |');
      for (const r of state.codeRefs) {
        lines.push(`| ${P.escapeMd(r.code)} | ${P.escapeMd(r.section)} | ${P.escapeMd(r.title)} | ${P.escapeMd(r.summary)} |`);
      }
    }

    if ((state.projectNotes || '').trim()) {
      lines.push('', '## Scope & Notes', '', state.projectNotes.trim());
    }

    if (p.terms.trim()) {
      lines.push('', '## Terms & Exclusions', '', p.terms.trim());
    }

    if ((state.notes || '').trim()) {
      lines.push('', '## Private Notes', '', state.notes.trim());
    }

    if (p.expenses.length) {
      const budget = costs(state, P);
      lines.push('', '## Actual Expenses & Variance', '', '| Expense | Amount |', '| --- | ---: |');
      for (const exp of p.expenses) {
        lines.push(`| ${P.escapeMd(exp.label)} | ${money(exp.amount)} |`);
      }
      lines.push(`| **Direct Cost Budget** | **${money(budget.budget)}** |`);
      lines.push(`| **Spent** | **${money(budget.actual)}** |`);
      lines.push(`| **Remaining** | **${budget.variance < 0 ? '-' : ''}${money(Math.abs(budget.variance))}** |`);
    }

    if ((state.attachments || []).length) {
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
    return lines.join('\n');
  }

  let ui, card, P, contacts;
  const fieldNames = {customerName:'customer-name', customerPhone:'customer-phone', customerEmail:'customer-email', customerAddress:'customer-address'};
  const groups = {
    options:['Optional upgrades', 'Upgrade name', 'Excluded from the total. Include moves an upgrade into fixed fees before discounts and tax.'],
    payments:['Payment schedule', 'Deposit or milestone', 'Enter fixed amounts. Any remaining balance is due on completion.'],
    expenses:['Actual expenses · private', 'Expense name', 'Direct costs include materials, waste, labor, subcontractors, equipment and permits.']
  };

  function init(callbacks) {
    ui = callbacks;
    P = window.BidderPricing;
    card = document.getElementById('proposal-card');
    card.innerHTML = `
      <div class="card-header"><h2>Client proposal</h2>
        <div class="row-actions"><button class="btn btn-sm" id="revise-proposal">New revision</button>
        <button class="btn btn-primary btn-sm" id="view-proposal">Preview</button></div>
      </div>
      <div class="card-body">
        <div class="form-row">
          <label class="form-group">Estimate number<input data-field="number" type="text" maxlength="64" placeholder="e.g. 1042"></label>
          <label class="form-group">Valid through<input data-field="validUntil" type="date"></label>
          <label class="form-group">Presentation<select data-field="layout">
            <option value="detail">Detailed proposal</option><option value="summary">Summary only</option>
          </select></label>
        </div>
        <div class="form-row">
          <label class="form-group">Reuse a saved customer<select id="proposal-contact"></select></label>
          <label class="form-group">Company logo from Files<select data-field="logo"></select></label>
        </div>
        <div id="proposal-photos"></div>
        <label class="form-group">Terms and exclusions<textarea data-field="terms" rows="3" placeholder="Work excluded, scheduling, payment terms…"></textarea></label>
        <div class="proposal-checks">
          <label><input type="checkbox" data-field="signature"> Acceptance line</label>
          <label><input type="checkbox" data-field="footer"> Bidder footer</label>
        </div>
        ${Object.entries(groups).map(([key,[heading,placeholder,help]]) => `
          <section class="proposal-group" data-group="${key}">
            <h3>${heading}</h3><p>${help}</p>
            <div class="proposal-entries"></div>
            <form class="proposal-entry">
              <input type="text" aria-label="${placeholder}" placeholder="${placeholder}" required>
              <input type="number" aria-label="${placeholder} amount" min="0.01" max="10000000" step="0.01" placeholder="$0.00" required>
              <button type="submit" class="btn btn-sm">+ Add</button>
            </form>
            <output></output>
          </section>`).join('')}
      </div>`;
    card.querySelector('#revise-proposal').addEventListener('click', () => ui.revise());
    card.querySelector('#view-proposal').addEventListener('click', () => document.getElementById('btn-print-preview').click());
    card.addEventListener('input', ({target}) => {
      const p = ui.getState().proposal;
      if (target.dataset.field) {
        p[target.dataset.field] = target.type === 'checkbox' ? target.checked : target.value;
      } else if (target.name === 'proposal-photo') {
        p.photos = [...card.querySelectorAll('[name="proposal-photo"]:checked')].map(el => el.value);
      } else return;
      ui.markDirty();
    });
    card.querySelector('#proposal-contact').addEventListener('change', ({target}) => {
      const contact = contacts[target.value];
      if (!contact) return;
      for (const [field,id] of Object.entries(fieldNames)) {
        const el = document.getElementById(id);
        ui.getState()[field] = el.value = contact[field];
      }
      ui.markDirty();
      target.value = '';
      ui.showToast('Customer details copied to Project.');
    });
    card.addEventListener('submit', event => {
      event.preventDefault();
      const form = event.target;
      const group = form.closest('[data-group]').dataset.group;
      const label = form.elements[0].value.trim();
      const amount = form.elements[1].valueAsNumber;
      if (!label) return ui.showToast('Enter a name.');
      if (!form.checkValidity()) return form.reportValidity();
      ui.getState().proposal[group].push({label,amount});
      form.reset();
      form.elements[0].focus();
      renderEntries();
      ui.markDirty();
    });
    card.addEventListener('click', e => {
      const btn = e.target.closest('button[data-row]');
      if (!btn) return;
      const state = ui.getState();
      const key = btn.closest('[data-group]').dataset.group;
      const [entry] = state.proposal[key].splice(Number(btn.dataset.row),1);
      if (btn.dataset.include) {
        state.customFees.push({id:'upgrade-'+ui.uid(), label:entry.label, value:entry.amount, type:'fixed', enabled:true, appliesTo:'subtotal'});
        ui.refresh();
      }
      renderEntries();
      ui.markDirty();
    });
  }

  function renderEntries() {
    const p = ui.getState().proposal;
    for (const key of Object.keys(groups)) {
      card.querySelector(`[data-group="${key}"] .proposal-entries`).innerHTML = p[key].map(({label,amount},i) =>
        `<div class="proposal-line"><span>${P.escapeHtml(label)}</span><strong>${P.formatCurrency(amount)}</strong>
        ${key === 'options' ? `<button class="btn btn-sm" data-row="${i}" data-include="yes">Include</button>` : ''}
        <button class="btn btn-sm btn-danger-ghost" data-row="${i}" aria-label="Remove ${P.escapeAttr(label)}">Remove</button></div>`).join('');
    }
    updateTotals();
  }

  function updateTotals() {
    if (!card || card.hidden) return;
    const state = ui.getState();
    const money = P.formatCurrency;
    const b = costs(state,P);
    const balance = cents(P.computeEstimate(state).grandTotal) - sum(state.proposal.payments);
    const out = card.querySelector('[data-group="payments"] output');
    out.textContent = balance < 0 ? 'Over total by '+money(-balance/100) :
      state.proposal.payments.length ? 'On completion · '+money(balance/100) : '';
    out.classList.toggle('over', balance < 0);
    card.querySelector('[data-group="expenses"] output').textContent =
      `Budget ${money(b.budget)} · Spent ${money(b.actual)} · ${money(Math.abs(b.variance))} ${b.variance < 0 ? 'over budget' : 'remaining'}`;
  }

  let priorState;
  function sync() {
    if (!card) return;
    const state = ui.getState(), p = state.proposal, e = P.escapeHtml;
    const saved = ui.getSavedEstimates();
    if (priorState !== state) {
      if (!p.number) p.number = nextNumber(saved);
      card.querySelectorAll('form').forEach(f => f.reset());
      priorState = state;
    }
    const images = state.attachments.filter(a => P.isSafeImageDataUri(a.data));
    card.querySelector('h2').textContent = 'Client proposal · Rev '+p.revision;
    card.querySelector('[data-field="logo"]').innerHTML = '<option value="">No logo</option>' +
      images.map(a => `<option value="${e(a.id)}">${e(a.name)}</option>`).join('');
    card.querySelector('#proposal-photos').innerHTML = images.length ?
      'Include project photos<div class="proposal-checks">'+images.map(a =>
        `<label><input type="checkbox" name="proposal-photo" value="${e(a.id)}" ${p.photos.includes(a.id) ? 'checked' : ''}> ${e(a.name)}</label>`).join('')+'</div>' :
      'Add a logo or project photos in Files. Set your company details in Settings.';
    for (const el of card.querySelectorAll('[data-field]')) {
      const value = p[el.dataset.field];
      if (el.type === 'checkbox') el.checked = value;
      else el.value = value;
    }
    const distinct = new Map();
    for (const item of saved) {
      if (item?.trashed || item?.deletedAt || !item?.customerName) continue;
      const contact = Object.fromEntries(Object.keys(fieldNames).map(k => [k,String(item[k] || '')]));
      distinct.set(JSON.stringify(contact),contact);
    }
    contacts = [...distinct.values()];
    card.querySelector('#proposal-contact').innerHTML = '<option value="">'+
      (contacts.length ? 'Choose customer…' : 'No saved customers')+'</option>'+
      contacts.map((c,i) => `<option value="${i}">${e([c.customerName,c.customerAddress,c.customerEmail,c.customerPhone].filter(Boolean).join(' · '))}</option>`).join('');
    renderEntries();
  }

  const api = {normalize, nextNumber, init, sync, updateTotals, render, renderMarkdown, costs};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.BidderProposal = api;
})();
