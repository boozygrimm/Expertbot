// miniapp_preview/src/media_haptics.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { COLS, ELEMENTAL_COMBAT, RAID_ELEMENTS, clsRace, hasFlaw, pilotWeaponMultiplier } from './config_data.js';
import { isMobileWebView } from './profile_visuals.js';
import { tx } from './i18n.js';
import { RUN_ID, S, el, queueAchievement } from './state_storage.js';
import { ORB_ELEMENTS, baseDamage, damageBlockedEarly, hasMortalEnemy, nowMs } from './board_combat.js';
import { columnSlots, damageSkull, hitSkullAt, matchCell, queueArrival, swordWeight, withResourceBatch } from './skills_flow.js';
import { fadeScrollLeechLabel, showScrollLeechLabel } from './modals_garage.js';
// --- haptics --------------------------------------------------------------
// Tactile assistant: silent during ordinary swiping/hits by default ('important'
// mode = Помощник), signaling only actionable events (skill ready, special/boss
// spawn, trophy on board, reward ready, boss kill, heavy/critical damage).
// 'all' mode (Бой) adds soft combat taps on enemy selection, hits and kills.
export const HAPTICS_KEY = 'raid.magitech.haptics.v1';
export let hapticsMode = 'important';
export let lastCombatHapticAt = -1e9, lastCombatHapticRank = 0;
export let lastSelectionHapticAt = -1e9;
export let lastHapticRunId = -1, lastHapticSkillCd = Object.create(null);
export const HAPTIC_ASSISTANT_KINDS = new Set([
  'confirmation', 'skillReady', 'rewardReady', 'specialSpawn', 'trophySpawn', 'boss', 'bossSpawn', 'damage',
]);
export const HAPTIC_COMBAT_RANK = {
  hit: 1, skillReady: 1, rewardReady: 1,
  kill: 2, specialSpawn: 3,
  trophySpawn: 4, boss: 4,
  bossSpawn: 5, damage: 5,
};
export const HAPTIC_PROFILES = {
  confirmation: { tg: ['impact', 'soft'],       web: 10 },
  selection:    { tg: ['selection'],            web: 8 },
  hit:          { tg: ['impact', 'soft'],       web: 8 },
  skillReady:   { tg: ['impact', 'light'],      web: 10 },
  rewardReady:  { tg: ['impact', 'soft'],       web: 10 },
  kill:         { tg: ['impact', 'light'],      web: 14 },
  specialSpawn: { tg: ['impact', 'medium'],     web: 16 },
  trophySpawn:  { tg: ['notify', 'success'],    web: [12, 28, 16] },
  boss:         { tg: ['notify', 'success'],    web: [14, 28, 18] },
  bossSpawn:    { tg: ['notify', 'warning'],    web: [18, 32, 22] },
  damage:       { tg: ['notify', 'warning'],    web: [20, 32, 20] },
};
export function hapticsEnabled() { return hapticsMode !== 'off' && document.visibilityState !== 'hidden'; }
export function emitHaptic(kind) {
  if (!hapticsEnabled()) return;
  if (hapticsMode === 'important' && !HAPTIC_ASSISTANT_KINDS.has(kind)) return;
  const now = nowMs();
  if (kind === 'selection') {
    if (now - lastSelectionHapticAt < 40) return;
    lastSelectionHapticAt = now;
  }
  const rank = HAPTIC_COMBAT_RANK[kind] || 0;
  if (rank) {
    if (now - lastCombatHapticAt < 110 && rank <= lastCombatHapticRank) return;
    lastCombatHapticAt = now; lastCombatHapticRank = rank;
  }
  const profile = HAPTIC_PROFILES[kind] || HAPTIC_PROFILES.confirmation;
  let delivered = false;
  try {
    if (window.RaidAndroid && typeof window.RaidAndroid.haptic === 'function') {
      const [api, arg] = profile.tg;
      const androidKind = api === 'selection' ? 'selection' : `${api}_${arg || 'light'}`;
      // Native bridge returns true on v1.0.2+ (VibrationAttributes.USAGE_TOUCH).
      // Older APK builds returned undefined; fall through to navigator.vibrate for them.
      if (window.RaidAndroid.haptic(androidKind) === true) delivered = true;
    }
  } catch (ignored) {}
  if (delivered) return;
  try {
    const feedback = window.Telegram?.WebApp?.HapticFeedback;
    if (feedback) {
      const [api, arg] = profile.tg;
      if (api === 'selection' && typeof feedback.selectionChanged === 'function') {
        feedback.selectionChanged(); delivered = true;
      } else if (api === 'notify' && typeof feedback.notificationOccurred === 'function') {
        feedback.notificationOccurred(arg); delivered = true;
      } else if (api === 'impact' && typeof feedback.impactOccurred === 'function') {
        feedback.impactOccurred(arg); delivered = true;
      } else if (typeof feedback.impactOccurred === 'function') {
        feedback.impactOccurred(api === 'notify' ? 'medium' : 'light'); delivered = true;
      } else if (typeof feedback.selectionChanged === 'function') {
        feedback.selectionChanged(); delivered = true;
      }
    }
  } catch (ignored) { /* Try the browser API if the host bridge rejects this call. */ }
  if (delivered) return;
  // Browser fallback is optional; iOS and some embedded WebViews do not
  // expose it. Never make gameplay depend on vibration support.
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(profile.web);
  } catch (ignored) {}
}
export function queueCombatHaptic(kind, boss = false) {
  if (!hapticsEnabled()) return;
  if (kind === 'selection') emitHaptic('selection');
  else if (kind === 'kill') emitHaptic(boss ? 'boss' : 'kill');
  else if (kind === 'hit') emitHaptic('hit');
  else if (HAPTIC_PROFILES[kind]) emitHaptic(kind);
}
export function trackSkillReadyHaptic() {
  if (!S) return;
  const prevRun = lastHapticRunId;
  const prevMap = prevRun === RUN_ID ? lastHapticSkillCd : Object.create(null);
  const nextMap = Object.create(null);
  let becameReady = false;
  for (const id of (S.skills || [])) {
    if (!id) continue;
    const cur = S.skillCooldowns[id] || 0;
    nextMap[id] = cur;
    if (prevRun === RUN_ID && S.turn > 0 && (prevMap[id] || 0) > 0 && cur === 0) becameReady = true;
  }
  lastHapticRunId = RUN_ID;
  lastHapticSkillCd = nextMap;
  if (becameReady) queueCombatHaptic('skillReady');
}
export function checkDamageHaptic(prevHp, damage) {
  if (!S || S.over) return;
  const heavy = damage >= Math.max(3, Math.ceil(S.hero.maxHp * .25));
  const lowThr = Math.max(1, Math.ceil(S.hero.maxHp * .3));
  const enteredLowHp = prevHp > lowThr && S.hero.hp > 0 && S.hero.hp <= lowThr;
  if (heavy || enteredLowHp) queueCombatHaptic('damage');
}
export function initHaptics() {
  const controls = [...document.querySelectorAll('[data-raid-haptics]')]; if (!controls.length) return;
  try {
    const saved = localStorage.getItem(HAPTICS_KEY);
    if (['important', 'all', 'off'].includes(saved)) hapticsMode = saved;
  } catch (ignored) {}
  const syncControls = () => controls.forEach(control => { control.checked = control.value === hapticsMode; });
  syncControls();
  controls.forEach(control => control.addEventListener('change', event => {
    const value = event.target.value;
    hapticsMode = ['important', 'all', 'off'].includes(value) ? value : 'important';
    try { localStorage.setItem(HAPTICS_KEY, hapticsMode); } catch (ignored) {}
    syncControls();
    // Confirm a manual selection synchronously within the user's gesture.
    // This is also a practical capability check for browser Vibration API.
    if (hapticsMode !== 'off') emitHaptic('confirmation');
  }));
}

