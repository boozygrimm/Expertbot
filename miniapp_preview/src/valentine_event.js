// Unreleased February event. Its combat and story paths are isolated from the
// New Year tree; the release flag remains off while the remaining collection
// and profile synchronization work is completed.
import { profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { CLASS_BY_ID, CLASSES, isClassUnlocked, pilotArtPath } from './config_data.js';
import { getFestivePilotName, getFestivePilotNameFor } from './seasonal_event.js';
import { el } from './state_storage.js';
import {
  VALENTINE_FIRST_GIFT, activateValentineDisplay, completeValentineIntroduction,
  februaryDates, markValentineCardCommsShown, mergeValentineProgress, readPendingValentineCardComms,
  readValentineCardIds, readValentineCollectedIds, readValentineProgress, readValentineStory,
  recordValentineArtifact, recordValentineCard, recordValentineGift, recordValentineSpecialKill, valentineCardIds, valentineGiftIds,
} from '../holiday_foundation/valentine.mjs';
import { getValentineLightStatus } from '../holiday_foundation/valentine_lights.mjs';
import { createValentineLightRig } from './valentine_lighting.js';
import {
  VALENTINE_CYCLE_YEAR, ensureValentinePack, getValentineAssetText, getValentineAssetUrl,
  getValentineCardCatalog, getValentinePackCatalog, getValentinePackStatus, initValentinePackLoader, isValentineDevelopmentPreview,
} from './valentine_pack.mjs';

// Deliberately false: the February event must not be released or started now.
export const VALENTINE_RELEASE_ENABLED = false;
let hooks = {};
let modalOpen = false, modalFocus = null, modalStoryKind = '', renderVersion = 0;
let garageRenderVersion = 0, garageSignature = '';
let boundMusicUrl = '', pendingGarageEntry = false;
let selectedCardPilot = '', modalTab = 'gifts';

export function registerValentineHooks(next) { hooks = { ...hooks, ...(next || {}) }; }
export function isValentineModalOpen() { return modalOpen; }
function enabled() { return VALENTINE_RELEASE_ENABLED || isValentineDevelopmentPreview(); }
function inAgreedWindow() {
  const now = Date.now(), dates = februaryDates(VALENTINE_CYCLE_YEAR);
  return now >= dates.eventAt && now < dates.eventWindowEndsAt;
}
export function isValentineEventWindow() { return enabled() && inAgreedWindow(); }
function story() { return readValentineStory(profileStorage, { year: VALENTINE_CYCLE_YEAR }); }
function hasActiveDisplay() { const value = story(); return value.ok && value.stage === 'active'; }
function words() {
  return isEn() ? {
    title: 'February event', gifts: n => `Gifts: ${n} / 20`, loading: 'Preparing the display…',
    unavailable: 'Display unavailable. Tap to retry.', memory: 'Not saved offline yet.',
    music: 'Toggle the music box soundtrack', close: 'Close event display',
    instruction: 'Select a found gift to see its name.', failed: 'Could not open the display. Please try again.',
    askBanner: '🐚 Ask Old Man about the music box', askHint: 'You found it in the Portal.',
    pendingBanner: '🔎 Old Man is scouting…', pendingHint: 'Come back to the Garage later.',
    askTitle: 'The music box', speaker: 'Old Man · Chief Mechanic',
    askLines: [
      '— A seashell! Let me see… Why, it’s a music box!',
      'Old Man opens the box and listens to its tune.',
      '— Lovely tune! But what is a thing like this doing in the Portal? I doubt the monsters are putting on concerts.',
      '— Leave it with me, Commander. I’ll scout around. Come back to the Garage next time and I’ll tell you what I found!',
    ],
    agree: 'Sounds good!', reportTitle: 'News from the Portal',
    reportLines: [
      '— I found out what happened, Commander! Monsters blew up a mail truck in the Portal and made off with the February 14 gifts. Hopeless romantics, the lot of them!',
      '— The pilots and I brought back the wreckage and made shelves for the gifts. Your music box is already in place. Bring back the rest and we’ll put them where they belong!',
    ],
    reportDone: 'See the gifts', saveFailed: 'Could not save progress. Please try again.',
    artifactDrop: '🐚 A music box fell onto the board! Tap to collect it.',
    artifactPicked: '🐚 A music box! Ask Old Man in the Garage.',
    giftDrop: name => `🎁 ${name} fell onto the board! Tap to collect it.`,
    giftPicked: (name, n) => `🎁 ${name} (${n}/20)`,
    giftComplete: 'All 20 gifts are back! Now look for Valentines for the pilots.',
    cardDrop: pilot => `✉️ A Valentine for ${pilot} is on the board! Tap to collect it.`,
    cardPicked: (pilot, author, text) => `✉️ ${author} → ${pilot}: “${text}”`,
    cardOwned: 'This Valentine has already been collected.',
    cardUnavailable: 'Valentine unavailable. It will stay on the board.',
    cardLabel: pilot => `Valentine for ${pilot}: tap to collect without an enemy turn`,
    cardsTitle: 'Valentines for the pilots', cardsHint: 'Find Valentines from the monsters in the Portal.',
    cardsCount: (have, all) => `${have} / ${all} found for unlocked pilots`,
    noCards: 'Select a pilot after finding a Valentine.', from: author => `From ${author}`,
    lootOwned: 'This gift has already been collected.', lootUnavailable: 'Gift unavailable. It will stay on the board.',
    lootLabel: name => `${name}: tap to collect without an enemy turn`,
    giftTab: '🎁 Gifts', lightTab: '💡 Hangar lights', lightTitle: 'Hangar lighting tasks',
    lightCount: (lit, total) => `${lit} / ${total} zones lit`,
    lightHint: 'Return gifts to turn on each fixture automatically. Regions count by the gift’s shelf, not where it dropped. These conditions are provisional.',
    lightPreview: 'Show the whole hangar', lightOn: 'Lights on', lightWaiting: 'Not yet lit',
    lightGiftGoal: n => `Return ${n} ${n === 1 ? 'gift' : 'gifts'}.`,
    lightRegionGoal: n => `Find gifts from ${n} different regions.`,
    lightZones: {
      display: ['Display spotlights', 'Two spotlights by the cabinet turn on.'],
      'left-gallery': ['Left gallery', 'The left gallery spotlight turns on.'],
      'right-gallery': ['Right gallery', 'The right gallery floodlight turns on.'],
      arch: ['Upper arch', 'The spotlights under the arch turn on.'],
      pillars: ['Side pillars', 'The floodlights by the pillars turn on.'],
      'upper-gallery': ['Far galleries', 'The gallery spotlights turn on.'],
      floor: ['Hangar floor', 'The floor floodlights turn on.'],
      finale: ['Heart on the floor', 'The central projector lights the heart.'],
    },
    region: { fire: 'Forge', air: 'Rift', earth: 'Forest', water: 'Temple' },
    svgTitle: 'Gift display', svgDescription: 'Collected gifts on the four shelves.',
  } : {
    title: 'Февральское событие', gifts: n => `Подарки: ${n} / 20`, loading: 'Готовим витрину…',
    unavailable: 'Витрина недоступна. Нажми, чтобы повторить.', memory: 'Пока не сохранено для игры без сети.',
    music: 'Включить или выключить мелодию шкатулки', close: 'Закрыть витрину',
    instruction: 'Нажми на найденный подарок, чтобы узнать его название.', failed: 'Не удалось открыть витрину. Попробуй ещё раз.',
    askBanner: '🐚 Спросить у Деда про шкатулку', askHint: 'Находка из Портала.',
    pendingBanner: '🔎 Дед отправился на разведку…', pendingHint: 'Загляни в Гараж позже.',
    askTitle: 'Музыкальная шкатулка', speaker: 'Дед · Старший механик',
    askLines: [
      '— Ого! Ракушка… Дай-ка поближе. Да это же музыкальная шкатулка!',
      'Дед открывает шкатулку и прислушивается к мелодии.',
      '— Красиво играет! Только откуда такая вещь в Портале? Не думаю, что монстры там концерты устраивают.',
      '— Оставь её мне, командир. Схожу на разведку. Загляни в Гараж в следующий раз — расскажу, что выяснил!',
    ],
    agree: 'Договорились!', reportTitle: 'Новости из Портала',
    reportLines: [
      '— Разузнал, командир! Монстры в Портале взорвали почтовую машину и растащили подарки к 14 февраля. Романтики, чтоб их!',
      '— Мы с пилотами притащили обломки и смастерили полки для подарков. Твою шкатулку уже поставили. Тащи остальные — вернём их на место!',
    ],
    reportDone: 'Посмотреть подарки', saveFailed: 'Не удалось сохранить прогресс. Попробуй ещё раз.',
    artifactDrop: '🐚 На поле выпала музыкальная шкатулка! Тапни, чтобы забрать.',
    artifactPicked: '🐚 Музыкальная шкатулка! Спроси у Деда в Гараже.',
    giftDrop: name => `🎁 На поле подарок «${name}»! Тапни, чтобы забрать.`,
    giftPicked: (name, n) => `🎁 Подарок «${name}» (${n}/20)`,
    giftComplete: 'Все 20 подарков на месте! Теперь ищи валентинки для пилотов.',
    cardDrop: pilot => `✉️ На поле валентинка для ${pilot}! Тапни, чтобы забрать.`,
    cardPicked: (pilot, author, text) => `✉️ ${author} → ${pilot}: «${text}»`,
    cardOwned: 'Эта валентинка уже найдена.',
    cardUnavailable: 'Валентинка недоступна. Она останется на поле.',
    cardLabel: pilot => `Валентинка для ${pilot}: тапни, чтобы забрать без хода врагов`,
    cardsTitle: 'Валентинки для пилотов', cardsHint: 'Ищи валентинки от монстров в Портале.',
    cardsCount: (have, all) => `Найдено для открытых пилотов: ${have} / ${all}`,
    noCards: 'Найди валентинку и выбери пилота, чтобы прочитать её.', from: author => `От кого: ${author}`,
    lootOwned: 'Этот подарок уже собран.', lootUnavailable: 'Подарок недоступен. Он останется на поле.',
    lootLabel: name => `${name}: тапни, чтобы забрать без хода врагов`,
    giftTab: '🎁 Подарки', lightTab: '💡 Освещение', lightTitle: 'Задания: освещение ангара',
    lightCount: (lit, total) => `Включено зон: ${lit} / ${total}`,
    lightHint: 'Возвращай подарки — приборы включатся автоматически. Регионы считаются по полке подарка, а не месту находки. Условия пока пробные.',
    lightPreview: 'Посмотреть весь ангар', lightOn: 'Включено', lightWaiting: 'Пока не включено',
    lightGiftGoal: n => `Верни ${n} ${n === 1 ? 'подарок' : n === 3 ? 'подарка' : 'подарков'}.`,
    lightRegionGoal: n => `Найди подарки из ${n} разных регионов.`,
    lightZones: {
      display: ['Софиты витрины', 'Включатся два софита у шкафа.'],
      'left-gallery': ['Левая галерея', 'Включится софит на левой галерее.'],
      'right-gallery': ['Правая галерея', 'Включится прожектор на правой галерее.'],
      arch: ['Верхняя арка', 'Зажгутся софиты под аркой.'],
      pillars: ['Боковые опоры', 'Включатся прожекторы у опор.'],
      'upper-gallery': ['Дальние галереи', 'Зажгутся софиты галерей.'],
      floor: ['Пол ангара', 'Включатся напольные прожекторы.'],
      finale: ['Сердце на полу', 'Центральный прожектор подсветит сердце.'],
    },
    region: { fire: 'Кузня', air: 'Разлом', earth: 'Лес', water: 'Храм' },
    svgTitle: 'Витрина подарков', svgDescription: 'Найденные подарки на четырёх полках.',
  };
}
function collection() {
  const catalog = getValentinePackCatalog();
  return { catalog, result: readValentineCollectedIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, catalog }) };
}
// Cloud and guest progress are merged independently of the winter tree and
// without needing the content pack. An incompatible local document is left
// untouched rather than being replaced with a cloud default.
export function mergeCloudValentineProgress(remote) {
  const local = readValentineProgress(profileStorage);
  if (!local.ok) return false;
  const merged = mergeValentineProgress(local.data, remote);
  if (!merged.ok || JSON.stringify(local.data) === JSON.stringify(merged.data)) return false;
  try { profileStorage.setItem('raid:valentine:v1', JSON.stringify(merged.data)); }
  catch (ignored) { return false; }
  refreshValentineUi();
  if (modalOpen && !modalStoryKind) void renderScene();
  return true;
}
function giftById(catalog, id) {
  for (const region of catalog?.regions || []) {
    const gift = region.gifts?.find(item => item.id === id);
    if (gift) return gift;
  }
  return null;
}
function giftName(id, catalog = getValentinePackCatalog()) {
  const gift = giftById(catalog, id);
  return gift ? (isEn() ? gift.name_en : gift.name_ru) : (isEn() ? 'Gift' : 'Подарок');
}

