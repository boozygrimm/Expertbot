// Spring 2027 runtime ("Virus Ikebany"). SPRING_RELEASE_ENABLED is on;
// outside the release window the UTC calendar gates keep the event inert.
// Dev previews (localhost / 127.0.0.1 / *.e2b.app with
// window.__RAID_SPRING_PREVIEW__) can exercise it before release approval.
// The approved design is design/mockups/spring/scene.html (v3.66); the
// mechanics mirror valentine_event.js: board drops with run counters, a
// garage intro story (artifact -> surprise -> active display), a tabbed
// event window, claimable trail rewards and a one-time souvenir pick.
import { profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { pilotArtPath } from './config_data.js';
import { COSMETIC_TRAILS, equipCosmetic, readCosmeticsState, unlockCosmeticId } from './advent_cosmetics.js';
import { SPRING_IKEBANAS, SPRING_POTS, SPRING_POT_COUNT, SPRING_POT_IDS, SPRING_PROGRESS_KEY,
  SPRING_TRAILS, completeSpringEvent, readSpringCollection, readSpringProgress,
  recordSpringIkebana, recordSpringSeed, springCalendar, springDates, springStageForPot,
  springTrailsUnlocked } from '../holiday_foundation/spring.mjs';
import { SPRING_CYCLE_YEAR, ensureSpringPack, getSpringAssetUrl, getSpringPackStatus,
  initSpringPackLoader, isSpringDevelopmentPreview } from './spring_pack.mjs';
import { isDevToolsEnabled, raidNowMs } from './dev_clock.js';
import { applyDevSpringProgress as applyDevSpringProgressToStorage,
  readDevSpringProgress as readDevSpringProgressFromStorage } from '../holiday_foundation/spring.mjs';

export const SPRING_RELEASE_ENABLED = true;
const PROGRESS_KEY = SPRING_PROGRESS_KEY;
const DAY_MS = 86_400_000;

const REGION_META = Object.freeze({
  fire: { ru: 'Огонь', en: 'Fire', solid: '#ff8a5c' },
  air: { ru: 'Воздух', en: 'Air', solid: '#7fd0e8' },
  earth: { ru: 'Земля', en: 'Earth', solid: '#8fce74' },
  water: { ru: 'Вода', en: 'Water', solid: '#5cb8e8' },
});
const REGION_CABINETS = Object.freeze(['fire', 'air', 'earth', 'water']);
const STAGE_LABELS = Object.freeze({
  flower: { ru: 'цветок', en: 'flower' },
  seed: { ru: 'зерно · 1-й день', en: 'seed · day 1' },
  sprout: { ru: 'росток · дни 2–3', en: 'sprout · days 2–3' },
  empty: { ru: 'пусто · семя ещё не упало', en: 'empty · no seed yet' },
});
const POT_BY_ID = new Map(SPRING_POTS.map(pot => [pot.id, pot]));

// Showcase layout is the approved mockup's geometry (scene.html CABINET_RECTS
// / TOWERS / FLOWER_TIP / FLOWER_WPCT): cabinets at 21% width in the scene
// band, five cells per cabinet, per-pot flower tip/width percentages.
const CABINET_RECTS = Object.freeze([
  { left: 3, top: 8.66, width: 21, aspect: '295 / 1409' },
  { left: 27.33, top: 8.66, width: 21, aspect: '295 / 1409' },
  { left: 51.67, top: 8.66, width: 21, aspect: '295 / 1409' },
  { left: 76, top: 8.66, width: 21, aspect: '295 / 1409' },
]);
const CABINET_CELLS = Object.freeze([
  { cx: 49.15, floor: 91.91 }, { cx: 49.49, floor: 72.29 }, { cx: 49.15, floor: 52.70 },
  { cx: 49.66, floor: 33.25 }, { cx: 49.32, floor: 13.84 },
]);
const LEDY_BT = Object.freeze([80.62, 61.03, 41.34, 21.82, 2.06]);
const FLOWER_TIP = Object.freeze([50.88, 49.76, 48.69, 48.53, 50.43, 57.84, 49.64, 47.01, 48.95, 51.86, 49.57, 49.09, 50.38, 49.65, 50.18, 49.66, 49.85, 49.74, 49.65, 14.32]);
const FLOWER_WPCT = Object.freeze([34.00, 34.00, 27.70, 34.00, 34.00, 29.88, 34.00, 34.00, 34.00, 33.93, 24.98, 30.61, 19.09, 32.55, 20.68, 34.00, 24.27, 27.99, 32.03, 11.94]);

export const SPRING_TRAIL_REWARDS = Object.freeze([
  { id: 'spr_trail_pollen', titleRu: 'Пыльца', titleEn: 'Pollen', metric: 'pots', threshold: 5,
    descRu: 'Светящаяся пыльца с мягким золотистым ядром.', descEn: 'Glowing pollen with a soft golden core.',
    conditionRu: '5 цветущих горшочков', conditionEn: '5 flowering pots' },
  { id: 'spr_trail_petals', titleRu: 'Лепестки по ветру', titleEn: 'Petals on the Wind', metric: 'pots', threshold: 15,
    descRu: 'Розовые лепестки, летящие по ветру следом за цепочкой.', descEn: 'Pink petals drifting on the wind behind your chain.',
    conditionRu: '15 цветущих горшочков', conditionEn: '15 flowering pots' },
  { id: 'spr_trail_vine', titleRu: 'Икебанная лоза', titleEn: 'Ikebana Vine', metric: 'ikebana', threshold: 5,
    descRu: 'Малиновая цветущая лоза с тёплыми вспышками.', descEn: 'A magenta flowering vine with warm flashes.',
    conditionRu: '5 икебан', conditionEn: '5 ikebanas' },
]);

const SPRING_QUESTS = Object.freeze([
  { day: 1, titleRu: 'Смахнуть пыль', titleEn: 'Wipe the Dust',
    descRu: 'Посади первый горшочек на витрине', descEn: 'Plant your first pot on the showcase', target: 1, metric: 'planted', trailId: '' },
  { day: 2, titleRu: 'Две стихии', titleEn: 'Two Elements',
    descRu: 'Горшочки из двух разных регионов', descEn: 'Pots from two different regions', target: 2, metric: 'regions', trailId: 'spr_trail_pollen' },
  { day: 3, titleRu: 'Вирус проснулся', titleEn: 'The Virus Woke Up',
    descRu: 'Собери первую икебану', descEn: 'Find your first ikebana', target: 1, metric: 'ikebana', trailId: '' },
  { day: 4, titleRu: 'Полплана', titleEn: 'Half the Plan',
    descRu: '10 горшочков на витрине', descEn: '10 pots on the showcase', target: 10, metric: 'planted', trailId: '' },
  { day: 5, titleRu: 'Три стихии', titleEn: 'Three Elements',
    descRu: 'Горшочки из трёх разных регионов', descEn: 'Pots from three different regions', target: 3, metric: 'regions', trailId: 'spr_trail_petals' },
  { day: 6, titleRu: 'Лепестки почти созрели', titleEn: 'Petals Nearly Ripe',
    descRu: '15 горшочков на витрине', descEn: '15 pots on the showcase', target: 15, metric: 'planted', trailId: '' },
  { day: 7, titleRu: 'Икебанная лоза', titleEn: 'The Ikebana Vine',
    descRu: 'Собери 5 икебан', descEn: 'Find 5 ikebanas', target: 5, metric: 'ikebana', trailId: 'spr_trail_vine' },
]);

const STORY_STAGES = new Set(['none', 'artifact_found', 'surprise_pending', 'active']);

let hooks = {};
let UI_TIMER = 0;

export function registerSpringHooks(next) { hooks = { ...hooks, ...(next || {}) }; }
function progressChanged() {
  // A background sync hook must never wedge the garage UI: rendering the
  // event state is what keeps every story button alive.
  try { hooks.onProgressChanged?.(); } catch (ignored) { /* storage/sync failure must not block the UI */ }
  refreshSpringUi();
}

function enabled() { return SPRING_RELEASE_ENABLED || isSpringDevelopmentPreview(); }
export function isSpringEventWindow(nowMs = raidNowMs()) {
  return enabled() && springCalendar(SPRING_CYCLE_YEAR, nowMs).canDropOrCollectLoot;
}
export function isSpringPackWindow(nowMs = raidNowMs()) {
  return enabled() && springCalendar(SPRING_CYCLE_YEAR, nowMs).mayRequestPack;
}

function text(ru, en) { return isEn() ? en : ru; }
function readBucket() {
  const progress = readSpringProgress(profileStorage);
  if (!progress.ok) return { ok: false, progress, bucket: {} };
  const bucket = progress.data.years[String(SPRING_CYCLE_YEAR)];
  return { ok: true, progress, bucket: bucket && typeof bucket === 'object' ? bucket : {} };
}
function writeBucket(patch) {
  const state = readBucket();
  if (!state.ok) return { ok: false };
  const data = state.progress.data;
  const bucket = { ...state.bucket, ...(patch || {}) };
  data.years[String(SPRING_CYCLE_YEAR)] = bucket;
  try { profileStorage.setItem(PROGRESS_KEY, JSON.stringify(data)); }
  catch (ignored) { return { ok: false }; }
  return { ok: true, bucket };
}
function collection() {
  return readSpringCollection(profileStorage, { year: SPRING_CYCLE_YEAR });
}
// The story stage lives in the profile bucket next to the foundation fields
// (the foundation preserves unknown bucket fields verbatim). A seeded or
// migrated collection without a stage reads as an already-active display.
function springStoryStage() {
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
function isPlayerSpringComplete() {
  const { bucket } = readBucket();
  return bucket.completedAt !== null && bucket.completedAt !== undefined;
}
function springMetrics(nowMs = raidNowMs()) {
  const result = collection();
  const planted = result.ok ? result.planted : {};
  let flowering = 0;
  const regions = new Set();
  for (const pot of SPRING_POTS) {
    if (!Object.hasOwn(planted, pot.id)) continue;
    regions.add(pot.region);
    if (springStageForPot(planted[pot.id], nowMs).id === 'flower') flowering += 1;
  }
  return {
    result, planted,
    plantedCount: result.ok ? result.count : 0,
    floweringCount: flowering,
    regionsPlanted: regions.size,
    ikebanaCount: result.ok ? result.ikebanaCount : 0,
    ikebanaIds: result.ok ? result.ikebanaIds : [],
  };
}
function potRecord(id) { return POT_BY_ID.get(id) || null; }
function regionTitle(region) {
  const meta = REGION_META[region];
  return meta ? (isEn() ? meta.en : meta.ru) : region;
}
function potTitle(pot) { return isEn() ? pot.nameEn : pot.nameRu; }

// --- Board drops -----------------------------------------------------------
// Mirrors rollValentineBoardDrop: the roll runs downstream of the UTC and
// verified-pack gates, shares the seasonal run counters (max 3 finds per run,
// at least 8 special kills between finds), guarantees the first seed before
// the intro, then seeds by battle region until all 20 pots are planted —
// only then capsules start dropping (pilot/monster kind decides the pool).
export function rollSpringBoardDrop({ region = 'earth', isBoss = false, boardLoot = [],
  canSpawn = true, runState = null, rng = Math.random, nowMs = raidNowMs() } = {}) {
  if (!isSpringEventWindow(nowMs) || isPlayerSpringComplete()
      || getSpringPackStatus().state !== 'ready') return null;
  const stage = springStoryStage();
  const metrics = springMetrics(nowMs);
  if (!metrics.result.ok) return null;
  const pending = new Set((boardLoot || []).filter(item => item?.year === SPRING_CYCLE_YEAR).map(item => item.id));
  const unplanted = SPRING_POT_IDS.filter(id => !Object.hasOwn(metrics.planted, id));
  const seedLoot = id => ({ kind: 'seed', id, year: SPRING_CYCLE_YEAR });
  if (stage === 'none') {
    if (!canSpawn || !unplanted.length) return null;
    const regional = unplanted.find(id => potRecord(id).region === region);
    const pick = regional || unplanted[0];
    return pending.has(pick) ? null
      : { loot: seedLoot(pick), toast: text('Находка из весеннего события!', 'A spring event find!') };
  }
  if (stage !== 'active') return null;

  const capsulePhase = unplanted.length === 0;
  let pool = [];
  if (capsulePhase) {
    const ownedIkebanas = new Set(metrics.ikebanaIds);
    if (pendingCapsuleFromBucket()) ownedIkebanas.add(pendingCapsuleFromBucket().ikebanaId);
    pool = SPRING_IKEBANAS.filter(entry => !ownedIkebanas.has(entry.id));
  } else {
    pool = unplanted;
  }
  if (!pool.length) return null;
  const regionalSeeds = capsulePhase ? [] : pool.filter(id => potRecord(id).region === region);
  let count = 0, since = 8;
  if (runState) {
    count = Math.max(0, Math.min(3, Math.floor(Number(runState.seasonalOrnamentsDroppedThisRun) || 0)));
    since = Math.max(0, Math.min(8, Math.floor(Number(runState.seasonalOrnamentKillsSinceDrop) || 0)));
    since = Math.min(8, since + 1);
    runState.seasonalOrnamentKillsSinceDrop = since;
  }
  if (!canSpawn || (runState && (count >= 3 || since < 8))) return null;
  const chance = isBoss ? 1 : (capsulePhase ? 0.35 : (regionalSeeds.length ? 0.55 : 0.35));
  if (rng() >= chance) return null;
  let loot;
  if (capsulePhase) {
    let kind = rng() < 0.5 ? 'pilot' : 'monster';
    if (!pool.some(entry => entry.kind === kind)) kind = kind === 'pilot' ? 'monster' : 'pilot';
    loot = { kind: 'capsule', capsuleKind: kind, year: SPRING_CYCLE_YEAR };
  } else {
    const options = regionalSeeds.length ? regionalSeeds : pool;
    const pick = options[Math.max(0, Math.min(options.length - 1, Math.floor(rng() * options.length)))];
    if (pending.has(pick)) return null;
    loot = seedLoot(pick);
  }
  if (runState) {
    runState.seasonalOrnamentsDroppedThisRun = count + 1;
    runState.seasonalOrnamentKillsSinceDrop = 0;
  }
  return {
    loot,
    toast: capsulePhase
      ? text('Капсула икебаны!', 'An ikebana capsule!')
      : text(`Семечко · ${regionTitle(region)}`, `Seed · ${regionTitle(region)}`),
  };
}

function pendingCapsuleFromBucket() {
  const { bucket } = readBucket();
  const pending = bucket.pendingCapsule;
  if (!pending || typeof pending !== 'object') return null;
  const entry = SPRING_IKEBANAS.find(item => item.id === pending.ikebanaId);
  if (!entry) return null;
  return { ikebanaId: entry.id, capsuleKind: pending.capsuleKind === 'pilot' ? 'pilot' : 'monster' };
}

// A board cell is consumed only after the matching record function succeeds.
// Capsule cells open the capsule modal instead of recording immediately.
export function collectSpringBoardLoot(loot, { nowMs = raidNowMs() } = {}) {
  const unavailable = text('Находку нельзя забрать сейчас.', 'This find cannot be collected now.');
  if (!isSpringEventWindow(nowMs) || getSpringPackStatus().state !== 'ready'
      || !loot || !['seed', 'capsule'].includes(loot.kind) || loot.year !== SPRING_CYCLE_YEAR) {
    return { keepOnBoard: true, text: unavailable };
  }
  const stage = springStoryStage();
  if (loot.kind === 'capsule') {
    if (stage !== 'active') return { keepOnBoard: true, text: unavailable };
    const metrics = springMetrics(nowMs);
    const owned = new Set(metrics.ikebanaIds);
    const pendingCapsule = pendingCapsuleFromBucket();
    if (pendingCapsule) {
      if (owned.has(pendingCapsule.ikebanaId)) {
        writeBucket({ pendingCapsule: null });
      } else {
        return { keepOnBoard: true, text: text('Сначала открой уже найденную капсулу.', 'Open the capsule you already found first.') };
      }
    }
    let kind = loot.capsuleKind === 'pilot' ? 'pilot' : 'monster';
    let pool = SPRING_IKEBANAS.filter(entry => entry.kind === kind && !owned.has(entry.id));
    if (!pool.length) {
      kind = kind === 'pilot' ? 'monster' : 'pilot';
      pool = SPRING_IKEBANAS.filter(entry => entry.kind === kind && !owned.has(entry.id));
    }
    if (!pool.length) return { kind: 'duplicate', text: text('Все икебаны уже собраны.', 'All ikebanas are already collected.') };
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const saved = writeBucket({ pendingCapsule: { ikebanaId: pick.id, capsuleKind: kind } });
    if (!saved.ok) return { keepOnBoard: true, text: unavailable };
    progressChanged();
    openSpringCapsuleModal();
    return { kind: 'spring_capsule', text: text('Капсула подобрана!', 'Capsule picked up!') };
  }
  const pot = potRecord(loot.id);
  if (!pot) return { keepOnBoard: true, text: unavailable };
  const metrics = springMetrics(nowMs);
  if (Object.hasOwn(metrics.planted, pot.id)) {
    return { kind: 'duplicate', text: text('Это семечко уже посажено.', 'This seed is already planted.') };
  }
  if (stage !== 'none' && stage !== 'active') return { keepOnBoard: true, text: unavailable };
  const saved = recordSpringSeed(profileStorage, { year: SPRING_CYCLE_YEAR, potId: pot.id, nowMs });
  if (!saved.ok) return { keepOnBoard: true, text: unavailable };
  if (!saved.added) return { kind: 'duplicate', text: text('Это семечко уже посажено.', 'This seed is already planted.') };
  if (stage === 'none') writeBucket({ stage: 'artifact_found' });
  progressChanged();
  return stage === 'none'
    ? { kind: 'spring_artifact', text: text('Светящееся семечко найдено! Загляни в ангар.', 'A glowing seed found! Visit the Garage.') }
    : { kind: 'spring_seed', text: text(`Семечко · ${regionTitle(pot.region)} · ${saved.count}/20`, `Seed · ${regionTitle(pot.region)} · ${saved.count}/20`) };
}

export function isSpringLootCollectible(loot, nowMs = raidNowMs()) {
  return isSpringEventWindow(nowMs) && getSpringPackStatus().state === 'ready'
    && loot?.year === SPRING_CYCLE_YEAR && ['seed', 'capsule'].includes(loot?.kind);
}
export function springBoardArtUrl(loot) {
  if (!isSpringLootCollectible(loot)) return '';
  if (loot.kind === 'capsule') return getSpringAssetUrl(loot.capsuleKind === 'pilot' ? 'capsule_pilot' : 'capsule_monster');
  const pot = potRecord(loot.id);
  return pot ? getSpringAssetUrl(`seed_${pot.region}`) : '';
}
export function springBoardLabel(loot, nowMs = raidNowMs()) {
  if (!loot || loot.year !== SPRING_CYCLE_YEAR) return '';
  if (!isSpringEventWindow(nowMs)) return text('Находка события закрыта', 'Event find closed');
  return loot.kind === 'capsule'
    ? text('Капсула икебаны', 'Ikebana capsule')
    : text('Светящееся семечко', 'Glowing seed');
}

// --- Capsule opening -------------------------------------------------------
// The capsule is picked up in battle; opening it reveals a random not-yet-found
// ikebana from the capsule kind's pool. «Забрать» records it — closing the
// modal early keeps the capsule pending for the garage button.
let capsuleRevealed = false;

function springEl(id) { return typeof document === 'undefined' ? null : document.getElementById(id); }

function renderSpringCapsule() {
  const title = springEl('spring-capsule-title');
  const body = springEl('spring-capsule-body');
  if (!title || !body) return;
  title.textContent = text('Капсула икебаны', 'Ikebana capsule');
  body.replaceChildren();
  const pending = pendingCapsuleFromBucket();
  if (!pending) {
    const note = document.createElement('p');
    note.textContent = text('Капсулы пока нет.', 'No capsule yet.');
    body.appendChild(note);
    return;
  }
  const entry = SPRING_IKEBANAS.find(item => item.id === pending.ikebanaId);
  if (!capsuleRevealed) {
    const art = document.createElement('img');
    art.className = 'spring-capsule-art';
    art.src = getSpringAssetUrl(pending.capsuleKind === 'pilot' ? 'capsule_pilot' : 'capsule_monster');
    art.alt = '';
    art.decoding = 'async';
    const line = document.createElement('p');
    line.className = 'spring-capsule-line';
    line.textContent = pending.capsuleKind === 'pilot'
      ? text('Найдена капсула пилота. Внутри — случайная икебана.', 'A pilot capsule found. Inside is a random ikebana.')
      : text('Монстр уронил капсулу. Внутри — случайная икебана.', 'A monster dropped a capsule. Inside is a random ikebana.');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'spring-primary-btn';
    open.textContent = text('Открыть капсулу', 'Open the capsule');
    open.addEventListener('click', () => { capsuleRevealed = true; renderSpringCapsule(); });
    body.append(art, line, open);
    return;
  }
  const view = document.createElement('article');
  view.className = 'spring-ikebana-view';
  const artBox = document.createElement('div');
  artBox.className = 'iv-art';
  const art = document.createElement('img');
  art.src = getSpringAssetUrl(entry.id);
  art.alt = isEn() ? entry.nameEn : entry.nameRu;
  art.decoding = 'async';
  artBox.appendChild(art);
  const name = document.createElement('strong');
  name.className = 'iv-name';
  name.textContent = isEn() ? `${entry.symbol} Ikebana “${entry.nameEn}”` : `${entry.symbol} Икебана «${entry.nameRu}»`;
  const from = document.createElement('p');
  from.className = 'iv-from';
  from.textContent = isEn() ? `${entry.authorEn} · ${entry.styleEn}` : `${entry.authorRu} · ${entry.styleRu}`;
  const copy = document.createElement('p');
  copy.className = 'iv-text';
  copy.textContent = isEn() ? entry.textEn : entry.textRu;
  const take = document.createElement('button');
  take.type = 'button';
  take.className = 'spring-primary-btn';
  take.textContent = text('Забрать', 'Take it');
  take.addEventListener('click', takeSpringCapsule);
  view.append(artBox, name, from, copy, take);
  body.appendChild(view);
}

export function openSpringCapsuleModal() {
  const modal = springEl('spring-capsule-modal');
  if (!modal || !pendingCapsuleFromBucket()) return;
  capsuleRevealed = false;
  renderSpringCapsule();
  modal.hidden = false;
}
function closeSpringCapsuleModal() {
  const modal = springEl('spring-capsule-modal');
  if (modal) modal.hidden = true;
}
function takeSpringCapsule() {
  const pending = pendingCapsuleFromBucket();
  if (!pending) { closeSpringCapsuleModal(); return; }
  const saved = recordSpringIkebana(profileStorage, { year: SPRING_CYCLE_YEAR, ikebanaId: pending.ikebanaId });
  writeBucket({ pendingCapsule: null });
  capsuleRevealed = false;
  closeSpringCapsuleModal();
  if (saved.ok) progressChanged();
}

// --- Story actions ---------------------------------------------------------
export function completeSpringIntro() {
  if (!isSpringEventWindow() || getSpringPackStatus().state !== 'ready') return false;
  if (springStoryStage() !== 'artifact_found') return false;
  const saved = writeBucket({ stage: 'surprise_pending' });
  if (saved.ok) progressChanged();
  return saved.ok;
}
export function activateSpringGarageDisplay() {
  if (!isSpringEventWindow()) return false;
  const { bucket } = readBucket();
  const patch = { stage: 'active' };
  if (!Number.isFinite(Number(bucket.startedAt))) patch.startedAt = raidNowMs();
  const saved = writeBucket(patch);
  if (saved.ok) progressChanged();
  return saved.ok;
}
export function completeSpringVoluntarily({ nowMs = raidNowMs() } = {}) {
  if (!enabled()) return false;
  const result = completeSpringEvent(profileStorage, { year: SPRING_CYCLE_YEAR, nowMs });
  if (result.ok && !result.alreadyCompleted) progressChanged();
  return result.ok;
}

// --- Trail rewards ---------------------------------------------------------
function springTrailMetricCurrent(reward, metrics) {
  return reward.metric === 'pots' ? metrics.floweringCount : metrics.ikebanaCount;
}
function questTrailIds(bucket) {
  const claimedDays = Array.isArray(bucket.claimedQuestDays) ? bucket.claimedQuestDays : [];
  return SPRING_QUESTS.filter(q => q.trailId && claimedDays.includes(q.day)).map(q => q.trailId);
}
export function getSpringTrailRewardProgress() {
  const metrics = springMetrics();
  const { bucket } = readBucket();
  const claimedTrails = new Set(Array.isArray(bucket.claimedTrails) ? bucket.claimedTrails : []);
  const questTrails = new Set(questTrailIds(bucket));
  const selectedTrailId = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  const cosmetics = readCosmeticsState();
  const unlocked = springTrailsUnlocked(metrics.planted, metrics.ikebanaIds).map(t => t.id);
  return SPRING_TRAIL_REWARDS.map(reward => {
    const current = springTrailMetricCurrent(reward, metrics);
    const metricReady = current >= reward.threshold && unlocked.includes(reward.id);
    const ready = metricReady || questTrails.has(reward.id) || claimedTrails.has(reward.id);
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
function grantSpringTrail(trailId) {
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
// The mockup claims a trail from its card («Забрать след»): the threshold is
// only the condition, the tap puts the trail into the wardrobe for good.
export function claimSpringTrailReward(id) {
  if (getSpringPackStatus().state !== 'ready') return false;
  const reward = getSpringTrailRewardProgress().find(item => item.id === id);
  if (!reward?.ready || reward.owned || !COSMETIC_TRAILS[id]) return false;
  if (!grantSpringTrail(id)) return false;
  progressChanged();
  return true;
}
export function isSpringTrailArchived(id) {
  if (!SPRING_TRAIL_REWARDS.some(reward => reward.id === id)) return false;
  if (springCalendar(SPRING_CYCLE_YEAR, raidNowMs()).period !== 'after_event') return false;
  const { bucket } = readBucket();
  const chosen = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  return id !== chosen;
}
function dropArchivedSpringTrail() {
  const worn = readCosmeticsState().equipped.trail;
  if (!worn || !isSpringTrailArchived(worn)) return;
  equipCosmetic('trail', '');
}
export function springSouvenirChoices() {
  return getSpringTrailRewardProgress().filter(reward => reward.ready);
}
export function chooseSpringTrailReward(id) {
  const afterGlobalEnd = springCalendar(SPRING_CYCLE_YEAR, raidNowMs()).period === 'after_event';
  if ((!isPlayerSpringComplete() && !afterGlobalEnd) || getSpringPackStatus().state !== 'ready') return false;
  const rewards = getSpringTrailRewardProgress();
  const reward = rewards.find(item => item.id === id);
  const availableTrailIds = rewards.filter(item => item.ready).map(item => item.id);
  if (!reward?.ready || !COSMETIC_TRAILS[id] || !availableTrailIds.length) return false;
  const saved = writeBucket({ selectedTrailId: id, trailSouvenirs: availableTrailIds });
  if (!saved.ok) return false;
  grantSpringTrail(id);
  progressChanged();
  return true;
}
export function springTrailSouvenirArchive({ nowMs = raidNowMs(), trailIds = [] } = {}) {
  if (!Number.isFinite(nowMs) || nowMs < springDates(SPRING_CYCLE_YEAR).eventEndsAt) return null;
  if (!Array.isArray(trailIds)) return [];
  const valid = new Set(SPRING_TRAIL_REWARDS.map(reward => reward.id));
  return [...new Set(trailIds.filter(id => valid.has(id)))];
}

// --- Grandpa's weekly quests ----------------------------------------------
function unlockedSpringDay(nowMs = raidNowMs()) {
  if (springStoryStage() !== 'active') return 0;
  const { bucket } = readBucket();
  const startedAt = Number(bucket.startedAt);
  if (!Number.isFinite(startedAt)) return 1;
  const elapsedDays = Math.floor(Math.max(0, nowMs - startedAt) / DAY_MS);
  return Math.max(1, Math.min(7, elapsedDays + 1));
}
function questCurrent(quest, metrics) {
  const raw = quest.metric === 'planted' ? metrics.plantedCount
    : quest.metric === 'regions' ? metrics.regionsPlanted
    : metrics.ikebanaCount;
  return Math.min(quest.target, raw);
}
export function getSpringQuestProgress(nowMs = raidNowMs()) {
  const metrics = springMetrics(nowMs);
  const { bucket } = readBucket();
  const claimedDays = new Set(Array.isArray(bucket.claimedQuestDays) ? bucket.claimedQuestDays : []);
  const unlockedDay = unlockedSpringDay(nowMs);
  return SPRING_QUESTS.map(quest => {
    const current = questCurrent(quest, metrics);
    const done = current >= quest.target;
    const locked = quest.day > unlockedDay;
    const claimed = claimedDays.has(quest.day) && !!quest.trailId;
    return { ...quest, current, done, locked, claimed,
      percent: Math.round(current / quest.target * 100) };
  });
}
export function claimSpringQuest(dayNum) {
  const quest = getSpringQuestProgress().find(item => item.day === dayNum);
  if (!quest?.done || quest.locked || !quest.trailId || quest.claimed) return false;
  const { bucket } = readBucket();
  const claimedDays = new Set(Array.isArray(bucket.claimedQuestDays) ? bucket.claimedQuestDays : []);
  claimedDays.add(quest.day);
  const saved = writeBucket({ claimedQuestDays: [...claimedDays] });
  if (!saved.ok) return false;
  grantSpringTrail(quest.trailId);
  progressChanged();
  return true;
}

// --- Event music -----------------------------------------------------------
let springMusicAudio = null;
let springMusicSrc = '';
let springMusicOn = false;

function springMusicEls() {
  if (typeof document === 'undefined') return {};
  return {
    row: document.getElementById('spring-garage-row'),
    button: document.getElementById('spring-music-btn'),
    art: document.getElementById('spring-music-art'),
  };
}
function updateSpringMusicState() {
  const { button } = springMusicEls();
  if (!button) return;
  button.classList.toggle('is-active', springMusicOn);
  button.setAttribute('aria-pressed', springMusicOn ? 'true' : 'false');
  button.setAttribute('aria-label', springMusicOn
    ? text('Выключить музыку поляны', 'Turn the clearing music off')
    : text('Включить музыку поляны', 'Turn the clearing music on'));
}
function stopSpringMusic() {
  if (springMusicAudio) {
    try { springMusicAudio.pause(); } catch (ignored) { /* playback is best-effort */ }
  }
  springMusicOn = false;
  updateSpringMusicState();
}
export function toggleSpringMusic() {
  const src = getSpringAssetUrl('music');
  if (!src || typeof Audio === 'undefined') return false;
  if (springMusicOn && springMusicAudio && !springMusicAudio.paused) {
    stopSpringMusic();
    return true;
  }
  if (!springMusicAudio || springMusicSrc !== src) {
    springMusicAudio = new Audio(src);
    springMusicAudio.loop = true;
    springMusicAudio.preload = 'none';
    springMusicAudio.volume = 0.6;
    springMusicSrc = src;
  }
  springMusicOn = true;
  updateSpringMusicState();
  try {
    const played = springMusicAudio.play();
    if (played && typeof played.catch === 'function') {
      played.catch(() => { springMusicOn = false; updateSpringMusicState(); });
    }
  } catch (ignored) {
    springMusicOn = false;
    updateSpringMusicState();
  }
  return true;
}
export function isSpringMusicPlaying() { return springMusicOn; }

// --- Dialog tabs -----------------------------------------------------------
const SPRING_TAB_IDS = ['showcase', 'flowers', 'quests', 'ikebana'];
let springTab = 'showcase';
let springSelectedPotIdx = 0;
let springIkebanaFilter = 'all';
let springIkebanaViewId = '';

function syncSpringTabs(visible) {
  const tabs = typeof document === 'undefined' ? null : document.getElementById('spring-tabs');
  if (!tabs) return;
  tabs.hidden = !visible;
  if (!visible) return;
  if (!SPRING_TAB_IDS.includes(springTab)) springTab = 'showcase';
  for (const btn of tabs.querySelectorAll('[data-spring-tab]')) {
    const active = btn.dataset.springTab === springTab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  }
}
export function setSpringDialogTab(tab) {
  if (!SPRING_TAB_IDS.includes(tab) || tab === springTab) return false;
  springTab = tab;
  refreshSpringUi();
  return true;
}
export function getSpringDialogTab() { return springTab; }

// --- Showcase scene --------------------------------------------------------
function buildSpringPot(host, pot) {
  const el = document.createElement('div');
  el.className = 'pot st-empty';
  el.dataset.region = pot.region;
  const cell = CABINET_CELLS[pot.shelf];
  const idx = pot.cabinet * 5 + pot.shelf;
  el.style.setProperty('--cx', `${cell.cx}%`);
  el.style.setProperty('--cy', `${cell.floor}%`);
  el.style.setProperty('--tip', `${FLOWER_TIP[idx]}%`);
  el.style.setProperty('--fw', `${FLOWER_WPCT[idx]}%`);
  el.style.setProperty('--tint-solid', REGION_META[pot.region].solid);
  el.style.setProperty('--ledy', `${LEDY_BT[pot.shelf]}%`);
  el.style.setProperty('--cab', String(pot.cabinet));
  el.style.setProperty('--shelf', String(pot.shelf));
  el.style.setProperty('--sway-dur', `${(4.3 + ((idx * 29) % 17) / 17 * 2.6).toFixed(2)}s`);
  el.style.setProperty('--sway-delay', `${(-((idx * 41) % 31) / 31 * 4.5).toFixed(2)}s`);
  el.style.setProperty('--halo-dur', `${(3.3 + ((idx * 31) % 13) / 13 * 2.0).toFixed(2)}s`);
  el.style.setProperty('--halo-delay', `${(-((idx * 43) % 23) / 23 * 3.2).toFixed(2)}s`);
  el.style.setProperty('--led-dur', `${(3.0 + ((idx * 37) % 11) / 11 * 1.7).toFixed(2)}s`);
  el.style.setProperty('--led-delay', `${(-((idx * 47) % 19) / 19 * 2.8).toFixed(2)}s`);
  const ledbeam = document.createElement('span'); ledbeam.className = 'ledbeam';
  const led = document.createElement('span'); led.className = 'led';
  const halo = document.createElement('span'); halo.className = 'halo';
  const flower = document.createElement('span'); flower.className = 'flower';
  const flowerImg = document.createElement('img'); flowerImg.className = 'flowerimg'; flowerImg.alt = '';
  flowerImg.decoding = 'async'; flowerImg.dataset.cur = '';
  flower.appendChild(flowerImg);
  const seedImg = document.createElement('img');
  seedImg.className = 'seedimg';
  seedImg.src = getSpringAssetUrl(`seed_${pot.region}`);
  seedImg.alt = ''; seedImg.decoding = 'async';
  const glow = document.createElement('span'); glow.className = 'glow';
  host.append(ledbeam, led, halo, flower, seedImg, glow);
  for (const kind of ['s1', 's2', 's3']) {
    const spark = document.createElement('span');
    spark.className = `spark ${kind}`;
    host.appendChild(spark);
  }
  return { root: el, flowerImg };
}

function buildSpringCabinet(variant) {
  const cabEl = document.createElement('div');
  cabEl.className = variant === 'garage' ? 'garage-cabinet' : 'cabinet';
  const sprite = document.createElement('img');
  sprite.className = variant === 'garage' ? 'cab-sprite' : 'cabinet-sprite';
  sprite.src = getSpringAssetUrl('cabinet');
  sprite.alt = ''; sprite.decoding = 'async';
  cabEl.appendChild(sprite);
  return cabEl;
}

function buildSpringScene(host, variant) {
  const refs = { potRefs: new Map() };
  if (typeof host.replaceChildren === 'function') host.replaceChildren();
  else host.textContent = '';
  if (variant === 'garage') {
    const bg = document.createElement('img');
    bg.className = 'spring-garage-bg';
    bg.src = getSpringAssetUrl('hangar');
    bg.alt = ''; bg.decoding = 'async';
    const cabinets = document.createElement('div');
    cabinets.className = 'spring-garage-cabinets';
    host.append(bg, cabinets);
    REGION_CABINETS.forEach((region, cabIdx) => {
      const cabEl = buildSpringCabinet('garage');
      cabEl.style.setProperty('--tint-solid', REGION_META[region].solid);
      for (const pot of SPRING_POTS.filter(item => item.cabinet === cabIdx)) {
        const ref = buildSpringPot(cabEl, pot);
        cabEl.appendChild(ref.root);
        refs.potRefs.set(pot.id, ref);
      }
      const front = document.createElement('img');
      front.className = 'pot-fronts';
      front.src = getSpringAssetUrl('pot_front');
      front.alt = ''; front.decoding = 'async';
      cabEl.appendChild(front);
      cabinets.appendChild(cabEl);
    });
    appendSpringDecor(host);
    return refs;
  }
  const zone = document.createElement('div');
  zone.className = 'row-zone';
  const bg = document.createElement('img');
  bg.className = 'scene-bg';
  bg.src = getSpringAssetUrl('hangar');
  bg.alt = text('Ангар: четыре открытые башни-полки с LED по регионам', 'Hangar: four open shelf towers with LEDs by region');
  bg.decoding = 'async';
  zone.appendChild(bg);
  REGION_CABINETS.forEach((region, cabIdx) => {
    const cabEl = buildSpringCabinet('window');
    const rect = CABINET_RECTS[cabIdx];
    cabEl.style.left = `${rect.left}%`;
    cabEl.style.top = `${rect.top}%`;
    cabEl.style.width = `${rect.width}%`;
    cabEl.style.aspectRatio = rect.aspect;
    cabEl.style.setProperty('--tint-solid', REGION_META[region].solid);
    for (const pot of SPRING_POTS.filter(item => item.cabinet === cabIdx)) {
      const ref = buildSpringPot(cabEl, pot);
      cabEl.appendChild(ref.root);
      refs.potRefs.set(pot.id, ref);
    }
    const front = document.createElement('img');
    front.className = 'pot-fronts';
    front.src = getSpringAssetUrl('pot_front');
    front.alt = ''; front.decoding = 'async';
    cabEl.appendChild(front);
    zone.appendChild(cabEl);
  });
  appendSpringDecor(zone);
  host.appendChild(zone);
  return refs;
}

function appendSpringDecor(host) {
  const sacks = document.createElement('img');
  sacks.className = 'decor-item d-sacks';
  sacks.src = getSpringAssetUrl('decor_sacks');
  sacks.alt = ''; sacks.decoding = 'async';
  const can = document.createElement('img');
  can.className = 'decor-item d-can';
  can.src = getSpringAssetUrl('decor_can');
  can.alt = ''; can.decoding = 'async';
  host.append(sacks, can);
}

function updateSpringScene(refs, planted, nowMs) {
  if (!refs) return;
  for (const pot of SPRING_POTS) {
    const ref = refs.potRefs.get(pot.id);
    if (!ref) continue;
    const stage = springStageForPot(planted[pot.id], nowMs).id;
    ref.root.className = `pot st-${stage}`;
    const want = stage === 'flower' ? getSpringAssetUrl(pot.id)
      : stage === 'sprout' ? getSpringAssetUrl(`sprout_${pot.region}`) : '';
    if (ref.flowerImg.dataset.cur !== want) {
      ref.flowerImg.dataset.cur = want;
      ref.flowerImg.src = want;
    }
  }
}

let garageSceneRefs = null;
export function applySpringGarageScene() {
  if (typeof document === 'undefined') return false;
  const host = document.getElementById('garage-spring-scene');
  const root = document.documentElement;
  if (!host) { root?.setAttribute('data-spring-scene', '0'); return false; }
  const nowMs = raidNowMs();
  const calendar = springCalendar(SPRING_CYCLE_YEAR, nowMs);
  const show = enabled() && springStoryStage() === 'active'
    && calendar.period !== 'after_event' && getSpringPackStatus().state === 'ready';
  if (!show) {
    host.hidden = true;
    if (garageSceneRefs && garageSceneRefs.host === host) garageSceneRefs = null;
    if (typeof host.replaceChildren === 'function') host.replaceChildren();
    else host.textContent = '';
    root?.setAttribute('data-spring-scene', '0');
    return false;
  }
  if (!garageSceneRefs || garageSceneRefs.host !== host) {
    garageSceneRefs = { host, ...buildSpringScene(host, 'garage') };
  }
  const metrics = springMetrics(nowMs);
  updateSpringScene(garageSceneRefs, metrics.planted, nowMs);
  host.hidden = false;
  root?.setAttribute('data-spring-scene', '1');
  return true;
}

// --- Showcase tab ----------------------------------------------------------
function dedBubbleLine(flowering) {
  if (flowering <= 0) return text(
    'Ну вот: шкафы почистили, пыль смахнули — прошлогодние витрины пригодились. Теперь главное — семена.',
    'There: cabinets cleaned, dust wiped — last year\'s cases came in handy. Now the main thing is seeds.');
  if (flowering <= 5) return text(
    'Первый росток пошёл. Вижу-вижу, не прячь — сажай по одному, по полке.',
    'The first sprout is up. I see it, I see it — don\'t hide it, plant them one by one, shelf by shelf.');
  if (flowering <= 10) return text(
    'Два шкафа уже зеленеют. Апчхи!.. Пыль, конечно, но красота того стоит.',
    'Two cabinets are already turning green. Achoo!.. Dusty, sure, but the beauty is worth it.');
  if (flowering <= 15) return text(
    'Половина поляны цветёт. Скоро ангар не узнать — икебаны монстров сами себя сложат.',
    'Half the clearing is in bloom. Soon you won\'t recognize the hangar — monster ikebanas will assemble themselves.');
  if (flowering < 20) return text(
    'Почти всё в цвету. Ещё чуть-чуть — и Дед разрешит гордиться вслух.',
    'Nearly everything is in bloom. Just a little more — and Grandpa will allow being proud out loud.');
  return text(
    'Ну вот: починили, украсили — теперь вся поляна готова к весеннему рейсу. И чихать от пыли я закончу. Наверное.',
    'There: fixed, decorated — now the whole clearing is ready for the spring raid. And I\'ll stop sneezing from the dust. Probably.');
}

function appendSpringTrailRewards(host) {
  const metrics = springMetrics();
  const section = document.createElement('section');
  section.className = 'spring-panel-showcase trail-section';
  const heading = document.createElement('h4');
  heading.textContent = text('Награды · следы пальца', 'Rewards · combat trails');
  const intro = document.createElement('p');
  intro.className = 'ts-intro';
  intro.textContent = text(
    'Три следа доступны с первого открытия вкладки; прогресс копится за цветущие горшочки поляны и собранные икебаны.',
    'All three trails are visible from the first visit; progress comes from flowering pots and found ikebanas.');
  const list = document.createElement('div');
  list.className = 'trail-grid';
  const complete = isPlayerSpringComplete()
    || springCalendar(SPRING_CYCLE_YEAR, raidNowMs()).period === 'after_event';
  for (const reward of getSpringTrailRewardProgress()) {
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
    const desc = document.createElement('div'); desc.className = 't-note';
    desc.textContent = text(reward.descRu, reward.descEn);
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
    main.append(title, desc, condition, bar);
    top.append(preview, main);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'q-btn';
    if (reward.owned) {
      button.disabled = true;
      button.textContent = text('✓ Получено', '✓ Claimed');
    } else if (reward.ready && !complete) {
      button.textContent = text('Забрать след', 'Claim trail');
      button.addEventListener('click', () => { claimSpringTrailReward(reward.id); });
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
  section.append(heading, intro, list);
  host.appendChild(section);
  armSpringTrailMotion(list);
  return metrics;
}

let trailMotionObserver = null;
function armSpringTrailMotion(list) {
  if (!list || typeof IntersectionObserver !== 'function') return;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  if ((nav.deviceMemory > 0 && nav.deviceMemory <= 2) || (nav.hardwareConcurrency > 0 && nav.hardwareConcurrency <= 2)) return;
  trailMotionObserver?.disconnect();
  trailMotionObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      entry.target.classList.toggle('is-motion-visible',
        entry.isIntersecting && document.visibilityState !== 'hidden');
    }
  }, { threshold: 0.2 });
  for (const card of [...(list.children || [])]) trailMotionObserver.observe(card);
}

function appendSpringFinishStep(host, { complete, nowMs }) {
  const calendar = springCalendar(SPRING_CYCLE_YEAR, nowMs);
  const section = document.createElement('section');
  section.className = 'finish-step';
  const hint = document.createElement('p');
  hint.className = 'finish-hint';
  if (complete) {
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'spring-primary-btn';
    pick.textContent = text('Облик · выбор сувенира', 'Appearance · souvenir pick');
    pick.addEventListener('click', () => { closeSpringEventModal(); openSpringSouvenirModal(); });
    section.appendChild(pick);
    host.appendChild(section);
    return;
  }
  if (calendar.canVoluntarilyComplete) {
    hint.textContent = text(
      'С 15 апреля — кнопка завершения; следы после — через «Облик», без срока.',
      'From 15 April there is a finish button; after that, trails via Appearance, with no deadline.');
    const finish = document.createElement('button');
    finish.type = 'button';
    finish.className = 'q-btn finish-btn';
    finish.textContent = text('Завершить событие', 'Complete event');
    finish.addEventListener('click', () => {
      if (!completeSpringVoluntarily({ nowMs: raidNowMs() })) return;
      closeSpringEventModal();
      openSpringFinalModal();
    });
    section.append(hint, finish);
    host.appendChild(section);
    return;
  }
  if (calendar.period === 'after_event') {
    hint.textContent = text('Наступил cutoff: событие завершается автоматически.', 'The cutoff has passed: the event ends automatically.');
    section.appendChild(hint);
    host.appendChild(section);
    return;
  }
  hint.textContent = text(
    'До 15 апреля сбор продолжается; затем появится кнопка завершения.',
    'Collection continues until 15 April; then the finish button appears.');
  section.appendChild(hint);
  host.appendChild(section);
}

function renderSpringShowcaseTab(host, { complete, nowMs }) {
  const metrics = springMetrics(nowMs);
  const viewer = document.createElement('div');
  viewer.className = 'spring-viewer';
  const refs = buildSpringScene(viewer, 'window');
  updateSpringScene(refs, metrics.planted, nowMs);
  const bubble = document.createElement('div');
  bubble.className = 'ded-bubble';
  bubble.setAttribute('role', 'status');
  bubble.setAttribute('aria-live', 'polite');
  const speaker = document.createElement('strong');
  speaker.textContent = text('Дед', 'The Old Man');
  const line = document.createElement('p');
  line.textContent = dedBubbleLine(metrics.floweringCount);
  bubble.append(speaker, line);
  viewer.appendChild(bubble);
  host.appendChild(viewer);

  const counter = document.createElement('p');
  counter.className = 'spring-count';
  counter.textContent = text(
    `Горшочки: ${metrics.plantedCount}/20 · Икебаны: ${metrics.ikebanaCount}/41`,
    `Pots: ${metrics.plantedCount}/20 · Ikebanas: ${metrics.ikebanaCount}/41`);
  host.appendChild(counter);

  if (complete) {
    const done = document.createElement('section');
    done.className = 'spring-complete-note';
    const title = document.createElement('strong');
    title.textContent = text('Событие завершено', 'Event complete');
    done.appendChild(title);
    for (const lineText of springCompleteLines()) {
      const paragraph = document.createElement('p');
      paragraph.textContent = lineText;
      done.appendChild(paragraph);
    }
    host.appendChild(done);
  }

  appendSpringTrailRewards(host);
  appendSpringFinishStep(host, { complete, nowMs });
}

function springCompleteLines() {
  return [
    text('Ты завершил событие. Уже выпавшую находку можно забрать до глобального срока.',
      'You completed the event. Existing board finds remain collectible until the global cutoff.'),
    text('Поляна осталась в ангаре — горшочки ещё цветут. Дед подозревает, что через год монстры снова принесут семена.',
      'The clearing stays in the hangar — the pots are still blooming. The Old Man suspects the monsters will bring seeds again next year.'),
    text('Открытые следы доступны для одноразового выбора через «Облик» — сейчас или позже, без срока. Выбранный след не надевается автоматически; остальные открытые следы остаются в архиве только для просмотра. Если открытых следов нет, окна выбора не будет.',
      'Unlocked trails are available for a one-time choice through Appearance, now or later, with no deadline. The selected trail is not equipped automatically; other unlocked trails remain view-only in the archive. If no trails were unlocked, no choice is offered.'),
  ];
}

// --- Flowers tab -----------------------------------------------------------
function potStage(pot, planted, nowMs) {
  return springStageForPot(planted[pot.id], nowMs).id;
}
function potStageArt(pot, stage) {
  if (stage === 'flower') return getSpringAssetUrl(pot.id);
  if (stage === 'sprout') return getSpringAssetUrl(`sprout_${pot.region}`);
  return getSpringAssetUrl(`seed_${pot.region}`);
}
function potDetailTitle(pot, stage) {
  if (stage === 'flower') return `${pot.glyph} ${potTitle(pot)}`;
  if (stage === 'seed') return text('Неизвестное зерно', 'Unknown seed');
  if (stage === 'sprout') return text('Неизвестный росток', 'Unknown sprout');
  return text('Ещё пусто', 'Still empty');
}

function renderSpringFlowersTab(host, { nowMs }) {
  const metrics = springMetrics(nowMs);
  const wrap = document.createElement('div');
  wrap.className = 'spring-panel-flowers potlist';
  let selected = SPRING_POTS[springSelectedPotIdx] || SPRING_POTS[0];
  REGION_CABINETS.forEach((region, cabIdx) => {
    const pots = SPRING_POTS.filter(pot => pot.cabinet === cabIdx);
    const flowering = pots.filter(pot => potStage(pot, metrics.planted, nowMs) === 'flower').length;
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
    count.textContent = `${flowering}/5`;
    head.append(name, count);
    const tiles = document.createElement('div');
    tiles.className = 'pr-tiles';
    for (const pot of pots) {
      const stage = potStage(pot, metrics.planted, nowMs);
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `pr-tile is-${stage}` + (pot.id === selected.id ? ' is-selected' : '');
      tile.dataset.potId = pot.id;
      tile.setAttribute('aria-label', potDetailTitle(pot, stage));
      tile.setAttribute('aria-pressed', pot.id === selected.id ? 'true' : 'false');
      const img = document.createElement('img');
      img.className = 'pr-img';
      img.src = potStageArt(pot, stage);
      img.alt = '';
      img.decoding = 'async';
      if (stage === 'empty') img.style.filter = 'grayscale(1)';
      tile.appendChild(img);
      tile.addEventListener('click', () => {
        springSelectedPotIdx = SPRING_POTS.indexOf(pot);
        refreshSpringUi();
        openSpringPotZoom(pot, stage);
      });
      tiles.appendChild(tile);
    }
    section.append(head, tiles);
    wrap.appendChild(section);
  });
  host.appendChild(wrap);

  const stage = potStage(selected, metrics.planted, nowMs);
  const detail = document.createElement('section');
  detail.className = 'pot-detail';
  const img = document.createElement('img');
  img.className = 'pd-img';
  img.src = potStageArt(selected, stage);
  img.alt = stage === 'flower' ? potTitle(selected) : '';
  img.decoding = 'async';
  if (stage === 'empty') img.style.filter = 'grayscale(1)';
  const body = document.createElement('div');
  const name = document.createElement('strong');
  name.className = 'pd-name';
  name.textContent = potDetailTitle(selected, stage);
  const meta = document.createElement('p');
  meta.className = 'pd-meta';
  const stageLabel = STAGE_LABELS[stage];
  meta.textContent = isEn()
    ? `${regionTitle(selected.region)} · shelf ${selected.shelf + 1} from bottom · ${stageLabel.en}`
    : `${regionTitle(selected.region)} · полка ${selected.shelf + 1} снизу · ${stageLabel.ru}`;
  body.append(name, meta);
  detail.append(img, body);
  host.appendChild(detail);
}

function openSpringPotZoom(pot, stage) {
  const zoom = springEl('spring-pot-zoom');
  const img = springEl('spring-pot-zoom-img');
  if (!zoom || !img) return;
  img.src = potStageArt(pot, stage);
  img.alt = stage === 'flower' ? potTitle(pot) : '';
  img.style.filter = stage === 'empty' ? 'grayscale(1)' : '';
  zoom.hidden = false;
}
function closeSpringPotZoom() {
  const zoom = springEl('spring-pot-zoom');
  if (zoom) zoom.hidden = true;
}

// --- Quests tab ------------------------------------------------------------
function renderSpringQuestsTab(host, {}) {
  const metrics = springMetrics();
  const wrap = document.createElement('div');
  wrap.className = 'spring-panel-quests quest-list';
  for (const quest of getSpringQuestProgress()) {
    const card = document.createElement('article');
    card.className = 'quest-card'
      + (quest.claimed ? ' is-claimed' : quest.done && !quest.locked ? ' is-ready' : quest.locked ? ' is-locked' : '');
    const top = document.createElement('div');
    top.className = 'q-top';
    const day = document.createElement('span');
    day.className = 'q-day';
    day.textContent = text(`День ${quest.day}`, `Day ${quest.day}`);
    const title = document.createElement('strong');
    title.className = 'q-title';
    title.textContent = text(quest.titleRu, quest.titleEn);
    const prog = document.createElement('span');
    prog.className = 'q-prog';
    prog.textContent = `${quest.current}/${quest.target}`;
    top.append(day, title, prog);
    const desc = document.createElement('p');
    desc.className = 'q-desc';
    desc.textContent = text(quest.descRu, quest.descEn);
    const bar = document.createElement('div');
    bar.className = 'q-bar';
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(quest.target));
    bar.setAttribute('aria-valuenow', String(quest.current));
    const fill = document.createElement('span');
    fill.style.width = `${quest.percent}%`;
    bar.appendChild(fill);
    const foot = document.createElement('div');
    foot.className = 'q-foot';
    const reward = document.createElement('span');
    reward.className = 'q-reward';
    if (quest.trailId) {
      const trail = SPRING_TRAIL_REWARDS.find(item => item.id === quest.trailId);
      const symbol = SPRING_TRAILS.find(item => item.id === quest.trailId)?.symbol || '';
      reward.textContent = text(
        `След · ${symbol} ${trail.titleRu}`, `Trail · ${symbol} ${trail.titleEn}`);
    }
    const action = document.createElement('span');
    action.className = 'q-action';
    if (quest.claimed) {
      action.textContent = text('Получено ✓', 'Claimed ✓');
    } else if (quest.locked) {
      action.textContent = text('🔒 откроется по дням ивента', '🔒 unlocks by event days');
    } else if (quest.done && quest.trailId) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'q-btn';
      button.textContent = text('Забрать награду', 'Claim reward');
      button.addEventListener('click', () => { claimSpringQuest(quest.day); });
      action.appendChild(button);
    } else if (quest.done) {
      action.textContent = text('Готово ✓', 'Done ✓');
    }
    foot.append(reward, action);
    card.append(top, desc, bar, foot);
    wrap.appendChild(card);
  }
  host.appendChild(wrap);
}

// --- Ikebanas tab ----------------------------------------------------------
function ikebanaTitle(entry) {
  return isEn() ? `${entry.symbol} Ikebana “${entry.nameEn}”` : `${entry.symbol} Икебана «${entry.nameRu}»`;
}
function ikebanaFrom(entry) {
  return isEn() ? `${entry.authorEn} · ${entry.styleEn}` : `${entry.authorRu} · ${entry.styleRu}`;
}
function ikebanaAuthor(entry) { return isEn() ? entry.authorEn : entry.authorRu; }

function renderSpringIkebanaTab(host, {}) {
  const metrics = springMetrics();
  const wrap = document.createElement('section');
  wrap.className = 'spring-panel-ikebana';
  const counter = document.createElement('p');
  counter.className = 'spring-count';
  counter.textContent = text(`Икебаны: ${metrics.ikebanaCount}/41`, `Ikebanas: ${metrics.ikebanaCount}/41`);
  wrap.appendChild(counter);
  if (!metrics.ikebanaCount) {
    const empty = document.createElement('p');
    empty.className = 'spring-ikebana-empty';
    empty.textContent = text(
      'Дед: «Капсул с икебанами пока не попадалось. Ищи капсулы в боях — что внутри, узнаешь, только когда откроешь».',
      'Grandpa: "No ikebana capsules have turned up yet. Look for capsules in battles — you\'ll only know what\'s inside once you open one."');
    wrap.appendChild(empty);
    host.appendChild(wrap);
    return;
  }
  const found = SPRING_IKEBANAS.filter(entry => metrics.ikebanaIds.includes(entry.id));
  const viewEntry = found.find(entry => entry.id === springIkebanaViewId);
  if (viewEntry) {
    wrap.appendChild(renderSpringIkebanaView(viewEntry, found));
    host.appendChild(wrap);
    return;
  }
  const heading = document.createElement('strong');
  heading.className = 'ikebana-heading';
  heading.textContent = text('Икебаны авторов', 'Authors\' ikebanas');
  wrap.appendChild(heading);
  const chips = document.createElement('div');
  chips.className = 'ikebana-filters';
  const pilotCount = SPRING_IKEBANAS.filter(entry => entry.kind === 'pilot').length;
  const monsterCount = SPRING_IKEBANAS.length - pilotCount;
  for (const [value, ru, en] of [
    ['all', `🌿 Все · ${SPRING_IKEBANAS.length}`, `🌿 All · ${SPRING_IKEBANAS.length}`],
    ['pilot', `🧑‍✈️ Пилоты · ${pilotCount}`, `🧑‍✈️ Pilots · ${pilotCount}`],
    ['monster', `👹 Особые враги · ${monsterCount}`, `👹 Special enemies · ${monsterCount}`],
  ]) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'ikebana-chip' + (springIkebanaFilter === value ? ' is-active' : '');
    chip.dataset.filter = value;
    chip.setAttribute('aria-pressed', springIkebanaFilter === value ? 'true' : 'false');
    chip.textContent = text(ru, en);
    chip.addEventListener('click', () => {
      if (springIkebanaFilter === value) return;
      springIkebanaFilter = value;
      refreshSpringUi();
    });
    chips.appendChild(chip);
  }
  wrap.appendChild(chips);
  const grid = document.createElement('div');
  grid.className = 'bouquets';
  for (const kind of ['pilot', 'monster']) {
    if (springIkebanaFilter !== 'all' && springIkebanaFilter !== kind) continue;
    const kindFound = found.filter(entry => entry.kind === kind);
    if (!kindFound.length) continue;
    const head = document.createElement('div');
    head.className = 'bouquet-head';
    head.textContent = kind === 'pilot'
      ? text('🧑‍✈️ Пилоты — заразились икебаной', '🧑‍✈️ Pilots — caught the ikebana virus')
      : text('👹 Особые враги — вирус добрался и до них', '👹 Special enemies — the virus reached them too');
    grid.appendChild(head);
    for (const entry of kindFound) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bouquet picker-card' + (kind === 'monster' ? ' monster' : '');
      card.dataset.ikebanaId = entry.id;
      card.setAttribute('aria-label', `${ikebanaAuthor(entry)} — ${isEn() ? entry.nameEn : entry.nameRu}`);
      const artBox = document.createElement('span');
      artBox.className = 'b-img';
      const art = document.createElement('img');
      art.src = getSpringAssetUrl(entry.id);
      art.alt = '';
      art.decoding = 'async';
      artBox.appendChild(art);
      const author = document.createElement('span');
      author.className = 'b-author';
      author.textContent = ikebanaAuthor(entry);
      const kindLine = document.createElement('span');
      kindLine.className = 'b-kind';
      kindLine.textContent = text('1 икебана', '1 ikebana');
      card.append(artBox, author, kindLine);
      card.addEventListener('click', () => {
        springIkebanaViewId = entry.id;
        refreshSpringUi();
      });
      grid.appendChild(card);
    }
  }
  wrap.appendChild(grid);
  host.appendChild(wrap);
}

function renderSpringIkebanaView(entry, found) {
  const section = document.createElement('section');
  section.className = 'spring-ikebana-view-wrap';
  const nav = document.createElement('div');
  nav.className = 'iv-nav';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'q-btn';
  back.textContent = text('‹ Все авторы', '‹ All authors');
  back.addEventListener('click', () => { springIkebanaViewId = ''; refreshSpringUi(); });
  const previous = document.createElement('button');
  previous.type = 'button';
  previous.className = 'q-btn';
  previous.textContent = '‹';
  previous.setAttribute('aria-label', text('Предыдущая икебана', 'Previous ikebana'));
  const position = document.createElement('span');
  position.className = 'iv-counter';
  position.setAttribute('aria-live', 'polite');
  const index = found.findIndex(item => item.id === entry.id);
  position.textContent = `${index + 1} / ${found.length}`;
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'q-btn';
  next.textContent = '›';
  next.setAttribute('aria-label', text('Следующая икебана', 'Next ikebana'));
  const step = delta => {
    const target = found[(index + delta + found.length) % found.length];
    springIkebanaViewId = target.id;
    refreshSpringUi();
  };
  previous.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  nav.append(back, previous, position, next);
  const view = document.createElement('article');
  view.className = 'spring-ikebana-view';
  const artBox = document.createElement('div');
  artBox.className = 'iv-art';
  const art = document.createElement('img');
  art.src = getSpringAssetUrl(entry.id);
  art.alt = isEn() ? entry.nameEn : entry.nameRu;
  art.decoding = 'async';
  artBox.appendChild(art);
  const name = document.createElement('strong');
  name.className = 'iv-name';
  name.textContent = ikebanaTitle(entry);
  const from = document.createElement('p');
  from.className = 'iv-from';
  from.textContent = ikebanaFrom(entry);
  const copy = document.createElement('p');
  copy.className = 'iv-text';
  copy.textContent = isEn() ? entry.textEn : entry.textRu;
  view.append(artBox, name, from, copy);
  section.append(nav, view);
  return section;
}

// --- Finale & souvenir ------------------------------------------------------
function renderSpringFinal() {
  const title = springEl('spring-final-title');
  const body = springEl('spring-final-body');
  if (!title || !body) return;
  title.textContent = text('Финал события', 'Event finale');
  body.replaceChildren();
  const head = document.createElement('div');
  head.className = 'spring-final-head';
  const portrait = document.createElement('img');
  portrait.alt = ''; portrait.draggable = false; portrait.decoding = 'async';
  const src = pilotArtPath('mercenary');
  if (src) portrait.src = src; else portrait.hidden = true;
  const speaker = document.createElement('strong');
  speaker.textContent = text('Дед · Старший механик', 'The Old Man · Senior Mechanic');
  head.append(portrait, speaker);
  body.appendChild(head);
  for (const line of [
    text('Вот и всё: поляну мы укрыли цветами, а икебаны сами себя сложили — икебанный вирус поработал за нас. Дед подозревает, что через год монстры снова принесут семена.',
      'That\'s it: we covered the clearing with flowers, and the ikebanas assembled themselves — the ikebana virus did our work. The Old Man suspects the monsters will bring seeds again next year.'),
    springCompleteLines()[2],
  ]) {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    body.appendChild(paragraph);
  }
  const choose = document.createElement('button');
  choose.type = 'button';
  choose.className = 'spring-primary-btn';
  choose.textContent = text('Выбрать след через «Облик»', 'Pick a trail through Appearance');
  const eligible = springSouvenirChoices();
  const settled = getSpringTrailRewardProgress().some(reward => reward.selected);
  choose.hidden = !eligible.length && !settled;
  choose.addEventListener('click', () => { closeSpringModal('spring-final-modal'); openSpringSouvenirModal(); });
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'spring-secondary-btn';
  done.textContent = text('Закрыть', 'Close');
  done.addEventListener('click', () => closeSpringModal('spring-final-modal'));
  body.append(choose, done);
}
export function openSpringFinalModal() {
  const modal = springEl('spring-final-modal');
  if (!modal) return;
  renderSpringFinal();
  modal.hidden = false;
}

function renderSpringSouvenir() {
  const title = springEl('spring-souvenir-title');
  const body = springEl('spring-souvenir-body');
  if (!title || !body) return;
  title.textContent = text('Облик · сувенир события', 'Appearance · event souvenir');
  body.replaceChildren();
  const hint = document.createElement('p');
  hint.className = 'spring-souvenir-hint';
  const options = document.createElement('div');
  options.className = 'spring-souvenir-options';
  const eligible = springSouvenirChoices();
  const selected = getSpringTrailRewardProgress().find(reward => reward.selected);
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
      item.addEventListener('click', () => { chooseSpringTrailReward(reward.id); renderSpringSouvenir(); });
      options.appendChild(item);
    }
  }
  const done = document.createElement('button');
  done.type = 'button'; done.className = 'spring-secondary-btn';
  done.textContent = text('Закрыть', 'Close');
  done.addEventListener('click', () => closeSpringModal('spring-souvenir-modal'));
  body.append(hint, options, done);
}
export function openSpringSouvenirModal() {
  const modal = springEl('spring-souvenir-modal');
  if (!modal) return;
  renderSpringSouvenir();
  modal.hidden = false;
}
export function closeSpringModal(id) {
  const modal = springEl(id);
  if (modal) modal.hidden = true;
}

