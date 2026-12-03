// Site saves in IndexedDB: a small 'meta' record per slot (listed in the menu) and the full
// state (dug terrain chunks as typed arrays, machine, props) in 'data'.
const DB_NAME = 'groundwork';
const VERSION = 1;

let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) { reject(new Error('IndexedDB not available')); return; }
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
      if (!d.objectStoreNames.contains('data')) d.createObjectStore('data');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('Save database blocked'));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}

function tx(stores, mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Save aborted'));
    result = fn(t);
  }));
}

const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export async function putSave(slot, meta, data) {
  await tx(['meta', 'data'], 'readwrite', (t) => {
    t.objectStore('meta').put({ ...meta, slot, savedAt: Date.now() }, slot);
    t.objectStore('data').put(data, slot);
  });
}

export async function getSave(slot) {
  const d = await db();
  return req(d.transaction('data').objectStore('data').get(slot));
}

export async function listSaves() {
  try {
    const d = await db();
    const all = await req(d.transaction('meta').objectStore('meta').getAll());
    return (all || []).sort((a, b) => b.savedAt - a.savedAt);
  } catch (e) {
    return [];
  }
}

export async function deleteSave(slot) {
  await tx(['meta', 'data'], 'readwrite', (t) => {
    t.objectStore('meta').delete(slot);
    t.objectStore('data').delete(slot);
  });
}

export function timeAgo(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