// Select loot only after the verified pack is ready. The box can appear in
// any region; later gifts use regional preference. At 20/20, cards for unlocked
// pilots use the same physical pickup, pending exclusion and cap as winter gear.
// Drop numbers are provisional winter analogues, not agreed release tuning.
export function rollValentineBoardDrop({ region = 'earth', isBoss = false, boardLoot = [], canSpawn = true, runState = null, rng = Math.random } = {}) {
  const inWindow = isValentineEventWindow();
  // The caller reports a special/boss kill even when the cell is unavailable.
  // Count independently of the content pack and do not consume drop RNG.
  if (inWindow) {
    try {
      const result = recordValentineSpecialKill(profileStorage, { year: VALENTINE_CYCLE_YEAR, region });
      if (result.ok && result.changed) hooks.onProgressChanged?.();
    } catch (ignored) {}
  }
  if (!inWindow || getValentinePackStatus().state !== 'ready') return null;
  const state = story(), { catalog, result } = collection();
  if (!state.ok || !result.ok || !valentineGiftIds(catalog)) return null;
  const pending = new Set((boardLoot || []).filter(item => item?.year === VALENTINE_CYCLE_YEAR).map(item => item.id));
  const makeGift = id => ({
    loot: { kind: 'gift', id, year: VALENTINE_CYCLE_YEAR },
    toast: state.stage === 'none' ? words().artifactDrop : words().giftDrop(giftName(id, catalog)),
  });
  if (state.stage === 'none') {
    return canSpawn && !pending.has(VALENTINE_FIRST_GIFT) ? makeGift(VALENTINE_FIRST_GIFT) : null;
  }
  if (state.stage !== 'active') return null;

  let pool, regional = [];
  const complete = result.ids.length === 20;
  if (complete) {
    const cardCatalog = getValentineCardCatalog();
    const owned = readValentineCardIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog });
    if (!owned.ok) return null;
    const unavailable = new Set([...owned.ids, ...pending]);
    pool = cardCatalog.cards.filter(card => isClassUnlocked(card.pilot) && !unavailable.has(card.id));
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
  const index = Math.max(0, Math.min(options.length - 1, Math.floor(rng() * options.length)));
  const pick = options[index];
  if (runState) {
    runState.seasonalOrnamentsDroppedThisRun = count + 1;
    runState.seasonalOrnamentKillsSinceDrop = 0;
  }
  return complete ? {
    loot: { kind: 'card', id: pick.id, year: VALENTINE_CYCLE_YEAR },
    toast: words().cardDrop(getFestivePilotNameFor(pick.pilot)),
  } : makeGift(pick.id);
}

