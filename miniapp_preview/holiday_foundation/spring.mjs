// Spring-event calendar and profile-scoped progress helpers ("Первая поляна").
// Seeds drop from battles by region between Mar 5 and Apr 30; every collected
// seed plants one of 21 pots on the garage showcase. Dates are UTC and windows
// are half-open, mirroring holiday_foundation/valentine.mjs: the calendar
// describes windows only — drop/pickup gating lives in the runtime layer.
// Artwork ships later in a hosted pack (v1); until then the bundled glyphs in
// SPRING_POTS are the placeholder renderings (same fallback idea as tree
// ornaments). See docs/SPRING_EVENT_PLAN.md.
import { isDevToolsEnabled, raidNowMs } from '../src/dev_clock.js';

export const SPRING_PROGRESS_KEY = 'raid:spring:v1';
// The next agreed event cycle, not an assumption that it repeats every year.
export const SPRING_CYCLE_YEAR = 2027;
export const SPRING_POT_COUNT = 21;
export const SPRING_REGIONS = Object.freeze(['fire', 'air', 'earth', 'water', 'spring']);

const PROGRESS_VERSION = 1;
const DAY_MS = 86_400_000;

// Showcase positions are percentages of the garage stand, provisional until
// the spring scene mockup is approved (design/mockups/spring/scene.html).
// Array order is the shelf order used by dev seeding: bottom tier, then
// middle, then top, centerpiece last. The centerpiece seed is the boss seed:
// it drops from boss battles in any region.
export const SPRING_POTS = Object.freeze([
  { id: 'spr_earth_partisan', region: 'earth', glyph: '🌱', x: 11, y: 80, nameRu: 'Подснежник-партизан', nameEn: 'Partisan Snowdrop' },
  { id: 'spr_water_lily', region: 'water', glyph: '🪷', x: 23, y: 80, nameRu: 'Кувшинка-ныряльщица', nameEn: 'Diving Waterlily' },
  { id: 'spr_earth_carrot', region: 'earth', glyph: '🥕', x: 36, y: 80, nameRu: 'Морковь-цветок «Сюрприз»', nameEn: 'Surprise Carrotflower' },
  { id: 'spr_water_onion', region: 'water', glyph: '🧅', x: 50, y: 80, nameRu: 'Морской лук «Капитан»', nameEn: 'Captain Sea Onion' },
  { id: 'spr_earth_cactus', region: 'earth', glyph: '🌵', x: 64, y: 80, nameRu: 'Кактус-оптимист', nameEn: 'Optimist Cactus' },
  { id: 'spr_water_jelly', region: 'water', glyph: '🪼', x: 77, y: 80, nameRu: 'Медуза-цветок «Дрейф»', nameEn: 'Drift Jellybloom' },
  { id: 'spr_earth_clover', region: 'earth', glyph: '🍀', x: 90, y: 80, nameRu: 'Клевер «Везунчик»', nameEn: 'Lucky Clover' },
  { id: 'spr_air_dandelion', region: 'air', glyph: '🌼', x: 11, y: 58, nameRu: 'Одуванчик-невидимка', nameEn: 'Invisible Dandelion' },
  { id: 'spr_fire_pyromaniac', region: 'fire', glyph: '🌺', x: 23, y: 58, nameRu: 'Лютик-пироман', nameEn: 'Pyromaniac Buttercup' },
  { id: 'spr_air_daisy', region: 'air', glyph: '💮', x: 36, y: 58, nameRu: 'Облачная ромашка', nameEn: 'Cloud Daisy' },
  { id: 'spr_fire_poppy', region: 'fire', glyph: '🔥', x: 50, y: 58, nameRu: 'Мак «Костерок»', nameEn: 'Bonfire Poppy' },
  { id: 'spr_air_aster', region: 'air', glyph: '🌸', x: 64, y: 58, nameRu: 'Астра «Самолётик»', nameEn: 'Paper-Plane Aster' },
  { id: 'spr_fire_tulip', region: 'fire', glyph: '🌷', x: 77, y: 58, nameRu: 'Тюльпан «Поджигай!»', nameEn: 'Arson Tulip' },
  { id: 'spr_air_windflower', region: 'air', glyph: '🪻', x: 90, y: 58, nameRu: 'Цветок-ветер «Попутный»', nameEn: 'Tailwind Bloom' },
  { id: 'spr_fire_hibiscus', region: 'fire', glyph: '🌹', x: 13, y: 36, nameRu: 'Роза «Фейерверк»', nameEn: 'Firework Hibiscus' },
  { id: 'spr_earth_rockbreaker', region: 'earth', glyph: '🌿', x: 27, y: 36, nameRu: 'Камнеломка «Скалолаз»', nameEn: 'Mountaineer Saxifrage' },
  { id: 'spr_air_puffball', region: 'air', glyph: '🌾', x: 41, y: 36, nameRu: 'Пушинка «Ветер в голове»', nameEn: 'Featherhead Puffbloom' },
  { id: 'spr_water_lotus', region: 'water', glyph: '🪷', x: 59, y: 36, nameRu: 'Лотос «Водолаз»', nameEn: 'Diver Lotus' },
  { id: 'spr_fire_edelweiss', region: 'fire', glyph: '🥀', x: 73, y: 36, nameRu: 'Эдельвейс на углях', nameEn: 'Ember Edelweiss' },
  { id: 'spr_water_reeds', region: 'water', glyph: '🌱', x: 87, y: 36, nameRu: 'Камыш «Дудник»', nameEn: 'Flautist Reed' },
  { id: 'spr_spring_rex', region: 'spring', glyph: '🌼', x: 50, y: 15, nameRu: 'Царь-мимоза', nameEn: 'Mimosa Rex' },
]);
export const SPRING_POT_IDS = Object.freeze(SPRING_POTS.map(pot => pot.id));
const SPRING_POT_ID_SET = new Set(SPRING_POT_IDS);
export const SPRING_CENTERPIECE_ID = 'spr_spring_rex';