// --- Surprise modal ---------------------------------------------------------
const SURPRISE_LINES_RU = [
  '— Апчхи! Ну как тебе, командир?! Ворчал-ворчал, чихал-чихал — а прошлогодние шкафы уже чистые стоят, и первый горшочек мы с пилотами посадили. Тащи новые семена из Кузни, Разлома, Леса и Храма — за месяц поляну цветами укроем, а икебаны сами себя сложат. Вирус же!',
];
const SURPRISE_LINES_EN = [
  '— Achoo! Well, Commander?! Grumbling, sneezing — and yet last year\'s cabinets are already clean and standing, and the pilots and I planted the first pot. Bring new seeds from the Forge, the Rift, the Forest and the Temple — in a month we\'ll cover the clearing with flowers, and the ikebanas will assemble themselves. It\'s a virus, after all!',
];
function renderSpringSurprise() {
  const title = springEl('spring-surprise-title');
  const body = springEl('spring-surprise-body');
  if (!title || !body) return;
  title.textContent = text('🦠 Сюрприз в ангаре!', '🦠 A Surprise in the Hangar!');
  body.replaceChildren();
  const head = document.createElement('div');
  head.className = 'spring-final-head';
  const portrait = document.createElement('img');
  portrait.alt = ''; portrait.draggable = false; portrait.decoding = 'async';
  const src = pilotArtPath('mercenary');
  if (src) portrait.src = src; else portrait.hidden = true;
  const speaker = document.createElement('strong');
  speaker.textContent = text('Дед · Старший механик', 'The Old Man · Senior Mechanic');
  head.append(portrait, speaker);
  body.appendChild(head);
  for (const line of (isEn() ? SURPRISE_LINES_EN : SURPRISE_LINES_RU)) {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    body.appendChild(paragraph);
  }
  const view = document.createElement('button');
  view.type = 'button';
  view.className = 'spring-primary-btn';
  view.textContent = text('Посмотреть витрину!', 'View the showcase!');
  view.addEventListener('click', () => {
    closeSpringModal('spring-surprise-modal');
    openSpringEventModal();
  });
  body.appendChild(view);
}
export function openSpringSurpriseModal() {
  const modal = springEl('spring-surprise-modal');
  if (!modal) return;
  renderSpringSurprise();
  modal.hidden = false;
}

