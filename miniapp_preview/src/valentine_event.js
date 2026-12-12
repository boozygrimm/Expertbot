// February 2027 runtime. VALENTINE_RELEASE_ENABLED is on; outside the
// release window the UTC calendar gates keep the event inert. Dev previews
// (localhost / 127.0.0.1 / *.e2b.app with window.__RAID_VALENTINE_PREVIEW__)
// can exercise it before release approval.
import { profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { CLASS_BY_ID, isClassUnlocked, pilotArtPath } from './config_data.js';
import { COSMETIC_TRAILS, equipCosmetic, readCosmeticsState, unlockCosmeticId } from './advent_cosmetics.js';
import { VALENTINE_FIRST_GIFT, activateValentineDisplay, completeValentineEvent, completeValentineIntroduction,
  februaryCalendar, februaryDates, markValentineCardCommsShown, readPendingValentineCardComms,
  readValentineCardIds, readValentineCollectedIds, readValentineProgress, readValentineTrailArchive,
  readValentineStory, recordValentineArtifact, recordValentineCard,
  recordValentineGift, recordValentineSpecialKill, recordValentineTrailGrants, recordValentineTrailSouvenir, valentineCardIds, valentineGiftIds } from '../holiday_foundation/valentine.mjs';
import { VALENTINE_CYCLE_YEAR, ensureValentinePack, getValentineAssetUrl,
  getValentineCardCatalog, getValentinePackCatalog, getValentinePackStatus,
  initValentinePackLoader, isValentineDevelopmentPreview } from './valentine_pack.mjs';
import { isDevToolsEnabled, raidNowMs } from './dev_clock.js';

export const VALENTINE_RELEASE_ENABLED = true;
const PROGRESS_KEY = 'raid:valentine:v1';
const TRUCK_STOPS = [
  { gifts: 1, stage: 0, ru: 'Нашли шкатулку — и тут же обнаружили этот грузовик. Я только взгляну, что с ним… Потом не говорите, что я сам вызвался.', en: 'We found the music box — and this truck right after it. I will only take a look… Do not say I volunteered.' },
  { gifts: 4, stage: 1, ru: 'Стёкла целы, печать на месте. Кто поставил сердечко? Ладно. Выглядит лучше, чем дыра.', en: 'The glass is intact, the seal is in place. Who put a little heart there? Fine. It looks better than a hole.' },
  { gifts: 7, stage: 2, ru: 'Окна уже светятся, панели встали ровно. Всё идёт по плану. Какому именно — решу позже.', en: 'The windows are glowing and the panels are straight. Everything is going to plan. Which plan, I will decide later.' },
  { gifts: 10, stage: 3, ru: 'Грузовик снова похож на грузовик. Прекрасно. Теперь, пожалуйста, никто не предлагал бы его украсить.', en: 'The truck looks like a truck again. Excellent. Now, please, nobody suggest decorating it.' },
  { gifts: 13, stage: 4, ru: 'Кто повесил гирлянду? …Ясно. Только не снимайте — теперь без неё как-то пусто.', en: 'Who put up the lights? …I see. Just do not take them down — it feels a little empty without them now.' },
  { gifts: 16, stage: 5, ru: 'Я отвлёкся на минуту — и сердечки уже повсюду. Ремонт, говорили вы. Очень убедительно.', en: 'I looked away for one minute and hearts are everywhere. You said this was a repair. Very convincing.' },
  { gifts: 19, stage: 6, ru: 'Ну вот: починили, украсили — теперь грузовик готов к почтовому рейсу. И нет, бантик ему больше не нужен.', en: 'There. Repaired and decorated — the truck is ready for its mail run. And no, it does not need another bow.' },
];
// The garage showcase is the approved February mockup
// (design/mockups/february/scene.html): the clean hangar, the black-velvet stand
// and the big mail truck behind it. Gift positions are the stand percentages
// from stage_v6.json, in the same order the mockup lays its 20 gifts out.
const SCENE_STAND_GIFTS = [
  ['val_fire_rose', 14.04, 28.3, 6.16, 13.77],
  ['val_fire_lantern', 20.52, 23.95, 6.16, 14.33],
  ['val_fire_clockwork', 27.0, 23.04, 6.16, 11.26],
  ['val_fire_chocolates', 33.49, 22.02, 6.16, 10.43],
  ['val_fire_mittens', 39.97, 21.88, 6.16, 9.18],
  ['val_air_balloon', 46.45, 21.45, 6.16, 15.58],
  ['val_air_bird', 52.93, 21.1, 6.16, 10.99],
  ['val_air_radios', 59.41, 20.64, 6.16, 12.65],
  ['val_air_compass', 65.9, 21.68, 6.16, 12.38],
  ['val_air_kite', 72.38, 24.91, 6.16, 14.61],
  ['val_earth_teddy', 78.86, 25.43, 6.16, 12.94],
  ['val_earth_bouquet', 85.34, 28.37, 6.16, 13.63],
  ['val_earth_ring', 23.07, 51.38, 6.78, 13.63],
  ['val_earth_cookies', 30.88, 54.11, 6.78, 12.24],
  ['val_earth_cushion', 38.7, 56.44, 6.78, 11.26],
  ['val_water_pearl', 46.51, 55.8, 6.78, 15.43],
  ['val_water_shell_box', 54.32, 55.92, 6.78, 15.43],
  ['val_water_globe', 62.13, 54.6, 6.78, 15.58],
  ['val_water_mugs', 69.94, 55.19, 6.78, 10.85],
  ['val_water_mirror', 77.75, 50.41, 6.78, 16.41],
];
// Upper row follows the mockup's convex arc on the velvet shelf.
function sceneShelfBaseline(x) {
  const left = SCENE_STAND_GIFTS[0][1], right = SCENE_STAND_GIFTS[11][1];
  const side = (x - (left + right) / 2) / ((right - left) / 2);
  return 26 + 6 * side * side;
}
export const VALENTINE_TRAIL_REWARDS = Object.freeze([
  { id: 'trail_valentine_address', titleRu: 'Сердце по адресу', titleEn: 'Heart, Correct Address', descRu: 'Коралловый шлейф с жемчужным световым ядром.', descEn: 'A coral trail with a pearl-white core.', metric: 'gifts', threshold: 10 },
  { id: 'trail_valentine_delivery', titleRu: 'Доставлено с чувством', titleEn: 'Delivered with Feeling', descRu: 'Двойной розово-лиловый след с искрами на поворотах.', descEn: 'A double rose-and-lilac trail with sparks at each turn.', metric: 'gifts', threshold: 20 },
  { id: 'trail_valentine_sonnet', titleRu: 'Письмо на одной ноте', titleEn: 'A Letter in One Key', descRu: 'Тройной опаловый шлейф с золотыми вспышками.', descEn: 'A triple opal trail with golden flashes.', metric: 'cards', threshold: 5 },
]);
let hooks = {};
let UI_TIMER = 0;

export function getValentineTruckMilestone(giftCount) {
  const count = Math.max(0, Math.floor(Number(giftCount) || 0));
  const stop = [...TRUCK_STOPS].reverse().find(item => count >= item.gifts);
  return stop ? { gifts: stop.gifts, stage: stop.stage, ru: stop.ru, en: stop.en } : null;
}

export function valentineTruckStage(giftCount) {
  const count = Math.max(0, Math.floor(Number(giftCount) || 0));
  let stage = 0;
  for (const stop of TRUCK_STOPS) if (count >= stop.gifts) stage = stop.stage;
  return stage;
}

export function getValentineTrailRewardProgress() {
  const { result } = collection();
  const cards = readValentineCardIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog: cardCatalog() });
  const progress = readValentineProgress(profileStorage);
  const bucket = progress.ok ? progress.data.years[String(VALENTINE_CYCLE_YEAR)] || {} : {};
  const selectedTrailId = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  const cosmetics = readCosmeticsState();
  return VALENTINE_TRAIL_REWARDS.map(reward => {
    const current = reward.metric === 'gifts' ? (result.ok ? result.ids.length : 0) : (cards.ok ? cards.ids.length : 0);
    return { ...reward, current, percent: Math.min(100, Math.round(current / reward.threshold * 100)),
      ready: current >= reward.threshold, selected: selectedTrailId === reward.id,
      owned: cosmetics.unlocked.includes(reward.id),
      equipped: cosmetics.equipped.trail === reward.id };
  });
}

