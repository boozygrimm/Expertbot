// February event content is hosted separately on GitHub Pages. The game only
// contains this loader; the artwork, layout and music are not in Android OTA.
// No gameplay is activated by downloading the pack.
import { februaryCycleYearAt, februaryDates, valentineCardIds, valentineGiftIds } from '../holiday_foundation/valentine.mjs';
import { raidNowMs } from './dev_clock.js';

// Pinned to the immutable v1 manifest. A changed pack requires a new version.
export const VALENTINE_PACK_MANIFEST_SHA = '91279fc6f2bdc3590edf8be28736ce837b6afa3006f5df2803ffb793a72835cb';
export const VALENTINE_PACK_ROOT = 'https://boozygrimm.github.io/Expertbot/miniapp_preview/content/holidays/valentine/v1/';
// The next agreed event, not an assumption that it repeats every year.
export const VALENTINE_CYCLE_YEAR = 2027; // legacy default only; runtime resolves the cycle by date
const PACK_RELATIVE = 'miniapp_preview/content/holidays/valentine/v1/';
const DB_NAME = 'raid:holiday-content:v1';
const DB_STORE = 'packs';
const PACK_KEY = 'valentine-v1';
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_ASSET_BYTES = 3 * 1024 * 1024;
const MAX_PACK_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20000;
const FIXED_MIMES = {
  hangar: 'image/webp', stand: 'image/webp',
  music: 'audio/ogg', catalog: 'application/json', card_catalog: 'application/json', envelope: 'image/webp',
  ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`truck_stage_${i}`, 'image/webp'])),
};

// The unfinished event can be viewed only on a separate local/sandbox preview
// host. It cannot be switched on through a query string on the published app.
export function isValentineDevelopmentPreview() {
  try {
    const host = String(window.location?.hostname || '').toLowerCase();
    return window.__RAID_VALENTINE_PREVIEW__ === true
      && (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.e2b.app'));
  } catch (ignored) { return false; }
}

export function resolveValentinePackRoot() {
  if (isValentineDevelopmentPreview()) {
    // Preview server uses the checked-in pack; production uses GitHub Pages.
    return new URL(PACK_RELATIVE, window.location.href).href;
  }
  return VALENTINE_PACK_ROOT;
}

function createContentStore() {
  if (typeof indexedDB === 'undefined') return null;
  let dbPromise = null;
  const open = () => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('IndexedDB timeout')); } }, 5000);
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DB_STORE)) request.result.createObjectStore(DB_STORE);
      };
      request.onblocked = () => { if (!done) { done = true; clearTimeout(timer); reject(new Error('IndexedDB blocked')); } };
      request.onerror = () => { if (!done) { done = true; clearTimeout(timer); reject(request.error || new Error('IndexedDB unavailable')); } };
      request.onsuccess = () => {
        if (done) { request.result.close(); return; }
        done = true; clearTimeout(timer);
        const db = request.result;
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
    }).catch(error => { dbPromise = null; throw error; });
    return dbPromise;
  };
  return {
    async get() {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const request = tx.objectStore(DB_STORE).get(PACK_KEY);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error('Cache read failed'));
        tx.onabort = () => reject(tx.error || new Error('Cache read aborted'));
      });
    },
    async put(record) {
      const db = await open();
      return new Promise((resolve, reject) => {
        // One transaction: a failed download/quota cannot replace a valid pack
        // with a partially downloaded one. Progress is never stored here.
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(record, PACK_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Cache write failed'));
        tx.onabort = () => reject(tx.error || new Error('Cache write aborted'));
      });
    },
    async delete() {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(PACK_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Cache delete failed'));
        tx.onabort = () => reject(tx.error || new Error('Cache delete aborted'));
      });
    },
  };
}

