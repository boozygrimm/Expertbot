// Tree event content is hosted separately on GitHub Pages, like the February
// and spring packs. The game only contains this loader; the ornament, festive
// gear and portrait artwork is not in Android OTA. The pack is fetched lazily
// from late November and dropped from the device cache once the season ends
// (2027-02-01): post-season souvenir picks and the wardrobe run without it.
// No gameplay is activated by downloading the pack.
import { raidNowMs } from './dev_clock.js';
import { treeSeasonDates, treeSeasonYearAt } from './tree_retire.js';

// Pinned to the immutable v1 manifest (content/holidays/tree/v1, built by
// tools/build_tree_pack.py). A changed pack requires a new version.
export const TREE_PACK_MANIFEST_SHA = 'c3dc076bd2d5b3eb192b9b7b3ad425679677cafcbdc9ba4bc2fe025f05dc51a0';
export const TREE_PACK_ROOT = 'https://boozygrimm.github.io/Expertbot/miniapp_preview/content/holidays/tree/v1/';
// Annual New Year seasons ('<december-year>_new_year', resolved in
// tree_retire.js): the pack preloads every late November and is dropped
// after each Feb 1, in any year.
export const TREE_CYCLE_YEAR = 2026; // legacy value; runtime resolves by date
// Lazy preload: one week before December, ready by the season start.
export const TREE_PACK_DOWNLOAD_AT = Date.UTC(2026, 10, 24); // legacy 2026-season value
const PACK_RELATIVE = 'miniapp_preview/content/holidays/tree/v1/';
const DB_NAME = 'raid:holiday-content:v1';
const DB_STORE = 'packs';
const PACK_KEY = 'tree-v1';
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_ASSET_BYTES = 3 * 1024 * 1024;
const MAX_PACK_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20000;
const IMAGE = 'image/webp';

// Mirrors TREE_ORNAMENTS in seasonal_event.js (order included); a parity test
// guards the list against drift.
export const TREE_PACK_ORNAMENT_IDS = Object.freeze([
  'fire_orb', 'fire_lantern', 'fire_ember', 'fire_anvil', 'fire_heart',
  'air_crystal', 'air_icicle', 'air_chime', 'air_spark', 'air_feather',
  'earth_cone', 'earth_lantern', 'earth_acorn', 'earth_leaf', 'earth_owl',
  'water_pearl', 'water_star', 'water_coral', 'water_shell', 'water_angler',
]);
// Festive pilot portraits (assets/pilots/<slug>_festive.webp at build time).
export const TREE_PACK_PILOT_IDS = Object.freeze([
  'armorer', 'assault', 'biochemist', 'breacher', 'interceptor',
  'mercenary', 'quartermaster', 'survivalist', 'tactician', 'thermite',
].map(slug => `pilot_festive_${slug}`));
const REQUIRED_IDS = [
  'tree_bg', 'hat', 'garland',
  ...TREE_PACK_ORNAMENT_IDS,
  ...TREE_PACK_PILOT_IDS,
];
const REQUIRED_SET = new Set(REQUIRED_IDS);

function assetMime(id) {
  return REQUIRED_SET.has(id) ? IMAGE : null;
}

export function isTreeDevelopmentPreview() {
  try {
    const host = String(window.location?.hostname || '').toLowerCase();
    return window.__RAID_TREE_PREVIEW__ === true
      && (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.e2b.app'));
  } catch (ignored) { return false; }
}

export function resolveTreePackRoot() {
  if (isTreeDevelopmentPreview()) {
    // Preview server uses the checked-in pack; production uses GitHub Pages.
    return new URL(PACK_RELATIVE, window.location.href).href;
  }
  return TREE_PACK_ROOT;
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
      || await sha256(bytes, subtle) !== TREE_PACK_MANIFEST_SHA) throw new Error('Manifest mismatch');
  const manifest = JSON.parse(new TextDecoder().decode(bytes));
  if (manifest?.schema !== 1 || manifest.event !== 'tree' || manifest.pack !== 'v1'
      || !Array.isArray(manifest.assets) || manifest.assets.length !== REQUIRED_IDS.length) throw new Error('Invalid manifest');
  const ids = new Set(); const paths = new Set(); let total = 0;
  for (const asset of manifest.assets) {
    const mime = typeof asset?.id === 'string' ? assetMime(asset.id) : null;
    if (!mime || asset.mime !== mime || ids.has(asset.id) || paths.has(asset.path)
        || typeof asset.path !== 'string' || !/^[a-z0-9_./-]+$/.test(asset.path)
        || asset.path.split('/').some(part => !part || part === '.' || part === '..')
        || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_ASSET_BYTES
        || typeof asset.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(asset.sha256)) throw new Error('Invalid asset');
    ids.add(asset.id); paths.add(asset.path); total += asset.size;
  }
  if (total > MAX_PACK_BYTES || REQUIRED_IDS.some(id => !ids.has(id))) throw new Error('Incomplete pack');
  return manifest;
}

