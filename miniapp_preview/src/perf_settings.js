// miniapp_preview/src/perf_settings.js
// Battery / heat: frame-rate cap and calm effects. The cap limits how OFTEN
// we paint; gameplay timing stays on its own clock.
import { tx } from './i18n.js';

export const PERF_SETTINGS_KEY = 'raid:perfSettings';
export const FRAME_RATE_MODES = Object.freeze(['auto', '60', '30']);
export const AUTO_IDLE_FPS = 30, AUTO_BATTLE_FPS = 60;
export const PERF_SETTINGS = { frameRate: 'auto', calmEffects: false };

let NOW = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
let LAST_FRAME = 0, LOW_END = false;
let storage = null;

export function setPerfClockForTests(nowFn) { NOW = typeof nowFn === 'function' ? nowFn : () => Date.now(); }
export function resetPerfFrameClock() { LAST_FRAME = 0; LAST_BY_LOOP.clear(); }
export function setAutoBattleLowEnd(lowEnd) { LOW_END = !!lowEnd; }
// Storage is injected: importing profile_visuals.js here would duplicate most
// of the client inside the bundle.
export function registerPerfStorage(store) {
  storage = store && typeof store.getItem === 'function' ? store : null;
}

// Jank probes ask what the device must sustain at most, so an explicit 30 fps
// cap does not turn every healthy 33 ms frame into a "slow" one.
export const PROBE_MODE = 'hardware';

export function frameBudgetMs(mode = PERF_SETTINGS.frameRate, battleActive = false) {
  if (mode === PROBE_MODE) return 1000 / AUTO_BATTLE_FPS;
  const fps = mode === 'auto' ? (battleActive && !LOW_END ? AUTO_BATTLE_FPS : AUTO_IDLE_FPS) : Number(mode);
  return 1000 / fps;
}

// 33.1 ms against a 33.3 ms budget must not be a miss, or a healthy capped
// loop halves itself.
const LAST_BY_LOOP = new Map();

export function perfFrameDue(now = NOW(), { mode = PERF_SETTINGS.frameRate, battleActive = false, track = '' } = {}) {
  const budget = frameBudgetMs(mode, battleActive);
  const last = track ? (LAST_BY_LOOP.get(track) || 0) : LAST_FRAME;
  if (!last || now < last || now - last >= budget - 2) {
    if (track) LAST_BY_LOOP.set(track, now);
    else LAST_FRAME = now;
    return true;
  }
  return false;
}

export function applyPerfSettings() {
  translatePanel();
  document.documentElement?.setAttribute('data-raid-fps', PERF_SETTINGS.frameRate);
  for (const input of document.querySelectorAll('[data-raid-fps]')) input.checked = input.value === PERF_SETTINGS.frameRate;
  for (const input of document.querySelectorAll('[data-raid-calm-toggle]')) input.checked = PERF_SETTINGS.calmEffects;
  refreshPerfStatusText();
  resetPerfFrameClock();
}

function savePrefs() {
  try { storage?.setItem(PERF_SETTINGS_KEY, JSON.stringify({ version: 1, ...PERF_SETTINGS })); } catch (ignored) {}
}

export function setFrameRateMode(mode) {
  if (!FRAME_RATE_MODES.includes(mode)) return PERF_SETTINGS.frameRate;
  PERF_SETTINGS.frameRate = mode;
  savePrefs(); applyPerfSettings();
  refreshPerfStatusText();
  return mode;
}

export function setCalmEffects(on) {
  PERF_SETTINGS.calmEffects = !!on;
  savePrefs(); applyPerfSettings();
  applyCalmEffectsProfile();
  return PERF_SETTINGS.calmEffects;
}

// board_combat registers the profile switch back here (import cycle avoided).
let CALM_HOOKS = { setLiteProfile: null };
export function registerCalmEffectHooks(hooks = {}) { CALM_HOOKS = { ...CALM_HOOKS, ...hooks }; }
function applyCalmEffectsProfile() {
  try { CALM_HOOKS.setLiteProfile?.(PERF_SETTINGS.calmEffects || undefined); } catch (ignored) {}
}

