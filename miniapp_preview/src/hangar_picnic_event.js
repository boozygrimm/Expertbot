// Hangar Picnic event module (annual cycles), built from the
// event_template skeleton (spring/valentine precedent). Scene art comes
// from the lazy hangar_picnic pack; the module never blocks on it (§19.7).
// Copy, rename hangar_picnic, fill the catalog. Structure mirrors the shipped
// spring/valentine runtimes so every surface lands in its usual place;
// the placement map lives in HANGAR_PICNIC_DOM below and in README.md
// («Карта размещения блоков»). Non-negotiables baked in (playbook §19):
//  - calendar gates on BOTH ends (sleep before START, closed after END),
//    resolved per cycle year by date — no hardcoded year anywhere;
//  - progress in per-year buckets; post-season (trail archive, souvenir
//    pick) anchored to the last FINISHED cycle, pickable until the next
//    event starts (owner decision 2026-12-24);
//  - banner/rows/modal/drop refuse outside the window even with an
//    active save; saves sleep, nothing is deleted;
//  - souvenir choice works WITHOUT the pack loaded (§19.7), the window
//    never opens empty or after settlement (§19.9);
//  - archived trails are enforced in the wardrobe (usable-only list,
//    equip guard, active/combat views) — wire the hooks in
//    init_onboarding.js, see README «Регистрация» step 6;
//  - retire record is season-scoped: last year's record never closes
//    this year's event (fix of 2026-12-24, tree precedent);
//  - dev seeding sets EXACTLY N and only inside the pack window (§19.11).
import { profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { COSMETIC_TRAILS, equipCosmetic, readCosmeticsState, unlockCosmeticId } from './advent_cosmetics.js';
import {
  HANGAR_PICNIC_ARTIFACT_ID, HANGAR_PICNIC_ITEMS as PICNIC_CATALOG,
  HANGAR_PICNIC_PROGRESS_KEY, HANGAR_PICNIC_SUN_ID, HANGAR_PICNIC_TRAIL_IDS,
  isHangarPicnicNotStarted, isHangarPicnicOver, isHangarPicnicRetireOpen,
  mayRequestHangarPicnicPack, readHangarPicnicProgress, recordHangarPicnicTrailSouvenir,
  sanitizeHangarPicnicRetire, hangarPicnicBucket, hangarPicnicCalendar,
  hangarPicnicCycleYearAt, hangarPicnicDates, hangarPicnicFinishedCycleYearAt,
  hangarPicnicSouvenirCycleYearAt,
  readHangarPicnicRetire, writeHangarPicnicRetire, isHangarPicnicRetired,
  isHangarPicnicTrailArchivedByRetire,
} from '../holiday_foundation/hangar_picnic.mjs';
import {
  ensureHangarPicnicPack, getHangarPicnicAssetUrl, getHangarPicnicPackStatus,
  initHangarPicnicPackLoader, isHangarPicnicDevelopmentPreview,
} from './hangar_picnic_pack.mjs';
import { isDevToolsEnabled, raidNowMs } from './dev_clock.js';

export const HANGAR_PICNIC_RELEASE_ENABLED = false; // flip before 2027-04-24 (plan §9); dev preview works regardless
const cycleYear = (nowMs = raidNowMs()) => hangarPicnicCycleYearAt(nowMs);
const finishedCycleYearAt = nowMs => hangarPicnicFinishedCycleYearAt(nowMs);
const souvenirCycleYearAt = (nowMs = raidNowMs()) => hangarPicnicSouvenirCycleYearAt(nowMs);

// --- DOM placement map (single source; README mirrors this table) ----------
// Garage hosts live in raid_magitech.html inside .picker-main, in this
// order: scene decor (right after the snow canvas) ... comms bar,
// tree banner host, YOUR row + pending row, then .picker-grid. Modals
// live at the end of <body> before the bundle <script>, each its own
// overlay div (spring precedent) sharing the card shell CSS.
export const HANGAR_PICNIC_DOM = Object.freeze({
  scene: 'garage-hangar-picnic-scene',          // absolute decor layer, z under content
  row: 'hangar-picnic-garage-row',              // in-flow garage row (button + music)
  button: 'hangar-picnic-garage-button',        // opens the main modal
  label: 'hangar-picnic-garage-label',
  progress: 'hangar-picnic-garage-progress',    // "n/max" meta line inside the button
  pending: 'hangar-picnic-garage-pending',      // static "cooking" row before activation
  pendingLabel: 'hangar-picnic-garage-pending-label',
  musicButton: 'hangar-picnic-music-btn',       // optional; delete if no music
  musicArt: 'hangar-picnic-music-art',
  modal: 'hangar-picnic-modal',                 // main event window
  modalTitle: 'hangar-picnic-modal-title',
  modalClose: 'hangar-picnic-close',
  tabs: 'hangar-picnic-tabs',
  body: 'garage-hangar-picnic-banner',          // NOTE: shipped modules reuse this id for the modal body
  finalModal: 'hangar-picnic-final-modal',
  finalTitle: 'hangar-picnic-final-title',
  finalBody: 'hangar-picnic-final-body',
  finalClose: 'hangar-picnic-final-close',
  souvenirModal: 'hangar-picnic-souvenir-modal',
  souvenirTitle: 'hangar-picnic-souvenir-title',
  souvenirBody: 'hangar-picnic-souvenir-body',
  souvenirClose: 'hangar-picnic-souvenir-close',
  // Optional extra overlays (spring capsule/surprise precedent): separate
  // .hangar-picnic-modal shells, one per dialog kind. Add ids here as used.
});

function text(ru, en) { return isEn() ? en : ru; }
function el(id) { return typeof document === 'undefined' ? null : document.getElementById(id); }

// --- catalog (TODO: your items, thresholds, trail rewards) ------------------
export const HANGAR_PICNIC_ITEMS = PICNIC_CATALOG;
export const HANGAR_PICNIC_ITEM_IDS = Object.freeze(HANGAR_PICNIC_ITEMS.map(item => item.id));

// Trail rewards: threshold on the main counter, claimed from the card.
// ids MUST exist in COSMETIC_TRAILS and in HANGAR_PICNIC_TRAIL_IDS (foundation).
export const HANGAR_PICNIC_TRAIL_REWARDS = Object.freeze([
  { id: 'trail_picnic_smoke', metric: 'items', threshold: 5, titleRu: 'Дымок', titleEn: 'Smoke Wisp' },
  { id: 'trail_picnic_hangar', metric: 'items', threshold: 15, titleRu: 'Пикник в ангаре', titleEn: 'Picnic in the Hangar' },
  { id: 'trail_picnic_sun', metric: 'secondary', threshold: 5, titleRu: 'У искусственного солнца', titleEn: 'By the Artificial Sun' },
]);

// Secondary collection (recipes/tales, 41 total) lands in a follow-up step;
// the bucket field is reserved now so the sun-trail metric reads 0 until then.
export function hangarPicnicSecondaryCount(year = cycleYear()) {
  const { bucket } = readBucket(year);
  return Array.isArray(bucket.secondary) ? bucket.secondary.length : 0;
}
function hangarPicnicMetricCount(reward, year) {
  return reward.metric === 'secondary' ? hangarPicnicSecondaryCount(year) : collection(year).count;
}

// --- per-year bucket storage -------------------------------------------------
// Bucket fields (unknown fields preserved on write):
//   stage: 'none' | 'artifact_found' | 'active'   (story machine, TODO-tune)
//   items: [collected ids]                        (the main collection)
//   startedAt, completedAt                        (timestamps, 0/absent = unset)
//   claimedTrails: [trail ids claimed from cards]
//   trailSouvenirs: [ids recorded at claim time]  (souvenir shortlist)
//   selectedTrailId: '' | id                      (the settled souvenir)
function readBucket(year = cycleYear()) {
  const progress = readHangarPicnicProgress(profileStorage);
  if (!progress.ok) return { ok: false, progress, bucket: {} };
  return { ok: true, progress, bucket: hangarPicnicBucket(progress.data, year) };
}
function writeBucket(patch, year = cycleYear()) {
  const state = readBucket(year);
  if (!state.ok) return { ok: false };
  const data = state.progress.data;
  data.years[String(year)] = { ...state.bucket, ...(patch || {}) };
  try { profileStorage.setItem(HANGAR_PICNIC_PROGRESS_KEY, JSON.stringify(data)); }
  catch (ignored) { return { ok: false }; }
  return { ok: true, bucket: data.years[String(year)] };
}
function collection(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const owned = new Set((Array.isArray(bucket.items) ? bucket.items : []).filter(id => HANGAR_PICNIC_ITEM_IDS.includes(id)));
  return { ids: [...owned], count: owned.size };
}
function isPlayerHangarPicnicComplete(year = cycleYear()) {
  const { bucket } = readBucket(year);
  return bucket.completedAt !== null && bucket.completedAt !== undefined;
}

// --- hooks (cloud sync / garage repaint live in init_onboarding) ----------
let hooks = {};
export function registerHangarPicnicHooks(next) { hooks = { ...hooks, ...(next || {}) }; }
function progressChanged() {
  try { hooks.onProgressChanged?.(); } catch (ignored) { /* storage/sync failure must not block the garage UI */ }
  refreshHangarPicnicUi();
}

function enabled() { return HANGAR_PICNIC_RELEASE_ENABLED || isHangarPicnicDevelopmentPreview(); }
export function isHangarPicnicEventWindow(nowMs = raidNowMs()) {
  return enabled() && hangarPicnicCalendar(cycleYear(nowMs), nowMs).canDropOrCollectLoot;
}
export function isHangarPicnicPackWindow(nowMs = raidNowMs()) {
  return enabled() && mayRequestHangarPicnicPack(nowMs);
}

// --- retire record (season-scoped; stored in the progress blob) -------------
function readRetire() { return readHangarPicnicRetire(profileStorage); }

export function maybeAutoRetireHangarPicnic(nowMs = raidNowMs()) {
  if (!Number.isFinite(nowMs) || !isHangarPicnicOver(nowMs)) return false;
  const record = readRetire();
  if (isHangarPicnicRetired(record, nowMs)) return false;
  const { bucket } = readBucket(cycleYear(nowMs));
  const owned = new Set(readCosmeticsState().unlocked || []);
  const ownedTrails = HANGAR_PICNIC_TRAIL_IDS.filter(id => owned.has(id));
  if (bucket.stage !== 'active' && !ownedTrails.length) return false;
  // A pre-existing record from an earlier season with NO souvenir picked
  // yet is replaced here: the pick window of that cycle closed when this
  // event started. A record WITH a souvenir is likewise superseded — the
  // cosmetic unlock itself stays in the wardrobe forever.
  const saved = writeHangarPicnicRetire(profileStorage, sanitizeHangarPicnicRetire({
    retiredAt: nowMs, souvenirKind: '', souvenirId: '', archivedTrails: ownedTrails,
  }));
  if (!saved.ok) return false;
  dropArchivedHangarPicnicTrail();
  return true;
}

// One-time souvenir pick from the retire record (tree precedent). The
// retire-souvenir and the finished-cycle trail souvenir are the same pick
// in spirit; shipped events use ONE of the two mechanisms — pick yours in
// the questionnaire and delete the other. (Spring/valentine use the
// per-cycle trail souvenir below; the tree uses this retire record pick.)
export function chooseHangarPicnicRetireSouvenir(kind, id) {
  const rec = sanitizeHangarPicnicRetire(readRetire());
  if (!rec || rec.souvenirKind) return false;
  const owned = new Set(readCosmeticsState().unlocked || []);
  if (kind !== 'trail' || !HANGAR_PICNIC_TRAIL_IDS.includes(id) || !owned.has(id)) return false;
  const saved = writeHangarPicnicRetire(profileStorage, { ...rec, souvenirKind: 'trail', souvenirId: id });
  if (!saved.ok) return false;
  progressChanged();
  return true;
}

// --- trail rewards & the finished-cycle souvenir pick -----------------------
export function getHangarPicnicTrailRewardProgress(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const { count } = collection(year);
  const claimed = new Set(Array.isArray(bucket.claimedTrails) ? bucket.claimedTrails : []);
  const selectedTrailId = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  const cosmetics = readCosmeticsState();
  return HANGAR_PICNIC_TRAIL_REWARDS.map(reward => {
    const metricCount = hangarPicnicMetricCount(reward, year);
    return {
    ...reward,
    current: Math.min(metricCount, reward.threshold),
    percent: Math.min(100, Math.round(metricCount / reward.threshold * 100)),
    ready: metricCount >= reward.threshold || claimed.has(reward.id),
    selected: selectedTrailId === reward.id,
    owned: claimed.has(reward.id) || cosmetics.unlocked.includes(reward.id),
    equipped: cosmetics.equipped.trail === reward.id,
    };
  });
}

function grantHangarPicnicTrail(trailId, year = cycleYear()) {
  const { bucket } = readBucket(year);
  const claimed = new Set(Array.isArray(bucket.claimedTrails) ? bucket.claimedTrails : []);
  let dirty = false;
  if (!claimed.has(trailId)) { claimed.add(trailId); dirty = true; }
  if (!readCosmeticsState().unlocked.includes(trailId)) {
    if (unlockCosmeticId(trailId, { sync: true })) dirty = true;
  }
  if (dirty) writeBucket({ claimedTrails: [...claimed] }, year);
  return dirty;
}

// The mockup claims a trail from its card: threshold is the condition, the
// tap records the trail into the souvenir shortlist (trailSouvenirs) even
// if live counters later read low.
export function claimHangarPicnicTrailReward(id) {
  if (getHangarPicnicPackStatus().state !== 'ready') return false;
  const reward = getHangarPicnicTrailRewardProgress().find(item => item.id === id);
  if (!reward?.ready || reward.owned || !COSMETIC_TRAILS[id]) return false;
  if (!grantHangarPicnicTrail(id)) return false;
  progressChanged();
  return true;
}

// After the finished cycle ends, a trail stays usable only if it was picked
// as that cycle's souvenir; everything else is archived — until the NEXT
// event starts, when the new cycle's own rules take over (during the event
// itself nothing is archived). The retire record archives additionally
// until the next cycle start (tree rules).
export function isHangarPicnicTrailArchived(id, nowMs = raidNowMs()) {
  if (!HANGAR_PICNIC_TRAIL_IDS.includes(id)) return false;
  if (!Number.isFinite(nowMs)) return false;
  if (isHangarPicnicTrailArchivedByRetire(id, readRetire(), nowMs)) return true;
  const finished = finishedCycleYearAt(nowMs);
  if (nowMs >= hangarPicnicDates(finished + 1).startAt) return false;
  const { bucket } = readBucket(finished);
  const chosen = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  return id !== chosen;
}

function dropArchivedHangarPicnicTrail() {
  const worn = readCosmeticsState().equipped.trail;
  if (!worn || !isHangarPicnicTrailArchived(worn)) return;
  equipCosmetic('trail', '');
}

export function hangarPicnicSouvenirChoices(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const recorded = new Set(Array.isArray(bucket.trailSouvenirs) ? bucket.trailSouvenirs : []);
  return getHangarPicnicTrailRewardProgress(year)
    .filter(reward => reward.ready || recorded.has(reward.id));
}

export function isHangarPicnicSouvenirPending(nowMs = raidNowMs()) {
  const year = souvenirCycleYearAt(nowMs);
  const settled = getHangarPicnicTrailRewardProgress(year).some(reward => reward.selected);
  return !settled && hangarPicnicSouvenirChoices(year).length > 0;
}

export function chooseHangarPicnicSouvenir(id, nowMs = raidNowMs()) {
  const current = cycleYear(nowMs);
  const year = souvenirCycleYearAt(nowMs);
  const afterGlobalEnd = nowMs >= hangarPicnicDates(year).endAt;
  // The pick only writes the bucket and the cosmetics unlock, renders no
  // pack art — an unloaded pack must not make the button dead (§19.7).
  if (year === current && !isPlayerHangarPicnicComplete(current) && !afterGlobalEnd) return false;
  const availableTrailIds = hangarPicnicSouvenirChoices(year).map(item => item.id);
  if (!availableTrailIds.includes(id) || !COSMETIC_TRAILS[id]) return false;
  const saved = recordHangarPicnicTrailSouvenir(profileStorage, {
    year, selectedTrailId: id, availableTrailIds,
  });
  if (!saved.ok) return false;
  if (!readCosmeticsState().unlocked.includes(id) && !unlockCosmeticId(id, { sync: true })) return false;
  grantHangarPicnicTrail(id, year);
  progressChanged();
  return true;
}

// Archive list for the wardrobe entry of a finished cycle. Returns null
// while the next event runs (the current cycle owns its trails then).
export function hangarPicnicTrailSouvenirArchive({ nowMs = raidNowMs(), trailIds = [] } = {}) {
  if (!Number.isFinite(nowMs)) return null;
  const finished = finishedCycleYearAt(nowMs);
  if (nowMs >= hangarPicnicDates(finished + 1).startAt) return null;
  if (!Array.isArray(trailIds)) return [];
  return [...new Set(trailIds.filter(id => HANGAR_PICNIC_TRAIL_IDS.includes(id)))];
}

// Voluntary completion: inside [RETIRE_AT, END_AT) of the current cycle
// (or [START_AT, END_AT) when no retire window is configured).
export function completeHangarPicnic(nowMs = raidNowMs()) {
  const year = cycleYear(nowMs);
  const dates = hangarPicnicDates(year);
  const opensAt = dates.retireAt ?? dates.startAt;
  if (!Number.isFinite(nowMs) || nowMs < opensAt || nowMs >= dates.endAt) {
    return { ok: false, reason: 'outside_completion_window' };
  }
  if (isPlayerHangarPicnicComplete(year)) return { ok: true, changed: false };
  const saved = writeBucket({ completedAt: Math.floor(nowMs) }, year);
  if (!saved.ok) return { ok: false, reason: 'storage_unavailable' };
  progressChanged();
  return { ok: true, changed: true };
}

// --- board drops: brazier first, then catalog finds -------------------------
// The brazier (picnic_mangal) is the guaranteed first drop (plan §3/D6):
// stage none -> artifact_found (teaser + activation modal) -> active.
// Item drops then roll like spring seeds (regional preference, boss 100%,
// pity counters on the run state). Loot from a previous cycle is refused
// by the collector (year check), same as spring/valentine.
function hangarPicnicCatalogRecord(id) {
  return HANGAR_PICNIC_ITEMS.find(item => item.id === id) || null;
}

export function rollHangarPicnicBoardDrop({
  region = 'earth', isBoss = false, boardLoot = [], canSpawn = true,
  runState = null, rng = Math.random, nowMs = raidNowMs(),
} = {}) {
  if (!isHangarPicnicEventWindow(nowMs) || isPlayerHangarPicnicComplete()
      || getHangarPicnicPackStatus().state !== 'ready') return null;
  const year = cycleYear(nowMs);
  const { bucket } = readBucket(year);
  const stage = bucket.stage || 'none';
  const pending = new Set((boardLoot || []).filter(item => item?.year === year)
    .map(item => (item.kind === 'artifact' ? 'artifact' : item.id)));
  if (stage === 'none') {
    if (!canSpawn || pending.has('artifact')) return null;
    return {
      loot: { kind: 'artifact', id: HANGAR_PICNIC_ARTIFACT_ID, year },
      toast: text('Мангал найден! Загляни в ангар.', 'Brazier found! Visit the Garage.'),
    };
  }
  if (stage !== 'active') return null;
  const owned = new Set(collection(year).ids);
  const pool = HANGAR_PICNIC_ITEM_IDS.filter(id => !owned.has(id));
  if (!pool.length) return null;
  let count = 0, since = 8;
  if (runState) {
    count = Math.max(0, Math.min(3, Math.floor(Number(runState.seasonalOrnamentsDroppedThisRun) || 0)));
    since = Math.max(0, Math.min(8, Math.floor(Number(runState.seasonalOrnamentKillsSinceDrop) || 0)));
    since = Math.min(8, since + 1);
    runState.seasonalOrnamentKillsSinceDrop = since;
  }
  if (!canSpawn || (runState && (count >= 3 || since < 8))) return null;
  const regional = pool.filter(id => hangarPicnicCatalogRecord(id)?.region === region);
  const chance = isBoss ? 1 : (regional.length ? 0.55 : 0.35);
  if (rng() >= chance) return null;
  const options = regional.length ? regional : pool;
  const pick = options[Math.max(0, Math.min(options.length - 1, Math.floor(rng() * options.length)))];
  if (pending.has(pick)) return null;
  if (runState) {
    runState.seasonalOrnamentsDroppedThisRun = count + 1;
    runState.seasonalOrnamentKillsSinceDrop = 0;
  }
  return {
    loot: { kind: 'item', id: pick, year },
    toast: text(`Находка · ${hangarPicnicCatalogRecord(pick)?.nameRu || ''}`,
      `Find · ${hangarPicnicCatalogRecord(pick)?.nameEn || ''}`),
  };
}

// A board cell is consumed only after the matching record succeeds.
export function collectHangarPicnicBoardLoot(loot, { nowMs = raidNowMs() } = {}) {
  const unavailable = text('Находку нельзя забрать сейчас.', 'This find cannot be collected now.');
  if (!isHangarPicnicEventWindow(nowMs) || getHangarPicnicPackStatus().state !== 'ready'
      || !loot || !['artifact', 'item'].includes(loot.kind) || loot.year !== cycleYear(nowMs)) {
    return { keepOnBoard: true, text: unavailable };
  }
  const year = cycleYear(nowMs);
  const { bucket } = readBucket(year);
  const stage = bucket.stage || 'none';
  if (loot.kind === 'artifact') {
    if (stage !== 'none' || loot.id !== HANGAR_PICNIC_ARTIFACT_ID) {
      return { keepOnBoard: true, text: unavailable };
    }
    const saved = writeBucket({
      stage: 'artifact_found',
      startedAt: Math.floor(Number(bucket.startedAt) || 0) || Math.floor(nowMs),
    }, year);
    if (!saved.ok) return { keepOnBoard: true, text: unavailable };
    progressChanged();
    openHangarPicnicArtifactModal();
    return {
      kind: 'hangar_picnic_artifact',
      text: text('Мангал найден! Разожги пикник в ангаре.', 'Brazier found! Light the picnic in the Garage.'),
    };
  }
  const record = hangarPicnicCatalogRecord(loot.id);
  if (!record || stage !== 'active') return { keepOnBoard: true, text: unavailable };
  const owned = new Set(collection(year).ids);
  if (owned.has(record.id)) {
    return { kind: 'duplicate', text: text('Этот предмет уже в коллекции.', 'Already in your collection.') };
  }
  owned.add(record.id);
  const patch = { items: [...owned] };
  if (owned.size >= HANGAR_PICNIC_ITEM_IDS.length) patch.completedAt = Math.floor(nowMs);
  const saved = writeBucket(patch, year);
  if (!saved.ok) return { keepOnBoard: true, text: unavailable };
  progressChanged();
  return {
    kind: 'hangar_picnic_item',
    text: text(`${record.nameRu} · ${owned.size}/${HANGAR_PICNIC_ITEM_IDS.length}`,
      `${record.nameEn} · ${owned.size}/${HANGAR_PICNIC_ITEM_IDS.length}`),
  };
}

export function isHangarPicnicLootCollectible(loot, nowMs = raidNowMs()) {
  return isHangarPicnicEventWindow(nowMs) && getHangarPicnicPackStatus().state === 'ready'
    && loot?.year === cycleYear(nowMs) && ['artifact', 'item'].includes(loot?.kind);
}

export function hangarPicnicBoardArtUrl(loot) {
  if (!isHangarPicnicLootCollectible(loot)) return '';
  if (loot.kind === 'artifact') return getHangarPicnicAssetUrl('stand');
  const asset = HANGAR_PICNIC_ITEM_ASSETS[loot.id];
  return asset ? getHangarPicnicAssetUrl(asset) : '';
}

export function hangarPicnicBoardLabel(loot, nowMs = raidNowMs()) {
  if (!loot || loot.year !== cycleYear(nowMs)) return '';
  if (loot.kind === 'artifact') return text('Мангал', 'Brazier');
  const record = hangarPicnicCatalogRecord(loot.id);
  return record ? text(record.nameRu, record.nameEn) : '';
}

// --- garage + modal rendering -------------------------------------------------
// Visibility rules (one refresh, every surface):
//   scene    : live (stage active, inside the calendar window)
//   pending  : story stage 'artifact_found' (pre-activation teaser)
//   row/btn  : stage 'active', not retired this cycle, window not closed;
//              after END the rows leave the garage entirely — the souvenir
//              entry lives in the wardrobe («Облик») from then on.
//   modal    : refuses before START and after END (the wardrobe souvenir
//              window is a separate modal and stays reachable).
function garageEl(id) { return el(id); }

export function refreshHangarPicnicUi() {
  const nowMs = raidNowMs();
  const { bucket } = readBucket();
  const retired = isHangarPicnicRetired(readRetire(), nowMs);
  const live = bucket.stage === 'active' && !isHangarPicnicNotStarted(nowMs) && !isHangarPicnicOver(nowMs);
  const scene = garageEl(HANGAR_PICNIC_DOM.scene);
  if (scene) scene.hidden = !live;
  if (live) renderHangarPicnicScene();
  if (bucket.stage === 'artifact_found' && !hangarPicnicArtifactModalShown) {
    openHangarPicnicArtifactModal();
  }
  const labelEl = garageEl(HANGAR_PICNIC_DOM.label);
  if (labelEl) labelEl.textContent = text('Пикник в ангаре', 'Picnic in the Hangar');
  const pendingLabel = garageEl(HANGAR_PICNIC_DOM.pendingLabel);
  if (pendingLabel) pendingLabel.textContent = text('Мангал найден — разожги пикник в ангаре!', 'Brazier found — light the picnic in the Garage!');
  const modalTitle = garageEl(HANGAR_PICNIC_DOM.modalTitle);
  if (modalTitle) modalTitle.textContent = `🍖 ${text('Пикник в ангаре', 'Picnic in the Hangar')}`;
  const pending = garageEl(HANGAR_PICNIC_DOM.pending);
  if (pending) pending.hidden = bucket.stage !== 'artifact_found' || isHangarPicnicNotStarted(nowMs);
  const row = garageEl(HANGAR_PICNIC_DOM.row);
  const button = garageEl(HANGAR_PICNIC_DOM.button);
  const showRow = live && !retired;
  if (row) row.hidden = !showRow;
  if (button) {
    button.hidden = !showRow;
    button.setAttribute('aria-label', text('Открыть событие «Пикник в ангаре»', 'Open the Picnic in the Hangar event'));
  }
  const progress = garageEl(HANGAR_PICNIC_DOM.progress);
  if (progress) {
    progress.textContent = showRow ? `${collection().count}/${HANGAR_PICNIC_ITEM_IDS.length}` : '';
  }
  // TODO: music button/art visibility (pack-gated, like spring/valentine).
}

// Modal tabs: showcase first, then the event's own surfaces. Tab buttons
// carry data-hangar-picnic-tab; the tabs bar stays hidden until the event is
// live (the modal still opens for the retired/archive read-only view).
export const HANGAR_PICNIC_TABS = Object.freeze(['showcase', 'items', 'recipes', 'tales']);
let activeTab = 'showcase';

function renderHangarPicnicShowcaseTab(body) {
  const { count } = collection();
  const sun = hangarPicnicSunProgress(hangarPicnicStats());
  const standUrl = getHangarPicnicAssetUrl('stand');
  const hero = standUrl
    ? `<img class="hp-hero-art" src="${standUrl}" alt="">`
    : '<div class="hp-hero-glyph" aria-hidden="true">🔥</div>';
  let trailCards = '';
  for (const reward of getHangarPicnicTrailRewardProgress()) {
    const meta = COSMETIC_TRAILS[reward.id] || {};
    const action = reward.owned
      ? `<span class="hp-trail-owned">${reward.equipped ? text('Надет', 'Worn') : text('Получен', 'Claimed')}</span>`
      : reward.ready
        ? `<button type="button" class="spring-tab hp-trail-claim" data-picnic-claim="${reward.id}">${text('Забрать', 'Claim')}</button>`
        : '';
    trailCards += `<div class="hp-trail-card"><span class="hp-trail-glyph" aria-hidden="true">${meta.glyph || '✨'}</span>`
      + `<div class="hp-trail-main"><div class="hp-trail-title">${text(reward.titleRu, reward.titleEn)}</div>`
      + `<div class="hp-progress"><div style="width:${reward.percent}%"></div></div>`
      + `<div class="hp-trail-meta">${reward.current}/${reward.threshold}</div></div>${action}</div>`;
  }
  const lamps = HANGAR_PICNIC_SUN_STAGES.map((stage, i) =>
    `<span class="hp-sun-lamp${i < sun.litStages ? ' is-lit' : ''}" title="${text(stage.labelRu, stage.labelEn)}"></span>`).join('');
  const complete = isPlayerHangarPicnicComplete();
  const dates = hangarPicnicDates(cycleYear());
  const nowMs = raidNowMs();
  const canComplete = !complete && nowMs >= (dates.retireAt ?? dates.startAt) && nowMs < dates.endAt;
  body.innerHTML = `<div class="hp-showcase">${hero}`
    + `<div class="hp-showcase-title">${text('Пикник в ангаре', 'Picnic in the Hangar')}</div>`
    + `<div class="hp-counter">${text('Собрано предметов', 'Items collected')}: ${count}/${HANGAR_PICNIC_ITEM_IDS.length}</div>`
    + `<div class="hp-progress hp-counter-bar"><div style="width:${Math.round(count / HANGAR_PICNIC_ITEM_IDS.length * 100)}%"></div></div>`
    + `<div class="hp-sun-row"><span class="hp-sun-label">${text('Искусственное солнце', 'Artificial sun')}: ${Math.round(sun.fraction * 100)}%</span><span class="hp-sun-lamps">${lamps}</span></div>`
    + `<div class="hp-trail-cards">${trailCards}</div>`
    + (complete
      ? `<div class="hp-done">${text('Пикник завершён. Следы ждут тебя в «Облике».', 'Picnic complete. Trails await in Wardrobe.')}</div>`
      : canComplete
        ? `<button type="button" class="spring-tab hp-complete-btn">${text('Завершить пикник', 'Finish the picnic')}</button>`
        : '')
    + `</div>`;
  body.querySelectorAll('[data-picnic-claim]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (claimHangarPicnicTrailReward(btn.dataset.picnicClaim)) renderHangarPicnicTabBody(body, 'showcase');
    });
  });
  const finishBtn = body.querySelector('.hp-complete-btn');
  if (finishBtn) {
    finishBtn.addEventListener('click', () => {
      if (completeHangarPicnic().ok) renderHangarPicnicTabBody(body, 'showcase');
    });
  }
}