// --- Window open/close ------------------------------------------------------
export function openSpringEventModal() {
  if (typeof document === 'undefined') return;
  const nowMs = raidNowMs();
  if (!springGarageVisibility(nowMs).visible) return;
  const modal = document.getElementById('spring-modal');
  if (!modal) return;
  modal.hidden = false;
  refreshSpringUi();
}
export function closeSpringEventModal() {
  if (typeof document === 'undefined') return;
  const modal = document.getElementById('spring-modal');
  if (modal) modal.hidden = true;
}

function springGarageButtonEls() {
  if (typeof document === 'undefined') return {};
  return {
    button: document.getElementById('spring-garage-button'),
    label: document.getElementById('spring-garage-label'),
    progress: document.getElementById('spring-garage-progress'),
    pending: document.getElementById('spring-garage-pending'),
  };
}

// Ёлка visibility rule: the spring event is completely silent in the garage
// until the player finds the first seed. `visible` gates every garage surface;
// `pending` is the non-interactive «Дед готовит сюрприз» line shown between
// the intro dialogue and the display activation.
function springGarageVisibility(nowMs) {
  const calendar = springCalendar(SPRING_CYCLE_YEAR, nowMs);
  const afterEvent = calendar.period === 'after_event';
  const quietWindow = !enabled() || calendar.period === 'before_download' || calendar.period === 'download_only';
  const stage = springStoryStage();
  const foundStage = stage !== 'none';
  const visible = foundStage && (afterEvent || !quietWindow);
  const pending = visible && !afterEvent && stage === 'surprise_pending';
  return { calendar, afterEvent, quietWindow, stage, visible, pending };
}