function cardById(id, cardCatalog = getValentineCardCatalog()) {
  if (!valentineCardIds(cardCatalog)) return null;
  return cardCatalog.cards.find(card => card.id === id) || null;
}
function cardAuthor(card) { return isEn() ? card.author_en : card.author_ru; }
function cardText(card) { return isEn() ? card.text_en : card.text_ru; }

// The Garage comms identify the author as a monster; the portrait is the
// recipient's ordinary portrait, not a redesigned or decorated February one.
function nextPendingValentineComms() {
  if (!isValentineEventWindow() || getValentinePackStatus().state !== 'ready') return '';
  const cardCatalog = getValentineCardCatalog();
  const pending = readPendingValentineCardComms(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog });
  if (!pending.ok) return '';
  return pending.ids.find(id => {
    const card = cardById(id, cardCatalog);
    return card && isClassUnlocked(card.pilot);
  }) || '';
}
export function hasPendingValentineComms() { return !!nextPendingValentineComms(); }
export function peekPendingValentineComms() { return nextPendingValentineComms(); }
export function markValentineCommsPresented(id) {
  if (!id) return false;
  const result = markValentineCardCommsShown(profileStorage, {
    year: VALENTINE_CYCLE_YEAR, cardId: id, cardCatalog: getValentineCardCatalog(),
  });
  if (!result.ok) return false;
  hooks.onProgressChanged?.();
  return true;
}
export function getValentineComms(id) {
  const card = cardById(id), cls = card && CLASS_BY_ID[card.pilot];
  if (!card || !cls || !isValentineEventWindow()) return null;
  return {
    key: `valentine:${card.id}`, classId: cls.id, avatar: pilotArtPath(cls.race, 'portrait'),
    speaker: `${cardAuthor(card)} → ${getFestivePilotName(cls.id)}`,
    text: cardText(card), isContext: true,
  };
}