function checkMagic(asset, bytes) {
  const ascii = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (asset.mime === 'image/webp' && (ascii(0, 4) !== 'RIFF' || ascii(8, 12) !== 'WEBP')) throw new Error('Invalid image');
}

async function validateRecord(record, subtle) {
  if (!record || record.version !== 1 || !(record.manifest instanceof Blob) || !record.assets || typeof record.assets !== 'object') {
    throw new Error('Invalid cached pack');
  }
  const manifestBytes = new Uint8Array(await record.manifest.arrayBuffer());
  const manifest = await parseManifest(manifestBytes, subtle);
  for (const asset of manifest.assets) {
    const blob = record.assets[asset.id];
    if (!(blob instanceof Blob) || blob.size !== asset.size) throw new Error('Incomplete cached pack');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (await sha256(bytes, subtle) !== asset.sha256) throw new Error('Asset mismatch');
    checkMagic(asset, bytes);
  }
  return { manifest };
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
export function createTreePackLoader({
  root, fetchImpl, subtle, store, now = () => Date.now(), createUrl, revokeUrl,
} = {}) {
  let current = null, inflight = null, loadedCycle = null;
  let status = { state: 'idle' };
  const urls = new Map();
  const setStatus = value => { status = value; return { ...value }; };
  const dropPack = () => {
    current = null;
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
    // Load only from the late-November preload through the season end.
    const cycleYear = treeSeasonYearAt(time);
    const seasonDates = treeSeasonDates(cycleYear);
    if (time >= seasonDates.endAt) {
      // Season over: drop the cached pack (store and memory). Post-event
      // souvenir picks and the wardrobe run without pack art, so nothing
      // needs it kept on device.
      dropPack();
      evictStore();
      return Promise.resolve(setStatus({ state: 'not_due' }));
    }
    if (time < seasonDates.downloadAt) return Promise.resolve(setStatus({ state: 'not_due' }));
    if (!root) return Promise.resolve(setStatus({ state: 'disabled' }));
    if (inflight) return inflight;
    // Per-cycle eviction: a pack loaded for a previous season must not be
    // served as this season's (the player may have skipped the whole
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
          // Cached pack belongs to another season (or is an unstamped legacy
          // record): evict it and load this season's pack fresh below.
          cached = null;
          if (store && typeof store.delete === 'function') {
            try { await store.delete(); } catch (ignored) { /* best-effort eviction */ }
          }
        }
        if (cached) {
          try {
            await validateRecord(cached, subtle); current = cached; loadedCycle = cycleYear;
            return setStatus({ state: 'ready', source: 'cache' });
          } catch (ignored) { /* keep old bytes until an intact replacement is ready */ }
        }
        if (typeof fetchImpl !== 'function') return setStatus({ state: 'unavailable' });
        const downloaded = await fetchRecord(fetchImpl, root, subtle);
        await validateRecord(downloaded, subtle);
        downloaded.cycleYear = cycleYear;
        let source = 'network';
        try { await store.put(downloaded); } catch (ignored) { source = 'memory'; }
        current = downloaded; loadedCycle = cycleYear;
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
    getAssetUrl(id) {
      const blob = current?.assets?.[id];
      if (!(blob instanceof Blob) || typeof createUrl !== 'function') return '';
      if (!urls.has(id)) urls.set(id, createUrl(blob));
      return urls.get(id);
    },
    dispose() {
      if (typeof revokeUrl === 'function') for (const url of urls.values()) revokeUrl(url);
      urls.clear(); current = null; loadedCycle = null;
    },
  };
}

let LIVE_LOADER = null;
let DATE_TIMER = 0;
let INITIALIZED = false;

function liveLoader() {
  if (!LIVE_LOADER) LIVE_LOADER = createTreePackLoader({
    root: resolveTreePackRoot(),
    fetchImpl: typeof fetch === 'function' ? fetch.bind(globalThis) : null,
    subtle: globalThis.crypto?.subtle,
    store: createContentStore(),
    now: () => raidNowMs(),
    createUrl: typeof URL?.createObjectURL === 'function' ? URL.createObjectURL.bind(URL) : null,
    revokeUrl: typeof URL?.revokeObjectURL === 'function' ? URL.revokeObjectURL.bind(URL) : null,
  });
  return LIVE_LOADER;
}

export function ensureTreePack() {
  return liveLoader().ensure().then(result => {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('raid:tree-pack-status', { detail: result }));
    }
    return result;
  });
}
export function getTreePackStatus() { return liveLoader().getStatus(); }
export function getTreeAssetUrl(id) { return liveLoader().getAssetUrl(id); }

export function initTreePackLoader() {
  if (INITIALIZED || typeof document === 'undefined' || typeof window === 'undefined') return;
  INITIALIZED = true;
  const schedule = () => {
    if (DATE_TIMER) clearTimeout(DATE_TIMER);
    const now = new Date();
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    DATE_TIMER = setTimeout(() => { DATE_TIMER = 0; refresh(); }, Math.max(1000, midnight - now.getTime() + 50));
  };
  const refresh = () => { void ensureTreePack(); schedule(); };
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
}
