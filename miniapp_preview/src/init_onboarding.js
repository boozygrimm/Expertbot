// miniapp_preview/src/init_onboarding.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { PROFILE_ID, PROFILE_PREFIX, TELEGRAM_PROFILE, applyVisualPreferences, getCursorTrailEnabled, getVividTiles, initVisualPreferences, isAndroidApp, isMobileWebView, profileStorage, setCursorTrailEnabled, setVividTiles, telegramProfileId } from './profile_visuals.js';
import { applyPerfSettings, initPerfSettings } from './perf_settings.js';
import { initAppUpdate, registerAppUpdateContext } from './app_update.js';
import { CLASSES, CLASS_BY_ID, CLASS_TRAITS, ENEMY_FEATS, MORTAL_BY_RACE, RACE_INFO, RAID_REGION, RAID_SKILL_ICONS, RETUNE_DRAFT, applyRaidRegion, applyUpgradeOffer, classEditorInfo, classLevelOf, classRules, classSkillPool, clsRace, defaultClassConfig, equipItem, equipmentTotals, getClassConfig, getSelectedClassId, hasFlaw, hasPerk, initRaidAppearance, isClassUnlocked, isRaceUnlocked, isTraitUnlocked, itemModsText, itemStep, itemUpgradeAllowed, levelUpClass, makeItem, makeUpgradeOffer, normaliseRaidMode, raidEmptyModuleIcon, raidModuleIcon, randomItemUpgrade, readSavedRaidMode, reduceItemModifier, renderCharacterSummary, saveClassConfig, setSelectedClassId, syncRaidModeUi, unlockClass, updateEquipmentStats } from './config_data.js';
import { HISTORY_OPEN, HISTORY_STATUS, NEW_RUN_REQUEST, RUN_HISTORY_KEY, RUN_ID, RUN_SAVE_MODES, RUN_SAVE_STATUS, S, SAVE_CONFLICT, el, getLocalAchievements, historyStatus, openAchievements, openRunRecords, ownsRunSlot, qs, qsa, readRunHistory, readRunSlot, resumeSavedRun, retryRunHistory, runSaveKeyForMode, saveRun, saveStatus, savedRunInfo, savedRunsList } from './state_storage.js';
import { ackBeerChallengeNotices, applyAndroidOtaState, applyBeerRewardFrame, cancelAndroidTelegramLogin, clearFeedbackAttachment, closeCallsignModal, closeFeedbackModal, closeResetProfileModal, closeRunHistory, collectLocalActiveRuns, confirmResetProfile, createPilotCallsignBar, ensureGuestLeaderboardSession, fetchBeerLeaderboard, fetchDailyLeaderboard, fetchLeaderboard, flushActiveRunOnExit, flushCloudQueue, getCurrentPilotName, getLeaderboardPeriod, hasCloudAuth, hasTelegramCloudAuth, ingestBeerServerExtras, isCallsignModalOpen, isFeedbackModalOpen, isResetProfileModalOpen, logoutAndroidTelegram, openBeerChallengesTab, openCallsignModal, openFeedbackModal, openResetProfileModal, openRunHistory, pollAndroidLoginOnce, readBeerLocalState, readCloudQueue, refreshAndroidAccountUi, refreshCloudOnForeground, renderGarageBeerNotice, renderRunHistory, resolveCloudApiUrl, scheduleCloudInitialSync, scheduleCloudProfileSync, setAndroidCloudHelpOpen, setFeedbackAttachmentFile, setFeedbackCategory, setLeaderboardPeriod, startAndroidTelegramLogin, startBeerChallengeFromEntry, submitBeerChallengeResult, submitCallsignChange, submitDailyRunToCloud, submitInAppFeedback, syncCloudProfileNow, syncFeedbackPlaceholders, toggleBeerFrameEnabled } from './cloud_api.js';
import { BOARD_FX, TROPHY_IMAGE, baseDamage, canChainSelect, chainAllows, chainPreview, chainTypeForCell, clearChain, createNewTile, createTile, effectiveChain, emitCursorTrailTileBurst, endCursorTrail, finishOrbAnimations, hasLegalChain, initIdleCoolDown, interiorCells, isAdjacentArrow, isPhylacteryCell, makeSkull, orbReducedMotion, placeNewTiles, pushCursorTrailPoint, renderBoard, renderChainTip, resolveCursorTrailStyle, resumeAndroidMotion, runScore, specialSpawnCount, swordDamage, tryExtendChain } from './board_combat.js';
import { activateSkill, addResource, bonusPct, canActivateSkill, closeRetune, collectIndices, damageSkull, flash, hint, hitSkullAt, initRetune, installSkillOption, isSkillUnlocked, newGame, prepareSkillOption, refillRandomSkill, renderHUD, skillDuration, specialRewardTypes } from './skills_flow.js';
import { applyChainEffects, getMusicTheme, hasNewYearMusicTrack, hasWinterMusicTrack, initHaptics, initMaterialAudio, setMusicTheme, updateIntroMusicToggle } from './media_haptics.js';
import { damageHero, endEnemyTurn, enemyPhase, pretzelCrossings, pretzelPoints, processEnemyAttack, resolveChain } from './turn_resolution.js';
import { TELEGRAM_APP, TELEGRAM_EXIT, activeDrag, applySpecialAbilities, cancelNewGame, cancelPointerGesture, cancelTelegramExit, checkGoldBox, checkLevelUp, checkTrophy, checkUpgradeBar, chooseLevelOptions, claimOrnament, claimTrophy, classEditor, classicScrollWord, closeClassEditor, closeModal, computeTrophyOutcome, enemyGetAttack, explodeKamikazeCell, handleAndroidBack, initFinishedRunNavigation, initInput, initTelegramPreview, isReadOnlyModal, isStatsInfoOpen, makeShopOffers, openClassEditor, openModal, pickerOpen, purchaseShopItem, refreshStatsInfoModal, renderClassPicker, renderEquipChoices, renderLevelChoices, renderUpgradeChoices, requestNewGame, requestTelegramClose, resumeFromClassPicker, resumeRewards, showClassPicker, showSkullModal, syncTelegramChrome, telegramLayer, trophyEligible, unstableTeleport } from './modals_garage.js';
import { SUPPORTED_LANGS, getLang, initI18n, localizedUpdateHtml, setLanguage, tData, tx } from './i18n.js';
import { getStoryStateSnapshot, initStoryLore, openStoryIntro, openStoryJournal, refreshStoryUiForLanguage, renderGarageComms, scheduleStoryIntro, showCapsuleReveal, suppressAutoStoryIntro } from './story_lore.js';
import { applyCachedAdventPacks, ensureAdventMonth, ensureAdventWardrobePacks, loadAdventMonth } from './advent_packs.js';
import { COSMETIC_TRAILS, applyCosmeticsToDom, claimAdventDay, chooseAdventSouvenir, closeAdventModal, enforceSeasonalMusicWindow, equipCosmetic, getActiveCosmeticsState, getAdventDayAccess, getAdventDayConfig, getAdventDays, getAdventMonth, getAdventMonthFor, getAdventMonthState, getAdventMonths, getAdventStarInfo, getDailyContract, getEquippedRibbonPalette, getEquippedTrailConfig, initAdventCosmetics, isAdventStarDay, openAdventModal, readAdventState, readCosmeticsState, readSurfaceFrames, refreshAdventUiForLanguage, registerAdventHooks, setAdventActiveMonth, setSurfaceFrame, syncAdventWinterMusicButton, mergeCloudCosmeticsAndAdvent, syncGarageSnow, unlockCosmeticId, updateAdventGarageBadge } from './advent_cosmetics.js';
import { getAdventTransition, isAdventCosmeticAvailable } from './advent_seasons.js';
import { FESTIVE_GEAR_QUOTES, FORTUNE_QUOTES, HANGAR_GARLAND_ZONES, SEASONAL_WEEK_DAYS, TREE_MILESTONES, TREE_ORNAMENTS, applyFestiveGearToDom, areFortunesAvailable, claimSeasonalDayQuest, claimTreeMilestone, chooseTreeSouvenir, closeSeasonalModal, completeAskDedArtifactDialog, crackFortuneCookie, getFestiveGearQuote, getGarlandZoneStatus, getMissingFestiveGear, getUnlockedSeasonalClassIds, hasMechCardGarland, hasPilotSantaHat, initSeasonalEvent, isSeasonalModalOpen, onSeasonalChainResolved, onSeasonalGarageEntered, onSeasonalSpecialKill, openAskDedArtifactModal, openSeasonalTreeModal, readSeasonalState, refreshSeasonalUiForLanguage, registerSeasonalHooks, rollSeasonalBoardOrnamentDrop, setKeepTreeInGarage, setShowFestiveGear, syncSeasonalMusicUi, toggleFavoriteFortune, toggleNewYearMusicTheme } from './seasonal_event.js';
import { initDevTools, rerenderDevTools } from './dev_tools.js';
import { VALENTINE_TRAIL_REWARDS, isValentineTrailArchived, initValentineEvent, registerValentineHooks, isValentineEventWindow, rollValentineBoardDrop, collectValentineBoardLoot, completeValentineVoluntarily, refreshValentineUi, valentineTrailSouvenirArchive, isValentineSouvenirPending, openValentineSouvenirModal } from './valentine_event.js';
import { SPRING_TRAIL_REWARDS, initSpringEvent, isSpringEventWindow, isSpringTrailArchived, registerSpringHooks, rollSpringBoardDrop, collectSpringBoardLoot, completeSpringVoluntarily, springTrailSouvenirArchive, isSpringSouvenirPending, openSpringSouvenirModal } from './spring_event.js';
import { refreshHangarPicnicLanguage, HANGAR_PICNIC_TRAIL_REWARDS, initHangarPicnic as initHangarPicnicEvent, isHangarPicnicEventWindow, isHangarPicnicTrailArchived, registerHangarPicnicHooks, rollHangarPicnicBoardDrop, collectHangarPicnicBoardLoot, completeHangarPicnic, hangarPicnicTrailSouvenirArchive, isHangarPicnicSouvenirPending, openHangarPicnicSouvenirModal } from './hangar_picnic_event.js';
// --- direct board settings (transient UI, NOT a pause/checkpoint) ----------
export let GAME_SETTINGS = null, SETTINGS_OUTSIDE = null;
export function positionGameSettings() {
  if (!GAME_SETTINGS) return;
  const wrap = el('game-settings'), card = qs('.game-settings-card');
  const bounds = wrap.getBoundingClientRect(), anchor = el('settings-btn').getBoundingClientRect();
  const size = card.getBoundingClientRect(), style = window.getComputedStyle(wrap);
  const pad = side => parseFloat(style['padding' + side]) || 12;
  const left = Math.max(pad('Left'), Math.min(anchor.left - bounds.left + anchor.width / 2 - size.width / 2, bounds.width - pad('Right') - size.width));
  const top = Math.max(pad('Top'), Math.min(anchor.bottom - bounds.top + 8, bounds.height - pad('Bottom') - size.height));
  card.style.left = left + 'px'; card.style.top = top + 'px';
}
export function renderCombatCheatsheet() {
  const box = el('combat-cheatsheet');
  if (!box || !S) return;
  const esc = str => String(str || '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const sections = [];

  // 1. Current mode card
  if (S.mode === 'pretzel') {
    const best = S.pretzelStats?.maxCross || 0;
    const bestText = best ? tx(' · макс. {best}✕', 'csPretzelBest', { best }) : '';
    sections.push(
      `<div class="cs-block cs-mode">`
      + `<div class="cs-title"><span>${esc(tx('🥨 Крендель', 'csPretzelTitle'))}</span><b>${esc(tx('{score} оч.{best}', 'csPretzelMeta', { score: runScore(), best: bestText }))}</b></div>`
      + `<svg class="cs-pretzel-svg" viewBox="0 0 180 74" aria-hidden="true">`
      + `<rect x="4" y="3" width="172" height="68" rx="9" fill="#061717" stroke="#d4bc7c44"/>`
      + `<line x1="30" y1="18" x2="86" y2="56" stroke="#7fe3c8" stroke-width="2.6" stroke-linecap="round"/>`
      + `<line x1="86" y1="56" x2="86" y2="18" stroke="#7fe3c8" stroke-width="2.2" stroke-dasharray="3.5 2.5" stroke-linecap="round"/>`
      + `<line x1="86" y1="18" x2="30" y2="56" stroke="#f5d57e" stroke-width="2.6" stroke-linecap="round"/>`
      + `<circle cx="58" cy="37" r="9" fill="#f5d57e33" stroke="#ffe18c" stroke-width="1.2"/>`
      + `<path d="m54.5 33.5 7 7m0-7-7 7" stroke="#fff3c4" stroke-width="1.8" stroke-linecap="round"/>`
      + `<circle cx="30" cy="18" r="8" fill="#173b35" stroke="#d4bc7c"/><text x="30" y="21" text-anchor="middle" fill="#fff2c9" font-size="9" font-weight="700">1</text>`
      + `<circle cx="86" cy="56" r="8" fill="#173b35" stroke="#d4bc7c"/><text x="86" y="59" text-anchor="middle" fill="#fff2c9" font-size="9" font-weight="700">2</text>`
      + `<circle cx="86" cy="18" r="8" fill="#173b35" stroke="#d4bc7c"/><text x="86" y="21" text-anchor="middle" fill="#fff2c9" font-size="9" font-weight="700">3</text>`
      + `<circle cx="30" cy="56" r="8" fill="#173b35" stroke="#f5d57e"/><text x="30" y="59" text-anchor="middle" fill="#fff2c9" font-size="9" font-weight="700">4</text>`
      + `<text x="104" y="28" fill="#ffe18c" font-size="9" font-weight="700">1 → 2 → 3 → 4</text>`
      + `<text x="104" y="42" fill="#d7e4d8" font-size="8.2">${esc(tx('Перекрести ✕', 'csPretzelSvg1'))}</text>`
      + `<text x="104" y="53" fill="#d7e4d8" font-size="8.2">${esc(tx('по диагонали', 'csPretzelSvg2'))}</text>`
      + `</svg>`
      + `<p class="cs-line">${tx('<b>Очки за ✕ в 1 цепи:</b> 1–4 (×1) · 5–9 (×2) · 10–14 (×3) · 15+ (<b>+100!</b>). HP всегда 100.', 'csPretzelLine')}</p>`
      + `</div>`
    );
  } else if (S.mode === 'sprint') {
    const left = Math.max(0, 100 - (S.turn || 0));
    sections.push(
      `<div class="cs-block cs-mode">`
      + `<div class="cs-title"><span>${esc(tx('⚡ Спринт', 'csSprintTitle'))}</span><b>${esc(tx('Ход {turn}/100 (ост. {left})', 'csSprintMeta', { turn: S.turn, left }))}</b></div>`
      + `<p class="cs-line">${tx('Переживи 100-й ход — <b>победа и ×2 к очкам</b>! Ресурсы ×2, навыки сразу 5 ур., враги крепнут быстрее.', 'csSprintLine')}</p>`
      + `</div>`
    );
  } else {
    const diffNames = tData(['Лёгкий', 'Нормальный', 'Сложный', 'Кошмар'], 'diffNames');
    const diffName = diffNames[S.difficulty || 0];
    sections.push(
      `<div class="cs-block cs-mode">`
      + `<div class="cs-title"><span>${esc(tx('⚔ Не оглядываясь', 'csClassicTitle'))}</span><b>${esc(tx('{diff} · ход {turn}', 'csClassicMeta', { diff: diffName, turn: S.turn }))}</b></div>`
      + `<ul class="cs-list">`
      + tx(
        '<li><b>Бой:</b> соединяй мечи и врагов (3+) в одной цепи.</li>'
        + '<li><b>Ресурсы:</b> 🛡 чинит броню (при полной — +UP), 🪙 100 = магазин.</li>'
        + '<li><b>Трофей:</b> тап по золотому трофею без хода врагов.</li>',
        'csClassicRules',
      )
      + `</ul></div>`
    );
  }

  // 2. Current mech & pilot
  const cls = CLASS_BY_ID[S.classId] || CLASSES[0];
  const race = clsRace();
  const pilot = RACE_INFO[race] || RACE_INFO.Human;
  const perks = (S.classConfig?.perks || []).filter(Boolean).map(p => CLASS_TRAITS.perks[p]?.name).filter(Boolean);
  const flaws = (S.classConfig?.flaws || []).filter(Boolean).map(f => CLASS_TRAITS.flaws[f]?.name).filter(Boolean);
  const traitLine = (perks.length || flaws.length)
    ? `<p class="cs-line cs-muted">${perks.length ? `<b>+</b> ${esc(perks.join(', '))}` : ''}${perks.length && flaws.length ? ' · ' : ''}${flaws.length ? `<b>−</b> ${esc(flaws.join(', '))}` : ''}</p>`
    : '';
  sections.push(
    `<div class="cs-block">`
    + `<div class="cs-title"><span>🤖 ${esc(cls.name)}</span><b>${esc(tx('Пилот: {pilot}', 'csMechPilot', { pilot: pilot.name }))}</b></div>`
    + traitLine
    + `<p class="cs-line">${esc(pilot.desc)}</p>`
    + `</div>`
  );

  // 3. Live special enemies / phylactery on the board right now
  const hasPhylactery = S.board.some(c => c && isPhylacteryCell(c));
  const specialsMap = new Map();
  for (const c of S.board) {
    if (c && c.type === 'skull' && !isPhylacteryCell(c) && c.skull && (c.skull.special || c.skull.boss) && c.skull.hp > 0) {
      const t = c.skull.type;
      if (ENEMY_FEATS[t] && !specialsMap.has(t)) specialsMap.set(t, c.skull.boss);
    }
  }
  if (hasPhylactery || specialsMap.size > 0) {
    const items = [];
    if (hasPhylactery) {
      items.push(`<li class="cs-alert">${tx('<b>⚱ Филактерий Лича:</b> собери цепью из 3+ монет в этот ход, иначе Лич воскреснет!', 'csPhylacteryAlert')}</li>`);
    }
    for (const [type, isBoss] of [...specialsMap.entries()].slice(0, 4)) {
      const info = ENEMY_FEATS[type];
      const isNem = !isBoss && race !== 'Human' && MORTAL_BY_RACE[race] === type;
      const nemTag = isNem ? ` (${tx('смертный враг', 'csNemesisTag')})` : '';
      items.push(`<li${isNem ? ' class="cs-alert"' : ''}><b>${isBoss ? '👑 ' : isNem ? '☠ ' : '★ '}${esc(info.name)}${esc(nemTag)}:</b> ${esc(info.feats[0])}</li>`);
    }
    sections.push(
      `<div class="cs-block cs-enemies">`
      + `<div class="cs-title"><span>${esc(tx('👁 Сейчас на поле', 'csOnBoardTitle'))}</span><b>${specialsMap.size + (hasPhylactery ? 1 : 0)}</b></div>`
      + `<ul class="cs-list">${items.join('')}</ul>`
      + `</div>`
    );
  } else if (S.mode !== 'classic') {
    sections.push(
      `<div class="cs-block">`
      + `<p class="cs-line">${tx('<b>Памятка:</b> ⚔ мечи + враги (3+) · 🛡 броня/UP · 🪙 100 = магазин · 🏆 тап по трофею без хода врагов.', 'csFooterNote')}</p>`
      + `</div>`
    );
  }

  box.innerHTML = sections.join('');
}
export function openGameSettings() {
  if (GAME_SETTINGS || !S || S.over || activeDrag || pickerOpen || UPDATES_OPEN || HISTORY_OPEN || S.pendingModal
    || ['menu-modal', 'help-modal', 'beginner-guide', 'restart-modal', 'exit-modal'].some(telegramLayer)) return false;
  const wrap = el('game-settings'); if (!wrap) return false;
  renderCombatCheatsheet();
  GAME_SETTINGS = { background: [] }; SETTINGS_OUTSIDE = null;
  wrap.hidden = false; wrap.classList.add('show'); el('settings-btn').setAttribute('aria-expanded', 'true');
  // Retain the underlying chain/A1 draft. Inert plus capture guards block
  // queued input too; no S writes, saveRun, gesture cancellation or timers.
  for (const node of document.body.children) if (node !== wrap && node.tagName !== 'SCRIPT') {
    GAME_SETTINGS.background.push({ node, inert: node.hasAttribute('inert'), aria: node.getAttribute('aria-hidden') });
    node.setAttribute('inert', ''); node.setAttribute('aria-hidden', 'true');
  }
  positionGameSettings(); (el('cheatsheet-guide-btn') || qs('#game-visual input'))?.focus({ preventScroll: true });
  syncTelegramChrome(); return true;
}
export function closeGameSettings(focus = true) {
  if (!GAME_SETTINGS) return;
  const session = GAME_SETTINGS; GAME_SETTINGS = SETTINGS_OUTSIDE = null;
  const wrap = el('game-settings'); wrap.classList.remove('show'); wrap.hidden = true;
  el('settings-btn').setAttribute('aria-expanded', 'false');
  for (const { node, inert, aria } of session.background) {
    if (!inert) node.removeAttribute('inert');
    if (aria === null) node.removeAttribute('aria-hidden'); else node.setAttribute('aria-hidden', aria);
  }
  if (focus) el('settings-btn')?.focus({ preventScroll: true });
  syncTelegramChrome();
}
export function initGameSettings() {
  const button = el('settings-btn'), close = el('settings-close'), wrap = el('game-settings'), card = qs('.game-settings-card');
  if (!button || !close || !wrap || !card) return;
  bindReadOnlyDismiss(button, openGameSettings, () => RUN_ID);
  bindReadOnlyDismiss(close, closeGameSettings, () => GAME_SETTINGS);
  el('cheatsheet-guide-btn')?.addEventListener('click', () => {
    closeGameSettings(false);
    openBeginnerGuide({ scene: 0, autoFirstRun: false });
  });
  // Dismiss on CLICK, not pointerdown: keep the shield through pointerup
  // and the synthesized click. That same tap must never touch the board,
  // cast/confirm A1 or press another header control after closing the panel.
  for (const kind of ['pointerdown', 'pointerup', 'click', 'dblclick', 'contextmenu']) document.addEventListener(kind, event => {
    if (!GAME_SETTINGS || card.contains(event.target)) return;
    if (kind === 'pointerdown' && event.isPrimary !== false && !(event.button > 0)) SETTINGS_OUTSIDE = GAME_SETTINGS;
    const dismiss = kind === 'click' && (event.detail === 0 || SETTINGS_OUTSIDE === GAME_SETTINGS);
    event.preventDefault(); event.stopImmediatePropagation();
    if (dismiss) closeGameSettings();
  }, true);
  document.addEventListener('pointercancel', () => { SETTINGS_OUTSIDE = null; }, true);
  document.addEventListener('keydown', event => {
    if (!GAME_SETTINGS) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closeGameSettings(); return; }
    if (event.key !== 'Tab') return;
    const controls = [...wrap.querySelectorAll('button:not(:disabled), input:not(:disabled), summary')].filter(node => !node.closest('details:not([open])') || node.tagName === 'SUMMARY');
    const first = controls[0], last = controls[controls.length - 1];
    if (!wrap.contains(document.activeElement) || event.shiftKey && document.activeElement === first || !event.shiftKey && document.activeElement === last) {
      event.preventDefault(); (event.shiftKey ? last : first)?.focus();
    }
    event.stopImmediatePropagation(); // A1 has its OWN underlying Tab ring.
  }, true);
  document.addEventListener('focusin', event => {
    if (GAME_SETTINGS && !wrap.contains(event.target)) { event.stopImmediatePropagation(); (el('cheatsheet-guide-btn') || el('settings-close'))?.focus({ preventScroll: true }); }
  }, true);
  // Prevent background scroll without changing shell sizing/scrollbar width.
  for (const kind of ['wheel', 'touchmove']) wrap.addEventListener(kind, event => {
    if (!card.contains(event.target)) event.preventDefault();
  }, { passive: false });
  window.addEventListener?.('resize', positionGameSettings);
  document.addEventListener('scroll', positionGameSettings, true);
  if (typeof window.ResizeObserver === 'function') {
    const observer = new window.ResizeObserver(positionGameSettings); observer.observe(wrap); observer.observe(card);
  }
}

