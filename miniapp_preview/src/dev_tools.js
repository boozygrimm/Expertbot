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
import { SPRING_POT_COUNT } from '../holiday_foundation/spring.mjs';
import { applyDevSpringProgress, readDevSpringProgress } from './spring_event.js';
import { DACHA_ITEM_COUNT, DACHA_RECIPES, DACHA_TALES } from '../holiday_foundation/dacha.mjs';
import { applyDevDachaProgress, readDevDachaProgress } from './dacha_event.js';
import { applyDevTreeProgress, readDevTreeProgress } from './seasonal_event.js';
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
// Uniform per-event slider blocks: each holiday module declares its fields
// (main counter + additional ones) and the panel renders them identically —
// big thumb, −/+ steppers, preset buttons on the main field. A new event
// registers one block here instead of bespoke panel code. Pack-gated events
// disable their fields until the pack is ready (value text says so).
const DEV_LEVEL_FIELD = {
  id: 'dev-level-slider', valueId: 'dev-level-value',
  label: 'Общий уровень мехов', labelKey: 'devMechLevels', min: 0, max: 10,
  get: state => state.uniform,
  getText: state => state.uniform === LEVEL_MIXED
    ? tx('Уровни не равны', 'devLevelMixed')
    : tx('Все, кроме Авантюриста · ур. {lv}', 'devLevelValue', { lv: String(state.uniform) }),
  apply: value => applyDevMechLevel(value),
};

