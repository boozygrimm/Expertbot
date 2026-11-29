// miniapp_preview/src/profile_visuals.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { loadClassConfigs, loadClassLevels, loadRaidAppearance, loadStoredClassId, set_classConfigs, set_classLevels, set_selectedClassId } from './config_data.js';
import { tx } from './i18n.js';
import { HISTORY_OPEN, LEGACY_SLOT_SOURCE, MODE_BASES, MODE_SLOTS, RUN_SAVE_MODES, S, readRunHistory, readRunSlot, set_RUN_SAVE_BASE } from './state_storage.js';
import { renderRunHistory, scheduleCloudInitialSync } from './cloud_api.js';
import { finishOrbAnimations, orbReducedMotion } from './board_combat.js';
import { FLOAT_EFFECTS, FLOAT_FRAME, renderFloatEffects, repair, set_FLOAT_FRAME } from './skills_flow.js';
import { pickerOpen, showClassPicker } from './modals_garage.js';
import { maybeShowUpdateNotice, positionGameSettings } from './init_onboarding.js';
// A local namespace, NOT authentication. The public Pages client never
// validates an admission or sends initData to a server. Unknown Telegram
// identities must not silently read/write the old shared browser profile.
export const TELEGRAM_PROFILE = typeof URLSearchParams === 'function'
  && new URLSearchParams(window.location?.search || '').get('telegram') === '1';
export function telegramProfileId() {
  try {
    const app = window.Telegram?.WebApp, id = app?.initData && app.initDataUnsafe?.user?.id;
    return Number.isSafeInteger(id) && id > 0 && id < 2 ** 52 ? id : null;
  } catch (ignored) { return null; }
}
export function localProfilePrefix(id) {
  // Intentionally ignore raid_legacy_owner, including for the actual owner.
  // The redesign never reads, copies or writes classic raid:* / raid:tg:*.
  return `raid:magitech:tg:${id}:`;
}
export let PROFILE_ID = TELEGRAM_PROFILE ? telegramProfileId() : null;
export let PROFILE_PREFIX = TELEGRAM_PROFILE ? (PROFILE_ID ? localProfilePrefix(PROFILE_ID) : null) : 'raid:magitech:';
export function profileNotice(text) {
  for (const id of ['picker-profile-status', 'menu-profile-status']) {
    const node = document.getElementById(id);
    if (node) { node.textContent = text; node.hidden = !text; }
  }
}
export function profileStorageCheck() {
  if (PROFILE_PREFIX === null) {
    profileNotice(tx('Профиль Telegram не определён. Общие данные не загружаются; без профиля сохранение недоступно. Открой Mini App заново.', 'profileUnknown'));
    throw new Error('Telegram profile unavailable');
  }
  if (TELEGRAM_PROFILE && telegramProfileId() !== PROFILE_ID) {
    profileNotice(tx('Аккаунт Telegram сменился или недоступен. Запись остановлена: закрой Mini App и открой заново для своего аккаунта.', 'profileSwitched'));
    throw new Error('Telegram profile changed');
  }
}
export const profileStorage = {
  key(key) { return PROFILE_PREFIX === null ? null : PROFILE_PREFIX + key.slice(5); },
  getItem(key) { profileStorageCheck(); return localStorage.getItem(this.key(key)); },
  setItem(key, value) { profileStorageCheck(); localStorage.setItem(this.key(key), value); },
  removeItem(key) { profileStorageCheck(); localStorage.removeItem(this.key(key)); },
};
export function connectLocalProfile() {
  if (!TELEGRAM_PROFILE) return;
  const id = telegramProfileId();
  if (!id || PROFILE_ID && PROFILE_ID !== id || PROFILE_ID === null && S) {
    profileNotice(tx('Профиль Telegram не определён или игра начата до его загрузки. Чтобы не затереть свой прогресс, открой Mini App заново; текущая игра не сохраняется.', 'profileNotReady'));
    return;
  }
  if (PROFILE_ID === null) {
    // SDK loads asynchronously. Rehydrate only before a run starts, never
    // relabel an anonymous live run or copy it into an existing account.
    PROFILE_ID = id; PROFILE_PREFIX = localProfilePrefix(id);
    set_classLevels(loadClassLevels()); set_classConfigs(loadClassConfigs()); set_selectedClassId(loadStoredClassId());
    loadRaidAppearance(); loadVisualPreferences();
    set_RUN_SAVE_BASE(undefined);
    for (const m of RUN_SAVE_MODES) { MODE_BASES[m] = undefined; MODE_SLOTS[m] = null; LEGACY_SLOT_SOURCE[m] = null; }
    readRunSlot(); readRunHistory();
    if (HISTORY_OPEN) renderRunHistory();
    else if (pickerOpen) showClassPicker();
  }
  profileNotice(tx('Профиль Telegram {id} · облачная синхронизация подключена.', 'profileCloudConnected', { id: PROFILE_ID }));
  maybeShowUpdateNotice();
  scheduleCloudInitialSync();
}

