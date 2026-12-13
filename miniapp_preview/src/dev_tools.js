// Dev tools wiring (debug builds only — gate lives in dev_clock.js).
// Release and browser builds never see the fieldset: it stays hidden and the
// offset is ignored. Debug-only, guest-only testing; never sync a seeded
// profile into production cloud saves.
import { el, syncClassAchievements } from './state_storage.js';
import { tx, langLocale } from './i18n.js';
import { CLASSES, classLevels, set_classLevels, saveClassLevels } from './config_data.js';
import { isDevToolsEnabled, getDevClockOffsetMs, setDevClockOffsetMs, raidNow } from './dev_clock.js';
import { pickerOpen, renderClassPicker } from './modals_garage.js';
import { applyDevValentineProgress, readDevValentineProgress } from './valentine_event.js';
import { ensureValentinePack } from './valentine_pack.mjs';

const DAY_MS = 86_400_000;
const LEVEL_MIN = 0;
const LEVEL_MAX = 10;
const LEVEL_MIXED = -1;

export function applyDevMechLevel(level) {
  const lvl = Math.max(LEVEL_MIN, Math.min(LEVEL_MAX, Math.trunc(Number(level) || 0)));
  const next = { adventurer: Math.max(1, Number(classLevels?.adventurer) || 1) };
  if (lvl >= 1) {
    for (const mech of CLASSES) {
      if (mech.id === 'adventurer') continue;
      next[mech.id] = lvl;
    }
  }
  set_classLevels(next);
  saveClassLevels();
  try { syncClassAchievements(); } catch (ignored) { /* cosmetic, not critical */ }
  if (pickerOpen) { try { renderClassPicker(); } catch (ignored) { /* garage repaint is best effort */ } }
  return lvl;
}

function uniformDevMechLevel() {
  let min = LEVEL_MAX, max = LEVEL_MIN, seen = 0;
  for (const mech of CLASSES) {
    if (mech.id === 'adventurer') continue;
    const lv = Math.max(0, Number(classLevels?.[mech.id]) || 0);
    if (lv < min) min = lv;
    if (lv > max) max = lv;
    seen += 1;
  }
  if (!seen) return LEVEL_MIN;
  return min === max ? min : LEVEL_MIXED;
}

function formatGameDate() {
  try {
    return new Intl.DateTimeFormat(langLocale(), { day: 'numeric', month: 'long', year: 'numeric' }).format(raidNow());
  } catch (ignored) {
    return raidNow().toISOString().slice(0, 10);
  }
}

// The panel markup lives here because it is debug-only: it never renders for a
// player, so it does not belong in the shipped page. Labels are translated on
// render, which also keeps `LOCALE_EN.HTML` free of 30 selectors.
const DEV_FIELDS = [
  ['dev-clock-slider', 'Сдвиг даты', 'devClockShift', 'dev-clock-value', '—', -180, 180, 0, 'Сдвиг игровой даты в днях'],
  ['dev-level-slider', 'Общий уровень мехов', 'devMechLevels', 'dev-level-value', '—', 0, 10, 1, 'Общий уровень мехов, кроме Авантюриста: ноль закрывает всех'],
  ['dev-gifts-slider', 'Февральские подарки', 'devGifts', 'dev-gifts-value', '—/20', 0, 20, 0, 'Собрано февральских подарков: от 0 до 20'],
  ['dev-cards-slider', 'Валентинки', 'devCards', 'dev-cards-value', '—/29', 0, 29, 0, 'Собрано валентинок-писем: от 0 до 29, только после всех подарков'],
];
function devToolsHtml() {
  const row = ([id, label, key, valueId, value, min, max, start, aria]) =>
    `<label class="dev-tool-row" for="${id}"><span class="dev-tool-label"><span>${tx(label, key)}</span>`
    + `<small id="${valueId}">${value}</small></span>`
    + `<input type="range" id="${id}" min="${min}" max="${max}" step="1" value="${start}" aria-label="${aria}"></label>`;
  return '<fieldset class="dev-tools-fieldset" id="picker-dev-tools" hidden>'
    + `<legend>${tx('Инструменты разработчика', 'devToolsLegend')}</legend>`
    + `<p class="dev-tools-note">${tx('Только для тестовой (debug) сборки · в релизе скрыт. Сюда попадают календарь, уровни мехов и февральский прогресс.', 'devToolsNote')}</p>`
    + row(DEV_FIELDS[0])
    + `<div class="dev-tool-actions"><button type="button" class="btn secondary small" id="dev-clock-reset">${tx('Сбросить дату', 'devResetDate')}</button></div>`
    + row(DEV_FIELDS[1])
    + `<p class="dev-tools-note" id="dev-level-help">${tx('0 закрывает всех мехов, кроме Авантюриста.', 'devLevelHelp')}</p>`
    + row(DEV_FIELDS[2])
    + row(DEV_FIELDS[3])
    + `<p class="dev-tools-note" id="dev-valentine-help">${tx('Ползунки перезаписывают февральский прогресс профиля: 0 подарков прячет витрину, письма открываются после всех 20 подарков.', 'devValentineHelp')}</p></fieldset>`;
}

