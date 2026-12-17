import test from 'node:test';
import assert from 'node:assert/strict';
import records from '../records.js';

test('a failed save leaves the draft and previous copy intact', () => {
  const draft = {id:'a', projectName:'updated'};
  const previous = [{id:'a', projectName:'original'}];
  const next = records.upsert(previous, draft, 'name', 'a');
  assert.equal(previous[0].projectName,'original');
  assert.equal(draft.saveName, undefined);
  assert.equal(next[0].saveName,'name');
  assert.equal(next.length,1);
});
test('recovery cancels a queued write after switching documents and reports quota errors', () => {
  let timer, stored, failed = false;
  const recovery = records.recovery({
    setItem(k,v){ if(stored) throw Error('quota'); stored=v; },
    removeItem(){stored=null}, getItem(){return stored}
  }, () => {failed=true}, fn => {timer=fn});
  recovery.schedule({items:[],projectName:'old'});
  recovery.clear();
  timer();
  assert.equal(stored,null);
  recovery.schedule({items:[],projectName:'first'});
  recovery.flush();
  recovery.schedule({items:[],projectName:'second'});
  recovery.flush();
  assert.equal(failed,true);
  assert.equal(recovery.read().projectName,'first');
});
test('malformed recovery data is not overwritten', () => {
  let stored = 'bad';
  const recovery = records.recovery({getItem:()=>stored,setItem:(k,v)=>{stored=v}},()=>{});
  assert.throws(()=>recovery.read());
  recovery.schedule({items:[],projectName:'new'});
  recovery.flush();
  assert.equal(stored,'bad');
});

test('backup collisions never overwrite a live estimate or restore a trash flag on top of it', () => {
  const live = {id:'a', projectName:'new'};
  const result = records.merge([live],[{id:'a', projectName:'old',trashed:true},{id:'b',items:[]}],()=> 'c');
  assert.deepEqual(result,[live,{id:'b',items:[]}]);
  assert.equal(records.validBackup([{id:'a'}]),false);
  assert.equal(records.validBackup([{savedName:'Legacy',items:[]}]),true);
});
test('recovery can free quota for save and restore the draft on failed retry', () => {
  let stored = 'previous';
  const recovery = records.recovery({ getItem:()=>stored, removeItem(){stored=null}, setItem(k,v){stored=v} },()=>{});
  assert.throws(()=>recovery.retrySave(()=>{ assert.equal(stored,null); throw Error('full'); }));
  assert.equal(stored,'previous');
  recovery.retrySave(()=>{assert.equal(stored,null)});
  assert.equal(stored,null);
});

test('new revision keeps the previous copy read-only, including after a backup', () => {
  const source = {id:'a',projectName:'First',proposal:{number:'1001',revision:1}};
  const draft = {...source,projectName:'Changed'};
  const list = records.revision([source],draft,'b');
  assert.equal(list[0].proposal.revision,2);
  assert.equal(list[0].projectName,'Changed');
  assert.equal(list[1].projectName,'First');
  assert.equal(list[1].archived,true);
  assert.equal(source.archived,undefined);
  assert.equal(records.revision(list,source,'c')[0].proposal.revision,3);
});