async function sha256(bytes, subtle) {
  const hash = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

async function boundedBytes(response, limit) {
  const declared = Number(response.headers?.get?.('content-length') || 0);
  if (declared > limit) throw new Error('Content too large');
  if (!response.body?.getReader) {
    const result = new Uint8Array(await response.arrayBuffer());
    if (result.byteLength > limit) throw new Error('Content too large');
    return result;
  }
  const reader = response.body.getReader();
  const chunks = []; let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel(); throw new Error('Content too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock?.(); }
  const result = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}

async function getBytes(fetchImpl, url, limit) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : 0;
  try {
    const response = await fetchImpl(url, {
      cache: 'no-cache', credentials: 'omit', mode: 'cors', redirect: 'error',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response?.ok) throw new Error('Pack unavailable');
    return await boundedBytes(response, limit);
  } finally { if (timer) clearTimeout(timer); }
}

async function parseManifest(bytes, subtle) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_MANIFEST_BYTES
      || await sha256(bytes, subtle) !== VALENTINE_PACK_MANIFEST_SHA) throw new Error('Manifest mismatch');
  const manifest = JSON.parse(new TextDecoder().decode(bytes));
  if (manifest?.schema !== 1 || manifest.event !== 'valentine' || manifest.pack !== 'v1'
      || !Array.isArray(manifest.assets) || manifest.assets.length !== 33) throw new Error('Invalid manifest');
  const ids = new Set(); const paths = new Set(); let total = 0;
  for (const asset of manifest.assets) {
    const gift = typeof asset?.id === 'string' && /^val_(fire|air|earth|water)_[a-z0-9_]+$/.test(asset.id);
    const mime = gift ? 'image/webp' : FIXED_MIMES[asset?.id];
    if (!mime || asset.mime !== mime || ids.has(asset.id) || paths.has(asset.path)
        || typeof asset.path !== 'string' || !/^[a-z0-9_./-]+$/.test(asset.path)
        || asset.path.split('/').some(part => !part || part === '.' || part === '..')
        || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_ASSET_BYTES
        || typeof asset.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(asset.sha256)) throw new Error('Invalid asset');
    ids.add(asset.id); paths.add(asset.path); total += asset.size;
  }
  if (total > MAX_PACK_BYTES || Object.keys(FIXED_MIMES).some(id => !ids.has(id))) throw new Error('Incomplete pack');
  return manifest;
}

function checkMagic(asset, bytes) {
  const ascii = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (asset.mime === 'image/webp' && (ascii(0, 4) !== 'RIFF' || ascii(8, 12) !== 'WEBP')) throw new Error('Invalid image');
  if (asset.id === 'music' && (ascii(0, 4) !== 'OggS' || !ascii(0, Math.min(bytes.length, 256)).includes('OpusHead'))) throw new Error('Invalid audio');
}

async function validateRecord(record, subtle) {
  if (!record || record.version !== 1 || !(record.manifest instanceof Blob) || !record.assets || typeof record.assets !== 'object') {
    throw new Error('Invalid cached pack');
  }
  const manifestBytes = new Uint8Array(await record.manifest.arrayBuffer());
  const manifest = await parseManifest(manifestBytes, subtle);
  const decoder = new TextDecoder(); let catalog = null, cardCatalog = null;
  for (const asset of manifest.assets) {
    const blob = record.assets[asset.id];
    if (!(blob instanceof Blob) || blob.size !== asset.size) throw new Error('Incomplete cached pack');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (await sha256(bytes, subtle) !== asset.sha256) throw new Error('Asset mismatch');
    checkMagic(asset, bytes);
    if (asset.id === 'catalog') catalog = JSON.parse(decoder.decode(bytes));
    if (asset.id === 'card_catalog') cardCatalog = JSON.parse(decoder.decode(bytes));
  }
  const giftIds = valentineGiftIds(catalog);
  const manifestIds = new Set(manifest.assets.map(asset => asset.id));
  if (!giftIds || [...giftIds].some(id => !manifestIds.has(id))) throw new Error('Invalid gift catalog');
  if (!valentineCardIds(cardCatalog)) throw new Error('Invalid card catalog');
  return { manifest, catalog, cardCatalog };
}

