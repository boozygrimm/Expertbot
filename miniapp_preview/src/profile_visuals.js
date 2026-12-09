// miniapp_preview/src/profile_visuals.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { CLASSES, CLASS_CONFIG_KEY, CLASS_LEVELS_KEY, loadClassConfigs, loadClassLevels, loadRaidAppearance, loadStoredClassId, normaliseClassConfig, set_classConfigs, set_classLevels, set_selectedClassId } from './config_data.js';
import { tx } from './i18n.js';
import { HISTORY_OPEN, LEGACY_SLOT_SOURCE, MODE_BASES, MODE_SLOTS, RUN_HISTORY_KEY, RUN_SAVE_MODES, S, decodeRunHistory, decodeRunSave, readRunHistory, readRunSlot, runSaveKeyForMode, set_RUN_SAVE_BASE } from './state_storage.js';
import { renderRunHistory, scheduleCloudInitialSync } from './cloud_api.js';
import { finishOrbAnimations, orbReducedMotion, syncPerfRecoveryWithMotion } from './board_combat.js';
import { FLOAT_EFFECTS, FLOAT_FRAME, renderFloatEffects, repair, set_FLOAT_FRAME } from './skills_flow.js';
import { pickerOpen, showClassPicker } from './modals_garage.js';
import { maybeShowUpdateNotice, positionGameSettings } from './init_onboarding.js';
import { ADVENT_SOUVENIR_BACKUP_KEY, PREVIOUS_ADVENT_SOUVENIR_BACKUP_KEY, LEGACY_ADVENT_SOUVENIR_BACKUP_KEY, ADVENT_STAMP_BACKUP_KEY,
  adventCosmeticFirstMonth, annualAdventBadgeYear, mergeAdventClaimTimes, mergeAdventRewardClaims,
  mergeAdventSouvenirBackups, mergeAdventSouvenirs, mergeAdventStamps,
  sanitizeAdventRewardClaims, sanitizeAdventSouvenirs, sanitizeAdventStamps } from './advent_seasons.js';
import REWARD_FIXES from '../content/advent/reward_fixes.json';
import CLAIMED_REWARD_RECOVERY from '../content/advent/claimed_reward_recovery.json';
import { mergeValentineProgress, VALENTINE_PROGRESS_KEY } from '../holiday_foundation/valentine.mjs';
import { TREE_SOUVENIR_BACKUP_KEY, mergeTreeSouvenirs } from '../holiday_foundation/tree_souvenir.mjs';
// A local namespace, NOT authentication. The public Pages client never
// validates an admission or sends initData to a server. Unknown Telegram
// identities must not silently read/write the old shared browser profile.
export const TELEGRAM_PROFILE = typeof URLSearchParams === 'function'
  && new URLSearchParams(window.location?.search || '').get('telegram') === '1';