// The shelf wakes up by total pots planted (the truck-stage pattern, gardened).
export const SPRING_STAGES = Object.freeze([
  { at: 0, id: 'shelf', nameRu: 'Полка готова', nameEn: 'The shelf is ready', noteRu: 'Полка готова. Семян пока нет — но это ненадолго.', noteEn: 'The shelf is ready. No seeds yet — but not for long.' },
  { at: 1, id: 'first_sprout', nameRu: 'Первый росток', nameEn: 'First sprout', noteRu: 'Первый росток! Кто-то весной просыпается раньше всех.', noteEn: 'The first sprout! Somebody wakes up before everyone else.' },
  { at: 4, id: 'sprouts', nameRu: 'Всходы', nameEn: 'Sprouts', noteRu: 'Всходы дружно пробились. Весна официально началась.', noteEn: 'The sprouts broke through together. Spring is officially on.' },
  { at: 7, id: 'leaves', nameRu: 'Листья', nameEn: 'Leaves', noteRu: 'Листья развернулись. Горшочки уже не горшочки, а почти грядки.', noteEn: 'Leaves unfurled. Pots are no longer pots — they are almost beds.' },
  { at: 10, id: 'buds', nameRu: 'Бутоны', nameEn: 'Buds', noteRu: 'Бутоны! Тише — они притворяются, что это не они.', noteEn: 'Buds! Quiet — they are pretending it is not them.' },
  { at: 13, id: 'bloom', nameRu: 'Цветение', nameEn: 'Bloom', noteRu: 'Цветение. Ангар пахнет лучше, чем обычно пахнет ангар.', noteEn: 'Bloom. The hangar smells better than a hangar usually smells.' },
  { at: 16, id: 'butterflies', nameRu: 'Бабочки', nameEn: 'Butterflies', noteRu: 'Бабочки прилетели сами. Мы их не звали, но рады.', noteEn: 'Butterflies arrived on their own. We did not invite them, but we are glad.' },
  { at: 21, id: 'greenhouse', nameRu: 'Оранжерея в сборе', nameEn: 'Greenhouse complete', noteRu: 'Оранжерея в сборе. Царь-мимоза доволен. Почти.', noteEn: 'The greenhouse is complete. Mimosa Rex is pleased. Almost.' },
]);

// Humorous monster/pilot bouquets at pot milestones (no second grind track).
export const SPRING_BOUQUETS = Object.freeze([
  { at: 7, id: 'spr_bouquet_cloves', fromRu: 'Штурмовик', fromEn: 'Assault', nameRu: 'Букет «Гвоздики»', nameEn: '"Cloves" Bouquet', textRu: 'Букет «Гвоздики». Настоящие. Из гвоздей. Пахнет победой и машинным маслом.', textEn: 'A "Cloves" bouquet. Real ones. Made of nails. Smells of victory and machine oil.' },
  { at: 14, id: 'spr_bouquet_thorns', fromRu: 'ёж с границы', fromEn: 'the border hedgehog', nameRu: 'Букет «Три шипа и ромашка»', nameEn: '"Three Thorns and a Daisy" Bouquet', textRu: 'Букет «Три шипа и ромашка». Даровано с любовью и осмотрительностью.', textEn: 'A "Three Thorns and a Daisy" bouquet. Given with love and caution.' },
  { at: 21, id: 'spr_bouquet_rex', fromRu: 'садовник ангара', fromEn: 'the hangar gardener', nameRu: 'Букет от Царь-мимозы', nameEn: 'Bouquet from Mimosa Rex', textRu: 'Букет от Царь-мимозы. Первый цветок весны — ей, кто посадил двадцать первый горшочек.', textEn: 'A bouquet from Mimosa Rex. The first flower of spring goes to whoever planted pot twenty-one.' },
]);
const SPRING_BOUQUET_ID_SET = new Set(SPRING_BOUQUETS.map(b => b.id));

