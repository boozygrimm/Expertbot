// miniapp_preview/src/perf_settings.js
// Battery / heat: frame-rate cap and calm effects. The cap limits how OFTEN
// we paint; gameplay timing stays on its own clock.
import { tx } from './i18n.js';

export const PERF_SETTINGS_KEY = 'raid:perfSettings';
export const FRAME_RATE_MODES = Object.freeze(['auto', '60', '30']);
export const AUTO_IDLE_FPS = 30, AUTO_BATTLE_FPS = 60;
export const PERF_SETTINGS = { frameRate: 'auto', calmEffects: false };

let NOW = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
let LOW_END = false;
// Grid state per drawing loop: `target` is the next paint time, `last` the last
// accepted frame. The default (untracked) loop keeps its own entry.
let LAST_STATE = null;
let storage = null;

export function setPerfClockForTests(nowFn) { NOW = typeof nowFn === 'function' ? nowFn : () => Date.now(); }
export function resetPerfFrameClock() { LAST_STATE = null; LAST_BY_LOOP.clear(); }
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
//
// The cap paints the first display frame at or after the budget, which keeps a
// perfectly steady cadence: on a 120 Hz panel that is every second frame, on a
// 144 Hz panel every third (48 fps), on a 90 Hz panel every second (45 fps).
// A "grid" that alternates two and three display frames would average 60 on a
// 144 Hz phone, but the 13.9/20.8 ms rhythm reads as judder — a steady cadence
// below the cap looks smoother than an uneven one at the cap, and costs less
// heat. `paintedFrameRate()` reports what the panel can actually do so the
// settings note never promises a number the hardware cannot deliver.
// Jitter tolerance: a frame 1-2 ms short of the budget is a hit, not a miss.
// It has to stay tight — a "half a display frame" allowance overshoots the cap
// itself (60 on a 144 Hz panel would paint every second frame = 72 fps).
const TOLERANCE_MS = 2;
const LAST_BY_LOOP = new Map();

export function perfFrameDue(now = NOW(), { mode = PERF_SETTINGS.frameRate, battleActive = false, track = '' } = {}) {
  const budget = frameBudgetMs(mode, battleActive);
  const state = track ? LAST_BY_LOOP.get(track) : LAST_STATE;
  // A backwards clock (clock reset, suspend/resume) restarts instead of
  // freezing the loop until wall time catches up with a stale mark.
  if (!state || now < state.last || now - state.last > budget * 4) {
    if (track) LAST_BY_LOOP.set(track, { last: now });
    else LAST_STATE = { last: now };
    return true;
  }
  // A 33.4 ms frame against a 33.3 ms budget is a full slot, not a miss.
  if (now - state.last >= budget - TOLERANCE_MS) {
    state.last = now;
    return true;
  }
  return false;
}

// What the cap really paints on this panel: the first display frame at or after
// the budget, i.e. 48 fps for a 60 cap on 144 Hz. Display frames per slot come
// from the measured panel rate, so the note can say it instead of guessing.
export function paintedFrameRate(mode = PERF_SETTINGS.frameRate, battleActive = false, panelHz) {
  const hz = Number(panelHz !== undefined && panelHz !== null ? panelHz : DISPLAY_HZ);
  const budgetMs = frameBudgetMs(mode, battleActive);
  if (!(hz >= 30)) return Math.round(1000 / budgetMs);
  const frame = 1000 / hz;
  const slots = Math.max(1, Math.ceil((budgetMs - TOLERANCE_MS) / frame - 1e-9));
  // The note must never promise more than the player asked for: a 122 Hz panel
  // measured by rAF is really a 120 Hz one, and rounding its slots gave "61 fps"
  // for a 60 cap — a leak the player can read as a promise, not a measurement.
  // Never promise more than the cap: a 122 Hz panel is a mis-measured 120 Hz one
  // and rounding its slots gave "61 fps" for a 60 cap. Equal is fine (60 on 120).
  return Math.min(Math.round(1000 / budgetMs), Math.round(1000 / (slots * frame)));
}

// The cap limits how often WE paint; the panel keeps refreshing at its own
// rate. On a 120-144 Hz phone that leftover compositor work is most of the
// heat, so the Android build is asked to drop the display to the chosen rate
// as well. Only ever a request to go lower or stay: raising it is exactly what
// OEM skins refuse (ColorOS keeps third-party apps under a ceiling and its game
// space holds the panel high on its own). `auto` hands the display back.
export const NATIVE_FRAME_RATE = { auto: 0, '60': 60, '30': 30 };

export function nativeFrameRateFor(mode) {
  return Object.prototype.hasOwnProperty.call(NATIVE_FRAME_RATE, mode) ? NATIVE_FRAME_RATE[mode] : 0;
}

function pushNativeFrameRate() {
  const want = nativeFrameRateFor(PERF_SETTINGS.frameRate);
  try {
    window.RaidAndroid?.setPreferredFrameRate?.(want);
  } catch (ignored) {
    // A browser, an older APK without the method, or a skin that refuses the
    // switch: the cap alone still works, so this is never an error path.
    return;
  }
  // The mode switch lands a frame or two later, and the note reads the panel
  // rate: re-render it after the display settles, or a player who just chose
  // "60" still reads "экран 120 Гц".
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function' && !isJsdomEnv()) {
    window.setTimeout(refreshPerfStatusText, 260);
  }
}

