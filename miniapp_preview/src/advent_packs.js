// Monthly Advent packs: content lives in the repository (served from GitHub
// Pages) instead of inside the APK. The app asks for the month it needs, caches
// it, and can run the built-in December and recurring seasonal cycle offline.
//
// There is no push channel and no polling: the calendar requests its month,
// while the wardrobe requests schedules for the cosmetics it displays.
import {
  MAX_ADVENT_EVENTS, getAdventMonthFor, getAdventMonths, getTodayUtcDateStr, isAdventMonthLoaded, setAdventMonthPacks,
} from './advent_cosmetics.js';
import REWARD_FIXES from '../content/advent/reward_fixes.json';
import STAR_SCHEDULE_FIXES from '../content/advent/star_schedule_fixes.json';
import BUILT_MANIFEST from '../content/advent/manifest-v3.json';

// Each released client only sees cosmetics it can register. Both earlier
// caches are read-only: #135 uses v2 and #136 uses v3. Reusing either cache or
// manifest would let an old build mark an unknown reward claimed and lose it.
export const ADVENT_PACK_CACHE_KEY = 'raid:adventPack:v4';
const LEGACY_PACK_CACHE_KEYS = ['raid:adventPack:v3', 'raid:adventPack:v2'];
const PACK_TTL_MS = 24 * 60 * 60 * 1000;
// The build knows about its published month metadata. Old manifest caches must
// be checked again after this release, even when their previous TTL is fresh.
const MANIFEST_CACHE_REVISION = 3;
// Same origin the Android Web-OTA already uses; a web build can override it.
export const ADVENT_PACK_BASE_DEFAULT = 'https://boozygrimm.github.io/Expertbot/';
const PACK_DIR = 'miniapp_preview/content/advent';

let PACKS = {};        // monthId -> pack (content that really arrived)
let MANIFEST = [];     // month metadata from the manifest
let INDEX_AT = 0;
let INDEX_REVISION = 0;
let INFLIGHT = null;
const INFLIGHT_MONTHS = new Map();
let LOADED_FROM_CACHE = false;

function storage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (e) {
    return null;
  }
}

export function resolveAdventPackBase() {
  try {
    const params = typeof URLSearchParams === 'function' ? new URLSearchParams(window.location?.search || '') : null;
    const raw = (params?.get('adventBase') || '').trim();
    // `?adventBase=off` pins the build to its compiled-in month — the escape
    // hatch for tests and for a frozen release.
    if (raw === 'off' || raw === '0' || raw === 'none') return '';
    // `?adventBase=.` reads packs from the page's own origin.
    if (raw === '.' || raw === './') return './';
    if (raw && /^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s?#]*)?$/i.test(raw)) return raw.replace(/\/+$/, '') + '/';
  } catch (e) { /* file:// or locked storage: fall back to the public base */ }
  return ADVENT_PACK_BASE_DEFAULT;
}

// Packs sit next to the build that fetched them: the same GitHub Pages tree.
// A relative base keeps a self-hosted or preview copy self-contained.
export function resolveAdventPackUrl(base, path) {
  if (!base) return '';
  if (base === './') return path;
  return `${base}${path}`;
}

function readCache() {
  const ls = storage();
  if (!ls) return null;
  let newest = null;
  const packs = {};
  // Older clients may download a month after a downgrade. Read every generation
  // without writing to either old cache: use the newest manifest and newest
  // valid copy of each pack, filling gaps from intact older copies for offline.
  for (const key of [ADVENT_PACK_CACHE_KEY, ...LEGACY_PACK_CACHE_KEYS]) {
    try {
      const raw = ls.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
          || !Array.isArray(parsed.months) || !parsed.packs || typeof parsed.packs !== 'object' || Array.isArray(parsed.packs)) continue;
      if (!newest) newest = {
        savedAt: Number(parsed.savedAt || 0),
        revision: Number(parsed.revision || 0),
        months: parsed.months,
      };
      for (const [id, pack] of Object.entries(parsed.packs).slice(0, MAX_ADVENT_EVENTS)) {
        if (!Object.hasOwn(packs, id) && sanitizePack(pack)?.id === id) packs[id] = pack;
      }
    } catch (e) { /* a corrupt new cache must not hide the intact old one */ }
  }
  return newest ? { ...newest, packs } : null;
}