// --- Intro dialogs ----------------------------------------------------------
const INTRO_LINES_RU = [
  '— Апчхи!.. Хм? А ну-ка дай поближе… светится, внутри что-то… растёт?',
  '(Дед чихает в кулак — пыль с прошлогодних витрин, потом звонко хлопает себя по лбу)',
  '— Тьфу ты, старый пень! Опять! В прошлом году было ровно так же: тащили монстры семена да букеты, потом и пилоты заразились букеты делать… Теперь вот икебанный вирус — каждый свою икебану лепит из чего попало!',
  '— Ладно. Хорошо хоть витрины с горшками с прошлого года остались — вот и пригодились, только пыль смахнуть. Оставь семечко мне: при следующем заходе в Гараж устрою сюрприз и подниму пилотов по тревоге. А ты пока тащи семена с боёв в четырёх локациях — посадим всем ангаром.',
];
const INTRO_LINES_EN = [
  '— Achoo!.. Hmm? Let me take a closer look… it glows, and something inside is… growing?',
  '(The Old Man sneezes into his fist — dust from last year\'s cases — then slaps his forehead)',
  '— You old stump! Again! Last year it was exactly the same: monsters dragged in seeds and bouquets, then even the pilots caught the bouquet-making fever… Now it\'s the ikebana virus — everyone is assembling their own ikebana out of whatever\'s at hand!',
  '— Fine. Good thing last year\'s pot cases are still here — handy now, just wipe the dust. Leave the seed with me: next time you\'re in the Garage I\'ll arrange a surprise and raise the pilots. Meanwhile, haul seeds from battles in the four locations — we\'ll plant them hangar-wide.',
];