export function applyPerfSettings() {
  translatePanel();
  document.documentElement?.setAttribute('data-raid-fps', PERF_SETTINGS.frameRate);
  for (const input of document.querySelectorAll('[data-raid-fps]')) input.checked = input.value === PERF_SETTINGS.frameRate;
  for (const input of document.querySelectorAll('[data-raid-calm-toggle]')) input.checked = PERF_SETTINGS.calmEffects;
  refreshPerfStatusText();
  resetPerfFrameClock();
  pushNativeFrameRate();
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
  // Measure the panel once the first paint has settled, then let the note say
  // "экран 120 Гц" instead of leaving the player to guess why a counter in a
  // third-party overlay still shows more frames than the cap.
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function' && !isJsdomEnv()) {
    window.setTimeout(() => probeDisplayRefreshHz(refreshPerfStatusText), 400);
  }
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

// The panel has to answer the question the owner of a hot phone actually
// asks: "did this do anything?". A cap only limits our paints; the display
// keeps refreshing at its own rate, so the note names both numbers instead of
// making a third-party frame counter look broken or unchanged.
//
// The display rate is measured, not guessed: there is no API for it, and a
// wrong number would be worse than none. One short rAF sample on start-up and
// whenever the panel opens, cached for the session.
const COMMON_HZ = [60, 90, 120, 144, 165];
let DISPLAY_HZ = 0, HZ_SAMPLING = false;

export function displayRefreshHz() { return DISPLAY_HZ; }

// The APK can read the real display rate whenever it likes; the rAF sample is a
// browser-only fallback and can be off by a whole step on adaptive panels.
function nativeDisplayRefreshHz() {
  try {
    const hz = Number(window.RaidAndroid?.getDisplayFrameRate?.()) || 0;
    return hz > 1 ? Math.round(hz) : 0;
  } catch (ignored) { return 0; }
}
export function setDisplayRefreshHzForTests(hz) { DISPLAY_HZ = Number(hz) || 0; }

function isJsdomEnv() {
  const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : '';
  return /jsdom/i.test(ua);
}

export function probeDisplayRefreshHz(done) {
  const finish = hz => {
    if (hz) DISPLAY_HZ = hz;
    HZ_SAMPLING = false;
    done?.(DISPLAY_HZ);
  };
  if (DISPLAY_HZ || HZ_SAMPLING) { done?.(DISPLAY_HZ); return; }
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') { finish(0); return; }
  // Never sample under jsdom (tests count rAF calls) or while the tab is hidden:
  // a background tab's frame gaps say nothing about the panel.
  if (isJsdomEnv() || document.hidden) { finish(0); return; }
  HZ_SAMPLING = true;
  const gaps = [];
  let last = 0, frames = 0;
  const step = now => {
    if (last) {
      const gap = now - last;
      // A background tab or a stalled first frame says nothing about the panel.
      if (gap > 2 && gap < 60) gaps.push(gap);
    }
    last = now;
    if (++frames < 30 && gaps.length < 28) { window.requestAnimationFrame(step); return; }
    if (gaps.length < 10) { finish(0); return; }
    gaps.sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)];
    const raw = 1000 / median;
    // Snap to the nearest panel rate: 8.33 ms frames are 120 Hz, not "119.9".
    const snapped = COMMON_HZ.reduce((best, hz) => (Math.abs(hz - raw) < Math.abs(best - raw) ? hz : best), COMMON_HZ[0]);
    finish(Math.abs(snapped - raw) <= snapped * 0.12 ? snapped : Math.round(raw));
  };
  window.requestAnimationFrame(step);
}

function panelPhrase(rate) {
  if (rate === 'auto') {
    const battle = LOW_END ? AUTO_IDLE_FPS : AUTO_BATTLE_FPS;
    return tx('Авто: {battle} в бою, 30 в меню.', 'perfStatusAuto', { battle });
  }
  return tx('Потолок {fps} кадров.', 'perfStatusCap', { fps: rate });
}

export function refreshPerfStatusText() {
  const rate = PERF_SETTINGS.frameRate;
  const nativeHz = nativeDisplayRefreshHz();
  if (nativeHz) DISPLAY_HZ = nativeHz;
  // Name the display rate only when the panel runs above what the game paints:
  // on an ordinary 60 Hz screen the extra clause would be noise.
  const hz = DISPLAY_HZ > 60 ? DISPLAY_HZ : 0;
  const painted = rate === 'auto' ? (LOW_END ? AUTO_IDLE_FPS : AUTO_BATTLE_FPS) : Number(rate);
  let text;
  if (PERF_SETTINGS.calmEffects) {
    text = hz
      ? tx('Экономно: меньше бликов и частиц · экран {hz} Гц.', 'perfStatusCalmPanel', { hz })
      : tx('Экономно: меньше бликов и частиц.', 'perfStatusCalm');
  } else if (hz && rate === 'auto') {
    text = tx('Авто: {battle} в бою, 30 в меню · {real} из {hz} Гц.', 'perfStatusAutoPanel', { battle: painted, real: paintedFrameRate('auto', true), hz });
  } else if (hz) {
    text = tx('Потолок {fps} кадров · на {hz} Гц это {real} кадров.', 'perfStatusCapPanel', { fps: painted, real: paintedFrameRate(rate, true), hz });
  } else {
    text = panelPhrase(rate);
  }
  for (const node of document.querySelectorAll('[data-raid-perf-status]')) {
    if (node.textContent !== text) node.textContent = text;
  }
}