export function collectValentineBoardLoot(loot) {
  const dict = words();
  const unavailable = loot?.kind === 'card' ? dict.cardUnavailable : dict.lootUnavailable;
  if (!isValentineEventWindow() || getValentinePackStatus().state !== 'ready'
      || !loot || !['gift', 'card'].includes(loot.kind) || loot.year !== VALENTINE_CYCLE_YEAR) {
    return { keepOnBoard: true, text: unavailable };
  }
  const state = story(), { catalog } = collection();
  if (!state.ok || !valentineGiftIds(catalog)) return { keepOnBoard: true, text: unavailable };
  if (loot.kind === 'card') {
    const cardCatalog = getValentineCardCatalog(), card = cardById(loot.id, cardCatalog);
    if (!card || state.stage !== 'active' || !isClassUnlocked(card.pilot)) return { keepOnBoard: true, text: unavailable };
    const result = recordValentineCard(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardId: card.id, giftCatalog: catalog, cardCatalog });
    if (!result.ok) return { keepOnBoard: true, text: unavailable };
    if (!result.added) return { kind: 'duplicate', text: dict.cardOwned };
    selectedCardPilot = card.pilot;
    hooks.onProgressChanged?.();
    refreshValentineUi();
    return { kind: 'valentine_card', text: dict.cardPicked(getFestivePilotName(card.pilot), cardAuthor(card), cardText(card)) };
  }
  if (!valentineGiftIds(catalog).has(loot.id)) return { keepOnBoard: true, text: unavailable };
  if (loot.id === VALENTINE_FIRST_GIFT && state.stage === 'none') {
    const result = recordValentineArtifact(profileStorage, { year: VALENTINE_CYCLE_YEAR });
    if (!result.ok) return { keepOnBoard: true, text: unavailable };
    hooks.onProgressChanged?.(); refreshValentineUi();
    return { kind: 'valentine_artifact', text: dict.artifactPicked };
  }
  if (loot.id === VALENTINE_FIRST_GIFT && state.stage !== 'none') return { kind: 'duplicate', text: dict.lootOwned };
  if (state.stage !== 'active') return { keepOnBoard: true, text: unavailable };
  const result = recordValentineGift(profileStorage, { year: VALENTINE_CYCLE_YEAR, giftId: loot.id, catalog });
  if (!result.ok) return { keepOnBoard: true, text: unavailable };
  if (result.added) hooks.onProgressChanged?.();
  refreshValentineUi();
  return result.added
    ? { kind: 'valentine_gift', text: dict.giftPicked(giftName(loot.id, catalog), result.count) + (result.complete ? ` · ${dict.giftComplete}` : '') }
    : { kind: 'duplicate', text: dict.lootOwned };
}

export function valentineBoardArtUrl(loot) {
  if (loot?.kind === 'gift') return getValentineAssetUrl(loot.id);
  return loot?.kind === 'card' ? getValentineAssetUrl('envelope') : '';
}
export function valentineBoardLabel(loot) {
  if (loot?.kind === 'card') {
    const card = cardById(loot.id);
    return words().cardLabel(card ? getFestivePilotNameFor(card.pilot) : (isEn() ? 'a pilot' : 'пилота'));
  }
  return words().lootLabel(giftName(loot?.id));
}

function bindMusicIfReady() {
  const url = getValentineAssetUrl('music');
  if (!url || url === boundMusicUrl) return;
  boundMusicUrl = url;
  hooks.setValentineMusicSource?.(url);
  if (hooks.restoreValentineMusicPreference?.()) hooks.onMusicThemeChanged?.();
}

export function syncValentineMusicUi() {
  const btn = el('gsb-valentine-music-btn');
  if (!btn) return;
  const active = hooks.getMusicTheme?.() === 'valentine';
  btn.classList.toggle('is-active', active);
  btn.setAttribute('aria-pressed', String(active));
}

function clearValentineMusic() {
  // A profile switch must not carry another player's event music across.
  if (boundMusicUrl && hooks.getMusicTheme?.() === 'valentine') {
    hooks.setMusicTheme?.('default', { autoplay: false, enableIfMuted: false });
    hooks.onMusicThemeChanged?.();
  }
  if (boundMusicUrl) hooks.setValentineMusicSource?.('');
  boundMusicUrl = '';
}

export function refreshValentineUi() {
  const host = el('garage-valentine-banner');
  if (!host) return;
  const state = isValentineEventWindow() ? story() : null;
  if (!state?.ok || state.stage === 'none') {
    host.hidden = true;
    host.replaceChildren();
    hideGarageScene();
    if (modalOpen) closeValentineModal({ restoreFocus: false });
    clearValentineMusic();
    return;
  }
  const dict = words(), status = getValentinePackStatus();
  if (state.stage !== 'active') {
    hideGarageScene();
    clearValentineMusic();
    host.hidden = false;
    host.className = 'garage-seasonal-banner valentine-banner is-artifact';
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'gsb-btn';
    button.id = 'gsb-ask-valentine-ded-btn';
    const title = document.createElement('span'); title.className = 'gsb-title';
    const sub = document.createElement('span'); sub.className = 'gsb-sub';
    title.textContent = state.stage === 'artifact_found' ? dict.askBanner : dict.pendingBanner;
    sub.textContent = state.stage === 'artifact_found' ? dict.askHint : dict.pendingHint;
    button.append(title, sub);
    if (state.stage === 'artifact_found') {
      button.addEventListener('click', () => {
        if (getValentinePackStatus().state === 'ready') openValentineStory('ask');
        else void ensureValentinePack();
      });
    } else button.disabled = true;
    host.replaceChildren(button);
    return;
  }
  const { catalog, result } = collection();
  const ready = status.state === 'ready' && result.ok;
  if (ready) {
    bindMusicIfReady();
    showGarageScene(catalog, result.ids);
  } else hideGarageScene();
  const row = document.createElement('div'); row.className = 'gsb-active-row';
  const open = document.createElement('button');
  open.type = 'button'; open.className = 'gsb-btn'; open.id = 'gsb-open-valentine-btn';
  const title = document.createElement('span'); title.className = 'gsb-title'; title.textContent = dict.title;
  const sub = document.createElement('span'); sub.className = 'gsb-sub';
  const lights = ready ? getValentineLightStatus(catalog, result.ids) : null;
  sub.textContent = ready ? dict.gifts(result.ids.length) + (lights ? ` · 💡 ${lights.lit}/${lights.total}` : '')
      + (status.source === 'memory' ? ` · ${dict.memory}` : '')
    : status.state === 'loading' || status.state === 'idle' ? dict.loading : dict.unavailable;
  open.append(title, sub);
  open.addEventListener('click', () => {
    if (ready) void openValentineModal();
    else void ensureValentinePack();
  });
  row.appendChild(open);
  if (ready) {
    const music = document.createElement('button');
    music.type = 'button'; music.className = 'gsb-music-btn valentine-music-btn';
    music.id = 'gsb-valentine-music-btn';
    music.setAttribute('aria-label', dict.music); music.title = dict.music;
    const image = document.createElement('img');
    image.src = getValentineAssetUrl(VALENTINE_FIRST_GIFT);
    image.alt = ''; image.draggable = false;
    music.appendChild(image);
    music.addEventListener('click', () => {
      const next = hooks.getMusicTheme?.() !== 'valentine';
      hooks.setMusicTheme?.(next ? 'valentine' : 'default', { autoplay: true, enableIfMuted: next });
      syncValentineMusicUi();
      hooks.onMusicThemeChanged?.();
    });
    row.appendChild(music);
  }
  host.className = 'garage-seasonal-banner valentine-banner is-active';
  host.hidden = false;
  host.replaceChildren(row);
  syncValentineMusicUi();
}

