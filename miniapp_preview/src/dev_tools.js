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
import { profileStorage } from './profile_visuals.js';
import { readDevSpringProgress, SPRING_POT_COUNT } from '../holiday_foundation/spring.mjs';
import { applyDevSpringProgress } from './spring_event.js';
import { ensureValentinePack } from './valentine_pack.mjs';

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
const DEV_FIELDS = {
  level: ['dev-level-slider', 'Общий уровень мехов', 'devMechLevels', 'dev-level-value', '—', 0, 10, 1, 'Общий уровень мехов, кроме Авантюриста: ноль закрывает всех'],
  gifts: ['dev-gifts-slider', 'Февральские подарки', 'devGifts', 'dev-gifts-value', '—/20', 0, 20, 0, 'Собрано февральских подарков: от 0 до 20'],
  cards: ['dev-cards-slider', 'Валентинки', 'devCards', 'dev-cards-value', '—/29', 0, 29, 0, 'Собрано валентинок-писем: от 0 до 29, только после всех подарков'],
  spring: ['dev-spring-slider', 'Весенние горшочки', 'devSpringPots', 'dev-spring-value', `—/${SPRING_POT_COUNT}`, 0, SPRING_POT_COUNT, 0, `Горшочки «Первой поляны»: от 0 до ${SPRING_POT_COUNT}`],
};
function devDrumsHtml() {
  const drum = (id, labelKey, labelDefault) => `<div class="dev-drum" id="${id}" tabindex="0" role="listbox" aria-label="${tx(labelDefault, labelKey)}"><div class="dev-drum-track"></div></div>`;
  return '<div class="dev-drums" role="group" aria-label="' + tx('Дата игры', 'devDateDrums') + '">'
    + drum('dev-drum-day', 'devDay', 'День')
    + drum('dev-drum-month', 'devMonth', 'Месяц')
    + drum('dev-drum-year', 'devYear', 'Год')
    + '</div>';
}
function devToolsHtml() {
  const row = ([id, label, key, valueId, value, min, max, start, aria]) =>
    `<label class="dev-tool-row" for="${id}"><span class="dev-tool-label"><span>${tx(label, key)}</span>`
    + `<small id="${valueId}">${value}</small></span>`
    + `<input type="range" id="${id}" min="${min}" max="${max}" step="1" value="${start}" aria-label="${aria}"></label>`;
  return '<fieldset class="dev-tools-fieldset" id="picker-dev-tools" hidden>'
    + `<legend>${tx('Инструменты разработчика', 'devToolsLegend')}</legend>`
    + `<p class="dev-tools-note">${tx('Только для тестовой (debug) сборки · в релизе скрыт. Сюда попадают календарь, уровни мехов и прогресс ивентов.', 'devToolsNote')}</p>`
    + `<div class="dev-tool-row"><span class="dev-tool-label"><span>${tx('Игровая дата', 'devDateLabel')}</span><small id="dev-clock-value">—</small></span></div>`
    + devDrumsHtml()
    + `<div class="dev-tool-actions"><button type="button" class="btn secondary small" id="dev-clock-reset">${tx('Сбросить дату', 'devResetDate')}</button></div>`
    + row(DEV_FIELDS.level)
    + `<p class="dev-tools-note" id="dev-level-help">${tx('0 закрывает всех мехов, кроме Авантюриста.', 'devLevelHelp')}</p>`
    + row(DEV_FIELDS.gifts)
    + row(DEV_FIELDS.cards)
    + `<p class="dev-tools-note" id="dev-valentine-help">${tx('Ползунки перезаписывают февральский прогресс профиля: 0 подарков прячет витрину, письма открываются после всех 20 подарков.', 'devValentineHelp')}</p>`
    + row(DEV_FIELDS.spring)
    + `<p class="dev-tools-note" id="dev-spring-help">${tx('Ползунок перезаписывает весенний прогресс: горшочки сажаются слева направо по полкам.', 'devSpringHelp')}</p></fieldset>`;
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

  const clockValue = el('dev-clock-value');
  const clockReset = el('dev-clock-reset');
  const levelSlider = el('dev-level-slider');
  const levelValue = el('dev-level-value');
  const giftsSlider = el('dev-gifts-slider');
  const giftsValue = el('dev-gifts-value');
  const cardsSlider = el('dev-cards-slider');
  const cardsValue = el('dev-cards-value');
  const springSlider = el('dev-spring-slider');
  const springValue = el('dev-spring-value');

  // Date drums: three scroll-snapping wheels (day/month/year). The chosen
  // calendar date becomes an offset from real now, keeping the exact storage
  // semantics the old ±180-day slider had (offset ms in localStorage).
  // ITEM_PX must stay in sync with .dev-drum-item height in raid_magitech.css.
  const DRUM_ITEM_PX = 36;
  const drums = { day: el('dev-drum-day'), month: el('dev-drum-month'), year: el('dev-drum-year') };
  const drumState = { day: 1, month: 1, year: 2026 };
  let drumSettleTimer = 0;
  const drumDaysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const drumMonthLabel = m0 => {
    try { return new Intl.DateTimeFormat(langLocale(), { month: 'short' }).format(new Date(2027, m0, 1)); }
    catch (ignored) { return String(m0 + 1); }
  };
  const drumYears = () => [...new Set([2026, 2027, 2028, raidNow().getFullYear()])].sort((a, b) => a - b);
  const drumOptions = kind => {
    if (kind === 'year') return drumYears().map(y => [y, String(y)]);
    if (kind === 'month') return Array.from({ length: 12 }, (_, i) => [i + 1, drumMonthLabel(i)]);
    return Array.from({ length: drumDaysInMonth(drumState.year, drumState.month) }, (_, i) => [i + 1, String(i + 1)]);
  };
  const markDrumSelection = (kind, idx) => {
    drums[kind]?.querySelectorAll('.dev-drum-item').forEach((item, i) => item.classList.toggle('is-selected', i === idx));
  };
  const renderDrum = kind => {
    const node = drums[kind];
    const track = node?.firstElementChild;
    if (!node || !track) return;
    const opts = drumOptions(kind);
    track.innerHTML = opts.map(([value, label]) => `<div class="dev-drum-item" role="option" data-value="${value}">${label}</div>`).join('');
    const idx = Math.max(0, opts.findIndex(([value]) => value === drumState[kind]));
    markDrumSelection(kind, idx);
    node.scrollTop = idx * DRUM_ITEM_PX;
  };
  const syncDrumsToGameDate = () => {
    const now = raidNow();
    drumState.year = now.getFullYear();
    drumState.month = now.getMonth() + 1;
    drumState.day = now.getDate();
    renderDrum('year');
    renderDrum('month');
    renderDrum('day');
  };
  const drumIndexFromScroll = kind => {
    const node = drums[kind];
    if (!node) return 0;
    const len = drumOptions(kind).length;
    return Math.max(0, Math.min(len - 1, Math.round(node.scrollTop / DRUM_ITEM_PX)));
  };
  const applyDrumDate = () => {
    const dim = drumDaysInMonth(drumState.year, drumState.month);
    drumState.day = Math.min(drumState.day, dim);
    const target = new Date();
    target.setFullYear(drumState.year, drumState.month - 1, drumState.day);
    setDevClockOffsetMs(target.getTime() - Date.now());
    refreshClock();
    // Moving the calendar into an event window is what unlocks its pack, so
    // reload packs and repaint showcases without a restart.
    if (isDevToolsEnabled()) void ensureValentinePack().then(() => { refreshValentine(); });
  };
  const settleDrum = kind => {
    const idx = drumIndexFromScroll(kind);
    const picked = drumOptions(kind)[idx];
    if (!picked) return;
    markDrumSelection(kind, idx);
    const [value] = picked;
    if (drumState[kind] === value) return;
    drumState[kind] = value;
    if (kind !== 'day') renderDrum('day');
    applyDrumDate();
  };
  const wireDrum = kind => {
    const node = drums[kind];
    if (!node) return;
    node.addEventListener('scroll', () => {
      clearTimeout(drumSettleTimer);
      drumSettleTimer = setTimeout(() => settleDrum(kind), 90);
    }, { passive: true });
    node.addEventListener('scrollend', () => settleDrum(kind));
    node.addEventListener('click', event => {
      const item = event.target?.closest?.('.dev-drum-item');
      if (!item) return;
      const items = [...node.querySelectorAll('.dev-drum-item')];
      const idx = items.indexOf(item);
      if (idx < 0) return;
      node.scrollTop = idx * DRUM_ITEM_PX;
      settleDrum(kind);
    });
    node.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const opts = drumOptions(kind);
      const next = Math.max(0, Math.min(opts.length - 1, drumIndexFromScroll(kind) + (event.key === 'ArrowDown' ? 1 : -1)));
      node.scrollTop = next * DRUM_ITEM_PX;
      settleDrum(kind);
    });
  };
  wireDrum('day');
  wireDrum('month');
  wireDrum('year');

  const refreshClock = () => {
    if (clockValue) clockValue.textContent = tx('В игре: {date}', 'devClockValue', { date: formatGameDate() });
    syncDrumsToGameDate();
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
  const refreshSpring = () => {
    const state = readDevSpringProgress(profileStorage);
    if (springSlider) springSlider.value = String(state.pots);
    if (springValue) springValue.textContent = tx('Горшочков: {n}/{max}', 'devSpringValue', { n: String(state.pots), max: String(SPRING_POT_COUNT) });
  };
  springSlider?.addEventListener('input', () => {
    applyDevSpringProgress(profileStorage, { pots: Number(springSlider.value) || 0 });
    refreshSpring();
  });
  if (typeof window !== 'undefined') window.addEventListener('raid:valentine-pack-status', refreshValentine);

  refreshClock();
  refreshLevel();
  refreshValentine();
  refreshSpring();
  return true;
}
