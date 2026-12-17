// IndexedDB storage shared by the service worker and extension pages.
// Guides hold step metadata; screenshots live in a separate store as Blobs.

const DB_NAME = 'guide-recorder';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('guides')) db.createObjectStore('guides', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('images')) db.createObjectStore('images', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export function newId(prefix = '') {
  return prefix + crypto.randomUUID();
}

export async function listGuides() {
  const db = await openDb();
  const tx = db.transaction('guides', 'readonly');
  const all = await reqToPromise(tx.objectStore('guides').getAll());
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function getGuide(id) {
  const db = await openDb();
  const tx = db.transaction('guides', 'readonly');
  return (await reqToPromise(tx.objectStore('guides').get(id))) || null;
}

export async function putGuide(guide) {
  const db = await openDb();
  const tx = db.transaction('guides', 'readwrite');
  guide.updatedAt = Date.now();
  tx.objectStore('guides').put(guide);
  await txDone(tx);
  return guide;
}

// Atomic read-modify-write. `mutate` must be synchronous; it receives the guide
// and may modify it in place or return a replacement.
export async function updateGuide(id, mutate) {
  const db = await openDb();
  const tx = db.transaction('guides', 'readwrite');
  const store = tx.objectStore('guides');
  let result = null;
  const req = store.get(id);
  req.onsuccess = () => {
    const guide = req.result;
    if (!guide) return;
    const next = mutate(guide) || guide;
    next.updatedAt = Date.now();
    store.put(next);
    result = next;
  };
  await txDone(tx);
  return result;
}

export async function deleteGuide(id) {
  const guide = await getGuide(id);
  const db = await openDb();
  const tx = db.transaction(['guides', 'images'], 'readwrite');
  tx.objectStore('guides').delete(id);
  if (guide) {
    for (const step of guide.steps || []) {
      if (step.imageId) tx.objectStore('images').delete(step.imageId);
    }
  }
  await txDone(tx);
}

export async function putImage(blob, id = newId('img-')) {
  const db = await openDb();
  const tx = db.transaction('images', 'readwrite');
  tx.objectStore('images').put({ id, blob });
  await txDone(tx);
  return id;
}

export async function getImage(id) {
  if (!id) return null;
  const db = await openDb();
  const tx = db.transaction('images', 'readonly');
  const rec = await reqToPromise(tx.objectStore('images').get(id));
  return rec ? rec.blob : null;
}

export async function deleteImage(id) {
  if (!id) return;
  const db = await openDb();
  const tx = db.transaction('images', 'readwrite');
  tx.objectStore('images').delete(id);
  await txDone(tx);
}