export function isAndroidApp() {
  try {
    if (typeof window.RaidAndroid === 'object' && window.RaidAndroid !== null) return true;
    return typeof URLSearchParams === 'function'
      && new URLSearchParams(window.location?.search || '').get('android') === '1';
  } catch (ignored) { return false; }
}
export function isMobileWebView() {
  try {
    if (isAndroidApp()) return true;
    const plat = String(window.Telegram?.WebApp?.platform || '').toLowerCase();
    if (plat === 'android' || plat === 'android_x' || plat === 'ios') return true;
    const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : '';
    if (/jsdom/i.test(ua)) return false;
    return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  } catch (ignored) { return false; }
}
export function androidAuthUser() {
  try {
    const raw = window.RaidAndroid?.getUserJson?.();
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const parsed = JSON.parse(raw);
    const id = Number(parsed?.tg_id);
    if (!Number.isSafeInteger(id) || id <= 0 || id >= 2 ** 52) return null;
    return {
      tg_id: id,
      display_name: typeof parsed?.display_name === 'string' ? parsed.display_name.trim() : '',
      username: typeof parsed?.username === 'string' ? parsed.username.trim() : '',
    };
  } catch (ignored) { return null; }
}
export function androidProfileId() {
  return androidAuthUser()?.tg_id || null;
}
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
const INITIAL_ANDROID_ID = !TELEGRAM_PROFILE && isAndroidApp() ? androidProfileId() : null;
export let PROFILE_ID = TELEGRAM_PROFILE ? telegramProfileId() : INITIAL_ANDROID_ID;
export let PROFILE_PREFIX = TELEGRAM_PROFILE
  ? (PROFILE_ID ? localProfilePrefix(PROFILE_ID) : null)
  : (PROFILE_ID ? localProfilePrefix(PROFILE_ID) : 'raid:magitech:');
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
    loadRaidAppearance(); loadVisualPreferences(); loadVividTiles();
    set_RUN_SAVE_BASE(undefined);
    for (const m of RUN_SAVE_MODES) { MODE_BASES[m] = undefined; MODE_SLOTS[m] = null; LEGACY_SLOT_SOURCE[m] = null; }
    readRunSlot(); readRunHistory();
    if (HISTORY_OPEN) renderRunHistory();
    else if (pickerOpen) showClassPicker();
    // A late SDK identity is also a profile switch; rehydrate its local
    // Advent repairs even if the initial cloud request is offline.
    try { document.dispatchEvent(new CustomEvent('raid:profile-switched', { detail: { merged: false } })); } catch (e) {}
  }
  profileNotice(tx('Профиль Telegram {id} · облачная синхронизация подключена.', 'profileCloudConnected', { id: PROFILE_ID }));
  maybeShowUpdateNotice();
  scheduleCloudInitialSync({ force: true });
}

// A local guest collection may be newer or damaged even if the server copy
// is empty. Do not finish account linking until it has been safely combined.
function mergeGuestValentineStorage(guestPrefix, targetPrefix) {
  try {
    const gKey = guestPrefix + VALENTINE_PROGRESS_KEY.slice(5);
    const tKey = targetPrefix + VALENTINE_PROGRESS_KEY.slice(5);
    const gRaw = localStorage.getItem(gKey), tRaw = localStorage.getItem(tKey);
    if (!gRaw) return true;
    const result = mergeValentineProgress(tRaw ? JSON.parse(tRaw) : null, JSON.parse(gRaw));
    if (!result.ok) return false;
    const merged = JSON.stringify(result.data);
    if (merged !== tRaw) {
      localStorage.setItem(tKey, merged);
      if (localStorage.getItem(tKey) !== merged) return false;
      if (PROFILE_PREFIX === targetPrefix) {
        try { document.dispatchEvent(new CustomEvent('raid:valentine-local-merged')); } catch (e) {}
      }
    }
    return true;
  } catch (e) { return false; }
}
export function mergePendingGuestValentine(targetId) {
  if (!Number.isSafeInteger(targetId) || targetId <= 0 || targetId >= 2 ** 52) return false;
  return mergeGuestValentineStorage('raid:magitech:', localProfilePrefix(targetId));
}

