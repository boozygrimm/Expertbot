// miniapp_preview/src/cloud_api.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { PROFILE_PREFIX, TELEGRAM_PROFILE, androidAuthUser, isAndroidApp, mergePendingGuestValentine, profileStorage, resetLocalProfileStorage, switchAndroidAccount } from './profile_visuals.js';
import { isEn, langLocale, tData, tx } from './i18n.js';
import { CLASSES, CLASS_BY_ID, CLASS_CONFIG_KEY, CLASS_HEAD_ART, CLASS_LEVELS_KEY, RETUNE_DRAFT, SKILL_BY_ID, classConfigs, classLevels, normaliseClassConfig, raidModuleIcon, set_classConfigs, set_classLevels } from './config_data.js';
import { HISTORY_FOCUS, HISTORY_METRIC_ICONS, HISTORY_OPEN, RUN_HISTORY_KEY, RUN_SAVE_MODES, S, decodeRunHistory, decodeRunSave, el, emptyRunHistory, formatHistoryDate, normalizeRunMode, readRunHistory, readRunSlot, renderAchievements, runSaveKeyForMode, saveSlotForState, set_HISTORY_FOCUS, set_HISTORY_OPEN, syncHistoryControlsUi } from './state_storage.js';
import { flash, newGame } from './skills_flow.js';
import { ORB_ANIMATIONS, runScore } from './board_combat.js';
import { TELEGRAM_APP, activeDrag, classEditor, pickerOpen, readTrophyRemaining, showClassPicker } from './modals_garage.js';
import { closeGameSettings } from './init_onboarding.js';
import { getBeerTabPitch, renderGarageComms, setStoryEvent } from './story_lore.js';
import { applyCosmeticsToDom, getAdventStampLabel, getCosmeticBadgeGlyph, getCosmeticTitleLabel,
  getLeaderboardFrameHtml, getLeaderboardProfileHtml, isAdventModalOpen, mergeCloudCosmeticsAndAdvent,
  readAdventState, readCosmeticsState, renderAdventModal, syncGarageSnow, updateAdventGarageBadge } from './advent_cosmetics.js';
import { applySeasonalTreeToDom, mergeCloudSeasonalState, pilotPortraitForFestiveGear, readSeasonalState, renderSeasonalGarageBanner } from './seasonal_event.js';
import { mergeValentineProgress, readValentineProgress } from '../holiday_foundation/valentine.mjs';
import { mergeCloudValentineProgress } from './valentine_event.js';
// --- Cloud Profile Sync & Global Leaderboard (Open Beta) -------------------
export const CLOUD_API_DEFAULT = 'https://expertbot-mgiw.onrender.com';
export const CLOUD_QUEUE_KEY = 'raid:cloudQueue';
export const GUEST_SESSION_KEY = 'raid:magitech:guestSession';
export const CUSTOM_CALLSIGN_KEY = 'raid:customCallsign';
export const CLOUD_LEADERBOARD_TTL_MS = 30_000;
export const CLOUD_ACTIVE_RUN_INTERVAL_MS = 60_000;
export const CLOUD_FOREGROUND_REFRESH_MS = 15_000;
export const CLOUD_KEEPALIVE_MAX_BYTES = 56_000;
export let CLOUD_SYNC_TIMER = null;
export let CLOUD_ACTIVE_RUN_TIMER = null;
export let CLOUD_INITIAL_SYNCED = false;
export let CLOUD_IN_FLIGHT = false;
export let CLOUD_RUN_DIRTY = false;
export let CLOUD_LAST_RUN_SYNC_AT = 0;
export let CLOUD_STATUS_TEXT = '';
export const LEADERBOARD_CACHE = new Map();
export let LEADERBOARD_REQ_SEQ = 0;
export const BEER_STATE_KEY = 'raid:beer:v1';
export const BEER_LB_CACHE = new Map();
export let BEER_LB_REQ_SEQ = 0;
export let BEER_WEEK_MODE = 'current';
let GUEST_REG_PROMISE = null;
let GUEST_MERGE_PROMISE = null, GUEST_MERGE_RETRY_AT = 0;

