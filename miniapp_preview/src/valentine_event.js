// February 2027 runtime. The production switch remains deliberately off;
// only the isolated sandbox preview can exercise drops before release approval.
import { profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { CLASS_BY_ID, isClassUnlocked, pilotArtPath } from './config_data.js';
import { VALENTINE_FIRST_GIFT, activateValentineDisplay, completeValentineEvent, completeValentineIntroduction,
  februaryCalendar, februaryDates, markValentineCardCommsShown, readPendingValentineCardComms,
  readValentineCardIds, readValentineCollectedIds, readValentineProgress, readValentineTrailArchive,
  readValentineStory, recordValentineArtifact, recordValentineCard,
  recordValentineGift, recordValentineSpecialKill, valentineCardIds, valentineGiftIds } from '../holiday_foundation/valentine.mjs';
import { VALENTINE_CYCLE_YEAR, ensureValentinePack, getValentineAssetUrl,
  getValentineCardCatalog, getValentinePackCatalog, getValentinePackStatus,
  initValentinePackLoader, isValentineDevelopmentPreview } from './valentine_pack.mjs';

export const VALENTINE_RELEASE_ENABLED = false;
const PROGRESS_KEY = 'raid:valentine:v1';
let hooks = {};
let UI_TIMER = 0;

export function registerValentineHooks(next) { hooks = { ...hooks, ...(next || {}) }; }
function progressChanged() { hooks.onProgressChanged?.(); refreshValentineUi(); }

function enabled() { return VALENTINE_RELEASE_ENABLED || isValentineDevelopmentPreview(); }
export function isValentineEventWindow(nowMs = Date.now()) {
  return enabled() && februaryCalendar(VALENTINE_CYCLE_YEAR, nowMs).canDropOrCollectLoot;
}
export function isValentinePackWindow(nowMs = Date.now()) {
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
  canSpawn = true, runState = null, rng = Math.random, nowMs = Date.now() } = {}) {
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
export function collectValentineBoardLoot(loot, { nowMs = Date.now() } = {}) {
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

export function isValentineLootCollectible(loot, nowMs = Date.now()) {
  return isValentineEventWindow(nowMs) && getValentinePackStatus().state === 'ready'
    && loot?.year === VALENTINE_CYCLE_YEAR && ['gift', 'card'].includes(loot?.kind);
}
export function valentineBoardArtUrl(loot) {
  if (!isValentineLootCollectible(loot)) return '';
  return loot?.kind === 'gift' ? getValentineAssetUrl(loot.id)
    : loot?.kind === 'card' ? getValentineAssetUrl('envelope') : '';
}
export function valentineBoardLabel(loot, nowMs = Date.now()) {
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
export function completeValentineVoluntarily({ nowMs = Date.now() } = {}) {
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
export function refreshValentineUi() {
  const host = typeof document === 'undefined' ? null : document.getElementById('garage-valentine-banner');
  if (!host) return;
  host.replaceChildren();
  const nowMs = Date.now();
  const calendar = februaryCalendar(VALENTINE_CYCLE_YEAR, nowMs);
  if (calendar.period === 'after_event') {
    host.hidden = false;
    host.replaceChildren();
    const addArchiveText = (value, tag = 'p') => {
      const node = document.createElement(tag); node.textContent = value; host.appendChild(node); return node;
    };
    addArchiveText(text('Архив февральского события', 'February event archive'), 'strong');
    const progress = readValentineProgress(profileStorage);
    const bucket = progress.ok ? progress.data.years[String(VALENTINE_CYCLE_YEAR)] : null;
    const trails = valentineTrailSouvenirArchive({ nowMs, trailIds: bucket?.trailSouvenirs });
    if (trails?.length) addArchiveText(trails.join(' · '));
    else addArchiveText(text('Следов-сувениров пока нет.', 'No trail souvenirs recorded.'));
    return;
  }
  if (!enabled() || calendar.period === 'before_download') { host.hidden = true; return; }
  host.hidden = false;
  const addText = (value, tag = 'p') => {
    const node = document.createElement(tag);
    node.textContent = value;
    host.appendChild(node);
    return node;
  };
  const status = getValentinePackStatus();
  const state = story();
  const title = text('Февральское событие', 'February event');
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
    addText(text('Музыкальный ларец найден. Поговори со Стариком.', 'The music box is found. Talk to the Old Man.'));
    const talk = document.createElement('button'); talk.type = 'button';
    talk.textContent = text('Поговорить', 'Talk');
    talk.addEventListener('click', () => { completeValentineIntro(); });
    host.appendChild(talk);
    return;
  }
  if (state.stage === 'surprise_pending') {
    addText(text('Сюрприз ждёт в ангаре.', 'A surprise is waiting in the Garage.'));
    const activate = document.createElement('button'); activate.type = 'button';
    activate.textContent = text('Открыть витрину', 'Open display');
    activate.addEventListener('click', () => { activateValentineGarageDisplay(); });
    host.appendChild(activate);
    return;
  }
  if (isPlayerValentineComplete()) {
    addText(text('Ты завершил событие. Уже выпавшую находку можно забрать до глобального срока.',
      'You completed the event. Existing board finds remain collectible until the global cutoff.'));
  } else if (calendar.canVoluntarilyComplete) {
    const finish = document.createElement('button'); finish.type = 'button';
    finish.textContent = text('Завершить событие', 'Complete event');
    finish.addEventListener('click', () => { completeValentineVoluntarily({ nowMs: Date.now() }); });
    host.appendChild(finish);
  }
  const { catalog, result } = collection();
  const cards = readValentineCardIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog: cardCatalog() });
  const countText = result.ok ? text(`Подарки: ${result.ids.length}/20`, `Gifts: ${result.ids.length}/20`)
    : text('Коллекция недоступна.', 'Collection unavailable.');
  addText(countText + (cards.ok ? text(` · Письма: ${cards.ids.length}`, ` · Letters: ${cards.ids.length}`) : ''));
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
  const nowMs = Date.now(), dates = februaryDates(VALENTINE_CYCLE_YEAR);
  const next = [dates.downloadAt, dates.eventAt, dates.activeWeekEndsAt, dates.voluntaryCompletionAt, dates.eventEndsAt]
    .find(boundary => boundary > nowMs);
  if (!next) { UI_TIMER = 0; return; }
  const delay = Math.min(0x7fffffff, Math.max(1000, next - nowMs + 50));
  UI_TIMER = setTimeout(() => {
    UI_TIMER = 0;
    const current = Date.now();
    if (current >= next) {
      refreshValentineUi();
      hooks.onCalendarChanged?.();
    }
    scheduleValentineBoundaries();
  }, delay);
}

export function initValentineEvent() {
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
export function valentineTrailSouvenirArchive({ nowMs = Date.now(), trailIds = [] } = {}) {
  return readValentineTrailArchive(VALENTINE_CYCLE_YEAR, nowMs, trailIds);
}

export { PROGRESS_KEY as VALENTINE_PROGRESS_STORAGE_KEY };