function mergeGuestStorageIntoTarget(guestPrefix, targetPrefix) {
  if (!guestPrefix || !targetPrefix || guestPrefix === targetPrefix) return;
  const readRaw = (prefix, key) => {
    try { return localStorage.getItem(prefix + key.slice(5)); } catch (e) { return null; }
  };
  const writeRaw = (prefix, key, val) => {
    try { localStorage.setItem(prefix + key.slice(5), val); } catch (e) {}
  };

  // 1. Class levels (monotonic max)
  try {
    const gLv = JSON.parse(readRaw(guestPrefix, CLASS_LEVELS_KEY) || '{}');
    const tLv = JSON.parse(readRaw(targetPrefix, CLASS_LEVELS_KEY) || '{}');
    const mergedLv = { ...(tLv && typeof tLv === 'object' ? tLv : {}) };
    let lvChanged = false;
    for (const cls of CLASSES) {
      const gv = Math.max(0, Math.min(20, Math.trunc(Number(gLv?.[cls.id]) || 0)));
      const tv = Math.max(0, Math.min(20, Math.trunc(Number(mergedLv[cls.id]) || 0)));
      if (gv > tv) { mergedLv[cls.id] = gv; lvChanged = true; }
    }
    if (lvChanged) writeRaw(targetPrefix, CLASS_LEVELS_KEY, JSON.stringify(mergedLv));
  } catch (e) {}

  // 2. Class configs (adopt guest config when target has none yet)
  try {
    const gCfgRaw = JSON.parse(readRaw(guestPrefix, CLASS_CONFIG_KEY) || 'null');
    const tCfgRaw = JSON.parse(readRaw(targetPrefix, CLASS_CONFIG_KEY) || 'null');
    const gClasses = gCfgRaw?.classes || {};
    const tClasses = { ...(tCfgRaw?.classes || {}) };
    let cfgChanged = false;
    for (const cls of CLASSES) {
      if (gClasses[cls.id] && !tClasses[cls.id]) {
        tClasses[cls.id] = normaliseClassConfig(cls.id, gClasses[cls.id]);
        cfgChanged = true;
      }
    }
    if (cfgChanged) writeRaw(targetPrefix, CLASS_CONFIG_KEY, JSON.stringify({ version: 1, classes: tClasses }));
  } catch (e) {}

  // 3. Trophy remaining
  try {
    const gt = Math.max(0, Math.min(30, Math.trunc(Number(readRaw(guestPrefix, 'raid:trophyRemaining')) || 0)));
    const tt = Math.max(0, Math.min(30, Math.trunc(Number(readRaw(targetPrefix, 'raid:trophyRemaining')) || 0)));
    if (gt > 0 && tt === 0) writeRaw(targetPrefix, 'raid:trophyRemaining', String(gt));
  } catch (e) {}

  // 4. Run history, achievements and class stats (monotonic merge)
  try {
    const gHistRaw = readRaw(guestPrefix, RUN_HISTORY_KEY);
    if (gHistRaw) {
      const gHist = decodeRunHistory(gHistRaw);
      const tHistRaw = readRaw(targetPrefix, RUN_HISTORY_KEY);
      if (!tHistRaw) {
        writeRaw(targetPrefix, RUN_HISTORY_KEY, gHistRaw);
      } else {
        const tHist = decodeRunHistory(tHistRaw);
        let histChanged = false;
        for (const [k, rawVal] of Object.entries(gHist.achievements?.progress || {})) {
          const id = Number(k);
          const val = Math.max(0, Math.trunc(Number(rawVal) || 0));
          if (Number.isInteger(id) && id >= 1 && id <= 77 && val > (tHist.achievements.progress[id] || 0)) {
            tHist.achievements.progress[id] = val;
            histChanged = true;
          }
        }
        for (const cls of CLASSES) {
          const gc = gHist.classes?.[cls.id];
          const tc = tHist.classes?.[cls.id];
          if (!gc || !tc) continue;
          if (gc.games > tc.games) { tc.games = gc.games; histChanged = true; }
          if (gc.kills > tc.kills) { tc.kills = gc.kills; histChanged = true; }
          for (let i = 0; i < 3; i++) {
            if ((gc.best?.[i] || 0) > (tc.best?.[i] || 0)) { tc.best[i] = gc.best[i]; histChanged = true; }
          }
        }
        for (let cat = 0; cat <= 5; cat++) {
          const gRows = Array.isArray(gHist.records?.[cat]) ? gHist.records[cat] : [];
          const tRows = Array.isArray(tHist.records?.[cat]) ? tHist.records[cat] : [];
          if (!gRows.length) continue;
          const byId = new Map(tRows.map(r => [r.id, r]));
          let catChanged = false;
          for (const row of gRows) {
            if (row?.id && !byId.has(row.id)) { byId.set(row.id, row); catChanged = true; }
          }
          if (catChanged) {
            tHist.records[cat] = [...byId.values()]
              .sort((a, b) => (b.score - a.score) || (a.finishedAt - b.finishedAt))
              .slice(0, 20);
            histChanged = true;
          }
        }
        if (histChanged) {
          tHist.revision = (tHist.revision || 0) + 1;
          const encoded = JSON.stringify(tHist);
          decodeRunHistory(encoded);
          writeRaw(targetPrefix, RUN_HISTORY_KEY, encoded);
        }
      }
    }
  } catch (e) {}

  // 5. Active runs per mode (keep fresher / higher turn / finished tombstone)
  for (const mode of RUN_SAVE_MODES) {
    try {
      const key = runSaveKeyForMode(mode);
      const gRaw = readRaw(guestPrefix, key);
      if (!gRaw) continue;
      const gDec = decodeRunSave(gRaw);
      if (!gDec) continue;
      const tRaw = readRaw(targetPrefix, key);
      if (!tRaw) { writeRaw(targetPrefix, key, gRaw); continue; }
      const tDec = decodeRunSave(tRaw);
      if (!tDec) { writeRaw(targetPrefix, key, gRaw); continue; }
      const gId = gDec.status === 'active' ? String(gDec.state?.historyId || '') : String(gDec.record?.id || '');
      const tId = tDec.status === 'active' ? String(tDec.state?.historyId || '') : String(tDec.record?.id || '');
      const gTurn = gDec.status === 'active' ? Number(gDec.state?.turn || 0) : Number(gDec.record?.turn || 0);
      const tTurn = tDec.status === 'active' ? Number(tDec.state?.turn || 0) : Number(tDec.record?.turn || 0);
      const gAt = gDec.status === 'active' ? Number(gDec.savedAt || 0) : Number(gDec.record?.finishedAt || 0);
      const tAt = tDec.status === 'active' ? Number(tDec.savedAt || 0) : Number(tDec.record?.finishedAt || 0);
      let takeGuest = false;
      if (gId && tId && gId === tId) {
        if (gDec.status === 'finished' && tDec.status !== 'finished') takeGuest = true;
        else if (gDec.status === tDec.status && (gTurn > tTurn || (gTurn === tTurn && gAt > tAt))) takeGuest = true;
      } else if (gAt > tAt) {
        takeGuest = true;
      }
      if (takeGuest) writeRaw(targetPrefix, key, gRaw);
    } catch (e) {}
  }

  // 6. Cosmetics, Advent calendar, Seasonal tree/fortunes, Beer challenge and
  //    Story lore: carry the guest's unlocked progress into the target account
  //    so a first-time cloud link does not silently drop it. These are JSON
  //    blobs (or JSON array sets for story); for a fresh cloud account the
  //    target has no local copy yet, so the guest copy is adopted wholesale,
  //    otherwise arrays are unioned and object fields deep-merged (target wins
  //    on scalar conflicts to preserve authoritative cloud values).
  const mergeJsonDeep = (g, t) => {
    if (Array.isArray(g) && Array.isArray(t)) return Array.from(new Set([...g, ...t]));
    if (g && typeof g === 'object' && !Array.isArray(g) && t && typeof t === 'object' && !Array.isArray(t)) {
      const out = { ...t };
      for (const k of Object.keys(g)) {
        const gv = g[k], tv = t[k];
        if (tv === undefined) out[k] = gv;
        else if (Array.isArray(gv) && Array.isArray(tv)) out[k] = Array.from(new Set([...gv, ...tv]));
        else if (gv && typeof gv === 'object' && tv && typeof tv === 'object') out[k] = mergeJsonDeep(gv, tv);
      }
      return out;
    }
    return t === undefined ? g : t;
  };
  // A target account may still have only the flat v1 Advent save. Promote it
  // before combining with a guest's v2 buckets; otherwise writing v2 would
  // shadow the target's legacy progress forever.
  const readAdventV2 = (prefix) => {
    const current = readRaw(prefix, 'raid:advent:v2');
    if (current) return current;
    try {
      const legacy = JSON.parse(readRaw(prefix, 'raid:advent:v1') || 'null');
      if (!legacy || typeof legacy !== 'object') return null;
      const dailyBest = legacy.dailyBest && typeof legacy.dailyBest === 'object' ? legacy.dailyBest : {};
      const latest = Object.keys(dailyBest).sort().at(-1) || '';
      const month = /^(\d{4}-\d{2})/.exec(latest)?.[1] || '2026-12';
      const days = legacy.days && typeof legacy.days === 'object' ? legacy.days : {};
      return JSON.stringify({ events: Object.keys(days).length ? { [month]: { days } } : {}, dailyBest });
    } catch (e) { return null; }
  };
  const mergeJsonBlob = (key) => {
    const gRaw = key === 'raid:advent:v2' ? readAdventV2(guestPrefix) : readRaw(guestPrefix, key);
    if (!gRaw) return;
    const tRaw = key === 'raid:advent:v2' ? readAdventV2(targetPrefix) : readRaw(targetPrefix, key);
    if (!tRaw) { writeRaw(targetPrefix, key, gRaw); return; }
    try {
      const guest = JSON.parse(gRaw), target = JSON.parse(tRaw);
      let merged = mergeJsonDeep(guest, target);
      if (key === TREE_SOUVENIR_BACKUP_KEY) merged = mergeTreeSouvenirs(guest, target);
      if (key === 'raid:seasonal') {
        for (const [eventId, event] of Object.entries(merged?.events || {})) {
          if (!event || typeof event !== 'object') continue;
          const souvenir = mergeTreeSouvenirs(guest?.events?.[eventId]?.treeSouvenir, target?.events?.[eventId]?.treeSouvenir);
          if (souvenir) event.treeSouvenir = souvenir;
          else delete event.treeSouvenir;
        }
      }
      if (key === 'raid:cosmetics:v1') {
        // Validate each source before resolving conflicts. A corrupt earlier
        // timestamp must not displace a valid choice from the other account.
        const unlocked = Array.isArray(merged?.unlocked) ? merged.unlocked : [];
        merged.souvenirs = mergeAdventSouvenirs(
          sanitizeAdventSouvenirs(target?.souvenirs, unlocked),
          sanitizeAdventSouvenirs(guest?.souvenirs, unlocked),
        );
        merged.stamps = mergeAdventStamps(
          sanitizeAdventStamps(target?.stamps, unlocked),
          sanitizeAdventStamps(guest?.stamps, unlocked),
        );
      }
      if (key === 'raid:advent:v2') {
        // Generic object merging makes the target win scalar conflicts; Advent
        // progress instead has to be monotonic even when both accounts played.
        for (const [month, bucket] of Object.entries(guest?.events || {})) {
          for (const [day, g] of Object.entries(bucket?.days || {})) {
            const t = target?.events?.[month]?.days?.[day];
            if (!g || typeof g !== 'object' || !t || typeof t !== 'object') continue;
            const claimed = Boolean(g.claimed || t.claimed);
            const guestIds = g.claimed && Array.isArray(g.rewardIds) ? g.rewardIds : [];
            const targetIds = t.claimed && Array.isArray(t.rewardIds) ? t.rewardIds : [];
            const ids = [...new Set([...guestIds, ...targetIds])].slice(0, 16);
            const rewardClaimedAt = sanitizeAdventRewardClaims(mergeAdventRewardClaims(
              sanitizeAdventRewardClaims(g.rewardClaimedAt, guestIds, month, day),
              sanitizeAdventRewardClaims(t.rewardClaimedAt, targetIds, month, day),
            ), ids, month, day);
            const record = {
              ...g, ...t,
              bestScore: Math.max(Number(g.bestScore) || 0, Number(t.bestScore) || 0),
              bestTurn: Math.max(Number(g.bestTurn) || 0, Number(t.bestTurn) || 0),
              won: Boolean(g.won || t.won), completed: Boolean(g.completed || t.completed || g.won || t.won),
              claimed, claimedAt: mergeAdventClaimTimes(g.claimed ? g.claimedAt : 0, t.claimed ? t.claimedAt : 0, month, day),
              trophyClaimed: Boolean(g.trophyClaimed || t.trophyClaimed),
            };
            delete record.rewardIds;
            delete record.rewardClaimedAt;
            if (ids.length) record.rewardIds = ids;
            if (Object.keys(rewardClaimedAt).length) record.rewardClaimedAt = rewardClaimedAt;
            merged.events[month].days[day] = record;
          }
        }
        for (const [date, g] of Object.entries(guest?.dailyBest || {})) {
          const t = target?.dailyBest?.[date];
          if (!g || typeof g !== 'object' || !t || typeof t !== 'object') continue;
          merged.dailyBest[date] = {
            score: Math.max(Number(g.score) || 0, Number(t.score) || 0),
            turn: Math.max(Number(g.turn) || 0, Number(t.turn) || 0), won: Boolean(g.won || t.won),
          };
        }
      }
      const mergedRaw = JSON.stringify(merged);
      if (mergedRaw !== tRaw) writeRaw(targetPrefix, key, mergedRaw);
    } catch (e) {}
  };
  for (const key of ['raid:cosmetics:v1', 'raid:advent:v2', 'raid:advent:v1', 'raid:dailyTopRuleHistory:v1', 'raid:seasonal', TREE_SOUVENIR_BACKUP_KEY, 'raid:beer:v1']) {
    mergeJsonBlob(key);
  }
  // February progress needs a monotonic union, not target-wins. Failure
  // leaves both copies intact and prevents the cloud guest from being closed.
  mergeGuestValentineStorage(guestPrefix, targetPrefix);
  // A downgraded guest may have lost an unknown cosmetic in its main blob.
  // Carry the validated choice backup into the target; the profile-switch
  // repair restores it only after its earned item is present again.
  try {
    const key = ADVENT_SOUVENIR_BACKUP_KEY;
    const readJson = (prefix, name) => {
      try { return JSON.parse(readRaw(prefix, name) || '{}'); }
      catch (e) { return {}; }
    };
    const cosmetics = readJson(targetPrefix, 'raid:cosmetics:v1');
    const owned = new Set(Array.isArray(cosmetics?.unlocked) ? cosmetics.unlocked : []);
    const stampBackup = mergeAdventStamps(
      sanitizeAdventStamps(readJson(targetPrefix, ADVENT_STAMP_BACKUP_KEY)),
      sanitizeAdventStamps(readJson(guestPrefix, ADVENT_STAMP_BACKUP_KEY)),
    );
    for (const id of Object.keys(stampBackup)) owned.add(id);
    if (Object.keys(stampBackup).length) writeRaw(targetPrefix, ADVENT_STAMP_BACKUP_KEY, JSON.stringify(stampBackup));
    let advent = {};
    try { advent = JSON.parse(readAdventV2(targetPrefix) || '{}'); } catch (e) {}
    for (const [month, bucket] of Object.entries(advent.events || {})) {
      for (const [day, rec] of Object.entries(bucket?.days || {})) {
        if (!rec?.claimed) continue;
        for (const id of Array.isArray(rec.rewardIds) ? rec.rewardIds : []) {
          const first = adventCosmeticFirstMonth(id), annual = annualAdventBadgeYear(id);
          if (first && first <= month && (!annual || (day === '25' && month === `${annual}-12`))) owned.add(id);
        }
        if (day === '25' && /^\d{4}-12$/.test(month) && month >= '2026-12') owned.add(`badge_advent_${month.slice(0, 4)}`);
      }
    }
    for (const [month, days] of Object.entries(CLAIMED_REWARD_RECOVERY)) {
      for (const [day, ids] of Object.entries(days)) {
        if (advent.events?.[month]?.days?.[day]?.claimed) for (const id of ids) owned.add(id);
      }
    }
    for (const [month, days] of Object.entries(REWARD_FIXES)) {
      for (const [day, fix] of Object.entries(days)) {
        if (advent.events?.[month]?.days?.[day]?.claimed) owned.add(fix.id);
      }
    }
    // Merge all generations for each explicitly linked profile; never write
    // annual IDs into #136/#137 backups, which they may later overwrite.
    let merged = {};
    for (const prefix of [targetPrefix, guestPrefix]) {
      for (const backupKey of [key, PREVIOUS_ADVENT_SOUVENIR_BACKUP_KEY, LEGACY_ADVENT_SOUVENIR_BACKUP_KEY]) {
        merged = mergeAdventSouvenirBackups(merged, readJson(prefix, backupKey), [...owned]);
      }
    }
    if (Object.keys(merged).length) writeRaw(targetPrefix, key, JSON.stringify(merged));
  } catch (e) {}
  // Story lore: union the visited-region / read-chronicle / seen-capsule sets,
  // and adopt the "intro seen" flag when the target hasn't shown it yet.
  for (const key of ['raid:storyVisitedRegions', 'raid:storyReadChronicle', 'raid:storySeenCapsules']) {
    mergeJsonBlob(key);
  }
  const introG = readRaw(guestPrefix, 'raid:storyIntroSeen');
  if (introG && !readRaw(targetPrefix, 'raid:storyIntroSeen')) {
    writeRaw(targetPrefix, 'raid:storyIntroSeen', introG);
  }
}