function renderHangarPicnicItemsTab(body) {
  const owned = new Set(collection().ids);
  const regionGlyph = { fire: '🔥', air: '💨', earth: '🌿', water: '💧' };
  const regionLabel = {
    fire: text('Огонь', 'Fire'), air: text('Воздух', 'Air'),
    earth: text('Земля', 'Earth'), water: text('Вода', 'Water'),
  };
  let cards = '';
  for (const item of HANGAR_PICNIC_ITEMS) {
    const isOwned = owned.has(item.id);
    const asset = HANGAR_PICNIC_ITEM_ASSETS[item.id];
    const url = asset ? getHangarPicnicAssetUrl(asset) : '';
    const art = url
      ? `<img src="${url}" alt="" loading="lazy">`
      : `<span class="hp-item-glyph" aria-hidden="true">${regionGlyph[item.region] || '✨'}</span>`;
    cards += `<div class="hp-item-card${isOwned ? ' is-owned' : ''}">${art}`
      + `<div class="hp-item-name">${text(item.nameRu, item.nameEn)}</div>`
      + `<div class="hp-item-meta">${regionGlyph[item.region] || ''} ${regionLabel[item.region] || ''} · ${isOwned ? text('Найден', 'Found') : text('Не найден', 'Not found')}</div></div>`;
  }
  body.innerHTML = `<div class="hp-items-grid">${cards}</div>`;
}