function renderSpringIntroDialog(host) {
  const title = document.createElement('strong');
  title.textContent = text('Странный артефакт', 'A Strange Artifact');
  host.appendChild(title);
  const speaker = document.createElement('p');
  speaker.className = 'spring-dialog-speaker';
  speaker.textContent = text('Дед · Старший механик', 'The Old Man · Senior Mechanic');
  host.appendChild(speaker);
  for (const line of (isEn() ? INTRO_LINES_EN : INTRO_LINES_RU)) {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    host.appendChild(paragraph);
  }
  const talk = document.createElement('button');
  talk.type = 'button';
  talk.className = 'spring-primary-btn';
  talk.textContent = text('Договорились, Дед!', 'Deal, Grandpa!');
  talk.addEventListener('click', () => { completeSpringIntro(); });
  host.appendChild(talk);
}

function renderSpringSurprisePendingDialog(host) {
  const title = document.createElement('strong');
  title.textContent = text('🦠 Сюрприз в ангаре!', '🦠 A Surprise in the Hangar!');
  host.appendChild(title);
  for (const line of (isEn() ? SURPRISE_LINES_EN : SURPRISE_LINES_RU)) {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    host.appendChild(paragraph);
  }
  const activate = document.createElement('button');
  activate.type = 'button';
  activate.className = 'spring-primary-btn';
  activate.textContent = text('Посмотреть витрину', 'View the showcase');
  activate.addEventListener('click', () => { activateSpringGarageDisplay(); });
  host.appendChild(activate);
}