// --- audio ----------------------------------------------------------------
// Quiet, locally synthesized material SFX. They are separate from the
// persistent intro track and use no samples, network or gameplay RNG. A
// trusted gesture unlocks effects; suspended events are dropped, never queued.
export let audioCtx = null, audioMaster = null, audioNoise = null, audioGesture = false, audioPageActive = true, audioHostActive = true;
export let menuMusicEnabled = true, battleMusicEnabled = true, introMusicGesture = false;
let introMusicWanted = false, introMusicLastTime = 0, introMusicRecoverTimer = 0, introMusicRetryCount = 0;
let introMusicReloading = false, introMusicCanPlayHandler = null, introMusicStallTimer = 0;
let introMusicWatchdogTimer = 0, introMusicWatchdogTime = -1;
let introMusicBlobUrl = null, introMusicBlobPromise = null, introMusicOrigSrc = '';
let introMusicDefaultSrc = '', introMusicWinterSrc = '', introMusicNewYearSrc = '', introMusicValentineSrc = '';
const introMusicBlobCache = new Map();
export let musicTheme = 'default';
export const INTRO_MUSIC_KEY = 'raid.magitech.introMusic.v1'; // legacy preference for migration
export const MENU_MUSIC_KEY = 'raid.magitech.menuMusic.v1';
export const BATTLE_MUSIC_KEY = 'raid.magitech.battleMusic.v1';
export const MUSIC_THEME_KEY = 'raid.magitech.musicTheme.v1';
export const AUDIO_VOICES = new Set(), AUDIO_LAST = new Map();
export const MATERIAL_SOUNDS = {
  gold: [[1180, 1050, .25, .052], [2360, 2310, .19, .016, .012], [1720, 1680, .32, .018, .035]],
  water: [[560, 270, .17, .038], [760, 430, .13, .023, .045], [1400, 800, .17, .018, 0, 'noise']],
  air: [[1250, 1850, .24, .027, 0, 'noise'], [690, 660, .19, .012, .025]],
  metal: [[820, 740, .19, .036], [1970, 1870, .14, .012, .008], [2300, 1700, .08, .016, 0, 'noise']],
  armour: [[470, 390, .20, .038], [1130, 1080, .18, .016, .012]],
  impact: [[190, 85, .20, .055], [950, 380, .12, .026, 0, 'noise']],
  enemy: [[130, 75, .18, .043], [420, 230, .10, .018, 0, 'noise']],
  boss: [[105, 68, .43, .048], [310, 180, .28, .018, .025, 'noise']],
  level: [[740, 735, .30, .038], [1110, 1100, .36, .025, .065], [1480, 1470, .38, .012, .10]],
  over: [[260, 165, .38, .032], [170, 110, .48, .025, .08]],
  ui: [[920, 850, .10, .022]],
};
export function audioAllowed() {
  return audioGesture && audioPageActive && audioHostActive && !!el('sound-on')?.checked && document.visibilityState !== 'hidden';
}
export function audio() {
  if (!audioAllowed()) return null;
  const Constructor = window.AudioContext || window.webkitAudioContext;
  if (!audioCtx && Constructor) {
    try {
      audioCtx = new Constructor({ latencyHint: 'interactive' });
      audioMaster = audioCtx.createGain(); audioMaster.gain.value = .45;
      audioMaster.connect(audioCtx.destination);
    } catch (ignored) { audioCtx = audioMaster = null; }
  }
  return audioCtx;
}
export const AUDIO_CLIP_IDS = ['raid-sword-taken', 'raid-sword-blade', 'raid-coin-taken', 'raid-coin-drop', 'raid-bottle-clink', 'raid-bottle-open', 'raid-shield-first', 'raid-shield-collect', 'raid-check', 'raid-shop-open', 'raid-level-up', 'raid-upgrade'];
export function stopMaterialAudio() {
  // Silence even delayed sources immediately, not just the next pick.
  try { audioMaster?.gain.cancelScheduledValues(audioCtx.currentTime); if (audioMaster) audioMaster.gain.value = 0; } catch (ignored) {}
  for (const voice of [...AUDIO_VOICES]) releaseAudioVoice(voice, true);
  AUDIO_LAST.clear();
  for (const id of AUDIO_CLIP_IDS) {
    const clip = el(id); if (clip) { clip.ontimeupdate = null; clip.pause(); try { clip.currentTime = 0; } catch (ignored) {} }
  }
}
export function playAudioClip(id) {
  if (!audioAllowed()) return;
  const clip = el(id); if (!clip) return;
  // On mobile WebViews (Android APK & Telegram Mini App), decode SFX into Web Audio
  // buffers so larger MP3 clips (e.g. swordblade.mp3 ~96 KB) play with 0ms latency
  // and never stall the UI thread on HTMLAudioElement seek/play IPC.
  if (typeof isMobileWebView === 'function' && isMobileWebView() && typeof playAndroidDecodedClip === 'function') {
    if (playAndroidDecodedClip(id)) return;
  }
  clip.volume = .65;
  try {
    clip.pause();
    clip.currentTime = 0;
    const playing = clip.play(); playing?.catch?.(() => {});
  } catch (ignored) {}
}
export function introMusicAppVisible() {
  return audioPageActive && audioHostActive && document.visibilityState !== 'hidden';
}
export function isMenuMusicContext() { return !!el('class-picker')?.classList.contains('show'); }
export function activeMusicEnabled() { return isMenuMusicContext() ? menuMusicEnabled : battleMusicEnabled; }
export function updateIntroMusicToggle() {
  for (const id of ['music-on', 'menu-music-on', 'garage-battle-music-on']) {
    const node = el(id);
    if (node) node.checked = battleMusicEnabled;
  }
  const garageSetting = el('garage-menu-music-on'); if (garageSetting) garageSetting.checked = menuMusicEnabled;
}
export function syncIntroMusic(allowAutoplayAttempt = false) {
  const track = el('raid-intro-music'); if (!track) return;
  updateIntroMusicToggle();
  if (!allowAutoplayAttempt && activeMusicEnabled() && introMusicAppVisible()
      && ((!track.paused && !track.ended && !track.error) || (!!window.RaidAndroid && introMusicWanted))) {
    allowAutoplayAttempt = true;
  }
  if (!activeMusicEnabled() || (!introMusicGesture && !allowAutoplayAttempt) || !introMusicAppVisible()) {
    introMusicWanted = false;
    if (typeof clearIntroMusicRecovery === 'function') clearIntroMusicRecovery();
    if (typeof stopIntroMusicWatchdog === 'function') stopIntroMusicWatchdog();
    track.pause();
    return;
  }
  introMusicWanted = true;
  track.volume = .28;
  if (typeof startIntroMusicWatchdog === 'function') startIntroMusicWatchdog(track);
  if (typeof ensureIntroMusicBlob === 'function' && (window.RaidAndroid || introMusicGesture)) {
    ensureIntroMusicBlob(track);
  }
  if (introMusicReloading) return;
  if (window.RaidAndroid && introMusicBlobPromise && !introMusicBlobUrl && track.paused && track.currentTime === 0) {
    return;
  }
  if (!track.paused && !track.ended && !track.error) {
    return;
  }
  if ((track.error || track.ended || track.networkState === 3) && typeof recoverIntroMusic === 'function') {
    recoverIntroMusic(track, !!track.ended, !!(track.error || track.networkState === 3));
    return;
  }
  if (introMusicBlobUrl && track.src !== introMusicBlobUrl && track.paused && track.currentTime === 0 && typeof applyIntroMusicBlobSrc === 'function') {
    applyIntroMusicBlobSrc(track, 0, true);
    return;
  }
  try {
    const playing = track.play();
    playing?.catch?.(err => {
      if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') return;
      if (typeof scheduleIntroMusicRecover === 'function') scheduleIntroMusicRecover(track, undefined, false, false);
    });
  } catch (ignored) {}
}
export function stopIntroMusic(reset = false) {
  const track = el('raid-intro-music'); if (!track) return;
  introMusicWanted = false;
  if (typeof clearIntroMusicRecovery === 'function') clearIntroMusicRecovery();
  if (typeof stopIntroMusicWatchdog === 'function') stopIntroMusicWatchdog();
  track.pause();
  if (reset) { introMusicLastTime = 0; try { track.currentTime = 0; } catch (ignored) {} }
}
export function setMusicPreference(enabled, menuContext = isMenuMusicContext(), fromUserGesture = false) {
  const value = !!enabled;
  const targetMenu = !!menuContext;
  if ((targetMenu ? menuMusicEnabled : battleMusicEnabled) === value) { updateIntroMusicToggle(); return; }
  if (targetMenu) {
    menuMusicEnabled = value;
    try { localStorage.setItem(MENU_MUSIC_KEY, menuMusicEnabled ? 'on' : 'off'); } catch (ignored) {}
  } else {
    battleMusicEnabled = value;
    try { localStorage.setItem(BATTLE_MUSIC_KEY, battleMusicEnabled ? 'on' : 'off'); } catch (ignored) {}
  }
  updateIntroMusicToggle();
  if (value && (fromUserGesture || targetMenu === isMenuMusicContext())) {
    introMusicGesture = true; introMusicRetryCount = 0;
    if (fromUserGesture && document.visibilityState !== 'hidden') { audioPageActive = true; audioHostActive = true; }
  }
  if (targetMenu !== isMenuMusicContext()) return;
  if (value) {
    // In Telegram Android WebView, start directly inside the switch's trusted
    // click activation; a later change event can miss the transient gesture.
    syncIntroMusic(fromUserGesture);
  } else stopIntroMusic();
}
export function initIntroMusic() {
  const track = el('raid-intro-music');
  if (!track) return;
  introMusicDefaultSrc = track.getAttribute?.('src') || track.src || '';
  introMusicWinterSrc = track.getAttribute?.('data-winter-src') || '';
  introMusicNewYearSrc = track.getAttribute?.('data-newyear-src') || '';
  try {
    const savedTheme = localStorage.getItem(MUSIC_THEME_KEY);
    const hasWinter = !!introMusicWinterSrc && !introMusicWinterSrc.includes('__RAID_WINTER_MUSIC__');
    const hasNewYear = !!introMusicNewYearSrc && !introMusicNewYearSrc.includes('__RAID_NEWYEAR_MUSIC__');
    musicTheme = savedTheme === 'winter' && hasWinter
      ? 'winter'
      : (savedTheme === 'newyear' && hasNewYear ? 'newyear' : 'default');
  } catch (ignored) { musicTheme = 'default'; }
  introMusicOrigSrc = musicTheme === 'winter'
    ? introMusicWinterSrc
    : (musicTheme === 'newyear' ? introMusicNewYearSrc : introMusicDefaultSrc);
  if (musicTheme === 'winter' && introMusicOrigSrc) {
    try {
      track.setAttribute?.('src', introMusicOrigSrc);
      track.src = introMusicOrigSrc;
      if (typeof track.load === 'function') track.load();
    } catch (ignored) {}
  } else if (musicTheme === 'newyear' && introMusicOrigSrc) {
    try {
      track.setAttribute?.('src', introMusicOrigSrc);
      track.src = introMusicOrigSrc;
      if (typeof track.load === 'function') track.load();
    } catch (ignored) {}
  }
  introMusicBlobUrl = introMusicBlobCache.get(introMusicOrigSrc) || null;
  track.volume = .28;
  try {
    const legacy = localStorage.getItem(INTRO_MUSIC_KEY);
    const menuSaved = localStorage.getItem(MENU_MUSIC_KEY), battleSaved = localStorage.getItem(BATTLE_MUSIC_KEY);
    menuMusicEnabled = menuSaved === null ? legacy !== 'off' : menuSaved !== 'off';
    battleMusicEnabled = battleSaved === null ? legacy !== 'off' : battleSaved !== 'off';
  } catch (ignored) {}
  updateIntroMusicToggle();
  for (const setting of [el('music-on'), el('menu-music-on'), el('garage-battle-music-on')]) {
    if (!setting) continue;
    const applySetting = event => setMusicPreference(event.currentTarget.checked, false, event.isTrusted);
    // The click path starts playback while Telegram's transient user activation
    // is definitely live; change remains as a fallback for assistive controls.
    setting.addEventListener('click', applySetting);
    setting.addEventListener('change', applySetting);
  }
  const garageSetting = el('garage-menu-music-on');
  if (garageSetting) {
    const applyGarageSetting = event => setMusicPreference(event.currentTarget.checked, true, event.isTrusted);
    garageSetting.addEventListener('click', applyGarageSetting);
    garageSetting.addEventListener('change', applyGarageSetting);
  }
  track.addEventListener('timeupdate', () => {
    if (Number.isFinite(track.currentTime) && track.currentTime > 0.5) introMusicLastTime = track.currentTime;
  });
  track.addEventListener('playing', () => {
    introMusicReloading = false;
    introMusicRetryCount = 0;
    if (typeof clearIntroMusicRecovery === 'function') clearIntroMusicRecovery();
  });
  // Some mobile WebViews drop HTMLAudioElement.loop on HTTP Range streams;
  // restart cleanly from 0 whenever ended fires while music is still wanted.
  // If an in-memory Blob URL finished loading in the background, swap to it at
  // the loop boundary so subsequent loops never hit Range streaming again.
  track.addEventListener('ended', () => {
    if (!introMusicWanted || !activeMusicEnabled() || !introMusicAppVisible()) return;
    introMusicLastTime = 0;
    if (introMusicBlobUrl && track.src !== introMusicBlobUrl && typeof applyIntroMusicBlobSrc === 'function') {
      applyIntroMusicBlobSrc(track, 0, true);
      return;
    }
    try { track.currentTime = 0; } catch (ignored) {}
    try {
      const playing = track.play();
      playing?.catch?.(() => { if (typeof scheduleIntroMusicRecover === 'function') scheduleIntroMusicRecover(track, 300, true, false); });
    } catch (ignored) { if (typeof scheduleIntroMusicRecover === 'function') scheduleIntroMusicRecover(track, 300, true, false); }
  });
  // Never force track.load() directly on 'stalled'/'waiting' or 'abort':
  // Chromium fires 'stalled' routinely during healthy Range playback, and
  // track.load() itself fires 'abort' synchronously (which would loop into
  // repeated stuttering reloads until the retry cap kills music permanently).
  for (const ev of ['stalled', 'waiting']) {
    track.addEventListener(ev, () => {
      if (!introMusicReloading && introMusicWanted && activeMusicEnabled() && introMusicAppVisible() && typeof scheduleIntroMusicStallCheck === 'function') {
        scheduleIntroMusicStallCheck(track);
      }
    });
  }
  track.addEventListener('error', () => {
    introMusicReloading = false;
    if (introMusicWanted && activeMusicEnabled() && introMusicAppVisible() && typeof scheduleIntroMusicRecover === 'function') {
      scheduleIntroMusicRecover(track, undefined, false, true);
    }
  });
  track.addEventListener('pause', () => {
    if (!introMusicReloading && introMusicWanted && !track.ended && activeMusicEnabled() && introMusicAppVisible() && typeof scheduleIntroMusicRecover === 'function') {
      scheduleIntroMusicRecover(track, 300, false, false);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') stopIntroMusic();
    else { audioPageActive = true; introMusicRetryCount = 0; syncIntroMusic(); }
  });
  window.addEventListener?.('focus', () => {
    if (document.visibilityState !== 'hidden') { audioPageActive = true; introMusicRetryCount = 0; syncIntroMusic(); }
  });
  window.addEventListener?.('online', () => {
    if (introMusicWanted && activeMusicEnabled() && introMusicAppVisible()) { introMusicRetryCount = 0; syncIntroMusic(); }
  });
  window.addEventListener?.('pagehide', () => stopIntroMusic());
  window.addEventListener?.('pageshow', () => { audioPageActive = true; introMusicRetryCount = 0; syncIntroMusic(); });
  // On Android APK the 1.6 MB MP3 is local inside WebViewAssetLoader/OTA;
  // loading it into an in-memory Blob URL before play() eliminates HTTP 206 Range
  // stalls at ~30s on MIUI/Android 13 WebView without bloating RAM like PCM would.
  if (window.RaidAndroid && (menuMusicEnabled || battleMusicEnabled) && typeof ensureIntroMusicBlob === 'function') {
    ensureIntroMusicBlob(track);
  }
  syncIntroMusic(true);
}
export function unlockMaterialAudio(event) {
  if (!event.isTrusted) return;
  audioGesture = true; introMusicGesture = true;
  // If Telegram emitted a transient 'deactivated' (notification/gesture) without a
  // follow-up 'activated', a trusted tap inside a visible document proves the host is active.
  if (document.visibilityState !== 'hidden') { audioPageActive = true; audioHostActive = true; }
  const musicControl = event.target?.closest?.('#garage-menu-music-on, #garage-battle-music-on, #music-on, #menu-music-on')
    || event.target?.closest?.('label')?.querySelector?.('#garage-menu-music-on, #garage-battle-music-on, #music-on, #menu-music-on');
  const track = el('raid-intro-music');
  if (!musicControl && (!track || track.paused || track.ended || track.error || !introMusicWanted)) {
    introMusicRetryCount = 0;
    syncIntroMusic();
  }
  const ctx = audio();
  if (ctx?.state === 'suspended') {
    try { ctx.resume()?.catch?.(() => {}); } catch (ignored) {}
  }
  if (typeof preloadAndroidAudioClips === 'function') preloadAndroidAudioClips();
}
export function materialNoise(ctx) {
  if (!audioNoise) {
    audioNoise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .6), ctx.sampleRate);
    const data = audioNoise.getChannelData(0); let seed = 0x51f15e;
    for (let i = 0; i < data.length; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      data[i] = (seed >>> 0) / 2147483648 - 1;
    }
  }
  return audioNoise;
}
export function materialVoice(ctx, spec, now) {
  const [from, to, duration, volume, delay = 0, type = 'sine'] = spec;
  const nodes = []; let voice;
  try {
    const source = type === 'noise' ? ctx.createBufferSource() : ctx.createOscillator(); nodes.push(source);
    const filter = ctx.createBiquadFilter(); nodes.push(filter);
    const gain = ctx.createGain(); nodes.push(gain);
    const start = now + delay;
    filter.type = type === 'noise' ? 'bandpass' : 'lowpass';
    filter.Q.value = type === 'noise' ? .65 : .5;
    if (type === 'noise') source.buffer = materialNoise(ctx);
    else {
      source.type = 'sine'; source.frequency.setValueAtTime(from, start);
      source.frequency.exponentialRampToValueAtTime(to, start + duration);
    }
    filter.frequency.setValueAtTime(type === 'noise' ? from : 4200, start);
    if (type === 'noise') filter.frequency.exponentialRampToValueAtTime(to, start + duration);
    gain.gain.setValueAtTime(.0001, now);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    source.connect(filter); filter.connect(gain); gain.connect(audioMaster);
    voice = { source, nodes, audioContext: ctx, expiresAt: start + duration + .515 };
    AUDIO_VOICES.add(voice);
    source.onended = () => releaseAudioVoice(voice);
    source.start(start); source.stop(start + duration + .015);
  } catch (ignored) {
    if (voice) releaseAudioVoice(voice, true);
    else for (const node of nodes) { try { node.disconnect(); } catch (ignored) {} }
  }
}
export function materialSound(kind) {
  if (!audioAllowed()) return;
  const ctx = audio(), voices = MATERIAL_SOUNDS[kind];
  if (!ctx || ctx.state !== 'running' || !voices) return;
  const now = ctx.currentTime;
  reapAudioVoices(ctx);
  // Dense drags/combat cannot turn a quiet set into a loud wall of notes.
  if (now - (AUDIO_LAST.get(kind) ?? -1) < .085 || AUDIO_VOICES.size + voices.length > 18) return;
  AUDIO_LAST.set(kind, now); audioMaster.gain.setValueAtTime(.45, now);
  for (const spec of voices) materialVoice(ctx, spec, now);
}
export function initMaterialAudio() {
  initIntroMusic();
  document.addEventListener('pointerdown', unlockMaterialAudio, { capture: true, passive: true });
  document.addEventListener('keydown', unlockMaterialAudio, { capture: true });
  el('sound-on')?.addEventListener('change', event => {
    if (!event.target.checked) stopMaterialAudio();
    // Re-enabling stays silent. The next actual pointer/key gesture may
    // resume audio; a programmatic checkbox click is not an activation.
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') stopMaterialAudio(); });
  window.addEventListener?.('pagehide', () => { audioPageActive = false; stopMaterialAudio(); });
  window.addEventListener?.('pageshow', () => { audioPageActive = true; });
}
export function audioPick(kind) {
  if (kind === 'coin') return audioGold();
  if (kind === 'potion') return audioHeal();
  if (kind === 'shield') return audioArmor();
  if (kind === 'sword') {
    const cell = S.board[S.selected.at(-1)];
    // Read an already rendered palette; sound must not assign/save colours.
    const element = cell && ['sword', 'arrow'].includes(cell.type) ? ORB_ELEMENTS.get(cell) : -1;
    return materialSound(element === 1 ? 'air' : element === 3 ? 'water' : 'metal');
  }
  materialSound('ui');
}
export function audioSwordSelect() { playAudioClip('raid-sword-taken'); }
export function audioSwordChain() { playAudioClip('raid-sword-blade'); }
export function audioCoinSelect() { playAudioClip('raid-coin-taken'); }
export function audioCoinChain() { playAudioClip('raid-coin-drop'); }
export function audioPotionSelect() { playAudioClip('raid-bottle-open'); }
export function audioPotionChain() { playAudioClip('raid-bottle-clink'); }
export function audioShieldSelect() { playAudioClip('raid-shield-first'); }
export function audioShieldChain() { playAudioClip('raid-shield-collect'); }
export function audioCheck() { playAudioClip('raid-check'); }
export function audioShopOpen() { playAudioClip('raid-shop-open'); }
export function audioLevelUp() { playAudioClip('raid-level-up'); }
export function audioUpgradeOpen() { playAudioClip('raid-upgrade'); }
export function playRewardModalAudio(kind) {
  if (kind === 'level') audioLevelUp();
  else if (kind === 'gold') audioShopOpen();
  else if (kind === 'armor') audioUpgradeOpen();
}
export function audioKill() { materialSound('impact'); }
export function audioHeal() { materialSound('water'); }
export function audioArmor() { materialSound('armour'); }
export function audioGold() { materialSound('gold'); }
export function audioLevel() { materialSound('level'); }
export function audioGameOver() { materialSound('over'); }
export function audioEnemy() { materialSound('enemy'); }
export function audioBoss() { materialSound('boss'); }

export function isChainUppercut(idx, chain) {
  const position = chain.indexOf(idx), previous = chain[position - 1], next = chain[position + 1];
  return !damageBlockedEarly() && S.board[idx]?.skull?.type !== 27 && clsRace() === 'Dwarf' && previous != null && next != null
    && previous % COLS === idx % COLS && next % COLS === idx % COLS
    && Math.floor(previous / COLS) > Math.floor(idx / COLS) && Math.floor(next / COLS) < Math.floor(idx / COLS);
}

export function chainDamageFor(idx, chain, damage) {
  const skull = S.board[idx].skull;
  if (damageBlockedEarly()) return 0;
  const next = chain[chain.indexOf(idx) + 1];
  if (skull.type === 27) return next != null && Math.floor(next / COLS) < Math.floor(idx / COLS) ? damage : 0;
  const uppercut = isChainUppercut(idx, chain);
  if (uppercut) return damage + S.hero.weaponDamage;
  if (skull.type === 14 && clsRace() === 'Dwarf') return 0;
  return skull.type === 30 || !hasMortalEnemy(30) ? damage : 0;
}

export function primaryChainDamage(idx, chain, effective, neutralDamage) {
  let damage = neutralDamage;
  if (ELEMENTAL_COMBAT) {
    const skull = S.board[idx].skull;
    const multiplier = (weapon, target) => {
      const from = RAID_ELEMENTS.indexOf(weapon), to = RAID_ELEMENTS.indexOf(target);
      if (from < 0 || to < 0) return 1; // Invalid debug fixtures never roll from rendering/combat.
      return (from + 1) % 4 === to ? 1.25 : (to + 1) % 4 === from ? .75 : 1;
    };
    let delta = 0;
    for (const slot of effective) {
      const cell = S.board[slot], weight = cell.broken ? 0 : swordWeight(cell);
      if (!weight) continue;
      const primary = multiplier(cell.element, skull.element);
      const k = skull.boss ? (primary + multiplier(cell.element, skull.secondaryElement)) / 2 : primary;
      delta += weight * (k * pilotWeaponMultiplier(cell.element) - 1);
    }
    // B is already in D0 and stays neutral. q/Boost apply ONLY to weapons.
    damage += S.hero.weaponDamage * (S.swordBoost > 0 ? 2 : 1) * delta;
  }
  // Preserve Confused -> Armoured exit -> Uppercut +unboosted W -> Dwarf/
  // Chaotic -> Meat Shield gate priority, then damageSkull's round/armour.
  return chainDamageFor(idx, chain, damage);
}

// Compatibility/debug entrypoint; real collections use physical cells so
// nested blasts, Rune and broken tiles cannot duplicate or lose rewards.
export function applyChainEffects(swordCount, shieldCount, coinCount, potionCount, skullIdxs, snapshot) {
  return withResourceBatch(batch => {
    const chain = snapshot?.chain || (S._chainOrder && S._chainOrder.length ? S._chainOrder : skullIdxs);
    const effective = snapshot?.effective || chain;
    const hasSkull = snapshot?.hasSkull ?? skullIdxs.some(idx => S.board[idx] && S.board[idx].skull && !S.board[idx].skull.phylactery);
    const damage = snapshot?.damage ?? ((hasSkull ? baseDamage() : 0) + S.hero.weaponDamage * swordCount * (S.swordBoost > 0 ? 2 : 1));
    const spiky = snapshot?.spiky ?? skullIdxs.some(idx => S.board[idx] && S.board[idx].skull && S.board[idx].skull.type === 2);
    const targetDamage = snapshot?.targetDamage || new Map(skullIdxs.map(idx => [idx, primaryChainDamage(idx, chain, effective, damage)]));
    const burning = snapshot?.burning ?? effective.reduce((sum, idx) => {
      const cell = S.board[idx];
      if (!cell) return sum;
      const target = cell.type === 'skull' ? cell.skull : cell;
      return sum + (!target.fireSafe && target.burn ? (target.fireDamage || (typeof target.burn === 'number' ? target.burn : 0)) : 0);
    }, 0);
    const uppercuts = new Set(snapshot?.uppercuts || skullIdxs.filter(idx => isChainUppercut(idx, chain)));
    const tail = chain[chain.length - 1], arrow = chain[chain.length - 3];
    const sniper = chain.length >= 3 && !effective.includes(chain[chain.length - 2]) && S.board[arrow]?.type === 'arrow'
      && (Math.abs(arrow % COLS - tail % COLS) > 1 || Math.abs(Math.floor(arrow / COLS) - Math.floor(tail / COLS)) > 1);
    const meatShields = columnSlots().filter(idx => S.board[idx] && S.board[idx].type === 'skull' && S.board[idx].skull.type === 30 && !chain.includes(idx));
    for (const idx of effective) {
      const cell = S.board[idx];
      if (!cell || cell.type === 'empty') continue;
      if (cell.type === 'skull' && !cell.skull.phylactery) {
        const special = cell.skull.type > 0;
        if (hitSkullAt(idx, targetDamage.get(idx) ?? 0, { direct: true })) {
          if (uppercuts.has(idx)) queueAchievement(48, 2);
          // Native trophy conversion clears the killed tile's enemy identity.
          if (sniper && idx === tail && special && S.board[idx]?.type !== 'trophy') queueAchievement(56);
        }
      } else matchCell(idx, { reward: !(hasFlaw('Cocky') && chain.length <= 3) });
    }
    for (const idx of meatShields) hitSkullAt(idx, damage, { direct: false });
    batch.result.dmgShown = hasSkull ? damage : 0;
    S.swordsHits += hasSkull ? damage : 0;
    // Choose a deterministic creation-order arrival policy, not animation
    // timing. These labels pause behind any resource menu in the same queue.
    if (S.leech > 0 && hasSkull) {
      const amount = Math.floor(Math.fround(damage * Math.fround(S.leech)));
      showScrollLeechLabel(amount, true);
      queueArrival({ kind: 'healing', amount, leech: true });
    } else fadeScrollLeechLabel();
    if (burning > 0) queueArrival({ kind: 'damage', amount: burning, cause: 35 });
    if (spiky && damage > 0) queueArrival({ kind: 'damage', amount: damage, cause: 34 });
    return batch.result;
  });
}

// Android WebView local SFX Web Audio buffer cache (avoids HTMLAudio seek stalls on >64 KB MP3s like swordblade.mp3).
export const AUDIO_CLIP_BUFFERS = new Map();
export const AUDIO_CLIP_LOADING = new Map();
export function loadAudioClipBuffer(id) {
  if (AUDIO_CLIP_BUFFERS.has(id)) return Promise.resolve(AUDIO_CLIP_BUFFERS.get(id));
  if (AUDIO_CLIP_LOADING.has(id)) return AUDIO_CLIP_LOADING.get(id);
  const clip = el(id);
  const src = clip?.getAttribute?.('src') || clip?.src || '';
  if (!src || typeof fetch !== 'function') return Promise.resolve(null);
  const ctx = audio();
  if (!ctx || typeof ctx.decodeAudioData !== 'function') return Promise.resolve(null);
  const task = fetch(src)
    .then(resp => (resp && resp.ok ? resp.arrayBuffer() : null))
    .then(arr => (arr ? ctx.decodeAudioData(arr.slice(0)) : null))
    .then(buf => { if (buf) AUDIO_CLIP_BUFFERS.set(id, buf); return buf; })
    .catch(() => null)
    .finally(() => { AUDIO_CLIP_LOADING.delete(id); });
  AUDIO_CLIP_LOADING.set(id, task);
  return task;
}
let androidAudioPreloadStarted = false;
export function preloadAndroidAudioClips() {
  if (androidAudioPreloadStarted || typeof isMobileWebView !== 'function' || !isMobileWebView() || !audioAllowed()) return;
  androidAudioPreloadStarted = true;
  // Stagger clip decoding one-by-one so the very first tap never stalls the UI thread.
  const queue = AUDIO_CLIP_IDS.slice();
  const next = () => {
    if (!queue.length || !audioAllowed()) return;
    const id = queue.shift();
    if (!AUDIO_CLIP_BUFFERS.has(id) && !AUDIO_CLIP_LOADING.has(id)) {
      void loadAudioClipBuffer(id).finally(() => { setTimeout(next, 20); });
    } else {
      setTimeout(next, 10);
    }
  };
  setTimeout(next, 15);
}
function releaseAudioVoice(voice, stop = false) {
  if (!voice || !AUDIO_VOICES.has(voice)) return;
  AUDIO_VOICES.delete(voice);
  voice.source.onended = null;
  if (stop) { try { voice.source.stop(); } catch (ignored) {} }
  for (const node of voice.nodes) { try { node.disconnect(); } catch (ignored) {} }
}
function reapAudioVoices(ctx) {
  // Some WebViews lose onended. The deadline includes 0.5s of slack after
  // the scheduled end and uses the audio clock, which stops while suspended.
  for (const voice of AUDIO_VOICES) {
    if (voice.audioContext === ctx && ctx.currentTime >= voice.expiresAt) releaseAudioVoice(voice, true);
  }
}
function startDecodedClip(ctx, buf) {
  if (!ctx || !buf || !audioAllowed()) return false;
  if (ctx.state !== 'running') {
    // A suspended/interrupted audio clock cannot finish sources. Ask to resume,
    // but do not queue every tap to play later when Android returns focus.
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      try { ctx.resume()?.catch?.(() => {}); } catch (ignored) {}
    }
    return false;
  }
  // Both decoded clips and synthesized effects share one voice budget.
  reapAudioVoices(ctx);
  // Treat a dropped clip as handled, so HTMLAudio cannot bypass the budget.
  if (AUDIO_VOICES.size >= 18) return true;
  const nodes = []; let voice;
  try {
    const source = ctx.createBufferSource(); nodes.push(source);
    const gain = ctx.createGain(); nodes.push(gain);
    source.buffer = buf;
    gain.gain.value = .65;
    source.connect(gain);
    gain.connect(ctx.destination);
    const expiresAt = Number.isFinite(ctx.currentTime) && Number.isFinite(buf.duration)
      ? ctx.currentTime + Math.max(0, buf.duration) + .5 : Infinity;
    voice = { source, nodes, audioContext: ctx, expiresAt };
    AUDIO_VOICES.add(voice);
    source.onended = () => releaseAudioVoice(voice);
    source.start(0);
    return true;
  } catch (ignored) {
    if (voice) releaseAudioVoice(voice, true);
    else for (const node of nodes) { try { node.disconnect(); } catch (ignored) {} }
    return false;
  }
}
function playAndroidDecodedClip(id) {
  const ctx = audio();
  if (!ctx || typeof ctx.decodeAudioData !== 'function') return false;
  const cached = AUDIO_CLIP_BUFFERS.get(id);
  if (cached && startDecodedClip(ctx, cached)) return true;
  void loadAudioClipBuffer(id);
  return false;
}

export function getMusicTheme() { return musicTheme; }
export function hasWinterMusicTrack() {
  const src = introMusicWinterSrc || el('raid-intro-music')?.getAttribute?.('data-winter-src') || '';
  return !!src && !src.includes('__RAID_WINTER_MUSIC__');
}
export function hasNewYearMusicTrack() {
  const src = introMusicNewYearSrc || el('raid-intro-music')?.getAttribute?.('data-newyear-src') || '';
  return !!src && !src.includes('__RAID_NEWYEAR_MUSIC__');
}
// Only a verified cached pack supplies this source. It is not an OTA asset,
// and it never replaces the separately stored New Year bells track.
export function setValentineMusicSource(src) {
  introMusicValentineSrc = typeof src === 'string' && src.startsWith('blob:') ? src : '';
}
export function hasValentineMusicTrack() { return !!introMusicValentineSrc; }
export function restoreValentineMusicPreference() {
  try {
    if (localStorage.getItem(MUSIC_THEME_KEY) !== 'valentine' || !hasValentineMusicTrack()) return false;
    setMusicTheme('valentine', { autoplay: false, enableIfMuted: false });
    // Respect the existing gesture, visibility and menu/battle mute settings.
    syncIntroMusic();
    return true;
  } catch (ignored) { return false; }
}
export function setMusicTheme(theme, { autoplay = true, enableIfMuted = true } = {}) {
  const track = el('raid-intro-music');
  if (track && !introMusicDefaultSrc) {
    introMusicDefaultSrc = track.getAttribute?.('src') || track.src || '';
  }
  if (track && !introMusicWinterSrc) {
    introMusicWinterSrc = track.getAttribute?.('data-winter-src') || '';
  }
  if (track && !introMusicNewYearSrc) {
    introMusicNewYearSrc = track.getAttribute?.('data-newyear-src') || '';
  }
  const wantWinter = theme === 'winter' && hasWinterMusicTrack();
  const wantNewYear = theme === 'newyear' && hasNewYearMusicTrack();
  const wantValentine = theme === 'valentine' && hasValentineMusicTrack();
  const wantSpecial = wantWinter || wantNewYear || wantValentine;
  musicTheme = wantWinter ? 'winter' : (wantNewYear ? 'newyear' : (wantValentine ? 'valentine' : 'default'));
  try { localStorage.setItem(MUSIC_THEME_KEY, musicTheme); } catch (ignored) {}
  const targetSrc = wantWinter ? introMusicWinterSrc : (wantNewYear ? introMusicNewYearSrc : (wantValentine ? introMusicValentineSrc : introMusicDefaultSrc));
  if (!track || !targetSrc) return musicTheme;
  if (introMusicOrigSrc === targetSrc && (!wantSpecial || !enableIfMuted || activeMusicEnabled())) {
    if (autoplay && activeMusicEnabled() && introMusicAppVisible() && track.paused) {
      introMusicGesture = true;
      introMusicRetryCount = 0;
      syncIntroMusic(true);
    }
    return musicTheme;
  }
  introMusicOrigSrc = targetSrc;
  // February music already comes from a verified Blob. Treat it as ready on
  // Android too; the normal MP3-fetch branch cannot fetch another Blob first.
  introMusicBlobUrl = targetSrc.startsWith('blob:') ? targetSrc : (introMusicBlobCache.get(targetSrc) || null);
  introMusicBlobPromise = null;
  introMusicLastTime = 0;
  introMusicRetryCount = 0;
  clearIntroMusicRecovery();
  if (wantSpecial && enableIfMuted && !activeMusicEnabled()) {
    menuMusicEnabled = true;
    battleMusicEnabled = true;
    try {
      localStorage.setItem(MENU_MUSIC_KEY, 'on');
      localStorage.setItem(BATTLE_MUSIC_KEY, 'on');
    } catch (ignored) {}
    updateIntroMusicToggle();
  }
  const shouldPlay = autoplay && activeMusicEnabled() && introMusicAppVisible();
  if (shouldPlay) {
    introMusicGesture = true;
    introMusicWanted = true;
  }
  const nextUrl = introMusicBlobUrl || targetSrc;
  clearIntroMusicCanPlay(track);
  track.loop = true;
  track.volume = .28;
  // On Android APK, load local MP3 into a Blob URL before playing (~30ms) so
  // WebViewAssetLoader never hits HTTP 206 Range stalls at ~30s into the track.
  if (window.RaidAndroid && shouldPlay && !introMusicBlobUrl) {
    try {
      track.pause();
      track.src = targetSrc;
      try { track.currentTime = 0; } catch (ignored) {}
    } catch (ignored) {}
    ensureIntroMusicBlob(track);
    startIntroMusicWatchdog(track);
    return musicTheme;
  }
  introMusicReloading = true;
  const startNewTrack = () => {
    clearIntroMusicCanPlay(track);
    introMusicReloading = false;
    if (!shouldPlay || !introMusicWanted || !activeMusicEnabled() || !introMusicAppVisible()) return;
    if (!track.paused) return;
    try {
      const playing = track.play();
      playing?.catch?.(err => {
        if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') return;
        scheduleIntroMusicRecover(track, 450, true, false);
      });
    } catch (ignored) {}
  };
  introMusicCanPlayHandler = startNewTrack;
  track.addEventListener?.('canplay', startNewTrack, { once: true });
  try {
    track.pause();
    track.src = nextUrl;
    if (typeof track.load === 'function') track.load();
    if (shouldPlay) {
      const immediate = track.play();
      immediate?.then?.(() => {
        introMusicReloading = false;
        clearIntroMusicCanPlay(track);
      })?.catch?.(err => {
        if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') return;
      });
    }
  } catch (ignored) {
    introMusicReloading = false;
    clearIntroMusicCanPlay(track);
  }
  setTimeout(() => { if (introMusicReloading && introMusicCanPlayHandler === startNewTrack) introMusicReloading = false; }, 4000);
  if (shouldPlay) {
    ensureIntroMusicBlob(track);
    startIntroMusicWatchdog(track);
  }
  return musicTheme;
}

function ensureIntroMusicBlob(track) {
  const src = introMusicOrigSrc || track?.getAttribute?.('src') || track?.src || '';
  if (!src || src.startsWith('blob:') || src.startsWith('data:')) return null;
  if (introMusicBlobCache.has(src)) {
    introMusicBlobUrl = introMusicBlobCache.get(src);
    return Promise.resolve(introMusicBlobUrl);
  }
  if (introMusicBlobUrl || introMusicBlobPromise) return introMusicBlobPromise;
  if (typeof isMobileWebView !== 'function' || !isMobileWebView()) return null;
  if (typeof fetch !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  const reqSrc = src;
  introMusicBlobPromise = fetch(reqSrc)
    .then(resp => (resp && resp.ok ? resp.blob() : null))
    .then(blob => {
      introMusicBlobPromise = null;
      if (!blob || !blob.size) {
        if (window.RaidAndroid && introMusicOrigSrc === reqSrc && introMusicWanted && activeMusicEnabled() && introMusicAppVisible()) {
          syncIntroMusic(true);
        }
        return null;
      }
      const blobUrl = URL.createObjectURL(blob);
      introMusicBlobCache.set(reqSrc, blobUrl);
      // Only bind as active Blob URL if the player did not switch music themes mid-fetch.
      if (introMusicOrigSrc !== reqSrc) return blobUrl;
      introMusicBlobUrl = blobUrl;
      // Swap immediately only if the track has not started playing yet,
      // so an actively playing soundtrack never glitches mid-phrase.
      const liveTrack = el('raid-intro-music');
      if (liveTrack && liveTrack.paused && liveTrack.currentTime === 0 && !introMusicReloading && liveTrack.src !== introMusicBlobUrl) {
        applyIntroMusicBlobSrc(liveTrack, 0, introMusicWanted && activeMusicEnabled() && introMusicAppVisible());
      }
      return introMusicBlobUrl;
    })
    .catch(() => {
      introMusicBlobPromise = null;
      if (window.RaidAndroid && introMusicOrigSrc === reqSrc && introMusicWanted && activeMusicEnabled() && introMusicAppVisible()) {
        syncIntroMusic(true);
      }
      return null;
    });
  return introMusicBlobPromise;
}

function clearIntroMusicCanPlay(track) {
  if (introMusicCanPlayHandler && track) {
    try { track.removeEventListener('canplay', introMusicCanPlayHandler); } catch (ignored) {}
  }
  introMusicCanPlayHandler = null;
}

function applyIntroMusicBlobSrc(track, resumeAt = 0, autoplay = true) {
  if (!track || !introMusicBlobUrl) return false;
  clearIntroMusicCanPlay(track);
  introMusicReloading = true;
  track.loop = true;
  track.volume = .28;
  const finishLoad = () => {
    clearIntroMusicCanPlay(track);
    introMusicReloading = false;
    if (!(autoplay || introMusicWanted) || !activeMusicEnabled() || !introMusicAppVisible()) return;
    if (!track.paused && !track.ended) return;
    if (resumeAt > 1 && Number.isFinite(track.duration) && resumeAt < track.duration - 1) {
      try { track.currentTime = resumeAt; } catch (ignored) {}
    }
    try {
      const playing = track.play();
      playing?.catch?.(err => {
        if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') return;
        scheduleIntroMusicRecover(track, 500, false, false);
      });
    } catch (ignored) {}
  };
  introMusicCanPlayHandler = finishLoad;
  track.addEventListener('canplay', finishLoad, { once: true });
  try {
    track.src = introMusicBlobUrl;
    if (typeof track.load === 'function') track.load();
    if (resumeAt <= 1 && (autoplay || introMusicWanted) && (introMusicGesture || window.RaidAndroid) && activeMusicEnabled() && introMusicAppVisible()) {
      const immediate = track.play();
      immediate?.then?.(() => {
        introMusicReloading = false;
        clearIntroMusicCanPlay(track);
      })?.catch?.(() => {});
    }
  } catch (ignored) {
    introMusicReloading = false;
    clearIntroMusicCanPlay(track);
    return false;
  }
  // Safety release in case a WebView never fires 'canplay'.
  setTimeout(() => { if (introMusicReloading && introMusicCanPlayHandler === finishLoad) introMusicReloading = false; }, 4000);
  return true;
}

function clearIntroMusicRecovery() {
  if (introMusicRecoverTimer) { clearTimeout(introMusicRecoverTimer); introMusicRecoverTimer = 0; }
  if (introMusicStallTimer) { clearTimeout(introMusicStallTimer); introMusicStallTimer = 0; }
  clearIntroMusicCanPlay(el('raid-intro-music'));
}

function stopIntroMusicWatchdog() {
  if (introMusicWatchdogTimer && typeof clearInterval === 'function') { clearInterval(introMusicWatchdogTimer); }
  introMusicWatchdogTimer = 0;
  introMusicWatchdogTime = -1;
}

function startIntroMusicWatchdog(track) {
  if (introMusicWatchdogTimer || !track || typeof setInterval !== 'function') return;
  introMusicWatchdogTime = Number.isFinite(track.currentTime) ? track.currentTime : -1;
  introMusicWatchdogTimer = setInterval(() => {
    const t = el('raid-intro-music');
    if (!t || !introMusicWanted || !activeMusicEnabled() || !introMusicAppVisible()) {
      stopIntroMusicWatchdog();
      return;
    }
    if (!introMusicGesture || introMusicReloading) return;
    const cur = Number.isFinite(t.currentTime) ? t.currentTime : 0;
    if (!t.paused && !t.ended && !t.error && introMusicWatchdogTime >= 0 && Math.abs(cur - introMusicWatchdogTime) > 0.15) {
      introMusicWatchdogTime = cur;
      introMusicRetryCount = 0;
      return;
    }
    introMusicWatchdogTime = cur;
    if (t.ended) {
      recoverIntroMusic(t, true, false);
    } else if (t.error || t.networkState === 3) {
      scheduleIntroMusicRecover(t, 350, false, true);
    } else if (t.paused) {
      scheduleIntroMusicRecover(t, 250, false, false);
    } else if (t.readyState < 3) {
      // Stuck in buffering with frozen currentTime for a full 5s tick.
      scheduleIntroMusicRecover(t, 350, false, true);
    }
  }, 5000);
}

function scheduleIntroMusicStallCheck(track) {
  if (!track || introMusicStallTimer || introMusicReloading) return;
  const snapTime = Number.isFinite(track.currentTime) ? track.currentTime : 0;
  introMusicStallTimer = setTimeout(() => {
    introMusicStallTimer = 0;
    if (!introMusicWanted || !introMusicGesture || !activeMusicEnabled() || !introMusicAppVisible() || introMusicReloading) return;
    const cur = Number.isFinite(track.currentTime) ? track.currentTime : 0;
    // Healthy playback moved forward despite transient 'stalled'/'waiting' — do nothing.
    if (!track.paused && !track.ended && !track.error && Math.abs(cur - snapTime) > 0.15) return;
    const hardError = !!track.error || track.networkState === 3;
    scheduleIntroMusicRecover(track, 350, false, hardError);
  }, 2000);
}

function recoverIntroMusic(track, fromStart = false, forceReload = false) {
  if (!track || !introMusicWanted || !activeMusicEnabled() || !introMusicAppVisible()) return;
  if (introMusicReloading) return;
  if (fromStart) introMusicLastTime = 0;
  const resumeAt = fromStart ? 0 : introMusicLastTime;
  const needsReload = forceReload || !!track.error || track.networkState === 3;
  track.loop = true;
  track.volume = .28;
  if (needsReload && introMusicBlobUrl && track.src !== introMusicBlobUrl) {
    if (applyIntroMusicBlobSrc(track, resumeAt, true)) return;
  }
  if (needsReload && typeof track.load === 'function') {
    clearIntroMusicCanPlay(track);
    introMusicReloading = true;
    const startAfterLoad = () => {
      clearIntroMusicCanPlay(track);
      introMusicReloading = false;
      if (!introMusicWanted || !activeMusicEnabled() || !introMusicAppVisible()) return;
      if (resumeAt > 1 && Number.isFinite(track.duration) && resumeAt < track.duration - 1) {
        try { track.currentTime = resumeAt; } catch (ignored) {}
      }
      try {
        const playing = track.play();
        playing?.catch?.(err => {
          if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') return;
          scheduleIntroMusicRecover(track, undefined, fromStart, true);
        });
      } catch (ignored) {}
    };
    introMusicCanPlayHandler = startAfterLoad;
    track.addEventListener('canplay', startAfterLoad, { once: true });
    try { track.load(); } catch (ignored) { introMusicReloading = false; clearIntroMusicCanPlay(track); }
    setTimeout(() => { if (introMusicReloading && introMusicCanPlayHandler === startAfterLoad) introMusicReloading = false; }, 4000);
    return;
  }
  if (fromStart || track.ended) {
    try { track.currentTime = 0; } catch (ignored) {}
  }
  try {
    const playing = track.play();
    playing?.catch?.(err => {
      if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') return;
      scheduleIntroMusicRecover(track, undefined, fromStart, true);
    });
  } catch (ignored) {}
}
function scheduleIntroMusicRecover(track, delayMs, fromStart = false, forceReload = false) {
  if (!track || !introMusicWanted || !introMusicGesture || !activeMusicEnabled() || !introMusicAppVisible()) return;
  if (introMusicReloading || introMusicRecoverTimer || introMusicRetryCount >= 6) return;
  const wait = Number.isFinite(delayMs) ? delayMs : Math.min(4000, 400 * (2 ** Math.min(introMusicRetryCount, 3)));
  introMusicRetryCount++;
  introMusicRecoverTimer = setTimeout(() => {
    introMusicRecoverTimer = 0;
    recoverIntroMusic(track, fromStart, forceReload);
  }, wait);
}

// Cross-module state setters
export function set_audioHostActive(v) { audioHostActive = v; return audioHostActive; }
export function inc_audioHostActive() { return audioHostActive++; }