// V0: two independent LOCAL presentation choices, outside the active run,
// next-run class config and release acknowledgement. Never migrate a save or
// copy browser/anonymous choices into a late or changed Telegram identity.
export const VISUAL_KEY = 'raid:visualPreferences';
export let VISUAL_PREFERENCES = { shells: true, animations: true };
export let VISUAL_STATUS = '';
export function systemReducedMotion() {
  try { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches; }
  catch (ignored) { return false; }
}
export function applyVisualPreferences() {
  const reduced = systemReducedMotion();
  document.documentElement?.setAttribute('data-raid-shell', VISUAL_PREFERENCES.shells ? 'on' : 'off');
  document.documentElement?.setAttribute('data-raid-motion', orbReducedMotion() ? 'off' : 'on');
  for (const input of document.querySelectorAll('[data-raid-visual]')) {
    input.checked = VISUAL_PREFERENCES[input.dataset.raidVisual];
  }
  for (const node of document.querySelectorAll('[data-raid-motion-note]')) {
    node.textContent = tx('В устройстве включено уменьшение движения: анимации отключены независимо от переключателя.', 'motionReducedNote');
    node.hidden = !reduced;
  }
  for (const node of document.querySelectorAll('[data-raid-visual-status]')) {
    node.textContent = VISUAL_STATUS; node.hidden = !VISUAL_STATUS;
  }
  // Only cancel visual effects, never a gameplay timer/gesture/target draft.
  // Surviving orbs already occupy their FINAL sockets; cleanup reveals them.
  if (orbReducedMotion()) finishOrbAnimations();
  if (FLOAT_FRAME) window.cancelAnimationFrame?.(FLOAT_FRAME);
  set_FLOAT_FRAME(0);
  if (FLOAT_EFFECTS.size) renderFloatEffects();
  positionGameSettings();
}
export function loadVisualPreferences() {
  const defaults = { shells: true, animations: true };
  VISUAL_PREFERENCES = defaults; VISUAL_STATUS = '';
  try {
    const raw = profileStorage.getItem(VISUAL_KEY);
    if (raw !== null) {
      if (raw.length > 1024) throw new Error('Visual metadata too large');
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object' || Array.isArray(data) || data.version !== 1) throw new Error('Unknown visual metadata');
      for (const key of ['shells', 'animations']) if (Object.hasOwn(data, key) && typeof data[key] === 'boolean') defaults[key] = data[key];
    }
  } catch (ignored) {
    VISUAL_STATUS = tx('Не удалось прочитать настройки вида этого профиля. Используется обычный вид; сохранение рейда не меняется.', 'visualReadFail');
  }
  // Reading even malformed preferences is read-only. No eager repair/write.
  applyVisualPreferences();
}
export function initVisualPreferences() {
  loadVisualPreferences();
  for (const input of document.querySelectorAll('[data-raid-visual]')) input.addEventListener('change', () => {
    const key = input.dataset.raidVisual;
    if (!['shells', 'animations'].includes(key)) return;
    VISUAL_PREFERENCES[key] = !!input.checked;
    try {
      profileStorage.setItem(VISUAL_KEY, JSON.stringify({ version: 1, ...VISUAL_PREFERENCES }));
      VISUAL_STATUS = '';
    } catch (ignored) {
      VISUAL_STATUS = tx('Не удалось сохранить настройки вида этого профиля. Выбор действует только в этом окне; прогресс не меняется.', 'visualSaveFail');
    }
    applyVisualPreferences();
  });
  try { window.matchMedia?.('(prefers-reduced-motion: reduce)')?.addEventListener?.('change', applyVisualPreferences); }
  catch (ignored) { /* CSS still honours OS reduced motion on older clients. */ }
  window.addEventListener?.('storage', event => {
    if (event.key === null || event.key === profileStorage.key(VISUAL_KEY)) loadVisualPreferences();
  });
}