// A trail is usable the moment its threshold is crossed: the grant pass runs on
// every refresh while the event is live, so all unlocked trails can be worn at
// once. After the event only the picked souvenir survives.
let trailGrantBusy = false;
export function syncValentineTrailRewards() {
  if (trailGrantBusy || getValentinePackStatus().state !== 'ready') return [];
  if (februaryCalendar(VALENTINE_CYCLE_YEAR, raidNowMs()).period === 'after_event') return [];
  const rewards = getValentineTrailRewardProgress();
  const pending = rewards.filter(reward => reward.ready && !reward.owned);
  if (!pending.length) return [];
  trailGrantBusy = true;
  const granted = [];
  try {
    for (const reward of pending) {
      if (COSMETIC_TRAILS[reward.id] && unlockCosmeticId(reward.id, { sync: true })) granted.push(reward.id);
    }
    if (granted.length) {
      recordValentineTrailGrants(profileStorage, {
        year: VALENTINE_CYCLE_YEAR, trailIds: rewards.filter(reward => reward.ready).map(reward => reward.id),
      });
    }
  } finally {
    trailGrantBusy = false;
  }
  return granted;
}

// After the event a valentine trail stays usable only if it was picked as the
// souvenir; everything else is view-only in the wardrobe archive.
export function isValentineTrailArchived(id) {
  if (!VALENTINE_TRAIL_REWARDS.some(reward => reward.id === id)) return false;
  if (februaryCalendar(VALENTINE_CYCLE_YEAR, raidNowMs()).period !== 'after_event') return false;
  const progress = readValentineProgress(profileStorage);
  const bucket = progress.ok ? progress.data.years[String(VALENTINE_CYCLE_YEAR)] : null;
  const chosen = typeof bucket?.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  return id !== chosen;
}

function dropArchivedValentineTrail() {
  const worn = readCosmeticsState().equipped.trail;
  if (!worn || !isValentineTrailArchived(worn)) return;
  equipCosmetic('trail', '');
}

export function chooseValentineTrailReward(id) {
  const afterGlobalEnd = februaryCalendar(VALENTINE_CYCLE_YEAR, raidNowMs()).period === 'after_event';
  // The souvenir pick belongs to the finish: the «Завершить событие» button or
  // the archive week. Trails are already wearable before that.
  if ((!isPlayerValentineComplete() && !afterGlobalEnd) || getValentinePackStatus().state !== 'ready') return false;
  const rewards = getValentineTrailRewardProgress();
  const reward = rewards.find(item => item.id === id);
  const availableTrailIds = rewards.filter(item => item.ready).map(item => item.id);
  if (!reward?.ready || !COSMETIC_TRAILS[id] || !availableTrailIds.length) return false;
  const saved = recordValentineTrailSouvenir(profileStorage, {
    year: VALENTINE_CYCLE_YEAR, selectedTrailId: id, availableTrailIds,
  });
  if (!saved.ok) return false;
  if (!readCosmeticsState().unlocked.includes(id) && !unlockCosmeticId(id, { sync: true })) return false;
  progressChanged();
  return true;
}

export function registerValentineHooks(next) { hooks = { ...hooks, ...(next || {}) }; }
function progressChanged() {
  // A background sync hook must never wedge the garage UI: rendering the
  // event state is what keeps every story button alive.
  try { hooks.onProgressChanged?.(); } catch (ignored) { /* storage/sync failure must not block the UI */ }
  refreshValentineUi();
}

function enabled() { return VALENTINE_RELEASE_ENABLED || isValentineDevelopmentPreview(); }
export function isValentineEventWindow(nowMs = raidNowMs()) {
  return enabled() && februaryCalendar(VALENTINE_CYCLE_YEAR, nowMs).canDropOrCollectLoot;
}
export function isValentinePackWindow(nowMs = raidNowMs()) {
  return enabled() && februaryCalendar(VALENTINE_CYCLE_YEAR, nowMs).mayRequestPack;
}

function story() { return readValentineStory(profileStorage, { year: VALENTINE_CYCLE_YEAR }); }
function isPlayerValentineComplete() {
  const progress = readValentineProgress(profileStorage);
  return !!(progress.ok && progress.data.years[String(VALENTINE_CYCLE_YEAR)]?.completedAt);
}
function collection() {
  const catalog = getValentinePackCatalog();
  return { catalog, result: readValentineCollectedIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, catalog }) };
}
function cardCatalog() { return getValentineCardCatalog(); }
function giftRecord(catalog, id) {
  for (const region of catalog?.regions || []) {
    const gift = region.gifts?.find(item => item.id === id);
    if (gift) return gift;
  }
  return null;
}
function text(ru, en) { return isEn() ? en : ru; }
function giftName(catalog, id) {
  const gift = giftRecord(catalog, id);
  return gift ? (isEn() ? gift.name_en : gift.name_ru) : text('подарок', 'a gift');
}

// Drop selection is deliberately downstream of the UTC and verified-pack gates.
// Tuning remains provisional and this path cannot run in production while the
// release switch is false.
export function rollValentineBoardDrop({ region = 'earth', isBoss = false, boardLoot = [],
  canSpawn = true, runState = null, rng = Math.random, nowMs = raidNowMs() } = {}) {
  const inWindow = isValentineEventWindow(nowMs);
  const playerCompleted = isPlayerValentineComplete();
  if (inWindow && !playerCompleted) {
    // Combat callers invoke once per special kill. Keep the counter independent
    // from pack availability and never consume the drop RNG for it.
    try {
      const result = recordValentineSpecialKill(profileStorage, { year: VALENTINE_CYCLE_YEAR, region });
      if (result.ok && result.changed) progressChanged();
    } catch (ignored) {}
  }
  if (!inWindow || playerCompleted || getValentinePackStatus().state !== 'ready') return null;
  const state = story(), { catalog, result } = collection();
  if (!state.ok || !result.ok || !valentineGiftIds(catalog)) return null;
  const pending = new Set((boardLoot || []).filter(item => item?.year === VALENTINE_CYCLE_YEAR).map(item => item.id));
  const giftDrop = id => ({ loot: { kind: 'gift', id, year: VALENTINE_CYCLE_YEAR },
    toast: text(`Подарок: ${giftName(catalog, id)}`, `Gift: ${giftName(catalog, id)}`) });
  if (state.stage === 'none') {
    return canSpawn && !pending.has(VALENTINE_FIRST_GIFT)
      ? { loot: { kind: 'gift', id: VALENTINE_FIRST_GIFT, year: VALENTINE_CYCLE_YEAR },
        toast: text('Находка из февральского события!', 'A February event find!') } : null;
  }
  if (state.stage !== 'active') return null;

  let pool, regional = [];
  const complete = result.ids.length === 20;
  if (complete) {
    const cards = cardCatalog();
    const owned = readValentineCardIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog: cards });
    if (!owned.ok || !valentineCardIds(cards)) return null;
    const unavailable = new Set([...owned.ids, ...pending]);
    pool = cards.cards.filter(card => isClassUnlocked(card.pilot) && !unavailable.has(card.id));
  } else {
    const unavailable = new Set([...result.ids, ...pending]);
    pool = catalog.regions.flatMap(item => item.gifts).filter(gift => !unavailable.has(gift.id));
    regional = catalog.regions.find(item => item.id === region)?.gifts.filter(gift => !unavailable.has(gift.id)) || [];
  }
  if (!pool.length) return null;
  let count = 0, since = 8;
  if (runState) {
    count = Math.max(0, Math.min(3, Math.floor(Number(runState.seasonalOrnamentsDroppedThisRun) || 0)));
    since = Math.max(0, Math.min(8, Math.floor(Number(runState.seasonalOrnamentKillsSinceDrop) || 0)));
    since = Math.min(8, since + 1);
    runState.seasonalOrnamentKillsSinceDrop = since;
  }
  if (!canSpawn || (runState && (count >= 3 || since < 8))) return null;
  const chance = isBoss ? 1 : (regional.length ? 0.55 : 0.35);
  if (rng() >= chance) return null;
  const options = regional.length ? regional : pool;
  const pick = options[Math.max(0, Math.min(options.length - 1, Math.floor(rng() * options.length)))];
  if (runState) {
    runState.seasonalOrnamentsDroppedThisRun = count + 1;
    runState.seasonalOrnamentKillsSinceDrop = 0;
  }
  return complete
    ? { loot: { kind: 'card', id: pick.id, year: VALENTINE_CYCLE_YEAR },
      toast: text(`Письмо для ${CLASS_BY_ID[pick.pilot]?.name || pick.pilot}`, `A letter for ${CLASS_BY_ID[pick.pilot]?.name || pick.pilot}`) }
    : giftDrop(pick.id);
}

