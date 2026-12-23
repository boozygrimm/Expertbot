// Hangar Dacha runtime ("Дачный сезон"). DACHA_RELEASE_ENABLED is on;
// outside the release window the UTC calendar gates keep the event inert.
// Dev previews (localhost / 127.0.0.1 / *.e2b.app with
// window.__RAID_DACHA_PREVIEW__) can exercise it before release approval.
// Mechanics mirror spring_event.js: board drops with run counters, a garage
// intro story (mangal artifact -> active display), a tabbed event window,
// one prop per collected catalog item appearing in the hangar scene, the
// artificial sun igniting from battle statistics like the tree garlands,
// claimable trail rewards and a one-time souvenir pick. Secondary loot
// (monster marinade recipes + pilot campfire tales) is plain board loot
// after the full 20/20 catalog, gated at spawn, collect and record.
import { profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { isClassUnlocked, pilotArtPath } from './config_data.js';
import { COSMETIC_TRAILS, equipCosmetic, readCosmeticsState, unlockCosmeticId } from './advent_cosmetics.js';
import { DACHA_ITEM_COUNT, DACHA_ITEMS, DACHA_ITEM_IDS, DACHA_PROGRESS_KEY,
  DACHA_RECIPES, DACHA_RECIPE_IDS, DACHA_TALES, DACHA_TALE_IDS, DACHA_TRAILS,
  completeDachaEvent, completeDachaIntroduction, dachaCycleYearAt, dachaCalendar,
  dachaDates, dachaRecipeForMonster, dachaSunState, dachaTrailsUnlocked,
  readDachaCollection, readDachaProgress, recordDachaArtifact, recordDachaChain,
  recordDachaItem, recordDachaRecipe, recordDachaSpecialKill, recordDachaTale } from '../holiday_foundation/dacha.mjs';
import { ensureDachaPack, getDachaAssetUrl, getDachaPackStatus,
  initDachaPackLoader, isDachaDevelopmentPreview } from './dacha_pack.mjs';
import { isDevToolsEnabled, raidNowMs } from './dev_clock.js';
import { applyDevDachaProgress as applyDevDachaProgressToStorage,
  readDevDachaProgress as readDevDachaProgressFromStorage } from '../holiday_foundation/dacha.mjs';

export const DACHA_RELEASE_ENABLED = true;
// Annual cycle by current date (see dachaCycleYearAt): every summer the
// event launches by season without a code change.
const cycleYear = (nowMs = raidNowMs()) => dachaCycleYearAt(nowMs);
const PROGRESS_KEY = DACHA_PROGRESS_KEY;

const REGION_META = Object.freeze({
  fire: { ru: 'Огонь', en: 'Fire', solid: '#ff8a5c' },
  air: { ru: 'Воздух', en: 'Air', solid: '#7fd0e8' },
  earth: { ru: 'Земля', en: 'Earth', solid: '#8fce74' },
  water: { ru: 'Вода', en: 'Water', solid: '#5cb8e8' },
});
const REGION_ORDER = Object.freeze(['fire', 'air', 'earth', 'water']);
const ITEM_BY_ID = new Map(DACHA_ITEMS.map(item => [item.id, item]));
const RECIPE_BY_ID = new Map(DACHA_RECIPES.map(entry => [entry.id, entry]));
const TALE_BY_ID = new Map(DACHA_TALES.map(entry => [entry.id, entry]));

// Plot layout over the hangar scene (percentages of the scene box): the
// mangal anchors the plot center-front; props fill around it as collected.
// The full plot matches the approved scene mockup composition.
const PLOT_SLOTS = Object.freeze({
  dac_earth_wood: { x: 9, bottom: 7, w: 13 },
  dac_water_barrel: { x: 88, bottom: 8, w: 11 },
  dac_water_icebox: { x: 24, bottom: 7, w: 12 },
  dac_water_kvass: { x: 43, bottom: 9, w: 10 },
  dac_water_cucumbers: { x: 57, bottom: 15, w: 11 },
  dac_water_washer: { x: 69, bottom: 8, w: 12 },
  dac_air_pipe: { x: 35, bottom: 13, w: 11 },
  dac_fire_moss: { x: 23, bottom: 19, w: 11 },
  dac_fire_kettle: { x: 71, bottom: 17, w: 11 },
  dac_earth_beds: { x: 13, bottom: 16, w: 15 },
  dac_air_hammock: { x: 83, bottom: 19, w: 16 },
  dac_fire_embers: { x: 33, bottom: 27, w: 12 },
  dac_fire_skewers: { x: 64, bottom: 25, w: 12 },
  dac_earth_hearth: { x: 79, bottom: 29, w: 12 },
  dac_air_bellows: { x: 15, bottom: 31, w: 12 },
  dac_air_fan: { x: 86, bottom: 33, w: 12 },
  dac_earth_table: { x: 34, bottom: 37, w: 16 },
  dac_earth_chairs: { x: 63, bottom: 39, w: 15 },
  dac_fire_grate: { x: 50, bottom: 33, w: 14 },
  dac_air_sail: { x: 50, bottom: 44, w: 32 },
});
const MANGAL_SLOT = Object.freeze({ x: 50, bottom: 5, w: 19 });
const LOUNGERS_SLOT = Object.freeze({ x: 50, bottom: 40, w: 46 });

export const DACHA_TRAIL_REWARDS = Object.freeze([
  { id: 'dac_trail_smoke', titleRu: 'Дымок', titleEn: 'Smokelet', metric: 'items', threshold: 5,
    descRu: 'Тёплый дымок с мангала, вьющийся следом за цепочкой.', descEn: 'A warm grill smokelet curling behind your chain.',
    conditionRu: '5 предметов дачи', conditionEn: '5 dacha items' },
  { id: 'dac_trail_hangar', titleRu: 'Дача в ангаре', titleEn: 'Hangar Dacha', metric: 'items', threshold: 15,
    descRu: 'Домашняя пыль ангара и дымок — как вечер у мангала.', descEn: 'Hangar dust and grill smoke — like an evening by the mangal.',
    conditionRu: '15 предметов дачи', conditionEn: '15 dacha items' },
  { id: 'dac_trail_sun', titleRu: 'У искусственного солнца', titleEn: 'By the Artificial Sun', metric: 'secondary', threshold: 5,
    descRu: 'Солнечные зайчики и пахучий дымок — дача удалась.', descEn: 'Sunbeams and fragrant smoke — the dacha worked out.',
    conditionRu: '5 рецептов или баек', conditionEn: '5 recipes or tales' },
]);

const STORY_STAGES = new Set(['none', 'artifact_found', 'active']);

let hooks = {};
let UI_TIMER = 0;

export function registerDachaHooks(next) { hooks = { ...hooks, ...(next || {}) }; }
function progressChanged() {
  // A background sync hook must never wedge the garage UI: rendering the
  // event state is what keeps every story button alive.
  try { hooks.onProgressChanged?.(); } catch (ignored) { /* storage/sync failure must not block the UI */ }
  refreshDachaUi();
}

function enabled() { return DACHA_RELEASE_ENABLED || isDachaDevelopmentPreview(); }
export function isDachaEventWindow(nowMs = raidNowMs()) {
  return enabled() && dachaCalendar(cycleYear(nowMs), nowMs).canDropOrCollectLoot;
}
export function isDachaPackWindow(nowMs = raidNowMs()) {
  return enabled() && dachaCalendar(cycleYear(nowMs), nowMs).mayRequestPack;
}

function text(ru, en) { return isEn() ? en : ru; }
function readBucket() {
  const progress = readDachaProgress(profileStorage);
  if (!progress.ok) return { ok: false, progress, bucket: {} };
  const bucket = progress.data.years[String(cycleYear())];
  return { ok: true, progress, bucket: bucket && typeof bucket === 'object' ? bucket : {} };
}
function writeBucket(patch) {
  const state = readBucket();
  if (!state.ok) return { ok: false };
  const data = state.progress.data;
  const bucket = { ...state.bucket, ...(patch || {}) };
  data.years[String(cycleYear())] = bucket;
  try { profileStorage.setItem(PROGRESS_KEY, JSON.stringify(data)); }
  catch (ignored) { return { ok: false }; }
  return { ok: true, bucket };
}
function collection() {
  return readDachaCollection(profileStorage, { year: cycleYear() });
}
// The story stage lives in the profile bucket next to the foundation fields
// (the foundation preserves unknown bucket fields verbatim). A seeded
// collection without a stage reads as an already-active display.
function dachaStoryStage() {
  const { bucket } = readBucket();
  if (STORY_STAGES.has(bucket.stage)) {
    if (bucket.stage === 'none') {
      const result = collection();
      if (result.ok && result.count > 0) return 'active';
    }
    return bucket.stage;
  }
  const result = collection();
  return result.ok && result.count > 0 ? 'active' : 'none';
}
function isPlayerDachaComplete() {
  const { bucket } = readBucket();
  return bucket.completedAt !== null && bucket.completedAt !== undefined;
}
function dachaMetrics(nowMs = raidNowMs()) {
  const result = collection();
  const items = result.ok ? result.collectedIds : [];
  const regions = new Set(items.map(id => ITEM_BY_ID.get(id)?.region).filter(Boolean));
  return {
    result,
    itemIds: items,
    itemCount: result.ok ? result.count : 0,
    complete: result.ok ? result.complete : false,
    regionsFound: regions.size,
    recipeIds: result.ok ? result.recipeIds : [],
    taleIds: result.ok ? result.taleIds : [],
    secondaryCount: result.ok ? result.secondaryCount : 0,
    stats: result.ok ? result.stats : normalizeZeroStats(),
    sun: result.ok ? result.sun : dachaSunState({}),
  };
}
function normalizeZeroStats() {
  return { maxChain: 0, chains5Plus: 0, tilesCleared: 0, specialsKilled: 0 };
}
function itemRecord(id) { return ITEM_BY_ID.get(id) || null; }
function regionTitle(region) {
  const meta = REGION_META[region];
  return meta ? (isEn() ? meta.en : meta.ru) : region;
}
function itemTitle(item) { return isEn() ? item.nameEn : item.nameRu; }
function dachaEl(id) { return typeof document === 'undefined' ? null : document.getElementById(id); }

// --- Board drops -------------------------------------------------------------
// The roll runs downstream of the UTC and verified-pack gates and shares the
// seasonal run counters (max 3 finds per run, at least 8 special kills
// between finds). The mangal drops guaranteed before the intro; catalog
// items drop by battle region during the active stage; after 20/20 plain
// secondary loot drops — recipes authored by the killed special monster
// (deterministic when the kill context names the type), tales authored by
// randomly picked unlocked pilots.
function unlockedPilotIds() {
  // Tales are authored by pilot personas of the gameplay classes; a tale
  // drops only for an unlocked class (Valentine letters precedent).
  const ids = new Set();
  for (const entry of DACHA_TALES) {
    try { if (isClassUnlocked(entry.pilotId)) ids.add(entry.pilotId); }
    catch (ignored) { /* class state is best-effort here */ }
  }
  return ids;
}

export function rollDachaBoardDrop({ region = 'earth', isBoss = false, boardLoot = [],
  canSpawn = true, runState = null, rng = Math.random, nowMs = raidNowMs(),
  monsterType = null, unlockedPilots = null } = {}) {
  if (!isDachaEventWindow(nowMs) || isPlayerDachaComplete()
      || getDachaPackStatus().state !== 'ready') return null;
  const stage = dachaStoryStage();
  const metrics = dachaMetrics(nowMs);
  if (!metrics.result.ok) return null;
  const year = cycleYear(nowMs);
  const pending = new Set((boardLoot || []).filter(item => item?.year === year).map(item => item.id || item.kind));
  if (stage === 'none') {
    if (!canSpawn || pending.has('mangal')) return null;
    return {
      loot: { kind: 'mangal', year },
      toast: text('Монстр выбил мангал!', 'A monster knocked out the mangal!'),
    };
  }
  if (stage !== 'active') return null;

  // Battle statistics feed the sun: a special kill counts before the roll,
  // exactly like the tree garland stats in rollSeasonalBoardOrnamentDrop.
  recordDachaSpecialKill(profileStorage, { year });

  const uncollected = DACHA_ITEM_IDS.filter(id => !metrics.itemIds.includes(id));
  const secondaryPhase = uncollected.length === 0;
  let pool = [];
  if (secondaryPhase) {
    const ownedRecipes = new Set(metrics.recipeIds);
    const ownedTales = new Set(metrics.taleIds);
    const pilots = unlockedPilots instanceof Set ? unlockedPilots : unlockedPilotIds();
    const talePool = DACHA_TALES.filter(entry => !ownedTales.has(entry.id)
      && (pilots.size === 0 || pilots.has(entry.pilotId)));
    pool = [
      ...DACHA_RECIPES.filter(entry => !ownedRecipes.has(entry.id)).map(entry => ({ kind: 'recipe', id: entry.id, monsterType: entry.monsterType })),
      ...talePool.map(entry => ({ kind: 'tale', id: entry.id, pilotId: entry.pilotId })),
    ];
  } else {
    pool = uncollected.map(id => ({ kind: 'item', id }));
  }
  if (!pool.length) return null;
  const regionalItems = secondaryPhase ? [] : pool.filter(entry => itemRecord(entry.id)?.region === region);

  let count = 0, since = 8;
  if (runState) {
    count = Math.max(0, Math.min(3, Math.floor(Number(runState.seasonalOrnamentsDroppedThisRun) || 0)));
    since = Math.max(0, Math.min(8, Math.floor(Number(runState.seasonalOrnamentKillsSinceDrop) || 0)));
    since = Math.min(8, since + 1);
    runState.seasonalOrnamentKillsSinceDrop = since;
  }
  if (!canSpawn || (runState && (count >= 3 || since < 8))) return null;
  const chance = isBoss ? 1 : (secondaryPhase ? 0.35 : (regionalItems.length ? 0.55 : 0.35));
  if (rng() >= chance) return null;

  let loot;
  if (secondaryPhase) {
    const byMonster = monsterType !== null && monsterType !== undefined
      ? dachaRecipeForMonster(monsterType) : null;
    const monsterEntry = byMonster && pool.find(entry => entry.kind === 'recipe' && entry.id === byMonster.id);
    let pick = null;
    if (monsterEntry && !pending.has(monsterEntry.id)) {
      pick = monsterEntry;
    } else {
      const options = pool.filter(entry => !pending.has(entry.id));
      if (!options.length) return null;
      pick = options[Math.max(0, Math.min(options.length - 1, Math.floor(rng() * options.length)))];
    }
    loot = pick.kind === 'recipe'
      ? { kind: 'recipe', id: pick.id, monsterType: pick.monsterType, year }
      : { kind: 'tale', id: pick.id, pilotId: pick.pilotId, year };
  } else {
    const options = (regionalItems.length ? regionalItems : pool).filter(entry => !pending.has(entry.id));
    if (!options.length) return null;
    const pick = options[Math.max(0, Math.min(options.length - 1, Math.floor(rng() * options.length)))];
    loot = { kind: 'item', id: pick.id, year };
  }
  if (runState) {
    runState.seasonalOrnamentsDroppedThisRun = count + 1;
    runState.seasonalOrnamentKillsSinceDrop = 0;
  }
  const toast = loot.kind === 'recipe'
    ? text('Рецепт маринада!', 'A marinade recipe!')
    : loot.kind === 'tale'
      ? text('Байка у мангала!', 'A campfire tale!')
      : text(`Находка для дачи · ${regionTitle(itemRecord(loot.id).region)}`, `A dacha find · ${regionTitle(itemRecord(loot.id).region)}`);
  return { loot, toast };
}

// Battle-stat hook: chains feed the artificial sun (hooked next to the tree
// garland hook in turn resolution). The DOM/sync refresh happens only when
// the sun actually lights a new step; the storage write is always cheap.
export function onDachaChainResolved(chainLen) {
  const len = Math.floor(Number(chainLen) || 0);
  if (len <= 0) return false;
  if (dachaStoryStage() !== 'active') return false;
  const before = dachaSunState(dachaMetrics().stats);
  const saved = recordDachaChain(profileStorage, { year: cycleYear(), chainLen: len });
  if (!saved.ok) return false;
  const after = dachaSunState(saved.stats);
  if (after.litSteps > before.litSteps || after.full !== before.full) progressChanged();
  return true;
}

// A board cell is consumed only after the matching record function succeeds.
// Secondary cells refuse to record before the full catalog (owner model) —
// spawn already gates it; collect gates legacy cells too.
export function collectDachaBoardLoot(loot, { nowMs = raidNowMs() } = {}) {
  const unavailable = text('Находку нельзя забрать сейчас.', 'This find cannot be collected now.');
  if (!isDachaEventWindow(nowMs) || getDachaPackStatus().state !== 'ready'
      || !loot || !['mangal', 'item', 'recipe', 'tale'].includes(loot.kind) || loot.year !== cycleYear(nowMs)) {
    return { keepOnBoard: true, text: unavailable };
  }
  const stage = dachaStoryStage();
  const year = cycleYear(nowMs);
  if (loot.kind === 'mangal') {
    if (stage !== 'none') return { keepOnBoard: true, text: unavailable };
    const saved = recordDachaArtifact(profileStorage, { year, nowMs });
    if (!saved.ok) return { keepOnBoard: true, text: unavailable };
    progressChanged();
    return { kind: 'dacha_artifact', text: text('Мангал найден! Загляни в ангар.', 'The mangal is found! Visit the Garage.') };
  }
  if (stage !== 'active') return { keepOnBoard: true, text: unavailable };
  const metrics = dachaMetrics(nowMs);
  if (loot.kind === 'item') {
    const item = itemRecord(loot.id);
    if (!item) return { keepOnBoard: true, text: unavailable };
    if (metrics.itemIds.includes(item.id)) {
      return { kind: 'duplicate', text: text('Этот предмет уже на участке.', 'This item is already on the plot.') };
    }
    const saved = recordDachaItem(profileStorage, { year, itemId: item.id });
    if (!saved.ok) return { keepOnBoard: true, text: unavailable };
    if (!saved.added) return { kind: 'duplicate', text: text('Этот предмет уже на участке.', 'This item is already on the plot.') };
    progressChanged();
    if (saved.complete) {
      return { kind: 'dacha_item', text: text('Коллекция собрана! Рецепты и байки теперь падают в боях.', 'Collection complete! Recipes and tales now drop in battles.') };
    }
    return { kind: 'dacha_item', text: text(`${itemTitle(item)} · ${saved.count}/20`, `${itemTitle(item)} · ${saved.count}/20`) };
  }
  if (loot.kind === 'recipe') {
    if (!metrics.complete) {
      return { keepOnBoard: true, text: text('Сначала собери всю коллекцию дачи — рецепты появятся после.', 'Collect the whole dacha catalog first — recipes come after.') };
    }
    const entry = RECIPE_BY_ID.get(loot.id);
    if (!entry) return { keepOnBoard: true, text: unavailable };
    if (metrics.recipeIds.includes(entry.id)) {
      return { kind: 'duplicate', text: text('Этот рецепт уже записан.', 'This recipe is already written down.') };
    }
    const saved = recordDachaRecipe(profileStorage, { year, recipeId: entry.id });
    if (!saved.ok) return { keepOnBoard: true, text: unavailable };
    if (!saved.added) return { kind: 'duplicate', text: text('Этот рецепт уже записан.', 'This recipe is already written down.') };
    progressChanged();
    return { kind: 'dacha_recipe', text: text(`Рецепт от ${isEn() ? entry.monsterEn : entry.monsterRu} записан!`, `${entry.monsterEn}’s recipe saved!`) };
  }
  // tale
  if (!metrics.complete) {
    return { keepOnBoard: true, text: text('Сначала собери всю коллекцию дачи — байки появятся после.', 'Collect the whole dacha catalog first — tales come after.') };
  }
  const entry = TALE_BY_ID.get(loot.id);
  if (!entry || !isClassUnlocked(entry.pilotId)) return { keepOnBoard: true, text: unavailable };
  if (metrics.taleIds.includes(entry.id)) {
    return { kind: 'duplicate', text: text('Эту байку уже рассказывали.', 'This tale was already told.') };
  }
  const saved = recordDachaTale(profileStorage, { year, taleId: entry.id });
  if (!saved.ok) return { keepOnBoard: true, text: unavailable };
  if (!saved.added) return { kind: 'duplicate', text: text('Эту байку уже рассказывали.', 'This tale was already told.') };
  progressChanged();
  return { kind: 'dacha_tale', text: text(`Байка ${isEn() ? entry.authorEn : entry.authorRu} — в копилку!`, `${entry.authorEn}’s tale saved!`) };
}

export function isDachaLootCollectible(loot, nowMs = raidNowMs()) {
  return isDachaEventWindow(nowMs) && getDachaPackStatus().state === 'ready'
    && loot?.year === cycleYear() && ['mangal', 'item', 'recipe', 'tale'].includes(loot?.kind);
}
export function dachaBoardArtUrl(loot) {
  if (!isDachaLootCollectible(loot)) return '';
  if (loot.kind === 'mangal') return getDachaAssetUrl('mangal');
  if (loot.kind === 'recipe') return getDachaAssetUrl('recipe_scroll');
  if (loot.kind === 'tale') return getDachaAssetUrl('tale_book');
  return itemRecord(loot.id) ? getDachaAssetUrl(loot.id) : '';
}
export function dachaBoardLabel(loot, nowMs = raidNowMs()) {
  if (!loot || loot.year !== cycleYear()) return '';
  if (!isDachaEventWindow(nowMs)) return text('Находка события закрыта', 'Event find closed');
  if (loot.kind === 'mangal') return text('Мангал', 'The Mangal');
  if (loot.kind === 'recipe') return text('Рецепт маринада', 'Marinade recipe');
  if (loot.kind === 'tale') return text('Байка у мангала', 'Campfire tale');
  return text('Предмет для дачи', 'A dacha item');
}

// --- Story actions -----------------------------------------------------------
export function completeDachaIntro() {
  if (!isDachaEventWindow() || getDachaPackStatus().state !== 'ready') return false;
  if (dachaStoryStage() !== 'artifact_found') return false;
  const saved = completeDachaIntroduction(profileStorage, { year: cycleYear() });
  if (saved.ok) progressChanged();
  return saved.ok;
}
export function completeDachaVoluntarily({ nowMs = raidNowMs() } = {}) {
  if (!enabled()) return false;
  const result = completeDachaEvent(profileStorage, { year: cycleYear(nowMs), nowMs });
  if (result.ok && !result.alreadyCompleted) progressChanged();
  return result.ok;
}

// --- Trail rewards -----------------------------------------------------------
function dachaTrailMetricCurrent(reward, metrics) {
  return reward.metric === 'items' ? metrics.itemCount : metrics.secondaryCount;
}
export function getDachaTrailRewardProgress() {
  const metrics = dachaMetrics();
  const { bucket } = readBucket();
  const claimedTrails = new Set(Array.isArray(bucket.claimedTrails) ? bucket.claimedTrails : []);
  const selectedTrailId = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  const cosmetics = readCosmeticsState();
  const unlocked = dachaTrailsUnlocked(metrics.itemIds, metrics.secondaryCount).map(trail => trail.id);
  return DACHA_TRAIL_REWARDS.map(reward => {
    const current = dachaTrailMetricCurrent(reward, metrics);
    const ready = current >= reward.threshold && unlocked.includes(reward.id)
      || claimedTrails.has(reward.id);
    return {
      ...reward, current: Math.min(current, reward.threshold),
      percent: Math.min(100, Math.round(current / reward.threshold * 100)),
      ready,
      selected: selectedTrailId === reward.id,
      owned: claimedTrails.has(reward.id) || cosmetics.unlocked.includes(reward.id),
      equipped: cosmetics.equipped.trail === reward.id,
    };
  });
}
function grantDachaTrail(trailId) {
  const { bucket } = readBucket();
  const claimed = new Set(Array.isArray(bucket.claimedTrails) ? bucket.claimedTrails : []);
  let dirty = false;
  if (!claimed.has(trailId)) { claimed.add(trailId); dirty = true; }
  if (!readCosmeticsState().unlocked.includes(trailId)) {
    if (unlockCosmeticId(trailId, { sync: true })) dirty = true;
  }
  if (dirty) writeBucket({ claimedTrails: [...claimed] });
  return dirty;
}
// The threshold is only the condition; the tap puts the trail into the
// wardrobe for good (spring precedent).
export function claimDachaTrailReward(id) {
  if (getDachaPackStatus().state !== 'ready') return false;
  const reward = getDachaTrailRewardProgress().find(item => item.id === id);
  if (!reward?.ready || reward.owned || !COSMETIC_TRAILS[id]) return false;
  if (!grantDachaTrail(id)) return false;
  progressChanged();
  return true;
}
export function isDachaTrailArchived(id) {
  if (!DACHA_TRAIL_REWARDS.some(reward => reward.id === id)) return false;
  if (dachaCalendar(cycleYear(), raidNowMs()).period !== 'after_event') return false;
  const { bucket } = readBucket();
  const chosen = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  return id !== chosen;
}
function dropArchivedDachaTrail() {
  const worn = readCosmeticsState().equipped.trail;
  if (!worn || !isDachaTrailArchived(worn)) return;
  equipCosmetic('trail', '');
}
export function dachaSouvenirChoices() {
  // Recorded souvenirs stay pickable even if live counters read low.
  const { bucket } = readBucket();
  const recorded = new Set(Array.isArray(bucket.trailSouvenirs) ? bucket.trailSouvenirs : []);
  return getDachaTrailRewardProgress().filter(reward => reward.ready || recorded.has(reward.id));
}
export function isDachaSouvenirPending() {
  const settled = getDachaTrailRewardProgress().some(reward => reward.selected);
  return !settled && dachaSouvenirChoices().length > 0;
}
export function chooseDachaTrailReward(id) {
  const afterGlobalEnd = dachaCalendar(cycleYear(), raidNowMs()).period === 'after_event';
  // The pick only writes the bucket and the cosmetics unlock and renders no
  // pack art, so an unloaded pack must not make the button dead.
  if (!isPlayerDachaComplete() && !afterGlobalEnd) return false;
  const availableTrailIds = dachaSouvenirChoices().map(item => item.id);
  if (!availableTrailIds.includes(id) || !COSMETIC_TRAILS[id]) return false;
  const saved = writeBucket({ selectedTrailId: id, trailSouvenirs: availableTrailIds });
  if (!saved.ok) return false;
  grantDachaTrail(id);
  progressChanged();
  return true;
}
export function dachaTrailSouvenirArchive({ nowMs = raidNowMs(), trailIds = [] } = {}) {
  if (!Number.isFinite(nowMs) || nowMs < dachaDates(cycleYear(nowMs)).eventEndsAt) return null;
  if (!Array.isArray(trailIds)) return [];
  const valid = new Set(DACHA_TRAIL_REWARDS.map(reward => reward.id));
  return [...new Set(trailIds.filter(id => valid.has(id)))];
}

// --- Event music -------------------------------------------------------------
let dachaMusicAudio = null;
let dachaMusicSrc = '';
let dachaMusicOn = false;

function dachaMusicEls() {
  if (typeof document === 'undefined') return {};
  return {
    row: document.getElementById('dacha-garage-row'),
    button: document.getElementById('dacha-music-btn'),
    art: document.getElementById('dacha-music-art'),
  };
}
function updateDachaMusicState() {
  const { button } = dachaMusicEls();
  if (!button) return;
  button.classList.toggle('is-active', dachaMusicOn);
  button.setAttribute('aria-pressed', dachaMusicOn ? 'true' : 'false');
  button.setAttribute('aria-label', dachaMusicOn
    ? text('Выключить музыку дачи', 'Turn the dacha music off')
    : text('Включить музыку дачи', 'Turn the dacha music on'));
}
function stopDachaMusic() {
  if (dachaMusicAudio) {
    try { dachaMusicAudio.pause(); } catch (ignored) { /* playback is best-effort */ }
  }
  dachaMusicOn = false;
  updateDachaMusicState();
}
export function toggleDachaMusic() {
  const src = getDachaAssetUrl('music');
  if (!src || typeof Audio === 'undefined') return false;
  if (dachaMusicOn && dachaMusicAudio && !dachaMusicAudio.paused) {
    stopDachaMusic();
    return true;
  }
  if (!dachaMusicAudio || dachaMusicSrc !== src) {
    dachaMusicAudio = new Audio(src);
    dachaMusicAudio.loop = true;
    dachaMusicAudio.preload = 'none';
    dachaMusicAudio.volume = 0.6;
    dachaMusicSrc = src;
  }
  dachaMusicOn = true;
  updateDachaMusicState();
  try {
    const played = dachaMusicAudio.play();
    if (played && typeof played.catch === 'function') {
      played.catch(() => { dachaMusicOn = false; updateDachaMusicState(); });
    }
  } catch (ignored) {
    dachaMusicOn = false;
    updateDachaMusicState();
  }
  return true;
}
export function isDachaMusicPlaying() { return dachaMusicOn; }

// --- Dialog tabs -------------------------------------------------------------
const DACHA_TAB_IDS = ['showcase', 'items', 'recipes', 'tales'];
let dachaTab = 'showcase';
let dachaSelectedItemIdx = 0;
let dachaRecipeViewId = '';
let dachaTaleViewId = '';

function syncDachaTabs(visible) {
  const tabs = typeof document === 'undefined' ? null : document.getElementById('dacha-tabs');
  if (!tabs) return;
  tabs.hidden = !visible;
  if (!visible) return;
  if (!DACHA_TAB_IDS.includes(dachaTab)) dachaTab = 'showcase';
  for (const btn of tabs.querySelectorAll('[data-dacha-tab]')) {
    const active = btn.dataset.dachaTab === dachaTab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  }
}
export function setDachaDialogTab(tab) {
  if (!DACHA_TAB_IDS.includes(tab) || tab === dachaTab) return false;
  dachaTab = tab;
  refreshDachaUi();
  return true;
}
export function getDachaDialogTab() { return dachaTab; }

// --- Plot scene --------------------------------------------------------------
function plotImg(assetId, slot, className) {
  const img = document.createElement('img');
  img.className = className;
  img.alt = '';
  img.decoding = 'async';
  img.dataset.asset = assetId;
  img.dataset.cur = '';
  img.style.left = `${slot.x}%`;
  img.style.bottom = `${slot.bottom}%`;
  img.style.width = `${slot.w}%`;
  return img;
}

function buildDachaScene(host, variant) {
  const refs = { propRefs: new Map(), mangalRef: null, sunRef: null, glowRef: null, loungersRef: null };
  if (typeof host.replaceChildren === 'function') host.replaceChildren();
  else host.textContent = '';
  const zone = document.createElement('div');
  zone.className = variant === 'garage' ? 'dacha-garage-zone' : 'dacha-window-zone';
  const bg = document.createElement('img');
  bg.className = 'dacha-scene-bg';
  bg.src = getDachaAssetUrl('hangar');
  bg.alt = variant === 'garage' ? '' : text('Ангар: дачный участок вокруг мангала', 'Hangar: the dacha plot around the mangal');
  bg.decoding = 'async';
  zone.appendChild(bg);

  const glow = document.createElement('div');
  glow.className = 'dacha-sun-glow';
  zone.appendChild(glow);
  refs.glowRef = glow;

  const loungers = plotImg('loungers', LOUNGERS_SLOT, 'dacha-prop dacha-loungers');
  loungers.style.display = 'none';
  zone.appendChild(loungers);
  refs.loungersRef = loungers;

  for (const item of DACHA_ITEMS) {
    const slot = PLOT_SLOTS[item.id] || { x: 50, bottom: 10, w: 12 };
    const img = plotImg(item.id, slot, `dacha-prop dacha-prop-${item.region}`);
    img.style.display = 'none';
    img.dataset.itemId = item.id;
    zone.appendChild(img);
    refs.propRefs.set(item.id, img);
  }

  const mangal = plotImg('mangal', MANGAL_SLOT, 'dacha-prop dacha-mangal');
  mangal.style.display = 'none';
  zone.appendChild(mangal);
  refs.mangalRef = mangal;

  const sun = plotImg('sun', { x: 50, bottom: 82, w: 17 }, 'dacha-prop dacha-sun');
  zone.appendChild(sun);
  refs.sunRef = sun;

  host.appendChild(zone);
  return refs;
}

function updateDachaScene(refs, metrics, stage) {
  if (!refs) return;
  const owned = new Set(metrics.itemIds);
  for (const item of DACHA_ITEMS) {
    const img = refs.propRefs.get(item.id);
    if (!img) continue;
    const has = owned.has(item.id);
    img.style.display = has ? '' : 'none';
    if (has && img.dataset.cur !== item.id) {
      img.dataset.cur = item.id;
      img.src = getDachaAssetUrl(item.id);
    }
  }
  if (refs.mangalRef) {
    const show = stage !== 'none';
    refs.mangalRef.style.display = show ? '' : 'none';
    if (show && refs.mangalRef.dataset.cur !== 'mangal') {
      refs.mangalRef.dataset.cur = 'mangal';
      refs.mangalRef.src = getDachaAssetUrl('mangal');
    }
  }
  const sunState = metrics.sun;
  if (refs.sunRef) {
    if (refs.sunRef.dataset.cur !== 'sun') {
      refs.sunRef.dataset.cur = 'sun';
      refs.sunRef.src = getDachaAssetUrl('sun');
    }
    const b = sunState.brightness;
    refs.sunRef.style.opacity = String(0.22 + 0.78 * b);
    refs.sunRef.style.filter = `brightness(${0.35 + 0.85 * b}) saturate(${0.4 + 0.6 * b})`;
  }
  if (refs.glowRef) refs.glowRef.style.opacity = String(0.38 * sunState.brightness);
  if (refs.loungersRef) {
    const show = sunState.full;
    refs.loungersRef.style.display = show ? '' : 'none';
    if (show && refs.loungersRef.dataset.cur !== 'loungers') {
      refs.loungersRef.dataset.cur = 'loungers';
      refs.loungersRef.src = getDachaAssetUrl('loungers');
    }
  }
}

let garageSceneRefs = null;
export function applyDachaGarageScene() {
  if (typeof document === 'undefined') return false;
  const host = document.getElementById('garage-dacha-scene');
  const root = document.documentElement;
  if (!host) { root?.setAttribute('data-dacha-scene', '0'); return false; }
  const nowMs = raidNowMs();
  const calendar = dachaCalendar(cycleYear(nowMs), nowMs);
  const stage = dachaStoryStage();
  const show = enabled() && stage !== 'none'
    && calendar.period !== 'after_event' && getDachaPackStatus().state === 'ready';
  if (!show) {
    host.hidden = true;
    if (garageSceneRefs && garageSceneRefs.host === host) garageSceneRefs = null;
    if (typeof host.replaceChildren === 'function') host.replaceChildren();
    else host.textContent = '';
    root?.setAttribute('data-dacha-scene', '0');
    return false;
  }
  if (!garageSceneRefs || garageSceneRefs.host !== host) {
    garageSceneRefs = { host, refs: buildDachaScene(host, 'garage') };
  }
  updateDachaScene(garageSceneRefs.refs, dachaMetrics(nowMs), stage);
  host.hidden = false;
  root?.setAttribute('data-dacha-scene', '1');
  return true;
}

// --- Showcase tab ------------------------------------------------------------
function appendDachaTrailRewards(host) {
  const metrics = dachaMetrics();
  const section = document.createElement('section');
  section.className = 'dacha-panel-showcase trail-section';
  const heading = document.createElement('h4');
  heading.textContent = text('Награды · следы пальца', 'Rewards · combat trails');
  const list = document.createElement('div');
  list.className = 'trail-grid';
  const complete = isPlayerDachaComplete()
    || dachaCalendar(cycleYear(), raidNowMs()).period === 'after_event';
  for (const reward of getDachaTrailRewardProgress()) {
    const current = reward.current;
    const card = document.createElement('article');
    card.className = 'trail-card' + (reward.owned ? ' is-claimed' : reward.ready ? ' unlocked' : '');
    card.dataset.reward = reward.id;
    const top = document.createElement('div'); top.className = 't-top';
    const preview = document.createElement('div');
    preview.className = 't-preview';
    preview.innerHTML = COSMETIC_TRAILS[reward.id]?.sample || '';
    const main = document.createElement('div'); main.className = 't-main';
    const title = document.createElement('div'); title.className = 't-name';
    title.textContent = text(reward.titleRu, reward.titleEn);
    const condition = document.createElement('div'); condition.className = 't-cond';
    condition.textContent = `${text(reward.conditionRu, reward.conditionEn)} · ${current}/${reward.threshold}`;
    const bar = document.createElement('div'); bar.className = 'q-bar';
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', `${text(reward.titleRu, reward.titleEn)}: ${current} / ${reward.threshold}`);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(reward.threshold));
    bar.setAttribute('aria-valuenow', String(current));
    const fill = document.createElement('span');
    fill.style.width = `${reward.percent}%`;
    bar.appendChild(fill);
    main.append(title, condition, bar);
    top.append(preview, main);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'q-btn';
    if (reward.owned) {
      button.disabled = true;
      button.textContent = text('✓ Получено', '✓ Claimed');
    } else if (reward.ready && !complete) {
      button.textContent = text('Забрать след', 'Claim trail');
      button.addEventListener('click', () => { claimDachaTrailReward(reward.id); });
    } else if (reward.ready) {
      button.disabled = true;
      button.textContent = text('Выбор в «Облике»', 'Pick it in Appearance');
    } else {
      button.disabled = true;
      button.textContent = `🔒 ${text(`${reward.threshold - current} ещё`, `${reward.threshold - current} to go`)}`;
    }
    card.append(top, button);
    list.appendChild(card);
  }
  section.append(heading, list);
  host.appendChild(section);
  return metrics;
}

function appendDachaFinishStep(host, { complete, nowMs }) {
  const calendar = dachaCalendar(cycleYear(nowMs), nowMs);
  const section = document.createElement('section');
  section.className = 'finish-step';
  const hint = document.createElement('p');
  hint.className = 'finish-hint';
  if (complete) {
    const settled = getDachaTrailRewardProgress().some(reward => reward.selected);
    if (dachaSouvenirChoices().length && !settled) {
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'dacha-primary-btn';
      pick.textContent = text('Облик · выбор сувенира', 'Appearance · souvenir pick');
      pick.addEventListener('click', () => { closeDachaEventModal(); openDachaSouvenirModal(); });
      section.appendChild(pick);
      host.appendChild(section);
    }
    return;
  }
  if (calendar.canVoluntarilyComplete) {
    hint.textContent = text(
      'С 10 июня участок можно убрать в архив; следы после — через «Облик», без срока.',
      'From 10 June the plot can be put away into the archive; trails afterwards via Appearance, with no deadline.');
    const finish = document.createElement('button');
    finish.type = 'button';
    finish.className = 'q-btn finish-btn';
    finish.textContent = text('Убрать дачу в архив', 'Put the dacha away');
    finish.addEventListener('click', () => {
      if (!completeDachaVoluntarily({ nowMs: raidNowMs() })) return;
      closeDachaEventModal();
      openDachaFinalModal();
    });
    section.append(hint, finish);
    host.appendChild(section);
    return;
  }
  if (calendar.period === 'after_event') {
    hint.textContent = text('Наступил срок: событие завершается автоматически.', 'The deadline has passed: the event ends automatically.');
    section.appendChild(hint);
    host.appendChild(section);
    return;
  }
  hint.textContent = text(
    'До 10 июня участок растёт; затем появится кнопка уборки в архив.',
    'The plot keeps growing until 10 June; then the put-away button appears.');
  section.appendChild(hint);
  host.appendChild(section);
}

function sunStatusLine(sun) {
  if (sun.full) return text('Солнце горит полностью — на участке шезлонги!', 'The sun is fully lit — loungers on the plot!');
  const next = sun.steps.find(step => !step.lit);
  if (!next) return text('Солнце горит.', 'The sun is lit.');
  const label = next.stat === 'full'
    ? text(`до полного солнца: цепочка ${Math.ceil(12)} или спец-киллов ${8}`,
      `to full sun: chain ${12} or special kills ${8}`)
    : `${next.stat} ${Math.floor(sun.stats[next.stat] || 0)}/${next.target}`;
  return sun.spark
    ? text(`Солнце зажглось частично · ${label}`, `The sun is partly lit · ${label}`)
    : text(`Солнце ещё спит · ${label}`, `The sun still sleeps · ${label}`);
}

function renderDachaShowcaseTab(host, { complete, nowMs }) {
  const metrics = dachaMetrics(nowMs);
  const viewer = document.createElement('div');
  viewer.className = 'dacha-viewer';
  const refs = buildDachaScene(viewer, 'window');
  updateDachaScene(refs, metrics, dachaStoryStage());
  host.appendChild(viewer);

  const counter = document.createElement('p');
  counter.className = 'dacha-count';
  counter.textContent = text(
    `Предметы: ${metrics.itemCount}/20 · Рецепты: ${metrics.recipeIds.length}/31 · Байки: ${metrics.taleIds.length}/10`,
    `Items: ${metrics.itemCount}/20 · Recipes: ${metrics.recipeIds.length}/31 · Tales: ${metrics.taleIds.length}/10`);
  host.appendChild(counter);

  const sunLine = document.createElement('p');
  sunLine.className = 'dacha-sun-line';
  sunLine.textContent = `☀️ ${sunStatusLine(metrics.sun)}`;
  host.appendChild(sunLine);

  if (complete) {
    const done = document.createElement('section');
    done.className = 'dacha-complete-note';
    const title = document.createElement('strong');
    title.textContent = text('Событие завершено', 'Event complete');
    done.appendChild(title);
    for (const lineText of dachaCompleteLines()) {
      const paragraph = document.createElement('p');
      paragraph.textContent = lineText;
      done.appendChild(paragraph);
    }
    host.appendChild(done);
  }

  appendDachaTrailRewards(host);
  appendDachaFinishStep(host, { complete, nowMs });
}

function dachaCompleteLines() {
  return [
    text('Ты завершил событие. Уже выпавшую находку можно забрать до глобального срока.',
      'You completed the event. Existing board finds remain collectible until the global cutoff.'),
    text('Участок остался в ангаре — мангал ещё тёплый. Дед подозревает, что через год монстры снова принесут что-нибудь для дачи.',
      'The plot stays in the hangar — the mangal is still warm. The Old Man suspects the monsters will bring more dacha things next year.'),
    text('Открытые следы доступны для одноразового выбора через «Облик» — сейчас или позже, без срока. Выбранный след не надевается автоматически; остальные открытые следы остаются в архиве только для просмотра. Если открытых следов нет, окна выбора не будет.',
      'Unlocked trails are available for a one-time choice through Appearance, now or later, with no deadline. The selected trail is not equipped automatically; other unlocked trails remain view-only in the archive. If no trails were unlocked, no choice is offered.'),
  ];
}

// --- Items tab ---------------------------------------------------------------
function renderDachaItemsTab(host, { nowMs }) {
  const metrics = dachaMetrics(nowMs);
  const owned = new Set(metrics.itemIds);
  const wrap = document.createElement('div');
  wrap.className = 'dacha-panel-items potlist';
  let selected = DACHA_ITEMS[dachaSelectedItemIdx] || DACHA_ITEMS[0];
  REGION_ORDER.forEach(region => {
    const items = DACHA_ITEMS.filter(item => item.region === region);
    const found = items.filter(item => owned.has(item.id)).length;
    const section = document.createElement('section');
    section.className = 'pot-region';
    const head = document.createElement('div');
    head.className = 'pr-head';
    const name = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'pr-dot';
    dot.style.background = REGION_META[region].solid;
    const regionName = document.createElement('span');
    regionName.textContent = regionTitle(region);
    name.append(dot, regionName);
    const count = document.createElement('span');
    count.className = 'pr-count';
    count.textContent = `${found}/5`;
    head.append(name, count);
    const tiles = document.createElement('div');
    tiles.className = 'pr-tiles';
    for (const item of items) {
      const has = owned.has(item.id);
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `pr-tile${has ? ' is-found' : ' is-empty'}` + (item.id === selected.id ? ' is-selected' : '');
      tile.dataset.itemId = item.id;
      tile.setAttribute('aria-label', has ? itemTitle(item) : text('Ещё не найдено', 'Not found yet'));
      tile.setAttribute('aria-pressed', item.id === selected.id ? 'true' : 'false');
      const img = document.createElement('img');
      img.className = 'pr-img';
      img.src = getDachaAssetUrl(item.id);
      img.alt = '';
      img.decoding = 'async';
      if (!has) img.style.filter = 'grayscale(1)';
      tile.appendChild(img);
      tile.addEventListener('click', () => {
        dachaSelectedItemIdx = DACHA_ITEMS.indexOf(item);
        refreshDachaUi();
      });
      tiles.appendChild(tile);
    }
    section.append(head, tiles);
    wrap.appendChild(section);
  });
  host.appendChild(wrap);

  const has = owned.has(selected.id);
  const detail = document.createElement('section');
  detail.className = 'pot-detail';
  const img = document.createElement('img');
  img.className = 'pd-img';
  img.src = getDachaAssetUrl(selected.id);
  img.alt = has ? itemTitle(selected) : '';
  img.decoding = 'async';
  if (!has) img.style.filter = 'grayscale(1)';
  const body = document.createElement('div');
  const name = document.createElement('strong');
  name.className = 'pd-name';
  name.textContent = has
    ? `${selected.glyph} ${itemTitle(selected)}`
    : text('Ещё не найдено', 'Not found yet');
  const meta = document.createElement('p');
  meta.className = 'pd-meta';
  meta.textContent = has
    ? `${regionTitle(selected.region)} · ${text('стоит на участке', 'stands on the plot')}`
    : `${regionTitle(selected.region)} · ${text('ищи в боях', 'look for it in battles')}`;
  body.append(name, meta);
  detail.append(img, body);
  host.appendChild(detail);
}

// --- Recipes & tales tabs ----------------------------------------------------
function secondaryTitle(entry, kind) {
  const name = isEn() ? entry.nameEn : entry.nameRu;
  if (kind === 'recipe') return isEn() ? `${entry.symbol} “${name}”` : `${entry.symbol} «${name}»`;
  return isEn() ? `${entry.symbol} Tale “${name}”` : `${entry.symbol} Байка «${name}»`;
}
function secondaryFrom(entry, kind) {
  if (kind === 'recipe') return isEn() ? entry.monsterEn : entry.monsterRu;
  return isEn() ? entry.authorEn : entry.authorRu;
}

function renderSecondaryTab(host, kind) {
  const metrics = dachaMetrics();
  const isRecipe = kind === 'recipe';
  const catalog = isRecipe ? DACHA_RECIPES : DACHA_TALES;
  const ownedIds = isRecipe ? metrics.recipeIds : metrics.taleIds;
  const wrap = document.createElement('section');
  wrap.className = isRecipe ? 'dacha-panel-recipes' : 'dacha-panel-tales';
  const counter = document.createElement('p');
  counter.className = 'dacha-count';
  counter.textContent = isRecipe
    ? text(`Рецепты: ${ownedIds.length}/31`, `Recipes: ${ownedIds.length}/31`)
    : text(`Байки: ${ownedIds.length}/10`, `Tales: ${ownedIds.length}/10`);
  wrap.appendChild(counter);
  if (!metrics.complete) {
    const locked = document.createElement('p');
    locked.className = 'dacha-secondary-empty';
    locked.textContent = isRecipe
      ? text('Рецепты откроются, когда коллекция дачи будет собрана полностью (20/20).', 'Recipes unlock when the dacha catalog is complete (20/20).')
      : text('Байки откроются, когда коллекция дачи будет собрана полностью (20/20).', 'Tales unlock when the dacha catalog is complete (20/20).');
    wrap.appendChild(locked);
    host.appendChild(wrap);
    return;
  }
  const found = catalog.filter(entry => ownedIds.includes(entry.id));
  const viewId = isRecipe ? dachaRecipeViewId : dachaTaleViewId;
  const viewEntry = found.find(entry => entry.id === viewId);
  if (viewEntry) {
    wrap.appendChild(renderSecondaryView(viewEntry, found, kind));
    host.appendChild(wrap);
    return;
  }
  if (!found.length) {
    const empty = document.createElement('p');
    empty.className = 'dacha-secondary-empty';
    empty.textContent = isRecipe
      ? text('Дед: «Рецептов пока нет. Побеждай особых монстров — у каждого свой маринад».', 'Grandpa: "No recipes yet. Beat special monsters — each has its own marinade".')
      : text('Дед: «Байек пока не рассказывали. Собери коллекцию — и пилоты разговорится у мангала».', 'Grandpa: "No tales told yet. Finish the collection — and the pilots will open up by the mangal".');
    wrap.appendChild(empty);
    host.appendChild(wrap);
    return;
  }
  const heading = document.createElement('strong');
  heading.className = 'dacha-secondary-heading';
  heading.textContent = isRecipe ? text('Рецепты авторов', 'Authors’ recipes') : text('Байки пилотов', 'Pilots’ tales');
  wrap.appendChild(heading);
  const grid = document.createElement('div');
  grid.className = 'bouquets';
  for (const entry of found) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'bouquet picker-card' + (isRecipe ? ' monster' : '');
    card.dataset.entryId = entry.id;
    card.setAttribute('aria-label', `${secondaryFrom(entry, kind)} — ${isEn() ? entry.nameEn : entry.nameRu}`);
    const artBox = document.createElement('span');
    artBox.className = 'b-img';
    const art = document.createElement('img');
    art.src = getDachaAssetUrl(isRecipe ? 'recipe_scroll' : 'tale_book');
    art.alt = '';
    art.decoding = 'async';
    artBox.appendChild(art);
    const author = document.createElement('span');
    author.className = 'b-author';
    author.textContent = secondaryFrom(entry, kind);
    const kindLine = document.createElement('span');
    kindLine.className = 'b-kind';
    kindLine.textContent = isRecipe ? text('1 рецепт', '1 recipe') : text('1 байка', '1 tale');
    card.append(artBox, author, kindLine);
    card.addEventListener('click', () => {
      if (isRecipe) dachaRecipeViewId = entry.id; else dachaTaleViewId = entry.id;
      refreshDachaUi();
    });
    grid.appendChild(card);
  }
  wrap.appendChild(grid);
  host.appendChild(wrap);
}

