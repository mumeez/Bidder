import test from 'node:test';
import assert from 'node:assert/strict';
import proposal from '../proposal.js';
import P from '../pricing.js';

function sample() {
  const state = P.createDefaultState();
  state.items.push({name:'Oak <b>', qty:185, unitPrice:3.99, unit:'sqft'});
  state.notes = 'Private note';
  state.proposal = proposal.normalize({
    number:'24A', terms:'<script>x</script>', options:[{label:'Upgrade', amount:145}],
    expenses:[{label:'Secret expense', amount:800}], payments:[{label:'Deposit', amount:200}]
  });
  return state;
}

test('Client documents reconcile the flooring total, protect private fields and escape user content', () => {
  const state = sample();
  for (const layout of ['detail','summary']) {
    state.proposal.layout = layout;
    const html = proposal.render(state, {showInternalInClientExport:true}, false, P);
    assert.match(html, /\$811\.97/);
    assert.match(html, /\$611\.97/);
    assert.match(html, /Upgrade/);
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /Private note|Secret expense|Markup|\$4\.39|\$3\.99|<script>|INTERNAL/);
    assert.equal(html.includes('Oak &lt;b&gt;'), layout === 'detail');
  }
  const worksheet = proposal.render(state, {}, true, P);
  for (const text of ['INTERNAL','Private note','Secret expense','$3.99']) assert.ok(worksheet.includes(text));
});

test('Proposals safely normalize old jobs and validate payment schedules', () => {
  assert.equal(proposal.normalize().revision, 1);
  assert.deepEqual(proposal.normalize({expenses:[null,{}, {amount:-5}]}).expenses, []);
  const state = sample();
  assert.equal(proposal.costs(state,P).variance, -61.85);
  state.proposal.payments.push({label:'Extra',amount:700});
  assert.throws(() => proposal.render(state, {}, false, P), /payments/i);
});

test('Only selected images can reach client output', () => {
  const state = sample();
  const data = 'data:image/png;base64,YWJj';
  state.attachments.push({id:'a',data}, {id:'b',data:'javascript:bad'});
  assert.ok(!proposal.render(state,{},false,P).includes(data));
  state.proposal.photos = ['a','b'];
  const html = proposal.render(state,{},false,P);
  assert.ok(html.includes(data));
  assert.ok(!html.includes('javascript:bad'));
});

test('Numbering reserves previous revisions and trash without counting custom references', () => {
  assert.equal(proposal.nextNumber([]), '1001');
  assert.equal(proposal.nextNumber([{}, {proposal:{number:'A-01'}}, {proposal:{number:'1050'},trashed:true}]), '1051');
  const state = P.normalizeEstimateState(JSON.parse(JSON.stringify(sample())));
  assert.equal(state.proposal.number, '24A');
  assert.equal(state.proposal.options.length, 1);
});

test('Fractional cents on multiple lines are reconciled against the original quote', () => {
  const state = sample();
  state.items = [{qty:1,unitPrice:0.05},{qty:1,unitPrice:0.05}];
  state.proposal.payments = [];
  const html = proposal.render(state,{},false,P);
  assert.match(html,/Line rounding/);
  assert.match(html,/−\$0.01/);
  assert.match(html,/\$0.11/);
});

test('duplicate attachment IDs cannot silently include other photos in a proposal', () => {
  const state = sample();
  const data = 'data:image/png;base64,YWJj';
  state.attachments = [{id:'a',data},{id:'a',data}];
  state.proposal.logo = 'a';
  state.proposal.photos = ['a'];
  const job = P.normalizeEstimateState(state);
  assert.equal(new Set(job.attachments.map(x=>x.id)).size,2);
  assert.ok(!proposal.render(job,{},false,P).includes(data));
});

test('Obsidian Markdown export includes proposal metadata, rooms, upgrades, payments and variance', () => {
  const state = sample();
  state.projectName = 'Kitchen "Remodel"\nPhase 1';
  state.items[0].room = 'Kitchen';
  state.items[0].category = 'Flooring';
  state.proposal.validUntil = '2027-01-15';
  const md = proposal.renderMarkdown(state, P);
  assert.match(md, /estimate_number: "24A"/);
  assert.match(md, /revision: 1/);
  assert.match(md, /valid_until: "2027-01-15"/);
  assert.match(md, /\| Kitchen \| Flooring \| Oak <b> \|/);
  assert.match(md, /## Optional Upgrades/);
  assert.match(md, /\| Upgrade \| \$145\.00 \|/);
  assert.match(md, /## Payment Schedule/);
  assert.match(md, /\| Deposit \| \$200\.00 \|/);
  assert.match(md, /\| On completion \| \$611\.97 \|/);
  assert.match(md, /## Private Notes/);
  assert.match(md, /## Actual Expenses & Variance/);
  assert.match(md, /\| Secret expense \| \$800\.00 \|/);
});