// A board cell is consumed only after the matching record function succeeds.
// At the global cutoff even an already spawned cell stays untouched on board.
export function collectValentineBoardLoot(loot, { nowMs = raidNowMs() } = {}) {
  const unavailable = text('Находку нельзя забрать сейчас.', 'This find cannot be collected now.');
  if (!isValentineEventWindow(nowMs) || getValentinePackStatus().state !== 'ready'
      || !loot || !['gift', 'card'].includes(loot.kind) || loot.year !== VALENTINE_CYCLE_YEAR) {
    return { keepOnBoard: true, text: unavailable };
  }
  const state = story(), { catalog } = collection();
  if (!state.ok || !valentineGiftIds(catalog)) return { keepOnBoard: true, text: unavailable };
  if (loot.kind === 'card') {
    const cards = cardCatalog(), card = valentineCardIds(cards) ? cards.cards.find(row => row.id === loot.id) : null;
    if (!card || state.stage !== 'active' || !isClassUnlocked(card.pilot)) return { keepOnBoard: true, text: unavailable };
    const saved = recordValentineCard(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardId: card.id,
      giftCatalog: catalog, cardCatalog: cards });
    if (!saved.ok) return { keepOnBoard: true, text: unavailable };
    if (!saved.added) return { kind: 'duplicate', text: text('Это письмо уже собрано.', 'This letter is already collected.') };
    progressChanged();
    return { kind: 'valentine_card', text: text(`Письмо для пилота: ${card.author_ru}`, `Pilot letter: ${card.author_en}`) };
  }
  if (!valentineGiftIds(catalog).has(loot.id)) return { keepOnBoard: true, text: unavailable };
  if (loot.id === VALENTINE_FIRST_GIFT && state.stage === 'none') {
    const saved = recordValentineArtifact(profileStorage, { year: VALENTINE_CYCLE_YEAR });
    if (!saved.ok) return { keepOnBoard: true, text: unavailable };
    progressChanged();
    return { kind: 'valentine_artifact', text: text('Найден музыкальный ларец. Загляни в ангар.', 'A music box found. Visit the Garage.') };
  }
  if (loot.id === VALENTINE_FIRST_GIFT && state.stage !== 'none') {
    return { kind: 'duplicate', text: text('Музыкальный ларец уже найден.', 'The music box is already found.') };
  }
  if (state.stage !== 'active') return { keepOnBoard: true, text: unavailable };
  const saved = recordValentineGift(profileStorage, { year: VALENTINE_CYCLE_YEAR, giftId: loot.id, catalog });
  if (!saved.ok) return { keepOnBoard: true, text: unavailable };
  if (!saved.added) return { kind: 'duplicate', text: text('Этот подарок уже собран.', 'This gift is already collected.') };
  progressChanged();
  return { kind: 'valentine_gift', text: text(`Подарок: ${giftName(catalog, loot.id)} · ${saved.count}/20`, `Gift: ${giftName(catalog, loot.id)} · ${saved.count}/20`) };
}

export function isValentineLootCollectible(loot, nowMs = raidNowMs()) {
  return isValentineEventWindow(nowMs) && getValentinePackStatus().state === 'ready'
    && loot?.year === VALENTINE_CYCLE_YEAR && ['gift', 'card'].includes(loot?.kind);
}
export function valentineBoardArtUrl(loot) {
  if (!isValentineLootCollectible(loot)) return '';
  return loot?.kind === 'gift' ? getValentineAssetUrl(loot.id)
    : loot?.kind === 'card' ? getValentineAssetUrl('envelope') : '';
}
export function valentineBoardLabel(loot, nowMs = raidNowMs()) {
  if (!loot || loot.year !== VALENTINE_CYCLE_YEAR) return '';
  if (!isValentineEventWindow(nowMs)) return text('Находка события закрыта', 'Event find closed');
  return loot.kind === 'card' ? text('Письмо-сюрприз', 'Surprise letter') : text('Подарок события', 'Event gift');
}

function findValentineCard(id, cards = cardCatalog()) {
  if (!valentineCardIds(cards)) return null;
  return cards.cards.find(card => card.id === id) || null;
}
function cardAuthor(card) { return isEn() ? card.author_en : card.author_ru; }
function cardText(card) { return isEn() ? card.text_en : card.text_ru; }
function cardReaction(card) { return isEn() ? card.reaction_en : card.reaction_ru; }
function nextPendingValentineCardId() {
  if (!isValentineEventWindow() || getValentinePackStatus().state !== 'ready') return '';
  const catalog = cardCatalog();
  const pending = readPendingValentineCardComms(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog: catalog });
  return pending.ok ? pending.ids.find(id => findValentineCard(id, catalog)) || '' : '';
}
export function hasPendingValentineComms() { return !!nextPendingValentineCardId(); }
export function peekPendingValentineComms() { return nextPendingValentineCardId(); }
export function getValentineComms(cardId) {
  if (!isValentineEventWindow()) return null;
  const card = findValentineCard(cardId);
  const cls = card && CLASS_BY_ID[card.pilot];
  if (!card || !cls) return null;
  return {
    key: `valentine:card:${card.id}`, cardId: card.id, classId: cls.id,
    avatar: '',
    speaker: text('АНГАР · РЕАКЦИЯ', 'HANGAR · REACTION'),
    text: `${text('Письмо от', 'Letter from')} ${cardAuthor(card)}:\n${cardText(card)}\n\n${cardReaction(card)}`,
    isContext: true,
  };
}
export function markValentineCommsPresented(cardId) {
  if (!isValentineEventWindow() || !findValentineCard(cardId)) return false;
  const result = markValentineCardCommsShown(profileStorage, {
    year: VALENTINE_CYCLE_YEAR, cardId, cardCatalog: cardCatalog(),
  });
  if (!result.ok) return false;
  progressChanged();
  return true;
}

// Story actions are exposed for the garage dialogue layer. They do not mutate
// a profile if the event window or the verified content is unavailable.
export function completeValentineIntro() {
  if (!isValentineEventWindow() || getValentinePackStatus().state !== 'ready') return false;
  const result = completeValentineIntroduction(profileStorage, { year: VALENTINE_CYCLE_YEAR, catalog: getValentinePackCatalog() });
  if (result.ok) progressChanged();
  return result.ok;
}
export function completeValentineVoluntarily({ nowMs = raidNowMs() } = {}) {
  if (!enabled()) return false;
  const result = completeValentineEvent(profileStorage, { year: VALENTINE_CYCLE_YEAR, nowMs });
  if (result.ok && result.changed) progressChanged();
  return result.ok;
}
export function activateValentineGarageDisplay() {
  if (!isValentineEventWindow()) return false;
  const result = activateValentineDisplay(profileStorage, { year: VALENTINE_CYCLE_YEAR });
  if (result.ok) progressChanged();
  return result.ok;
}
// The repair status hangs inside the scene window itself (mockup:
// `.scene-repair-bubble`), so the line stays with the truck frame it describes.
function appendValentineRepairBubble(host, giftCount) {
  const stop = getValentineTruckMilestone(giftCount);
  if (!stop) return;
  const bubble = document.createElement('div');
  bubble.className = 'valentine-repair-bubble';
  bubble.setAttribute('role', 'status');
  bubble.setAttribute('aria-live', 'polite');
  const speaker = document.createElement('strong');
  speaker.textContent = text('Дед', 'The Old Man');
  const line = document.createElement('p');
  line.textContent = text(stop.ru, stop.en);
  bubble.append(speaker, line);
  host.appendChild(bubble);
}