function renderSecondaryView(entry, found, kind) {
  const isRecipe = kind === 'recipe';
  const section = document.createElement('section');
  section.className = 'dacha-secondary-view-wrap';
  const nav = document.createElement('div');
  nav.className = 'iv-nav';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'q-btn';
  back.textContent = isRecipe ? text('‹ Все рецепты', '‹ All recipes') : text('‹ Все байки', '‹ All tales');
  back.addEventListener('click', () => {
    if (isRecipe) dachaRecipeViewId = ''; else dachaTaleViewId = '';
    refreshDachaUi();
  });
  const previous = document.createElement('button');
  previous.type = 'button';
  previous.className = 'q-btn';
  previous.textContent = '‹';
  previous.setAttribute('aria-label', isRecipe ? text('Предыдущий рецепт', 'Previous recipe') : text('Предыдущая байка', 'Previous tale'));
  const position = document.createElement('span');
  position.className = 'iv-counter';
  position.setAttribute('aria-live', 'polite');
  const index = found.findIndex(item => item.id === entry.id);
  position.textContent = `${index + 1} / ${found.length}`;
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'q-btn';
  next.textContent = '›';
  next.setAttribute('aria-label', isRecipe ? text('Следующий рецепт', 'Next recipe') : text('Следующая байка', 'Next tale'));
  const step = delta => {
    const target = found[(index + delta + found.length) % found.length];
    if (isRecipe) dachaRecipeViewId = target.id; else dachaTaleViewId = target.id;
    refreshDachaUi();
  };
  previous.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  nav.append(back, previous, position, next);
  const view = document.createElement('article');
  view.className = 'dacha-secondary-view';
  const artBox = document.createElement('div');
  artBox.className = 'iv-art';
  const art = document.createElement('img');
  art.src = getDachaAssetUrl(isRecipe ? 'recipe_scroll' : 'tale_book');
  art.alt = isEn() ? entry.nameEn : entry.nameRu;
  art.decoding = 'async';
  artBox.appendChild(art);
  const name = document.createElement('strong');
  name.className = 'iv-name';
  name.textContent = secondaryTitle(entry, kind);
  const from = document.createElement('p');
  from.className = 'iv-from';
  from.textContent = isRecipe
    ? (isEn() ? `Marinade by ${entry.monsterEn}` : `Маринад от ${entry.monsterRu}`)
    : (isEn() ? `Told by ${entry.authorEn}` : `Рассказал ${entry.authorRu}`);
  const copy = document.createElement('p');
  copy.className = 'iv-text';
  copy.textContent = isEn() ? entry.textEn : entry.textRu;
  view.append(artBox, name, from, copy);
  section.append(nav, view);
  return section;
}

