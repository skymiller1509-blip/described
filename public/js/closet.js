// Saved looks, kept in this browser only (IndexedDB). Live try-on images are copied as bytes,
// because Clothsy result links expire after 24 hours. Demo looks are stored by path.

const DB = 'second-look';
const STORE = 'closet';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}

export async function listLooks() {
  const all = await tx('readonly', (s) => s.getAll());
  return (all || []).sort((a, b) => b.savedAt - a.savedAt);
}
export const putLook = (look) => tx('readwrite', (s) => s.put(look));
export const deleteLook = (id) => tx('readwrite', (s) => s.delete(id));

/** One or two sentences that read well aloud. */
export function spokenSummary(look) {
  const d = look.description || {};
  const parts = [look.title];
  if (d.headline) parts.push(d.headline);
  if (d.occasion) parts.push(d.occasion.split(/(?<=\.)\s/)[0]);
  return parts.filter(Boolean).join('. ').replace(/\.\./g, '.');
}