// --- first-entry release notes (local UI metadata, NOT a run checkpoint) ---
// The builder fingerprints all game inputs. Compare the CONTENT meta, never
// the ?build cache hint. Curated release/history copy lives in the template;
// each entry carries a monotonic data-release id so only unread notes appear
// above the fold while already-read notes stay collapsed in history.
export const UPDATES_KEY = 'raid:updatesSeenBuild';
export const UPDATES_RELEASE_KEY = 'raid:updatesSeenRelease';
export const UPDATES_BUILD = document.querySelector('meta[name="raid-build"]')?.getAttribute('content') || '';
export let UPDATES_READY = false, UPDATES_OPEN = false, UPDATES_SESSION = null;
export let UPDATES_CATALOG = [], UPDATES_LATEST_RELEASE = 0;
export const UPDATES_SHOWN = new Set();

// Small, related polish passes get one readable summary. The individual release
// IDs and their full notes remain inside the group: a group is used only when
// ALL of its releases are on the same side of the player's read/unread marker.
const UPDATE_GROUPS = [
  {
    id: 'labels', releases: [122, 121],
    title: 'Подписи вернулись с разведки!', titleKey: 'updatesGroupLabelsTitle',
    text: 'В топе бота мехов называют как в игре, а «Облик» показывает названия и источники наград; когда данные месяца недоступны, он не гадает. Очки от новой вывески, увы, не растут.', textKey: 'updatesGroupLabelsText',
  },
  {
    id: 'outfits', releases: [118, 116, 113],
    title: 'В ателье тесновато!', titleKey: 'updatesGroupOutfitsTitle',
    text: 'Круглый щит переодели в сталь и бирюзу на поле, панели и в магазине, стрелу нарисовали заново и оставили неподвижной, а пилотам примерили праздничные шапки, которые можно скрыть. К защите и атаке новая мода бонусов не пришила.', textKey: 'updatesGroupOutfitsText',
  },
  {
    id: 'frames', releases: [111, 110, 109],
    title: 'Рамки прошли строевую!', titleKey: 'updatesGroupFramesTitle',
    text: 'Сначала они стали видимыми и рисованными, затем съехали с игровых клеток. Награду вызовов можно носить вместе с рамками Облика; в следующих выпусках она превратилась в арку. Клетки рады: больше никто не стоит у них на ногах.', textKey: 'updatesGroupFramesText',
  },
  {
    id: 'garage', releases: [107, 85, 56, 55],
    title: 'Гараж разрулил парковку!', titleKey: 'updatesGroupGarageTitle',
    text: 'Карточки «Продолжить» обзавелись мехом, режимом и локацией, Облик получил кнопку, а Настройки и «Что нового» перебрались наверх. Уведомление на Android тоже стало компактнее: шлагбаум не понадобился.', textKey: 'updatesGroupGarageText',
  },
  {
    id: 'details', releases: [106, 104],
    title: 'Досье без недомолвок!', titleKey: 'updatesGroupDetailsTitle',
    text: 'Тап по пилоту, пассиву или изъяну открывает общее окно с полными боевыми описаниями. Многоточие отправлено в отпуск; Деду, впрочем, слова всё равно не закончились.', textKey: 'updatesGroupDetailsText',
  },
  {
    id: 'medals', releases: [94, 93],
    title: 'Медали поделили поровну!', titleKey: 'updatesGroupMedalsTitle',
    text: 'Пять вкладок «Рекордов» получили общий металлический стиль и более просторные подписи, чтобы «Достижения» не прятались за троеточием даже на узком экране. Дополнительных очков за полировку не выдают.', textKey: 'updatesGroupMedalsText',
  },
  {
    id: 'motion', releases: [79, 78, 77, 76, 46, 45, 44, 43, 42],
    title: 'Плитки подружились с гравитацией!', titleKey: 'updatesGroupMotionTitle',
    text: 'Цепочки стали хлопать по порядку, плитки — плавнее падать, а окна наград — ждать своей очереди. Попутно убрали лишние фильтры и заминки; обещать 60 кадров на любом телефоне даже механики постеснялись.', textKey: 'updatesGroupMotionText',
  },
  {
    id: 'polish', releases: [49, 41, 40, 39, 38, 37, 27, 26, 13, 12],
    title: 'Тряпка для полировки вышла на пенсию!', titleKey: 'updatesGroupPolishTitle',
    text: 'Меч, мех и щит аккуратно расставили на панели, значки сделали понятнее, а оружию, плиткам, монетам и трофею добавили блеска. Локация появилась на карточке «Продолжить». К урону глянец не прибавляется.', textKey: 'updatesGroupPolishText',
  },
  {
    id: 'sound', releases: [35, 34, 31, 25, 24, 22],
    title: 'Оркестр плиток сыгрался!', titleKey: 'updatesGroupSoundTitle',
    text: 'У мечей, зелий, щитов и монет появились отдельные звуки выбора и действия; умения сбора ресурсов тоже зазвучали, а длинный звон монет подстригли. Музыка Гаража и боя выключается отдельно. Крышки от кастрюль в оркестр не взяли.', textKey: 'updatesGroupSoundText',
  },
];
const UPDATE_GROUP_BY_RELEASE = new Map(UPDATE_GROUPS.flatMap(group => group.releases.map(release => [release, group])));
const UPDATE_GROUP_BY_ID = new Map(UPDATE_GROUPS.map(group => [group.id, group]));