export function springPotIds() { return new Set(SPRING_POT_ID_SET); }

export function springStageForCount(count) {
  const n = Math.max(0, Math.trunc(Number(count) || 0));
  let stage = SPRING_STAGES[0];
  for (const s of SPRING_STAGES) if (n >= s.at) stage = s;
  return stage;
}

export function springBouquetsUnlocked(count) {
  const n = Math.max(0, Math.trunc(Number(count) || 0));
  return SPRING_BOUQUETS.filter(b => n >= b.at);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validYear(year) {
  return Number.isInteger(year) && year >= 1000 && year <= 9999;
}

// Dates are UTC and windows are half-open. The event stays open until May 1;
// after the voluntary-completion date the collection can be finished early.
export function springDates(year) {
  if (!validYear(year)) throw new RangeError('Invalid spring event year');
  return {
    year,
    downloadAt: Date.UTC(year, 1, 26), // lazy preload: one week before eventAt, pack ready by activation day
    eventAt: Date.UTC(year, 2, 5),
    bouquetAt: Date.UTC(year, 2, 8),
    voluntaryCompletionAt: Date.UTC(year, 3, 15),
    eventEndsAt: Date.UTC(year, 4, 1),
  };
}

export function springCalendar(year, nowMs) {
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid current time');
  const dates = springDates(year);
  let period = 'before_download';
  if (nowMs >= dates.eventEndsAt) period = 'after_event';
  else if (nowMs >= dates.voluntaryCompletionAt) period = 'extended_event';
  else if (nowMs >= dates.eventAt) period = 'event';
  else if (nowMs >= dates.downloadAt) period = 'download_only';

  return {
    ...dates,
    period,
    mayRequestPack: nowMs >= dates.downloadAt && nowMs < dates.eventEndsAt,
    canDropOrCollectLoot: nowMs >= dates.eventAt && nowMs < dates.eventEndsAt,
    canVoluntarilyComplete: nowMs >= dates.voluntaryCompletionAt && nowMs < dates.eventEndsAt,
    isBouquetDay: nowMs >= dates.bouquetAt && nowMs < dates.bouquetAt + DAY_MS,
    ignorePendingLoot: nowMs >= dates.eventEndsAt,
  };
}

export function readSpringProgress(storage) {
  if (!storage || typeof storage.getItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  let raw;
  try { raw = storage.getItem(SPRING_PROGRESS_KEY); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  if (raw === null || raw === undefined) return { ok: true, data: { version: PROGRESS_VERSION, years: {} } };
  let data;
  try { data = JSON.parse(raw); }
  catch (ignored) { return { ok: false, reason: 'invalid_progress' }; }
  if (!isRecord(data) || !Number.isInteger(data.version)) return { ok: false, reason: 'invalid_progress' };
  if (data.version !== PROGRESS_VERSION) return { ok: false, reason: 'unsupported_version' };
  if (!isRecord(data.years)) return { ok: false, reason: 'invalid_progress' };
  return { ok: true, data };
}

function writeSpringProgress(storage, data) {
  if (!storage || typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  try { storage.setItem(SPRING_PROGRESS_KEY, JSON.stringify(data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true };
}

function collectionSnapshot(data, year) {
  const key = String(year);
  const hasBucket = Object.hasOwn(data.years, key);
  const bucket = hasBucket ? data.years[key] : null;
  if (hasBucket && !isRecord(bucket)) return null;
  const collected = bucket && Object.hasOwn(bucket, 'collected') ? bucket.collected : [];
  if (!Array.isArray(collected) || collected.some(id => typeof id !== 'string')) return null;
  // Unknown IDs and extra fields are retained verbatim (forward safety);
  // only catalog IDs count toward this year's 21-pot collection.
  const owned = collected.filter(id => SPRING_POT_ID_SET.has(id));
  return { bucket, collected, ids: [...new Set(owned)], count: new Set(owned).size, complete: new Set(owned).size === SPRING_POT_COUNT };
}

export function readSpringCollection(storage, { year = SPRING_CYCLE_YEAR } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  return { ok: true, count: snapshot.count, complete: snapshot.complete, collectedIds: snapshot.ids };
}

export function readSpringCollectedIds(storage, { year = SPRING_CYCLE_YEAR } = {}) {
  const result = readSpringCollection(storage, { year });
  if (!result.ok) return result;
  return { ok: true, ids: result.collectedIds };
}

// Records a seed only AFTER the game confirms that its board cell was picked up.
export function recordSpringSeed(storage, { year = SPRING_CYCLE_YEAR, seedId } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (typeof seedId !== 'string' || !SPRING_POT_ID_SET.has(seedId)) return { ok: false, reason: 'unknown_seed' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  if (snapshot.collected.includes(seedId)) {
    return { ok: true, added: false, count: snapshot.count, complete: snapshot.complete };
  }
  const collected = [...snapshot.collected, seedId];
  progress.data.years[String(year)] = { ...snapshot.bucket, collected };
  const written = writeSpringProgress(storage, progress.data);
  if (!written.ok) return written;
  const owned = new Set(collected.filter(id => SPRING_POT_ID_SET.has(id)));
  return { ok: true, added: true, count: owned.size, complete: owned.size === SPRING_POT_COUNT };
}

export function readSpringShownBouquetIds(storage, { year = SPRING_CYCLE_YEAR } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const bucket = progress.data.years[String(year)];
  if (bucket === undefined) return { ok: true, ids: [] };
  if (!isRecord(bucket)) return { ok: false, reason: 'invalid_progress' };
  const shown = Object.hasOwn(bucket, 'bouquetsShown') ? bucket.bouquetsShown : [];
  if (!Array.isArray(shown) || shown.some(id => typeof id !== 'string')) return { ok: false, reason: 'invalid_progress' };
  return { ok: true, ids: [...new Set(shown.filter(id => SPRING_BOUQUET_ID_SET.has(id)))] };
}

export function markSpringBouquetsShown(storage, { year = SPRING_CYCLE_YEAR, bouquetIds = [] } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const bucket = isRecord(progress.data.years[String(year)]) ? progress.data.years[String(year)] : {};
  const current = Array.isArray(bucket.bouquetsShown) ? bucket.bouquetsShown : [];
  const merged = [...new Set([...current, ...bouquetIds].filter(id => SPRING_BOUQUET_ID_SET.has(id)))];
  progress.data.years[String(year)] = { ...bucket, bouquetsShown: merged };
  const written = writeSpringProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, ids: merged };
}

// Closing the event early is allowed from the voluntary date, or any time the
// collection is already complete. Records completedAt exactly once.
export function completeSpringEvent(storage, { year = SPRING_CYCLE_YEAR, nowMs = raidNowMs() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (!Number.isFinite(nowMs)) return { ok: false, reason: 'invalid_time' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  const existing = snapshot.bucket && Object.hasOwn(snapshot.bucket, 'completedAt') ? snapshot.bucket.completedAt : null;
  if (existing !== null && existing !== undefined) return { ok: true, alreadyCompleted: true, completedAt: existing };
  if (!snapshot.complete && !springCalendar(year, nowMs).canVoluntarilyComplete) {
    return { ok: false, reason: 'too_early' };
  }
  progress.data.years[String(year)] = { ...snapshot.bucket, completedAt: nowMs };
  const written = writeSpringProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, alreadyCompleted: false, completedAt: nowMs };
}

// --- Debug seeding (the debug gate itself lives in dev_clock.js) ---

export function readDevSpringProgress(storage) {
  const result = readSpringCollection(storage, { year: SPRING_CYCLE_YEAR });
  return { pots: result.ok ? result.count : 0 };
}

export function applyDevSpringProgress(storage, { pots = 0 } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  if (!storage || typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const want = Math.max(0, Math.min(SPRING_POT_COUNT, Math.trunc(Number(pots) || 0)));
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const bucket = { ...(isRecord(progress.data.years[String(SPRING_CYCLE_YEAR)]) ? progress.data.years[String(SPRING_CYCLE_YEAR)] : {}) };
  bucket.collected = SPRING_POT_IDS.slice(0, want);
  bucket.bouquetsShown = springBouquetsUnlocked(want).map(b => b.id);
  delete bucket.completedAt;
  progress.data.years[String(SPRING_CYCLE_YEAR)] = bucket;
  const written = writeSpringProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, pots: want };
}