// Secondary collection (31 monster recipes + 10 pilot tales, plan D8) is a
// follow-up step: the tab shells and gating exist now, catalogs land later.
export const HANGAR_PICNIC_RECIPES_TOTAL = 31;
export const HANGAR_PICNIC_TALES_TOTAL = 10;

function renderHangarPicnicSecondaryTab(body, tab) {
  const isRecipes = tab === 'recipes';
  const total = isRecipes ? HANGAR_PICNIC_RECIPES_TOTAL : HANGAR_PICNIC_TALES_TOTAL;
  const { count } = collection();
  body.innerHTML = `<div class="hp-secondary-empty">`
    + `<div class="hp-secondary-title">${isRecipes ? text('Рецепты от монстров', 'Monster recipes') : text('Байки пилотов', 'Pilot tales')}</div>`
    + `<div class="hp-secondary-meta">${hangarPicnicSecondaryCount()}/${total} · ${text('Сначала собери весь главный набор', 'Collect the full main set first')} (${count}/${HANGAR_PICNIC_ITEM_IDS.length})</div>`
    + `<div class="hp-secondary-note">${text('Вторичная коллекция появится в следующем обновлении сезона.', 'The secondary collection arrives in a later season update.')}</div>`
    + `</div>`;
}

function renderHangarPicnicTabBody(body, tab) {
  if (tab === 'items') return renderHangarPicnicItemsTab(body);
  if (tab === 'recipes' || tab === 'tales') return renderHangarPicnicSecondaryTab(body, tab);
  return renderHangarPicnicShowcaseTab(body);
}