export function collectUpdatesCatalog() {
  const wrap = el('updates-modal');
  if (!wrap) return [];
  const items = [];
  for (const node of wrap.querySelectorAll('li[data-release]')) {
    const release = Number(node.getAttribute('data-release'));
    if (!Number.isInteger(release) || release <= 0) continue;
    const bucket = node.closest('ol') ? 'legacy' : 'recent';
    items.push({ release, bucket, template: node.cloneNode(true) });
  }
  items.sort((a, b) => b.release - a.release);
  return items;
}
export function parseSeenRelease(raw) {
  return typeof raw === 'string' && /^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : null;
}
export function readUpdateProgress() {
  let seenBuild = null, seenRelease = null;
  try {
    seenBuild = profileStorage.getItem(UPDATES_KEY);
    seenRelease = parseSeenRelease(profileStorage.getItem(UPDATES_RELEASE_KEY));
    return { readFailed: false, seenBuild, seenRelease };
  } catch (ignored) {
    return { readFailed: true, seenBuild: null, seenRelease: null };
  }
}
export function partitionUpdates(seenBuild, seenRelease) {
  if (!UPDATES_CATALOG.length) return { unread: [], read: [] };
  if (seenRelease !== null) {
    return {
      unread: UPDATES_CATALOG.filter(item => item.release > seenRelease),
      read: UPDATES_CATALOG.filter(item => item.release <= seenRelease),
    };
  }
  if (seenBuild === UPDATES_BUILD) return { unread: [], read: UPDATES_CATALOG.slice() };
  return { unread: UPDATES_CATALOG.slice(0, 1), read: UPDATES_CATALOG.slice(1) };
}
function setUpdateDescription(unreadCount) {
  const desc = el('updates-description');
  if (!desc) return;
  if (unreadCount === 0) desc.textContent = tx('Все обновления прочитаны. Полный список изменений — в истории ниже.', 'updatesAllRead');
  else if (unreadCount === 1) desc.textContent = tx('Непрочитанное обновление. Предыдущие выпуски — в истории ниже.', 'updatesOneUnread');
  else desc.textContent = tx('Непрочитанные обновления ({n}). Предыдущие выпуски — в истории ниже.', 'updatesManyUnread', { n: unreadCount });
}
function translateUpdateGroup(group, copy, summary) {
  copy.querySelector('b').textContent = tx(group.title, group.titleKey);
  copy.querySelector('span').textContent = tx(group.text, group.textKey);
  summary.textContent = tx('Подробности выпусков ({n})', 'updatesGroupDetails', { n: group.releases.length });
}
function appendUpdateItems(list, items) {
  const byRelease = new Map(items.map(item => [item.release, item]));
  const renderedGroups = new Set();
  const cloneUpdateItem = item => {
    const li = item.template.cloneNode(true);
    li.innerHTML = localizedUpdateHtml(item.release, li.innerHTML);
    return li;
  };
  for (const item of items) {
    const group = UPDATE_GROUP_BY_RELEASE.get(item.release);
    // A partial group would mix already-read and unread changes. Leave those
    // notes separate until the whole group belongs to this list.
    if (!group || !group.releases.every(release => byRelease.has(release))) {
      list.appendChild(cloneUpdateItem(item));
      continue;
    }
    if (renderedGroups.has(group.id)) continue;
    renderedGroups.add(group.id);
    const wrapper = document.createElement('li');
    wrapper.className = 'updates-group';
    const copy = document.createElement('p');
    copy.className = 'updates-group-copy';
    copy.append(document.createElement('b'), document.createTextNode(' '), document.createElement('span'));
    const details = document.createElement('details');
    details.className = 'updates-group-details';
    details.dataset.updateGroup = group.id;
    const summary = document.createElement('summary');
    translateUpdateGroup(group, copy, summary);
    const originals = document.createElement('ul');
    for (const release of group.releases) originals.appendChild(cloneUpdateItem(byRelease.get(release)));
    details.append(summary, originals);
    wrapper.append(copy, details);
    list.appendChild(wrapper);
  }
}