const DEV_EVENT_BLOCKS = [
  {
    id: 'valentine', title: 'Февральский ивент', titleKey: 'devBlockValentine',
    help: 'Ползунки перезаписывают февральский прогресс профиля: 0 подарков прячет витрину, письма открываются после всех 20 подарков.',
    helpKey: 'devValentineHelp', helpId: 'dev-valentine-help',
    statusEvent: 'raid:valentine-pack-status',
    read: () => readDevValentineProgress(),
    fields: [
      { id: 'dev-gifts-slider', valueId: 'dev-gifts-value', label: 'Февральские подарки', labelKey: 'devGifts', min: 0, max: 20, main: true,
        get: state => state.gifts,
        getText: state => !state.inWindow
          ? tx('Вне сезона', 'devOutOfSeason')
          : state.pack === 'ready'
            ? tx('Собрано: {n}/20', 'devGiftsValue', { n: String(state.gifts) })
            : tx('Пак не загружен', 'devValentinePackMissing'),
        enabled: state => state.inWindow && state.pack === 'ready',
        apply: value => applyDevValentineProgress({ gifts: value, cards: readDevValentineProgress().cards }) },
      { id: 'dev-cards-slider', valueId: 'dev-cards-value', label: 'Валентинки', labelKey: 'devCards', min: 0, max: 29,
        get: state => (state.gifts < 20 ? 0 : state.cards),
        getText: state => !state.inWindow
          ? tx('Вне сезона', 'devOutOfSeason')
          : state.pack === 'ready'
            ? tx('Писем: {n}/29', 'devCardsValue', { n: String(state.cards) })
            : tx('Пак не загружен', 'devValentinePackMissing'),
        enabled: state => state.inWindow && state.pack === 'ready' && state.gifts >= 20,
        apply: value => applyDevValentineProgress({ gifts: readDevValentineProgress().gifts, cards: value }) },
    ],
  },
  {
    id: 'spring', title: 'Весенний ивент', titleKey: 'devBlockSpring',
    help: 'Ползунок перезаписывает весенний прогресс: горшочки сажаются слева направо по полкам.',
    helpKey: 'devSpringHelp', helpId: 'dev-spring-help',
    statusEvent: 'raid:spring-pack-status',
    read: () => readDevSpringProgress(),
    fields: [
      { id: 'dev-spring-slider', valueId: 'dev-spring-value', label: 'Весенние горшочки', labelKey: 'devSpringPots', min: 0, max: SPRING_POT_COUNT, main: true,
        get: state => state.pots,
        getText: state => !state.inWindow
          ? tx('Вне сезона', 'devOutOfSeason')
          : state.pack === 'ready'
            ? tx('Горшочков: {n}/{max}', 'devSpringValue', { n: String(state.pots), max: String(SPRING_POT_COUNT) })
            : tx('Пак не загружен', 'devSpringPackMissing'),
        enabled: state => state.inWindow && state.pack === 'ready',
        apply: value => applyDevSpringProgress({ pots: value }) },
    ],
  },
  {
    id: 'dacha', title: 'Дачный сезон', titleKey: 'devBlockDacha',
    help: 'Ползунки перезаписывают дачный прогресс: предметы встают на участок по порядку каталога, рецепты и байки доступны после 20/20, солнце — пресеты боевых статов.',
    helpKey: 'devDachaHelp', helpId: 'dev-dacha-help',
    statusEvent: 'raid:dacha-pack-status',
    read: () => readDevDachaProgress(),
    fields: [
      { id: 'dev-dacha-items-slider', valueId: 'dev-dacha-items-value', label: 'Дачные предметы', labelKey: 'devDachaItems', min: 0, max: DACHA_ITEM_COUNT, main: true,
        get: state => state.items,
        getText: state => !state.inWindow
          ? tx('Вне сезона', 'devOutOfSeason')
          : state.pack === 'ready'
            ? tx('Предметов: {n}/{max}', 'devDachaItemsValue', { n: String(state.items), max: String(DACHA_ITEM_COUNT) })
            : tx('Пак не загружен', 'devDachaPackMissing'),
        enabled: state => state.inWindow && state.pack === 'ready',
        apply: value => { const s = readDevDachaProgress(); return applyDevDachaProgress({ items: value, recipes: s.recipes, tales: s.tales }); } },
      { id: 'dev-dacha-recipes-slider', valueId: 'dev-dacha-recipes-value', label: 'Рецепты маринадов', labelKey: 'devDachaRecipes', min: 0, max: DACHA_RECIPES.length,
        get: state => state.recipes,
        getText: state => !state.inWindow
          ? tx('Вне сезона', 'devOutOfSeason')
          : state.pack !== 'ready'
            ? tx('Пак не загружен', 'devDachaPackMissing')
            : state.items < DACHA_ITEM_COUNT
              ? tx('Сначала собери 20/20', 'devDachaSecondaryLocked')
              : tx('Рецептов: {n}/{max}', 'devDachaRecipesValue', { n: String(state.recipes), max: String(DACHA_RECIPES.length) }),
        enabled: state => state.inWindow && state.pack === 'ready' && state.items >= DACHA_ITEM_COUNT,
        apply: value => { const s = readDevDachaProgress(); return applyDevDachaProgress({ items: s.items, recipes: value, tales: s.tales }); } },
      { id: 'dev-dacha-tales-slider', valueId: 'dev-dacha-tales-value', label: 'Байки у мангала', labelKey: 'devDachaTales', min: 0, max: DACHA_TALES.length,
        get: state => state.tales,
        getText: state => !state.inWindow
          ? tx('Вне сезона', 'devOutOfSeason')
          : state.pack !== 'ready'
            ? tx('Пак не загружен', 'devDachaPackMissing')
            : state.items < DACHA_ITEM_COUNT
              ? tx('Сначала собери 20/20', 'devDachaSecondaryLocked')
              : tx('Баек: {n}/{max}', 'devDachaTalesValue', { n: String(state.tales), max: String(DACHA_TALES.length) }),
        enabled: state => state.inWindow && state.pack === 'ready' && state.items >= DACHA_ITEM_COUNT,
        apply: value => { const s = readDevDachaProgress(); return applyDevDachaProgress({ items: s.items, recipes: s.recipes, tales: value }); } },
      { id: 'dev-dacha-sun-slider', valueId: 'dev-dacha-sun-value', label: 'Искусственное солнце', labelKey: 'devDachaSun', min: 0, max: 6, main: true,
        get: state => state.sun,
        getText: state => !state.inWindow
          ? tx('Вне сезона', 'devOutOfSeason')
          : state.pack === 'ready'
            ? tx('Солнце: {n}/6', 'devDachaSunValue', { n: String(state.sun) })
            : tx('Пак не загружен', 'devDachaPackMissing'),
        enabled: state => state.inWindow && state.pack === 'ready' && state.items >= 1,
        apply: value => { const s = readDevDachaProgress(); return applyDevDachaProgress({ items: s.items, recipes: s.recipes, tales: s.tales, sun: value }); } },
    ],
  },
  {
    id: 'tree', title: 'Ёлка', titleKey: 'devBlockTree',
    help: 'Ползунки перезаписывают ёлочный прогресс: игрушки надеваются по порядку каталога, гирлянды — по зональным порогам.',
    helpKey: 'devTreeHelp', helpId: 'dev-tree-help',
    statusEvent: 'raid:tree-pack-status',
    read: () => readDevTreeProgress(),
    fields: [
      { id: 'dev-tree-ornaments-slider', valueId: 'dev-tree-ornaments-value', label: 'Ёлочные игрушки', labelKey: 'devTreeOrnaments', min: 0, max: 20, main: true,
        get: state => state.ornaments,
        getText: state => !state.inWindow
          ? tx('Вне сезона', 'devOutOfSeason')
          : state.pack === 'ready'
            ? tx('Игрушек: {n}/20', 'devTreeOrnamentsValue', { n: String(state.ornaments) })
            : tx('Пак не загружен', 'devTreePackMissing'),
        enabled: state => state.inWindow && state.pack === 'ready',
        apply: value => applyDevTreeProgress({ ornaments: value }) },
      { id: 'dev-tree-garlands-slider', valueId: 'dev-tree-garlands-value', label: 'Гирлянды ангара', labelKey: 'devTreeGarlands', min: 0, max: 6,
        get: state => state.garlands,
        getText: state => !state.inWindow
          ? tx('Вне сезона', 'devOutOfSeason')
          : state.pack === 'ready'
            ? tx('Гирлянд: {n}/6', 'devTreeGarlandsValue', { n: String(state.garlands) })
            : tx('Пак не загружен', 'devTreePackMissing'),
        enabled: state => state.inWindow && state.pack === 'ready',
        apply: value => applyDevTreeProgress({ garlands: value }) },
    ],
  },
];