// --- UI refresh --------------------------------------------------------------
export function refreshSpringUi() {
  try { applySpringGarageScene(); } catch (ignored) { /* presentational only */ }
  const host = typeof document === 'undefined' ? null : document.getElementById('garage-spring-banner');
  if (!host) return;
  try { dropArchivedSpringTrail(); } catch (ignored) { /* cosmetic cleanup is best-effort */ }
  host.replaceChildren();
  syncSpringTabs(false);
  const nowMs = raidNowMs();
  const { calendar, afterEvent, quietWindow, stage, visible, pending } = springGarageVisibility(nowMs);
  const { button, label, progress, pending: pendingEl } = springGarageButtonEls();
  if (pendingEl) pendingEl.hidden = !pending;
  const artifactStage = stage === 'artifact_found';
  const pendingCapsule = pendingCapsuleFromBucket();
  const { row: springGarageRow, button: springMusicBtn, art: springMusicArt } = springMusicEls();
  if (button) {
    button.hidden = !visible || pending;
    if (springGarageRow) springGarageRow.hidden = button.hidden;
    if (label) {
      label.textContent = pendingCapsule
        ? text('Открыть капсулу', 'Open the capsule')
        : artifactStage
          ? text('Поговорить с Дедом о находке', 'Talk to Grandpa about the find')
          : text('Вирус икебаны', 'Ikebana Virus');
    }
    button.setAttribute('aria-label', pendingCapsule
      ? text('Открыть капсулу икебаны', 'Open the ikebana capsule')
      : artifactStage
        ? text('Поговорить с Дедом о находке', 'Talk to Grandpa about the find')
        : afterEvent
          ? text('Открыть архив весеннего события', 'Open the spring event archive')
          : text('Открыть событие «Вирус икебаны»', 'Open the Ikebana Virus event'));
  }
  const musicReady = !afterEvent && stage === 'active'
    && getSpringPackStatus().state === 'ready';
  if (springMusicBtn) {
    springMusicBtn.hidden = !musicReady;
    if (musicReady && springMusicArt) {
      const artUrl = getSpringAssetUrl('capsule_monster');
      if (artUrl && springMusicArt.src !== artUrl) springMusicArt.src = artUrl;
    }
    if (!musicReady && springMusicOn) stopSpringMusic();
    updateSpringMusicState();
  }
  if (afterEvent) {
    if (springMusicBtn) springMusicBtn.hidden = true;
    if (!visible) { if (progress) progress.textContent = ''; return; }
    if (progress) progress.textContent = text('Архив', 'Archive');
    const addArchiveText = (value, tag = 'p') => {
      const node = document.createElement(tag); node.textContent = value; host.appendChild(node); return node;
    };
    addArchiveText(text('Архив весеннего события', 'Spring event archive'), 'strong');
    const { bucket } = readBucket();
    const trails = springTrailSouvenirArchive({ nowMs, trailIds: bucket.trailSouvenirs });
    const selectedTrailId = bucket.selectedTrailId;
    if (bucket.completedAt) {
      addArchiveText(springCompleteLines()[1]);
      addArchiveText(springCompleteLines()[2]);
    }
    const souvenir = document.createElement('button');
    souvenir.type = 'button'; souvenir.className = 'spring-primary-btn';
    souvenir.textContent = text('Облик · выбор сувенира', 'Appearance · souvenir pick');
    souvenir.addEventListener('click', () => { closeSpringEventModal(); openSpringSouvenirModal(); });
    host.appendChild(souvenir);
    if (trails?.length) {
      const titles = trails.map(id => {
        const reward = SPRING_TRAIL_REWARDS.find(item => item.id === id);
        const trailLabel = reward ? text(reward.titleRu, reward.titleEn) : id;
        return id === selectedTrailId ? `${trailLabel} · ${text('выбрано', 'selected')}` : trailLabel;
      });
      addArchiveText(titles.join(' · '));
    } else addArchiveText(text('Следов-сувениров пока нет.', 'No trail souvenirs recorded.'));
    return;
  }
  if (quietWindow || !visible) { if (progress) progress.textContent = ''; return; }
  const addText = (value, tag = 'p') => {
    const node = document.createElement(tag);
    node.textContent = value;
    host.appendChild(node);
    return node;
  };
  const status = getSpringPackStatus();
  const metrics = springMetrics(nowMs);
  if (progress) {
    if (artifactStage) {
      progress.textContent = '';
    } else if (pendingCapsule) {
      progress.textContent = text('Капсула икебаны ждёт', 'An ikebana capsule is waiting');
    } else if (status.state !== 'ready') {
      progress.textContent = status.state === 'loading' ? text('Загрузка…', 'Loading…') : text('Недоступно', 'Unavailable');
    } else {
      progress.textContent = text(
        `Горшочки: ${metrics.plantedCount}/20 · Икебаны: ${metrics.ikebanaCount}/41`,
        `Pots: ${metrics.plantedCount}/20 · Ikebanas: ${metrics.ikebanaCount}/41`);
    }
  }
  if (status.state !== 'ready') {
    addText(status.state === 'loading' ? text('Загружаются ресурсы события…', 'Loading event content…')
      : text('Содержимое события пока недоступно.', 'Event content is currently unavailable.'));
    const load = document.createElement('button');
    load.type = 'button'; load.textContent = text('Повторить загрузку', 'Retry download');
    load.addEventListener('click', () => { void ensureSpringPack().then(() => refreshSpringUi()); });
    host.appendChild(load);
    return;
  }
  if (!metrics.result.ok) { addText(text('Не удалось прочитать прогресс профиля.', 'Could not read profile progress.')); return; }
  if (stage === 'none') {
    addText(text('Ищи светящееся семечко в обычном рейде.', 'Look for a glowing seed in a normal raid.'));
    return;
  }
  if (stage === 'artifact_found') {
    renderSpringIntroDialog(host);
    return;
  }
  if (stage === 'surprise_pending') {
    renderSpringSurprisePendingDialog(host);
    return;
  }
  const complete = isPlayerSpringComplete();
  syncSpringTabs(true);
  if (springTab === 'flowers') renderSpringFlowersTab(host, { nowMs });
  else if (springTab === 'quests') renderSpringQuestsTab(host, {});
  else if (springTab === 'ikebana') renderSpringIkebanaTab(host, {});
  else renderSpringShowcaseTab(host, { complete, nowMs });
}