// The manifest itself is pinned in the loader and every byte has been checked
// before use. Still constrain SVG references: only local fragment IDs and
// verified pack images may be used; never permit executable/external markup.
function prepareScene(svgText, catalog, ownedIds, dict, { hangar = false, scope = hangar ? 'hangar' : 'display' } = {}) {
  if (!svgText || /<!DOCTYPE|<\?xml-stylesheet/i.test(svgText)) throw new Error('Invalid scene');
  const parsed = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg'
      || parsed.querySelector('script,foreignObject,iframe,object,embed,style,link,a')) throw new Error('Invalid scene');
  const svg = document.importNode(parsed.documentElement, true);
  svg.querySelector('#art-title').textContent = dict.svgTitle;
  svg.querySelector('#art-description').textContent = dict.svgDescription;
  if (hangar) {
    svg.setAttribute('viewBox', '0 0 1152 2064');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    svg.setAttribute('aria-hidden', 'true');
  }
  const nodes = [svg, ...svg.querySelectorAll('*')];
  const ids = new Map();
  for (const node of nodes) {
    const id = node.getAttribute('id');
    if (id) {
      if (ids.has(id) || !/^[a-z][a-z0-9-]*$/i.test(id)) throw new Error('Invalid scene ID');
      ids.set(id, `valentine-${scope}-${id}`);
    }
  }
  const urlReference = value => value.replace(/url\(\s*#([a-z0-9-]+)\s*\)/gi, (whole, id) => {
    if (!ids.has(id)) throw new Error('Unknown scene reference');
    return `url(#${ids.get(id)})`;
  });
  for (const node of nodes) {
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase(), value = attr.value;
      if (name.startsWith('on') || /javascript:|data:|@import/i.test(value)) throw new Error('Unsafe scene attribute');
      if (name === 'id') { node.setAttribute('id', ids.get(value)); continue; }
      if (name === 'href' || name === 'xlink:href') {
        let target = '';
        if (value.startsWith('#') && ids.has(value.slice(1))) target = `#${ids.get(value.slice(1))}`;
        else if (node.localName === 'image' && /^asset:[a-z0-9_]+$/.test(value)) target = getValentineAssetUrl(value.slice(6));
        if (!target) throw new Error('Invalid scene asset');
        node.setAttribute('href', target);
        if (name === 'xlink:href') node.removeAttribute(attr.name);
        continue;
      }
      if (name === 'aria-labelledby') {
        node.setAttribute(attr.name, value.split(/\s+/).map(id => ids.get(id) || '').filter(Boolean).join(' '));
      } else if (/url\s*\(/i.test(value)) {
        const rewritten = urlReference(value);
        if (/url\(\s*(?!#)/i.test(rewritten)) throw new Error('External scene reference');
        node.setAttribute(attr.name, rewritten);
      }
    }
  }
  // The existing V3 light layers and the new physical fixtures use the very
  // same task state. Nothing moves or alters the cabinet or gift geometry.
  const lightStatus = getValentineLightStatus(catalog, [...ownedIds]);
  if (!lightStatus) throw new Error('Lighting progress unavailable');
  const lit = new Map(lightStatus.zones.map(zone => [zone.id, zone.lit]));
  const lightZones = ['display', 'left-gallery', 'arch', 'pillars', 'finale'];
  const shelfZones = ['display', 'left-gallery', 'arch', 'upper-gallery'];
  for (const layer of svg.querySelectorAll('.light-layer, .cabinet-glow-layer')) {
    const index = Number(layer.getAttribute('data-stage')) - 1;
    const zone = (layer.classList.contains('light-layer') ? lightZones : shelfZones)[index];
    layer.setAttribute('data-light-zone', zone || '');
    layer.setAttribute('data-visible', String(!!lit.get(zone)));
  }
  const gifts = new Map();
  for (const region of catalog.regions) for (const gift of region.gifts) gifts.set(gift.id, { gift, region: region.id });
  const slots = [...svg.querySelectorAll('[data-gift-id]')];
  if (slots.length !== 20 || new Set(slots.map(node => node.getAttribute('data-gift-id'))).size !== 20) throw new Error('Invalid scene gifts');
  for (const slot of slots) {
    const id = slot.getAttribute('data-gift-id'), entry = gifts.get(id);
    if (!entry) throw new Error('Unknown scene gift');
    if (!ownedIds.has(id)) { slot.remove(); continue; }
    if (hangar) {
      slot.removeAttribute('role'); slot.removeAttribute('tabindex'); slot.removeAttribute('aria-pressed');
      continue; // a background must never intercept Garage taps or focus
    }
    const name = isEn() ? entry.gift.name_en : entry.gift.name_ru;
    const label = `${dict.region[entry.region]} · ${name}`;
    slot.setAttribute('aria-label', label);
    slot.setAttribute('aria-pressed', 'false');
    const select = () => {
      svg.querySelectorAll('[data-gift-id]').forEach(other => other.setAttribute('aria-pressed', String(other === slot)));
      const info = el('valentine-gift-info'); if (info) info.textContent = label;
    };
    slot.addEventListener('click', select);
    slot.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); select(); }
    });
  }
  return svg;
}

