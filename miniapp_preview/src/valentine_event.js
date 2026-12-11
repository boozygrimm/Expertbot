// February 2027 runtime. VALENTINE_RELEASE_ENABLED is on; outside the
// release window the UTC calendar gates keep the event inert. Dev previews
// (localhost / 127.0.0.1 / *.e2b.app with window.__RAID_VALENTINE_PREVIEW__)
// can exercise it before release approval.
import { profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { CLASS_BY_ID, isClassUnlocked, pilotArtPath } from './config_data.js';
import { COSMETIC_TRAILS, readCosmeticsState, unlockCosmeticId } from './advent_cosmetics.js';
import { VALENTINE_FIRST_GIFT, activateValentineDisplay, completeValentineEvent, completeValentineIntroduction,
  februaryCalendar, februaryDates, markValentineCardCommsShown, readPendingValentineCardComms,
  readValentineCardIds, readValentineCollectedIds, readValentineProgress, readValentineTrailArchive,
  readValentineStory, recordValentineArtifact, recordValentineCard,
  recordValentineGift, recordValentineSpecialKill, recordValentineTrailSouvenir, valentineCardIds, valentineGiftIds } from '../holiday_foundation/valentine.mjs';
import { VALENTINE_CYCLE_YEAR, ensureValentinePack, getValentineAssetUrl,
  getValentineCardCatalog, getValentinePackCatalog, getValentinePackStatus,
  initValentinePackLoader, isValentineDevelopmentPreview } from './valentine_pack.mjs';
import { raidNowMs } from './dev_clock.js';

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
// Garage scene geometry — the whole showcase is one SVG pinned to the pack's
// own 768x1376 background art, so every layer lands on the painted cabinet by
// construction (cabinet.webp 735x1218 is drawn at 0.68 scale over the painted
// silhouette; velvet.webp shares the exact box). Gifts stand on the shelf
// boards measured off cabinet.webp (art y), the truck waits on the hangar
// floor and repairs itself stage by stage as gifts are collected.
const GARAGE_ART = { w: 768, h: 1376 };
const GARAGE_LAYER = { cabinetX: 131, cabinetY: 520, cabinetW: 500, cabinetH: 828, scale: 0.68 };
const GARAGE_SCENE_COLS = [195, 280, 365, 450, 535]; // cabinet art x of the five shelf slots
const GARAGE_SCENE_ROWS = [272, 548, 768, 968];        // cabinet art y of the four shelf boards
export const GARAGE_SCENE_GIFTS = [
  ['val_fire_rose', 0, 0], ['val_fire_lantern', 1, 0], ['val_fire_clockwork', 2, 0],
  ['val_fire_chocolates', 3, 0], ['val_fire_mittens', 4, 0],
  ['val_air_balloon', 0, 1], ['val_air_bird', 1, 1], ['val_air_radios', 2, 1],
  ['val_air_compass', 3, 1], ['val_air_kite', 4, 1],
  ['val_earth_bouquet', 0, 2], ['val_earth_teddy', 1, 2], ['val_earth_ring', 2, 2],
  ['val_earth_cookies', 3, 2], ['val_earth_cushion', 4, 2],
  ['val_water_pearl', 0, 3], ['val_water_shell_box', 1, 3], ['val_water_globe', 2, 3],
  ['val_water_mugs', 3, 3], ['val_water_mirror', 4, 3],
];
const GARAGE_SCENE_CUSHION = { w: 57, h: 23 };
const GARAGE_SCENE_GIFT = { size: 72, sink: 12 };
const GARAGE_SCENE_TRUCK = { x: 267, y: 1220, w: 235, h: 150 };
const GARAGE_SCENE_SVG_NS = 'http://www.w3.org/2000/svg';

// Gift count → repair stage from the story stops, and always at least the
// wrecked stage: the truck is part of the scene from the very first gift.
export function valentineTruckStage(gifts) {
  let stage = 0;
  for (const stop of TRUCK_STOPS) if (gifts >= stop.gifts) stage = stop.stage;
  return stage;
}
// Cabinet-art coordinates → the 768x1376 background space.
function garageScenePoint(artX, artY) {
  return {
    x: GARAGE_LAYER.cabinetX + artX * GARAGE_LAYER.scale,
    y: GARAGE_LAYER.cabinetY + artY * GARAGE_LAYER.scale,
  };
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

export function getValentineTrailRewardProgress() {
  const { result } = collection();
  const cards = readValentineCardIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog: cardCatalog() });
  const progress = readValentineProgress(profileStorage);
  const bucket = progress.ok ? progress.data.years[String(VALENTINE_CYCLE_YEAR)] || {} : {};
  const selectedTrailId = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  return VALENTINE_TRAIL_REWARDS.map(reward => {
    const current = reward.metric === 'gifts' ? (result.ok ? result.ids.length : 0) : (cards.ok ? cards.ids.length : 0);
    return { ...reward, current, percent: Math.min(100, Math.round(current / reward.threshold * 100)),
      ready: current >= reward.threshold, selected: selectedTrailId === reward.id,
      owned: readCosmeticsState().unlocked.includes(reward.id) };
  });
}