export function openHangarPicnicModal(tab = 'showcase') {
  if (isHangarPicnicNotStarted()) return false;
  const modal = garageEl(HANGAR_PICNIC_DOM.modal);
  if (!modal) return false;
  activeTab = HANGAR_PICNIC_TABS.includes(tab) ? tab : 'showcase';
  const { bucket } = readBucket();
  const retired = isHangarPicnicRetired(readRetire());
  const tabsEl = garageEl(HANGAR_PICNIC_DOM.tabs);
  if (tabsEl) {
    tabsEl.hidden = bucket.stage !== 'active' || retired;
    tabsEl.querySelectorAll('[data-hangar-picnic-tab]').forEach(btn => {
      const on = btn.dataset.hangarPicnicTab === activeTab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', String(on));
    });
  }
  const body = garageEl(HANGAR_PICNIC_DOM.body);
  if (body) body.replaceChildren();
  if (body) renderHangarPicnicTabBody(body, activeTab);
  modal.hidden = false;
  return true;
}

export function closeHangarPicnicModal() {
  const modal = garageEl(HANGAR_PICNIC_DOM.modal);
  if (modal) modal.hidden = true;
}

// Finale + souvenir windows: never open empty, never after settlement.
export function openHangarPicnicSouvenirModal() {
  if (!isHangarPicnicSouvenirPending()) return false;
  const modal = garageEl(HANGAR_PICNIC_DOM.souvenirModal);
  const body = garageEl(HANGAR_PICNIC_DOM.souvenirBody);
  if (!modal || !body) return false;
  const titleEl = garageEl(HANGAR_PICNIC_DOM.souvenirTitle);
  if (titleEl) titleEl.textContent = text('Сувенир сезона', 'Season souvenir');
  body.replaceChildren();
  for (const choice of hangarPicnicSouvenirChoices(souvenirCycleYearAt())) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'spring-tab hp-souvenir-btn';
    const meta = COSMETIC_TRAILS[choice.id] || {};
    btn.textContent = `${meta.glyph || '✨'} ${text(choice.titleRu, choice.titleEn)}`;
    btn.addEventListener('click', () => {
      if (chooseHangarPicnicSouvenir(choice.id)) modal.hidden = true;
    });
    body.appendChild(btn);
  }
  modal.hidden = false;
  return true;
}