// --- Finale & souvenir -------------------------------------------------------
function renderDachaFinal() {
  const title = dachaEl('dacha-final-title');
  const body = dachaEl('dacha-final-body');
  if (!title || !body) return;
  title.textContent = text('Финал события', 'Event finale');
  body.replaceChildren();
  const head = document.createElement('div');
  head.className = 'dacha-final-head';
  const portrait = document.createElement('img');
  portrait.alt = ''; portrait.draggable = false; portrait.decoding = 'async';
  const src = pilotArtPath('mercenary');
  if (src) portrait.src = src; else portrait.hidden = true;
  const speaker = document.createElement('strong');
  speaker.textContent = text('Дед · Старший механик', 'The Old Man · Senior Mechanic');
  head.append(portrait, speaker);
  body.appendChild(head);
  for (const line of [
    text('Вот и всё: участок у мангала собрали, солнце висит себе и светит, а пилоты до сих пор пахнут дымком и рассказывают байки. Дед подозревает, что через год монстры снова принесут что-нибудь для дачи.',
      'That’s it: the plot around the mangal is built, the sun hangs and shines, and the pilots still smell of smoke and tell tales. The Old Man suspects the monsters will bring more dacha things next year.'),
    dachaCompleteLines()[2],
  ]) {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    body.appendChild(paragraph);
  }
  const choose = document.createElement('button');
  choose.type = 'button';
  choose.className = 'dacha-primary-btn';
  choose.textContent = text('Выбрать след через «Облик»', 'Pick a trail through Appearance');
  const eligible = dachaSouvenirChoices();
  const settled = getDachaTrailRewardProgress().some(reward => reward.selected);
  choose.hidden = settled || !eligible.length;
  choose.addEventListener('click', () => { closeDachaModal('dacha-final-modal'); openDachaSouvenirModal(); });
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'dacha-secondary-btn';
  done.textContent = text('Закрыть', 'Close');
  done.addEventListener('click', () => closeDachaModal('dacha-final-modal'));
  body.append(choose, done);
}
export function openDachaFinalModal() {
  const modal = dachaEl('dacha-final-modal');
  if (!modal) return;
  renderDachaFinal();
  modal.hidden = false;
}