export function resolveCloudApiUrl() {
  try {
    const params = typeof URLSearchParams === 'function' ? new URLSearchParams(window.location?.search || '') : null;
    const raw = (params?.get('api') || '').trim();
    if (raw === 'off' || raw === '0' || raw === 'none') return '';
    if (raw && /^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s?#]*)?$/i.test(raw)) return raw.replace(/\/+$/, '');
    if (window.location?.hostname === 'raid.test') return '';
    return CLOUD_API_DEFAULT;
  } catch (e) { return ''; }
}
export function getTelegramInitData() {
  try {
    const raw = window.Telegram?.WebApp?.initData;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : '';
  } catch (e) { return ''; }
}
export function getAndroidAuthToken() {
  try {
    const raw = window.RaidAndroid?.getAuthToken?.();
    return typeof raw === 'string' && raw.trim() ? raw.trim() : '';
  } catch (e) { return ''; }
}
export function readGuestSession() {
  try {
    const raw = localStorage.getItem(GUEST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const token = typeof parsed?.token === 'string' ? parsed.token.trim() : '';
    const id = Number(parsed?.user?.tg_id);
    if (!token || !Number.isSafeInteger(id) || id >= 0) return null;
    return {
      token,
      mergeTarget: Number.isSafeInteger(parsed?.mergeTarget) && parsed.mergeTarget > 0 ? parsed.mergeTarget : 0,
      user: {
        tg_id: id,
        display_name: typeof parsed?.user?.display_name === 'string' ? parsed.user.display_name.trim() : '',
        username: '',
        is_guest: true,
      },
    };
  } catch (e) { return null; }
}
export function writeGuestSession(session) {
  try {
    if (!session?.token) { localStorage.removeItem(GUEST_SESSION_KEY); return; }
    localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify({
      token: String(session.token).trim(),
      ...(Number.isSafeInteger(session.mergeTarget) && session.mergeTarget > 0 ? { mergeTarget: session.mergeTarget } : {}),
      user: {
        tg_id: Number(session.user?.tg_id) || 0,
        display_name: String(session.user?.display_name || '').trim(),
        username: '',
        is_guest: true,
      },
    }));
  } catch (e) {}
}
export function clearGuestSession() {
  try { localStorage.removeItem(GUEST_SESSION_KEY); } catch (e) {}
}
export function getGuestAuthToken() {
  return readGuestSession()?.token || '';
}
export function hasTelegramCloudAuth() {
  return !!(getTelegramInitData() || getAndroidAuthToken());
}
export function getCloudAuthHeader() {
  const initData = getTelegramInitData();
  if (initData) return 'tma ' + initData;
  const androidToken = getAndroidAuthToken();
  if (androidToken) return 'Bearer ' + androidToken;
  const guestToken = getGuestAuthToken();
  if (guestToken) return 'Bearer ' + guestToken;
  return '';
}
export function hasCloudAuth() {
  return !!getCloudAuthHeader();
}
export function getCurrentPilotName() {
  try {
    const custom = profileStorage.getItem(CUSTOM_CALLSIGN_KEY);
    if (custom && custom.trim()) return custom.trim();
  } catch (e) {}
  if (getTelegramInitData()) {
    try {
      const u = window.Telegram?.WebApp?.initDataUnsafe?.user;
      const full = [u?.first_name, u?.last_name].filter(Boolean).join(' ').trim();
      if (full) return full;
      if (u?.username) return '@' + u.username;
    } catch (e) {}
  }
  const tgUser = getAndroidAuthToken() ? androidAuthUser() : null;
  if (tgUser?.display_name) return tgUser.display_name;
  if (tgUser?.username) return '@' + tgUser.username;
  const guest = readGuestSession();
  if (guest?.user?.display_name) return guest.user.display_name;
  return '';
}
export async function ensureGuestLeaderboardSession({ sync = true } = {}) {
  // Never register or sync a guest session inside Telegram Mini App (?telegram=1),
  // even before the async Telegram WebApp SDK finishes loading — otherwise a guest
  // sync would mark CLOUD_INITIAL_SYNCED=true and block the real Telegram cloud sync.
  if (TELEGRAM_PROFILE || hasTelegramCloudAuth() || !resolveCloudApiUrl()) return null;
  const existing = readGuestSession();
  if (existing?.token) {
    if (sync) scheduleCloudInitialSync();
    return existing;
  }
  if (GUEST_REG_PROMISE) return GUEST_REG_PROMISE;
  const deviceLabel = (() => {
    try { return String(window.RaidAndroid?.getDeviceLabel?.() || (isAndroidApp() ? 'Android' : 'Web')).slice(0, 64); }
    catch (e) { return 'Web'; }
  })();
  GUEST_REG_PROMISE = (async () => {
    try {
      const res = await cloudFetchJson('/api/raid/guest/register', {
        method: 'POST',
        body: { device_label: deviceLabel },
        authRequired: false,
      });
      if (res.ok && res.token && res.user?.tg_id < 0) {
        const session = { token: res.token, user: res.user };
        writeGuestSession(session);
        if (typeof document !== 'undefined' && document) {
          refreshAndroidAccountUi();
          if (sync) scheduleCloudInitialSync();
        }
        return session;
      }
      return null;
    } finally {
      GUEST_REG_PROMISE = null;
    }
  })();
  return GUEST_REG_PROMISE;
}
export function escapeCloudHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
export function readCloudQueue() {
  try {
    const raw = profileStorage.getItem(CLOUD_QUEUE_KEY);
    if (!raw) return { pendingRuns: [], backfilled: false, profileDirty: false };
    const parsed = JSON.parse(raw);
    return {
      pendingRuns: Array.isArray(parsed?.pendingRuns) ? parsed.pendingRuns.slice(0, 60) : [],
      backfilled: !!parsed?.backfilled,
      profileDirty: !!parsed?.profileDirty,
    };
  } catch (e) { return { pendingRuns: [], backfilled: false, profileDirty: false }; }
}
export function writeCloudQueue(queue) {
  try {
    profileStorage.setItem(CLOUD_QUEUE_KEY, JSON.stringify({
      pendingRuns: Array.isArray(queue.pendingRuns) ? queue.pendingRuns.slice(-60) : [],
      backfilled: !!queue.backfilled,
      profileDirty: !!queue.profileDirty,
    }));
  } catch (e) {}
}
// The guest token is kept only on this device until the server confirms the
// transfer. A timeout may hide a successful response; server receipts make the
// retry idempotent. Never retry it into a different Telegram account.
async function retryPendingGuestMerge({ force = false } = {}) {
  const session = readGuestSession(), targetId = androidAuthUser()?.tg_id;
  if (!isAndroidApp() || !getAndroidAuthToken() || !session?.token || !session.mergeTarget
      || session.mergeTarget !== targetId) return null;
  if (GUEST_MERGE_PROMISE) return GUEST_MERGE_PROMISE;
  if (!force && Date.now() < GUEST_MERGE_RETRY_AT) return { ok: false, error: 'retry_later' };
  GUEST_MERGE_RETRY_AT = Date.now() + 90_000;
  if (!mergePendingGuestValentine(targetId)) return { ok: false, error: 'local_valentine_conflict' };
  const token = session.token, auth = getCloudAuthHeader();
  GUEST_MERGE_PROMISE = (async () => {
    const result = await cloudFetchJson('/api/raid/guest/merge', {
      method: 'POST', body: { guest_token: token }, authRequired: true,
    });
    const current = readGuestSession();
    if (result.ok && getCloudAuthHeader() === auth && current?.token === token && current.mergeTarget === targetId) {
      clearGuestSession();
      GUEST_MERGE_RETRY_AT = 0;
      refreshAndroidAccountUi();
    }
    return result;
  })();
  try { return await GUEST_MERGE_PROMISE; }
  finally { GUEST_MERGE_PROMISE = null; }
}

export async function cloudFetchJson(path, { method = 'GET', body = null, authRequired = false, keepalive = false, timeoutMs = 0 } = {}) {
  const base = resolveCloudApiUrl();
  if (!base || typeof fetch !== 'function') return { ok: false, error: 'disabled' };
  const authHeader = getCloudAuthHeader();
  if (authRequired && !authHeader) return { ok: false, error: 'no_auth' };
  const isFormData = typeof FormData === 'function' && body instanceof FormData;
  const headers = { Accept: 'application/json' };
  if (authHeader) headers.Authorization = authHeader;
  if (body !== null && !isFormData) headers['Content-Type'] = 'application/json';
  const controller = !keepalive && typeof AbortController === 'function' ? new AbortController() : null;
  const effectiveTimeout = timeoutMs || (isFormData ? 45000 : 9000);
  const timer = controller ? setTimeout(() => controller.abort(), effectiveTimeout) : null;
  try {
    const reqInit = {
      method,
      headers,
      body: body !== null ? (isFormData ? body : JSON.stringify(body)) : undefined,
      signal: controller?.signal,
    };
    if (keepalive) reqInit.keepalive = true;
    const resp = await fetch(base + path, reqInit);
    const json = await resp.json().catch(() => null);
    if (resp.status === 401 && authHeader.startsWith('Bearer ') && getCloudAuthHeader() === authHeader) {
      if (getAndroidAuthToken() && isAndroidApp()) {
        try { window.RaidAndroid?.clearAuthSession?.(); } catch (e) {}
        CLOUD_INITIAL_SYNCED = false;
        switchAndroidAccount(null);
        refreshAndroidAccountUi(tx('Сессия Telegram истекла — переключено в гостевой режим. Подключи облако снова для синхронизации.', 'androidSessionExpired'));
      } else if (getGuestAuthToken()) {
        // A pending transfer may already have closed the guest before its
        // response was lost. The same token is needed to recover the receipt.
        if (!readGuestSession()?.mergeTarget) clearGuestSession();
        CLOUD_INITIAL_SYNCED = false;
        refreshAndroidAccountUi();
      }
    }
    if (!resp.ok || !json || json.ok === false) {
      return { ok: false, status: resp.status, error: json?.error || `http_${resp.status}` };
    }
    return json;
  } catch (e) {
    return { ok: false, error: 'network' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
export function buildCloudRunPayload(record, runMeta = null) {
  if (!record || typeof record !== 'object' || !record.id) return null;
  const payload = {
    history_id: String(record.id),
    category: Number(record.type) || 0,
    class_id: String(record.classId || 'adventurer'),
    difficulty: Number(record.difficulty) || 0,
    score: Math.max(0, Math.trunc(Number(record.score) || 0)),
    turn: Math.max(1, Math.trunc(Number(record.turn) || 1)),
    kills: Math.max(0, Math.trunc(Number(record.kills) || 0)),
    xp: Math.max(0, Math.trunc(Number(record.xp) || 0)),
    gold: Math.max(0, Math.trunc(Number(record.gold) || 0)),
    upgrade: Math.max(0, Math.trunc(Number(record.upgrade) || 0)),
    won: !!record.won,
    skills: Array.isArray(record.skills) ? record.skills.slice(0, 8) : [],
    pretzel: record.pretzel || null,
    finished_at: Number(record.finishedAt) || Date.now(),
  };
  if (runMeta && typeof runMeta === 'object') {
    const seed = Number(runMeta.seed || 0) >>> 0;
    if (seed > 0) payload.seed = seed;
    if (typeof runMeta.region === 'string' && runMeta.region) payload.region = runMeta.region;
    if (runMeta.classConfig && typeof runMeta.classConfig === 'object') payload.class_config = runMeta.classConfig;
    if (Array.isArray(runMeta.specialRoster) && runMeta.specialRoster.length) {
      payload.special_roster = runMeta.specialRoster.slice(0, 120);
    }
  }
  return payload;
}
export function collectLocalActiveRuns(onlyMode = null) {
  const runs = {};
  const modes = onlyMode ? [normalizeRunMode(onlyMode)] : RUN_SAVE_MODES;
  for (const mode of modes) {
    let raw = null;
    try { raw = profileStorage.getItem(runSaveKeyForMode(mode)); } catch (e) { continue; }
    if (!raw || raw.length > 32 * 1024) continue;
    try {
      const decoded = decodeRunSave(raw);
      if (decoded?.status === 'active' && decoded.state) {
        runs[mode] = {
          status: 'active',
          saved_at: Number(decoded.savedAt) || Date.now(),
          history_id: String(decoded.state.historyId || ''),
          turn: Math.max(0, Math.trunc(Number(decoded.state.turn) || 0)),
          raw,
        };
      } else if (decoded?.status === 'finished' && decoded.record) {
        runs[mode] = {
          status: 'finished',
          saved_at: Number(decoded.record.finishedAt) || Date.now(),
          history_id: String(decoded.record.id || ''),
          turn: Math.max(0, Math.trunc(Number(decoded.record.turn) || 0)),
          raw: '',
        };
      } else if (decoded?.status === 'finished' && decoded.beer) {
        runs[mode] = {
          status: 'finished',
          saved_at: Number(decoded.savedAt) || Date.now(),
          history_id: String(decoded.historyId || ''),
          turn: Math.max(0, Math.trunc(Number(decoded.turn) || 0)),
          raw: '',
        };
      }
    } catch (e) {}
  }
  return runs;
}
export function buildCloudProfileSnapshot(includeBackfill, { activeRunsOnlyMode = null } = {}) {
  const stored = readRunHistory();
  const data = stored?.data || emptyRunHistory();
  const backfillRuns = [];
  if (includeBackfill) {
    const seen = new Set();
    for (const bucket of data.records || []) {
      for (const row of bucket || []) {
        if (!row?.id || seen.has(row.id)) continue;
        seen.add(row.id);
        const payload = buildCloudRunPayload(row);
        if (payload) backfillRuns.push(payload);
      }
    }
  }
  const payload = {
    class_levels: { ...classLevels },
    class_configs: { ...classConfigs },
    trophy_remaining: readTrophyRemaining(),
    achievements_progress: { ...(data.achievements?.progress || {}) },
    classes_stats: data.classes || {},
    active_runs: collectLocalActiveRuns(activeRunsOnlyMode),
    cosmetics: readCosmeticsState(),
    advent: readAdventState(),
    seasonal: readSeasonalState(),
    client_updated_at: Date.now(),
  };
  // Omit missing, corrupt or future-version February data; an old/partial
  // device must never upload an empty value that could erase the collection.
  const valentine = readValentineProgress(profileStorage);
  if (valentine.ok && Object.keys(valentine.data.years).length
      && mergeValentineProgress(null, valentine.data).ok) payload.valentine = valentine.data;
  if (backfillRuns.length) payload.backfill_runs = backfillRuns.slice(0, 60);
  return payload;
}
export function mergeCloudActiveRunsIntoLocal(activeRuns) {
  if (!activeRuns || typeof activeRuns !== 'object') return false;
  let changed = false;
  for (const mode of RUN_SAVE_MODES) {
    const remote = activeRuns[mode];
    if (!remote || typeof remote !== 'object') continue;
    if (remote.status !== 'active' && remote.status !== 'finished') continue;
    // Never overwrite a mode while the player is actively playing that exact slot here.
    if (S && !S.over && !pickerOpen && saveSlotForState(S) === mode) continue;

    const key = runSaveKeyForMode(mode);
    let localDecoded = null;
    try {
      const localRaw = profileStorage.getItem(key);
      if (localRaw) localDecoded = decodeRunSave(localRaw);
    } catch (e) { localDecoded = null; }

    const remoteSavedAt = Number(remote.saved_at) || 0;
    const remoteTurn = Math.max(0, Math.trunc(Number(remote.turn) || 0));
    const remoteHid = String(remote.history_id || '');
    if (remoteSavedAt <= 0) continue;

    let remoteIsNewer = false;
    if (!localDecoded) {
      remoteIsNewer = remote.status === 'active';
    } else {
      const localStatus = localDecoded.status;
      const localHid = localStatus === 'active'
        ? String(localDecoded.state?.historyId || '')
        : String(localDecoded.beer ? (localDecoded.historyId || '') : (localDecoded.record?.id || ''));
      const localSavedAt = localStatus === 'active'
        ? (Number(localDecoded.savedAt) || 0)
        : (Number(localDecoded.beer ? localDecoded.savedAt : localDecoded.record?.finishedAt) || 0);
      const localTurn = localStatus === 'active'
        ? Math.max(0, Math.trunc(Number(localDecoded.state?.turn) || 0))
        : Math.max(0, Math.trunc(Number(localDecoded.beer ? localDecoded.turn : localDecoded.record?.turn) || 0));

      if (remoteHid && localHid && remoteHid === localHid) {
        if (remote.status === 'finished' && localStatus === 'active') remoteIsNewer = true;
        else if (remote.status === 'active' && localStatus === 'active') {
          remoteIsNewer = remoteTurn > localTurn || (remoteTurn === localTurn && remoteSavedAt > localSavedAt);
        }
      } else {
        remoteIsNewer = remoteSavedAt > localSavedAt
          && (remote.status === 'active' || localStatus === 'active');
      }
    }

    if (!remoteIsNewer) continue;
    if (remote.status === 'active') {
      if (typeof remote.raw !== 'string' || !remote.raw) continue;
      try {
        const check = decodeRunSave(remote.raw);
        if (check?.status !== 'active') continue;
        profileStorage.setItem(key, remote.raw);
        changed = true;
      } catch (e) {}
    } else if (remote.status === 'finished') {
      try {
        profileStorage.removeItem(key);
        changed = true;
      } catch (e) {}
    }
  }
  if (changed) readRunSlot();
  return changed;
}
export function mergeCloudProfileIntoLocal(profile) {
  if (!profile || typeof profile !== 'object') return false;
  let changed = false;
  if (profile.class_levels && typeof profile.class_levels === 'object') {
    const nextLevels = { ...classLevels };
    for (const cls of CLASSES) {
      const remoteLv = Math.max(0, Math.min(10, Math.trunc(Number(profile.class_levels[cls.id]) || 0)));
      const localLv = nextLevels[cls.id] || (cls.id === 'adventurer' ? 1 : 0);
      if (remoteLv > localLv) { nextLevels[cls.id] = remoteLv; changed = true; }
    }
    if (changed) {
      set_classLevels(nextLevels);
      try { profileStorage.setItem(CLASS_LEVELS_KEY, JSON.stringify(classLevels)); } catch (e) {}
    }
  }
  if (profile.class_configs && typeof profile.class_configs === 'object') {
    let cfgChanged = false;
    const nextConfigs = { ...classConfigs };
    for (const cls of CLASSES) {
      if (!Object.hasOwn(nextConfigs, cls.id) && Object.hasOwn(profile.class_configs, cls.id)) {
        nextConfigs[cls.id] = normaliseClassConfig(cls.id, profile.class_configs[cls.id]);
        cfgChanged = true;
      }
    }
    if (cfgChanged) {
      set_classConfigs(nextConfigs);
      try { profileStorage.setItem(CLASS_CONFIG_KEY, JSON.stringify({ version: 1, classes: classConfigs })); } catch (e) {}
      changed = true;
    }
  }
  const remoteTrophy = Math.max(0, Math.min(30, Math.trunc(Number(profile.trophy_remaining) || 0)));
  if (readTrophyRemaining() === 0 && remoteTrophy > 0) {
    try { profileStorage.setItem('raid:trophyRemaining', String(remoteTrophy)); } catch (e) {}
    changed = true;
  }
  const stored = readRunHistory();
  if (stored?.data) {
    let histChanged = false;
    const data = stored.data;
    if (profile.achievements_progress && typeof profile.achievements_progress === 'object') {
      for (const [k, rawVal] of Object.entries(profile.achievements_progress)) {
        const id = Number(k);
        const val = Math.max(0, Math.trunc(Number(rawVal) || 0));
        if (Number.isInteger(id) && id >= 1 && id <= 77 && val > (data.achievements.progress[id] || 0)) {
          data.achievements.progress[id] = val;
          histChanged = true;
        }
      }
    }
    if (profile.classes_stats && typeof profile.classes_stats === 'object') {
      for (const cls of CLASSES) {
        const remote = profile.classes_stats[cls.id];
        const local = data.classes[cls.id];
        if (!remote || !local) continue;
        const rg = Math.max(0, Math.trunc(Number(remote.games) || 0));
        const rk = Math.max(0, Math.trunc(Number(remote.kills) || 0));
        if (rg > local.games) { local.games = rg; histChanged = true; }
        if (rk > local.kills) { local.kills = rk; histChanged = true; }
        if (Array.isArray(remote.best)) {
          for (let i = 0; i < 3; i++) {
            const rb = Math.max(0, Math.trunc(Number(remote.best[i]) || 0));
            if (rb > local.best[i]) { local.best[i] = rb; histChanged = true; }
          }
        }
      }
    }
    if (histChanged) {
      data.revision = (data.revision || 0) + 1;
      try {
        const raw = JSON.stringify(data);
        decodeRunHistory(raw);
        profileStorage.setItem(RUN_HISTORY_KEY, raw);
        changed = true;
      } catch (e) {}
    }
  }
  if (profile.active_runs && mergeCloudActiveRunsIntoLocal(profile.active_runs)) {
    changed = true;
  }
  if ((profile.cosmetics || profile.advent) && mergeCloudCosmeticsAndAdvent(profile.cosmetics, profile.advent)) {
    changed = true;
  }
  if (profile.seasonal && mergeCloudSeasonalState(profile.seasonal)) {
    applySeasonalTreeToDom();
    renderSeasonalGarageBanner();
    changed = true;
  }
  if (profile.valentine && mergeCloudValentineProgress(profile.valentine)) changed = true;
  if (profile.custom_name && typeof profile.display_name === 'string' && profile.display_name.trim()) {
    try { profileStorage.setItem(CUSTOM_CALLSIGN_KEY, profile.display_name.trim()); } catch (e) {}
  }
  if (changed) {
    if (HISTORY_OPEN) renderRunHistory();
    else if (pickerOpen && !classEditor) showClassPicker();
  }
  return changed;
}
export function enqueueCloudRun(record, runMeta = null) {
  const payload = buildCloudRunPayload(record, runMeta);
  if (!payload) return;
  const queue = readCloudQueue();
  if (!queue.pendingRuns.some(item => item.history_id === payload.history_id)) {
    queue.pendingRuns.push(payload);
    writeCloudQueue(queue);
  }
  if (resolveCloudApiUrl()) {
    if (hasCloudAuth()) {
      void flushCloudQueue();
    } else {
      void ensureGuestLeaderboardSession().then(s => { if (s) void flushCloudQueue(); });
    }
  }
}
export async function flushCloudQueue() {
  if (CLOUD_IN_FLIGHT) return false;
  if (!resolveCloudApiUrl() || !hasCloudAuth()) return false;
  CLOUD_IN_FLIGHT = true;
  const sourcePrefix = PROFILE_PREFIX, sourceAuth = getCloudAuthHeader();
  const sameProfile = () => sourcePrefix === PROFILE_PREFIX && sourceAuth === getCloudAuthHeader();
  try {
    const pending = readCloudQueue().pendingRuns;
    const completed = new Set();
    for (const item of pending) {
      // A request started for one account must never send the next queued run
      // under another account's credentials, or write into its local queue.
      if (!sameProfile()) return false;
      const res = await cloudFetchJson('/api/raid/runs', { method: 'POST', body: item, authRequired: true });
      if (!sameProfile()) return false;
      if (res.ok || (res.status && res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 429)) {
        completed.add(item.history_id);
        if (res.ok) for (const p of VALID_LB_PERIODS) LEADERBOARD_CACHE.delete(`${item.category}:${p}`);
      }
    }
    // Other game actions may have queued runs while fetch was in flight.
    const latest = readCloudQueue();
    latest.pendingRuns = latest.pendingRuns.filter(item => !completed.has(item.history_id));
    writeCloudQueue(latest);
    return latest.pendingRuns.length === 0;
  } finally {
    CLOUD_IN_FLIGHT = false;
  }
}
let CLOUD_PROFILE_SYNC_IN_FLIGHT = false;
let CLOUD_PROFILE_RESYNC_NEEDED = false;
let CLOUD_PROFILE_DIRTY_SEQ = 0, CLOUD_RUN_DIRTY_SEQ = 0;
export async function syncCloudProfileNow({ forceBackfill = false, keepalive = false, activeRunOnly = false } = {}) {
  if (!resolveCloudApiUrl() || !hasCloudAuth()) return null;
  // Page-exit keepalive requests may overlap but do not own the normal sync
  // lock. Their response must not release or acknowledge another request.
  if (!keepalive && CLOUD_PROFILE_SYNC_IN_FLIGHT) {
    if (!activeRunOnly) CLOUD_PROFILE_RESYNC_NEEDED = true;
    return null;
  }
  if (CLOUD_ACTIVE_RUN_TIMER) { clearTimeout(CLOUD_ACTIVE_RUN_TIMER); CLOUD_ACTIVE_RUN_TIMER = null; }
  if (!keepalive) CLOUD_PROFILE_SYNC_IN_FLIGHT = true;
  const sourcePrefix = PROFILE_PREFIX, sourceAuth = getCloudAuthHeader();
  try {
    if (!keepalive && !activeRunOnly) await retryPendingGuestMerge();
    if (sourcePrefix !== PROFILE_PREFIX || sourceAuth !== getCloudAuthHeader()) {
      if (!keepalive) CLOUD_PROFILE_RESYNC_NEEDED = true;
      return null;
    }
    const queue = readCloudQueue();
    const dirtySeq = CLOUD_PROFILE_DIRTY_SEQ, runSeq = CLOUD_RUN_DIRTY_SEQ;
    const needBackfill = !keepalive && !activeRunOnly && (forceBackfill || !queue.backfilled);
    const activeSlot = S ? saveSlotForState(S) : null;
    let snapshot = buildCloudProfileSnapshot(needBackfill, activeRunOnly && activeSlot ? { activeRunsOnlyMode: activeSlot } : {});
    if (keepalive && JSON.stringify(snapshot).length > CLOUD_KEEPALIVE_MAX_BYTES && activeSlot) {
      snapshot = buildCloudProfileSnapshot(false, { activeRunsOnlyMode: activeSlot });
    }
    const res = await cloudFetchJson('/api/raid/profile/sync', {
      method: 'POST',
      body: snapshot,
      authRequired: true,
      keepalive,
    });
    if (sourcePrefix !== PROFILE_PREFIX || sourceAuth !== getCloudAuthHeader()) {
      if (!keepalive) CLOUD_PROFILE_RESYNC_NEEDED = true;
      return null;
    }
    if (!res.ok) {
      // Exit keepalives are only best-effort. Their dirty state is retained
      // until a normal sync, and a late failure must not undo a newer success.
      if (keepalive) return null;
      const latest = readCloudQueue();
      latest.profileDirty = true;
      writeCloudQueue(latest);
      CLOUD_STATUS_TEXT = tx('Облако временно недоступно — прогресс сохранён локально и синхронизируется позже.', 'cloudOffline');
      return null;
    }
    // A keepalive may finish while the page stays alive. Leave its dirty bit
    // for a later full sync, especially when its payload was size-trimmed.
    if (keepalive) return res;
    CLOUD_INITIAL_SYNCED = true;
    if (runSeq === CLOUD_RUN_DIRTY_SEQ) CLOUD_RUN_DIRTY = false;
    CLOUD_LAST_RUN_SYNC_AT = Date.now();
    const latest = readCloudQueue();
    if (needBackfill) latest.backfilled = true;
    if (!activeRunOnly && dirtySeq === CLOUD_PROFILE_DIRTY_SEQ && runSeq === CLOUD_RUN_DIRTY_SEQ) latest.profileDirty = false;
    writeCloudQueue(latest);
    // During an active combat run, avoid mid-battle DOM/storage stalls from
    // full profile/history/cosmetics merges; they apply cleanly on garage/exit sync.
    const deferMidCombatMerge = activeRunOnly && !pickerOpen && !!S && !S.over && !HISTORY_OPEN;
    if (!deferMidCombatMerge && res.profile && typeof document !== 'undefined') mergeCloudProfileIntoLocal(res.profile);
    if (!deferMidCombatMerge && typeof document !== 'undefined') ingestBeerServerExtras(res);
    if (res.backfill_imported > 0) LEADERBOARD_CACHE.clear();
    CLOUD_STATUS_TEXT = tx('Облако синхронизировано.', 'cloudSynced');
    if (!deferMidCombatMerge) await flushCloudQueue();
    return res;
  } finally {
    if (!keepalive) {
      CLOUD_PROFILE_SYNC_IN_FLIGHT = false;
      if (CLOUD_PROFILE_RESYNC_NEEDED) {
        CLOUD_PROFILE_RESYNC_NEEDED = false;
        void syncCloudProfileNow();
      }
    }
  }
}

export function scheduleCloudProfileSync(delayMs = 2500) {
  if (!resolveCloudApiUrl() || !hasCloudAuth()) return;
  CLOUD_PROFILE_DIRTY_SEQ++;
  const queue = readCloudQueue();
  queue.profileDirty = true;
  writeCloudQueue(queue);
  if (CLOUD_SYNC_TIMER) clearTimeout(CLOUD_SYNC_TIMER);
  CLOUD_SYNC_TIMER = setTimeout(() => {
    CLOUD_SYNC_TIMER = null;
    void syncCloudProfileNow();
  }, delayMs);
}
export function scheduleActiveRunCloudSync() {
  CLOUD_RUN_DIRTY_SEQ++;
  CLOUD_RUN_DIRTY = true;
  if (!resolveCloudApiUrl() || !hasCloudAuth()) return;
  if (CLOUD_ACTIVE_RUN_TIMER) return;
  const elapsed = Date.now() - CLOUD_LAST_RUN_SYNC_AT;
  const delay = Math.max(5000, CLOUD_ACTIVE_RUN_INTERVAL_MS - elapsed);
  const arm = (waitMs) => {
    CLOUD_ACTIVE_RUN_TIMER = setTimeout(() => {
      CLOUD_ACTIVE_RUN_TIMER = null;
      if (!CLOUD_RUN_DIRTY) return;
      // Never serialize or sync mid-drag / mid-animation — wait for a quiet pause between turns.
      if (!pickerOpen && S && !S.over && (activeDrag || S.resolving || ORB_ANIMATIONS.size > 0)) {
        arm(4000);
        return;
      }
      const inActiveCombat = !pickerOpen && !!S && !S.over;
      void syncCloudProfileNow({ activeRunOnly: inActiveCombat });
    }, waitMs);
  };
  arm(delay);
}
export function flushActiveRunOnExit({ keepalive = true } = {}) {
  if (!resolveCloudApiUrl() || !hasCloudAuth()) return false;
  const queue = readCloudQueue();
  if (!CLOUD_RUN_DIRTY && !queue.profileDirty) return false;
  if (CLOUD_SYNC_TIMER) { clearTimeout(CLOUD_SYNC_TIMER); CLOUD_SYNC_TIMER = null; }
  if (CLOUD_ACTIVE_RUN_TIMER) { clearTimeout(CLOUD_ACTIVE_RUN_TIMER); CLOUD_ACTIVE_RUN_TIMER = null; }
  // Sending is not an acknowledgement: page-exit keepalive can be aborted,
  // trimmed, or finish after the app is visible again. Leave the run dirty
  // and the last-confirmed timestamp intact until an ordinary sync succeeds.
  return syncCloudProfileNow({ keepalive });
}
export function refreshCloudOnForeground() {
  if (!resolveCloudApiUrl() || !hasCloudAuth()) return;
  if (!pickerOpen && S && !S.over) {
    // Exit clears the active-run timer. Re-arm it rather than synchronizing in
    // the middle of an active gesture/animation when the player returns.
    if (CLOUD_RUN_DIRTY || readCloudQueue().profileDirty) scheduleActiveRunCloudSync();
    return;
  }
  if (Date.now() - CLOUD_LAST_RUN_SYNC_AT < CLOUD_FOREGROUND_REFRESH_MS
      && !CLOUD_RUN_DIRTY && !readCloudQueue().profileDirty) return;
  void syncCloudProfileNow();
}
export function scheduleCloudInitialSync({ force = false } = {}) {
  if ((!force && CLOUD_INITIAL_SYNCED) || !resolveCloudApiUrl() || !hasCloudAuth()) return;
  if (force) CLOUD_INITIAL_SYNCED = false;
  void syncCloudProfileNow();
}

// --- Android APK Telegram Deep-Link Login & Web-OTA UI ---------------------
let ANDROID_LOGIN_STATE = null; // { nonce, pollSecret, expiresAt, timer, inFlight }
let ANDROID_OTA_STATE = null;   // { ready, build, apkUpdate, apkVersion }

export function setAndroidCloudHelpOpen(open) {
  const box = el('android-cloud-help');
  const btn = el('android-cloud-help-btn');
  if (box) box.hidden = !open;
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

export function refreshAndroidAccountUi(statusOverride = null) {
  if (typeof document === 'undefined' || !document) return;
  const android = isAndroidApp();
  const exitToggle = el('raid-exit-toggle');
  if (exitToggle) {
    const telegramActive = !!TELEGRAM_APP;
    exitToggle.hidden = !(android || telegramActive);
    const label = telegramActive && !android
      ? tx('Закрыть Mini App', 'tgCloseBtn')
      : tx('Закрыть приложение', 'androidCloseBtn');
    exitToggle.setAttribute('aria-label', label);
    exitToggle.title = label;
  }
  const box = el('picker-android-account');
  if (!box) return;
  const hasApi = !!resolveCloudApiUrl();
  const pilotName = getCurrentPilotName();
  const showBox = android || hasCloudAuth() || !!pilotName;
  box.hidden = !showBox;
  if (!showBox) return;

  const statusEl = el('android-account-status');
  const connectRow = el('android-cloud-connect-row');
  const loginBtn = el('android-login-btn');
  const cancelBtn = el('android-login-cancel-btn');
  const logoutBtn = el('android-logout-btn');
  const callsignBtn = el('picker-callsign-btn');
  const token = getAndroidAuthToken();
  const user = token ? androidAuthUser() : null;
  const waiting = !!ANDROID_LOGIN_STATE;

  if (statusEl) {
    if (statusOverride) {
      statusEl.textContent = statusOverride;
    } else if (waiting) {
      statusEl.textContent = tx('Подтверди вход в Telegram-боте, затем вернись в приложение…', 'androidLoginWaiting');
    } else if (user && readGuestSession()?.mergeTarget) {
      statusEl.textContent = readGuestSession().mergeTarget === user.tg_id
        ? tx('Облако подключено. Гостевой перенос ещё не подтверждён; данные сохранены, попробуем снова.', 'androidGuestMergePending')
        : tx('Гостевой перенос ожидает прежний Telegram-аккаунт. Данные сохранены.', 'androidGuestMergeOtherAccount');
    } else if (user) {
      const label = pilotName || user.display_name || (user.username ? '@' + user.username : '#' + user.tg_id);
      statusEl.innerHTML = tx('Облако Telegram: <span class="account-callsign">{name}</span> · синхронизация активна', 'androidLinkedStatus', { name: escapeCloudHtml(label) });
    } else if (getTelegramInitData()) {
      const label = pilotName || tx('Пилот', 'lbDefaultPilot');
      statusEl.innerHTML = tx('Позывной: <span class="account-callsign">{name}</span> · облако Telegram активно', 'tmaPilotStatus', { name: escapeCloudHtml(label) });
    } else if (readGuestSession()?.mergeTarget) {
      statusEl.textContent = tx('Гостевой перенос не завершён. Войди в прежний Telegram-аккаунт, чтобы повторить. Прогресс на устройстве сохранён.', 'androidGuestMergeReconnect');
    } else if (pilotName) {
      statusEl.innerHTML = tx('Гостевой режим · позывной <span class="account-callsign">{name}</span> · Топ активен', 'androidGuestPilotStatus', { name: escapeCloudHtml(pilotName) });
    } else {
      statusEl.textContent = tx('Гостевой режим · сохранения на устройстве · общий Топ активен', 'androidGuestStatus');
    }
  }
  if (callsignBtn) {
    callsignBtn.hidden = waiting || (!hasApi && !pilotName);
  }
  if (connectRow) {
    connectRow.hidden = !android || !!user || waiting;
  }
  if (loginBtn) {
    loginBtn.hidden = !android || !!user || waiting;
    loginBtn.disabled = waiting;
  }
  if (cancelBtn) cancelBtn.hidden = !android || !waiting;
  if (logoutBtn) logoutBtn.hidden = !android || !user || waiting;
  if (!android || !!user || waiting) setAndroidCloudHelpOpen(false);
}

export function cancelAndroidTelegramLogin(reasonText = null) {
  if (ANDROID_LOGIN_STATE?.timer) clearInterval(ANDROID_LOGIN_STATE.timer);
  ANDROID_LOGIN_STATE = null;
  refreshAndroidAccountUi(reasonText);
}

export async function pollAndroidLoginOnce() {
  const st = ANDROID_LOGIN_STATE;
  if (!st || st.inFlight) return null;
  if (Date.now() > st.expiresAt) {
    cancelAndroidTelegramLogin(tx('Ссылка для входа устарела. Нажми «Подключить облачные сохранения» снова.', 'androidLoginExpired'));
    return { ok: false, error: 'expired' };
  }
  st.inFlight = true;
  try {
    const res = await cloudFetchJson('/api/raid/auth/poll', {
      method: 'POST',
      body: { nonce: st.nonce, poll_secret: st.pollSecret },
      authRequired: false,
    });
    if (!ANDROID_LOGIN_STATE || ANDROID_LOGIN_STATE.nonce !== st.nonce) return res;
    if (res.ok && res.status === 'pending') return res;
    if (res.ok && res.status === 'denied') {
      cancelAndroidTelegramLogin(tx('Подключение Telegram отменено.', 'androidLoginDenied'));
      return res;
    }
    if (res.ok && res.status === 'approved' && res.token && res.user?.tg_id) {
      const guestSession = readGuestSession();
      const sameTarget = !guestSession?.mergeTarget || guestSession.mergeTarget === res.user.tg_id;
      if (guestSession && sameTarget) writeGuestSession({ ...guestSession, mergeTarget: res.user.tg_id });
      cancelAndroidTelegramLogin();
      try { window.RaidAndroid?.setAuthSession?.(res.token, JSON.stringify(res.user)); } catch (e) {}
      CLOUD_INITIAL_SYNCED = false;
      switchAndroidAccount(res.user.tg_id, { mergeGuest: sameTarget });
      const transferred = guestSession && sameTarget ? await retryPendingGuestMerge({ force: true }) : null;
      LEADERBOARD_CACHE.clear();
      DAILY_LEADERBOARD_CACHE.clear();
      const label = res.user.display_name || (res.user.username ? '@' + res.user.username : '#' + res.user.tg_id);
      const pending = !!guestSession && (!sameTarget || !transferred?.ok);
      refreshAndroidAccountUi(pending && !readGuestSession()?.mergeTarget
        ? tx('Облако подключено. Гостевой перенос ещё не подтверждён; данные сохранены, попробуем снова.', 'androidGuestMergePending') : null);
      flash(pending
        ? tx('Облако подключено; гостевой перенос пока не подтверждён. Данные сохранены.', 'androidGuestMergePendingFlash')
        : tx('Облачные сохранения подключены ({name}) — прогресс объединён!', 'androidLoginLinkedFlash', { name: label }));
      await syncCloudProfileNow({ forceBackfill: true });
      return { ...res, ...(guestSession && (!sameTarget || !transferred?.ok) ? { guest_merge_pending: true } : {}) };
    }
    if (res.status === 404 || res.status === 410) {
      cancelAndroidTelegramLogin(tx('Ссылка для входа устарела. Нажми «Подключить облачные сохранения» снова.', 'androidLoginExpired'));
    }
    return res;
  } finally {
    if (st) st.inFlight = false;
  }
}

export async function startAndroidTelegramLogin() {
  if (!isAndroidApp()) return null;
  if (ANDROID_LOGIN_STATE) return null;
  setAndroidCloudHelpOpen(false);
  refreshAndroidAccountUi(tx('Подключаемся к серверу…', 'androidLoginStarting'));
  const deviceLabel = (() => {
    try { return String(window.RaidAndroid?.getDeviceLabel?.() || 'Android').slice(0, 64); }
    catch (e) { return 'Android'; }
  })();
  const res = await cloudFetchJson('/api/raid/auth/start', {
    method: 'POST',
    body: { device_label: deviceLabel },
    authRequired: false,
  });
  if (!res.ok || !res.nonce || !res.poll_secret || !res.bot_url) {
    refreshAndroidAccountUi(tx('Не удалось подключить облачные сохранения. Проверь интернет.', 'androidLoginStartFail'));
    return res;
  }
  ANDROID_LOGIN_STATE = {
    nonce: res.nonce,
    pollSecret: res.poll_secret,
    expiresAt: Date.now() + Math.max(60, Number(res.expires_in) || 600) * 1000,
    inFlight: false,
    timer: setInterval(() => { void pollAndroidLoginOnce(); }, 2500),
  };
  refreshAndroidAccountUi();
  try {
    if (typeof window.RaidAndroid?.openExternalUrl === 'function') {
      window.RaidAndroid.openExternalUrl(res.bot_url);
    } else if (typeof window.open === 'function') {
      window.open(res.bot_url, '_blank', 'noopener');
    }
  } catch (e) {}
  return res;
}

export async function logoutAndroidTelegram() {
  if (!isAndroidApp()) return false;
  cancelAndroidTelegramLogin();
  if (getAndroidAuthToken()) {
    await cloudFetchJson('/api/raid/auth/logout', { method: 'POST', body: {}, authRequired: true });
  }
  try { window.RaidAndroid?.clearAuthSession?.(); } catch (e) {}
  CLOUD_INITIAL_SYNCED = false;
  LEADERBOARD_CACHE.clear();
  DAILY_LEADERBOARD_CACHE.clear();
  switchAndroidAccount(null);
  if (resolveCloudApiUrl()) await ensureGuestLeaderboardSession({ sync: false });
  refreshAndroidAccountUi(readGuestSession()?.mergeTarget ? null : tx('Облако отключено — гостевой режим (общий Топ активен).', 'androidLogoutDone'));
  return true;
}

// --- Custom Callsign Modal & Profile Reset Modal ---------------------------
export function isCallsignModalOpen() {
  const m = el('callsign-modal');
  return !!(m && !m.hidden && m.classList.contains('show'));
}
export function openCallsignModal() {
  const m = el('callsign-modal');
  if (!m) return false;
  const vis = el('picker-visual');
  if (vis?.open) vis.open = false;
  const input = el('callsign-input');
  const status = el('callsign-status');
  if (status) { status.textContent = ''; status.hidden = true; }
  if (input) {
    input.value = getCurrentPilotName();
    input.placeholder = tx('Например: Стальной Волк', 'callsignPlaceholder');
  }
  m.hidden = false;
  m.classList.add('show');
  input?.focus();
  input?.select?.();
  return true;
}
export function closeCallsignModal() {
  const m = el('callsign-modal');
  if (!m) return;
  m.classList.remove('show');
  m.hidden = true;
}
export async function submitCallsignChange() {
  const input = el('callsign-input');
  const statusEl = el('callsign-status');
  const saveBtn = el('callsign-save-btn');
  const showStatus = msg => { if (statusEl) { statusEl.textContent = msg; statusEl.hidden = !msg; } };
  const cleaned = String(input?.value || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (cleaned.length < 2) {
    showStatus(tx('Позывной должен быть от 2 до 20 символов.', 'callsignTooShort'));
    return { ok: false, error: 'invalid_callsign' };
  }
  if (saveBtn) saveBtn.disabled = true;
  showStatus(tx('Сохраняем позывной…', 'callsignSaving'));
  try {
    if (!hasCloudAuth() && resolveCloudApiUrl()) {
      await ensureGuestLeaderboardSession();
    }
    let savedName = cleaned;
    if (hasCloudAuth()) {
      const res = await cloudFetchJson('/api/raid/profile/name', {
        method: 'POST',
        body: { display_name: cleaned },
        authRequired: true,
      });
      if (!res.ok) {
        if (res.error === 'invalid_callsign') {
          showStatus(tx('Позывной должен быть от 2 до 20 символов.', 'callsignTooShort'));
        } else {
          showStatus(tx('Не удалось сохранить позывной. Проверь подключение к сети.', 'callsignSaveFail'));
        }
        return res;
      }
      savedName = res.display_name || cleaned;
    }
    try { profileStorage.setItem(CUSTOM_CALLSIGN_KEY, savedName); } catch (e) {}
    const guest = readGuestSession();
    if (guest && !hasTelegramCloudAuth()) {
      writeGuestSession({ token: guest.token, user: { ...guest.user, display_name: savedName } });
    }
    LEADERBOARD_CACHE.clear();
    DAILY_LEADERBOARD_CACHE.clear();
    refreshAndroidAccountUi();
    closeCallsignModal();
    if (HISTORY_OPEN && el('history-section')?.value === 'leaderboard') {
      renderRunHistory();
    }
    if (isAdventModalOpen()) {
      renderAdventModal();
    }
    flash(tx('Позывной обновлён: {name}', 'callsignSavedFlash', { name: savedName }));
    return { ok: true, display_name: savedName };
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

export function isResetProfileModalOpen() {
  const m = el('reset-profile-modal');
  return !!(m && !m.hidden && m.classList.contains('show'));
}
export function openResetProfileModal() {
  const m = el('reset-profile-modal');
  if (!m) return false;
  const vis = el('picker-visual');
  if (vis?.open) vis.open = false;
  const status = el('reset-profile-status');
  if (status) { status.textContent = ''; status.hidden = true; }
  const hint = el('reset-profile-hint');
  if (hint) {
    hint.textContent = hasTelegramCloudAuth()
      ? tx('Весь прогресс этого профиля — локальный и в облаке Telegram (уровни и открытые мехи, достижения, история забегов, награды Адвента и рекорды в Топе) — будет удалён без возможности восстановления, чтобы можно было начать игру заново.', 'resetProfileHintCloud')
      : tx('Весь прогресс этого профиля (уровни и открытые мехи, достижения, история забегов, награды Адвента и рекорды в Топе) будет удалён без возможности восстановления, чтобы можно было начать игру заново.', 'resetProfileHintLocal');
  }
  m.hidden = false;
  m.classList.add('show');
  el('reset-profile-cancel-btn')?.focus();
  return true;
}
export function closeResetProfileModal() {
  const m = el('reset-profile-modal');
  if (!m) return;
  m.classList.remove('show');
  m.hidden = true;
}
export async function confirmResetProfile() {
  const statusEl = el('reset-profile-status');
  const confirmBtn = el('reset-profile-confirm-btn');
  const showStatus = msg => { if (statusEl) { statusEl.textContent = msg; statusEl.hidden = !msg; } };
  if (confirmBtn) confirmBtn.disabled = true;
  showStatus(tx('Удаляем профиль…', 'resetProfileWorking'));
  try {
    if (CLOUD_SYNC_TIMER) { clearTimeout(CLOUD_SYNC_TIMER); CLOUD_SYNC_TIMER = null; }
    if (CLOUD_ACTIVE_RUN_TIMER) { clearTimeout(CLOUD_ACTIVE_RUN_TIMER); CLOUD_ACTIVE_RUN_TIMER = null; }
    if (hasCloudAuth()) {
      await cloudFetchJson('/api/raid/profile/reset', {
        method: 'POST',
        body: { confirm: true },
        authRequired: true,
      });
    }
    if (!hasTelegramCloudAuth()) clearGuestSession();
    CLOUD_INITIAL_SYNCED = false;
    CLOUD_RUN_DIRTY = false;
    LEADERBOARD_CACHE.clear();
    DAILY_LEADERBOARD_CACHE.clear();
    resetLocalProfileStorage();
    applyCosmeticsToDom();
    syncGarageSnow();
    updateAdventGarageBadge();
    applyBeerRewardFrame();
    try { renderSeasonalGarageBanner(); } catch (e) {}
    closeResetProfileModal();
    if (!hasTelegramCloudAuth() && resolveCloudApiUrl()) {
      await ensureGuestLeaderboardSession({ sync: false });
    }
    refreshAndroidAccountUi();
    if (HISTORY_OPEN) renderRunHistory();
    else if (pickerOpen) showClassPicker();
    flash(tx('Профиль удалён — начинаем с чистого листа!', 'resetProfileDoneFlash'));
    return { ok: true };
  } finally {
    if (confirmBtn) confirmBtn.disabled = false;
  }
}

export function applyAndroidOtaState(rawOrObj = null) {
  const banner = el('android-ota-banner');
  if (!banner) return;
  if (!isAndroidApp()) { banner.hidden = true; return; }
  let state = rawOrObj;
  if (state === null) {
    try {
      const raw = window.RaidAndroid?.getOtaStatusJson?.();
      state = raw ? JSON.parse(raw) : ANDROID_OTA_STATE;
    } catch (e) { state = ANDROID_OTA_STATE; }
  } else if (typeof state === 'string') {
    try { state = JSON.parse(state); } catch (e) { state = null; }
  }
  ANDROID_OTA_STATE = state && typeof state === 'object' ? state : null;
  const textEl = el('android-ota-text');
  const btnEl = el('android-ota-apply-btn');
  if (!ANDROID_OTA_STATE || (!ANDROID_OTA_STATE.ready && !ANDROID_OTA_STATE.apkUpdate)) {
    banner.hidden = true;
    return;
  }
  if (ANDROID_OTA_STATE.ready) {
    if (textEl) textEl.textContent = tx('Сборка {build}', 'androidOtaWebReady', { build: String(ANDROID_OTA_STATE.build || '').slice(0, 12) });
    if (btnEl) btnEl.textContent = tx('Обновить', 'androidOtaWebBtn');
  } else if (ANDROID_OTA_STATE.apkUpdate) {
    if (textEl) textEl.textContent = tx('APK {version}', 'androidOtaApkReady', { version: String(ANDROID_OTA_STATE.apkVersion || '') });
    if (btnEl) btnEl.textContent = tx('Скачать', 'androidOtaApkBtn');
  }
  banner.hidden = false;
}

export function triggerAndroidOtaAction() {
  if (!isAndroidApp() || !ANDROID_OTA_STATE) return;
  try {
    if (ANDROID_OTA_STATE.ready && typeof window.RaidAndroid?.applyOtaUpdate === 'function') {
      window.RaidAndroid.applyOtaUpdate();
    } else if (ANDROID_OTA_STATE.apkUpdate && typeof window.RaidAndroid?.installApkUpdate === 'function') {
      window.RaidAndroid.installApkUpdate();
    }
  } catch (e) {}
}

// --- In-game Feedback Modal (works with OR without Telegram) ---------------
let FEEDBACK_CATEGORY = 'bug';
let FEEDBACK_ATTACHMENT_FILE = null;
const MAX_FEEDBACK_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FEEDBACK_VIDEO_BYTES = 20 * 1024 * 1024;
const FEEDBACK_IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif)$/i;
const FEEDBACK_VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|3gp|mkv)$/i;

function classifyFeedbackFile(file) {
  if (!file) return null;
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '');
  if (type.startsWith('image/') || FEEDBACK_IMAGE_EXT_RE.test(name)) return 'photo';
  if (type.startsWith('video/') || FEEDBACK_VIDEO_EXT_RE.test(name)) return 'video';
  return null;
}
function formatAttachmentSize(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} ${tx('МБ', 'fbUnitMb')}`;
  return `${Math.max(1, Math.round(n / 1024))} ${tx('КБ', 'fbUnitKb')}`;
}
export function refreshFeedbackAttachmentUi() {
  const chip = el('feedback-file-chip');
  const nameEl = el('feedback-file-name');
  if (!chip || !nameEl) return;
  if (!FEEDBACK_ATTACHMENT_FILE) {
    chip.hidden = true;
    nameEl.textContent = '';
    return;
  }
  const kind = classifyFeedbackFile(FEEDBACK_ATTACHMENT_FILE);
  const icon = kind === 'video' ? '🎬' : '🖼';
  const fname = String(FEEDBACK_ATTACHMENT_FILE.name || (kind === 'video' ? 'video.mp4' : 'screenshot.png'));
  nameEl.textContent = `${icon} ${fname} · ${formatAttachmentSize(FEEDBACK_ATTACHMENT_FILE.size)}`;
  chip.hidden = false;
}
export function clearFeedbackAttachment() {
  FEEDBACK_ATTACHMENT_FILE = null;
  const input = el('feedback-file-input');
  if (input) try { input.value = ''; } catch (e) {}
  refreshFeedbackAttachmentUi();
}
export function setFeedbackAttachmentFile(file) {
  const statusEl = el('feedback-status');
  const showStatus = msg => { if (statusEl) { statusEl.textContent = msg; statusEl.hidden = !msg; } };
  if (!file) { clearFeedbackAttachment(); return { ok: true }; }
  const kind = classifyFeedbackFile(file);
  if (!kind) {
    clearFeedbackAttachment();
    showStatus(tx('Поддерживаются только изображения (скриншоты) и видео.', 'fbFileUnsupported'));
    return { ok: false, error: 'unsupported_attachment_type' };
  }
  const maxBytes = kind === 'photo' ? MAX_FEEDBACK_IMAGE_BYTES : MAX_FEEDBACK_VIDEO_BYTES;
  if ((Number(file.size) || 0) > maxBytes) {
    clearFeedbackAttachment();
    showStatus(kind === 'photo'
      ? tx('Скриншот слишком большой (максимум 10 МБ).', 'fbPhotoTooLarge')
      : tx('Видео слишком большое (максимум 20 МБ).', 'fbVideoTooLarge'));
    return { ok: false, error: 'attachment_too_large' };
  }
  FEEDBACK_ATTACHMENT_FILE = file;
  showStatus('');
  refreshFeedbackAttachmentUi();
  return { ok: true, kind };
}
export function isFeedbackModalOpen() {
  const m = el('feedback-modal');
  return !!(m && !m.hidden && m.classList.contains('show'));
}
export function syncFeedbackPlaceholders() {
  const ta = el('feedback-text');
  const contact = el('feedback-contact');
  if (ta) ta.placeholder = tx('Опиши баг, идею или впечатление (от 5 символов)…', 'fbPlaceholderText');
  if (contact) {
    contact.placeholder = tx('Контакт для ответа (необязательно: почта или ник 4PDA)', 'fbPlaceholderContact');
    contact.hidden = hasTelegramCloudAuth();
  }
  refreshFeedbackAttachmentUi();
}
export function openFeedbackModal() {
  const m = el('feedback-modal');
  if (!m) return false;
  const vis = el('picker-visual');
  if (vis?.open) vis.open = false;
  const status = el('feedback-status');
  if (status) { status.textContent = ''; status.hidden = true; }
  syncFeedbackPlaceholders();
  m.hidden = false;
  m.classList.add('show');
  el('feedback-text')?.focus();
  return true;
}
export function closeFeedbackModal() {
  const m = el('feedback-modal');
  if (!m) return;
  m.classList.remove('show');
  m.hidden = true;
}
export function setFeedbackCategory(cat) {
  FEEDBACK_CATEGORY = ['bug', 'idea', 'review', 'other'].includes(cat) ? cat : 'other';
  document.querySelectorAll('#feedback-cats [data-fb-cat]').forEach(btn => {
    const active = btn.dataset.fbCat === FEEDBACK_CATEGORY;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}
export async function submitInAppFeedback() {
  const ta = el('feedback-text');
  const contactEl = el('feedback-contact');
  const statusEl = el('feedback-status');
  const sendBtn = el('feedback-send-btn');
  const text = String(ta?.value || '').trim();
  const showStatus = msg => { if (statusEl) { statusEl.textContent = msg; statusEl.hidden = !msg; } };
  if (text.length < 5) {
    showStatus(tx('Напиши хотя бы 5 символов.', 'fbTooShort'));
    return { ok: false, error: 'too_short' };
  }
  const buildId = document.querySelector('meta[name="raid-build"]')?.content || '';
  const deviceLabel = (() => {
    try { return String(window.RaidAndroid?.getDeviceLabel?.() || '').slice(0, 64); } catch (e) { return ''; }
  })();
  const flavor = (() => {
    try { return String(window.RaidAndroid?.getFlavor?.() || '').slice(0, 16); } catch (e) { return ''; }
  })();
  const platform = isAndroidApp() ? (flavor ? `android-${flavor}` : 'android') : (getTelegramInitData() ? 'telegram' : 'web');
  const contactVal = String(contactEl?.value || '').trim().slice(0, 80);
  if (sendBtn) sendBtn.disabled = true;
  showStatus(FEEDBACK_ATTACHMENT_FILE
    ? tx('Загружаем вложение и отправляем…', 'fbSendingMedia')
    : tx('Отправляем…', 'fbSending'));
  try {
    let bodyPayload;
    if (FEEDBACK_ATTACHMENT_FILE && typeof FormData === 'function') {
      const fd = new FormData();
      fd.append('category', FEEDBACK_CATEGORY);
      fd.append('text', text);
      fd.append('contact', contactVal);
      fd.append('build_id', buildId);
      fd.append('device_label', deviceLabel);
      fd.append('platform', platform);
      fd.append('file', FEEDBACK_ATTACHMENT_FILE, FEEDBACK_ATTACHMENT_FILE.name || 'attachment');
      bodyPayload = fd;
    } else {
      bodyPayload = {
        category: FEEDBACK_CATEGORY,
        text,
        contact: contactVal,
        build_id: buildId,
        device_label: deviceLabel,
        platform,
      };
    }
    const res = await cloudFetchJson('/api/raid/feedback', {
      method: 'POST',
      authRequired: false,
      body: bodyPayload,
    });
    if (res.ok) {
      if (ta) ta.value = '';
      clearFeedbackAttachment();
      showStatus(tx('Спасибо! Отзыв #{id} отправлен разработчику.', 'fbSentOk', { id: res.feedback_id || '' }));
      flash(tx('Спасибо! Отзыв #{id} отправлен разработчику.', 'fbSentOk', { id: res.feedback_id || '' }));
      return res;
    }
    if (res.status === 429) {
      showStatus(tx('Слишком частая отправка — подожди пару минут.', 'fbRateLimit'));
    } else if (res.status === 413 || res.error === 'attachment_too_large') {
      showStatus(tx('Файл слишком большой (фото до 10 МБ, видео до 20 МБ).', 'fbFileTooLarge'));
    } else if (res.error === 'unsupported_attachment_type') {
      showStatus(tx('Поддерживаются только изображения (скриншоты) и видео.', 'fbFileUnsupported'));
    } else {
      showStatus(tx('Не удалось отправить отзыв. Проверь подключение к интернету.', 'fbSendFail'));
    }
    return res;
  } finally {
    if (sendBtn) sendBtn.disabled = false;
  }
}
const VALID_LB_PERIODS = new Set(['day', 'week', 'all']);
let LEADERBOARD_PERIOD = 'all';
export function getLeaderboardPeriod() { return LEADERBOARD_PERIOD; }
export function setLeaderboardPeriod(period) {
  LEADERBOARD_PERIOD = VALID_LB_PERIODS.has(period) ? period : 'all';
  return LEADERBOARD_PERIOD;
}
export async function fetchLeaderboard(category, { force = false, period = LEADERBOARD_PERIOD } = {}) {
  const cat = Math.max(0, Math.min(5, Number(category) || 0));
  const p = VALID_LB_PERIODS.has(period) ? period : 'all';
  const cacheKey = `${cat}:${p}`;
  const cached = LEADERBOARD_CACHE.get(cacheKey);
  if (!force && cached && (Date.now() - cached.fetchedAt) < CLOUD_LEADERBOARD_TTL_MS) {
    return cached.data;
  }
  const res = await cloudFetchJson(`/api/raid/leaderboard?category=${cat}&period=${encodeURIComponent(p)}&limit=50`, { method: 'GET', authRequired: false });
  if (res.ok) {
    LEADERBOARD_CACHE.set(cacheKey, { data: res, fetchedAt: Date.now() });
    return res;
  }
  return res;
}

const DAILY_LEADERBOARD_CACHE = new Map();

export async function submitDailyRunToCloud(payload) {
  if (!resolveCloudApiUrl()) return { ok: false, error: 'no_cloud' };
  if (!hasCloudAuth()) await ensureGuestLeaderboardSession();
  if (!hasCloudAuth()) return { ok: false, error: 'no_cloud' };
  // An older server responds 404 rather than putting the new seasonal rules
  // into #136's board. Local progress remains intact until replay after rollout.
  const res = await cloudFetchJson('/api/raid/daily/v3/submit', { method: 'POST', body: payload });
  if (res.ok && payload?.daily_date) {
    for (const key of DAILY_LEADERBOARD_CACHE.keys()) {
      if (key.startsWith(`${payload.daily_date}:`)) DAILY_LEADERBOARD_CACHE.delete(key);
    }
  }
  return res;
}

export async function fetchDailyLeaderboard(dateStr, { force = false, challenge = '' } = {}) {
  if (!resolveCloudApiUrl()) return { ok: false, error: 'no_cloud' };
  const date = String(dateStr || ''), rule = String(challenge || '');
  const key = `${date}:${rule}`;
  const cached = !force ? DAILY_LEADERBOARD_CACHE.get(key) : null;
  if (cached && (Date.now() - cached.fetchedAt) < CLOUD_LEADERBOARD_TTL_MS) return cached.data;
  const res = await cloudFetchJson(`/api/raid/daily/v3/leaderboard?date=${encodeURIComponent(date)}&daily_challenge=${encodeURIComponent(rule)}&limit=50`, {
    method: 'GET',
    authRequired: false,
  });
  if (res.ok) DAILY_LEADERBOARD_CACHE.set(key, { data: res, fetchedAt: Date.now() });
  return res;
}
export function createPilotCallsignBar(fallbackName = '') {
  if (!resolveCloudApiUrl() && !hasCloudAuth()) return null;
  const name = getCurrentPilotName() || fallbackName || tx('Пилот', 'lbDefaultPilot');
  const row = document.createElement('div');
  row.className = 'lb-pilot-bar';
  row.innerHTML = `<span>${tx('Твой позывной:', 'lbYourCallsign')} <strong class="lb-pilot-callsign">${escapeCloudHtml(name)}</strong></span><button type="button" class="lb-rename-btn" id="lb-rename-btn">${tx('✏️ Позывной', 'lbRenameBtn')}</button>`;
  row.querySelector('.lb-rename-btn')?.addEventListener('click', () => { openCallsignModal(); });
  return row;
}
function safePilotDisplayName(rawName) {
  const cleaned = String(rawName || '').replace(/[\u200B-\u200F\uFEFF\u2800\u3164\u00AD\u034F]/g, '').trim();
  return cleaned || tx('Пилот', 'lbDefaultPilot');
}
export function renderLeaderboardPayload(body, cat, data, period = LEADERBOARD_PERIOD) {
  if (!body) return;
  body.innerHTML = '';
  const p = VALID_LB_PERIODS.has(data?.period) ? data.period : (VALID_LB_PERIODS.has(period) ? period : 'all');
  const bar = document.createElement('div');
  bar.className = 'lb-header-bar';
  const total = Number(data?.total_players || 0);
  const countLabel = p === 'day'
    ? tx('За день · игроков: <strong>{total}</strong>', 'lbPlayersDay', { total })
    : (p === 'week'
      ? tx('За неделю · игроков: <strong>{total}</strong>', 'lbPlayersWeek', { total })
      : tx('Игроков в категории: <strong>{total}</strong>', 'lbPlayersInCat', { total }));
  bar.innerHTML = `<span>${countLabel}</span><button class="lb-refresh-btn" type="button" id="lb-refresh-btn">${tx('Обновить', 'lbRefresh')}</button>`;
  body.appendChild(bar);
  bar.querySelector('#lb-refresh-btn')?.addEventListener('click', () => {
    renderLeaderboardSection(body, cat, { force: true, period: p });
  });

  const pilotBar = createPilotCallsignBar(data?.me?.display_name || '');
  if (pilotBar) body.appendChild(pilotBar);

  const loc = langLocale();
  const ptsWord = tx('очк.', 'lbPts');
  const diffShort = tData(['Лёгкий', 'Норма', 'Сложный', 'Кошмар'], 'diffShortNames');
  if (data?.me) {
    const me = data.me;
    const cls = CLASS_BY_ID[me.class_id] || CLASS_BY_ID.adventurer;
    const banner = document.createElement('div');
    banner.className = 'lb-me-banner';
    banner.innerHTML = `<span>${tx('Твоё место: <strong>#{rank}</strong> <small>из {total}</small>', 'lbYourRank', { rank: me.rank, total })}</span><span><strong>${Number(me.score || 0).toLocaleString(loc)}</strong> ${ptsWord} · <small>${escapeCloudHtml(cls.name)}</small></span>`;
    body.appendChild(banner);
  }

  const entries = Array.isArray(data?.entries) ? data.entries : [];
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    const emptyText = p === 'day'
      ? tx('За сегодня в этой категории ещё нет рекордов.<br>Заверши забег — и возглавь дневной топ!', 'lbEmptyDay')
      : (p === 'week'
        ? tx('На этой неделе в этой категории ещё нет рекордов.<br>Заверши забег — и стань лидером недели!', 'lbEmptyWeek')
        : tx('В этой категории пока нет рекордов.<br>Заверши забег — и займи первую строчку!', 'lbEmpty'));
    empty.innerHTML = `<span class="history-empty-ico" aria-hidden="true">${p === 'day' ? '☀️' : (p === 'week' ? '📅' : '🌍')}</span><p>${emptyText}</p>`;
    body.appendChild(empty);
    return;
  }

  entries.forEach(entry => {
    const card = document.createElement('article');
    const rank = Number(entry.rank || 0);
    const cls = CLASS_BY_ID[entry.class_id] || CLASS_BY_ID.adventurer;
    const headSrc = CLASS_HEAD_ART[entry.class_id] || CLASS_HEAD_ART.adventurer;
    const rankClass = rank >= 1 && rank <= 3 ? ` rank-${rank}` : '';
    const diffTag = cat > 3 ? ` · ${diffShort[entry.difficulty] || ''}` : '';
    const beatenCount = Number(entry.beaten_count || 0);
    const beatenByMe = !!entry.beaten_by_me;
    const beatenTag = beatenByMe
      ? `<span class="hr-tag hr-tag-beer-done">${tx('✓ Побит тобой', 'beerTagBeatenByMe')}</span>`
      : (beatenCount > 0
        ? `<span class="hr-tag hr-tag-beer">${beatenCount > 1 ? tx('Побит ×{n}', 'beerTagBeatenMulti', { n: beatenCount }) : tx('Побит', 'beerTagBeaten')}</span>`
        : '');
    const badges = [
      entry.is_me ? `<span class="lb-you-tag">${tx('Ты', 'lbYou')}</span>` : '',
      entry.won ? `<span class="hr-tag hr-tag-win">${tx('Победа', 'lbWin')}</span>` : '',
      beatenTag,
    ].filter(Boolean).join('');
    const cosBadge = getCosmeticBadgeGlyph(entry.badge);
    const cosTitle = getCosmeticTitleLabel(entry.title);
    const badgeStamp = getAdventStampLabel(entry.badge_year), titleStamp = getAdventStampLabel(entry.title_year);
    const canChallenge = !!entry.challengeable;
    const beatenByNote = entry.is_me && beatenCount > 0 && entry.last_beaten_by
      ? `<div class="lb-beaten-by">${tx('Последний, кто побил твой сид: {name}', 'beerBeatenByNote', { name: escapeCloudHtml(entry.last_beaten_by) })}</div>`
      : '';
    card.className = 'history-record history-run-card lb-row' + (entry.is_me ? ' is-me' : '') + (beatenCount > 0 ? ' is-beaten' : '');
    card.dataset.rank = String(rank);
    card.innerHTML = `
      <div class="hr-top">
        <span class="hr-rank${rankClass}">${rank}</span>
        <img class="hr-mech-img" src="${headSrc}" alt="" loading="lazy">
        <div class="hr-title-col">
          <div class="hr-name-row">${cosBadge ? `<span class="lb-cos-badge">${escapeCloudHtml(cosBadge)}</span>${badgeStamp ? `<span class="lb-cos-stamp">${escapeCloudHtml(badgeStamp)}</span>` : ''}` : ''}<h4>${escapeCloudHtml(safePilotDisplayName(entry.display_name))}</h4>${badges}</div>
          ${cosTitle ? `<div class="lb-cos-title">«${escapeCloudHtml(cosTitle)}»${titleStamp ? ` · ${escapeCloudHtml(titleStamp)}` : ''}</div>` : ''}
          ${getLeaderboardFrameHtml(entry)}
          <div class="hr-meta">${tx('{cls} · Ход {turn}{diff}', 'lbMetaTurn', { cls: escapeCloudHtml(cls.name), turn: Number(entry.turn || 1), diff: diffTag })}</div>
          ${beatenByNote}
          ${getLeaderboardProfileHtml(entry)}
        </div>
        <div class="hr-score"><strong>${Number(entry.score || 0).toLocaleString(loc)}</strong><span>${ptsWord}</span></div>
      </div>
      ${canChallenge ? `<div class="lb-beer-row"><button type="button" class="lb-beer-btn${beatenByMe ? ' done' : ''}">${beatenByMe ? tx('Ещё раз', 'beerRetryBtn') : tx('Лучше!', 'beerChallengeBtn')}</button></div>` : ''}`;
    if (canChallenge) {
      card.querySelector('.lb-beer-btn')?.addEventListener('click', () => {
        startBeerChallengeFromEntry(entry, cat);
      });
    }
    body.appendChild(card);
  });
}

// --- «Подержи моё пиво» / Beer Challenges (Weekly Social Mode) -------------
const BEER_FRAME_IDS = new Set(['beer_gold', 'beer_silver', 'beer_bronze']);

export function readBeerLocalState() {
  const fallback = { reward: { frame: '', rank: 0, wins: 0, week_key: '', earned_week: '' }, frameEnabled: true, notices: [] };
  try {
    const raw = profileStorage.getItem(BEER_STATE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    const reward = parsed.reward && typeof parsed.reward === 'object' ? {
      frame: BEER_FRAME_IDS.has(parsed.reward.frame) ? parsed.reward.frame : '',
      rank: Number(parsed.reward.rank || 0),
      wins: Number(parsed.reward.wins || 0),
      week_key: String(parsed.reward.week_key || ''),
      earned_week: String(parsed.reward.earned_week || ''),
    } : fallback.reward;
    const frameEnabled = parsed.frameEnabled !== false;
    const notices = Array.isArray(parsed.notices) ? parsed.notices.slice(0, 10) : [];
    return { reward, frameEnabled, notices };
  } catch (e) {
    return fallback;
  }
}

export function writeBeerLocalState(state) {
  try {
    profileStorage.setItem(BEER_STATE_KEY, JSON.stringify({
      reward: state.reward || { frame: '', rank: 0, wins: 0, week_key: '', earned_week: '' },
      frameEnabled: state.frameEnabled !== false,
      notices: Array.isArray(state.notices) ? state.notices.slice(0, 10) : [],
    }));
  } catch (e) {}
}

export function applyBeerRewardFrame() {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const st = readBeerLocalState();
  const activeFrame = st.frameEnabled && BEER_FRAME_IDS.has(st.reward?.frame) ? st.reward.frame : '';
  if (activeFrame) document.documentElement.dataset.beerFrame = activeFrame;
  else delete document.documentElement.dataset.beerFrame;
}

export function toggleBeerFrameEnabled() {
  const st = readBeerLocalState();
  st.frameEnabled = !st.frameEnabled;
  writeBeerLocalState(st);
  applyBeerRewardFrame();
  return st.frameEnabled;
}

export function beerFrameLabel(frameId) {
  if (frameId === 'beer_gold') return tx('Золотая рамка вызовов', 'beerFrameGold');
  if (frameId === 'beer_silver') return tx('Серебряная рамка вызовов', 'beerFrameSilver');
  if (frameId === 'beer_bronze') return tx('Бронзовая рамка вызовов', 'beerFrameBronze');
  return '';
}

export function ingestBeerServerExtras(data) {
  if (!data || typeof data !== 'object') return;
  const st = readBeerLocalState();
  const prevFrame = st.reward?.frame || '';
  const prevTopNoticeId = st.notices?.[0]?.id || '';
  let changed = false;
  let storyEvt = null;
  const rawReward = data.beer_reward || data.my_reward;
  if (rawReward && typeof rawReward === 'object') {
    const nextReward = {
      frame: BEER_FRAME_IDS.has(rawReward.frame) ? rawReward.frame : '',
      rank: Number(rawReward.rank || 0),
      wins: Number(rawReward.wins || 0),
      week_key: String(rawReward.week_key || ''),
      earned_week: String(rawReward.earned_week || ''),
    };
    if (JSON.stringify(nextReward) !== JSON.stringify(st.reward)) {
      st.reward = nextReward;
      changed = true;
      if (nextReward.frame && nextReward.frame !== prevFrame) storyEvt = 'beer_frame_earned';
    }
  }
  if (Array.isArray(data.challenge_notices)) {
    st.notices = data.challenge_notices.slice(0, 10);
    changed = true;
    const nextTopId = st.notices[0]?.id || '';
    if (st.notices.length && nextTopId && nextTopId !== prevTopNoticeId) {
      storyEvt = 'beer_beaten_by_rival';
    }
  }
  if (changed) writeBeerLocalState(st);
  applyBeerRewardFrame();
  renderGarageBeerNotice();
  if (storyEvt) {
    setStoryEvent(storyEvt);
    if (pickerOpen && !classEditor) renderGarageComms({ animated: true });
  }
}

export async function ackBeerChallengeNotices(ids = null) {
  const st = readBeerLocalState();
  const toAck = Array.isArray(ids) && ids.length
    ? ids
    : st.notices.map(n => n?.id).filter(Boolean);
  st.notices = [];
  writeBeerLocalState(st);
  renderGarageBeerNotice();
  if (!resolveCloudApiUrl() || !hasCloudAuth()) return false;
  const res = await cloudFetchJson('/api/raid/challenges/ack', {
    method: 'POST',
    body: { ids: toAck },
    authRequired: true,
  });
  return !!(res && res.ok);
}

export function renderGarageBeerNotice() {
  if (typeof document === 'undefined') return;
  const host = el('garage-beer-notice');
  if (!host) return;
  const st = readBeerLocalState();
  const notices = Array.isArray(st.notices) ? st.notices : [];
  if (!notices.length) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  const latest = notices[0];
  const extra = notices.length > 1 ? tx(' (+ ещё {n})', 'beerNoticeMore', { n: notices.length - 1 }) : '';
  const name = escapeCloudHtml(latest.challenger_name || tx('Пилот', 'lbDefaultPilot'));
  const score = Number(latest.challenger_score || 0).toLocaleString(langLocale());
  const margin = Number(latest.margin || 0).toLocaleString(langLocale());
  host.hidden = false;
  host.innerHTML = `
    <div class="beer-notice-body">
      <span class="beer-notice-ico" aria-hidden="true">◎</span>
      <span class="beer-notice-text">${tx('<strong>{name}</strong> побил твой рекорд на том же сиде: <b>{score}</b> (+{margin}){extra}!', 'beerNoticeText', { name, score, margin, extra })}</span>
    </div>
    <div class="beer-notice-actions">
      <button type="button" class="beer-notice-go">${tx('Вызовы', 'beerNoticeOpenBtn')}</button>
      <button type="button" class="beer-notice-dismiss" aria-label="${tx('Закрыть уведомление', 'beerNoticeDismissAria')}">✕</button>
    </div>`;
  host.querySelector('.beer-notice-go')?.addEventListener('click', () => {
    void ackBeerChallengeNotices();
    openBeerChallengesTab();
  });
  host.querySelector('.beer-notice-dismiss')?.addEventListener('click', () => {
    void ackBeerChallengeNotices();
  });
}

export function startBeerChallengeFromEntry(entry, category = 1) {
  if (!entry || !entry.tg_id || !entry.history_id || !(Number(entry.seed) > 0)) return false;
  const challenge = {
    targetTgId: Number(entry.tg_id),
    targetHistoryId: String(entry.history_id),
    targetName: safePilotDisplayName(entry.display_name),
    targetScore: Math.max(0, Math.round(Number(entry.score || 0))),
    targetTurn: Math.max(1, Math.round(Number(entry.turn || 1))),
    category: Math.max(0, Math.min(5, Number(category ?? 1))),
    difficulty: Math.max(0, Math.min(3, Number(entry.difficulty ?? (category <= 3 ? category : 1)))),
    classId: String(entry.class_id || 'adventurer'),
    region: String(entry.region || 'earth'),
    seed: Number(entry.seed) >>> 0,
    classConfig: entry.class_config && typeof entry.class_config === 'object' ? entry.class_config : null,
    specialRoster: Array.isArray(entry.special_roster) ? entry.special_roster.slice(0, 120) : [],
  };
  closeRunHistory();
  return newGame(challenge.seed, null, challenge);
}

export async function submitBeerChallengeResult(state) {
  const ch = state?.beerChallenge;
  if (!ch) return { ok: false, beaten: false, score: 0, targetScore: 0, margin: 0 };
  const score = Math.max(0, Math.round(runScore()));
  const targetScore = Math.max(0, Math.round(Number(ch.targetScore || 0)));
  const margin = score - targetScore;
  if (score <= targetScore) {
    return { ok: true, beaten: false, already_beaten: false, score, targetScore, margin };
  }
  if (!resolveCloudApiUrl()) {
    return { ok: false, offline: true, beaten: true, score, targetScore, margin };
  }
  if (!hasCloudAuth()) {
    await ensureGuestLeaderboardSession({ sync: false });
  }
  if (!hasCloudAuth()) {
    return { ok: false, offline: true, beaten: true, score, targetScore, margin };
  }
  const res = await cloudFetchJson('/api/raid/challenges/submit', {
    method: 'POST',
    authRequired: true,
    body: {
      target_tg_id: ch.targetTgId,
      target_history_id: ch.targetHistoryId,
      score,
      turn: Math.max(1, Math.trunc(Number(state.turn || 1))),
      kills: Math.max(0, Math.trunc(Number(state.skullsKilled || 0))),
      won: !!state.won,
    },
  });
  if (res && res.ok) {
    LEADERBOARD_CACHE.clear();
    BEER_LB_CACHE.clear();
  }
  return {
    ok: !!(res && res.ok),
    beaten: true,
    already_beaten: !!res?.already_beaten,
    score,
    targetScore,
    margin,
    error: res?.error || '',
  };
}

export function buildGameoverBeerCard(state) {
  const ch = state?.beerChallenge;
  if (!ch) return null;
  const loc = langLocale();
  const score = Math.max(0, Math.round(runScore()));
  const targetScore = Math.max(0, Math.round(Number(ch.targetScore || 0)));
  const beaten = score > targetScore;
  const diff = Math.abs(score - targetScore);
  const name = escapeCloudHtml(ch.targetName || tx('Соперник', 'beerRival'));
  const card = document.createElement('div');
  card.className = 'gameover-beer-card' + (beaten ? ' beaten' : '');
  card.id = 'gameover-beer-card';
  card.innerHTML = `
    <div class="gbc-head">
      <span class="gbc-badge">${beaten ? tx('РЕКОРД ПОБИТ!', 'beerCardBeatenTitle') : tx('ВЫЗОВ НЕ ПРОЙДЕН', 'beerCardMissedTitle')}</span>
      <span class="gbc-seed">#${(Number(ch.seed) >>> 0).toString(16).slice(0, 6).toUpperCase()}</span>
    </div>
    <p class="gbc-desc">${beaten
      ? tx('Ты обошёл рекорд <strong>{name}</strong>: <b>{score}</b> против {target} (<b>+{diff}</b>)!', 'beerCardBeatenDesc', { name, score: score.toLocaleString(loc), target: targetScore.toLocaleString(loc), diff: diff.toLocaleString(loc) })
      : tx('Цель <strong>{name}</strong> — <b>{target}</b> очк. У тебя <b>{score}</b> (не хватило {diff}).', 'beerCardMissedDesc', { name, score: score.toLocaleString(loc), target: targetScore.toLocaleString(loc), diff: diff.toLocaleString(loc) })
    }</p>
    <p class="gbc-status" id="gbc-status">${beaten
      ? tx('Отправляем победу в недельный зачёт «Вызовы»…', 'beerCardSending')
      : tx('Попробуй ещё раз — этот же сид и мех готовы к реваншу!', 'beerCardTryAgainHint')
    }</p>
    <div class="gbc-note">${tx('Забеги-вызовы сохраняются отдельно в слот «Вызов» и не затирают обычные сохранения и Общий Топ.', 'beerCardIsolationNote')}</div>`;

  if (beaten) {
    void submitBeerChallengeResult(state).then(res => {
      const stEl = card.querySelector('#gbc-status');
      if (!stEl) return;
      if (res.ok && res.already_beaten) {
        stEl.textContent = tx('Этот рекорд ты уже побивал ранее — повторный зачёт не начисляется.', 'beerCardAlreadyBeaten');
      } else if (res.ok) {
        stEl.textContent = tx('✓ Победа засчитана в недельный зачёт «Вызовы»! Автору отправлено уведомление.', 'beerCardRecorded');
      } else {
        stEl.textContent = tx('Не удалось отправить результат на сервер — проверь подключение.', 'beerCardSendFail');
      }
    });
  }
  return card;
}

export async function fetchBeerLeaderboard(weekMode = 'current', { force = false } = {}) {
  const mode = weekMode === 'prev' ? 'prev' : 'current';
  const cached = BEER_LB_CACHE.get(mode);
  if (!force && cached && (Date.now() - cached.fetchedAt) < CLOUD_LEADERBOARD_TTL_MS) return cached.data;
  const res = await cloudFetchJson(`/api/raid/challenges/leaderboard?week=${encodeURIComponent(mode)}&limit=50`, {
    method: 'GET',
    authRequired: false,
  });
  if (res && res.ok) {
    BEER_LB_CACHE.set(mode, { data: res, fetchedAt: Date.now() });
    ingestBeerServerExtras(res);
  }
  return res;
}

export function renderBeerChallengesPayload(body, mode, data) {
  if (!body) return;
  body.innerHTML = '';
  const loc = langLocale();

  const weekBar = document.createElement('div');
  weekBar.className = 'beer-week-bar';
  weekBar.innerHTML = `
    <div class="beer-week-tabs" role="tablist">
      <button type="button" class="beer-week-tab${mode === 'current' ? ' active' : ''}" data-week="current">${tx('Эта неделя', 'beerWeekCurrent')}</button>
      <button type="button" class="beer-week-tab${mode === 'prev' ? ' active' : ''}" data-week="prev">${tx('Прошлая неделя', 'beerWeekPrev')}</button>
    </div>
    <button class="lb-refresh-btn" type="button" id="beer-refresh-btn">${tx('Обновить', 'lbRefresh')}</button>`;
  weekBar.querySelectorAll('.beer-week-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.week === 'prev' ? 'prev' : 'current';
      if (next === BEER_WEEK_MODE) return;
      BEER_WEEK_MODE = next;
      renderBeerChallengesSection(body, next);
    });
  });
  weekBar.querySelector('#beer-refresh-btn')?.addEventListener('click', () => {
    renderBeerChallengesSection(body, mode, { force: true });
  });
  body.appendChild(weekBar);

  const pilotBar = createPilotCallsignBar(data?.me?.display_name || '');
  if (pilotBar) body.appendChild(pilotBar);

  const intro = document.createElement('div');
  intro.className = 'beer-intro-card';
  const wkLabel = escapeCloudHtml(data?.week_key || '');
  const dedPitch = getBeerTabPitch();
  const dedFace = pilotPortraitForFestiveGear('adventurer');
  intro.innerHTML = `
    <div class="beer-intro-top">
      <strong>${tx('«Подержи моё пиво» · {week}', 'beerIntroTitle', { week: wkLabel })}</strong>
      <button type="button" class="beer-go-lb-btn">${tx('К Общему топу →', 'beerGoLbBtn')}</button>
    </div>
    ${dedPitch ? `<div class="beer-ded-pitch"><img class="beer-ded-avatar" data-pilot-class="adventurer" src="${dedFace}" alt="" decoding="async"><span>${escapeCloudHtml(dedPitch)}</span></div>` : ''}
    <p>${tx('Открой «Общий топ», нажми «Лучше!» на чужом рекорде и обгони его на том же сиде и мехе. Топ-3 недели получают боевую рамку меха на следующую неделю!', 'beerIntroDesc')}</p>`;
  intro.querySelector('.beer-go-lb-btn')?.addEventListener('click', () => {
    const sec = el('history-section');
    if (sec) { sec.value = 'leaderboard'; renderRunHistory(); }
  });
  body.appendChild(intro);

  const localBeer = readBeerLocalState();
  const rewardFrame = localBeer.reward?.frame || '';
  if (rewardFrame) {
    const rwCard = document.createElement('div');
    rwCard.className = 'beer-reward-card ' + rewardFrame;
    const enabled = localBeer.frameEnabled !== false;
    rwCard.innerHTML = `
      <div class="beer-rw-text">
        <strong>${beerFrameLabel(rewardFrame)}</strong>
        <small>${tx('Награда за #{rank} место на неделе {week}', 'beerRewardSubtitle', { rank: localBeer.reward.rank || 1, week: escapeCloudHtml(localBeer.reward.earned_week || '') })}</small>
      </div>
      <button type="button" class="beer-frame-toggle-btn">${enabled ? tx('Рамка: Вкл', 'beerFrameOn') : tx('Рамка: Выкл', 'beerFrameOff')}</button>`;
    rwCard.querySelector('.beer-frame-toggle-btn')?.addEventListener('click', (ev) => {
      const nextOn = toggleBeerFrameEnabled();
      ev.currentTarget.textContent = nextOn ? tx('Рамка: Вкл', 'beerFrameOn') : tx('Рамка: Выкл', 'beerFrameOff');
    });
    body.appendChild(rwCard);
  }

  const prevWinners = Array.isArray(data?.prev_winners) ? data.prev_winners : [];
  if (mode === 'current' && prevWinners.length) {
    const champs = document.createElement('div');
    champs.className = 'beer-prev-champs';
    champs.innerHTML = `<div class="beer-prev-title">${tx('Чемпионы прошлой недели ({week}) — наградная рамка:', 'beerPrevChampsTitle', { week: escapeCloudHtml(data?.prev_week_key || '') })}</div>
      <div class="beer-prev-list">${prevWinners.map((w, i) => `<span class="beer-champ-pill rank-${i + 1}">#${i + 1} ${escapeCloudHtml(w.display_name || '')} <b>(${Number(w.wins || 0)})</b></span>`).join('')}</div>`;
    body.appendChild(champs);
  }

  if (data?.me) {
    const me = data.me;
    const banner = document.createElement('div');
    banner.className = 'lb-me-banner';
    banner.innerHTML = `<span>${tx('Твоё место: <strong>#{rank}</strong> <small>из {total}</small>', 'lbYourRank', { rank: me.rank, total: Number(data?.total_players || 0) })}</span><span><strong>${Number(me.wins || 0)}</strong> <small>${tx('побито', 'beerWinsWord')}</small> · <small>+${Number(me.total_margin || 0).toLocaleString(loc)}</small></span>`;
    body.appendChild(banner);
  }

  const entries = Array.isArray(data?.entries) ? data.entries : [];
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.innerHTML = `<span class="history-empty-ico" aria-hidden="true">◎</span><p>${mode === 'prev'
      ? tx('На прошлой неделе ещё никто не побил чужой рекорд.', 'beerEmptyPrev')
      : tx('На этой неделе вызовов пока нет.<br>Зайди в «Общий топ» и нажми «Лучше!» на любом чужом рекорде!', 'beerEmptyCurrent')}</p>`;
    body.appendChild(empty);
    return;
  }

  entries.forEach(entry => {
    const card = document.createElement('article');
    const rank = Number(entry.rank || 0);
    const rankClass = rank >= 1 && rank <= 3 ? ` rank-${rank}` : '';
    const cosBadge = getCosmeticBadgeGlyph(entry.badge);
    const cosTitle = getCosmeticTitleLabel(entry.title);
    const badgeStamp = getAdventStampLabel(entry.badge_year), titleStamp = getAdventStampLabel(entry.title_year);
    const frameTag = rank >= 1 && rank <= 3
      ? `<span class="hr-tag hr-tag-beer-frame rank-${rank}">${tx('Рамка', 'beerFrameShortTag')}</span>`
      : '';
    const badges = [
      entry.is_me ? `<span class="lb-you-tag">${tx('Ты', 'lbYou')}</span>` : '',
      frameTag,
    ].filter(Boolean).join('');
    card.className = 'history-record history-run-card lb-row beer-lb-row' + (entry.is_me ? ' is-me' : '');
    card.dataset.rank = String(rank);
    card.innerHTML = `
      <div class="hr-top">
        <span class="hr-rank${rankClass}">${rank}</span>
        <div class="hr-title-col">
          <div class="hr-name-row">${cosBadge ? `<span class="lb-cos-badge">${escapeCloudHtml(cosBadge)}</span>${badgeStamp ? `<span class="lb-cos-stamp">${escapeCloudHtml(badgeStamp)}</span>` : ''}` : ''}<h4>${escapeCloudHtml(safePilotDisplayName(entry.display_name))}</h4>${badges}</div>
          ${cosTitle ? `<div class="lb-cos-title">«${escapeCloudHtml(cosTitle)}»${titleStamp ? ` · ${escapeCloudHtml(titleStamp)}` : ''}</div>` : ''}
          ${getLeaderboardFrameHtml(entry)}
          <div class="hr-meta">${tx('Запас очков: +{margin}', 'beerTotalMarginMeta', { margin: Number(entry.total_margin || 0).toLocaleString(loc) })}</div>
          ${getLeaderboardProfileHtml(entry)}
        </div>
        <div class="hr-score"><strong>${Number(entry.wins || 0)}</strong><span>${tx('побито', 'beerWinsWord')}</span></div>
      </div>`;
    body.appendChild(card);
  });
}

export function renderBeerChallengesSection(body, weekMode = BEER_WEEK_MODE, { force = false } = {}) {
  if (!body) return;
  const mode = weekMode === 'prev' ? 'prev' : 'current';
  BEER_WEEK_MODE = mode;
  if (!resolveCloudApiUrl()) {
    body.innerHTML = `<div class="lb-state"><p>${tx('Таблица вызовов доступна при подключении к серверу.', 'beerNeedServer')}</p></div>`;
    return;
  }
  const cached = !force ? BEER_LB_CACHE.get(mode) : null;
  if (cached && (Date.now() - cached.fetchedAt) < CLOUD_LEADERBOARD_TTL_MS) {
    renderBeerChallengesPayload(body, mode, cached.data);
    return;
  }
  body.innerHTML = `<div class="lb-state"><p>${tx('Загружаем таблицу вызовов…', 'beerLoading')}</p></div>`;
  const reqId = ++BEER_LB_REQ_SEQ;
  void fetchBeerLeaderboard(mode, { force }).then(res => {
    if (reqId !== BEER_LB_REQ_SEQ) return;
    if (!HISTORY_OPEN || el('history-section')?.value !== 'challenges') return;
    if (res && res.ok) {
      renderBeerChallengesPayload(body, mode, res);
    } else {
      body.innerHTML = `<div class="lb-state"><p>${tx('Не удалось загрузить таблицу вызовов. Проверь подключение к сети.', 'beerLoadError')}</p><button class="lb-refresh-btn" type="button" id="beer-retry-btn">${tx('Повторить', 'lbRetry')}</button></div>`;
      body.querySelector('#beer-retry-btn')?.addEventListener('click', () => {
        renderBeerChallengesSection(body, mode, { force: true });
      });
    }
  });
}

export function openBeerChallengesTab() {
  const sec = el('history-section');
  if (sec) sec.value = 'challenges';
  if (HISTORY_OPEN) { renderRunHistory(); return true; }
  return openRunHistory();
}
export function renderLeaderboardSection(body, cat, { force = false, period = LEADERBOARD_PERIOD } = {}) {
  if (!body) return;
  if (!resolveCloudApiUrl()) {
    body.innerHTML = `<div class="lb-state"><p>${tx('Общий рейтинг доступен при запуске в Telegram с подключением к серверу.', 'lbNeedTelegram')}</p></div>`;
    return;
  }
  const p = VALID_LB_PERIODS.has(period) ? period : 'all';
  const cacheKey = `${cat}:${p}`;
  const cached = !force ? LEADERBOARD_CACHE.get(cacheKey) : null;
  if (cached && (Date.now() - cached.fetchedAt) < CLOUD_LEADERBOARD_TTL_MS) {
    renderLeaderboardPayload(body, cat, cached.data, p);
    return;
  }
  body.innerHTML = `<div class="lb-state"><p>${tx('Загружаем общий рейтинг…', 'lbLoading')}</p></div>`;
  const reqId = ++LEADERBOARD_REQ_SEQ;
  void fetchLeaderboard(cat, { force, period: p }).then(res => {
    if (reqId !== LEADERBOARD_REQ_SEQ) return;
    if (!HISTORY_OPEN || el('history-section')?.value !== 'leaderboard' || LEADERBOARD_PERIOD !== p) return;
    if (res && res.ok) {
      renderLeaderboardPayload(body, cat, res, p);
    } else {
      body.innerHTML = `<div class="lb-state"><p>${tx('Не удалось загрузить общий рейтинг. Проверь подключение к сети.', 'lbLoadError')}</p><button class="lb-refresh-btn" type="button" id="lb-retry-btn">${tx('Повторить', 'lbRetry')}</button></div>`;
      body.querySelector('#lb-retry-btn')?.addEventListener('click', () => {
        renderLeaderboardSection(body, cat, { force: true, period: p });
      });
    }
  });
}

export function renderRunHistory() {
  const body = el('history-body'), typeSelect = el('history-type'), section = el('history-section');
  if (!body || !typeSelect || !section) return;
  body.innerHTML = ''; body.scrollTop = 0;
  typeSelect.parentElement.hidden = section.value !== 'records' && section.value !== 'leaderboard';
  const achievementFilter = el('achievement-filter');
  if (achievementFilter) achievementFilter.parentElement.hidden = section.value !== 'achievements';
  syncHistoryControlsUi();
  if (section.value === 'leaderboard') {
    const type = Math.max(0, Math.min(5, Number(typeSelect.value) || 0));
    renderLeaderboardSection(body, type);
    return;
  }
  if (section.value === 'challenges') {
    renderBeerChallengesSection(body, BEER_WEEK_MODE);
    return;
  }
  const stored = readRunHistory();
  if (!stored) return;
  const data = stored.data;
  const loc = langLocale();
  const ptsWord = tx('очк.', 'lbPts');
  const diffShort = tData(['Лёгкий', 'Норма', 'Сложный', 'Кошмар'], 'diffShortNames');
  if (section.value === 'achievements') { renderAchievements(body, data.achievements.progress); }
  else if (section.value === 'classes') {
    for (const cls of CLASSES) {
      const stats = data.classes[cls.id], card = document.createElement('article');
      card.className = 'history-record history-mech-card'; card.dataset.classId = cls.id;
      const headSrc = CLASS_HEAD_ART[cls.id] || CLASS_HEAD_ART.adventurer;
      card.innerHTML = `
        <img class="hr-mech-img hr-mech-img-lg" src="${headSrc}" alt="" loading="lazy">
        <div class="hm-main">
          <h4>${cls.name}</h4>
          <div class="hm-sub">
            <span class="hr-pill">${HISTORY_METRIC_ICONS.runs}<span>${stats.games}</span></span>
            <span class="hr-pill">${HISTORY_METRIC_ICONS.sword}<span>${stats.kills}</span></span>
          </div>
        </div>
        <dl class="history-bests">
          <div><dt>${tx('Норма', 'histNorm')}</dt><dd>${stats.best[0].toLocaleString(loc)}</dd></div>
          <div><dt>${tx('Сложный', 'histHard')}</dt><dd>${stats.best[1].toLocaleString(loc)}</dd></div>
          <div><dt>${tx('Кошмар', 'histNightmare')}</dt><dd>${stats.best[2].toLocaleString(loc)}</dd></div>
        </dl>`;
      body.appendChild(card);
    }
  } else {
    const type = Math.max(0, Math.min(5, Number(typeSelect.value) || 0)), rows = data.records[type];
    if (!rows.length) {
      const empty = document.createElement('div'); empty.className = 'history-empty';
      empty.innerHTML = `<span class="history-empty-ico" aria-hidden="true">🏆</span><p>${tx('В этой категории пока нет рекордов.<br>Заверши забег, и он появится здесь!', 'histEmpty')}</p>`;
      body.appendChild(empty);
    }
    rows.forEach((row, i) => {
      const card = document.createElement('article'), cls = CLASS_BY_ID[row.classId];
      const isLatest = data.last?.id === row.id;
      card.className = 'history-record history-run-card' + (isLatest ? ' latest' : '');
      card.dataset.recordId = row.id;
      const headSrc = CLASS_HEAD_ART[row.classId] || CLASS_HEAD_ART.adventurer;
      const rankClass = i < 3 ? ` rank-${i + 1}` : '';
      const diffTag = type > 3 ? ` · ${diffShort[row.difficulty] || ''}` : '';
      const badges = [
        row.won ? `<span class="hr-tag hr-tag-win">${tx('Победа', 'lbWin')}</span>` : '',
        isLatest ? `<span class="hr-tag hr-tag-new">${tx('Новый', 'lbNew')}</span>` : '',
      ].filter(Boolean).join('');
      const stats = row.pretzel;
      const avgStr = stats ? (isEn() ? (stats.avgTimes10 / 10).toFixed(1) : (stats.avgTimes10 / 10).toFixed(1).replace('.', ',')) : '';
      const metricsHtml = type === 5
        ? (stats
          ? `<span class="hr-pill">${HISTORY_METRIC_ICONS.cross}<span>${tx('ср. {avg}', 'histPretzelAvg', { avg: avgStr })}</span></span><span class="hr-pill"><span>${tx('макс. {max}', 'histPretzelMax', { max: stats.maxCross })}</span></span><span class="hr-pill"><span>${tx('цепей {n}', 'histPretzelChains', { n: stats.scoringChains })}</span></span>`
          : `<span class="hr-pill"><span>${tx('Нет данных пересечений', 'histPretzelNoData')}</span></span>`)
        : `<span class="hr-pill" title="${tx('Опыт', 'histXpTitle')}">${HISTORY_METRIC_ICONS.xp}<span>${row.xp}</span></span><span class="hr-pill" title="${tx('Золото', 'histGoldTitle')}">${HISTORY_METRIC_ICONS.gp}<span>${row.gold}</span></span><span class="hr-pill" title="${tx('Апгрейд', 'histUpTitle')}">${HISTORY_METRIC_ICONS.up}<span>${row.upgrade}</span></span>${type === 4 ? '<span class="hr-pill hr-pill-dim">÷4</span>' : ''}`;
      const skillsHtml = row.skills.length
        ? `<div class="hr-skills">${row.skills.map(skill => {
            const sk = SKILL_BY_ID[skill.id];
            return `<span class="hr-skill-chip">${raidModuleIcon(skill.id)}<span class="hr-skill-name">${sk ? sk.name : skill.id}</span><b class="hr-skill-lv">${tx('ур.{lv}', 'histSkillLv', { lv: skill.level })}</b></span>`;
          }).join('')}</div>`
        : '';
      card.innerHTML = `
        <div class="hr-top">
          <span class="hr-rank${rankClass}">${i + 1}</span>
          <img class="hr-mech-img" src="${headSrc}" alt="" loading="lazy">
          <div class="hr-title-col">
            <div class="hr-name-row"><h4>${cls.name}</h4>${badges}</div>
            <div class="hr-meta">${tx('Ход {turn} · {date}{diff}', 'histTurnMeta', { turn: row.turn, date: formatHistoryDate(row.finishedAt), diff: diffTag })}</div>
          </div>
          <div class="hr-score"><strong>${row.score.toLocaleString(loc)}</strong><span>${ptsWord}</span></div>
        </div>
        <div class="hr-metrics">${metricsHtml}</div>
        ${skillsHtml}`;
      body.appendChild(card);
    });
  }
}
export function openRunHistory() {
  if (HISTORY_OPEN) return true;
  if (RETUNE_DRAFT) return false;
  if (S?.resolving || S?.pendingModal && S.pendingModal !== 'gameover') { flash(tx('Сначала заверши ход и выбор наград', 'finishTurnFirst')); return false; }
  const wrap = el('history-modal'); if (!wrap) return false;
  closeGameSettings(false);
  set_HISTORY_FOCUS(document.activeElement); set_HISTORY_OPEN(true);
  const rulesBox = el('history-rules-box'), infoBtn = el('history-info-btn');
  if (rulesBox) rulesBox.hidden = true;
  if (infoBtn) infoBtn.setAttribute('aria-expanded', 'false');
  renderRunHistory(); wrap.hidden = false; wrap.classList.add('show'); el('history-title')?.focus(); return true;
}
export function closeRunHistory() {
  set_HISTORY_OPEN(false);
  const wrap = el('history-modal'); if (wrap) { wrap.classList.remove('show'); wrap.hidden = true; }
  HISTORY_FOCUS?.focus(); set_HISTORY_FOCUS(null);
}