async function fetchRecord(fetchImpl, root, subtle) {
  const manifestBytes = await getBytes(fetchImpl, `${root}manifest.json`, MAX_MANIFEST_BYTES);
  const manifest = await parseManifest(manifestBytes, subtle);
  const assets = {}; let cursor = 0, stopped = false;
  const worker = async () => {
    while (!stopped) {
      const index = cursor++;
      if (index >= manifest.assets.length) return;
      const asset = manifest.assets[index];
      try {
        const bytes = await getBytes(fetchImpl, `${root}${asset.path}`, Math.min(MAX_ASSET_BYTES, asset.size));
        if (bytes.byteLength !== asset.size || await sha256(bytes, subtle) !== asset.sha256) throw new Error('Asset mismatch');
        checkMagic(asset, bytes);
        assets[asset.id] = new Blob([bytes], { type: asset.mime });
      } catch (error) { stopped = true; throw error; }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return { version: 1, manifest: new Blob([manifestBytes], { type: 'application/json' }), assets };
}

// Dependencies are explicit so the real loader can be exercised with a local
// server and a temporary cache. The production instance uses IndexedDB.
export function createValentinePackLoader({
  root, fetchImpl, subtle, store, now = () => Date.now(), createUrl, revokeUrl,
} = {}) {
  let current = null, parsed = null, inflight = null, loadedCycle = null;
  let status = { state: 'idle' };
  const urls = new Map();
  const setStatus = value => { status = value; return { ...value }; };
  const dropPack = () => {
    current = null;
    parsed = null;
    loadedCycle = null;
    if (typeof revokeUrl === 'function') for (const url of urls.values()) revokeUrl(url);
    urls.clear();
  };
  const evictStore = () => {
    if (store && typeof store.delete === 'function') {
      try { void Promise.resolve(store.delete()).catch(() => {}); } catch (ignored) { /* best-effort eviction */ }
    }
  };
  const ensure = () => {
    const time = now();
    if (!Number.isFinite(time)) return Promise.resolve(setStatus({ state: 'unavailable' }));
    const cycleYear = februaryCycleYearAt(time);
    const dates = februaryDates(cycleYear);
    // Load only from the agreed UTC preload date through the global event end.
    // The Feb 21 personal-completion option does not close the shared event;
    // after Mar 2 neither new downloads nor cache replacement are allowed.
    if (time >= dates.eventEndsAt) {
      // Season over: drop the cached pack (store and memory). Post-event
      // souvenir picks and the wardrobe run without pack art, so nothing
      // needs it kept on device.
      dropPack();
      evictStore();
      return Promise.resolve(setStatus({ state: 'not_due' }));
    }
    if (time < dates.downloadAt) return Promise.resolve(setStatus({ state: 'not_due' }));
    if (!root) return Promise.resolve(setStatus({ state: 'disabled' }));
    if (inflight) return inflight;
    // Per-cycle eviction: a pack loaded for a previous cycle must not be
    // served as this cycle's (the player may have skipped the whole
    // post-season window in which the branch above would have evicted it).
    if (current && loadedCycle !== cycleYear) { dropPack(); evictStore(); }
    if (current) return Promise.resolve(setStatus({ state: 'ready', source: status.source || 'memory' }));
    if (!store || !subtle || typeof subtle.digest !== 'function') return Promise.resolve(setStatus({ state: 'unsupported' }));
    setStatus({ state: 'loading' });
    inflight = (async () => {
      try {
        // If storage is unavailable, do not repeatedly download a large pack
        // that cannot survive a restart. The ordinary game remains usable.
        let cached = null;
        try { cached = await store.get(); } catch (ignored) { return setStatus({ state: 'unsupported' }); }
        if (cached && cached.cycleYear !== cycleYear) {
          // Cached pack belongs to another cycle (or is an unstamped legacy
          // record): evict it and load this cycle's pack fresh below.
          cached = null;
          if (store && typeof store.delete === 'function') {
            try { await store.delete(); } catch (ignored) { /* best-effort eviction */ }
          }
        }
        if (cached) {
          try {
            parsed = await validateRecord(cached, subtle); current = cached; loadedCycle = cycleYear;
            return setStatus({ state: 'ready', source: 'cache' });
          } catch (ignored) { /* keep old bytes until an intact replacement is ready */ }
        }
        if (typeof fetchImpl !== 'function') return setStatus({ state: 'unavailable' });
        const downloaded = await fetchRecord(fetchImpl, root, subtle);
        const valid = await validateRecord(downloaded, subtle);
        downloaded.cycleYear = cycleYear;
        let source = 'network';
        try { await store.put(downloaded); } catch (ignored) { source = 'memory'; }
        current = downloaded; parsed = valid; loadedCycle = cycleYear;
        return setStatus({ state: 'ready', source });
      } catch (ignored) {
        return setStatus({ state: 'unavailable' });
      } finally { inflight = null; }
    })();
    return inflight;
  };
  return {
    ensure,
    getStatus: () => ({ ...status }),
    getCatalog: () => parsed?.catalog ? JSON.parse(JSON.stringify(parsed.catalog)) : null,
    getCardCatalog: () => parsed?.cardCatalog ? JSON.parse(JSON.stringify(parsed.cardCatalog)) : null,
    async getAssetText(id) {
      const blob = current?.assets?.[id];
      return blob instanceof Blob ? blob.text() : '';
    },
    getAssetUrl(id) {
      const blob = current?.assets?.[id];
      if (!(blob instanceof Blob) || typeof createUrl !== 'function') return '';
      if (!urls.has(id)) urls.set(id, createUrl(blob));
      return urls.get(id);
    },
    dispose() {
      if (typeof revokeUrl === 'function') for (const url of urls.values()) revokeUrl(url);
      urls.clear(); current = null; parsed = null; loadedCycle = null;
    },
  };
}

let LIVE_LOADER = null;
let DATE_TIMER = 0;
let INITIALIZED = false;

function liveLoader() {
  if (!LIVE_LOADER) LIVE_LOADER = createValentinePackLoader({
    root: resolveValentinePackRoot(),
    fetchImpl: typeof fetch === 'function' ? fetch.bind(globalThis) : null,
    subtle: globalThis.crypto?.subtle,
    store: createContentStore(),
    now: () => raidNowMs(),
    createUrl: typeof URL?.createObjectURL === 'function' ? URL.createObjectURL.bind(URL) : null,
    revokeUrl: typeof URL?.revokeObjectURL === 'function' ? URL.revokeObjectURL.bind(URL) : null,
  });
  return LIVE_LOADER;
}

export function ensureValentinePack() {
  return liveLoader().ensure().then(result => {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('raid:valentine-pack-status', { detail: result }));
    }
    return result;
  });
}
export function getValentinePackStatus() { return liveLoader().getStatus(); }
export function getValentinePackCatalog() { return liveLoader().getCatalog(); }
export function getValentineCardCatalog() { return liveLoader().getCardCatalog(); }
export function getValentineAssetText(id) { return liveLoader().getAssetText(id); }
export function getValentineAssetUrl(id) { return liveLoader().getAssetUrl(id); }

export function initValentinePackLoader() {
  if (INITIALIZED || typeof document === 'undefined' || typeof window === 'undefined') return;
  INITIALIZED = true;
  const schedule = () => {
    if (DATE_TIMER) clearTimeout(DATE_TIMER);
    const now = new Date();
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    DATE_TIMER = setTimeout(() => { DATE_TIMER = 0; refresh(); }, Math.max(1000, midnight - now.getTime() + 50));
  };
  const refresh = () => { void ensureValentinePack(); schedule(); };
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
}