export function onSpringGarageEntered() {
  if (!isSpringEventWindow()) return false;
  if (springStoryStage() !== 'surprise_pending') { refreshSpringUi(); return false; }
  const activated = activateSpringGarageDisplay();
  const { bucket } = readBucket();
  if (activated && !bucket.surpriseSeen) {
    writeBucket({ surpriseSeen: true });
    openSpringSurpriseModal();
  }
  refreshSpringUi();
  return activated;
}

function scheduleSpringBoundaries() {
  if (UI_TIMER) clearTimeout(UI_TIMER);
  const nowMs = raidNowMs(), dates = springDates(SPRING_CYCLE_YEAR);
  const next = [dates.downloadAt, dates.eventAt, dates.voluntaryCompletionAt, dates.eventEndsAt]
    .find(boundary => boundary > nowMs);
  if (!next) { UI_TIMER = 0; return; }
  const delay = Math.min(0x7fffffff, Math.max(1000, next - nowMs + 50));
  UI_TIMER = setTimeout(() => {
    UI_TIMER = 0;
    const current = raidNowMs();
    if (current >= next) {
      refreshSpringUi();
      hooks.onCalendarChanged?.();
    }
    scheduleSpringBoundaries();
  }, delay);
}

export function initSpringEvent() {
  if (typeof document !== 'undefined') {
    const garageButton = document.getElementById('spring-garage-button');
    if (garageButton && !garageButton.dataset.bound) {
      garageButton.dataset.bound = '1';
      garageButton.addEventListener('click', () => {
        if (pendingCapsuleFromBucket()) openSpringCapsuleModal();
        else openSpringEventModal();
      });
    }
    for (const [closeId, modalId] of [['spring-final-close', 'spring-final-modal'],
      ['spring-souvenir-close', 'spring-souvenir-modal'],
      ['spring-capsule-close', 'spring-capsule-modal'],
      ['spring-surprise-close', 'spring-surprise-modal']]) {
      const closeBtn = document.getElementById(closeId);
      const dialog = document.getElementById(modalId);
      if (!closeBtn || !dialog || closeBtn.dataset.bound) continue;
      closeBtn.dataset.bound = '1';
      closeBtn.addEventListener('click', () => closeSpringModal(modalId));
      dialog.addEventListener('click', event => { if (event.target === dialog) closeSpringModal(modalId); });
    }
    const modal = document.getElementById('spring-modal');
    if (modal && !modal.dataset.bound) {
      modal.dataset.bound = '1';
      document.getElementById('spring-close')?.addEventListener('click', () => closeSpringEventModal());
      modal.addEventListener('click', event => { if (event.target === modal) closeSpringEventModal(); });
      const musicButton = document.getElementById('spring-music-btn');
      if (musicButton && !musicButton.dataset.bound) {
        musicButton.dataset.bound = '1';
        musicButton.addEventListener('click', () => { toggleSpringMusic(); });
      }
      const tabs = document.getElementById('spring-tabs');
      if (tabs && !tabs.dataset.bound) {
        tabs.dataset.bound = '1';
        tabs.addEventListener('click', event => {
          const btn = event.target?.closest?.('[data-spring-tab]');
          if (!btn) return;
          setSpringDialogTab(btn.dataset.springTab);
        });
      }
      document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        const zoom = springEl('spring-pot-zoom');
        if (zoom && !zoom.hidden) { closeSpringPotZoom(); return; }
        if (!modal.hidden) { closeSpringEventModal(); return; }
        for (const id of ['spring-capsule-modal', 'spring-souvenir-modal', 'spring-final-modal', 'spring-surprise-modal']) {
          const open = springEl(id);
          if (open && !open.hidden) { closeSpringModal(id); return; }
        }
      });
    }
    const zoom = document.getElementById('spring-pot-zoom');
    if (zoom && !zoom.dataset.bound) {
      zoom.dataset.bound = '1';
      zoom.addEventListener('click', closeSpringPotZoom);
    }
  }
  if (typeof window !== 'undefined' && enabled()) {
    initSpringPackLoader();
    window.addEventListener('raid:spring-pack-status', () => { refreshSpringUi(); hooks.onCalendarChanged?.(); });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('raid:profile-switched', refreshSpringUi);
    if (typeof window !== 'undefined') window.addEventListener('storage', event => {
      if (event.key === null || event.key === profileStorage.key(PROGRESS_KEY)) refreshSpringUi();
    });
  }
  refreshSpringUi();
  scheduleSpringBoundaries();
}