function appendValentineTrailRewards(host) {
  const section = document.createElement('section'); section.className = 'valentine-trail-rewards';
  const heading = document.createElement('strong'); heading.textContent = text('Награды · следы пальца', 'Rewards · combat trails');
  const complete = isPlayerValentineComplete() || februaryCalendar(VALENTINE_CYCLE_YEAR, raidNowMs()).period === 'after_event';
  const rewards = getValentineTrailRewardProgress();
  const selected = rewards.find(reward => reward.selected);
  const eligible = rewards.filter(reward => reward.ready);
  const intro = document.createElement('p');
  intro.textContent = selected
    ? text('Сувенир выбран. Остальные открытые следы остаются только в архиве.', 'The souvenir is chosen. Other unlocked trails remain archive-only.')
    : complete
      ? eligible.length
        ? text('Событие завершено. Выбери один открытый след; выбор окончательный, остальные уйдут в архив.', 'The event is complete. Choose one unlocked trail; the choice is final and the rest go to the archive.')
        : text('Событие завершено, но открытых следов для выбора нет.', 'The event is complete, but no trails were unlocked to choose from.')
      : text('След открывается сразу, как только взят его порог: надевай его в «Облике» когда захочешь. Когда событие завершится, останется один сувенир, остальные уйдут в архив.',
        'A trail unlocks the moment its threshold is crossed: wear it in Appearance whenever you like. When the event ends one souvenir stays and the rest go to the archive.');
  const list = document.createElement('div'); list.className = 'valentine-trail-reward-list';
  for (const reward of rewards) {
    const card = document.createElement('article'); card.className = 'valentine-trail-reward';
    const sample = COSMETIC_TRAILS[reward.id]?.sample;
    if (sample) {
      const art = document.createElement('div'); art.className = 'valentine-trail-art';
      art.setAttribute('aria-hidden', 'true');
      art.innerHTML = sample;
      card.classList.add('has-art');
      card.appendChild(art);
    }
    const body = document.createElement('div'); body.className = 'valentine-trail-body';
    const title = document.createElement('strong'); title.textContent = text(reward.titleRu, reward.titleEn);
    const description = document.createElement('p'); description.textContent = text(reward.descRu, reward.descEn);
    const current = Math.min(reward.current, reward.threshold);
    const condition = document.createElement('span'); condition.className = 'valentine-trail-condition';
    condition.textContent = reward.metric === 'gifts'
      ? text(`${reward.threshold} подарков · ${current}/${reward.threshold}`, `${reward.threshold} gifts · ${current}/${reward.threshold}`)
      : text(`${reward.threshold} валентинок · ${current}/${reward.threshold}`, `${reward.threshold} letters · ${current}/${reward.threshold}`);
    const bar = document.createElement('progress'); bar.max = reward.threshold; bar.value = current;
    bar.setAttribute('aria-label', `${text(reward.titleRu, reward.titleEn)}: ${current}/${reward.threshold}`);
    body.append(title, description, condition, bar);
    // While the event runs the trail is simply worn from «Облик» — no action on
    // the card. The one-time souvenir pick shows up once the event is finished.
    if (!complete) {
      if (reward.ready) {
        const state = document.createElement('span');
        state.className = 'valentine-trail-state';
        state.textContent = text('✓ Открыт · надевай в «Облике»', '✓ Unlocked · wear it in Appearance');
        body.appendChild(state);
      }
    } else if (reward.selected && reward.owned) {
      const button = document.createElement('button'); button.type = 'button'; button.disabled = true;
      button.textContent = text('✓ Выбрано', '✓ Selected'); body.appendChild(button);
    } else if (reward.ready && !selected) {
      const button = document.createElement('button'); button.type = 'button';
      button.textContent = text('Выбрать этот след', 'Choose this trail');
      button.addEventListener('click', () => { chooseValentineTrailReward(reward.id); refreshValentineUi(); });
      body.appendChild(button);
    } else if (reward.ready) {
      const button = document.createElement('button'); button.type = 'button'; button.disabled = true;
      button.textContent = text('Архив · только просмотр', 'Archive · view only'); body.appendChild(button);
    }
    card.appendChild(body);
    list.appendChild(card);
  }
  section.append(heading, intro, list); host.appendChild(section);
}

// --- Event music --------------------------------------------------------
// The pack ships the music-box track (audio/ogg, validated by the loader). The
// garage bar gets the mockup's music-box button: looped playback, on demand,
// with an active state — no autoplay, so no WebView gesture policy surprises.
let valentineMusicAudio = null;
let valentineMusicSrc = '';
let valentineMusicOn = false;

function valentineMusicEls() {
  if (typeof document === 'undefined') return {};
  return {
    row: document.getElementById('valentine-garage-row'),
    button: document.getElementById('valentine-music-btn'),
    art: document.getElementById('valentine-music-art'),
  };
}

function updateValentineMusicState() {
  const { button } = valentineMusicEls();
  if (!button) return;
  button.classList.toggle('is-active', valentineMusicOn);
  button.setAttribute('aria-pressed', valentineMusicOn ? 'true' : 'false');
  button.setAttribute('aria-label', valentineMusicOn
    ? text('Выключить музыку шкатулки', 'Turn the music box off')
    : text('Включить музыку шкатулки', 'Turn the music box on'));
}

function stopValentineMusic() {
  if (valentineMusicAudio) {
    try { valentineMusicAudio.pause(); } catch (ignored) { /* playback is best-effort */ }
  }
  valentineMusicOn = false;
  updateValentineMusicState();
}

export function toggleValentineMusic() {
  const src = getValentineAssetUrl('music');
  if (!src || typeof Audio === 'undefined') return false;
  if (valentineMusicOn && valentineMusicAudio && !valentineMusicAudio.paused) {
    stopValentineMusic();
    return true;
  }
  if (!valentineMusicAudio || valentineMusicSrc !== src) {
    stopValentineMusic();
    valentineMusicAudio = new Audio(src);
    valentineMusicAudio.loop = true;
    valentineMusicAudio.preload = 'none';
    valentineMusicAudio.volume = 0.6;
    valentineMusicSrc = src;
  }
  // Flip the button right away: the WebView may take a moment to start audio,
  // and a rejected play() rolls the state back.
  valentineMusicOn = true;
  updateValentineMusicState();
  try {
    const played = valentineMusicAudio.play();
    if (played && typeof played.catch === 'function') {
      played.catch(() => { valentineMusicOn = false; updateValentineMusicState(); });
    }
  } catch (ignored) {
    valentineMusicOn = false;
    updateValentineMusicState();
  }
  return true;
}
export function isValentineMusicPlaying() { return valentineMusicOn; }

// --- Dialog tabs --------------------------------------------------------
// The February dialog mirrors the ёлка anatomy: a tab strip under the header,
// then one scrollable panel per tab inside the existing body element.
const VALENTINE_TAB_IDS = ['showcase', 'gifts', 'letters'];
let valentineTab = 'showcase';
let valentineSelectedGift = '';
let valentineLetterPilot = '';
let valentineLetterIndex = 0;

function valentineTabsEl() {
  return typeof document === 'undefined' ? null : document.getElementById('valentine-tabs');
}

function syncValentineTabs(visible, { gifts = 0, letters = 0 } = {}) {
  const tabs = valentineTabsEl();
  if (!tabs) return;
  tabs.hidden = !visible;
  if (!visible) return;
  if (!VALENTINE_TAB_IDS.includes(valentineTab)) valentineTab = 'showcase';
  for (const btn of tabs.querySelectorAll('[data-valentine-tab]')) {
    const active = btn.dataset.valentineTab === valentineTab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  }
}

export function setValentineDialogTab(tab) {
  if (!VALENTINE_TAB_IDS.includes(tab) || tab === valentineTab) return false;
  valentineTab = tab;
  refreshValentineUi();
  return true;
}
export function getValentineDialogTab() { return valentineTab; }

function valentinePanelNote(value) {
  const note = document.createElement('p');
  note.className = 'valentine-panel-note';
  note.textContent = value;
  return note;
}

function giftDisplayName(gift) {
  return isEn() ? (gift.name_en || gift.name_ru || gift.id) : (gift.name_ru || gift.name_en || gift.id);
}