export function hangarPicnicArtUrl(id) {
  return getHangarPicnicAssetUrl(id); // '' until the pack is ready — consumers hide the art
}


// --- garage scene: placements, pack art, tool animation layers --------------
// Geometry is the owner-approved tool defaults (768x1376 stage) as fractions;
// `bind: 'stand'` items follow the brazier rect proportionally (plan: pack
// scene uses the same relative shares of the stand rect). Animation layers
// are ported from placement_tool builders verbatim (spans/classes), with
// pack URLs instead of tool asset URLs. No sunbeds: owner removed them
// 2026-12-27 — full sun is just the lit sun sprite.
export const HANGAR_PICNIC_ITEM_ASSETS = Object.freeze({
  pic_fire_coal_bucket: 'bucket',
  pic_fire_basalt_grate: 'grate',
  pic_fire_obsidian_skewers: 'skewers',
  pic_fire_kindling_moss: 'moss',
  pic_fire_kipyatilo_kettle: 'kettle',
  pic_air_hand_bellows: 'bellows',
  pic_air_windmill_fan: 'fan',
  pic_air_sail_canopy: 'canopy',
  pic_air_cloudfluff_hammock: 'hammock_poles',
  pic_air_smoke_cap: 'smoke',
  pic_earth_snack_crate: 'crate',
  pic_earth_slab_table: 'table',
  pic_earth_root_chairs: 'chair',
  pic_earth_boulder_seats: 'stones',
  pic_earth_firewood_stack: 'pile',
  pic_water_springwater_can: 'bidon',
  pic_water_ice_box: 'icebox',
  pic_water_magitech_washbasin: 'washbasin',
  pic_water_kvass_supply: 'jug',
  pic_water_cornichon_jar: 'jar',
});

const HANGAR_PICNIC_STAGE_W = 768;
const HANGAR_PICNIC_STAGE_H = 1376;
// mossFloorY: same spot on the floor when the firewood stack (its support)
// has not been found yet — pile top minus moss height, from tool defaults.
const HANGAR_PICNIC_PLACEMENTS = Object.freeze([
  { id: 'sun', asset: 'sun', x: 296, y: 16, w: 175, sun: true },
  { id: 'fan', asset: 'fan', x: 507, y: 225, w: 104, catalogId: 'pic_air_windmill_fan' },
  { id: 'hammock', asset: 'hammock_poles', x: 433, y: 1021, w: 184, catalogId: 'pic_air_cloudfluff_hammock' },
  { id: 'backchair', asset: 'chair', x: 249, y: 1110, w: 80, flip: true, catalogId: 'pic_earth_root_chairs' },
  { id: 'frontchair', asset: 'chair', x: 140, y: 1103, w: 93, catalogId: 'pic_earth_root_chairs' },
  { id: 'table', asset: 'table', x: 179, y: 1114, w: 121, sy: 0.82, catalogId: 'pic_earth_slab_table' },
  { id: 'canopy', asset: 'canopy', x: 101, y: 985, w: 251, sy: 1.12, catalogId: 'pic_air_sail_canopy' },
  { id: 'washbasin', asset: 'washbasin', x: 101, y: 1144, w: 65, catalogId: 'pic_water_magitech_washbasin' },
  { id: 'icebox', asset: 'icebox', x: 134, y: 1247, w: 85, sy: 1.1, catalogId: 'pic_water_ice_box' },
  { id: 'jar', asset: 'jar', x: 179, y: 1214, w: 21, sy: 1.17, catalogId: 'pic_water_cornichon_jar' },
  { id: 'jug', asset: 'jug', x: 147, y: 1218, w: 23, catalogId: 'pic_water_kvass_supply' },
  { id: 'pile', asset: 'pile', x: 528, y: 1200, w: 113, sy: 1.44, catalogId: 'pic_earth_firewood_stack' },
  { id: 'moss', asset: 'moss', x: 550, y: 1165, w: 73, catalogId: 'pic_fire_kindling_moss', mossFloorY: 1259 },
  { id: 'stand', asset: 'stand', x: 344, y: 1160, w: 113, artifact: true },
  { id: 'bucket', asset: 'bucket', x: 474, y: 1199, w: 33, catalogId: 'pic_fire_coal_bucket' },
  { id: 'grate', asset: 'grate', x: 348.52, y: 1165.27, w: 106.97, bind: 'stand', catalogId: 'pic_fire_basalt_grate' },
  { id: 'kettle', asset: 'kettle', x: 413, y: 1136, w: 33.146, bind: 'stand', catalogId: 'pic_fire_kipyatilo_kettle' },
  { id: 'skewers', asset: 'skewers', x: 347, y: 1160, w: 112, sy: 0.9, bind: 'stand', catalogId: 'pic_fire_obsidian_skewers' },
  { id: 'smoke_cap', asset: 'smoke', x: 339, y: 1025, w: 120.53, sy: 0.97, bind: 'stand', catalogId: 'pic_air_smoke_cap' },
  { id: 'bellows', asset: 'bellows', x: 463, y: 1244, w: 69, catalogId: 'pic_air_hand_bellows' },
  { id: 'bidon', asset: 'bidon', x: 54, y: 1203, w: 33, catalogId: 'pic_water_springwater_can' },
  { id: 'crate', asset: 'crate', x: 667, y: 1227, w: 94, flip: true, catalogId: 'pic_earth_snack_crate' },
  { id: 'stones', asset: 'stones', x: 64, y: 1286, w: 640, catalogId: 'pic_earth_boulder_seats' },
]);
const HANGAR_PICNIC_STAND_ASPECT_H = 524 / 628; // stand.webp 628x524
const HANGAR_PICNIC_FAN_FRAME = Object.freeze({
  width: 476, height: 926, hubX: 200, hubY: 350, stageSize: 680, perspective: 1800,
});
let hangarPicnicArtifactModalShown = false;

// --- artificial sun: battle-stat stages (plan §5, tree garland precedent) ---
export const HANGAR_PICNIC_SUN_STAGES = Object.freeze([
  { id: 'spark', metric: 'maxChain', threshold: 6, labelRu: 'Искра солнца', labelEn: 'Sun spark' },
  { id: 'chain8', metric: 'maxChain', threshold: 8, labelRu: 'Цепь ×8', labelEn: 'Chain ×8' },
  { id: 'chains5', metric: 'chains5Plus', threshold: 10, labelRu: 'Цепи 5+', labelEn: '5+ chains' },
  { id: 'tiles', metric: 'tilesCleared', threshold: 120, labelRu: 'Плитки', labelEn: 'Tiles cleared' },
  { id: 'chain10', metric: 'maxChain', threshold: 10, labelRu: 'Цепь ×10', labelEn: 'Chain ×10' },
  { id: 'full', metric: 'full', threshold: 1, labelRu: 'Полное солнце', labelEn: 'Full sun' },
]);

function hangarPicnicStats(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const st = bucket.stats && typeof bucket.stats === 'object' ? bucket.stats : {};
  const num = v => Math.max(0, Math.floor(Number(v) || 0));
  return {
    maxChain: num(st.maxChain),
    chains5Plus: num(st.chains5Plus),
    tilesCleared: num(st.tilesCleared),
    specialsKilled: num(st.specialsKilled),
  };
}