export function switchAndroidAccount(nextTgId, { mergeGuest = false } = {}) {
  if (TELEGRAM_PROFILE || !isAndroidApp()) return false;
  const validId = Number.isSafeInteger(nextTgId) && nextTgId > 0 && nextTgId < 2 ** 52 ? nextTgId : null;
  const targetPrefix = validId ? localProfilePrefix(validId) : 'raid:magitech:';
  if (validId && mergeGuest) {
    mergeGuestStorageIntoTarget('raid:magitech:', targetPrefix);
  }
  PROFILE_ID = validId;
  PROFILE_PREFIX = targetPrefix;
  set_classLevels(loadClassLevels());
  set_classConfigs(loadClassConfigs());
  set_selectedClassId(loadStoredClassId());
  loadRaidAppearance();
  loadVisualPreferences();
  loadVividTiles();
  set_RUN_SAVE_BASE(undefined);
  for (const m of RUN_SAVE_MODES) { MODE_BASES[m] = undefined; MODE_SLOTS[m] = null; LEGACY_SLOT_SOURCE[m] = null; }
  readRunSlot();
  readRunHistory();
  if (HISTORY_OPEN) renderRunHistory();
  else if (pickerOpen) showClassPicker();
  // Let the cosmetics / advent / seasonal / February / beer / story modules re-apply any
  // DOM that the merged guest progress (or a profile reset) changed.
  try { document.dispatchEvent(new CustomEvent('raid:profile-switched', { detail: { merged: Boolean(mergeGuest) } })); } catch (e) {}
  return true;
}

