import {
  IDB_NAME,
  IDB_VERSION,
  IDB_STORE,
  API_KEY_STORE,
  PLACES_STORE,
  FEED_STORE,
  GALLERY_LEGACY_KEY,
} from "./state.js";

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // v1 gallery + secrets stay. v2 only adds places and feed. Never delete gallery.
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(API_KEY_STORE)) {
        db.createObjectStore(API_KEY_STORE, { keyPath: "k" });
      }
      if (!db.objectStoreNames.contains(PLACES_STORE)) {
        db.createObjectStore(PLACES_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(FEED_STORE)) {
        db.createObjectStore(FEED_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const forget = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        forget();
      };
      db.onclose = forget;
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error("idb-blocked"));
    };
  });
  return dbPromise;
}

export const GALLERY_CAP = 40;

export async function migrateLegacyGallery() {
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem(GALLERY_LEGACY_KEY) || "[]");
  } catch (_) {
    return;
  }
  if (!Array.isArray(list) || !list.length) return;
  for (const item of list) {
    if (!item || !item.dataUrl) continue;
    await putCapture({
      id: item.id || Date.now() + Math.random(),
      kind: "still",
      dataUrl: item.dataUrl,
      createdAt: item.id || Date.now(),
      mime: "image/png",
    });
  }
  try {
    localStorage.removeItem(GALLERY_LEGACY_KEY);
  } catch (_) {}
}

export async function putCapture(item) {
  const db = await openDb();
  const tx = db.transaction(IDB_STORE, "readwrite");
  tx.objectStore(IDB_STORE).put(item);
  await txDone(tx);
  await prune(db).catch(() => {});
}

/** Keep the newest captures. Returns how many were dropped. */
async function prune(db) {
  const tx = db.transaction(IDB_STORE, "readwrite");
  const store = tx.objectStore(IDB_STORE);
  let dropped = 0;
  const req = store.getAll();
  req.onsuccess = () => {
    const all = (req.result || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    for (let i = GALLERY_CAP; i < all.length; i++) {
      store.delete(all[i].id);
      dropped++;
    }
  };
  await txDone(tx);
  return dropped;
}

export async function listCaptures() {
  const all = await idbAll(IDB_STORE);
  return all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function deleteCapture(id) {
  await idbDelete(IDB_STORE, id);
}

/**
 * The bytes of a capture as a Blob. New captures store a Blob. Captures from
 * older versions store a data URL, which is decoded here without a network call.
 */
export function captureBlob(item, which = "blob") {
  if (!item) return null;
  if (which === "thumb" && item.thumb instanceof Blob) return item.thumb;
  if (item.blob instanceof Blob) return item.blob;
  const url = String(item.dataUrl || "");
  const comma = url.indexOf(",");
  if (!url.startsWith("data:") || comma < 0) return null;
  const head = url.slice(5, comma);
  const mime = head.split(";")[0] || item.mime || "application/octet-stream";
  try {
    if (!/;base64/i.test(head)) return new Blob([decodeURIComponent(url.slice(comma + 1))], { type: mime });
    const bin = atob(url.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch (_) {
    return null;
  }
}

export function captureExtension(item) {
  const mime = String((item && item.mime) || "").toLowerCase();
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("webm")) return "webm";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("png")) return "png";
  return item && item.kind === "moment" ? "webm" : "jpg";
}

export async function saveApiKey(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(API_KEY_STORE, "readwrite");
    if (!key) tx.objectStore(API_KEY_STORE).delete("xai");
    else tx.objectStore(API_KEY_STORE).put({ k: "xai", v: key });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("idb"));
    tx.onabort = () => reject(tx.error || new Error("idb-abort"));
  });
}

export async function idbPut(store, value) {
  const db = await openDb();
  const tx = db.transaction(store, "readwrite");
  tx.objectStore(store).put(value);
  await txDone(tx);
}

export async function idbGet(store, key) {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

export async function idbAll(store) {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
  } catch (_) {
    return [];
  }
}

export async function idbDelete(store, key) {
  const db = await openDb();
  const tx = db.transaction(store, "readwrite");
  tx.objectStore(store).delete(key);
  await txDone(tx);
}

export async function loadApiKey() {
  try {
    const db = await openDb();
    return new Promise((resolve) => {
      const tx = db.transaction(API_KEY_STORE, "readonly");
      const req = tx.objectStore(API_KEY_STORE).get("xai");
      req.onsuccess = () => resolve(req.result?.v || "");
      req.onerror = () => resolve("");
    });
  } catch (_) {
    return "";
  }
}