function renderValentineShowcaseTab(host, { ids, letters, complete, nowMs }) {
  // Scene first, exactly like the tree viewer: the mockup window, then the info.
  const viewer = document.createElement('div');
  viewer.className = 'valentine-viewer';
  const refs = buildValentineScene(viewer);
  updateValentineScene(refs, new Set(ids));
  appendValentineRepairBubble(viewer, ids.length);
  host.appendChild(viewer);

  const counter = document.createElement('p');
  counter.className = 'valentine-count';
  counter.textContent = text(`Подарки: ${ids.length}/20 · Письма: ${letters}/29`,
    `Gifts: ${ids.length}/20 · Letters: ${letters}/29`);
  host.appendChild(counter);

  if (complete) {
    const done = document.createElement('section');
    done.className = 'valentine-complete-note';
    const title = document.createElement('strong');
    title.textContent = text('Событие завершено', 'Event complete');
    done.appendChild(title);
    for (const line of [
      text('Ты завершил событие. Уже выпавшую находку можно забрать до глобального срока.',
        'You completed the event. Existing board finds remain collectible until the global cutoff.'),
      text('Прислали безымянного водителя, и тот увёз грузовик с подарками. Дед подозревает, что через год монстры снова его разобьют.',
        'They sent an unnamed driver, who took the gift truck away. The Old Man suspects the monsters will wreck it again next year.'),
      text('Открытые следы доступны для одноразового выбора через «Облик» — сейчас или позже, без срока. Выбранный след не надевается автоматически; остальные открытые следы остаются в архиве только для просмотра. Если открытых следов нет, окна выбора не будет.',
        'Unlocked trails are available for a one-time choice through Appearance, now or later, with no deadline. The selected trail is not equipped automatically; other unlocked trails remain view-only in the archive. If no trails were unlocked, no choice is offered.'),
    ]) {
      const paragraph = document.createElement('p');
      paragraph.textContent = line;
      done.appendChild(paragraph);
    }
    host.appendChild(done);
  }

  appendValentineTrailRewards(host);

  if (!complete && februaryCalendar(VALENTINE_CYCLE_YEAR, nowMs).canVoluntarilyComplete) {
    const finish = document.createElement('button'); finish.type = 'button';
    finish.textContent = text('Завершить событие', 'Complete event');
    finish.addEventListener('click', () => { completeValentineVoluntarily({ nowMs: raidNowMs() }); });
    host.appendChild(finish);
  }
}

function renderValentineGiftsTab(host, { catalog, ids }) {
  const owned = new Set(ids);
  const regions = Array.isArray(catalog?.regions) ? catalog.regions : [];
  const rows = document.createElement('div');
  rows.className = 'valentine-regions';
  const found = [];
  for (const region of regions) {
    const gifts = Array.isArray(region.gifts) ? region.gifts : [];
    const have = gifts.filter(gift => owned.has(gift.id)).length;
    const box = document.createElement('section'); box.className = 'valentine-region';
    const head = document.createElement('div'); head.className = 'valentine-region-head';
    const name = document.createElement('span');
    name.className = 'valentine-region-name';
    name.textContent = isEn() ? (region.name_en || region.name_ru) : region.name_ru;
    const count = document.createElement('span');
    count.className = 'valentine-region-count';
    count.textContent = `${have}/${gifts.length}`;
    head.append(name, count);
    const slots = document.createElement('div'); slots.className = 'valentine-region-slots';
    for (const gift of gifts) {
      const label = giftDisplayName(gift);
      if (owned.has(gift.id)) {
        const slot = document.createElement('button');
        slot.type = 'button';
        slot.className = 'valentine-slot is-owned';
        slot.dataset.giftId = gift.id;
        slot.title = label;
        slot.setAttribute('aria-label', label);
        const art = document.createElement('img');
        art.src = getValentineAssetUrl(gift.id); art.alt = ''; art.decoding = 'async';
        slot.appendChild(art);
        slots.appendChild(slot);
        found.push({ id: gift.id, name: label, region: name.textContent });
      } else {
        const slot = document.createElement('span');
        slot.className = 'valentine-slot is-locked';
        slot.setAttribute('aria-label', text('Пустое место на стенде', 'Empty display slot'));
        slots.appendChild(slot);
      }
    }
    box.append(head, slots);
    rows.appendChild(box);
  }
  host.appendChild(rows);
  if (!found.length) {
    host.appendChild(valentinePanelNote(text('Подарков пока нет: ищи находки в рейдах.',
      'No gifts yet: look for finds in raids.')));
    return;
  }
  const selected = found.find(item => item.id === valentineSelectedGift) || found[0];
  valentineSelectedGift = selected.id;
  for (const slot of rows.querySelectorAll('button.valentine-slot')) {
    const isActive = slot.dataset.giftId === selected.id;
    slot.classList.toggle('is-active', isActive);
    slot.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  }
  const card = document.createElement('article'); card.className = 'valentine-inspect';
  const art = document.createElement('img');
  art.src = getValentineAssetUrl(selected.id); art.alt = ''; art.decoding = 'async';
  const body = document.createElement('div');
  const title = document.createElement('strong'); title.textContent = selected.name;
  const meta = document.createElement('p');
  meta.textContent = text(`${selected.region} · на стенде`, `${selected.region} · on the display`);
  body.append(title, meta);
  card.append(art, body);
  host.appendChild(card);
  for (const slot of rows.querySelectorAll('button.valentine-slot')) {
    slot.addEventListener('click', () => {
      const giftId = slot.dataset.giftId;
      if (!giftId || giftId === valentineSelectedGift) return;
      valentineSelectedGift = giftId;
      refreshValentineUi();
    });
  }
}

function valentinePilotName(classId) {
  const cls = CLASS_BY_ID[classId];
  if (!cls) return classId;
  return cls.raceName || cls.name || classId;
}

function valentineLetterCountLabel(count) {
  if (isEn()) return `${count} ${count === 1 ? 'letter' : 'letters'}`;
  const mod10 = count % 10, mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11
    ? 'письмо'
    : (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'письма' : 'писем');
  return `${count} ${word}`;
}