function writeCache() {
  const ls = storage();
  if (!ls) return;
  try {
    // Downloading a single pack must not make an old manifest look fresh.
    ls.setItem(ADVENT_PACK_CACHE_KEY, JSON.stringify({ savedAt: INDEX_AT, revision: INDEX_REVISION, months: MANIFEST, packs: PACKS }));
  } catch (e) { /* quota: the session still plays with the month it fetched */ }
}

// A manifest line without its pack: the month exists, the rewards do not yet.
function monthFromManifest(entry) {
  return {
    id: entry.id,
    month: entry.id,
    season: entry.season || 'winter',
    label: entry.label || '',
    from: entry.from,
    to: entry.to,
    pack: entry.pack,
    art: entry.art || [],
    rewards: [],
    strings: null,
  };
}

// Publish the current month's bundled metadata if the index is stale or the
// network is down. The calendar can say "pack unavailable" instead of
// mistaking a real window for a no-window day. Rewards still load on demand.
function withBuiltCurrentMonth(months) {
  if (!resolveAdventPackBase()) return months; // explicit frozen/offline build
  const today = getTodayUtcDateStr();
  const current = BUILT_MANIFEST.months.find(m => m.from <= today && today <= m.to);
  if (!current || months.some(m => m?.id === current.id)) return months;
  return [...months, { ...current }];
}

function sanitizePack(pack) {
  if (!pack || typeof pack !== 'object') return null;
  const id = typeof pack.id === 'string' ? pack.id : '';
  if (!/^\d{4}-\d{2}$/.test(id)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(pack.from)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(pack.to))) return null;
  if (!Array.isArray(pack.rewards) || pack.rewards.length !== 25) return null;
  const daysOk = pack.rewards.every((r, i) => r && r.day === i + 1 && typeof r.id === 'string' && typeof r.kind === 'string');
  if (!daysOk) return null;
  const clean = {
    id,
    month: id,
    season: typeof pack.season === 'string' ? pack.season : 'winter',
    label: typeof pack.label === 'string' ? pack.label : '',
    from: pack.from,
    to: pack.to,
    rewards: pack.rewards.map(r => ({
      day: r.day,
      kind: r.kind,
      id: r.id,
      icon: typeof r.icon === 'string' ? r.icon : '🎁',
      ...(Array.isArray(r.unlocks) ? { unlocks: r.unlocks.filter(x => typeof x === 'string') } : {}),
    })),
    strings: pack.strings && typeof pack.strings === 'object' ? JSON.parse(JSON.stringify(pack.strings)) : {},
    starDays: Array.isArray(pack.starDays) ? pack.starDays : [],
    art: Array.isArray(pack.art) ? pack.art : [],
  };
  // Correct both cached and freshly fetched pre-fix packs. Offline players must
  // not receive the retired finger trails just because they cached a month.
  for (const [day, fix] of Object.entries(REWARD_FIXES[id] || {})) {
    const reward = clean.rewards[Number(day) - 1];
    if (!reward || (reward.id !== fix.old && !reward.unlocks?.includes(fix.old))) continue;
    reward.id = fix.id;
    reward.kind = fix.kind;
    reward.icon = fix.icon;
    if (reward.unlocks) reward.unlocks = reward.unlocks.map(cid => cid === fix.old ? fix.id : cid);
    for (const lang of ['ru', 'en']) {
      const strings = clean.strings[lang];
      if (!strings || typeof strings !== 'object') continue;
      if (strings.days) strings.days[day] = fix[lang].note;
      if (strings.rewards) {
        delete strings.rewards[fix.old];
        strings.rewards[fix.id] = fix[lang].name;
      }
    }
  }
  // An unrecognised trail in a later pack is not an Advent reward. Refuse the
  // pack rather than silently issuing an event cosmetic or December's rewards.
  if (clean.rewards.some(r => r.kind === 'trail' || r.id.startsWith('trail_')
      || r.unlocks?.some(cid => cid.startsWith('trail_')))) return null;
  if (id === '2027-01') {
    const ru = clean.strings.ru?.days;
    const en = clean.strings.en?.days;
    if (typeof ru?.['25'] === 'string' && ru['25'].includes('единственная вещь месяца')) {
      ru['25'] = '«★★★ Третий вызов: двое, и оба раньше. Финал января. Полярис — рамка из металла маяка, первая звезда, которая не двигается.»';
    }
    if (typeof en?.['25'] === 'string' && en['25'].includes('one thing this month')) {
      en['25'] = '"★★★ Third challenge: two of them, both early. The January finale. Polaris is a frame cut from beacon metal, the first star that never moves."';
    }
  }
  // A pre-update cached winter pack is playable offline too. Add the new
  // challenges, but never replace a day that was already assigned in the
  // downloaded pack; progress and rewards live in separate profile storage.
  const additions = STAR_SCHEDULE_FIXES[id] || [];
  const assigned = new Set(clean.starDays.map(item => typeof item === 'number' ? item : item?.day));
  for (const rule of additions) {
    if (!assigned.has(rule.day)) clean.starDays.push({ ...rule });
  }
  if (additions.length) {
    clean.starDays.sort((a, b) => (typeof a === 'number' ? a : a.day) - (typeof b === 'number' ? b : b.day));
    // These final days used to be called the first, second and third tests.
    // Keep the rest of a cached note intact while removing that stale numbering.
    const renames = {
      ru: { 23: ['Первый вызов:', 'Финальный рывок:'], 24: ['Второй вызов:', 'Двойной вызов:'], 25: ['Третий вызов:', 'Финальный вызов:'] },
      en: { 23: ['First challenge:', 'Final stretch:'], 24: ['Second challenge:', 'Double challenge:'], 25: ['Third challenge:', 'Final challenge:'] },
    };
    for (const [lang, days] of Object.entries(renames)) {
      for (const [day, [before, after]] of Object.entries(days)) {
        const notes = clean.strings[lang]?.days;
        if (typeof notes?.[day] === 'string') notes[day] = notes[day].replace(before, after);
      }
    }
  }
  return clean;
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res || !res.ok) throw new Error(`advent pack ${res ? res.status : 'network'}`);
  return res.json();
}