export function loadPerfSettings() {
  let stored = null;
  try {
    const raw = storage?.getItem(PERF_SETTINGS_KEY);
    if (raw && raw.length <= 512) stored = JSON.parse(raw);
    if (!stored || typeof stored !== 'object' || stored.version !== 1) stored = null;
  } catch (ignored) { stored = null; }
  PERF_SETTINGS.frameRate = FRAME_RATE_MODES.includes(stored?.frameRate) ? stored.frameRate : 'auto';
  PERF_SETTINGS.calmEffects = stored?.calmEffects === true;
  return PERF_SETTINGS;
}

function bindPrefs(scope) {
  for (const input of scope.querySelectorAll('[data-raid-fps]')) {
    if (input.dataset.perfBound) continue;
    input.dataset.perfBound = '1';
    input.addEventListener('change', () => { if (input.type !== 'radio' || input.checked) setFrameRateMode(input.value); });
  }
  for (const input of scope.querySelectorAll('[data-raid-calm-toggle]')) {
    if (input.dataset.perfBound) continue;
    input.dataset.perfBound = '1';
    input.addEventListener('change', () => setCalmEffects(!!input.checked));
  }
}

export function initPerfSettings() {
  loadPerfSettings();
  bindPrefs(document);
  applyPerfSettings();
  applyCalmEffectsProfile();
  window.addEventListener?.('storage', event => {
    if (event.key !== null && event.key !== storage?.key?.(PERF_SETTINGS_KEY)) return;
    loadPerfSettings();
    applyPerfSettings();
    applyCalmEffectsProfile();
  });
}

// Panel copy lives here, not in the EN HTML map: three surfaces share one
// source, where the map would need ~30 selectors for the same words.
function translatePanel() {
  // Every Russian source string is spelled out here. Reading it back from the
  // node made the switch one-way: after English the RU pass only saw "Battery"
  // and "Auto" and wrote them straight back into the Russian UI.
  const RU = {
    legend: 'Батарея',
    calm: 'Экономно<small>Меньше бликов и частиц</small>',
    calmShort: 'Экономно',
    title: 'Кадры',
    auto: 'Авто',
  };
  const each = (sel, apply) => document.querySelectorAll(sel).forEach(apply);
  each('[id$="-perf-fieldset"] .perf-calm-label', n => {
    n.innerHTML = tx(RU.calm, 'perfCalmRow');
    n.parentElement.querySelector('[data-raid-calm-toggle]')?.setAttribute('aria-label', tx(RU.calmShort, 'perfCalm'));
  });
  each('[id$="-perf-fieldset"] legend', n => { n.textContent = tx(RU.legend, 'perfLegend'); });
  each('.perf-fps-title', n => { n.textContent = tx(RU.title, 'perfFpsTitle'); });
  document.querySelectorAll('.perf-fps-segments').forEach(group => {
    group.setAttribute('aria-label', tx(RU.title, 'perfFpsTitle'));
    // "60" and "30" are the same in both languages; only "Авто" translates.
    for (const input of group.querySelectorAll('label input[value]')) {
      const span = input.parentElement?.querySelector('span');
      if (span) span.textContent = input.value === 'auto' ? tx(RU.auto, 'perfFps_auto') : input.value;
    }
  });
}

export function refreshPerfStatusText() {
  const rate = PERF_SETTINGS.frameRate;
  const text = PERF_SETTINGS.calmEffects
    ? tx('Экономно: меньше бликов и частиц.', 'perfStatusCalm')
    : rate === 'auto'
      ? tx('Авто: 60 в бою, 30 в меню.', 'perfStatusAuto')
      : tx('Потолок {fps} кадров.', 'perfStatusCap', { fps: rate });
  for (const node of document.querySelectorAll('[data-raid-perf-status]')) {
    if (node.textContent !== text) node.textContent = text;
  }
}