function installSceneStyles(cssText) {
  if (!cssText) throw new Error('Scene styles unavailable');
  let style = el('valentine-pack-style');
  if (!style) { style = document.createElement('style'); style.id = 'valentine-pack-style'; document.head.appendChild(style); }
  if (style.textContent !== cssText) style.textContent = cssText;
}
function hideGarageScene() {
  garageRenderVersion++; garageSignature = '';
  document.documentElement?.removeAttribute('data-valentine-hangar');
  const host = el('garage-valentine-overlay');
  if (host) { host.hidden = true; host.replaceChildren(); }
}
function showGarageScene(catalog, collected) {
  const host = el('garage-valentine-overlay');
  if (!host) return;
  const signature = [...collected].sort().join('|');
  if (signature === garageSignature) return;
  garageSignature = signature;
  const version = ++garageRenderVersion;
  void (async () => {
    try {
      const [svgText, cssText] = await Promise.all([getValentineAssetText('scene'), getValentineAssetText('scene_css')]);
      if (version !== garageRenderVersion) return;
      const svg = prepareScene(svgText, catalog, new Set(collected), words(), { hangar: true });
      const lightStatus = getValentineLightStatus(catalog, collected);
      const rig = createValentineLightRig(lightStatus, 'hangar');
      installSceneStyles(cssText);
      host.replaceChildren(svg, rig); host.hidden = false;
      document.documentElement?.setAttribute('data-valentine-hangar', 'active');
    } catch (ignored) {
      if (version === garageRenderVersion) {
        garageSignature = ''; host.replaceChildren(); host.hidden = true;
        document.documentElement?.removeAttribute('data-valentine-hangar');
      }
    }
  })();
}

// Just like the winter collection, choose an unlocked pilot and reread their
// earned lines. The 29 messages remain separate even for the same sender.
function renderValentineCards() {
  const host = el('valentine-cards'), { result } = collection();
  if (!host) return;
  const cardCatalog = getValentineCardCatalog();
  const owned = readValentineCardIds(profileStorage, { year: VALENTINE_CYCLE_YEAR, cardCatalog });
  if (!result.ok || result.ids.length !== 20 || !owned.ok || !hasActiveDisplay()) {
    host.hidden = true; host.replaceChildren(); return;
  }
  const dict = words(), unlocked = CLASSES.filter(cls => isClassUnlocked(cls.id));
  const received = new Set(owned.ids);
  const available = cardCatalog.cards.filter(card => unlocked.some(cls => cls.id === card.pilot));
  const byPilot = id => available.filter(card => card.pilot === id && received.has(card.id));
  const withCards = unlocked.filter(cls => byPilot(cls.id).length);
  if (!withCards.some(cls => cls.id === selectedCardPilot)) selectedCardPilot = withCards.at(-1)?.id || '';
  host.hidden = false; host.replaceChildren();
  host.setAttribute('aria-label', dict.cardsTitle);
  const heading = document.createElement('h4'); heading.textContent = dict.cardsTitle;
  const count = document.createElement('p'); count.className = 'valentine-cards-count';
  count.textContent = dict.cardsCount(available.filter(card => received.has(card.id)).length, available.length);
  const hint = document.createElement('p'); hint.className = 'valentine-cards-hint'; hint.textContent = dict.cardsHint;
  const grid = document.createElement('div'); grid.className = 'valentine-pilot-grid';
  for (const cls of unlocked) {
    const cards = byPilot(cls.id), button = document.createElement('button');
    button.type = 'button'; button.className = 'valentine-pilot'; button.dataset.valentinePilot = cls.id;
    button.disabled = cards.length === 0;
    button.setAttribute('aria-pressed', String(cls.id === selectedCardPilot));
    const image = document.createElement('img'); image.src = pilotArtPath(cls.race, 'portrait');
    image.alt = ''; image.draggable = false; image.loading = 'lazy';
    const name = document.createElement('span'); name.textContent = getFestivePilotName(cls.id);
    button.append(image, name);
    button.addEventListener('click', () => { selectedCardPilot = cls.id; renderValentineCards();
      host.querySelector(`[data-valentine-pilot="${cls.id}"]`)?.focus(); });
    grid.appendChild(button);
  }
  const messages = document.createElement('div'); messages.className = 'valentine-messages';
  messages.setAttribute('aria-live', 'polite');
  const selected = byPilot(selectedCardPilot);
  if (!selected.length) {
    const empty = document.createElement('p'); empty.textContent = dict.noCards; messages.appendChild(empty);
  }
  for (const card of selected) {
    const article = document.createElement('article'); article.className = 'valentine-message'; article.dataset.valentineCard = card.id;
    const from = document.createElement('strong'); from.textContent = `✉️ ${dict.from(cardAuthor(card))}`;
    const text = document.createElement('p'); text.textContent = cardText(card);
    article.append(from, text); messages.appendChild(article);
  }
  host.append(heading, count, hint, grid, messages);
}