// Hand the current knowledge to the calendar: real packs plus the months that
// are only promised by the manifest.
function publish() {
  const packs = Object.values(PACKS);
  const pending = MANIFEST.filter(m => !PACKS[m.id]).map(monthFromManifest);
  if (packs.length || pending.length) setAdventMonthPacks([...packs, ...pending]);
}

function useCache(cached) {
  if (!cached) return false;
  MANIFEST = withBuiltCurrentMonth(cached.months);
  PACKS = {};
  for (const [id, raw] of Object.entries(cached.packs)) {
    const pack = sanitizePack(raw);
    if (pack && pack.id === id) PACKS[id] = pack;
  }
  INDEX_AT = cached.savedAt;
  INDEX_REVISION = cached.revision;
  publish();
  LOADED_FROM_CACHE = true;
  return true;
}

// Apply whatever is already cached, synchronously, before the first paint.
export function applyCachedAdventPacks() {
  if (LOADED_FROM_CACHE) return true;
  const cached = readCache();
  if (cached) return useCache(cached);
  MANIFEST = withBuiltCurrentMonth(MANIFEST);
  if (MANIFEST.length) publish();
  return false;
}

// The manifest itself: which months exist. Refreshed once a day.
export async function loadAdventManifest({ force = false } = {}) {
  const base = resolveAdventPackBase();
  if (!base) return null;
  const cached = readCache();
  if (INFLIGHT) return INFLIGHT;
  if (!force && cached && cached.revision === MANIFEST_CACHE_REVISION && Date.now() - cached.savedAt < PACK_TTL_MS) {
    if (!LOADED_FROM_CACHE) useCache(cached);
    return MANIFEST;
  }
  INFLIGHT = (async () => {
    try {
      const index = await fetchJson(resolveAdventPackUrl(base, `${PACK_DIR}/manifest-v3.json`));
      const months = Array.isArray(index?.months) ? index.months : [];
      const clean = months
        .filter(m => m && /^\d{4}-\d{2}$/.test(String(m.id)) && typeof m.pack === 'string')
        .slice(0, MAX_ADVENT_EVENTS)
        .map(m => ({
          id: m.id, month: m.id,
          season: typeof m.season === 'string' ? m.season : 'winter',
          label: typeof m.label === 'string' ? m.label : '',
          from: String(m.from), to: String(m.to),
          pack: m.pack,
          art: Array.isArray(m.art) ? m.art : [],
        }));
      if (clean.length) {
        MANIFEST = withBuiltCurrentMonth(clean);
        INDEX_AT = Date.now();
        INDEX_REVISION = MANIFEST_CACHE_REVISION;
        writeCache();
        publish();
      }
      return MANIFEST;
    } catch (e) {
      return MANIFEST.length ? MANIFEST : (cached?.months || null);
    } finally {
      INFLIGHT = null;
    }
  })();
  return INFLIGHT;
}