export function resetLocalProfileStorage() {
  if (PROFILE_PREFIX === null) return false;
  const keepSuffixes = new Set(['visualPreferences', 'vividTiles', 'updatesSeen', 'haptics', 'appearance']);
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(PROFILE_PREFIX)) continue;
      // Do not touch other tg:<id>: namespaces when resetting guest 'raid:magitech:'
      const rest = k.slice(PROFILE_PREFIX.length);
      if (PROFILE_PREFIX === 'raid:magitech:' && rest.startsWith('tg:')) continue;
      if (keepSuffixes.has(rest)) continue;
      keysToRemove.push(k);
    }
    for (const k of keysToRemove) localStorage.removeItem(k);
  } catch (e) {}
  set_classLevels(loadClassLevels());
  set_classConfigs(loadClassConfigs());
  set_selectedClassId(loadStoredClassId());
  set_RUN_SAVE_BASE(undefined);
  for (const m of RUN_SAVE_MODES) { MODE_BASES[m] = undefined; MODE_SLOTS[m] = null; LEGACY_SLOT_SOURCE[m] = null; }
  readRunSlot();
  readRunHistory();
  return true;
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
    node.textContent = tx('В устройстве включено уменьшение движения (или энергосбережение): анимации отключены системой независимо от переключателя. Выключи «Удалить анимации» / энергосбережение в настройках телефона.', 'motionReducedNote');
    node.hidden = !reduced;
  }
  for (const node of document.querySelectorAll('[data-raid-visual-status]')) {
    node.textContent = VISUAL_STATUS; node.hidden = !VISUAL_STATUS;
  }
  // Only cancel visual effects, never a gameplay timer/gesture/target draft.
  // Surviving orbs already occupy their FINAL sockets; cleanup reveals them.
  if (orbReducedMotion()) finishOrbAnimations();
  syncPerfRecoveryWithMotion();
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
    if (event.key === null || event.key === profileStorage.key(VIVID_TILES_KEY)) loadVividTiles();
    if (event.key === null || event.key === profileStorage.key(CURSOR_TRAIL_KEY)) loadCursorTrail();
  });
  initVividTiles();
  initCursorTrail();
}