function renderDachaSouvenir() {
  const title = dachaEl('dacha-souvenir-title');
  const body = dachaEl('dacha-souvenir-body');
  if (!title || !body) return;
  title.textContent = text('Облик · сувенир события', 'Appearance · event souvenir');
  body.replaceChildren();
  const hint = document.createElement('p');
  hint.className = 'dacha-souvenir-hint';
  const options = document.createElement('div');
  options.className = 'dacha-souvenir-options';
  const eligible = dachaSouvenirChoices();
  const selected = getDachaTrailRewardProgress().find(reward => reward.selected);
  if (selected) {
    hint.textContent = text(
      `Выбрано: ${selected.titleRu}. След доступен в Гардеробе, но не надет автоматически. Выбор окончательный.`,
      `Picked: ${selected.titleEn}. The trail is available in the wardrobe but is not equipped automatically. The pick is final.`);
    for (const reward of eligible) {
      if (reward.id === selected.id) continue;
      const item = document.createElement('button');
      item.type = 'button'; item.disabled = true;
      item.textContent = text(`${reward.titleRu} · архив, только просмотр`, `${reward.titleEn} · archive, view only`);
      options.appendChild(item);
    }
  } else {
    hint.textContent = eligible.length
      ? text('Выбери один открытый след сейчас или закрой это окно и вернись к выбору через «Облик» позже. Выбор не имеет срока.',
        'Pick one unlocked trail now or close this window and return through Appearance later. The pick has no deadline.')
      : text('Открытых следов нет, поэтому окно выбора сувенира не показывается.',
        'No trails were unlocked, so no souvenir pick is offered.');
    for (const reward of eligible) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = text(`Выбрать: ${reward.titleRu}`, `Pick: ${reward.titleEn}`);
      item.addEventListener('click', () => { chooseDachaTrailReward(reward.id); renderDachaSouvenir(); });
      options.appendChild(item);
    }
  }
  const done = document.createElement('button');
  done.type = 'button'; done.className = 'dacha-secondary-btn';
  done.textContent = text('Закрыть', 'Close');
  done.addEventListener('click', () => closeDachaModal('dacha-souvenir-modal'));
  body.append(hint, options, done);
}
export function openDachaSouvenirModal() {
  const modal = dachaEl('dacha-souvenir-modal');
  if (!modal) return;
  // Nothing to pick (no earned trails, or the one-time pick is already made):
  // the pick window does not appear at all, from any entry point.
  const settled = getDachaTrailRewardProgress().some(reward => reward.selected);
  if (settled || !dachaSouvenirChoices().length) return;
  renderDachaSouvenir();
  modal.hidden = false;
}
export function closeDachaModal(id) {
  const modal = dachaEl(id);
  if (modal) modal.hidden = true;
}

