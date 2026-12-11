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

export function initDevTools() {
  const panel = el('picker-dev-tools');
  if (!panel) return false;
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