// The mockup wraps the letter by hand, so the parchment never carries a single
// unbroken line across the frame.
function wrapValentineCopy(value, width = 30) {
  const words = String(value || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    if (!line) { line = word; continue; }
    if ((line + ' ' + word).length <= width) line += ' ' + word;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

function valentineLetterSignature(author) {
  if (isEn()) return `— Yours, ${author}`;
  const feminine = ['Стужа', 'Альфа', 'Смерть'].includes(author);
  return `— ${feminine ? 'Твоя' : 'Твой'} ${author}`;
}

function renderValentineLettersTab(host, { cards, gifts }) {
  const catalog = cardCatalog();
  const all = Array.isArray(catalog?.cards) ? catalog.cards : [];
  const ownedIds = new Set(cards.ok ? cards.ids : []);
  const owned = all.filter(card => ownedIds.has(card.id));
  const counter = document.createElement('p');
  counter.className = 'valentine-count';
  counter.textContent = text(`Письма: ${owned.length}/${all.length || 29}`, `Letters: ${owned.length}/${all.length || 29}`);
  host.appendChild(counter);
  if (gifts < 20) {
    const lock = document.createElement('section'); lock.className = 'valentine-letters-lock';
    const kicker = document.createElement('span'); kicker.className = 'valentine-lock-kicker';
    kicker.textContent = text('Следующий этап · после 20 подарков', 'Next stage · after 20 gifts');
    const title = document.createElement('strong'); title.textContent = text('Письма от монстров', 'Letters from monsters');
    const line = document.createElement('p');
    line.textContent = text('До открытия — только закрытые конверты: ни авторов, ни текста писем.',
      'Until then only sealed envelopes: no authors, no letter texts.');
    const stack = document.createElement('div'); stack.className = 'valentine-envelope-stack';
    stack.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i += 1) { const mark = document.createElement('span'); mark.textContent = '✉'; stack.appendChild(mark); }
    const progress = document.createElement('strong'); progress.className = 'valentine-lock-progress';
    progress.textContent = text(`Откроется на 20/20 подарков · сейчас ${gifts}/20`,
      `Unlocks at 20/20 gifts · currently ${gifts}/20`);
    lock.append(kicker, title, line, stack, progress);
    host.appendChild(lock);
    return;
  }
  if (!owned.length) {
    host.appendChild(valentinePanelNote(text('Подбери письма — они появятся здесь по одному.',
      'Pick up letters — they will appear here one by one.')));
    return;
  }
  const groups = new Map();
  for (const card of owned) {
    const list = groups.get(card.pilot) || [];
    list.push(card);
    groups.set(card.pilot, list);
  }
  if (!groups.has(valentineLetterPilot)) valentineLetterPilot = '';
  if (!valentineLetterPilot) {
    // Pilot picker: the mockup's `.valentine-cards` grid of portrait buttons.
    const section = document.createElement('section'); section.className = 'valentine-letter-picker';
    const heading = document.createElement('h4'); heading.textContent = text('Письма пилотам', 'Letters to pilots');
    section.appendChild(heading);
    const grid = document.createElement('div'); grid.className = 'valentine-pilot-grid';
    for (const [pilotId, letters] of groups) {
      const cls = CLASS_BY_ID[pilotId];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'valentine-pilot';
      if (cls) {
        const portrait = document.createElement('img');
        portrait.src = pilotArtPath(cls.race, 'portrait');
        portrait.alt = '';
        portrait.decoding = 'async';
        button.appendChild(portrait);
      }
      const name = document.createElement('span'); name.textContent = valentinePilotName(pilotId);
      const count = document.createElement('small'); count.textContent = valentineLetterCountLabel(letters.length);
      button.append(name, count);
      button.addEventListener('click', () => {
        valentineLetterPilot = pilotId;
        valentineLetterIndex = 0;
        refreshValentineUi();
      });
      grid.appendChild(button);
    }
    section.appendChild(grid);
    host.appendChild(section);
    return;
  }

  const letters = groups.get(valentineLetterPilot);
  valentineLetterIndex = Math.max(0, Math.min(valentineLetterIndex, letters.length - 1));
  const letter = letters[valentineLetterIndex];
  const section = document.createElement('section'); section.className = 'valentine-letter-view';
  const heading = document.createElement('h4'); heading.className = 'valentine-letter-head';
  heading.textContent = valentinePilotName(valentineLetterPilot);
  const nav = document.createElement('div'); nav.className = 'valentine-letter-nav';
  const back = document.createElement('button'); back.type = 'button'; back.textContent = text('‹ Все пилоты', '‹ All pilots');
  back.addEventListener('click', () => { valentineLetterPilot = ''; valentineLetterIndex = 0; refreshValentineUi(); });
  const previous = document.createElement('button'); previous.type = 'button'; previous.textContent = '‹';
  previous.setAttribute('aria-label', text('Предыдущее письмо', 'Previous letter'));
  previous.disabled = valentineLetterIndex === 0;
  previous.addEventListener('click', () => { valentineLetterIndex -= 1; refreshValentineUi(); });
  const position = document.createElement('span');
  position.setAttribute('aria-live', 'polite');
  position.textContent = `${valentineLetterIndex + 1} / ${letters.length}`;
  const next = document.createElement('button'); next.type = 'button'; next.textContent = '›';
  next.setAttribute('aria-label', text('Следующее письмо', 'Next letter'));
  next.disabled = valentineLetterIndex >= letters.length - 1;
  next.addEventListener('click', () => { valentineLetterIndex += 1; refreshValentineUi(); });
  nav.append(back, previous, position, next);

  const page = document.createElement('article'); page.className = 'valentine-letter-page';
  const content = document.createElement('div'); content.className = 'valentine-letter-content';
  const copy = document.createElement('p'); copy.className = 'valentine-letter-copy';
  copy.textContent = wrapValentineCopy(cardText(letter));
  copy.style.fontSize = `${Math.max(12, 13 - Math.max(0, String(cardText(letter)).length - 80) * 0.02).toFixed(2)}px`;
  const signature = document.createElement('strong'); signature.className = 'valentine-letter-sign';
  signature.textContent = valentineLetterSignature(cardAuthor(letter));
  content.append(copy, signature);
  page.appendChild(content);

  // The mockup labels this block "АНГАР · РЕАКЦИЯ": the pilot's answer to the letter.
  const reaction = document.createElement('section'); reaction.className = 'valentine-reaction';
  const reactionTitle = document.createElement('strong'); reactionTitle.textContent = text('АНГАР · РЕАКЦИЯ', 'HANGAR · REACTION');
  const reactionLine = document.createElement('p');
  reactionLine.textContent = cardReaction(letter) || text('В Гараже пока молчат.', 'Quiet in the Garage for now.');
  reaction.append(reactionTitle, reactionLine);

  section.append(heading, nav, page, reaction);
  host.appendChild(section);
}

export function openValentineEventModal() {
  if (typeof document === 'undefined') return;
  // Ёлка rule: before the music box exists for this player there is no garage
  // surface to open — the modal itself stays unreachable.
  const nowMs = raidNowMs();
  if (!valentineGarageVisibility(nowMs).visible) return;
  const modal = document.getElementById('valentine-modal');
  if (!modal) return;
  modal.hidden = false; // open first: a render failure must not brick the dialog
  refreshValentineUi();
}

export function closeValentineEventModal() {
  if (typeof document === 'undefined') return;
  const modal = document.getElementById('valentine-modal');
  if (modal) modal.hidden = true;
}

function valentineGarageButtonEls() {
  if (typeof document === 'undefined') return {};
  return {
    button: document.getElementById('valentine-garage-button'),
    label: document.getElementById('valentine-garage-label'),
    progress: document.getElementById('valentine-garage-progress'),
    pending: document.getElementById('valentine-garage-pending')
  };
}

// Ёлка visibility rule: the February event is completely silent in the garage
// until the player finds the music box. No bar, no hint, no archive, no count.
// `visible` gates every garage surface; `pending` is the non-interactive
// «Дед готовит сюрприз» line shown between the intro dialogue and the display.
function valentineGarageVisibility(nowMs) {
  const calendar = februaryCalendar(VALENTINE_CYCLE_YEAR, nowMs);
  const afterEvent = calendar.period === 'after_event';
  const quietWindow = !enabled() || calendar.period === 'before_download' || calendar.period === 'download_only';
  const state = story();
  const boxStage = !!(state.ok && state.stage && state.stage !== 'none');
  const visible = boxStage && (afterEvent || !quietWindow);
  const pending = visible && !afterEvent && state.stage === 'surprise_pending';
  return { calendar, afterEvent, quietWindow, state, boxStage, visible, pending };
}


// --- Garage showcase: the approved mockup scene -----------------------------
// A bottom-anchored 848x1264 stage (the mockup's own art ratio) inside a shorter
// window, so the truck and the stand stay exactly where the mockup put them
// while the frame fits the garage column. Purely presentational and pointer-
// transparent; the bar keeps every action.
let sceneRefs = null;

function buildValentineScene(host) {
  const stage = document.createElement('div'); stage.className = 'vs-stage';
  const bg = document.createElement('img'); bg.className = 'vs-bg';
  bg.src = getValentineAssetUrl('hangar'); bg.alt = ''; bg.decoding = 'async';
  const glow = document.createElement('div'); glow.className = 'vs-glow';
  const truck = document.createElement('div'); truck.className = 'vs-truck';
  const truckImg = document.createElement('img');
  truckImg.src = getValentineAssetUrl('truck_stage_0'); truckImg.alt = ''; truckImg.decoding = 'async';
  truck.appendChild(truckImg);
  const stand = document.createElement('div'); stand.className = 'vs-stand';
  const standImg = document.createElement('img');
  standImg.src = getValentineAssetUrl('stand'); standImg.alt = ''; standImg.decoding = 'async';
  const gifts = document.createElement('div'); gifts.className = 'vs-gifts';
  const giftEls = new Map();
  SCENE_STAND_GIFTS.forEach(([id, x, y, w, h], index) => {
    const baseline = index < 12 ? sceneShelfBaseline(x) : y + h / 2 + 1.6;
    const contact = document.createElement('span'); contact.className = 'vs-gift-contact';
    contact.style.left = `${x}%`; contact.style.top = `${baseline}%`;
    contact.style.width = `${w * 1.35}%`; contact.style.height = '1.4%';
    const art = document.createElement('img'); art.className = 'vs-gift';
    art.src = getValentineAssetUrl(id); art.alt = ''; art.decoding = 'async';
    art.style.left = `${x}%`; art.style.top = `${baseline}%`;
    art.style.width = `${w}%`; art.style.height = `${h}%`;
    art.style.setProperty('--gift-delay', `${(index % 7) * 0.23}s`);
    art.hidden = true; contact.hidden = true;
    gifts.append(contact, art);
    giftEls.set(id, { art, contact });
  });
  stand.append(standImg, gifts);
  const vignette = document.createElement('div'); vignette.className = 'vs-vignette';
  stage.append(bg, glow, truck, stand, vignette);
  if (typeof host.replaceChildren === 'function') host.replaceChildren();
  else host.textContent = '';
  host.appendChild(stage);
  return { stage, truckImg, truckStage: -1, giftEls };
}

function updateValentineScene(refs, owned) {
  for (const [id, el] of refs.giftEls) {
    const shown = owned.has(id);
    el.art.hidden = !shown; el.contact.hidden = !shown;
  }
  const stage = valentineTruckStage(owned.size);
  if (refs.truckStage !== stage) {
    refs.truckImg.src = getValentineAssetUrl(`truck_stage_${stage}`);
    refs.truckStage = stage;
  }
}

// Visible only for the active showcase: after the box is found, inside the UTC
// window, with the verified pack in hand. The archive and the pre-box garage
// stay silent, exactly like the ёлка.
export function applyValentineGarageScene() {
  if (typeof document === 'undefined') return false;
  const host = document.getElementById('garage-valentine-scene');
  const root = typeof document.documentElement !== 'undefined' ? document.documentElement : null;
  if (!host) { root?.setAttribute('data-valentine-scene', '0'); return false; }
  const nowMs = raidNowMs();
  const calendar = februaryCalendar(VALENTINE_CYCLE_YEAR, nowMs);
  const state = story();
  const show = enabled() && state.ok && state.stage === 'active'
    && calendar.period !== 'after_event' && getValentinePackStatus().state === 'ready';
  if (!show) {
    host.hidden = true;
    if (sceneRefs && sceneRefs.host === host) sceneRefs = null;
    if (typeof host.replaceChildren === 'function') host.replaceChildren();
    else host.textContent = '';
    root?.setAttribute('data-valentine-scene', '0');
    return false;
  }
  if (!sceneRefs || sceneRefs.host !== host) {
    sceneRefs = { host, ...buildValentineScene(host) };
  }
  const { result } = collection();
  updateValentineScene(sceneRefs, new Set(result.ok ? result.ids : []));
  host.hidden = false;
  root?.setAttribute('data-valentine-scene', '1');
  return true;
}

export function refreshValentineUi() {
  // The garage showcase is independent of the dialog body; a render failure
  // there must never take the rest of the event UI down.
  try { applyValentineGarageScene(); } catch (ignored) { /* presentational only */ }
  // `garage-valentine-banner` is the body of the #valentine-modal dialog; the
  // garage bar (#valentine-garage-button) and the static pending line are the
  // only always-visible surfaces. Ёлка rule: nothing shows before the player
  // finds the music box; the quiet preload windows stay silent too.
  const host = typeof document === 'undefined' ? null : document.getElementById('garage-valentine-banner');
  if (!host) return;
  // Thresholds can be crossed offline (or in another tab) and the archive lock
  // can arrive while a trail is worn, so this pass runs before anything draws.
  try { syncValentineTrailRewards(); } catch (ignored) { /* a grant failure must not block the dialog */ }
  try { dropArchivedValentineTrail(); } catch (ignored) { /* cosmetic cleanup is best-effort */ }
  host.replaceChildren();
  syncValentineTabs(false);
  const nowMs = raidNowMs();
  const { calendar, afterEvent, quietWindow, state, visible, pending } = valentineGarageVisibility(nowMs);
  const { button, label, progress, pending: pendingEl } = valentineGarageButtonEls();
  if (pendingEl) pendingEl.hidden = !pending;
  const artifactStage = state.ok && state.stage === 'artifact_found';
  const { row: valentineGarageRow, button: valentineMusicBtn, art: valentineMusicArt } = valentineMusicEls();
  if (button) {
    button.hidden = !visible || pending;
    if (valentineGarageRow) valentineGarageRow.hidden = button.hidden;
    if (label) {
      label.textContent = artifactStage
        ? text('Поговорить с дедом о Находке', 'Talk to the Old Man about the Find')
        : text('Любовь, почта и монстры', 'Love, Mail and Monsters');
    }
    button.setAttribute('aria-label', artifactStage
      ? text('Поговорить с дедом о Находке', 'Talk to the Old Man about the Find')
      : afterEvent
        ? text('Открыть архив февральского события', 'Open the February event archive')
        : text('Открыть событие «Любовь, почта и монстры»', 'Open the Love, Mail and Monsters event'));
  }
  const musicReady = !afterEvent && state.ok && state.stage === 'active'
    && getValentinePackStatus().state === 'ready';
  if (valentineMusicBtn) {
    valentineMusicBtn.hidden = !musicReady;
    if (musicReady && valentineMusicArt) {
      const artUrl = getValentineAssetUrl(VALENTINE_FIRST_GIFT);
      if (artUrl && valentineMusicArt.src !== artUrl) valentineMusicArt.src = artUrl;
    }
    if (!musicReady && valentineMusicOn) stopValentineMusic();
    updateValentineMusicState();
  }
  if (afterEvent) {
    if (valentineMusicBtn) valentineMusicBtn.hidden = true;
    if (!visible) { if (progress) progress.textContent = ''; return; }
    if (progress) progress.textContent = text('Архив', 'Archive');
    const addArchiveText = (value, tag = 'p') => {
      const node = document.createElement(tag); node.textContent = value; host.appendChild(node); return node;
    };
    addArchiveText(text('Архив февральского события', 'February event archive'), 'strong');
    const stored = readValentineProgress(profileStorage);
    const bucket = stored.ok ? stored.data.years[String(VALENTINE_CYCLE_YEAR)] : null;
    const trails = valentineTrailSouvenirArchive({ nowMs, trailIds: bucket?.trailSouvenirs });
    const selectedTrailId = bucket?.selectedTrailId;
    if (bucket?.completedAt) {
      addArchiveText(text('Прислали безымянного водителя, и тот увёз грузовик с подарками. Дед подозревает, что через год монстры снова его разобьют.',
        'They sent an unnamed driver, who took the gift truck away. The Old Man suspects the monsters will wreck it again next year.'));
      addArchiveText(text('Открытые следы доступны для одноразового выбора через «Облик» — сейчас или позже, без срока. Выбранный след не надевается автоматически; остальные открытые следы остаются в архиве только для просмотра. Если открытых следов нет, окна выбора не будет.',
        'Unlocked trails are available for a one-time choice through Appearance, now or later, with no deadline. The selected trail is not equipped automatically; other unlocked trails remain view-only in the archive. If no trails were unlocked, no choice is offered.'));
    }
    if (trails?.length) {
      const titles = trails.map(id => {
        const reward = VALENTINE_TRAIL_REWARDS.find(item => item.id === id);
        const label = reward ? text(reward.titleRu, reward.titleEn) : id;
        return id === selectedTrailId ? `${label} · ${text('выбрано', 'selected')}` : label;
      });
      addArchiveText(titles.join(' · '));
    } else addArchiveText(text('Следов-сувениров пока нет.', 'No trail souvenirs recorded.'));
    return;
  }
  // Ёлка silence: no bar, no hint, not even an empty progress line before the
  // box is found (or outside the window / while the event is disabled).
  if (quietWindow || !visible) { if (progress) progress.textContent = ''; return; }
  const addText = (value, tag = 'p') => {
    const node = document.createElement(tag);
    node.textContent = value;
    host.appendChild(node);
    return node;
  };
  const status = getValentinePackStatus();
  if (progress) {
    if (artifactStage) {
      progress.textContent = '';
    } else if (status.state !== 'ready') {
      progress.textContent = status.state === 'loading' ? text('Загрузка…', 'Loading…') : text('Недоступно', 'Unavailable');
    } else {
      // The bar is a way in, not a dashboard: no counter text on the button.
      progress.textContent = '';
    }
  }
  // The dialog header already carries the event name (#valentine-modal-title),
  // so the body starts with the stage itself instead of repeating the title.
  if (status.state !== 'ready') {
    addText(status.state === 'loading' ? text('Загружаются ресурсы события…', 'Loading event content…')
      : text('Содержимое события пока недоступно.', 'Event content is currently unavailable.'));
    const load = document.createElement('button');
    load.type = 'button'; load.textContent = text('Повторить загрузку', 'Retry download');
    load.addEventListener('click', () => { void ensureValentinePack().then(() => refreshValentineUi()); });
    host.appendChild(load);
    return;
  }
  if (!state.ok) { addText(text('Не удалось прочитать прогресс профиля.', 'Could not read profile progress.')); return; }
  if (state.stage === 'none') {
    addText(text('Ищи первую находку в обычном рейде.', 'Find the first event item in a normal raid.'));
    return;
  }
  if (state.stage === 'artifact_found') {
    addText(text('Музыкальная шкатулка', 'Music box'), 'strong');
    addText(text('— Дай-ка шкатулку.', '— Let me see the music box.'));
    addText(text('Дед открывает её и прислушивается к мелодии.', 'The Old Man opens it and listens to the melody.'));
    addText(text('— Хм. Музыка ничего. Я не впечатлён — просто проверю, откуда она взялась. Пойду на разведку.', '— Hmm. Not bad. I am not impressed — I am just checking where it came from. I will scout ahead.'));
    const talk = document.createElement('button'); talk.type = 'button';
    talk.textContent = text('Договорились!', 'All right!');
    talk.addEventListener('click', () => { completeValentineIntro(); });
    host.appendChild(talk);
    return;
  }
  if (state.stage === 'surprise_pending') {
    addText(text('Новости с разведки', 'Scouting report'), 'strong');
    addText(text('— Разведка удалась. Нашёл разбитый почтовый грузовик: монстры полезли за подарками и разворотили его.', '— Scouting went well. I found a wrecked mail truck: the monsters went after the gifts and tore it apart.'));
    addText(text('— Он вёз почту ко Дню святого Валентина. Мы с пилотами займёмся грузовиком.', '— It was carrying Valentine mail. The pilots and I will take care of the truck.'));
    addText(text('— А ты поищи остальные подарки. На стенде явно больше одного места.', '— You look for the other gifts. There is clearly room for more than one on the display.'));
    const activate = document.createElement('button'); activate.type = 'button';
    activate.textContent = text('Посмотреть витрину', 'View the display');
    activate.addEventListener('click', () => { activateValentineGarageDisplay(); });
    host.appendChild(activate);
    return;
  }
  const complete = isPlayerValentineComplete();
  const { catalog, result } = collection();
  const cards = readValentineCardIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog: cardCatalog() });
  const ids = result.ok ? result.ids : [];
  const letters = cards.ok ? cards.ids.length : 0;
  syncValentineTabs(true, { gifts: ids.length, letters });
  if (valentineTab === 'gifts') renderValentineGiftsTab(host, { catalog, ids });
  else if (valentineTab === 'letters') renderValentineLettersTab(host, { cards, gifts: ids.length });
  else renderValentineShowcaseTab(host, { ids, letters, complete, nowMs });
}