// --- Window open/close -------------------------------------------------------
export function openDachaEventModal() {
  if (typeof document === 'undefined') return;
  const nowMs = raidNowMs();
  if (!dachaGarageVisibility(nowMs).visible) return;
  const modal = document.getElementById('dacha-modal');
  if (!modal) return;
  modal.hidden = false;
  refreshDachaUi();
}
export function closeDachaEventModal() {
  if (typeof document === 'undefined') return;
  const modal = document.getElementById('dacha-modal');
  if (modal) modal.hidden = true;
}

function dachaGarageButtonEls() {
  if (typeof document === 'undefined') return {};
  return {
    button: document.getElementById('dacha-garage-button'),
    label: document.getElementById('dacha-garage-label'),
    progress: document.getElementById('dacha-garage-progress'),
    pending: document.getElementById('dacha-garage-pending'),
  };
}

// The dacha event is completely silent in the garage until the mangal is
// found. `visible` gates every garage surface.
function dachaGarageVisibility(nowMs) {
  const calendar = dachaCalendar(cycleYear(nowMs), nowMs);
  const afterEvent = calendar.period === 'after_event';
  const quietWindow = !enabled() || calendar.period === 'before_download' || calendar.period === 'download_only';
  const stage = dachaStoryStage();
  const foundStage = stage !== 'none';
  const visible = foundStage && (afterEvent || !quietWindow);
  return { calendar, afterEvent, quietWindow, stage, visible };
}