function renderValentineLightTasks(catalog, ids, svgText, status, dict) {
  const host = el('valentine-light-tasks');
  if (!host || !status) return;
  host.replaceChildren();
  const heading = document.createElement('h4'); heading.textContent = dict.lightTitle;
  const count = document.createElement('p'); count.className = 'valentine-light-count';
  count.textContent = dict.lightCount(status.lit, status.total);
  const hint = document.createElement('p'); hint.className = 'valentine-light-hint'; hint.textContent = dict.lightHint;

  // The Garage has controls in front of its background. Offer an unobstructed
  // full-hangar view as well, creating it only while the disclosure is open.
  const details = document.createElement('details'); details.className = 'valentine-light-disclosure';
  const summary = document.createElement('summary'); summary.textContent = dict.lightPreview;
  const overview = document.createElement('div'); overview.className = 'valentine-scene valentine-light-overview';
  details.append(summary, overview);
  details.addEventListener('toggle', () => {
    if (!details.open) { overview.replaceChildren(); return; }
    if (overview.firstChild) return;
    try {
      const scene = prepareScene(svgText, catalog, new Set(ids), dict, { hangar: true, scope: 'overview' });
      overview.append(scene, createValentineLightRig(status, 'overview'));
    } catch (ignored) { overview.textContent = dict.failed; }
  });

  const list = document.createElement('div'); list.className = 'valentine-light-list';
  for (const zone of status.zones) {
    const labels = dict.lightZones[zone.id];
    const card = document.createElement('article');
    card.className = `valentine-light-task${zone.lit ? ' is-lit' : ''}`;
    card.dataset.lightTask = zone.id; card.dataset.lit = String(zone.lit);
    const top = document.createElement('div'); top.className = 'valentine-light-task-top';
    const title = document.createElement('strong'); title.textContent = labels[0];
    const numbers = document.createElement('span'); numbers.textContent = `${zone.current} / ${zone.target}`;
    top.append(title, numbers);
    const description = document.createElement('p');
    description.textContent = `${zone.metric === 'regions' ? dict.lightRegionGoal(zone.target) : dict.lightGiftGoal(zone.target)} ${labels[1]}`;
    const bar = document.createElement('progress');
    bar.max = zone.target; bar.value = zone.current;
    bar.setAttribute('aria-label', `${labels[0]}: ${zone.current} / ${zone.target}`);
    const state = document.createElement('span'); state.className = 'valentine-light-state';
    state.textContent = zone.lit ? `✓ ${dict.lightOn}` : dict.lightWaiting;
    card.append(top, description, bar, state); list.appendChild(card);
  }
  host.append(heading, count, hint, details, list);
}

async function renderScene() {
  const version = ++renderVersion;
  const host = el('valentine-scene'), info = el('valentine-gift-info');
  if (!host || !info) return;
  const dict = words();
  info.textContent = dict.loading;
  try {
    const { catalog, result } = collection();
    if (!result.ok) throw new Error('Collection unavailable');
    const [svgText, cssText] = await Promise.all([getValentineAssetText('scene'), getValentineAssetText('scene_css')]);
    if (!modalOpen || version !== renderVersion) return;
    const lightStatus = getValentineLightStatus(catalog, result.ids);
    const svg = prepareScene(svgText, catalog, new Set(result.ids), dict);
    const rig = createValentineLightRig(lightStatus, 'display');
    installSceneStyles(cssText);
    host.replaceChildren(svg, rig);
    info.textContent = dict.instruction;
    renderValentineCards();
    renderValentineLightTasks(catalog, result.ids, svgText, lightStatus, dict);
  } catch (ignored) {
    if (modalOpen && version === renderVersion) {
      host.replaceChildren(); info.textContent = dict.failed;
      const tasks = el('valentine-light-tasks'); if (tasks) tasks.textContent = dict.failed;
    }
  }
}

function setStoryMode(active) {
  const storyHost = el('valentine-story'), tabs = el('valentine-tabs');
  const gifts = el('valentine-gifts-panel'), lights = el('valentine-light-tasks');
  if (storyHost) { storyHost.hidden = !active; if (!active) storyHost.replaceChildren(); }
  if (tabs) {
    const dict = words();
    tabs.hidden = active; tabs.setAttribute('aria-label', dict.title);
    tabs.querySelectorAll('[data-valentine-tab]').forEach(button => {
      const selected = button.dataset.valentineTab === modalTab;
      button.textContent = button.dataset.valentineTab === 'gifts' ? dict.giftTab : dict.lightTab;
      button.setAttribute('aria-selected', String(selected)); button.tabIndex = selected ? 0 : -1;
    });
  }
  if (gifts) gifts.hidden = active || modalTab !== 'gifts';
  if (lights) lights.hidden = active || modalTab !== 'lights';
}

function selectValentineTab(tab, focus = false) {
  if (!modalOpen || modalStoryKind || !['gifts', 'lights'].includes(tab)) return;
  modalTab = tab; setStoryMode(false);
  if (focus) el(`valentine-tab-${tab}`)?.focus();
}

function openValentineStory(kind) {
  const wrap = el('valentine-modal'), host = el('valentine-story');
  const state = story();
  if (!wrap || !host || !isValentineEventWindow() || !state.ok
      || (kind === 'ask' ? state.stage !== 'artifact_found' : kind !== 'report' || state.stage !== 'active')) return false;
  const dict = words();
  if (!modalOpen) modalFocus = document.activeElement;
  modalOpen = true; modalStoryKind = kind; wrap.hidden = false; setStoryMode(true);
  host.replaceChildren();
  el('valentine-title').textContent = kind === 'ask' ? dict.askTitle : dict.reportTitle;
  el('valentine-close').setAttribute('aria-label', dict.close);
  const head = document.createElement('div'); head.className = 'seasonal-story-head';
  const avatar = document.createElement('img'); avatar.className = 'seasonal-ded-avatar';
  avatar.src = pilotArtPath('Human', 'portrait'); avatar.alt = ''; avatar.draggable = false;
  const speaker = document.createElement('strong'); speaker.textContent = dict.speaker;
  head.append(avatar, speaker); host.appendChild(head);
  const lines = kind === 'ask' ? dict.askLines : dict.reportLines;
  lines.forEach((text, index) => {
    const line = document.createElement('p'); line.textContent = text;
    if (kind === 'ask' && index === 1) line.className = 'valentine-story-direction';
    host.appendChild(line);
  });
  const error = document.createElement('p'); error.className = 'valentine-story-error';
  error.setAttribute('role', 'status'); host.appendChild(error);
  const confirm = document.createElement('button');
  confirm.type = 'button'; confirm.className = 'btn seasonal-primary-btn valentine-story-confirm';
  confirm.id = 'valentine-story-confirm'; confirm.textContent = kind === 'ask' ? dict.agree : dict.reportDone;
  confirm.addEventListener('click', () => {
    if (kind === 'ask') {
      const result = completeValentineIntroduction(profileStorage, {
        year: VALENTINE_CYCLE_YEAR, catalog: getValentinePackCatalog(),
      });
      if (!result.ok) { error.textContent = dict.saveFailed; return; }
      hooks.onProgressChanged?.();
      closeValentineModal({ restoreFocus: false });
      refreshValentineUi();
    } else {
      closeValentineModal({ restoreFocus: false });
      void openValentineModal();
    }
  });
  host.appendChild(confirm);
  hooks.onModalToggle?.(true);
  el('valentine-close').focus();
  return true;
}