export function onValentineGarageEntered() {
  if (!isValentineEventWindow()) return false;
  const state = story();
  if (!state.ok || state.stage !== 'surprise_pending') { refreshValentineUi(); return false; }
  const activated = activateValentineGarageDisplay();
  refreshValentineUi();
  return activated;
}

function scheduleValentineBoundaries() {
  if (UI_TIMER) clearTimeout(UI_TIMER);
  const nowMs = raidNowMs(), dates = februaryDates(VALENTINE_CYCLE_YEAR);
  const next = [dates.downloadAt, dates.eventAt, dates.activeWeekEndsAt, dates.voluntaryCompletionAt, dates.eventEndsAt]
    .find(boundary => boundary > nowMs);
  if (!next) { UI_TIMER = 0; return; }
  const delay = Math.min(0x7fffffff, Math.max(1000, next - nowMs + 50));
  UI_TIMER = setTimeout(() => {
    UI_TIMER = 0;
    const current = raidNowMs();
    if (current >= next) {
      refreshValentineUi();
      hooks.onCalendarChanged?.();
    }
    scheduleValentineBoundaries();
  }, delay);
}

export function initValentineEvent() {
  if (typeof document !== 'undefined') {
    const garageButton = document.getElementById('valentine-garage-button');
    if (garageButton && !garageButton.dataset.bound) {
      garageButton.dataset.bound = '1';
      garageButton.addEventListener('click', () => openValentineEventModal());
    }
    const modal = document.getElementById('valentine-modal');
    if (modal && !modal.dataset.bound) {
      modal.dataset.bound = '1';
      document.getElementById('valentine-close')?.addEventListener('click', () => closeValentineEventModal());
      modal.addEventListener('click', event => { if (event.target === modal) closeValentineEventModal(); });
      const musicButton = document.getElementById('valentine-music-btn');
      if (musicButton && !musicButton.dataset.bound) {
        musicButton.dataset.bound = '1';
        musicButton.addEventListener('click', () => { toggleValentineMusic(); });
      }
      const tabs = document.getElementById('valentine-tabs');
      if (tabs && !tabs.dataset.bound) {
        tabs.dataset.bound = '1';
        tabs.addEventListener('click', event => {
          const btn = event.target?.closest?.('[data-valentine-tab]');
          if (!btn) return;
          setValentineDialogTab(btn.dataset.valentineTab);
        });
      }
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !modal.hidden) closeValentineEventModal();
      });
    }
  }
  if (typeof window !== 'undefined' && enabled()) {
    initValentinePackLoader();
    window.addEventListener('raid:valentine-pack-status', () => { refreshValentineUi(); hooks.onCalendarChanged?.(); });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('raid:profile-switched', refreshValentineUi);
    if (typeof window !== 'undefined') window.addEventListener('storage', event => {
      if (event.key === null || event.key === profileStorage.key(PROGRESS_KEY)) refreshValentineUi();
    });
  }
  refreshValentineUi();
  scheduleValentineBoundaries();
}