export function renderUpdateNotice(seenBuild, seenRelease) {
  const current = el('updates-current');
  const history = el('updates-history');
  if (!current || !history || !UPDATES_CATALOG.length) return;
  const recentList = history.querySelector('.updates-archive-previous');
  const legacyList = history.querySelector('ol');
  const { unread, read } = partitionUpdates(seenBuild, seenRelease);
  current.innerHTML = '';
  appendUpdateItems(current, unread);
  current.hidden = unread.length === 0;
  if (recentList) {
    recentList.innerHTML = '';
    appendUpdateItems(recentList, read.filter(item => item.bucket === 'recent'));
    recentList.hidden = recentList.children.length === 0;
  }
  if (legacyList) {
    legacyList.innerHTML = '';
    appendUpdateItems(legacyList, read.filter(item => item.bucket === 'legacy'));
    legacyList.hidden = legacyList.children.length === 0;
  }
  setUpdateDescription(unread.length);
  history.open = unread.length === 0;
}
function translateOpenUpdateNotice() {
  // Translate in place: rebuilding the lists would discard keyboard focus,
  // expanded <details>, and the browser's scroll anchor in a long history.
  for (const details of el('updates-modal').querySelectorAll('.updates-group-details')) {
    const group = UPDATE_GROUP_BY_ID.get(details.dataset.updateGroup);
    if (group) translateUpdateGroup(group, details.previousElementSibling, details.querySelector('summary'));
  }
  setUpdateDescription(el('updates-current').querySelectorAll('li[data-release]').length);
}
export function updateNoticeStatus(text) {
  for (const id of ['picker-updates-status', 'menu-updates-status']) {
    const node = el(id); if (node) { node.textContent = text; node.hidden = !text; }
  }
}
export function openUpdateNotice(automatic = false, readFailed = false, opener = null, progress = null) {
  const wrap = el('updates-modal');
  if (!wrap || !/^[a-f0-9]{12}$/.test(UPDATES_BUILD) || UPDATES_OPEN) return false;
  // Startup never restores/starts a run. A manual reader may cover only an
  // idle view, not a chain/mandatory reward or its asynchronous continuation.
  if (automatic && S) return false;
  if (S && (RETUNE_DRAFT || S.resolving || S.pendingModal || S.selected.length)) {
    flash(tx('Сначала заверши цепочку и выбор наград', 'finishChainFirst')); return false;
  }
  closeGameSettings(false);
  const state = progress || (PROFILE_PREFIX === null ? { readFailed: false, seenBuild: null, seenRelease: null } : readUpdateProgress());
  const failed = readFailed || state.readFailed;
  renderUpdateNotice(state.seenBuild, state.seenRelease);
  UPDATES_SESSION = { prefix: PROFILE_PREFIX, focus: opener || document.activeElement, background: [], seenRelease: state.seenRelease };
  UPDATES_OPEN = true; UPDATES_SHOWN.add(`${PROFILE_PREFIX}:${UPDATES_BUILD}`);
  el('updates-build').textContent = tx('Сборка {build}', 'updatesBuild', { build: UPDATES_BUILD });
  el('updates-storage-note').hidden = !(failed || PROFILE_PREFIX === null);
  wrap.hidden = false; wrap.classList.add('show');
  el('updates-body').scrollTop = 0; el('updates-title').focus();
  // Preserve, rather than replace, every underlying view/focus/ARIA state.
  // No S.pendingModal, saveRun, resumeRewards, timers or RNG in this reader.
  for (const node of document.body.children) if (node !== wrap && node.tagName !== 'SCRIPT') {
    UPDATES_SESSION.background.push({ node, inert: node.hasAttribute('inert'), aria: node.getAttribute('aria-hidden') });
    node.setAttribute('inert', ''); node.setAttribute('aria-hidden', 'true');
  }
  syncTelegramChrome(); return true;
}
export function maybeShowUpdateNotice() {
  // The asynchronous SDK must identify its OWN local profile first. Never
  // read an anonymous/browser acknowledgement on behalf of a Telegram ID.
  if (!UPDATES_READY || UPDATES_OPEN || S || PROFILE_PREFIX === null
    || TELEGRAM_PROFILE && telegramProfileId() !== PROFILE_ID
    || UPDATES_SHOWN.has(`${PROFILE_PREFIX}:${UPDATES_BUILD}`)) return;
  const progress = readUpdateProgress();
  if (!progress.readFailed && partitionUpdates(progress.seenBuild, progress.seenRelease).unread.length === 0) return;
  openUpdateNotice(true, progress.readFailed, null, progress);
}
export function closeUpdateNotice() {
  if (!UPDATES_OPEN) return;
  const session = UPDATES_SESSION;
  try {
    if (session.prefix === null || session.prefix !== PROFILE_PREFIX) throw new Error('Release notice profile unavailable');
    profileStorage.setItem(UPDATES_KEY, UPDATES_BUILD);
    // An older release may have been withdrawn. Never lower the stored marker
    // when someone who already saw it opens the remaining history.
    const seenRelease = Math.max(UPDATES_LATEST_RELEASE, session.seenRelease || 0);
    if (seenRelease > 0) profileStorage.setItem(UPDATES_RELEASE_KEY, String(seenRelease));
    updateNoticeStatus('');
  } catch (ignored) {
    updateNoticeStatus(tx('Не удалось запомнить прочтение. При следующем входе окно может появиться снова. Сохранение рейда это окно не меняет.', 'updatesSaveFail'));
  }
  UPDATES_OPEN = false; UPDATES_SESSION = null;
  const wrap = el('updates-modal'); wrap.classList.remove('show'); wrap.hidden = true;
  for (const { node, inert, aria } of session.background) {
    if (!inert) node.removeAttribute('inert');
    if (aria === null) node.removeAttribute('aria-hidden'); else node.setAttribute('aria-hidden', aria);
  }
  const previous = session.focus;
  if (previous?.isConnected && previous !== document.body && !previous.closest('[inert]')) previous.focus();
  else (pickerOpen ? el('picker-updates') : el('menu-updates') || el('menu-btn'))?.focus();
  syncTelegramChrome();
  scheduleStoryIntro();
}
export function bindReadOnlyDismiss(button, dismiss, session = () => button) {
  // Touch synthesizes click AFTER pointerup. If pointerup opened a new
  // portrait/late-SDK notice under the finger, that OLD gesture must not
  // immediately press its new close button. Keyboard/AT click (detail 0)
  // remains valid; a real pointer close must start on this button/session.
  let armed = null;
  button.addEventListener('pointerdown', event => {
    if (event.isPrimary !== false && !(event.button > 0)) armed = session();
  });
  button.addEventListener('pointercancel', () => { armed = null; });
  button.addEventListener('click', event => {
    const ownGesture = armed !== null && armed === session(); armed = null;
    if (event.detail > 0 && !ownGesture) return;
    dismiss();
  });
}
export function initUpdateNotice() {
  UPDATES_CATALOG = collectUpdatesCatalog();
  UPDATES_LATEST_RELEASE = UPDATES_CATALOG[0]?.release || 0;
  for (const id of ['picker-updates', 'menu-updates']) el(id)?.addEventListener('click', event => openUpdateNotice(false, false, event.currentTarget));
  const close = el('updates-close'); if (close) bindReadOnlyDismiss(close, closeUpdateNotice, () => UPDATES_SESSION);
  const updatesBackdrop = el('updates-modal');
  if (updatesBackdrop) {
    let backdropArmed = null;
    updatesBackdrop.addEventListener('pointerdown', event => {
      if (event.target === updatesBackdrop && event.isPrimary !== false && !(event.button > 0)) backdropArmed = UPDATES_SESSION;
      else backdropArmed = null;
    });
    updatesBackdrop.addEventListener('pointercancel', () => { backdropArmed = null; });
    updatesBackdrop.addEventListener('click', event => {
      const own = backdropArmed !== null && backdropArmed === UPDATES_SESSION; backdropArmed = null;
      if (event.target !== updatesBackdrop) return;
      if (event.detail > 0 && !own) return;
      closeUpdateNotice();
    });
  }
  el('updates-modal')?.addEventListener('keydown', event => {
    if (!UPDATES_OPEN) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeUpdateNotice(); }
    if (event.key !== 'Tab') return;
    const controls = [...el('updates-modal').querySelectorAll('button:not(:disabled), [href], [tabindex="0"]')].filter(node => !node.hidden);
    const first = controls[0], last = controls[controls.length - 1], title = el('updates-title');
    if (controls.length && (document.activeElement === title || event.shiftKey && document.activeElement === first || !event.shiftKey && document.activeElement === last)) {
      event.preventDefault(); (event.shiftKey ? last : first).focus();
    }
  });
  // inert handles native focus/pointer input; also reject queued/synthetic
  // background activations without modifying gameplay or a class draft.
  for (const kind of ['click', 'pointerdown']) document.addEventListener(kind, event => {
    if (UPDATES_OPEN && !el('updates-modal').contains(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  document.addEventListener('focusin', event => {
    if (UPDATES_OPEN && !el('updates-modal').contains(event.target)) el('updates-title')?.focus();
  });
  UPDATES_READY = true; maybeShowUpdateNotice();
}

// --- live UI refresh on language switch -----------------------------------
export function refreshUiForLanguage() {
  refreshHangarPicnicLanguage();
  updateIntroMusicToggle();
  applyVisualPreferences();
  applyPerfSettings(); // status line and radios are generated, not snapshotted
  rerenderDevTools(); // the debug panel is built in code too
  applyRaidRegion(RAID_REGION);
  syncRaidModeUi(readSavedRaidMode());
  if (!S) readRunSlot();
  readRunHistory();
  if (pickerOpen) {
    if (classEditor) openClassEditor(classEditor.id);
    else showClassPicker();
  }
  if (S) {
    renderHUD();
    renderBoard();
    renderChainTip();
    if (GAME_SETTINGS) renderCombatCheatsheet();
    if (S.pendingModal) {
      const statsInfoWasOpen = isStatsInfoOpen();
      const mTitle = el('modal-title');
      const mBody = el('modal-body');
      if (S.pendingModal === 'stats' && mBody) {
        if (mTitle) mTitle.textContent = tx('СВОЙСТВА', 'modalStatsTitle');
        const panel = qs('#modal-body .character-summary');
        if (panel) { renderCharacterSummary(panel); applyFestiveGearToDom(); }
        const closeBtn = qs('#modal-body > .btn');
        if (closeBtn) closeBtn.textContent = tx('Закрыть', 'btnClose');
      } else if (S.pendingModal === 'trophy-info' && !GAME_SETTINGS) {
        openModal('trophy-info');
      } else if (S.pendingModal === 'gold' && mBody && Array.isArray(S.menuCandidates)) {
        const summaryWasOpen = !!qs('#modal-body #equipment-summary') && !qs('#modal-body #equipment-summary').hidden;
        if (mTitle) mTitle.textContent = tx('МАГАЗИН', 'modalShopTitle');
        mBody.innerHTML = `<p class="modal-hint">${tx('Выбери 1 из 3 замен. Бонусы старой вещи снимаются, а не складываются с новой.', 'modalShopHint')}</p>`;
        renderEquipChoices(mBody, S.menuCandidates);
        if (summaryWasOpen) qs('#modal-body .reward-toolbar .btn')?.click();
      } else if (S.pendingModal === 'armor' && mBody && Array.isArray(S.menuCandidates)) {
        const summaryWasOpen = !!qs('#modal-body #equipment-summary') && !qs('#modal-body #equipment-summary').hidden;
        if (mTitle) mTitle.textContent = tx('УЛУЧШЕНИЕ', 'modalUpgradeTitle');
        mBody.innerHTML = `<p class="modal-hint">${tx('Добавь бонус к надетой вещи. Остальное не меняется; полное сравнение — «Подробнее».', 'modalUpgradeHint')}</p>`;
        renderUpgradeChoices(mBody, S.menuCandidates);
        if (summaryWasOpen) qs('#modal-body .reward-toolbar .btn')?.click();
      } else if (S.pendingModal === 'level' && mBody && Array.isArray(S.menuCandidates)) {
        if (mTitle) mTitle.textContent = tx('УРОВЕНЬ!', 'modalLevelTitle');
        mBody.innerHTML = `<p class="modal-hint">${tx('Выбери 2 из 4 и подтверди. Повторный тап снимает выбор.', 'modalLevelHint')}</p>`;
        renderLevelChoices(S.menuCandidates, mBody);
      }
      if (statsInfoWasOpen) refreshStatsInfoModal();
    }
  }
  if (HISTORY_OPEN) renderRunHistory();
  if (UPDATES_OPEN) {
    translateOpenUpdateNotice();
    const buildEl = el('updates-build');
    if (buildEl) buildEl.textContent = tx('Сборка {build}', 'updatesBuild', { build: UPDATES_BUILD });
  }
  if (el('beginner-guide')?.classList.contains('show')) {
    renderGuideFrame(GUIDE_SCENE, GUIDE_STEP);
  }
  refreshAndroidAccountUi();
  applyAndroidOtaState();
  syncFeedbackPlaceholders();
  refreshStoryUiForLanguage();
  refreshAdventUiForLanguage();
  refreshSeasonalUiForLanguage();
  refreshValentineUi();
  syncTelegramChrome();
}

export function initFeedbackModal() {
  el('picker-feedback-btn')?.addEventListener('click', () => { openFeedbackModal(); });
  el('menu-feedback')?.addEventListener('click', () => {
    el('menu-modal')?.classList.remove('show');
    openFeedbackModal();
  });
  el('feedback-attach-btn')?.addEventListener('click', () => { el('feedback-file-input')?.click(); });
  el('feedback-file-input')?.addEventListener('change', e => {
    const file = e.target?.files?.[0] || null;
    setFeedbackAttachmentFile(file);
  });
  el('feedback-file-clear')?.addEventListener('click', () => { clearFeedbackAttachment(); });
  el('feedback-close-btn')?.addEventListener('click', () => { closeFeedbackModal(); });
  el('feedback-send-btn')?.addEventListener('click', () => { void submitInAppFeedback(); });
  el('feedback-modal')?.addEventListener('click', e => { if (e.target === el('feedback-modal')) closeFeedbackModal(); });
  document.querySelectorAll('#feedback-cats [data-fb-cat]').forEach(btn => {
    btn.addEventListener('click', () => setFeedbackCategory(btn.dataset.fbCat));
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && isFeedbackModalOpen()) { e.preventDefault(); closeFeedbackModal(); }
  });
  syncFeedbackPlaceholders();
}

export function initProfileModals() {
  el('picker-callsign-btn')?.addEventListener('click', () => { openCallsignModal(); });
  el('callsign-cancel-btn')?.addEventListener('click', () => { closeCallsignModal(); });
  el('callsign-save-btn')?.addEventListener('click', () => { void submitCallsignChange(); });
  el('callsign-modal')?.addEventListener('click', e => { if (e.target === el('callsign-modal')) closeCallsignModal(); });
  el('callsign-input')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); void submitCallsignChange(); }
  });

  el('android-cloud-help-btn')?.addEventListener('click', e => {
    e?.stopPropagation?.();
    const box = el('android-cloud-help');
    setAndroidCloudHelpOpen(box?.hidden !== false);
  });
  el('android-cloud-help-close')?.addEventListener('click', () => { setAndroidCloudHelpOpen(false); });

  el('picker-reset-profile-btn')?.addEventListener('click', () => { openResetProfileModal(); });
  el('reset-profile-cancel-btn')?.addEventListener('click', () => { closeResetProfileModal(); });
  el('reset-profile-confirm-btn')?.addEventListener('click', () => { void confirmResetProfile(); });
  el('reset-profile-modal')?.addEventListener('click', e => { if (e.target === el('reset-profile-modal')) closeResetProfileModal(); });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (isCallsignModalOpen()) { e.preventDefault(); closeCallsignModal(); }
    else if (isResetProfileModalOpen()) { e.preventDefault(); closeResetProfileModal(); }
  });
}