// Post-event projection deliberately exposes trail souvenirs only; pots,
// ikebanas, scene assets and event progress are never copied into an archive.
// --- Debug seeding (debug builds only) -------------------------------------
// The developer panel sets an exact flowering-pot count. The foundation
// writes the pots; this wrapper keeps the story stage coherent (a seeded
// collection is an active display) and refreshes the window.
export function applyDevSpringProgress({ pots = 0 } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  const result = applyDevSpringProgressToStorage(profileStorage, { pots });
  if (!result.ok) return result;
  const want = result.pots;
  const { bucket } = readBucket();
  const patch = {
    stage: want > 0 ? 'active' : 'none',
    pendingCapsule: null,
  };
  if (!Number.isFinite(Number(bucket.startedAt)) && want > 0) patch.startedAt = raidNowMs();
  if (want === 0) patch.startedAt = 0;
  delete bucket.selectedTrailId;
  writeBucket(patch);
  refreshSpringUi();
  return { ok: true, pots: want };
}

export function readDevSpringProgress() {
  const pack = getSpringPackStatus();
  const base = readDevSpringProgressFromStorage(profileStorage);
  return { pack: pack.state, pots: base.pots };
}

export { PROGRESS_KEY as SPRING_PROGRESS_STORAGE_KEY };