// --- Intro dialog --------------------------------------------------------------
const INTRO_LINES_RU = [
  '— Ну, командир… пилоты с ума сходят без дачи. Шашлыков им хочется, солнца, грядок. Выкручиваться будем прямо здесь, в ангаре.',
  '(Дед стучит по мангалу ладонью — монстр, значит, понял всё правильно)',
  '— Мангал — дело хорошее. Тащи из боёв всё, что порталы дают: от каждой стихии что-нибудь дачное соберём. А после полной коллекции — рецепты маринадов от монстров и байки от пилотов. У мангала рассказывать.', 
];
const INTRO_LINES_EN = [
  '— Well, Commander… the pilots are going stir-crazy without a dacha. They want shashliks, sun, garden beds. We’ll improvise right here, in the hangar.',
  '(Grandpa pats the mangal — so the monster understood everything correctly)',
  '— The mangal is a fine start. Haul from battles whatever the portals give: from each element we’ll assemble something dacha-worthy. And after the full collection — marinade recipes from monsters and campfire tales from the pilots. To tell by the mangal.',
];

function renderDachaIntroDialog(host) {
  const title = document.createElement('strong');
  title.textContent = text('Мангал в ангаре', 'A Mangal in the Hangar');
  host.appendChild(title);
  const speaker = document.createElement('p');
  speaker.className = 'dacha-dialog-speaker';
  speaker.textContent = text('Дед · Старший механик', 'The Old Man · Senior Mechanic');
  host.appendChild(speaker);
  for (const line of (isEn() ? INTRO_LINES_EN : INTRO_LINES_RU)) {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    host.appendChild(paragraph);
  }
  const talk = document.createElement('button');
  talk.type = 'button';
  talk.className = 'dacha-primary-btn';
  talk.textContent = text('Строим дачу!', 'Let’s build the dacha!');
  talk.addEventListener('click', () => { completeDachaIntro(); });
  host.appendChild(talk);
}