// One month, fetched on demand. `monthId` comes from the calendar, never from a
// schedule baked into the build.
export async function loadAdventMonth(monthId, { force = false } = {}) {
  const base = resolveAdventPackBase();
  if (!base || !/^\d{4}-\d{2}$/.test(monthId || '')) return null;
  if (!force && PACKS[monthId]) return PACKS[monthId];
  // Startup, the calendar and the wardrobe can request the same month at once.
  if (INFLIGHT_MONTHS.has(monthId)) return INFLIGHT_MONTHS.get(monthId);
  const request = (async () => {
    if (!MANIFEST.length) await loadAdventManifest();
    const entry = MANIFEST.find(m => m && m.id === monthId && typeof m.pack === 'string');
    if (!entry || !/^\d{4}-\d{2}(?:-v2)?\.json$/.test(entry.pack)) return PACKS[monthId] || null;
    try {
      const pack = sanitizePack(await fetchJson(resolveAdventPackUrl(base, `${PACK_DIR}/${entry.pack}`)));
      if (!pack || pack.id !== monthId) return PACKS[monthId] || null;
      PACKS[pack.id] = pack;
      writeCache();
      publish();
      return pack;
    } catch (e) {
      // Offline or a Pages hiccup: whatever is cached (or built in) stays in charge.
      return PACKS[monthId] || null;
    }
  })();
  INFLIGHT_MONTHS.set(monthId, request);
  try {
    return await request;
  } finally {
    if (INFLIGHT_MONTHS.get(monthId) === request) INFLIGHT_MONTHS.delete(monthId);
  }
}

// The wardrobe shows items from several months at once. Fetch their schedules
// on demand, publishing each arrival separately; offline hints stay unknown.
export async function ensureAdventWardrobePacks(onLoaded) {
  await loadAdventManifest();
  // Startup or a calendar request may have finished since the first paint.
  onLoaded?.();
  const today = getTodayUtcDateStr();
  const missing = getAdventMonths().filter(m => m.pack && m.from <= today && !isAdventMonthLoaded(m.id, m));
  await Promise.all(missing.map(async month => {
    const pack = await loadAdventMonth(month.id);
    if (pack) onLoaded?.();
  }));
}

// The month the game needs right now. Called once at launch; a missing network
// is not an error and never blocks the first frame.
export async function ensureAdventMonth({ force = false } = {}) {
  applyCachedAdventPacks();
  // A WebView may stay open across UTC midnight, including while offline.
  const withCurrent = withBuiltCurrentMonth(MANIFEST);
  if (withCurrent !== MANIFEST) { MANIFEST = withCurrent; publish(); }
  const cached = readCache();
  const fresh = cached && cached.revision === MANIFEST_CACHE_REVISION && Date.now() - cached.savedAt < PACK_TTL_MS;
  // A slow manifest must not block the known current month's pack. Start both
  // independently, then re-resolve in case the refreshed index added a month.
  const today = getTodayUtcDateStr();
  const known = getAdventMonthFor(today);
  const monthRequest = known?.pack && known.from <= today && today <= known.to && !PACKS[known.id]
    ? loadAdventMonth(known.id) : null;
  const indexRequest = force || !fresh ? loadAdventManifest({ force }) : null;
  await Promise.all([monthRequest, indexRequest]);
  const month = getAdventMonthFor(getTodayUtcDateStr());
  if (month && !PACKS[month.id] && (!monthRequest || month.id !== known?.id)) await loadAdventMonth(month.id);
  return month;
}

export function getLoadedAdventPacks() {
  return PACKS;
}

export function getAdventPackLoadedAt() {
  return INDEX_AT;
}

export function resetAdventPacksForTests() {
  PACKS = {};
  MANIFEST = [];
  INDEX_AT = 0;
  INDEX_REVISION = 0;
  INFLIGHT = null;
  INFLIGHT_MONTHS.clear();
  LOADED_FROM_CACHE = false;
}