export function initAndroidBridge() {
  if (!isAndroidApp()) return;
  document.documentElement?.classList.add('android-app', 'mobile-webview');
  el('android-login-btn')?.addEventListener('click', () => { void startAndroidTelegramLogin(); });
  el('android-login-cancel-btn')?.addEventListener('click', () => { cancelAndroidTelegramLogin(); });
  el('android-logout-btn')?.addEventListener('click', () => { void logoutAndroidTelegram(); });
  // The banner now opens the app-update dialog (app_update.js); it is wired
  // for every platform, not only Android, so a browser can update too.
  window.__RAID_ANDROID_BACK__ = handleAndroidBack;
  window.__RAID_ANDROID_OTA_READY__ = raw => { applyAndroidOtaState(raw); };
  window.__RAID_ANDROID_APP_RESUMED__ = () => {
    resumeAndroidMotion();
    void pollAndroidLoginOnce();
    refreshCloudOnForeground();
  };
  refreshAndroidAccountUi();
  applyAndroidOtaState();
  syncTelegramChrome();
  if (hasTelegramCloudAuth()) scheduleCloudInitialSync();
}

// --- init -----------------------------------------------------------------
export function init() {
  if (isMobileWebView()) document.documentElement?.classList.add('mobile-webview');
  initI18n(refreshUiForLanguage);
  initRaidAppearance();
  initVisualPreferences();
  initPerfSettings();
  registerAppUpdateContext({ apiBase: resolveCloudApiUrl(), isAndroid: isAndroidApp });
  initAppUpdate();
  initIdleCoolDown();
  initMaterialAudio();
  initGameSettings();
  initHaptics();
  window.addEventListener?.('resize', finishOrbAnimations);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') finishOrbAnimations(); });
  initTelegramPreview();
  initAndroidBridge();
  el('raid-exit-toggle')?.addEventListener('click', () => { requestTelegramClose(); });
  initProfileModals();
  initFeedbackModal();
  refreshAndroidAccountUi();
  applyBeerRewardFrame();
  renderGarageBeerNotice();
  if (!TELEGRAM_PROFILE && !hasTelegramCloudAuth() && resolveCloudApiUrl()) {
    void ensureGuestLeaderboardSession();
  }
  readRunSlot(); readRunHistory();
  initInput(); initRetune(); initFinishedRunNavigation();
  window.addEventListener?.('pagehide', () => { closeGameSettings(false); closeRetune(false); cancelPointerGesture(); saveRun(); flushActiveRunOnExit({ keepalive: true }); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      closeGameSettings(false); closeRetune(false); cancelPointerGesture(); saveRun();
      flushActiveRunOnExit({ keepalive: true });
    } else if (document.visibilityState === 'visible') {
      refreshCloudOnForeground();
    }
  });
  window.addEventListener?.('storage', event => {
    if (event.key === profileStorage.key(RUN_HISTORY_KEY) || event.key === null) { if (HISTORY_OPEN) renderRunHistory(); else readRunHistory(); }
    const saveKeys = RUN_SAVE_MODES.map(m => profileStorage.key(runSaveKeyForMode(m)));
    if (!saveKeys.includes(event.key) && event.key !== null) return;
    // Finished pages still own timers/pagehide callbacks: never adopt a new
    // tab's baseline and then overwrite it with our old terminal checkpoint.
    if (S) { if (!ownsRunSlot()) closeRetune(false); }
    else { readRunSlot(); if (pickerOpen && !classEditor) showClassPicker(); }
  });
  // A profile switch (cloud link with guest merge, or reset) may change the
  // cosmetics / advent / seasonal / beer / story state; re-apply their DOM.
  document.addEventListener?.('raid:profile-switched', () => {
    try { applyCosmeticsToDom(); } catch (e) {}
    try { updateAdventGarageBadge(); } catch (e) {}
    try { syncGarageSnow(); } catch (e) {}
    try { applyBeerRewardFrame(); } catch (e) {}
    try { refreshSeasonalUiForLanguage(); } catch (e) {}
    try { refreshStoryUiForLanguage(); } catch (e) {}
  });
  el('picker-history')?.addEventListener('click', openRunRecords);
  el('menu-history')?.addEventListener('click', openRunRecords);
  for (const id of ['picker-achievements', 'menu-achievements']) el(id)?.addEventListener('click', openAchievements);
  el('history-close')?.addEventListener('click', closeRunHistory);
  el('history-modal')?.addEventListener('click', event => {
    if (event.target === el('history-modal') && HISTORY_OPEN) closeRunHistory();
  });
  for (const id of ['history-section', 'history-type', 'achievement-filter']) el(id)?.addEventListener('change', renderRunHistory);
  el('history-section-tabs')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-history-section]');
    if (!btn) return;
    const sel = el('history-section');
    if (sel && sel.value !== btn.dataset.historySection) {
      sel.value = btn.dataset.historySection;
      const rulesBox = el('history-rules-box'), infoBtn = el('history-info-btn');
      if (rulesBox) rulesBox.hidden = true;
      if (infoBtn) infoBtn.setAttribute('aria-expanded', 'false');
      renderRunHistory();
    }
  });
  el('history-type-chips')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-history-type]');
    if (!btn) return;
    const sel = el('history-type');
    if (sel && sel.value !== btn.dataset.historyType) {
      sel.value = btn.dataset.historyType;
      renderRunHistory();
    }
  });
  el('lb-period-chips')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-lb-period]');
    if (!btn) return;
    const nextPeriod = btn.dataset.lbPeriod;
    if (nextPeriod && nextPeriod !== getLeaderboardPeriod()) {
      setLeaderboardPeriod(nextPeriod);
      renderRunHistory();
    }
  });
  el('achievement-filter-chips')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-ach-filter]');
    if (!btn) return;
    const sel = el('achievement-filter');
    if (sel && sel.value !== btn.dataset.achFilter) {
      sel.value = btn.dataset.achFilter;
      renderRunHistory();
    }
  });
  el('history-info-btn')?.addEventListener('click', () => {
    const box = el('history-rules-box'), btn = el('history-info-btn');
    if (!box || !btn) return;
    box.hidden = !box.hidden;
    btn.setAttribute('aria-expanded', box.hidden ? 'false' : 'true');
  });
  el('history-retry')?.addEventListener('click', () => { retryRunHistory(); renderRunHistory(); });
  el('history-modal')?.addEventListener('keydown', event => {
    if (!HISTORY_OPEN) return;
    if (event.key === 'Escape') { event.preventDefault(); closeRunHistory(); }
    if (event.key === 'Tab') {
      const controls = [...el('history-modal').querySelectorAll('button, select')].filter(node => !node.hidden && node.getClientRects().length);
      const first = controls[0], last = controls[controls.length - 1];
      if (controls.length && (event.shiftKey && (document.activeElement === first || document.activeElement === el('history-title')) || !event.shiftKey && document.activeElement === last)) {
        event.preventDefault(); (event.shiftKey ? last : first).focus();
      }
    }
  });
  el('restart-cancel')?.addEventListener('click', cancelNewGame);
  el('restart-modal')?.addEventListener('click', event => {
    if (event.target === el('restart-modal') && NEW_RUN_REQUEST) cancelNewGame();
  });
  el('restart-confirm')?.addEventListener('click', () => {
    const request = NEW_RUN_REQUEST;
    if (!request || request.runId !== RUN_ID) return;
    if (request.beerChallenge) {
      newGame(request.beerChallenge.seed, null, request.beerChallenge);
      return;
    }
    if (request.dailyContract) {
      newGame(request.dailyContract.seed, request.dailyContract);
      return;
    }
    setSelectedClassId(request.classId); newGame();
  });
  el('restart-modal')?.addEventListener('keydown', event => {
    if (!NEW_RUN_REQUEST) return;
    if (event.key === 'Escape') { event.preventDefault(); cancelNewGame(); }
    if (event.key === 'Tab') {
      const first = el('restart-cancel'), last = el('restart-confirm');
      if (event.shiftKey && document.activeElement === first || !event.shiftKey && document.activeElement === last) {
        event.preventDefault(); (event.shiftKey ? last : first)?.focus();
      }
    }
  });
  el('exit-cancel')?.addEventListener('click', () => cancelTelegramExit());
  el('exit-modal')?.addEventListener('click', event => {
    if (event.target === el('exit-modal') && TELEGRAM_EXIT) cancelTelegramExit();
  });
  el('exit-confirm')?.addEventListener('click', () => {
    if (TELEGRAM_EXIT?.runId === RUN_ID) requestTelegramClose(true);
  });
  el('exit-modal')?.addEventListener('keydown', event => {
    if (!TELEGRAM_EXIT) return;
    if (event.key === 'Escape') { event.preventDefault(); cancelTelegramExit(); }
    if (event.key === 'Tab') {
      const first = el('exit-cancel'), last = el('exit-confirm');
      if (event.shiftKey && document.activeElement === first || !event.shiftKey && document.activeElement === last) {
        event.preventDefault(); (event.shiftKey ? last : first)?.focus();
      }
    }
  });
  const pickerVisual = el('picker-visual');
  if (pickerVisual && typeof document.addEventListener === 'function') {
    const pickerVisualBackdrop = el('picker-visual-backdrop');
    const pickerVisualClose = el('picker-visual-close');
    const pickerVisualHelpBtn = el('picker-visual-help-btn');
    const pickerVisualHelp = el('picker-visual-help');
    const setPickerVisualHelpOpen = open => {
      if (!pickerVisualHelp || !pickerVisualHelpBtn) return;
      pickerVisualHelp.hidden = !open;
      pickerVisualHelpBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    const closePickerVisual = event => {
      if (!pickerVisual.open) return;
      event?.preventDefault?.();
      event?.stopPropagation?.();
      setPickerVisualHelpOpen(false);
      setAndroidCloudHelpOpen(false);
      pickerVisual.open = false;
    };
    pickerVisualHelpBtn?.addEventListener('click', event => {
      event?.stopPropagation?.();
      setPickerVisualHelpOpen(pickerVisualHelp?.hidden !== false);
    });
    pickerVisual.addEventListener('toggle', () => {
      if (!pickerVisual.open) {
        setPickerVisualHelpOpen(false);
        setAndroidCloudHelpOpen(false);
      }
      syncTelegramChrome();
    });
    pickerVisualBackdrop?.addEventListener('pointerdown', closePickerVisual);
    pickerVisualBackdrop?.addEventListener('click', closePickerVisual);
    pickerVisualClose?.addEventListener('click', closePickerVisual);
    document.addEventListener('pointerdown', event => {
      if (pickerVisual.open && !pickerVisual.contains(event.target)) {
        setPickerVisualHelpOpen(false);
        setAndroidCloudHelpOpen(false);
        pickerVisual.open = false;
      }
    }, true);
  }
  const pickerResume = el('picker-resume'); if (pickerResume) pickerResume.addEventListener('click', () => resumeFromClassPicker(pickerResume.dataset.resumeMode || null));
  const picker = el('class-picker');
  if (picker) picker.addEventListener('keydown', event => {
    if (!pickerOpen || NEW_RUN_REQUEST) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (pickerVisual?.open) {
        pickerVisual.open = false;
        pickerVisual.querySelector('summary')?.focus?.({ preventScroll: true });
      }
      else if (classEditor) closeClassEditor();
      else resumeFromClassPicker();
    }
    if (event.key !== 'Tab') return;
    const controls = [...picker.querySelectorAll('button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, [tabindex="0"]')].filter(node => node.getClientRects().length);
    const target = event.shiftKey ? controls[controls.length - 1] : controls[0];
    if (controls.length && (event.shiftKey ? document.activeElement === controls[0] : document.activeElement === controls[controls.length - 1])) { event.preventDefault(); target.focus(); }
  });
  initDevTools();
  const soundOn = el('sound-on'), menuSoundOn = el('menu-sound-on'), garageSoundOn = el('garage-sound-on');
  if (soundOn) {
    for (const mirror of [menuSoundOn, garageSoundOn].filter(Boolean)) {
      mirror.checked = soundOn.checked;
      mirror.addEventListener('change', () => {
        soundOn.checked = mirror.checked;
        soundOn.dispatchEvent(new Event('change', { bubbles: true }));
        if (menuSoundOn && mirror !== menuSoundOn) menuSoundOn.checked = mirror.checked;
        if (garageSoundOn && mirror !== garageSoundOn) garageSoundOn.checked = mirror.checked;
      });
    }
    soundOn.addEventListener('change', () => {
      if (menuSoundOn) menuSoundOn.checked = soundOn.checked;
      if (garageSoundOn) garageSoundOn.checked = soundOn.checked;
    });
  }
  const menuBtn = qs('#menu-btn');
  const menuModal = qs('#menu-modal');
  if (menuBtn && menuModal) {
    const hide = () => { menuModal.classList.remove('show'); syncTelegramChrome(); };
    menuBtn.addEventListener('click', () => {
      if (S) saveRun();
      if (soundOn && menuSoundOn) menuSoundOn.checked = soundOn.checked;
      updateIntroMusicToggle();
      menuModal.classList.add('show');
      syncTelegramChrome();
    });
    const resume = qs('#menu-resume'); if (resume) resume.addEventListener('click', hide);
    const menuX = qs('#menu-x-close'); if (menuX) menuX.addEventListener('click', () => { hide(); el('menu-btn')?.focus(); });
    menuModal.addEventListener('click', event => {
      if (event.target === menuModal) { hide(); el('menu-btn')?.focus(); }
    });
    menuModal.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menuModal.classList.contains('show')) { event.preventDefault(); hide(); el('menu-btn')?.focus(); }
    });
    const close = qs('#menu-close'); if (close) close.addEventListener('click', () => { if (TELEGRAM_APP || isAndroidApp()) requestTelegramClose(); else hide(); });
    const classes = el('menu-classes'); if (classes) classes.addEventListener('click', () => {
      if (S?.resolving || S?.pendingModal) { flash(tx('Сначала заверши ход и выбор наград', 'finishTurnFirst')); return; }
      if (S) saveRun();
      hide(); showClassPicker();
      if (resolveCloudApiUrl() && hasCloudAuth()) void syncCloudProfileNow();
    });
    const restart = qs('#menu-restart'); if (restart) restart.addEventListener('click', () => requestNewGame());
    qs('#picker-guide')?.addEventListener('click', () => openBeginnerGuide({ scene: 0, autoFirstRun: false }));
    const mhelp = qs('#menu-help'); if (mhelp) mhelp.addEventListener('click', () => {
      hide();
      openBeginnerGuide({ scene: 0, autoFirstRun: false });
    });
    const guideClose = qs('#guide-close');
    guideClose?.addEventListener('click', () => closeBeginnerGuide({ focus: true }));
    qs('#guide-tech-help')?.addEventListener('click', () => {
      closeBeginnerGuide({ focus: false });
      qs('#help-modal')?.classList.add('show'); qs('#help-close')?.focus();
    });
  }
  initBeginnerGuideControls();
  const statsBtn = qs('#stats-btn');
  if (statsBtn) statsBtn.addEventListener('click', () => {
    if (S && !S.resolving && !S.pendingModal && !S.over && !SAVE_CONFLICT) openModal('stats');
  });
  const hudTrophyBtn = qs('#hud-trophy');
  if (hudTrophyBtn) hudTrophyBtn.addEventListener('click', () => {
    if (S && !S.resolving && !S.pendingModal && !S.over && !SAVE_CONFLICT) openModal('trophy-info');
  });
  const combatModal = el('modal');
  const modalXClose = el('modal-x-close');
  if (modalXClose) {
    modalXClose.addEventListener('click', () => {
      if (isReadOnlyModal(S?.pendingModal)) closeModal();
    });
  }
  if (combatModal) {
    combatModal.addEventListener('click', event => {
      if (event.target === combatModal && isReadOnlyModal(S?.pendingModal)) closeModal();
    });
    combatModal.addEventListener('keydown', event => {
      if (event.key === 'Escape' && isReadOnlyModal(S?.pendingModal)) {
        event.preventDefault(); closeModal();
      }
    });
  }
  const helpModal = qs('#help-modal');
  const helpClose = qs('#help-close');
  const closeHelp = () => {
    if (helpModal) helpModal.classList.remove('show');
    el('menu-btn')?.focus();
    syncTelegramChrome();
  };
  if (helpClose) helpClose.addEventListener('click', closeHelp);
  if (helpModal) {
    helpModal.addEventListener('click', event => { if (event.target === helpModal) closeHelp(); });
    helpModal.addEventListener('keydown', event => {
      if (event.key === 'Escape' && helpModal.classList.contains('show')) { event.preventDefault(); closeHelp(); }
    });
  }
  const modeSelect = qs('#mode-select');
  if (modeSelect) {
    let storedMode = 'classic';
    try { storedMode = normaliseRaidMode(profileStorage.getItem('raid:mode')); } catch (e) {}
    syncRaidModeUi(storedMode);
    modeSelect.addEventListener('change', () => syncRaidModeUi(modeSelect.value, true));
  }
  for (const pill of qsa('.mode-pill[data-raid-mode]')) {
    pill.addEventListener('click', () => syncRaidModeUi(pill.dataset.raidMode, true));
  }
  const modesHelpModal = qs('#modes-help-modal');
  const closeModesHelp = () => {
    if (!modesHelpModal) return;
    modesHelpModal.classList.remove('show');
    el('mode-help-btn')?.focus();
    syncTelegramChrome();
  };
  const openModesHelp = () => {
    if (!modesHelpModal) return;
    syncRaidModeUi(readSavedRaidMode());
    modesHelpModal.classList.add('show');
    el('modes-help-close')?.focus();
    syncTelegramChrome();
  };
  el('mode-help-btn')?.addEventListener('click', openModesHelp);
  const modeDesc = el('region-mode-desc');
  if (modeDesc) {
    modeDesc.addEventListener('click', openModesHelp);
    modeDesc.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openModesHelp(); }
    });
  }
  el('modes-help-close')?.addEventListener('click', closeModesHelp);
  el('modes-help-x')?.addEventListener('click', closeModesHelp);
  if (modesHelpModal) {
    modesHelpModal.addEventListener('click', event => { if (event.target === modesHelpModal) closeModesHelp(); });
    modesHelpModal.addEventListener('keydown', event => {
      if (event.key === 'Escape' && modesHelpModal.classList.contains('show')) { event.preventDefault(); closeModesHelp(); }
    });
  }
  registerAdventHooks({
    startDailyGame: contract => newGame(contract.seed, contract),
    syncCloud: () => scheduleCloudProfileSync(),
    submitDailyCloud: payload => submitDailyRunToCloud(payload),
    fetchDailyLeaderboard: (dateStr, challenge) => fetchDailyLeaderboard(dateStr, { challenge }),
    createPilotCallsignBar,
    refreshGarageCards: () => { if (pickerOpen) renderClassPicker(); },
    flash,
    onClose: () => syncGarageSnow(),
    onModalToggle: () => syncTelegramChrome(),
    isOverlayAboveOpen: () => isCallsignModalOpen() || isResetProfileModalOpen() || isFeedbackModalOpen(),
    getMusicTheme,
    setMusicTheme,
    hasWinterMusicTrack,
    hasNewYearMusicTrack,
    onMusicThemeChanged: () => syncSeasonalMusicUi(),
    ensureMonthPack: monthId => loadAdventMonth(monthId),
    ensureCurrentMonth: options => ensureAdventMonth(options),
    ensureWardrobePacks: onLoaded => ensureAdventWardrobePacks(onLoaded),
    isTreeReward: id => SEASONAL_WEEK_DAYS.some(day => day.rewardTrail === id)
      || TREE_MILESTONES.some(milestone => milestone.trail === id),
    isValentineReward: id => VALENTINE_TRAIL_REWARDS.some(reward => reward.id === id),
    isValentineTrailArchived,
    isSpringReward: id => SPRING_TRAIL_REWARDS.some(reward => reward.id === id),
    isSpringTrailArchived,
    chooseTreeSouvenir: (kind, id) => chooseTreeSouvenir(kind, id),
    valentineSouvenirPending: () => isValentineSouvenirPending(),
    openValentineSouvenir: () => openValentineSouvenirModal(),
    springSouvenirPending: () => isSpringSouvenirPending(),
    openSpringSouvenir: () => openSpringSouvenirModal(),
    isHangarPicnicReward: id => HANGAR_PICNIC_TRAIL_REWARDS.some(reward => reward.id === id),
    isHangarPicnicTrailArchived,
    hangarPicnicSouvenirPending: () => isHangarPicnicSouvenirPending(),
    openHangarPicnicSouvenir: () => openHangarPicnicSouvenirModal(),
  });
  // Monthly packs: cached months go in before the first paint, then the pack
  // fetch is fire-and-forget so a slow GitHub Pages never delays the frame.
  applyCachedAdventPacks();
  initAdventCosmetics();
  ensureAdventMonth().catch(() => {});
  registerSeasonalHooks({
    scheduleCloudSync: scheduleCloudProfileSync,
    onModalToggle: () => syncTelegramChrome(),
    getMusicTheme,
    setMusicTheme,
    hasNewYearMusicTrack,
    onMusicThemeChanged: () => syncAdventWinterMusicButton(),
  });
  initSeasonalEvent();
  // Ивент кончился — «Колокольчики» и зимняя тема не остаются включёнными.
  enforceSeasonalMusicWindow();
  registerValentineHooks({
    onProgressChanged: scheduleCloudProfileSync,
    onCalendarChanged: () => { if (Array.isArray(S?.board) && S.board.some(cell => cell?.valentineLoot)) renderBoard(); },
  });
  initValentineEvent();
  registerSpringHooks({
    onProgressChanged: scheduleCloudProfileSync,
    onCalendarChanged: () => { if (Array.isArray(S?.board) && S.board.some(cell => cell?.springLoot)) renderBoard(); },
  });
  initSpringEvent();
  registerHangarPicnicHooks({
    onProgressChanged: scheduleCloudProfileSync,
    onCalendarChanged: () => { if (Array.isArray(S?.board) && S.board.some(cell => cell?.picnicLoot)) renderBoard(); },
  });
  initHangarPicnicEvent();
  showClassPicker();
  initUpdateNotice();
  initStoryLore();
}

