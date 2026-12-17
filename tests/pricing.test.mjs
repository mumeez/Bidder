import test from 'node:test';
import assert from 'node:assert/strict';
import pricing from '../pricing.js';

const {
  createDefaultState,
  normalizeEstimateState,
  computeEstimate,
  calcDrywall,
  calcConcrete,
  calcLumber,
  calcPaint,
  calcFlooring,
  escapeHtml,
  escapeMdLine,
  escapeYaml,
  formatUSDate,
  formatUSTimestamp,
  isSafeImageDataUri,
  sanitizeAttachment,
} = pricing;

test('Simple mode has ZERO hidden waste or profit inflation', () => {
  const s = createDefaultState();
  s.items.push({ id: '1', category: 'Lumber', name: 'Test Item', qty: 1, unitPrice: 100, unit: 'ea' });
  const res = computeEstimate(s);
  assert.equal(res.materialsSubtotal, 100);
  assert.equal(res.markupAmount, 10);
  assert.equal(res.wasteAmount, 0);
  assert.equal(res.overheadAmount, 0);
  assert.equal(res.profitAmount, 0);
  assert.equal(res.grandTotal, 110);
});

test('Toggling every fee on/off preserves its rate and zeroes contribution when off', () => {
  const s = createDefaultState();
  s.items.push({ id: '1', category: 'Lumber', name: 'Wood', qty: 2, unitPrice: 50, unit: 'ea' }); // $100

  // Turn markup off -> $100 total, rate still 10
  s.pricing.markup.enabled = false;
  assert.equal(computeEstimate(s).grandTotal, 100);
  assert.equal(s.pricing.markup.rate, 10);

  // Turn waste on (10%) + overhead on (10%) + profit on (20% markup)
  s.pricing.waste = { enabled: true, rate: 10, perItemOverride: false }; // +$10 -> $110 materials
  s.pricing.overhead = { enabled: true, rate: 10 }; // +$11 -> $121
  s.pricing.profit = { enabled: true, rate: 20, calcMode: 'markup' }; // +$24.20 -> $145.20
  const res = computeEstimate(s);
  assert.equal(res.materialsTotal, 110);
  assert.equal(res.overheadAmount, 11);
  assert.ok(Math.abs(res.profitAmount - 24.2) < 1e-9);
  assert.ok(Math.abs(res.grandTotal - 145.2) < 1e-9);

  // Switch profit to true margin (20% of final = cost / 0.8 - cost)
  s.pricing.profit.calcMode = 'margin';
  const resMargin = computeEstimate(s);
  assert.ok(Math.abs(resMargin.profitAmount - (121 / 0.8 - 121)) < 1e-9);
});

test('Discount (percent & fixed) and Tax (100% discount = $0 tax)', () => {
  const s = createDefaultState();
  s.pricing.markup.enabled = false;
  s.items.push({ id: '1', category: 'Tile', name: 'Tile', qty: 1, unitPrice: 200, unit: 'box' });
  s.pricing.tax = { enabled: true, rate: 10, appliesTo: 'materials_after_discount' };

  s.pricing.discount = { enabled: true, value: 100, type: 'percent' };
  const fullDisc = computeEstimate(s);
  assert.equal(fullDisc.discountAmount, 200);
  assert.equal(fullDisc.taxAmount, 0);
  assert.equal(fullDisc.grandTotal, 0);

  s.pricing.discount = { enabled: true, value: 50, type: 'fixed' };
  const fixedDisc = computeEstimate(s);
  assert.equal(fixedDisc.discountAmount, 50);
  assert.equal(fixedDisc.subtotalAfterDiscount, 150);
  assert.equal(fixedDisc.taxAmount, 15);
  assert.equal(fixedDisc.grandTotal, 165);
});

test('Custom fees (fixed & percent) and Approved Change Orders affect Grand Total', () => {
  const s = createDefaultState();
  s.pricing.markup.enabled = false;
  s.items.push({ id: '1', category: 'Concrete', name: 'Mix', qty: 1, unitPrice: 100, unit: 'lot' });
  s.customFees = [
    { id: 'f1', label: 'Dumpster', enabled: true, type: 'fixed', value: 150, appliesTo: 'subtotal' },
    { id: 'f2', label: 'Disabled Fee', enabled: false, type: 'fixed', value: 999, appliesTo: 'subtotal' },
    { id: 'f3', label: 'Admin', enabled: true, type: 'percent', value: 10, appliesTo: 'direct' },
  ];
  s.changeOrders = [
    { id: 'c1', desc: 'Extra outlet', amount: 250, status: 'approved', date: '2026-12-16' },
    { id: 'c2', desc: 'Pending skylight', amount: 800, status: 'pending', date: '2026-12-16' },
    { id: 'c3', desc: 'Rejected deck', amount: 1200, status: 'rejected', date: '2026-12-16' },
  ];

  const res = computeEstimate(s);
  assert.equal(res.customFeesTotal, 160); // 150 + 10% of 100
  assert.equal(res.approvedChangeOrdersTotal, 250);
  assert.equal(res.grandTotal, 510);
});