export function chooseValentineTrailReward(id) {
  const afterGlobalEnd = februaryCalendar(VALENTINE_CYCLE_YEAR, raidNowMs()).period === 'after_event';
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
function appendValentineTruck(host, giftCount) {
  const stop = getValentineTruckMilestone(giftCount);
  if (!stop) return;
  const section = document.createElement('section'); section.className = 'valentine-truck-progress';
  const image = document.createElement('img');
  image.src = getValentineAssetUrl(`truck_stage_${stop.stage}`);
  image.alt = text(`Почтовый грузовик · этап ${stop.stage + 1} из 7`, `Mail truck · stage ${stop.stage + 1} of 7`);
  image.decoding = 'async';
  const caption = document.createElement('p'); caption.textContent = text(stop.ru, stop.en);
  section.append(image, caption); host.appendChild(section);
}

function appendValentineTrailRewards(host) {
  const section = document.createElement('section'); section.className = 'valentine-trail-rewards';
  const heading = document.createElement('strong'); heading.textContent = text('Награды · следы пальца', 'Rewards · combat trails');
  const complete = isPlayerValentineComplete() || februaryCalendar(VALENTINE_CYCLE_YEAR, raidNowMs()).period === 'after_event';
  const rewards = getValentineTrailRewardProgress();
  const selected = rewards.find(reward => reward.selected);
  const eligible = rewards.filter(reward => reward.ready);
  const intro = document.createElement('p'); intro.textContent = complete
    ? selected
      ? text('Выбран один сувенир. Остальные открытые следы остаются только в архиве.', 'One souvenir is selected. Other unlocked trails remain archive-only.')
      : eligible.length
        ? text('Событие завершено. Выбери один открытый след; выбор окончательный.', 'The event is complete. Choose one unlocked trail; the choice is final.')
        : text('Событие завершено, но открытых следов для выбора нет.', 'The event is complete, but no trails were unlocked to choose from.')
    : text('Прогресс копится за найденные подарки и подобранные валентинки. Достигнутые пороги откроют варианты для финального выбора.', 'Progress comes from collected gifts and picked-up letters. Reaching a threshold adds a choice for the final selection.');
  const list = document.createElement('div'); list.className = 'valentine-trail-reward-list';
  for (const reward of rewards) {
    const card = document.createElement('article'); card.className = 'valentine-trail-reward';
    const title = document.createElement('strong'); title.textContent = text(reward.titleRu, reward.titleEn);
    const description = document.createElement('p'); description.textContent = text(reward.descRu, reward.descEn);
    const current = Math.min(reward.current, reward.threshold);
    const progressText = document.createElement('span'); progressText.textContent = text(
      `${reward.metric === 'gifts' ? 'Подарки' : 'Валентинки'}: ${current}/${reward.threshold}`,
      `${reward.metric === 'gifts' ? 'Gifts' : 'Letters'}: ${current}/${reward.threshold}`,
    );
    const bar = document.createElement('progress'); bar.max = reward.threshold; bar.value = current;
    bar.setAttribute('aria-label', `${text(reward.titleRu, reward.titleEn)}: ${current}/${reward.threshold}`);
    const button = document.createElement('button'); button.type = 'button';
    if (reward.selected && reward.owned) { button.disabled = true; button.textContent = text('✓ Выбрано', '✓ Selected'); }
    else if (complete && reward.ready && !selected) {
      button.textContent = text('Выбрать этот след', 'Choose this trail');
      button.addEventListener('click', () => { chooseValentineTrailReward(reward.id); refreshValentineUi(); });
    } else if (complete && reward.ready) { button.disabled = true; button.textContent = text('Архив · только просмотр', 'Archive · view only'); }
    else if (reward.ready) { button.disabled = true; button.textContent = text('Открыто для финального выбора', 'Unlocked for final choice'); }
    else { button.disabled = true; button.textContent = text(`Ещё ${reward.threshold - reward.current}`, `${reward.threshold - reward.current} more`); }
    card.append(title, description, progressText, bar, button); list.appendChild(card);
  }
  section.append(heading, intro, list); host.appendChild(section);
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
  if (document.documentElement) document.documentElement.setAttribute('data-valentine-open', '1');
  refreshValentineUi();
}

export function closeValentineEventModal() {
  if (typeof document === 'undefined') return;
  const modal = document.getElementById('valentine-modal');
  if (modal) modal.hidden = true;
  if (document.documentElement) document.documentElement.setAttribute('data-valentine-open', '0');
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

function makeGarageSceneImage(svg, className, assetId, x, y, w, h, extra = {}) {
  const img = document.createElementNS(GARAGE_SCENE_SVG_NS, 'image');
  img.setAttribute('class', className);
  img.setAttribute('href', getValentineAssetUrl(assetId));
  img.setAttribute('x', String(Math.round(x)));
  img.setAttribute('y', String(Math.round(y)));
  img.setAttribute('width', String(Math.round(w)));
  img.setAttribute('height', String(Math.round(h)));
  for (const [key, value] of Object.entries(extra)) img.setAttribute(key, String(value));
  svg.appendChild(img);
  return img;
}

// The hangar wall for the active event: the pack's own illustration (arched
// hangar) with the detailed showcase cabinet covering the painted one, the
// velvet curtain inside, the collected gifts standing on their cushions and
// the mail truck mid-repair on the floor — its frame advances with the gift
// count, the same milestones as the story. Same visibility rules as the ёлка:
// box-owning players inside the window only, never after the event, and the
// scene yields while the modal is open. Purely presentational; taps go
// through the garage bar.
export function applyValentineGarageScene() {
  if (typeof document === 'undefined') return false;
  const host = document.getElementById('garage-valentine-overlay');
  if (!host) return false;
  const nowMs = raidNowMs();
  const calendar = februaryCalendar(VALENTINE_CYCLE_YEAR, nowMs);
  const state = story();
  const show = enabled() && state.ok && state.stage === 'active'
    && calendar.period !== 'after_event' && getValentinePackStatus().state === 'ready';
  if (!show) { host.hidden = true; return false; }
  if (!host.dataset.built) {
    host.textContent = '';
    host.replaceChildren?.();
    const svg = document.createElementNS(GARAGE_SCENE_SVG_NS, 'svg');
    svg.setAttribute('class', 'vgo-svg');
    svg.setAttribute('viewBox', `0 0 ${GARAGE_ART.w} ${GARAGE_ART.h}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    svg.setAttribute('aria-hidden', 'true');
    makeGarageSceneImage(svg, 'vgo-bg', 'background', 0, 0, GARAGE_ART.w, GARAGE_ART.h);
    makeGarageSceneImage(svg, 'vgo-cabinet', 'cabinet', GARAGE_LAYER.cabinetX, GARAGE_LAYER.cabinetY,
      GARAGE_LAYER.cabinetW, GARAGE_LAYER.cabinetH);
    makeGarageSceneImage(svg, 'vgo-velvet', 'velvet', GARAGE_LAYER.cabinetX, GARAGE_LAYER.cabinetY,
      GARAGE_LAYER.cabinetW, GARAGE_LAYER.cabinetH);
    for (const [id, col, row] of GARAGE_SCENE_GIFTS) {
      const surf = garageScenePoint(GARAGE_SCENE_COLS[col], GARAGE_SCENE_ROWS[row]);
      makeGarageSceneImage(svg, 'vgo-cushion', 'cushion',
        surf.x - GARAGE_SCENE_CUSHION.w / 2, surf.y - GARAGE_SCENE_CUSHION.h,
        GARAGE_SCENE_CUSHION.w, GARAGE_SCENE_CUSHION.h);
    }
    for (const [id, col, row] of GARAGE_SCENE_GIFTS) {
      const surf = garageScenePoint(GARAGE_SCENE_COLS[col], GARAGE_SCENE_ROWS[row]);
      const gift = makeGarageSceneImage(svg, 'vgo-gift', id,
        surf.x - GARAGE_SCENE_GIFT.size / 2, surf.y - GARAGE_SCENE_GIFT.sink - GARAGE_SCENE_GIFT.size,
        GARAGE_SCENE_GIFT.size, GARAGE_SCENE_GIFT.size, { 'data-gift-id': id });
      gift.style.display = 'none';
    }
    makeGarageSceneImage(svg, 'vgo-truck', `truck_stage_0`,
      GARAGE_SCENE_TRUCK.x, GARAGE_SCENE_TRUCK.y, GARAGE_SCENE_TRUCK.w, GARAGE_SCENE_TRUCK.h);
    host.appendChild(svg);
    host.dataset.built = '1';
    host.dataset.truckStage = '0';
  }
  const owned = new Set(collection().result.ok ? collection().result.ids : []);
  for (const gift of host.querySelectorAll('.vgo-gift')) {
    gift.style.display = owned.has(gift.getAttribute('data-gift-id')) ? '' : 'none';
  }
  const stage = valentineTruckStage(owned.size);
  if (host.dataset.truckStage !== String(stage)) {
    const truck = host.querySelectorAll('.vgo-truck')[0];
    if (truck) truck.setAttribute('href', getValentineAssetUrl(`truck_stage_${stage}`));
    host.dataset.truckStage = String(stage);
  }
  host.hidden = false;
  return true;
}

export function refreshValentineUi() {
  // The hangar wall scene is independent of the modal body — build/toggle it
  // first, and never let it wedge the garage UI.
  try { applyValentineGarageScene(); } catch (ignored) { /* presentational only */ }
  // `garage-valentine-banner` is the body of the #valentine-modal dialog; the
  // garage bar (#valentine-garage-button) and the static pending line are the
  // only always-visible surfaces. Ёлка rule: nothing shows before the player
  // finds the music box; the quiet preload windows stay silent too.
  const host = typeof document === 'undefined' ? null : document.getElementById('garage-valentine-banner');
  if (!host) return;
  host.replaceChildren();
  const nowMs = raidNowMs();
  const { calendar, afterEvent, quietWindow, state, visible, pending } = valentineGarageVisibility(nowMs);
  const { button, label, progress, pending: pendingEl } = valentineGarageButtonEls();
  if (pendingEl) pendingEl.hidden = !pending;
  const artifactStage = state.ok && state.stage === 'artifact_found';
  if (button) {
    button.hidden = !visible || pending;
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
  if (afterEvent) {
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
      const count = collection().result;
      progress.textContent = count.ok ? text(`Подарки: ${count.ids.length}/20`, `Gifts: ${count.ids.length}/20`) : '';
    }
  }
  const title = text('Любовь, почта и монстры', 'Love, Mail and Monsters');
  addText(title, 'strong');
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
  if (isPlayerValentineComplete()) {
    addText(text('Ты завершил событие. Уже выпавшую находку можно забрать до глобального срока.',
      'You completed the event. Existing board finds remain collectible until the global cutoff.'));
    addText(text('Прислали безымянного водителя, и тот увёз грузовик с подарками. Дед подозревает, что через год монстры снова его разобьют.',
      'They sent an unnamed driver, who took the gift truck away. The Old Man suspects the monsters will wreck it again next year.'));
    addText(text('Открытые следы доступны для одноразового выбора через «Облик» — сейчас или позже, без срока. Выбранный след не надевается автоматически; остальные открытые следы остаются в архиве только для просмотра. Если открытых следов нет, окна выбора не будет.',
      'Unlocked trails are available for a one-time choice through Appearance, now or later, with no deadline. The selected trail is not equipped automatically; other unlocked trails remain view-only in the archive. If no trails were unlocked, no choice is offered.'));
  } else if (calendar.canVoluntarilyComplete) {
    const finish = document.createElement('button'); finish.type = 'button';
    finish.textContent = text('Завершить событие', 'Complete event');
    finish.addEventListener('click', () => { completeValentineVoluntarily({ nowMs: raidNowMs() }); });
    host.appendChild(finish);
  }
  const { catalog, result } = collection();
  const cards = readValentineCardIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog: cardCatalog() });
  const countText = result.ok ? text(`Подарки: ${result.ids.length}/20`, `Gifts: ${result.ids.length}/20`)
    : text('Коллекция недоступна.', 'Collection unavailable.');
  addText(countText + (cards.ok ? text(` · Письма: ${cards.ids.length}`, ` · Letters: ${cards.ids.length}`) : ''));
  if (result.ok) appendValentineTruck(host, result.ids.length);
  appendValentineTrailRewards(host);
  const details = document.createElement('details');
  const summary = document.createElement('summary'); summary.textContent = text('Коллекция', 'Collection');
  const list = document.createElement('p');
  list.textContent = result.ok && catalog ? result.ids.map(id => giftName(catalog, id)).join(' · ') : text('Данные недоступны.', 'Data unavailable.');
  details.append(summary, list); host.appendChild(details);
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
export function valentineTrailSouvenirArchive({ nowMs = raidNowMs(), trailIds = [] } = {}) {
  return readValentineTrailArchive(VALENTINE_CYCLE_YEAR, nowMs, trailIds);
}

export { PROGRESS_KEY as VALENTINE_PROGRESS_STORAGE_KEY };