export function hangarPicnicSunProgress(stats = hangarPicnicStats()) {
  let litStages = 0;
  let sum = 0;
  let full = false;
  for (const stage of HANGAR_PICNIC_SUN_STAGES) {
    let p;
    if (stage.metric === 'full') {
      p = Math.max((stats.maxChain || 0) / 12, (stats.specialsKilled || 0) / 8);
      if (p >= 1) full = true;
    } else {
      p = (stats[stage.metric] || 0) / stage.threshold;
    }
    p = Math.max(0, Math.min(1, p));
    sum += p;
    if (p >= 1) litStages += 1;
  }
  return { litStages, full, fraction: sum / HANGAR_PICNIC_SUN_STAGES.length };
}

function hangarPicnicRecordStats(mutate, nowMs) {
  if (!Number.isFinite(nowMs) || !isHangarPicnicEventWindow(nowMs)) return false;
  const year = cycleYear(nowMs);
  const { bucket } = readBucket(year);
  if ((bucket.stage || 'none') !== 'active') return false;
  const before = hangarPicnicSunProgress(hangarPicnicStats(year));
  const stats = hangarPicnicStats(year);
  mutate(stats);
  const saved = writeBucket({ stats }, year);
  if (!saved.ok) return false;
  const after = hangarPicnicSunProgress(stats);
  // Milestone-only repaint (tree precedent): plain counter writes stay local.
  if (after.litStages > before.litStages || after.full !== before.full) progressChanged();
  return true;
}

// Chain hook (turn_resolution, next to onSeasonalChainResolved).
export function recordHangarPicnicChain(chainLen, { nowMs = raidNowMs() } = {}) {
  const len = Math.floor(Number(chainLen) || 0);
  if (len <= 0) return false;
  return hangarPicnicRecordStats(stats => {
    stats.tilesCleared += len;
    if (len >= 5) stats.chains5Plus += 1;
    if (len > stats.maxChain) stats.maxChain = len;
  }, nowMs);
}

// Special-kill hook (skills_flow kill handling, boss/promoted kills).
export function recordHangarPicnicSpecialKill({ nowMs = raidNowMs() } = {}) {
  return hangarPicnicRecordStats(stats => { stats.specialsKilled += 1; }, nowMs);
}

// --- animation layers (ported builders; pack URLs instead of tool assets) ---
function picnicSpan(cls, style) {
  return `<span class="${cls}"${style ? ` style="${style}"` : ''}></span>`;
}

function picnicLayer(className, spriteAssetId, parts) {
  const layer = document.createElement('div');
  layer.className = className;
  if (spriteAssetId) {
    const url = getHangarPicnicAssetUrl(spriteAssetId);
    if (url) layer.style.setProperty('--wa-sprite', `url("${url}")`);
  }
  layer.innerHTML = parts.join('');
  return layer;
}

function buildHangarPicnicFanLayer() {
  const layer = picnicLayer('wa-layer fan-layer', 'fan_blades', []);
  const stage = document.createElement('div');
  stage.className = 'fan-stage';
  const tilt = document.createElement('div');
  tilt.className = 'fan-tilt';
  for (const [cls, asset] of [['fan-rotor', 'fan_blades'], ['fan-hub', 'fan_hub']]) {
    const img = document.createElement('img');
    img.className = cls;
    img.src = getHangarPicnicAssetUrl(asset);
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.setAttribute('aria-hidden', 'true');
    tilt.appendChild(img);
  }
  stage.appendChild(tilt);
  layer.appendChild(stage);
  return layer;
}

function paintHangarPicnicFanMetrics() {
  const host = garageEl(HANGAR_PICNIC_DOM.scene);
  const item = host?.querySelector?.('.hp-item[data-picnic-id="fan"]');
  const stage = item?.querySelector?.('.fan-stage');
  if (!item || !stage || !item.offsetWidth) return;
  const scale = item.offsetWidth / HANGAR_PICNIC_FAN_FRAME.width;
  const size = HANGAR_PICNIC_FAN_FRAME.stageSize * scale;
  stage.style.left = `${HANGAR_PICNIC_FAN_FRAME.hubX * scale - size / 2}px`;
  stage.style.top = `${HANGAR_PICNIC_FAN_FRAME.hubY * scale - size / 2}px`;
  stage.style.width = `${size}px`;
  stage.style.height = `${size}px`;
  const layer = item.querySelector('.fan-layer');
  if (layer) layer.style.setProperty('--fan-perspective', `${HANGAR_PICNIC_FAN_FRAME.perspective * scale}px`);
}