test('Legacy estimate migration & attachment XSS sanitization', () => {
  const legacy = {
    id: 'old-1',
    projectName: 'Bath',
    advancedMode: false,
    markupPercent: 15,
    wastePercent: 10,
    profitPercent: 20,
    taxEnabled: true,
    taxPercent: 8,
    items: [{ id: 'i1', name: 'Vanity', qty: 1, unitPrice: 500 }],
    attachments: [
      { id: 'a1', name: 'evil.svg', type: 'image/svg+xml', data: 'data:image/svg+xml;base64,PHN2Zz4=' },
      { id: 'a2', name: 'track.png', type: 'image/png', data: 'https://evil.example/pixel.png' },
      { id: 'a3', name: 'ok.png', type: 'image/png', data: 'data:image/png;base64,iVBORw0KGgo=' },
    ],
  };

  const migrated = normalizeEstimateState(legacy);
  assert.equal(migrated.pricing.markup.enabled, true);
  assert.equal(migrated.pricing.markup.rate, 15);
  assert.equal(migrated.pricing.waste.enabled, false);
  assert.equal(migrated.pricing.profit.enabled, false);
  assert.equal(migrated.pricing.tax.enabled, true);
  assert.equal(migrated.attachments.length, 1);
  assert.equal(migrated.attachments[0].name, 'ok.png');
  assert.equal(isSafeImageDataUri('data:image/svg+xml;base64,PHN2Zz4='), false);
});

test('Trade calculators: zero waste/price, lumber plates, negative clamp', () => {
  const dwZero = calcDrywall({ width: 10, length: 10, height: 8, sheetSqft: 32, wastePct: 0, openings: 100 });
  assert.equal(dwZero.sheets, 0);
  assert.equal(dwZero.totalCost, 0);
  assert.equal(dwZero.includesWaste, false);

  const lumZero = calcLumber({ wallLength: 0, spacingIn: 16, numWalls: 1 });
  assert.equal(lumZero.studs, 0);
  assert.equal(lumZero.plates, 0);

  const lum = calcLumber({ wallLength: 16, spacingIn: 16, numWalls: 1 });
  assert.equal(lum.studs, 13);
  assert.equal(lum.plates, 6);

  const flFree = calcFlooring({ width: 10, length: 10, wastePct: 0, unitPrice: 0, name: 'Reclaimed' });
  assert.equal(flFree.totalSqft, 100);
  assert.equal(flFree.totalCost, 0);
  assert.equal(flFree.includesWaste, false);

  const con = calcConcrete({ length: 10, width: 10, depthInches: 4 });
  assert.ok(con.cuYd > 1.2 && con.bags80lb > 50);

  const pt = calcPaint({ width: 12, length: 12, height: 8, windows: 2, doors: 1, coats: 2 });
  assert.ok(pt.gallons >= 3);
});

test('Escaping and US date/time formatting', () => {
  assert.equal(escapeHtml('<script>"x"</script>'), '&lt;script&gt;&quot;x&quot;&lt;/script&gt;');
  assert.equal(escapeYaml('Line "1"\nLine 2'), 'Line \\"1\\" Line 2');
  assert.equal(formatUSDate('2026-12-16', 'numeric'), '12/16/2026');
  assert.match(formatUSDate('2026-12-16'), /Dec 16, 2026/);
  const ts = formatUSTimestamp(new Date(2026, 11, 16, 16, 5));
  assert.match(ts, /4:05\sPM/);
  assert.equal(escapeMdLine('Title\n# Heading [link]'), 'Title # Heading \\[link\\]');
});

test('Codi regressions: flooring/drywall decimal ceiling, legacy HEAD aliases, and attachment byte limit', () => {
  // Flooring 10x10 + 10% waste @ $3 must be exact 110 sqft ($330), not 111 ($333)
  const flExact = calcFlooring({ width: 10, length: 10, wastePct: 10, unitPrice: 3, name: 'Tile' });
  assert.equal(flExact.totalSqft, 110);
  assert.equal(flExact.totalCost, 330);

  // Fractional boundary still rounds up (10.1 * 10 * 1.1 = 111.1 -> 112)
  const flFrac = calcFlooring({ width: 10.1, length: 10, wastePct: 10, unitPrice: 3, name: 'Tile' });
  assert.equal(flFrac.totalSqft, 112);

  // Drywall exact multiple (8x8x8 room no ceiling = 256 sqft + 25% = 320 sqft / 32 = exact 10 sheets)
  const dwExact = calcDrywall({ width: 8, length: 8, height: 8, sheetSqft: 32, wastePct: 25, openings: 0, includeCeiling: false });
  assert.equal(dwExact.sheets, 10);

  // Legacy HEAD save format (savedName, date, changeOrders[].description)
  const legacyHead = normalizeEstimateState({
    id: 'legacy-1',
    savedName: 'Old Kitchen Bid',
    date: '2024-01-01',
    advancedMode: true,
    changeOrders: [{ id: 'co1', description: 'Custom trim', amount: 300, status: 'approved' }],
  });
  assert.equal(legacyHead.saveName, 'Old Kitchen Bid');
  assert.equal(legacyHead.estimateDate, '2024-01-01');
  assert.match(formatUSDate(legacyHead.estimateDate), /Jan 1, 2024/);
  assert.equal(legacyHead.changeOrders[0].desc, 'Custom trim');
  assert.equal(computeEstimate(legacyHead).approvedChangeOrdersTotal, 300);

  // Attachment > 5 MB actual base64 payload rejected even if declared size is tiny
  const hugePayload = 'A'.repeat(7_200_000); // ~5.4 MB decoded
  const rejected = sanitizeAttachment({
    id: 'big-1',
    name: 'huge.png',
    type: 'image/png',
    size: 120,
    data: `data:image/png;base64,${hugePayload}`,
  });
  assert.equal(rejected, null);
});
