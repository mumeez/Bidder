import test from 'node:test';
import assert from 'node:assert/strict';
import L from '../library.js';
import P from '../pricing.js';

function job() {
  const s = P.createDefaultState();
  s.items.push({ id:'old', name:'Tile', qty:10, unitPrice:5, includesWaste:true });
  s.pricing.labor.hours = 2;
  s.customerName = s.notes = s.projectNotes = s.projectName = 'Confidential';
  s.attachments = [{ name:'Confidential' }];
  s.proposal = { terms:'Confidential' };
  return s;
}

test('templates copy pricing and materials without job identity or client data', () => {
  const s = job();
  const record = L.prepare({ ...s, id:'a', kind:'template', name:'Bathroom' });
  const copy = L.instantiate(record);
  assert.ok(!JSON.stringify(record).includes('Confidential'));
  assert.equal(copy.pricing.labor.hours, 2);
  assert.notEqual(copy.items[0].id, 'old');
  copy.items[0].qty = 99;
  copy.pricing.labor.hours = 50;
  assert.equal(record.items[0].qty, 10);
  assert.equal(s.pricing.labor.hours, 2);
});

test('assemblies scale labor and quantities without changing unit cost or sharing items', () => {
  const record = L.prepare({id:'a',kind:'assembly',name:'Tile floor',items:job().items,hours:2});
  const a = L.instantiate(record, 2.5);
  assert.equal(a.hours, 5);
  assert.equal(a.items[0].qty, 25);
  assert.equal(a.items[0].unitPrice, 5);
  assert.equal(a.items[0].includesWaste, true);
  assert.notEqual(a.items[0].id, L.instantiate(record).items[0].id);
  for (const bad of [0,-1,Infinity,100001]) assert.throws(() => L.instantiate(record,bad));
});

test('library backup preserves existing entries and rejects malformed imports atomically', t => {
  let value = null;
  t.after(() => delete globalThis.localStorage);
  globalThis.localStorage = { getItem:()=>value, setItem:(_, v)=>{value=v;} };
  const record = {id:'a',kind:'material',name:'Tile',items:job().items,supplier:'ABC',favorite:true};
  assert.equal(L.importBackup(undefined),true);
  assert.equal(L.importBackup([record]),true);
  assert.equal(L.importBackup([{...record,name:'Other'}]),true);
  assert.equal(L.backup()[0].name,'Tile');
  assert.equal(L.backup()[0].supplier,'ABC');
  const before = value;
  assert.equal(L.importBackup([{...record,id:'b'}, {...record,id:'c',items:[{qty:-1}]}]),false);
  assert.equal(value,before);
  globalThis.localStorage.setItem=()=>{throw Error('quota');};
  assert.equal(L.importBackup([{...record,id:'b'}]),false);
  assert.equal(value,before);
  value = '{';
  assert.throws(()=>L.backup());
  assert.equal(L.importBackup([record]),false);
});