// --- UI refresh ----------------------------------------------------------------
export function refreshDachaUi() {
  try { applyDachaGarageScene(); } catch (ignored) { /* presentational only */ }
  const host = typeof document === 'undefined' ? null : document.getElementById('garage-dacha-banner');
  if (!host) return;
  try { dropArchivedDachaTrail(); } catch (ignored) { /* cosmetic cleanup is best-effort */ }
  host.replaceChildren();
  syncDachaTabs(false);
  const nowMs = raidNowMs();
  const { calendar, afterEvent, quietWindow, stage, visible } = dachaGarageVisibility(nowMs);
  const { button, label, progress, pending: pendingEl } = dachaGarageButtonEls();
  if (pendingEl) pendingEl.hidden = true; // dacha has no pending-surprise state
  const artifactStage = stage === 'artifact_found';
  const { row: dachaGarageRow, button: dachaMusicBtn, art: dachaMusicArt } = dachaMusicEls();
  if (button) {
    button.hidden = !visible;
    if (dachaGarageRow) dachaGarageRow.hidden = button.hidden;
    if (label) {
      label.textContent = artifactStage
        ? text('Поговорить с Дедом о находке', 'Talk to Grandpa about the find')
        : text('Дачный сезон', 'Dacha Season');
    }
    button.setAttribute('aria-label', artifactStage
      ? text('Поговорить с Дедом о находке', 'Talk to Grandpa about the find')
      : afterEvent
        ? text('Открыть архив дачного события', 'Open the dacha event archive')
        : text('Открыть событие «Дачный сезон»', 'Open the Dacha Season event'));
  }
  const musicReady = !afterEvent && stage === 'active'
    && getDachaPackStatus().state === 'ready';
  if (dachaMusicBtn) {
    dachaMusicBtn.hidden = !musicReady;
    if (musicReady && dachaMusicArt) {
      const artUrl = getDachaAssetUrl('sun');
      if (dachaMusicArt.getAttribute('src') !== artUrl) dachaMusicArt.src = artUrl;
    }
    if (!musicReady && dachaMusicOn) stopDachaMusic();
    updateDachaMusicState();
  }
  if (afterEvent) {
    // The dacha leaves the garage for good at the cutoff: no archive row
    // hangs there. The one-time souvenir pick lives in «Облик» instead.
    if (dachaMusicBtn) dachaMusicBtn.hidden = true;
    if (button) button.hidden = true;
    if (dachaGarageRow) dachaGarageRow.hidden = true;
    if (progress) progress.textContent = '';
    return;
  }
  if (quietWindow || !visible) { if (progress) progress.textContent = ''; return; }
  const addText = (value, tag = 'p') => {
    const node = document.createElement(tag);
    node.textContent = value;
    host.appendChild(node);
    return node;
  };
  const status = getDachaPackStatus();
  const metrics = dachaMetrics(nowMs);
  if (progress) {
    if (artifactStage) {
      progress.textContent = '';
    } else if (status.state !== 'ready') {
      progress.textContent = status.state === 'loading' ? text('Загрузка…', 'Loading…') : text('Недоступно', 'Unavailable');
    } else {
      progress.textContent = text(
        `Предметы: ${metrics.itemCount}/20 · Солнце: ${Math.round(metrics.sun.brightness * 100)}%`,
        `Items: ${metrics.itemCount}/20 · Sun: ${Math.round(metrics.sun.brightness * 100)}%`);
    }
  }
  if (status.state !== 'ready') {
    addText(status.state === 'loading' ? text('Загружаются ресурсы события…', 'Loading event content…')
      : text('Содержимое события пока недоступно.', 'Event content is currently unavailable.'));
    const load = document.createElement('button');
    load.type = 'button'; load.textContent = text('Повторить загрузку', 'Retry download');
    load.addEventListener('click', () => { void ensureDachaPack().then(() => refreshDachaUi()); });
    host.appendChild(load);
    return;
  }
  if (!metrics.result.ok) { addText(text('Не удалось прочитать прогресс профиля.', 'Could not read profile progress.')); return; }
  if (stage === 'none') {
    addText(text('Ищи мангал в обычном рейде.', 'Look for the mangal in a normal raid.'));
    return;
  }
  if (stage === 'artifact_found') {
    renderDachaIntroDialog(host);
    return;
  }
  const complete = isPlayerDachaComplete();
  syncDachaTabs(true);
  if (dachaTab === 'items') renderDachaItemsTab(host, { nowMs });
  else if (dachaTab === 'recipes') renderSecondaryTab(host, 'recipe');
  else if (dachaTab === 'tales') renderSecondaryTab(host, 'tale');
  else renderDachaShowcaseTab(host, { complete, nowMs });
}