// --- #51: Interactive animated beginner guide & first-run onboarding -------
export const GUIDE_SEEN_KEY = 'raid:guideSeen';
export const GUIDE_CENTERS = [38, 108, 178];
export let GUIDE_SCENE = 0;
export let GUIDE_STEP = 0;
export let GUIDE_TIMER = null;
export let GUIDE_AUTO_FIRST_RUN = false;

export const GUIDE_ICONS = {
  sword: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M36 6 42 6 42 12 22 32 16 26Z" fill="#d7ece8" stroke="#7fe5d2" stroke-width="1.5"/><path d="M13 23 25 35 22 38 10 26Z" fill="#d4b16a"/><path d="M14 34 8 40 12 42 18 36Z" fill="#9c7a3c"/></svg>',
  enemy: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="22" r="14" fill="#4f2438" stroke="#e47b8c" stroke-width="2"/><path d="M15 21 20 18 20 24ZM33 21 28 18 28 24Z" fill="#ffd97d"/><path d="M18 30h12v5H18Z" fill="#e5d6df"/><path d="M21 30v5m6-5v5" stroke="#4f2438" stroke-width="1.6"/></svg>',
  special: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="23" r="14" fill="#4b2a58" stroke="#f6cc6a" stroke-width="2.2"/><path d="M13 12 19 16 24 8 29 16 35 12 32 20H16Z" fill="#f6cc6a"/><circle cx="19" cy="24" r="2.4" fill="#ffef9e"/><circle cx="29" cy="24" r="2.4" fill="#ffef9e"/><path d="M19 31h10" stroke="#ffd98a" stroke-width="2.2" stroke-linecap="round"/></svg>',
  potion: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="19" y="7" width="10" height="5" rx="2" fill="#d5b374"/><path d="M20 12h8v5l8 12a9 9 0 0 1-7.5 13h-9A9 9 0 0 1 12 29l8-12Z" fill="#d75b78" stroke="#ffd5df" stroke-width="1.6"/><path d="M24 25v10m-5-5h10" stroke="#fff4f7" stroke-width="2.4" stroke-linecap="round"/></svg>',
  shield: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 6 39 12v12c0 9-6.5 15.5-15 18-8.5-2.5-15-9-15-18V12Z" fill="#3b5e73" stroke="#e4c87b" stroke-width="2"/><path d="M24 12v24m-9-12h18" stroke="#9be3e8" stroke-width="2" stroke-linecap="round"/></svg>',
  coin: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="15" fill="#d39a2b" stroke="#ffea9c" stroke-width="2"/><path d="m24 13 8 11-8 11-8-11Z" fill="#ffe184"/></svg>',
};