const PICNIC_LAYER_BUILDERS = {
  washbasin() {
    return picnicLayer('wa-layer', 'washbasin', [
      '<div class="wa-thread"></div>',
      '<div class="wa-drop" style="--wa-delay:0s"></div>',
      '<div class="wa-drop" style="--wa-delay:1.1s"></div>',
      '<div class="wa-ripple" style="--wa-delay:.15s"></div>',
      '<div class="wa-ripple" style="--wa-delay:1.05s"></div>',
      '<div class="wa-ripple" style="--wa-delay:1.95s"></div>',
      '<div class="wa-shimmer"></div>',
      '<div class="wa-runes"></div>',
    ]);
  },
  stand() {
    const parts = ['<span class="mg-halo"></span>', '<span class="mg-bed"></span>'];
    for (let i = 0; i < 12; i++) {
      const x = 12 + (i * 76) / 11 + (i % 3) * 1.2;
      const y = 56 + (i % 4) * 3.1;
      parts.push(`<span class="mg-ember" style="--x:${x.toFixed(1)}%;--y:${y.toFixed(1)}%;--dl:${(i * 0.37).toFixed(2)}s;--du:${(2.4 + (i % 5) * 0.42).toFixed(2)}s"></span>`);
    }
    [46.5, 50, 53.5, 57].forEach((x, i) => {
      parts.push(`<span class="mg-flame" style="--x:${x}%;--dl:${(i * 0.23).toFixed(2)}s;--du:${(1.15 + i * 0.19).toFixed(2)}s;--hh:${26 + (i % 2) * 7}%"></span>`);
    });
    for (let i = 0; i < 10; i++) {
      const x = 18 + (i * 64) / 9;
      const dx = (i % 2 ? -1 : 1) * (6 + (i % 4) * 5);
      parts.push(`<span class="mg-spark" style="--x:${x.toFixed(1)}%;--dx:${dx}px;--dl:${(i * 0.53).toFixed(2)}s;--du:${(2.6 + (i % 3) * 0.9).toFixed(2)}s"></span>`);
    }
    return picnicLayer('wa-layer mg-layer', null, parts);
  },
  smoke() {
    return picnicLayer('wa-layer hd-layer', null, [
      '<span class="hd-smoke" style="--x:48%;--dx:-14px;--dl:0s;--du:6.6s"></span>',
      '<span class="hd-smoke" style="--x:50%;--dx:2px;--dl:1.3s;--du:7.2s"></span>',
      '<span class="hd-smoke" style="--x:52%;--dx:12px;--dl:2.6s;--du:6.9s"></span>',
      '<span class="hd-smoke" style="--x:49%;--dx:-6px;--dl:3.9s;--du:7.6s"></span>',
      '<span class="hd-smoke" style="--x:51%;--dx:8px;--dl:5.2s;--du:6.3s"></span>',
      '<span class="hd-heat"></span>',
      '<span class="hd-gleam" style="--x:33%;--y:38%;--sw:30%;--sh:17%;--dx:10px;--du:8.6s;--dl:.4s"></span>',
      '<span class="hd-gleam" style="--x:63%;--y:56%;--sw:24%;--sh:13%;--dx:-12px;--du:9.4s;--dl:3.1s"></span>',
      '<span class="hd-spark"></span>',
    ]);
  },
  moss() {
    return picnicLayer('wa-layer ms-layer', null, [
      '<span class="ms-glow"></span>',
      '<span class="ms-spark" style="--x:27%;--y0:20%;--y1:-28%;--dx:-3px;--dl:0s;--du:13.5s"></span>',
      '<span class="ms-spark" style="--x:38%;--y0:13%;--y1:-35%;--dx:2px;--dl:3.8s;--du:16s"></span>',
      '<span class="ms-spark" style="--x:52%;--y0:6%;--y1:-42%;--dx:4px;--dl:7.5s;--du:12s"></span>',
      '<span class="ms-spark" style="--x:66%;--y0:18%;--y1:-30%;--dx:-2px;--dl:10.2s;--du:15s"></span>',
    ]);
  },
  canopy() {
    return picnicLayer('wa-layer', 'canopy', [
      '<span class="cn-fire"></span>',
      '<span class="cn-flicker"></span>',
      '<span class="cn-shade" style="--x:30%;--y:18%;--rw:11%;--rh:5%;--du:15s;--dl:0s"></span>',
      '<span class="cn-shade" style="--x:52%;--y:22%;--rw:8%;--rh:4%;--du:19s;--dl:4.5s"></span>',
      '<span class="cn-rim"></span>',
    ]);
  },
  hammock_poles() {
    return picnicLayer('wa-layer hm-layer', 'hammock_poles', [
      '<span class="hm-light"></span>',
      '<span class="hm-shade" style="--x:30%;--y:57%;--rx:22%;--ry:11%;--du:8.6s;--dl:0s"></span>',
      '<span class="hm-shade" style="--x:66%;--y:61%;--rx:18%;--ry:9%;--du:10.4s;--dl:3.2s"></span>',
      '<span class="hm-rim"></span>',
    ]);
  },
  sun() {
    return picnicLayer('wa-layer sun-layer', 'sun', [
      '<span class="sun-halo"></span>',
      '<span class="sun-glow"></span>',
    ]);
  },
  fan: buildHangarPicnicFanLayer,
  kettle() {
    return picnicLayer('wa-layer it-layer', null, [
      picnicSpan('it-steam', '--x:7%;--y0:28%;--dx:-10px;--dl:0s;--du:5.2s;--rise:56%;--sw:56%;--sh:36%'),
      picnicSpan('it-steam', '--x:10%;--y0:31%;--dx:9px;--dl:1.8s;--du:5.9s;--rise:62%;--sw:48%;--sh:32%'),
      picnicSpan('it-steam', '--x:5%;--y0:33%;--dx:-3px;--dl:3.4s;--du:6.5s;--rise:50%;--sw:42%;--sh:30%'),
    ]);
  },
  icebox() {
    return picnicLayer('wa-layer it-layer', 'icebox', [picnicSpan('it-frost', '--du:3.6s')]);
  },
  bucket() {
    return picnicLayer('wa-layer it-layer', 'bucket', [
      picnicSpan('it-ember', '--it-rgb:255, 110, 30;--ex:50%;--ey:38%;--ew:88%;--eh:34%;--du:4.7s;--dl:0s'),
      picnicSpan('it-ember', '--it-rgb:255, 190, 80;--ex:43%;--ey:34%;--ew:46%;--eh:22%;--du:3.1s;--dl:1.3s'),
    ]);
  },
  bellows() {
    return picnicLayer('wa-layer it-layer', 'bellows', [picnicSpan('it-sweep', '--du:6s')]);
  },
  grate() {
    return picnicLayer('wa-layer it-layer', 'grate', [
      picnicSpan('it-ember', '--it-rgb:255, 120, 40;--ex:50%;--ey:55%;--ew:85%;--eh:70%;--du:2.35s;--dl:0s'),
      picnicSpan('it-ember', '--it-rgb:255, 175, 75;--ex:50%;--ey:50%;--ew:50%;--eh:45%;--du:1.9s;--dl:.7s'),
    ]);
  },
  skewers() {
    return picnicLayer('wa-layer it-layer', 'skewers', [picnicSpan('it-halo', '--du:5.5s')]);
  },
  pile() {
    return picnicLayer('wa-layer it-layer', 'pile', [
      picnicSpan('it-ember', '--it-rgb:255, 180, 90;--ex:13%;--ey:44%;--ew:20%;--eh:30%;--it-ember-k:.45;--du:4.2s;--dl:.3s'),
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--ex:30%;--ey:44%;--ew:20%;--eh:30%;--it-ember-k:.45;--du:5.5s;--dl:1.8s'),
      picnicSpan('it-ember', '--it-rgb:255, 185, 95;--ex:41%;--ey:58%;--ew:21%;--eh:31%;--it-ember-k:.45;--du:6.8s;--dl:3.4s'),
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--ex:52%;--ey:72%;--ew:20%;--eh:30%;--it-ember-k:.45;--du:7.5s;--dl:.9s'),
      picnicSpan('it-ember', '--it-rgb:255, 180, 90;--ex:37%;--ey:82%;--ew:21%;--eh:30%;--it-ember-k:.45;--du:5s;--dl:2.6s'),
    ]);
  },
  table() {
    return picnicLayer('wa-layer it-layer', 'table', [
      picnicSpan('it-ember', '--it-rgb:255, 165, 75;--it-ember-k:.65;--ex:50%;--ey:22%;--ew:78%;--eh:36%;--du:2.35s;--dl:0s'),
    ]);
  },
  chair() {
    return picnicLayer('wa-layer it-layer', 'chair', [picnicSpan('it-wave', '--du:11s')]);
  },
  jar() {
    return picnicLayer('wa-layer it-layer', 'jar', [
      picnicSpan('it-ember', '--it-rgb:120, 220, 90;--it-ember-k:.5;--ex:50%;--ey:45%;--ew:100%;--eh:100%;--du:5.5s'),
      picnicSpan('it-flash', '--x:22%;--y:6%;--sw:8%;--sh:5%;--dl:0s;--du:3.6s'),
      picnicSpan('it-flash', '--x:74%;--y:7%;--sw:8%;--sh:5%;--dl:1.1s;--du:4.4s'),
      picnicSpan('it-flash', '--x:30%;--y:20%;--sw:7%;--sh:4.5%;--dl:2s;--du:3.2s'),
      picnicSpan('it-flash', '--x:16%;--y:48%;--sw:7%;--sh:4.5%;--dl:.6s;--du:5s'),
      picnicSpan('it-flash', '--x:52%;--y:38%;--sw:8%;--sh:5%;--dl:1.7s;--du:4s'),
      picnicSpan('it-flash', '--x:80%;--y:55%;--sw:7%;--sh:4.5%;--dl:2.6s;--du:4.8s'),
      picnicSpan('it-flash', '--x:45%;--y:78%;--sw:8%;--sh:5%;--dl:.3s;--du:5.4s'),
    ]);
  },
  jug() {
    return picnicLayer('wa-layer it-layer', 'jug', [
      picnicSpan('it-ember', '--it-rgb:255, 200, 60;--it-ember-k:.5;--ex:50%;--ey:45%;--ew:100%;--eh:100%;--du:6.5s;--dl:1s'),
      picnicSpan('it-flash', '--x:48%;--y:4%;--sw:8%;--sh:4%;--dl:0s;--du:4s'),
      picnicSpan('it-flash', '--x:30%;--y:11%;--sw:7%;--sh:3.5%;--dl:1.3s;--du:3.4s'),
      picnicSpan('it-flash', '--x:42%;--y:22%;--sw:7%;--sh:3.5%;--dl:2.1s;--du:4.6s'),
      picnicSpan('it-flash', '--x:18%;--y:55%;--sw:8%;--sh:4%;--dl:.7s;--du:5.2s'),
      picnicSpan('it-flash', '--x:45%;--y:68%;--sw:8%;--sh:4%;--dl:1.8s;--du:3.8s'),
      picnicSpan('it-flash', '--x:78%;--y:30%;--sw:7%;--sh:3.5%;--dl:2.8s;--du:5s'),
      picnicSpan('it-flash', '--x:65%;--y:85%;--sw:8%;--sh:4%;--dl:.4s;--du:5.6s'),
    ]);
  },
  bidon() {
    return picnicLayer('wa-layer it-layer', 'bidon', [
      picnicSpan('it-sweep', '--swp-ang:90deg;--swp-from:112%;--swp-to:-12%;--du:6s'),
    ]);
  },
  crate() {
    return picnicLayer('wa-layer it-layer', 'crate', [
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--it-ember-k:.5;--ex:35%;--ey:22%;--ew:30%;--eh:20%;--du:2.35s'),
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--it-ember-k:.5;--ex:52%;--ey:31%;--ew:22%;--eh:16%;--du:2.35s;--dl:.12s'),
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--it-ember-k:.45;--ex:64%;--ey:15%;--ew:15%;--eh:20%;--du:2.35s;--dl:.24s'),
      picnicSpan('it-flash', '--x:8%;--y:42%;--sw:7%;--sh:6%;--dl:0s;--du:4.6s'),
      picnicSpan('it-flash', '--x:29%;--y:50%;--sw:7%;--sh:6%;--dl:1.4s;--du:5.4s'),
      picnicSpan('it-flash', '--x:30%;--y:68%;--sw:8%;--sh:6%;--dl:2.3s;--du:4s'),
      picnicSpan('it-flash', '--x:12%;--y:88%;--sw:7%;--sh:6%;--dl:.7s;--du:5s'),
      picnicSpan('it-flash', '--x:52%;--y:90%;--sw:7%;--sh:6%;--dl:3s;--du:6s'),
      picnicSpan('it-flash', '--x:82%;--y:32%;--sw:7%;--sh:6%;--dl:1.9s;--du:4.4s'),
    ]);
  },
  stones() {
    return picnicLayer('wa-layer it-layer', 'stones', [
      picnicSpan('it-ember', '--it-rgb:255, 155, 75;--it-ember-k:.5;--ex:50%;--ey:42%;--ew:88%;--eh:72%;--du:4.8s'),
    ]);
  },
};