export function onDachaGarageEntered() {
  refreshDachaUi();
  return false;
}

function scheduleDachaBoundaries() {
  if (UI_TIMER) clearTimeout(UI_TIMER);
  const nowMs = raidNowMs(), dates = dachaDates(cycleYear());
  const next = [dates.downloadAt, dates.eventAt, dates.voluntaryCompletionAt, dates.eventEndsAt]
    .find(boundary => boundary > nowMs);
  if (!next) { UI_TIMER = 0; return; }
  const delay = Math.min(0x7fffffff, Math.max(1000, next - nowMs + 50));
  UI_TIMER = setTimeout(() => {
    UI_TIMER = 0;
    const current = raidNowMs();
    if (current >= next) {
      refreshDachaUi();
      hooks.onCalendarChanged?.();
    }
    scheduleDachaBoundaries();
  }, delay);
}

export function initDachaEvent() {
  if (typeof document !== 'undefined') {
    const garageButton = document.getElementById('dacha-garage-button');
    if (garageButton && !garageButton.dataset.bound) {
      garageButton.dataset.bound = '1';
      garageButton.addEventListener('click', () => { openDachaEventModal(); });
    }
    for (const [closeId, modalId] of [['dacha-final-close', 'dacha-final-modal'],
      ['dacha-souvenir-close', 'dacha-souvenir-modal']]) {
      const closeBtn = document.getElementById(closeId);
      const dialog = document.getElementById(modalId);
      if (!closeBtn || !dialog || closeBtn.dataset.bound) continue;
      closeBtn.dataset.bound = '1';
      closeBtn.addEventListener('click', () => closeDachaModal(modalId));
      dialog.addEventListener('click', event => { if (event.target === dialog) closeDachaModal(modalId); });
    }
    const modal = document.getElementById('dacha-modal');
    if (modal && !modal.dataset.bound) {
      modal.dataset.bound = '1';
      document.getElementById('dacha-close')?.addEventListener('click', () => closeDachaEventModal());
      modal.addEventListener('click', event => { if (event.target === modal) closeDachaEventModal(); });
      const musicButton = document.getElementById('dacha-music-btn');
      if (musicButton && !musicButton.dataset.bound) {
        musicButton.dataset.bound = '1';
        musicButton.addEventListener('click', () => { toggleDachaMusic(); });
      }
      const tabs = document.getElementById('dacha-tabs');
      if (tabs && !tabs.dataset.bound) {
        tabs.dataset.bound = '1';
        tabs.addEventListener('click', event => {
          const btn = event.target?.closest?.('[data-dacha-tab]');
          if (!btn) return;
          setDachaDialogTab(btn.dataset.dachaTab);
        });
      }
      document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (!modal.hidden) { closeDachaEventModal(); return; }
        for (const id of ['dacha-souvenir-modal', 'dacha-final-modal']) {
          const open = dachaEl(id);
          if (open && !open.hidden) { closeDachaModal(id); return; }
        }
      });
    }
  }
  if (typeof window !== 'undefined' && enabled()) {
    initDachaPackLoader();
    window.addEventListener('raid:dacha-pack-status', () => { refreshDachaUi(); hooks.onCalendarChanged?.(); });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('raid:profile-switched', refreshDachaUi);
    if (typeof window !== 'undefined') window.addEventListener('storage', event => {
      if (event.key === null || event.key === profileStorage.key(PROGRESS_KEY)) refreshDachaUi();
    });
  }
  refreshDachaUi();
  scheduleDachaBoundaries();
}

// Post-event projection deliberately exposes trail souvenirs only; items,
// recipes, tales, scene assets and event progress are never copied into an
// archive.
// --- Debug seeding (debug builds only) ---------------------------------------
// Sun presets mirror the tree garland slider: 0 none, 1 spark, 2 chain8,
// 3 chains5, 4 tiles, 5 chain10, 6 full sun.
const DEV_DACHA_SUN_PRESETS = Object.freeze([
  null,
  { maxChain: 6 },
  { maxChain: 8 },
  { maxChain: 8, chains5Plus: 10 },
  { maxChain: 8, chains5Plus: 10, tilesCleared: 120 },
  { maxChain: 10, chains5Plus: 10, tilesCleared: 120 },
  { maxChain: 12, chains5Plus: 10, tilesCleared: 120, specialsKilled: 8 },
]);

export function applyDevDachaProgress({ items = 0, recipes = 0, tales = 0, sun } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  // Off-season the panel sliders are disabled too; seeding would grow the
  // plot and the sun out of season.
  if (!isDachaPackWindow()) return { ok: false, reason: 'not_in_window' };
  const result = applyDevDachaProgressToStorage(profileStorage, { items, recipes, tales });
  if (!result.ok) return result;
  const want = result.items;
  const { bucket } = readBucket();
  const patch = {
    stage: want > 0 ? 'active' : 'none',
  };
  if (!Number.isFinite(Number(bucket.startedAt)) && want > 0) patch.startedAt = raidNowMs();
  if (want === 0) patch.startedAt = 0;
  if (sun !== undefined) {
    const preset = DEV_DACHA_SUN_PRESETS[Math.max(0, Math.min(6, Math.trunc(Number(sun) || 0)))];
    patch.stats = preset ? { chains5Plus: 0, tilesCleared: 0, specialsKilled: 0, ...preset } : normalizeZeroStats();
  }
  delete bucket.selectedTrailId;
  writeBucket(patch);
  refreshDachaUi();
  return { ok: true, items: want, recipes: result.recipes, tales: result.tales };
}

export function readDevDachaProgress() {
  const pack = getDachaPackStatus();
  const base = readDevDachaProgressFromStorage(profileStorage);
  const metrics = dachaMetrics();
  return {
    pack: pack.state,
    items: base.items, recipes: base.recipes, tales: base.tales,
    sun: metrics.sun.litSteps,
    complete: metrics.complete,
    inWindow: isDachaPackWindow(),
  };
}

export { PROGRESS_KEY as DACHA_PROGRESS_STORAGE_KEY };