export const GUIDE_SCENES = [
  {
    title: 'Соединяй врагов ВМЕСТЕ с мечами в одну цепь!',
    desc: 'Веди пальцем от <b>3 клеток</b> (можно по диагонали). Каждый меч добавляет урон по всем врагам в этой цепи. Начать можно и с врага, и с меча — но без мечей урон слабый.',
    tiles: [
      { kind: 'sword' }, { kind: 'shield' }, { kind: 'coin' },
      { kind: 'potion' }, { kind: 'enemy', tag: '♥4' }, { kind: 'sword' },
      { kind: 'coin' }, { kind: 'potion' }, { kind: 'enemy', tag: '♥4' },
    ],
    staticStep: 3,
    steps: [
      { delay: 800, path: [0], finger: 0, bar: '1. Начни с меча (или врага) и тяни палец' },
      { delay: 800, path: [0, 4], finger: 4, bar: '2. Захватывай врага в ту же цепь (можно по диагонали)' },
      { delay: 850, path: [0, 4, 5], finger: 5, lethal: [4], bar: '3 клетки · Урон 4 · Убито 1/1 (враг помечен ☠)' },
      { delay: 1150, path: [0, 4, 5, 8], finger: 8, lethal: [4, 8], bar: '4 клетки · Урон 6 · Убито 2/2!' },
      { delay: 1300, path: [], popped: [0, 4, 5, 8], toast: '⚔️ −6 урона · 2 врага побеждены!', bar: 'Отпусти палец — удар нанесён всем врагам в цепи!' },
    ],
  },
  {
    title: 'Зелья лечат, щиты чинят броню, монеты — в магазин',
    desc: 'Соединяй <b>3+ одинаковых ресурса</b>. При полной броне щиты копят <b>UP</b> для улучшения снаряжения, а <b>100 монет</b> открывают покупку новой вещи.',
    tiles: [
      { kind: 'potion', tag: '+HP' }, { kind: 'sword' }, { kind: 'shield' },
      { kind: 'coin' }, { kind: 'potion', tag: '+HP' }, { kind: 'shield' },
      { kind: 'enemy', tag: '♥4' }, { kind: 'potion', tag: '+HP' }, { kind: 'shield' },
    ],
    staticStep: 2,
    steps: [
      { delay: 750, path: [0], finger: 0, bar: 'Зелья: тяни 3+ красных колбы для лечения HP' },
      { delay: 750, path: [0, 4], finger: 4, bar: '2 зелья — тяни к третьему!' },
      { delay: 1000, path: [0, 4, 7], finger: 7, bar: '3 зелья · +12 HP' },
      { delay: 1100, path: [], popped: [0, 4, 7], toast: '🧪 +12 HP восстановлено!', bar: 'Здоровье пополнено!' },
      { delay: 950, path: [2, 5, 8], finger: 8, bar: '3 щита · +Броня (или +UP при полной броне)' },
      { delay: 1150, path: [], popped: [2, 5, 8], toast: '🛡️ Броня восстановлена!', bar: 'Так же собираются 3+ монеты для магазина!' },
    ],
  },
  {
    title: 'Как открыть Варвара и других мехов',
    desc: 'Играй на <b>Нормальном</b> или <b>Сложном</b> уровне и побеждай <b>особых врагов и боссов</b>. На их месте выпадет золотой трофей — <b>просто нажми на него</b>! За Авантюриста трофей всегда открывает нового меха.',
    tiles: [
      { kind: 'sword' }, { kind: 'coin' }, { kind: 'potion' },
      { kind: 'shield' }, { kind: 'special', tag: '★ ОСОБ.' }, { kind: 'sword' },
      { kind: 'coin' }, { kind: 'shield' }, { kind: 'potion' },
    ],
    staticStep: 2,
    steps: [
      { delay: 1050, path: [], finger: null, bar: '1. Победи особого врага (в золотой рамке) или босса' },
      { delay: 1000, path: [], replace: { 4: { kind: 'trophy', tag: 'ТАП!' } }, finger: null, bar: '2. На его месте появится золотой трофей!' },
      { delay: 950, path: [], replace: { 4: { kind: 'trophy', tag: 'ТАП!' } }, finger: 4, tapping: true, bar: '3. Просто НАЖМИ на трофей — враги при этом не ходят!' },
      { delay: 1500, path: [], replace: { 4: { kind: 'trophy' } }, popped: [4], toast: '✨ Новый мех «Варвар» открыт!', bar: 'Трофей открывает нового меха или повышает его уровень!' },
    ],
  },
];

export function stopGuideLoop() {
  if (GUIDE_TIMER !== null) {
    clearTimeout(GUIDE_TIMER);
    GUIDE_TIMER = null;
  }
}

export function renderGuideIcon(kind) {
  if (kind === 'trophy') return `<img class="guide-trophy-img" src="${TROPHY_IMAGE}" alt="" draggable="false">`;
  return GUIDE_ICONS[kind] || '';
}