function devDrumsHtml() {
  const drum = (id, labelKey, labelDefault) => `<div class="dev-drum" id="${id}" tabindex="0" role="listbox" aria-label="${tx(labelDefault, labelKey)}"><div class="dev-drum-track"></div></div>`;
  return '<div class="dev-drums" role="group" aria-label="' + tx('Дата игры', 'devDateDrums') + '">'
    + drum('dev-drum-day', 'devDay', 'День')
    + drum('dev-drum-month', 'devMonth', 'Месяц')
    + drum('dev-drum-year', 'devYear', 'Год')
    + '</div>';
}
// Custom div slider, not a native range: the phone WebView collapses
// input[type=range] to its thumb width under flex and grid alike, leaving
// nothing to drag. Pointer/keyboard handling lives in bindDevField.
function devSliderRowHtml(field) {
  const presets = field.main
    ? '<div class="dev-presets">' + [field.min, Math.round((field.min + field.max) / 2), field.max]
      .map(v => `<button type="button" data-dev-preset="${v}" aria-label="${v}">${v}</button>`).join('') + '</div>'
    : '';
  return `<div class="dev-slider-block" data-dev-field="${field.id}">`
    + `<div class="dev-tool-row"><span class="dev-tool-label"><span>${tx(field.label, field.labelKey)}</span>`
    + `<small id="${field.valueId}">—/${field.max}</small></span></div>`
    + '<div class="dev-slider-controls">'
    + `<button type="button" class="dev-step-btn" data-dev-step="-1" aria-label="${tx('Меньше', 'devStepDown')}">−</button>`
    + `<div class="dev-range" id="${field.id}" role="slider" tabindex="0" aria-label="${field.label}" aria-valuemin="${field.min}" aria-valuemax="${field.max}" aria-valuenow="${field.min}" aria-valuetext="${field.min}"><div class="dev-range-track"></div><div class="dev-range-thumb"></div></div>`
    + `<button type="button" class="dev-step-btn" data-dev-step="1" aria-label="${tx('Больше', 'devStepUp')}">+</button>`
    + `</div>${presets}</div>`;
}

function devEventBlockHtml(block) {
  return `<p class="dev-tools-block-title">${tx(block.title, block.titleKey)}</p>`
    + block.fields.map(devSliderRowHtml).join('')
    + (block.helpId ? `<p class="dev-tools-note" id="${block.helpId}">${tx(block.help, block.helpKey)}</p>` : '');
}