// #87: Vivid tiles toggle — zero-FPS-cost bright palette for shield, potion & sword
// (pure radial cabochon tint + fast single-pass ColorMatrix, zero drop-shadow/backdrop-filter).
export const VIVID_TILES_KEY = 'raid:vividTiles';
export let VIVID_TILES = true;
export function getVividTiles() { return VIVID_TILES; }
export function applyVividTiles() {
  document.documentElement?.setAttribute('data-raid-vivid', VIVID_TILES ? 'on' : 'off');
  for (const input of document.querySelectorAll('[data-raid-vivid-toggle]')) {
    input.checked = VIVID_TILES;
  }
}
export function setVividTiles(enabled) {
  VIVID_TILES = Boolean(enabled);
  try { profileStorage.setItem(VIVID_TILES_KEY, VIVID_TILES ? 'on' : 'off'); }
  catch (ignored) {}
  applyVividTiles();
  return VIVID_TILES;
}
export function loadVividTiles() {
  let next = true;
  try {
    const raw = profileStorage.getItem(VIVID_TILES_KEY);
    if (raw === 'off') next = false;
    else if (raw === 'on') next = true;
  } catch (ignored) {}
  VIVID_TILES = next;
  applyVividTiles();
}
export function initVividTiles() {
  loadVividTiles();
  for (const input of document.querySelectorAll('[data-raid-vivid-toggle]')) {
    input.addEventListener('change', () => setVividTiles(!!input.checked));
  }
}