export function renderGuideFrame(sceneIdx, stepIdx) {
  const scene = GUIDE_SCENES[sceneIdx] || GUIDE_SCENES[0];
  const locScenes = tData(null, 'GUIDE_SCENES');
  const locScene = Array.isArray(locScenes) ? locScenes[sceneIdx] : null;
  const step = scene.steps[stepIdx] || scene.steps[0];
  const player = el('guide-player');
  const tilesWrap = el('guide-tiles');
  const previewBar = el('guide-preview-bar');
  const caption = el('guide-caption');
  const linePath = el('guide-line-path');
  const lineGlow = el('guide-line-glow');
  const finger = el('guide-finger');
  const toast = el('guide-toast');
  if (!player || !tilesWrap) return;

  player.dataset.scene = String(sceneIdx);
  for (const tab of qsa('#beginner-guide .guide-tab')) {
    const active = Number(tab.dataset.guideScene) === sceneIdx;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  const dots = qsa('#guide-dots i');
  dots.forEach((dot, idx) => dot.classList.toggle('on', idx === sceneIdx));

  const title = locScene?.title || scene.title;
  const desc = locScene?.desc || scene.desc;
  const barText = (locScene?.steps && locScene.steps[stepIdx]) || step.bar || '';
  if (caption) caption.innerHTML = `<h4>${title}</h4><p>${desc}</p>`;
  if (previewBar) previewBar.textContent = barText;

  const selectedSet = new Set(step.path || []);
  const lethalSet = new Set(step.lethal || []);
  const poppedSet = new Set(step.popped || []);
  const replacements = step.replace || {};

  tilesWrap.innerHTML = '';
  for (let i = 0; i < 9; i++) {
    const data = replacements[i] || scene.tiles[i];
    const cell = document.createElement('div');
    cell.className = 'guide-tile';
    if (data.kind === 'special') cell.classList.add('is-special');
    if (data.kind === 'trophy') cell.classList.add('is-trophy');
    if (selectedSet.has(i)) cell.classList.add('is-selected');
    if (lethalSet.has(i)) cell.classList.add('is-lethal');
    if (poppedSet.has(i)) cell.classList.add('is-popped');
    let tag = data.tag;
    if (tag && locScene) {
      if (data.kind === 'special' && locScene.specialTag) tag = locScene.specialTag;
      else if (data.kind === 'trophy' && locScene.tapTag) tag = locScene.tapTag;
    }
    cell.innerHTML = renderGuideIcon(data.kind) + (tag ? `<span class="guide-tile-tag">${tag}</span>` : '');
    tilesWrap.appendChild(cell);
  }

  const pathPoints = (step.path || []).map(idx => ({
    x: GUIDE_CENTERS[idx % 3],
    y: GUIDE_CENTERS[Math.floor(idx / 3)],
  }));
  const d = pathPoints.length >= 2
    ? pathPoints.map((p, i) => (i === 0 ? 'M' : 'L') + p.x + ' ' + p.y).join(' ')
    : '';
  if (linePath) linePath.setAttribute('d', d);
  if (lineGlow) lineGlow.setAttribute('d', d);

  if (finger) {
    if (Number.isInteger(step.finger)) {
      finger.style.left = GUIDE_CENTERS[step.finger % 3] + 'px';
      finger.style.top = GUIDE_CENTERS[Math.floor(step.finger / 3)] + 'px';
      finger.classList.add('visible');
      finger.classList.toggle('tapping', !!step.tapping);
    } else {
      finger.classList.remove('visible', 'tapping');
    }
  }

  if (toast) {
    let toastText = step.toast;
    if (toastText && locScene) {
      if (locScene.toast) toastText = locScene.toast;
      else if (locScene.toasts) toastText = stepIdx <= 3 ? locScene.toasts.heal : locScene.toasts.shield;
    }
    if (toastText) { toast.textContent = toastText; toast.hidden = false; }
    else { toast.hidden = true; toast.textContent = ''; }
  }
}

export function scheduleGuideTick() {
  stopGuideLoop();
  const wrap = el('beginner-guide');
  if (!wrap || !wrap.classList.contains('show')) return;
  const scene = GUIDE_SCENES[GUIDE_SCENE] || GUIDE_SCENES[0];
  if (orbReducedMotion()) {
    renderGuideFrame(GUIDE_SCENE, scene.staticStep ?? 0);
    return;
  }
  renderGuideFrame(GUIDE_SCENE, GUIDE_STEP);
  const step = scene.steps[GUIDE_STEP] || scene.steps[0];
  GUIDE_TIMER = setTimeout(() => {
    GUIDE_TIMER = null;
    const modal = el('beginner-guide');
    if (!modal || !modal.classList.contains('show')) return;
    GUIDE_STEP = (GUIDE_STEP + 1) % scene.steps.length;
    scheduleGuideTick();
  }, step.delay || 900);
}

export function setGuideScene(index) {
  GUIDE_SCENE = ((index % GUIDE_SCENES.length) + GUIDE_SCENES.length) % GUIDE_SCENES.length;
  GUIDE_STEP = 0;
  scheduleGuideTick();
}

export function markGuideSeen() {
  try { profileStorage.setItem(GUIDE_SEEN_KEY, '1'); } catch (e) {}
}

export function shouldAutoShowBeginnerGuide() {
  if (!S || S.over || S.turn > 0 || UPDATES_OPEN || HISTORY_OPEN || S.pendingModal) return false;
  try {
    if (profileStorage.getItem(GUIDE_SEEN_KEY) === '1') return false;
  } catch (e) { return false; }
  const history = readRunHistory()?.data;
  if (history) {
    const hasRecords = Array.isArray(history.records) && history.records.some(bucket => Array.isArray(bucket) && bucket.length > 0);
    const hasGames = history.classes && Object.values(history.classes).some(entry => (entry?.games || 0) > 0);
    if (hasRecords || hasGames || (Array.isArray(history.completed) && history.completed.length > 0)) return false;
  }
  if (CLASSES.some(c => c.id !== 'adventurer' && isClassUnlocked(c.id))) return false;
  return true;
}

export function openBeginnerGuide({ scene = 0, autoFirstRun = false } = {}) {
  const wrap = el('beginner-guide');
  if (!wrap) return false;
  GUIDE_AUTO_FIRST_RUN = !!autoFirstRun;
  wrap.classList.add('show');
  setGuideScene(scene);
  el('guide-close')?.focus();
  syncTelegramChrome();
  return true;
}

export function closeBeginnerGuide({ focus = true } = {}) {
  const wrap = el('beginner-guide');
  const wasAuto = GUIDE_AUTO_FIRST_RUN;
  GUIDE_AUTO_FIRST_RUN = false;
  stopGuideLoop();
  markGuideSeen();
  if (wrap) wrap.classList.remove('show');
  if (focus) {
    if (wasAuto) el('menu-btn')?.focus();
    else el('menu-help')?.focus();
  }
  syncTelegramChrome();
}

export function initBeginnerGuideControls() {
  const wrap = el('beginner-guide');
  if (!wrap) return;
  for (const tab of qsa('#beginner-guide .guide-tab')) {
    tab.addEventListener('click', () => setGuideScene(Number(tab.dataset.guideScene) || 0));
  }
  el('guide-prev')?.addEventListener('click', () => setGuideScene(GUIDE_SCENE - 1));
  el('guide-next')?.addEventListener('click', () => setGuideScene(GUIDE_SCENE + 1));
  wrap.addEventListener('click', event => {
    if (event.target === wrap) closeBeginnerGuide({ focus: true });
  });
  wrap.addEventListener('keydown', event => {
    if (!wrap.classList.contains('show')) return;
    if (event.key === 'Escape') { event.preventDefault(); closeBeginnerGuide({ focus: true }); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); setGuideScene(GUIDE_SCENE + 1); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); setGuideScene(GUIDE_SCENE - 1); }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopGuideLoop();
    else if (el('beginner-guide')?.classList.contains('show')) scheduleGuideTick();
  });
}

// expose for testing / debugging
const _RAID_PUBLIC_API = {
  get state() { return S; },
  newGame,
  saveRun,
      resumeSavedRun,
      savedRunInfo,
      savedRunsList,
  get saveStatus() { return { ...RUN_SAVE_STATUS }; },
  getLocalHistory() { return readRunHistory()?.data || null; },
  retryRunHistory,
  getLocalAchievements,
  openAchievements,
  openRunHistory,
  closeRunHistory,
  get historyStatus() { return { ...HISTORY_STATUS }; },
  tryExtendChain,
  clearChain,
  resolveChain,
  activateSkill,
  setSelectedClassId,
  getSelectedClassId,
  classRules,
  openClassEditor,
  closeClassEditor,
  classEditorInfo,
  defaultClassConfig,
  getClassConfig,
  saveClassConfig,
  classSkillPool,
  hasPerk,
  hasFlaw,
  clsRace,
  isRaceUnlocked,
  isTraitUnlocked,
  interiorCells,
  swordDamage,
  baseDamage,
  runScore,
  pretzelPoints,
  pretzelCrossings,
  showClassPicker,
  chooseLevelOptions,
  checkTrophy,
  claimTrophy,
  claimOrnament,
  renderBoard,
  isClassUnlocked,
  classLevelOf,
  unlockClass,
  levelUpClass,
  renderCharacterSummary,
  makeUpgradeOffer,
  makeItem,
  makeShopOffers,
  purchaseShopItem,
  skillDuration,
  bonusPct,
  trophyEligible,
  prepareSkillOption,
  installSkillOption,
  isSkillUnlocked,
  canActivateSkill,
  classicScrollWord,
  itemStep,
  itemUpgradeAllowed,
  randomItemUpgrade,
  applyUpgradeOffer,
  reduceItemModifier,
  updateEquipmentStats,
  equipmentTotals,
  equipItem,
  itemModsText,
  computeTrophyOutcome,
  specialSpawnCount,
  makeSkull,
  showSkullModal,
  placeNewTiles,
  applySpecialAbilities,
  enemyPhase,
  processEnemyAttack,
  endEnemyTurn,
  enemyGetAttack,
  explodeKamikazeCell,
  unstableTeleport,
  applyChainEffects,
  damageHero,
  damageSkull,
  hitSkullAt,
  collectIndices,
  addResource,
  specialRewardTypes,
  chainPreview,
  refillRandomSkill,
  checkLevelUp,
  checkGoldBox,
  checkUpgradeBar,
  createTile,
  createNewTile,
  hasLegalChain,
  chainTypeForCell,
  canChainSelect,
  effectiveChain,
  chainAllows,
  isAdjacentArrow,
  raidModuleIcon,
  raidEmptyModuleIcon,
  skillIconIds: () => Object.keys(RAID_SKILL_ICONS),
  syncCloudProfileNow,
  flushCloudQueue,
  flushActiveRunOnExit,
  collectLocalActiveRuns,
  fetchLeaderboard,
  getCloudQueue: readCloudQueue,
  startAndroidTelegramLogin,
  pollAndroidLoginOnce,
  logoutAndroidTelegram,
  ensureGuestLeaderboardSession,
  getCurrentPilotName,
  setAndroidCloudHelpOpen,
  openCallsignModal,
  closeCallsignModal,
  submitCallsignChange,
  openResetProfileModal,
  closeResetProfileModal,
  confirmResetProfile,
  applyAndroidOtaState,
  handleAndroidBack,
  openFeedbackModal,
  closeFeedbackModal,
  setFeedbackAttachmentFile,
  clearFeedbackAttachment,
  submitInAppFeedback,
  getLang,
  setLanguage,
  SUPPORTED_LANGS,
  openStoryIntro,
  openStoryJournal,
  showCapsuleReveal,
  cycleGarageComms: () => renderGarageComms({ forceRandom: true }),
  getStoryState: getStoryStateSnapshot,
  suppressAutoStoryIntro,
  openAdventModal,
  closeAdventModal,
  getDailyContract,
  readCosmeticsState,
  readAdventState,
  getAdventMonth,
  getAdventMonths,
  getAdventMonthFor,
  getAdventMonthState,
  getAdventDays,
  getAdventDayConfig,
  getAdventStarInfo,
  isAdventStarDay,
  setAdventActiveMonth,
  mergeCloudCosmeticsAndAdvent,
  claimAdventDay,
  chooseAdventSouvenir,
  getActiveCosmeticsState,
  getAdventDayAccess,
  getAdventTransition,
  isAdventCosmeticAvailable,
  getEquippedRibbonPalette,
  equipCosmetic,
  setSurfaceFrame,
  readSurfaceFrames,
  getMusicTheme,
  setMusicTheme,
  hasWinterMusicTrack,
  hasNewYearMusicTrack,
  toggleNewYearMusicTheme,
  getVividTiles,
  setVividTiles,
  getCursorTrailEnabled,
  setCursorTrailEnabled,
  getEquippedTrailConfig,
  unlockCosmeticId,
  COSMETIC_TRAILS,
  pushCursorTrailPoint,
  emitCursorTrailTileBurst,
  endCursorTrail,
  resolveCursorTrailStyle,
  getBoardFxState: () => BOARD_FX,
  readSeasonalState,
  onSeasonalSpecialKill,
  onSeasonalChainResolved,
  completeAskDedArtifactDialog,
  onSeasonalGarageEntered,
  openAskDedArtifactModal,
  openSeasonalTreeModal,
  closeSeasonalModal,
  isSeasonalModalOpen,
  claimSeasonalDayQuest,
  claimTreeMilestone,
  crackFortuneCookie,
  toggleFavoriteFortune,
  setKeepTreeInGarage,
  setShowFestiveGear,
  applyFestiveGearToDom,
  areFortunesAvailable,
  rollSeasonalBoardOrnamentDrop,
  isValentineEventWindow,
  rollValentineBoardDrop,
  collectValentineBoardLoot,
  completeValentineVoluntarily,
  valentineTrailSouvenirArchive,
  isSpringEventWindow,
  rollSpringBoardDrop,
  collectSpringBoardLoot,
  completeSpringVoluntarily,
  springTrailSouvenirArchive,
  isHangarPicnicEventWindow,
  rollHangarPicnicBoardDrop,
  collectHangarPicnicBoardLoot,
  completeHangarPicnic,
  hangarPicnicTrailSouvenirArchive,
  getUnlockedSeasonalClassIds,
  getMissingFestiveGear,
  hasPilotSantaHat,
  hasMechCardGarland,
  getFestiveGearQuote,
  FESTIVE_GEAR_QUOTES,
  getGarlandZoneStatus,
  HANGAR_GARLAND_ZONES,
  TREE_ORNAMENTS,
  SEASONAL_WEEK_DAYS,
  FORTUNE_QUOTES,
  startBeerChallengeFromEntry,
  submitBeerChallengeResult,
  fetchBeerLeaderboard,
  openBeerChallengesTab,
  readBeerLocalState,
  ingestBeerServerExtras,
  applyBeerRewardFrame,
  toggleBeerFrameEnabled,
  ackBeerChallengeNotices,
  renderGarageBeerNotice,
  getLeaderboardPeriod,
  setLeaderboardPeriod,
};

export function bootRaidApp() {
  window.RAID = _RAID_PUBLIC_API;
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => {
      if (!resolveCloudApiUrl()) return;
      if (hasCloudAuth()) {
        void syncCloudProfileNow();
      } else if (!hasTelegramCloudAuth()) {
        void ensureGuestLeaderboardSession();
      }
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