function setHangarPicnicScenePaused(paused) {
  const host = garageEl(HANGAR_PICNIC_DOM.scene);
  host?.querySelectorAll?.('.wa-layer').forEach(layer => {
    layer.classList.toggle('wa-paused', !!paused);
  });
}

function renderHangarPicnicScene() {
  const host = garageEl(HANGAR_PICNIC_DOM.scene);
  if (!host || typeof document === 'undefined') return;
  const { bucket } = readBucket();
  const stage = bucket.stage || 'none';
  host.replaceChildren();
  if (stage === 'none') return;
  const owned = new Set(collection().ids);
  const sun = hangarPicnicSunProgress(hangarPicnicStats());
  const motionOff = typeof document.documentElement?.dataset?.raidMotion === 'string'
    && document.documentElement.dataset.raidMotion === 'off';
  const stageEl = document.createElement('div');
  stageEl.className = 'hp-stage';
  const standP = HANGAR_PICNIC_PLACEMENTS.find(p => p.id === 'stand');
  const standH = standP.w * HANGAR_PICNIC_STAND_ASPECT_H;
  const pct = (v, of) => `${v / of * 100}%`;
  for (const p of HANGAR_PICNIC_PLACEMENTS) {
    if (p.sun) {
      if (!(sun.fraction > 0)) continue;
    } else if (p.artifact) {
      // brazier renders from artifact_found on (it is already found then)
    } else if (!owned.has(p.catalogId)) {
      continue;
    }
    const animatedFan = p.asset === 'fan' && !motionOff;
    const baseAsset = animatedFan ? 'fan_tower' : p.asset;
    const url = getHangarPicnicAssetUrl(baseAsset);
    if (!url) continue;
    let { x, y, w } = p;
    if (p.bind === 'stand') {
      const fx = (p.x - standP.x) / standP.w;
      const fy = (p.y - standP.y) / standH;
      const fw = p.w / standP.w;
      x = standP.x + fx * standP.w;
      y = standP.y + fy * standH;
      w = fw * standP.w;
    }
    if (p.id === 'moss' && !owned.has('pic_earth_firewood_stack')) y = p.mossFloorY;
    const item = document.createElement('div');
    item.className = 'hp-item';
    item.dataset.picnicId = p.id;
    item.style.left = pct(x, HANGAR_PICNIC_STAGE_W);
    item.style.top = pct(y, HANGAR_PICNIC_STAGE_H);
    item.style.width = pct(w, HANGAR_PICNIC_STAGE_W);
    if (p.sun) item.style.opacity = String(Math.max(0, Math.min(1, sun.fraction)));
    const transform = (p.flip || p.sy)
      ? `scaleX(${p.flip ? -1 : 1}) scaleY(${p.sy || 1})` : '';
    const img = document.createElement('img');
    img.className = 'hp-art';
    img.src = url;
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.setAttribute('aria-hidden', 'true');
    if (transform) img.style.transform = transform;
    if (p.sun) {
      const motion = document.createElement('div');
      motion.className = 'sun-motion';
      motion.appendChild(img);
      item.appendChild(motion);
    } else {
      item.appendChild(img);
    }
    const build = PICNIC_LAYER_BUILDERS[p.asset];
    if (build && !(animatedFan === false && p.asset === 'fan')) {
      try {
        const layer = build();
        if (transform) layer.style.transform = transform;
        item.appendChild(layer);
      } catch (ignored) { /* a broken layer must not blank the scene */ }
    }
    stageEl.appendChild(item);
  }
  host.appendChild(stageEl);
  setHangarPicnicScenePaused(document.hidden);
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => paintHangarPicnicFanMetrics());
  } else {
    paintHangarPicnicFanMetrics();
  }
}

// --- brazier found: activation modal (final-modal shell) ---------------------
export function activateHangarPicnic(nowMs = raidNowMs()) {
  const year = cycleYear(nowMs);
  const { bucket } = readBucket(year);
  if ((bucket.stage || 'none') !== 'artifact_found') return false;
  const saved = writeBucket({ stage: 'active' }, year);
  if (!saved.ok) return false;
  progressChanged();
  return true;
}

export function openHangarPicnicArtifactModal() {
  const modal = garageEl(HANGAR_PICNIC_DOM.finalModal);
  const body = garageEl(HANGAR_PICNIC_DOM.finalBody);
  const titleEl = garageEl(HANGAR_PICNIC_DOM.finalTitle);
  if (!modal || !body || typeof document === 'undefined') return false;
  hangarPicnicArtifactModalShown = true;
  if (titleEl) titleEl.textContent = text('Мангал найден!', 'Brazier found!');
  body.replaceChildren();
  const p = document.createElement('p');
  p.textContent = text(
    'Первый огонь уже горит. Дальше — находить предметы пикника в боях и собирать всю сцену в ангаре.',
    'The first fire is lit. Now find picnic items in battles and complete the scene in the Garage.');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'spring-tab hp-artifact-btn';
  btn.textContent = text('Разжечь пикник', 'Light the picnic');
  btn.addEventListener('click', () => {
    activateHangarPicnic();
    modal.hidden = true;
  });
  body.append(p, btn);
  modal.hidden = false;
  return true;
}

// --- dev seeding (panel registry in dev_tools.js DEV_EVENT_BLOCKS) ----------
// Uniform contract: reader reports { pack, inWindow, ... }; apply refuses
// outside the pack window; the exact-N seeding writes the CURRENT cycle.
export function applyDevHangarPicnicProgress({ items } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  if (!isHangarPicnicPackWindow()) return { ok: false, reason: 'not_in_window' };
  const want = Math.max(0, Math.min(HANGAR_PICNIC_ITEM_IDS.length, Math.trunc(Number(items) || 0)));
  const { bucket } = readBucket();
  const patch = { items: HANGAR_PICNIC_ITEM_IDS.slice(0, want) }; // exactly N, never N+2
  if (want > 0 && bucket.stage === 'none') {
    patch.stage = 'active';
    patch.startedAt = raidNowMs();
  }
  if (want === 0) { patch.stage = 'none'; patch.startedAt = 0; }
  const saved = writeBucket(patch);
  if (!saved.ok) return { ok: false, reason: 'storage_unavailable' };
  progressChanged();
  return { ok: true, items: want };
}

export function readDevHangarPicnicProgress() {
  return {
    pack: getHangarPicnicPackStatus().state,
    inWindow: isHangarPicnicPackWindow(),
    items: collection().count,
    recipes: hangarPicnicSecondaryCount(),
    tales: 0,
    sunLit: Math.round(hangarPicnicSunProgress(hangarPicnicStats()).fraction * 100),
  };
}

// --- init ----------------------------------------------------------------------
export function initHangarPicnic() {
  initHangarPicnicPackLoader();
  if (typeof window !== 'undefined' && !window.__RAID_HANGAR_PICNIC_UI_BOUND__) {
    window.__RAID_HANGAR_PICNIC_UI_BOUND__ = true;
    garageEl(HANGAR_PICNIC_DOM.button)?.addEventListener?.('click', () => openHangarPicnicModal());
    garageEl(HANGAR_PICNIC_DOM.modalClose)?.addEventListener?.('click', closeHangarPicnicModal);
    garageEl(HANGAR_PICNIC_DOM.souvenirClose)?.addEventListener?.('click', () => {
      const modal = garageEl(HANGAR_PICNIC_DOM.souvenirModal);
      if (modal) modal.hidden = true;
    });
    window.addEventListener('raid:hangar-picnic-pack-status', () => refreshHangarPicnicUi());
    garageEl(HANGAR_PICNIC_DOM.finalClose)?.addEventListener?.('click', () => {
      const modal = garageEl(HANGAR_PICNIC_DOM.finalModal);
      if (modal) modal.hidden = true;
    });
    garageEl(HANGAR_PICNIC_DOM.pending)?.addEventListener?.('click', () => {
      if (readBucket().bucket.stage === 'artifact_found') openHangarPicnicArtifactModal();
    });
    document.addEventListener('visibilitychange', () => setHangarPicnicScenePaused(document.hidden));
    window.addEventListener('resize', () => paintHangarPicnicFanMetrics());
  }
  try { dropArchivedHangarPicnicTrail(); } catch (ignored) { /* cosmetic cleanup is best-effort */ }
  try { maybeAutoRetireHangarPicnic(); } catch (ignored) { /* cosmetic cleanup is best-effort */ }
  refreshHangarPicnicUi();
}