// Do not activate the display when the first dialogue is confirmed: it arrives
// on the next Garage entry. A slow pack download may finish during that entry.
export function onValentineGarageEntered() {
  if (!isValentineEventWindow()) { pendingGarageEntry = false; return false; }
  const state = story();
  if (!state.ok || state.stage !== 'surprise_pending') { pendingGarageEntry = false; return false; }
  if (getValentinePackStatus().state !== 'ready') { pendingGarageEntry = true; return false; }
  if (hooks.isGarageOpen && !hooks.isGarageOpen()) return false;
  if (hooks.canShowStory && !hooks.canShowStory()) return false;
  if (modalOpen || !el('valentine-modal') || !el('valentine-story')) return false;
  const result = activateValentineDisplay(profileStorage, { year: VALENTINE_CYCLE_YEAR });
  if (!result.ok) return false;
  pendingGarageEntry = false;
  hooks.onProgressChanged?.();
  refreshValentineUi();
  return openValentineStory('report');
}

export async function openValentineModal() {
  if (!isValentineEventWindow() || !hasActiveDisplay() || getValentinePackStatus().state !== 'ready') return false;
  const wrap = el('valentine-modal'); if (!wrap) return false;
  modalTab = 'gifts'; modalStoryKind = ''; setStoryMode(false);
  const dict = words(); modalFocus = document.activeElement;
  el('valentine-title').textContent = dict.title;
  el('valentine-close').setAttribute('aria-label', dict.close);
  modalOpen = true; wrap.hidden = false;
  hooks.onModalToggle?.(true);
  el('valentine-close').focus();
  await renderScene();
  return true;
}
export function closeValentineModal({ restoreFocus = true } = {}) {
  const wasOpen = modalOpen;
  modalOpen = false; modalStoryKind = ''; modalTab = 'gifts'; renderVersion++;
  const wrap = el('valentine-modal'); if (wrap) wrap.hidden = true;
  el('valentine-scene')?.replaceChildren();
  el('valentine-light-tasks')?.replaceChildren();
  const cards = el('valentine-cards'); if (cards) { cards.hidden = true; cards.replaceChildren(); }
  setStoryMode(false);
  if (wasOpen) hooks.onModalToggle?.(false);
  if (wasOpen && restoreFocus) modalFocus?.focus?.();
  modalFocus = null;
}
export function refreshValentineUiForLanguage() {
  refreshValentineUi();
  if (modalOpen) {
    if (modalStoryKind) { openValentineStory(modalStoryKind); return; }
    const dict = words(); el('valentine-title').textContent = dict.title;
    el('valentine-close').setAttribute('aria-label', dict.close);
    setStoryMode(false);
    void renderScene();
  }
}

export function initValentineEvent() {
  if (!enabled()) return;
  const wrap = el('valentine-modal'), tabs = el('valentine-tabs');
  el('valentine-close')?.addEventListener('click', () => closeValentineModal());
  tabs?.addEventListener('click', event => {
    const button = event.target.closest('[data-valentine-tab]');
    if (button && tabs.contains(button)) selectValentineTab(button.dataset.valentineTab);
  });
  tabs?.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const target = event.key === 'Home' ? 'gifts' : event.key === 'End' ? 'lights' : modalTab === 'gifts' ? 'lights' : 'gifts';
    event.preventDefault(); selectValentineTab(target, true);
  });
  wrap?.addEventListener('click', event => { if (event.target === wrap) closeValentineModal(); });
  wrap?.addEventListener('keydown', event => {
    if (!modalOpen) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeValentineModal(); return; }
    if (event.key !== 'Tab') return;
    const controls = [...wrap.querySelectorAll('button:not(:disabled):not([tabindex="-1"]), [tabindex="0"], summary')].filter(node => node.getClientRects().length);
    if (!controls.length) return;
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  window.addEventListener('raid:valentine-pack-status', () => {
    refreshValentineUi();
    hooks.onPackChanged?.();
    if (pendingGarageEntry) onValentineGarageEntered();
  });
  document.addEventListener('raid:valentine-local-merged', () => {
    refreshValentineUi();
    if (modalOpen && !modalStoryKind) void renderScene();
  });
  document.addEventListener('raid:profile-switched', () => {
    pendingGarageEntry = false; selectedCardPilot = '';
    if (modalOpen) closeValentineModal({ restoreFocus: false });
    // Even if both profiles own the display, the old player's active tune
    // must not leak across an account switch.
    clearValentineMusic();
    refreshValentineUi();
  });
  window.addEventListener('storage', event => {
    if (event.key === null || event.key === profileStorage.key('raid:valentine:v1')) {
      refreshValentineUi();
      if (modalOpen && !modalStoryKind) void renderScene();
    }
  });
  initValentinePackLoader();
  refreshValentineUi();
}
