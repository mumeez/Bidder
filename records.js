// Saved versions and the recoverable working copy have separate lifetimes.
(function () {
  'use strict';
  function upsert(list, draft, saveName, id) {
    const saved = { ...draft, id, saveName, savedAt: new Date().toISOString() };
    return [saved, ...list.filter(entry => entry.id !== id)];
  }

  function revision(list, state, id) {
    const previous = list.map(record => record.id === state.id ? {...record, archived:true} : record);
    const next = structuredClone(state);
    const highest = previous.reduce((n, entry) => {
      if (!state.proposal.number || entry.proposal?.number !== state.proposal.number) return n;
      const version = entry.proposal.revision;
      return Number.isSafeInteger(version) ? Math.max(n,version) : n;
    }, state.proposal.revision);
    next.proposal.revision = highest + 1;
    next.archived = false;
    const name = (state.projectName || state.saveName || 'Estimate') + ' · Rev ' + next.proposal.revision;
    return upsert(previous, next, name, id);
  }

  function recovery(storage, onFailure, delay = setTimeout) {
    const key = 'bidder-working-copy';
    let timer, pending, blocked = false;
    function read() {
      try {
        const value = storage.getItem(key);
        if (value === null) return null;
        const data = JSON.parse(value);
        if (!data || typeof data.projectName !== 'string' || !Array.isArray(data.items)) {
          throw Error('Unrecognized draft');
        }
        return data;
      } catch (error) {
        blocked = true;
        throw error;
      }
    }
    function flush() {
      clearTimeout(timer);
      if (!pending) return;
      if (blocked) return onFailure();
      try {
        storage.setItem(key, JSON.stringify(pending));
        pending = null;
      } catch { onFailure(); }
    }
    function schedule(draft) {
      pending = draft;
      clearTimeout(timer);
      timer = delay(flush, 300);
    }
    function clear() {
      clearTimeout(timer);
      pending = null;
      if (!blocked) {
        try { storage.removeItem(key); } catch { onFailure(); }
      }
    }
    function retrySave(write) {
      if (blocked) return write();
      const previous = storage.getItem(key);
      storage.removeItem(key);
      try { write(); }
      catch (err) {
        if (previous !== null) storage.setItem(key, previous);
        throw err;
      }
    }
    return { read, flush, schedule, clear, retrySave };
  }
  function validBackup(list) {
    return Array.isArray(list) && list.every(x => x && typeof x === 'object' &&
      (Array.isArray(x.items) || typeof x.projectName === 'string' ||
       typeof x.savedName === 'string' || typeof x.saveName === 'string'));
  }
  function merge(existing, incoming, uid) {
    const ids = new Set(existing.map(x => x.id));
    const merged = [...existing];
    for (const entry of incoming) {
      const id = entry.id || uid();
      if (ids.has(id)) continue;
      ids.add(id);
      merged.push({...entry,id});
    }
    return merged;
  }
  const api = {upsert, recovery, validBackup, merge, revision};
  if (typeof module !== 'undefined') module.exports = api;
  else window.BidderRecords = api;
})();