function devToolsHtml() {
  return '<fieldset class="dev-tools-fieldset" id="picker-dev-tools" hidden>'
    + `<legend>${tx('Инструменты разработчика', 'devToolsLegend')}</legend>`
    + `<p class="dev-tools-note">${tx('Только для тестовой (debug) сборки · в релизе скрыт. Сюда попадают календарь, уровни мехов и прогресс ивентов.', 'devToolsNote')}</p>`
    + `<div class="dev-tool-row"><span class="dev-tool-label"><span>${tx('Игровая дата', 'devDateLabel')}</span><small id="dev-clock-value">—</small></span></div>`
    + devDrumsHtml()
    + `<div class="dev-tool-actions"><button type="button" class="btn secondary small" id="dev-clock-reset">${tx('Сбросить дату', 'devResetDate')}</button></div>`
    + devSliderRowHtml(DEV_LEVEL_FIELD)
    + `<p class="dev-tools-note" id="dev-level-help">${tx('0 закрывает всех мехов, кроме Авантюриста.', 'devLevelHelp')}</p>`
    + DEV_EVENT_BLOCKS.map(devEventBlockHtml).join('')
    + '</fieldset>';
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
    if (isDevToolsEnabled()) void ensureValentinePack().then(() => { refreshAllDevSliders(); });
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
  const refreshDevField = (field, state) => {
    const slider = el(field.id);
    const valueEl = el(field.valueId);
    const value = field.get(state);
    const enabled = field.enabled ? field.enabled(state) : true;
    if (slider) {
      // A below-min sentinel (mixed mech levels) leaves the thumb where it was.
      if (value >= field.min) {
        slider.dataset.value = String(value);
        slider.setAttribute('aria-valuenow', String(value));
        slider.setAttribute('aria-valuetext', String(value));
        const pct = field.max > field.min ? ((value - field.min) / (field.max - field.min)) * 100 : 0;
        slider.style.setProperty('--dev-pct', pct + '%');
      }
      slider.classList.toggle('is-disabled', !enabled);
      slider.setAttribute('aria-disabled', String(!enabled));
      slider.tabIndex = enabled ? 0 : -1;
    }
    if (valueEl) valueEl.textContent = field.getText(state);
    document.querySelector(`[data-dev-field="${field.id}"]`)
      ?.querySelectorAll('button').forEach(btn => { btn.disabled = !enabled; });
  };
  const refreshDevBlock = block => {
    const state = block.read();
    for (const field of block.fields) refreshDevField(field, state);
  };
  const refreshLevelField = () => refreshDevField(DEV_LEVEL_FIELD, { uniform: uniformDevMechLevel() });
  const refreshAllDevSliders = () => {
    refreshLevelField();
    for (const block of DEV_EVENT_BLOCKS) refreshDevBlock(block);
  };
  const bindDevField = (field, refresh) => {
    const slider = el(field.id);
    const clamp = v => Math.max(field.min, Math.min(field.max, Math.trunc(v)));
    const currentValue = () => {
      const v = Number(slider?.dataset.value);
      return Number.isFinite(v) ? v : field.min;
    };
    const applyValue = v => { field.apply(clamp(v)); refresh(); };
    const applyFromPointer = clientX => {
      const rect = slider?.getBoundingClientRect();
      if (!rect?.width) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      applyValue(field.min + Math.round(ratio * (field.max - field.min)));
    };
    slider?.addEventListener('pointerdown', event => {
      if (slider.classList.contains('is-disabled')) return;
      slider.focus?.();
      try { slider.setPointerCapture(event.pointerId); } catch (ignored) { /* capture is best-effort */ }
      applyFromPointer(event.clientX);
      const move = e => applyFromPointer(e.clientX);
      const up = () => {
        slider.removeEventListener('pointermove', move);
        slider.removeEventListener('pointerup', up);
        slider.removeEventListener('pointercancel', up);
      };
      slider.addEventListener('pointermove', move);
      slider.addEventListener('pointerup', up);
      slider.addEventListener('pointercancel', up);
    });
    slider?.addEventListener('keydown', event => {
      if (slider.classList.contains('is-disabled')) return;
      const page = Math.max(1, Math.round((field.max - field.min) / 10));
      const steps = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -page, PageUp: page };
      if (event.key === 'Home') { event.preventDefault(); applyValue(field.min); }
      else if (event.key === 'End') { event.preventDefault(); applyValue(field.max); }
      else if (steps[event.key] !== undefined) { event.preventDefault(); applyValue(currentValue() + steps[event.key]); }
    });
    document.querySelector(`[data-dev-field="${field.id}"]`)
      ?.querySelectorAll('[data-dev-step], [data-dev-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
          const preset = btn.dataset.devPreset !== undefined ? Number(btn.dataset.devPreset) : null;
          const next = preset !== null ? preset : currentValue() + (Number(btn.dataset.devStep) || 0);
          applyValue(next);
        });
      });
  };

  clockReset?.addEventListener('click', () => {
    setDevClockOffsetMs(0);
    refreshClock();
    refreshAllDevSliders();
  });
  bindDevField(DEV_LEVEL_FIELD, refreshLevelField);
  for (const block of DEV_EVENT_BLOCKS) {
    for (const field of block.fields) bindDevField(field, () => refreshDevBlock(block));
    if (block.statusEvent && typeof window !== 'undefined') {
      window.addEventListener(block.statusEvent, () => refreshDevBlock(block));
    }
  }

  refreshClock();
  refreshAllDevSliders();
  return true;
}