// Language switch: the panel text is generated, so re-render its labels.
export function rerenderDevTools() {
  const panel = el('picker-dev-tools');
  if (!panel) return;
  panel.outerHTML = devToolsHtml();
  initDevTools();
}

export function initDevTools() {
  let panel = el('picker-dev-tools');
  if (!panel) {
    // Mounted into the same settings panel the markup used to sit in.
    const host = el('picker-visual-panel');
    if (!host) return false;
    host.insertAdjacentHTML('beforeend', devToolsHtml());
    panel = el('picker-dev-tools');
    if (!panel) return false;
  }
  if (!isDevToolsEnabled()) { panel.hidden = true; return false; }
  panel.hidden = false;

  const clockSlider = el('dev-clock-slider');
  const clockValue = el('dev-clock-value');
  const clockReset = el('dev-clock-reset');
  const levelSlider = el('dev-level-slider');
  const levelValue = el('dev-level-value');
  const giftsSlider = el('dev-gifts-slider');
  const giftsValue = el('dev-gifts-value');
  const cardsSlider = el('dev-cards-slider');
  const cardsValue = el('dev-cards-value');

  const refreshClock = () => {
    const days = Math.round(getDevClockOffsetMs() / DAY_MS);
    if (clockSlider) clockSlider.value = String(days);
    if (clockValue) clockValue.textContent = tx('В игре: {date}', 'devClockValue', { date: formatGameDate() });
  };
  const refreshLevel = () => {
    const uniform = uniformDevMechLevel();
    if (levelSlider && uniform !== LEVEL_MIXED) levelSlider.value = String(uniform);
    if (levelValue) {
      levelValue.textContent = uniform === LEVEL_MIXED
        ? tx('Уровни не равны', 'devLevelMixed')
        : tx('Все, кроме Авантюриста · ур. {lv}', 'devLevelValue', { lv: String(uniform) });
    }
  };

  const refreshValentine = () => {
    const state = readDevValentineProgress();
    const ready = state.pack === 'ready';
    const unavailable = tx('Пак не загружен', 'devValentinePackMissing');
    if (giftsSlider) {
      giftsSlider.disabled = !ready;
      giftsSlider.value = String(state.gifts);
    }
    if (cardsSlider) {
      cardsSlider.disabled = !ready || state.gifts < 20;
      cardsSlider.value = String(state.gifts < 20 ? 0 : state.cards);
    }
    if (giftsValue) {
      giftsValue.textContent = ready
        ? tx('Собрано: {n}/20', 'devGiftsValue', { n: String(state.gifts) })
        : unavailable;
    }
    if (cardsValue) {
      cardsValue.textContent = ready
        ? tx('Писем: {n}/29', 'devCardsValue', { n: String(state.cards) })
        : unavailable;
    }
  };

  clockSlider?.addEventListener('input', () => {
    setDevClockOffsetMs(Number(clockSlider.value) * DAY_MS);
    refreshClock();
    // Moving the calendar into the February window is what unlocks the pack,
    // so reload it and repaint the showcase without a restart.
    if (isDevToolsEnabled()) void ensureValentinePack().then(() => { refreshValentine(); });
  });
  clockReset?.addEventListener('click', () => {
    setDevClockOffsetMs(0);
    refreshClock();
    refreshValentine();
  });
  levelSlider?.addEventListener('input', () => {
    applyDevMechLevel(levelSlider.value);
    refreshLevel();
  });
  const seedValentine = () => {
    applyDevValentineProgress({
      gifts: Number(giftsSlider?.value) || 0,
      cards: Number(cardsSlider?.value) || 0,
    });
    refreshValentine();
  };
  giftsSlider?.addEventListener('input', seedValentine);
  cardsSlider?.addEventListener('input', seedValentine);
  if (typeof window !== 'undefined') window.addEventListener('raid:valentine-pack-status', refreshValentine);

  refreshClock();
  refreshLevel();
  refreshValentine();
  return true;
}