// Post-event projection deliberately exposes trail souvenirs only; gifts,
// letters, scene assets and event progress are never copied into an archive.
// --- Debug seeding (debug builds only) -------------------------------------
// The developer panel sets an exact February collection and letter count.
// Gifts go in catalog order with the music box first, so the written profile
// stays a valid one; letters exist only on top of the full collection, as the
// drop contract requires. Completion is cleared because the sliders describe a
// fresh state, not a finished event.
export function applyDevValentineProgress({ gifts = 0, cards = 0 } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  const giftIds = valentineGiftIds(getValentinePackCatalog());
  const cardIds = valentineCardIds(getValentineCardCatalog());
  if (!giftIds || !cardIds) return { ok: false, reason: 'pack_unavailable' };
  const ordered = [VALENTINE_FIRST_GIFT, ...[...giftIds].filter(id => id !== VALENTINE_FIRST_GIFT)];
  const wantGifts = Math.max(0, Math.min(ordered.length, Math.trunc(Number(gifts) || 0)));
  const wantCards = wantGifts === ordered.length
    ? Math.max(0, Math.min(cardIds.size, Math.trunc(Number(cards) || 0)))
    : 0;
  const progress = readValentineProgress(profileStorage);
  if (!progress.ok) return progress;
  if (typeof profileStorage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const bucket = { ...(progress.data.years[String(VALENTINE_CYCLE_YEAR)] || {}) };
  const letters = [...cardIds].slice(0, wantCards);
  bucket.collected = ordered.slice(0, wantGifts);
  bucket.stage = wantGifts > 0 ? 'active' : 'none';
  bucket.cards = letters;
  // Seeded letters arrive already read: opening the garage must not queue 29
  // unread radio messages on top of whatever the tester wants to look at.
  bucket.shownCards = letters;
  delete bucket.completedAt;
  delete bucket.selectedTrailId;
  progress.data.years[String(VALENTINE_CYCLE_YEAR)] = bucket;
  try { profileStorage.setItem(PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  refreshValentineUi();
  return { ok: true, gifts: wantGifts, cards: wantCards };
}

export function readDevValentineProgress() {
  const pack = getValentinePackStatus();
  const { result } = collection();
  const cards = readValentineCardIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog: cardCatalog() });
  return { pack: pack.state, gifts: result.ok ? result.ids.length : 0, cards: cards.ok ? cards.ids.length : 0 };
}

export function valentineTrailSouvenirArchive({ nowMs = raidNowMs(), trailIds = [] } = {}) {
  return readValentineTrailArchive(VALENTINE_CYCLE_YEAR, nowMs, trailIds);
}

export { PROGRESS_KEY as VALENTINE_PROGRESS_STORAGE_KEY };