// #98: Live finger/cursor trail toggle (blade glow & sparks on #board-fx-canvas while chaining tiles).
export const CURSOR_TRAIL_KEY = 'raid:cursorTrail';
export let CURSOR_TRAIL_ENABLED = true;
export function getCursorTrailEnabled() { return CURSOR_TRAIL_ENABLED; }
export function applyCursorTrail() {
  document.documentElement?.setAttribute('data-raid-trail', CURSOR_TRAIL_ENABLED ? 'on' : 'off');
  for (const input of document.querySelectorAll('[data-raid-trail-toggle]')) {
    input.checked = CURSOR_TRAIL_ENABLED;
  }
}
export function setCursorTrailEnabled(enabled) {
  CURSOR_TRAIL_ENABLED = Boolean(enabled);
  try { profileStorage.setItem(CURSOR_TRAIL_KEY, CURSOR_TRAIL_ENABLED ? 'on' : 'off'); }
  catch (ignored) {}
  applyCursorTrail();
  return CURSOR_TRAIL_ENABLED;
}
export function loadCursorTrail() {
  let next = true;
  try {
    const raw = profileStorage.getItem(CURSOR_TRAIL_KEY);
    if (raw === 'off') next = false;
    else if (raw === 'on') next = true;
  } catch (ignored) {}
  CURSOR_TRAIL_ENABLED = next;
  applyCursorTrail();
}
export function initCursorTrail() {
  loadCursorTrail();
  for (const input of document.querySelectorAll('[data-raid-trail-toggle]')) {
    input.addEventListener('change', () => setCursorTrailEnabled(!!input.checked));
  }
}

