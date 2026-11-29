// miniapp_preview/src/modals_garage.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { connectLocalProfile, profileStorage } from './profile_visuals.js';
import { ALL_SKILLS, CELL_COUNT, CLASSES, CLASS_BY_ID, CLASS_HEAD_ART, CLASS_PAIR_LEVELS, CLASS_TRAITS, COLS, ELEMENTAL_COMBAT, ENEMY_FEATS, GOLD_BOX_MAX, ITEM_KEYS, ITEM_STAT, MAX_TROPHIES_PER_RUN, RACE_INFO, RAID_REGION, RAID_REGIONS, RETUNE_DRAFT, ROWS, SKILLS, SKILL_BY_ID, STATS, UPGRADE_BAR_MAX, activeSkillDefinitions, addItemModifier, applyRaidRegion, applyUpgradeOffer, classEditorInfo, classLevelOf, classRules, classSkillPool, clsRace, defaultClassConfig, drawItemSlots, equipItem, getClassConfig, getSelectedClassId, hasPerk, isClassUnlocked, isRaceUnlocked, isTraitUnlocked, itemChanges, itemModsText, itemNumber, itemSlotById, itemValue, levelUpClass, makeItem, makeUpgradeOffer, pilotArtPath, preparedPilotAffinity, raidItemIcon, raidModuleIcon, raidPortrait, raidPortraitKey, raidTraitIcon, readSavedRaidMode, reduceItemModifier, renderCharacterSummary, resourceYield, saveClassConfig, setSelectedClassId, syncRaidModeUi, unlockClass } from './config_data.js';
import { ACTION_TIMER, AFTER_ARRIVALS, HISTORY_OPEN, HISTORY_STATUS, MODE_RESUME_META, NEW_RUN_REQUEST, RUN_ID, RUN_SAVE_STATUS, S, SAVE_CONFLICT, SCROLL_LABEL_TIMER, combatElementLabel, el, hasPendingProgress, normalizeRunMode, openAchievements, openRunRecords, ownsRunSlot, qs, queueAchievement, queueRunSave, randInt, random, resumeSavedRun, saveRun, savedRunInfo, savedRunsList, set_ACTION_TIMER, set_AFTER_ARRIVALS, set_NEW_RUN_REQUEST, set_SCHEDULED_STEP, set_SCROLL_LABEL_DEADLINE, set_SCROLL_LABEL_TIMER } from './state_storage.js';
import { closeRunHistory, scheduleCloudProfileSync } from './cloud_api.js';
import { DEFER_MODAL_REVEAL, MODAL_REVEAL_AT, MODAL_REVEAL_TIMER, ORB_VIEWS, TROPHY_IMAGE, baseDamage, clearChain, compactBoardAndRefill, createNewTile, effectiveChain, ensureChainable, hasLegalChain, isPhylacteryCell, makeSkull, nowMs, orbReducedMotion, renderBoard, scheduleDeferredModalReveal, set_MODAL_REVEAL_TIMER, set_PENDING_MODAL_OPEN_AUDIO, shuffle, tileSymbol, tryExtendChain } from './board_combat.js';
import { activateSkill, addResource, applySkill, bonusPct, canActivateSkill, closeRetune, continueAfterRewards, drainArrivals, flash, flashOn, floatOn, heal, hint, installSkillOption, isSkillUnlocked, levelReached, log, markExistingSkullsOld, matchCell, newGame, prepareSkillOption, renderHUD, requestRewardMenu, resetCollectionCounts, swordWeight, withResourceBatch } from './skills_flow.js';
import { audioCheck, audioGameOver, audioKill, audioLevel, audioPick, playRewardModalAudio, queueCombatHaptic, set_audioHostActive, stopIntroMusic, stopMaterialAudio, syncIntroMusic } from './media_haptics.js';
import { damageHero, damageHeroWithHaptics, resolveChain } from './turn_resolution.js';
import { GAME_SETTINGS, UPDATES_OPEN, bindReadOnlyDismiss, closeBeginnerGuide, closeGameSettings, closeUpdateNotice, openBeginnerGuide, positionGameSettings } from './init_onboarding.js';
// --- modals ---------------------------------------------------------------
export function resetModalScroll() {
  const card = qs('#modal .modal-card'), body = el('modal-body');
  if (card) card.scrollTop = 0;
  if (body) body.scrollTop = 0;
}
export function isReadOnlyModal(kind) {
  return kind === 'stats' || kind === 'skull' || kind === 'trophy-info';
}
export function openModal(kind, restoredChoices = null) {
  const hadSettings = !!GAME_SETTINGS;
  closeGameSettings(false);
  closeRetune(false);
  const runId = RUN_ID;
  S.pendingModal = kind;
  if (kind === 'level' && !restoredChoices) S.levelDraft = [];
  const wrap = el('modal');
  const title = el('modal-title');
  const body = el('modal-body');
  if (!wrap || !body) return;
  resetModalScroll();
  wrap.className = 'modal show';
  const deferNow = !isReadOnlyModal(kind) && !orbReducedMotion() && (DEFER_MODAL_REVEAL || nowMs() < MODAL_REVEAL_AT);
  if (deferNow) {
    wrap.classList.add('modal-deferred');
    if (!DEFER_MODAL_REVEAL) scheduleDeferredModalReveal(MODAL_REVEAL_AT - nowMs());
  } else if (MODAL_REVEAL_TIMER) {
    clearTimeout(MODAL_REVEAL_TIMER); set_MODAL_REVEAL_TIMER(0);
  }
  title.className = 'modal-title';
  const modalX = el('modal-x-close');
  if (modalX) modalX.hidden = !isReadOnlyModal(kind);
  if (kind === 'stats' || kind === 'trophy-info') wrap.classList.add('stats-mode');
  if (kind === 'level' || kind === 'gold' || kind === 'armor') {
    const cssKind = kind === 'gold' ? 'shop' : kind;
    wrap.classList.add(cssKind);
    title.classList.add(cssKind);
    if (!restoredChoices) {
      queueCombatHaptic('rewardReady');
      if (deferNow) set_PENDING_MODAL_OPEN_AUDIO(kind);
      else { set_PENDING_MODAL_OPEN_AUDIO(null); playRewardModalAudio(kind); }
    }
  }

  if (kind === 'level') {
    title.textContent = 'УРОВЕНЬ!';
    body.innerHTML = '<p class="modal-hint">Выбери 2 из 4 и подтверди. Повторный тап снимает выбор.</p>';
    const options = restoredChoices || chooseLevelOptions();
    renderLevelChoices(options, body);
  } else if (kind === 'gold') {
    title.textContent = 'МАГАЗИН';
    body.innerHTML = '<p class="modal-hint">Выбери 1 из 3 замен. Бонусы старой вещи снимаются, а не складываются с новой.</p>';
    renderEquipChoices(body, restoredChoices);
  } else if (kind === 'armor') {
    title.textContent = 'УЛУЧШЕНИЕ';
    body.innerHTML = '<p class="modal-hint">Добавь бонус к надетой вещи. Остальное не меняется; полное сравнение — «Подробнее».</p>';
    renderUpgradeChoices(body, restoredChoices);
  } else if (kind === 'stats') {
    title.textContent = 'СВОЙСТВА';
    body.innerHTML = '';
    const summary = document.createElement('div');
    summary.className = 'character-summary';
    renderCharacterSummary(summary);
    body.appendChild(summary);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = 'Закрыть';
    btn.addEventListener('click', () => { if (runId === RUN_ID && S.pendingModal === 'stats') closeModal(); });
    body.appendChild(btn);
  } else if (kind === 'trophy-info') {
    title.textContent = 'ТРОФЕИ';
    const onBoard = S.board.filter(cell => cell.type === 'trophy').length;
    const rem = Math.max(1, S.trophyRemaining);
    let statusTitle = '', statusDesc = '';
    if (onBoard > 0) {
      statusTitle = `Трофей уже на поле (${onBoard})`;
      statusDesc = 'Тапни прямо по трофею на поле — мех вырастет или откроется новый, а враги при этом не походят.';
    } else if (S.difficulty === 0) {
      statusTitle = 'На Лёгкой сложности не появляются';
      statusDesc = 'Выбери «Нормальный» или выше перед рейдом, чтобы получать трофеи и качать мехов.';
    } else if (S.trophiesGenerated >= MAX_TROPHIES_PER_RUN) {
      statusTitle = `Лимит забега исчерпан (${MAX_TROPHIES_PER_RUN}/${MAX_TROPHIES_PER_RUN})`;
      statusDesc = 'За один рейд появляется максимум 3 трофея. Следующие ждут в новом забеге.';
    } else if (!trophyEligible()) {
      statusTitle = 'Все доступные мехи максимальны';
      statusDesc = 'Открывать и повышать больше некого — все мехи достигли предела уровня.';
    } else {
      const prefix = S.mode === 'sprint' && S.trophyRemaining > 0 ? '≥' : '';
      statusTitle = `До следующего трофея: ${prefix}${rem}`;
      statusDesc = `Столько особых врагов нужно одолеть. Забрано в этом рейде: ${S.trophiesThisRun || 0} (появлений: ${S.trophiesGenerated}/${MAX_TROPHIES_PER_RUN}). Интервал 20–30 переносится между забегами.`;
    }
    body.innerHTML =
      `<div class="trophy-info-hero">`
      + `<img class="trophy-info-img" src="${TROPHY_IMAGE}" alt="" draggable="false">`
      + `<div class="trophy-info-copy"><b>${statusTitle}</b><p>${statusDesc}</p></div>`
      + `</div>`
      + `<div class="stats-section-label">Что значат символы на значке</div>`
      + `<div class="stats-grid-2 trophy-legend-grid">`
      + `<div class="stats-tile"><span><b>15</b> / <b>≥15</b></span><small>Особых врагов до трофея</small></div>`
      + `<div class="stats-tile"><span><b>★</b></span><small>Трофей на поле — тапни его!</small></div>`
      + `<div class="stats-tile"><span><b>3/3</b></span><small>Лимит появлений за забег</small></div>`
      + `<div class="stats-tile"><span><b>—</b> / <b>✕</b></span><small>Лёгкий режим / макс. рост</small></div>`
      + `</div>`
      + `<div class="trophy-info-note">`
      + `<p><b>Зачем нужны:</b> открывают новых мехов и повышают их уровень до 10 (новые пассивы, слоты модулей и пересадка пилотов с 5 ур.).</p>`
      + `<p><b>Как забрать:</b> одиночный тап по трофею на поле — враги при этом <b>не ходят</b>.</p>`
      + `</div>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = 'Понятно';
    btn.addEventListener('click', () => { if (runId === RUN_ID && S.pendingModal === 'trophy-info') closeModal(); });
    body.appendChild(btn);
  } else if (kind === 'gameover') {
    title.textContent = S.won ? 'ПОБЕДА!' : 'РЕЙД ОКОНЧЕН';
    wrap.classList.add('gameover');
    body.innerHTML = `<p class="modal-hint">${S.won ? 'Спринт пройден: 100 ходов!' : 'Герой погиб на ходу <strong>' + S.turn + '</strong>'}</p>`;
    const actions = document.createElement('div'); actions.className = 'gameover-actions';
    const picker = document.createElement('button'); picker.type = 'button'; picker.id = 'gameover-picker'; picker.className = 'btn'; picker.textContent = 'К выбору меха';
    const current = () => runId === RUN_ID && finishedRunView() && el('gameover-picker') === picker;
    bindReadOnlyDismiss(picker, () => { if (current()) leaveFinishedRun(); });
    const exit = document.createElement('button'); exit.type = 'button'; exit.id = 'gameover-close'; exit.className = 'btn secondary'; exit.textContent = 'Закрыть Mini App'; exit.hidden = !TELEGRAM_APP;
    bindReadOnlyDismiss(exit, () => { if (current() && !exit.hidden && !exit.disabled) requestTelegramClose(); });
    actions.appendChild(picker); actions.appendChild(exit); body.appendChild(actions);
    const saveNote = document.createElement('p'); saveNote.id = 'run-save-status'; saveNote.className = 'save-note';
    saveNote.setAttribute('role', 'status'); saveNote.setAttribute('aria-live', 'polite'); saveNote.textContent = RUN_SAVE_STATUS.message;
    saveNote.hidden = !['unavailable', 'invalid', 'conflict'].includes(RUN_SAVE_STATUS.state); body.appendChild(saveNote);
    const historyNote = document.createElement('p'); historyNote.id = 'run-history-status'; historyNote.className = 'save-note';
    historyNote.setAttribute('role', 'status'); historyNote.setAttribute('aria-live', 'polite'); historyNote.textContent = HISTORY_STATUS.message;
    body.appendChild(historyNote);
    const telegramNote = document.createElement('p'); telegramNote.id = 'run-telegram-status'; telegramNote.className = 'telegram-status';
    telegramNote.setAttribute('role', 'status'); telegramNote.setAttribute('aria-live', 'polite'); telegramNote.hidden = true; body.appendChild(telegramNote);
    const stats = document.createElement('div'); stats.className = 'stats-grid';
    stats.innerHTML = `<div><span class="result-glyph">${raidModuleIcon('slash')}</span><small>убито врагов</small><strong>${S.skullsKilled}</strong></div>
        <div><span class="result-glyph">${raidModuleIcon('enchant')}</span><small>максимальный уровень</small><strong>${S.maxLevel}</strong></div>
        <div><span class="result-glyph">${raidModuleIcon('goldtouch')}</span><small>золота собрано</small><strong>${S.goldEarned}</strong></div>
        <div><span class="result-glyph">${raidItemIcon('accessory')}</span><small>трофеев забрано</small><strong>${S.trophiesThisRun || 0}</strong></div>`;
    body.appendChild(stats);
    const history = document.createElement('button'); history.type = 'button'; history.className = 'btn secondary'; history.textContent = 'Рекорды и статистика';
    bindReadOnlyDismiss(history, () => { if (current()) openRunRecords(); });
    const achievements = document.createElement('button'); achievements.type = 'button'; achievements.className = 'btn secondary'; achievements.textContent = 'Достижения';
    bindReadOnlyDismiss(achievements, () => { if (current()) openAchievements(); });
    const restart = document.createElement('button'); restart.type = 'button'; restart.id = 'gameover-restart'; restart.className = 'btn secondary'; restart.textContent = '↻ Ещё раз';
    bindReadOnlyDismiss(restart, () => { if (current()) requestNewGame(); });
    body.appendChild(history); body.appendChild(achievements); body.appendChild(restart);
    // The default action leaves the result; Enter must never auto-restart.
    picker.focus?.({ preventScroll: true });
    syncTelegramChrome();
  }
  // An asynchronous reward may arrive while the transient settings are up.
  // Hand focus to its real choice, never keep it inside a now-hidden panel.
  if (hadSettings) body.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  queueRunSave();
}

export function closeModal() {
  if (MODAL_REVEAL_TIMER) { clearTimeout(MODAL_REVEAL_TIMER); set_MODAL_REVEAL_TIMER(0); }
  set_PENDING_MODAL_OPEN_AUDIO(null);
  const wrap = el('modal');
  if (wrap) wrap.classList.remove('show', 'modal-deferred');
  S.pendingModal = null;
  const runId = RUN_ID;
  setTimeout(() => { if (runId === RUN_ID) resumeRewards(); }, 80);
  queueRunSave();
}
export function resumeRewards() {
  if (S.pendingModal || S.over || !ownsRunSlot()) return;
  if (S.rewardMenus.length) openModal(S.rewardMenus.shift());
  else { checkLevelUp(); checkGoldBox(); checkUpgradeBar(); }
  drainArrivals();
  if (!S.resolving && !S.pendingModal && !S.over) checkTrophy();
  saveRun();
}

// Finished results are navigation, NOT a mandatory reward or surrender.
export function finishedRunView() {
  return !!S?.over && S.pendingModal === 'gameover' && telegramLayer('modal') && !pickerOpen
    && !UPDATES_OPEN && !HISTORY_OPEN && !NEW_RUN_REQUEST && !TELEGRAM_EXIT
    && !['menu-modal', 'help-modal'].some(telegramLayer);
}
export function leaveFinishedRun() {
  if (!finishedRunView() || !el('class-picker')) return false;
  // Do not use closeModal/resumeRewards: the terminal receipt, pending
  // history retry, S.over and every combat/RNG value stay exactly as earned.
  S.pendingModal = null;
  if (MODAL_REVEAL_TIMER) { clearTimeout(MODAL_REVEAL_TIMER); set_MODAL_REVEAL_TIMER(0); }
  el('modal').classList.remove('show', 'modal-deferred');
  showClassPicker();
  el('picker-title')?.focus();
  syncTelegramChrome();
  return true;
}
export function initFinishedRunNavigation() {
  const wrap = el('modal'); if (!wrap) return;
  wrap.addEventListener('keydown', event => {
    if (!finishedRunView()) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); leaveFinishedRun(); return; }
    if (event.key !== 'Tab') return;
    const controls = [...wrap.querySelectorAll('button:not(:disabled)')].filter(node => !node.hidden);
    const first = controls[0], last = controls[controls.length - 1];
    if (!controls.includes(document.activeElement) || event.shiftKey && document.activeElement === first || !event.shiftKey && document.activeElement === last) {
      event.preventDefault(); (event.shiftKey ? last : first)?.focus();
    }
  });
  document.addEventListener('focusin', event => {
    if (finishedRunView() && !wrap.contains(event.target)) el('gameover-picker')?.focus({ preventScroll: true });
  });
  for (const kind of ['click', 'pointerdown']) document.addEventListener(kind, event => {
    if (finishedRunView() && !wrap.contains(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
}

// --- особые черепа: особенности по тапу на спец/босс ---
// Спец-череп — элитность ×2/×2/×4 (оригинал); босс — ×3/×3/×6.
// Сбор особого продвигает трофейный счётчик; выпадение — клеткой на поле.
// Особенности спец/босс черепа: тап по нему (без драга).
export function specialTypeName(skull) {
  const t = skull && skull.type;
  if (skull && skull.boss) return 'Титан';
  if (t && ENEMY_FEATS[t]) return ENEMY_FEATS[t].name;
  return 'Особый враг';
}

export function showSkullModal(skull) {
  closeGameSettings(false);
  const runId = RUN_ID;
  const wrap = el('modal');
  const title = el('modal-title');
  const body = el('modal-body');
  if (!wrap || !body) return;
  S.pendingModal = 'skull';
  const boss = !!skull.boss;
  wrap.classList.remove('level', 'shop', 'armor', 'trophy', 'gameover', 'skull');
  resetModalScroll();
  wrap.className = 'modal show skull';
  title.className = 'modal-title skull';
  title.textContent = skull.phylactery ? 'ФИЛАКТЕРИЙ ЛИЧА' : boss ? 'БОСС · ТИТАН' : ('ОСОБЫЙ · ' + specialTypeName(skull).toUpperCase());
  body.innerHTML = '';

  if (skull.phylactery) {
    const art = document.createElement('div');
    art.className = 'phylactery-modal-art'; art.setAttribute('role', 'img'); art.setAttribute('aria-label', 'Золотой филактерий со зловещей душой Лича');
    art.innerHTML = tileSymbol({ type: 'skull', skull: { phylactery: true } }); body.appendChild(art);
  } else {
    const img = document.createElement('img');
    img.className = 'skull-feat-art';
    img.src = raidPortrait(skull);
    img.dataset.portrait = raidPortraitKey(skull);
    img.alt = boss ? 'Босс: Титан' : ('Особый противник: ' + specialTypeName(skull));
    body.appendChild(img);
  }

  const stats = document.createElement('p');
  stats.className = 'skull-feat-stats';
  const cd = skull.countdown > 0 ? ` · ⏱ ${skull.countdown}` : '';
  stats.innerHTML = skull.phylactery
    ? '<b>Возродится в конце следующего хода, если не собрать</b>'
    : `<b>Атака ${skull.atk}</b> · <b>Броня ${skull.def}</b> · <b>HP ${skull.hp}</b>${cd}`;
  body.appendChild(stats);
  if (ELEMENTAL_COMBAT) {
    const elements = document.createElement('p');
    elements.className = 'save-note';
    elements.textContent = 'Стихия: ' + combatElementLabel(skull) + (boss ? '. Множитель каждого меча — среднее по двум стихиям.' : '. Вклад каждого меча/стрелы: ×1,25 / ×1 / ×0,75.');
    body.appendChild(elements);
  }

  const feats = document.createElement('div');
  feats.className = 'skull-feat-list';
  const items = skull.phylactery
    ? ['Филактерий притворяется монетой и спокойно входит в цепочку монет.', 'В следующем ходу собери цепочку из 3 или более монет вместе с филактерием.', 'Не успеешь до конца хода — Лич воскреснет. Соберёшь филактерий — Лич побеждён окончательно и принесёт награду особого.']
    : boss
    ? ['Титан — босс: никаких хитрых фокусов, зато атака ×3, броня ×3 и HP ×6 от обычных врагов.',
       'Голая мощь и толстенная броня (минимум 1); изъян меха «Громкий» накидывает ему ещё +5% HP.',
       ELEMENTAL_COMBAT ? 'Титан одинаково суров к любому пилоту — никому поблажек не делает.' : 'Портрет Титана не назначает ему стихию или скрытую способность.']
    : (skull.type && ENEMY_FEATS[skull.type] ? ENEMY_FEATS[skull.type].feats : ['Особенность особого врага.', 'Броня не ниже 1.', 'Убийства особых врагов приближают трофей.']);
  items.forEach(text => {
    const li = document.createElement('div');
    li.className = 'skull-feat-line';
    li.textContent = text;
    feats.appendChild(li);
  });
  body.appendChild(feats);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.textContent = 'Понятно';
  bindReadOnlyDismiss(btn, () => { if (runId === RUN_ID && S.pendingModal === 'skull') closeModal(); });
  body.appendChild(btn);
}

// Trophy generation belongs to SPECIAL COLLECTION, not a turn-end modal.
// First profile value is 0 (one eligible kill); later intervals are 20..30.
// Three GENERATED trophies per run, irrespective of whether they are claimed.
export function trophyEligible() {
  return S.classId !== 'adventurer' && classLevelOf(S.classId) < 10
    || CLASSES.some(cls => cls.id !== 'adventurer' && !isClassUnlocked(cls.id));
}
export function readTrophyRemaining() {
  try {
    const value = Number(profileStorage.getItem('raid:trophyRemaining'));
    return Number.isFinite(value) ? Math.max(0, Math.min(30, Math.trunc(value))) : 0;
  } catch (e) { return 0; }
}
export function saveTrophyRemaining() {
  try { profileStorage.setItem('raid:trophyRemaining', String(S.trophyRemaining)); } catch (e) {}
  scheduleCloudProfileSync();
}
export function advanceTrophyAt(slot) {
  let created = false;
  if (S.difficulty === 0) return;
  if (S.mode !== 'sprint' || randInt(0, 100, 0) < 50) S.trophyRemaining--;
  if (S.trophyRemaining < 1) {
    if (S.trophiesGenerated < MAX_TROPHIES_PER_RUN && trophyEligible()) {
      S.trophyRemaining = randInt(20, 30, 0);
      S.trophiesGenerated++;
      created = true;
      // Own SVG, but preserve SetType's numeric appearance draw.
      S.board[slot] = { type: 'trophy', appearance: randInt(0, 7, 0) };
      queueCombatHaptic('trophySpawn');
    } else S.trophyRemaining = 0;
  }
  saveTrophyRemaining();
  return created;
}
export function computeTrophyOutcome() {
  const id = S.classId, level = classLevelOf(id);
  if (id !== 'adventurer' && level < 10 && randInt(0, 1, 5) !== 0) return levelOutcome(id, level);
  const locked = CLASSES.filter(cls => !isClassUnlocked(cls.id)).sort((a, b) => a.native - b.native);
  if (locked.length) {
    const cls = locked[randInt(0, locked.length - 1, 5)];
    return { kind: 'unlock', clsId: cls.id, text: '✨ Мех «' + cls.name + '» разблокирован! (ур. 1)' };
  }
  if (level < 10) return levelOutcome(id, level);
  // Never level a different, already unlocked class as a fallback.
  return { kind: 'none', clsId: null, text: '🏆 Трофей собран; текущий мех уже на уровне 10.' };
}
export function levelOutcome(id, level) {
  return { kind: 'levelup', clsId: id,
    text: '⬆ Мех «' + CLASS_BY_ID[id].name + '» поднялся на ур. ' + Math.min(10, level + 1) + '!' };
}
export function checkTrophy() {
  return S.board.flatMap((cell, slot) => cell.type === 'trophy' && !cell.frozen && !cell.matched ? [slot] : []);
}
export function claimTrophy(slot) {
  if (!S || UPDATES_OPEN || HISTORY_OPEN || RETUNE_DRAFT || S.over || S.resolving || S.pendingModal || !Number.isInteger(slot) || !ownsRunSlot()) return false;
  const cell = S.board[slot];
  if (!cell || cell.type !== 'trophy' || cell.frozen || cell.matched) return false;
  // Outcome draws happen on the tap, so class state may change between drops.
  const outcome = computeTrophyOutcome();
  if (outcome.kind === 'unlock') { unlockClass(outcome.clsId); S.unlocksThisRun++; }
  else if (outcome.kind === 'levelup') levelUpClass(outcome.clsId);
  S.trophiesThisRun++;
  clearChain();
  withResourceBatch(() => {
    matchCell(slot, { reward: false });
    compactBoardAndRefill();
    markExistingSkullsOld();
    if (!hasLegalChain(S.board)) ensureChainable();
  });
  flash(outcome.text); log(outcome.text);
  renderBoard(); renderHUD(); audioLevel(); saveRun();
  return true;
}

export function chooseLevelOptions() {
  const owned = S.skills, sprint = S.mode === 'sprint';
  const upgradable = owned.filter(id => id !== 'wish' && (S.skillLevels[id] || 1) < 10);
  const cls = CLASS_BY_ID[S.classId];
  const ordered = activeSkillDefinitions().slice().sort((a, b) => a.native - b.native);
  const allowed = new Set(classSkillPool());
  let pool = ordered.filter(skill => owned.length === 4 ? owned.includes(skill.id)
    : allowed.has(skill.id)).map(skill => skill.id);
  pool = pool.filter(id => !(owned.includes(id) && (sprint || id === 'wish' || (S.skillLevels[id] || 1) >= 10))
    && !S.usedSkillIds[id] && !(sprint && id === 'trap')
    && !(S.mode === 'pretzel' && ['teleport', 'chamber'].includes(id)));
  const count = Math.min(owned.length === 3 && (sprint || !upgradable.length) ? 1 : 2, pool.length);
  const options = [];
  for (let n = 0; n < count && pool.length; n++) {
    // The class-first override happens AFTER the SKILL draw. The drawn
    // candidate is not removed when a different first skill replaces it.
    let id = pool[randInt(0, pool.length - 1, 3)];
    const first = cls.uniqueSkill;
    if (!n && S.hero.level === 2 && cls.id !== 'adventurer' && !(sprint && first === 'wish')) id = first;
    options.push(prepareSkillOption(id));
    if (!n && owned.length === 3 && !owned.includes(id)) {
      pool = sprint ? [] : ordered.filter(skill => upgradable.includes(skill.id)).map(skill => skill.id);
    } else pool = pool.filter(value => value !== id);
  }
  const statOrder = ['strength', 'dexterity', 'vitality', 'luck', 'damage', 'defense', 'health', 'charisma'];
  const stats = statOrder.map(id => STATS.find(stat => stat.id === id)).filter(stat =>
    !(S.mode === 'pretzel' && stat.id === 'health')
    && !(stat.id === 'charisma' && ['xp', 'shield', 'potion', 'coin'].every(type => bonusPct(type) >= 100)));
  while (options.length < 4) options.push(stats.splice(randInt(0, stats.length - 1, 3), 1)[0]);
  return options;
}

export function renderLevelChoices(options, body) {
  S.menuCandidates = options;
  const runId = RUN_ID;
  const grid = document.createElement('div');
  grid.className = 'lv-grid';
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Два улучшения уровня');
  const picked = new Set(S.levelDraft);
  let committed = false;
  const actions = document.createElement('div');
  actions.className = 'lv-actions';
  const choiceRow = document.createElement('div');
  choiceRow.id = 'level-choice-status';
  choiceRow.className = 'lv-status';
  choiceRow.setAttribute('role', 'status');
  choiceRow.setAttribute('aria-live', 'polite');
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'btn lv-confirm';
  confirm.textContent = 'Подтвердить';
  confirm.setAttribute('aria-describedby', 'level-choice-status');

  function isCurrent() {
    return !committed && runId === RUN_ID && !S.over && ownsRunSlot()
      && S.pendingModal === 'level' && S.menuCandidates === options;
  }
  function mark() {
    choiceRow.textContent = `Выбрано ${picked.size} из 2`;
    confirm.disabled = picked.size !== 2;
    S.levelDraft = [...picked];
    grid.querySelectorAll('.lv-card').forEach((node, i) => {
      const selected = picked.has(i);
      node.classList.toggle('picked', selected);
      node.setAttribute('aria-pressed', String(selected));
      node.disabled = picked.size === 2 && !selected;
    });
  }
  confirm.addEventListener('click', () => {
    if (!isCurrent() || picked.size !== 2) return;
    committed = true;
    confirm.disabled = true;
    // Only the final draft is applied, once, in its selection order.
    picked.forEach(idx => {
      const option = options[idx];
      if (STATS.includes(option)) option.apply();
      else installSkillOption(option);
    });
    S.hero.xpNext = 100;
    closeModal(); renderBoard(); renderHUD(); audioCheck(); saveRun();
  });

  options.forEach((opt, i) => {
    const isStat = STATS.includes(opt);
    const isUpgrade = !!opt.upgrade;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lv-card ' + (isStat ? 'lv-stat' : 'lv-skill');
    if (isUpgrade) {
      const sk = opt.skill || SKILL_BY_ID[opt.id] || {};
      const lvl = (S.skillLevels && S.skillLevels[opt.id]) || 1;
      btn.innerHTML = `<span class="lv-icon-box"><span class="lv-icon">${raidModuleIcon(opt.id)}</span><span class="lv-corner">${lvl}→${lvl + 1}</span></span>
        <span class="lv-body">
          <span class="lv-row"><span class="lv-name">${sk.name || opt.id} +</span><span class="lv-cool">Улучшение</span></span>
          <span class="lv-desc">Уровень ${lvl} → ${Math.min(10, lvl + 1)}, кулдаун −1</span>
        </span>`;
    } else if (isStat) {
      const lines = (opt.effects ? opt.effects() : []).map(e => `<span class="lv-line">${e}</span>`).join('');
      btn.innerHTML = `<span class="lv-chip" style="color:${opt.color}">${opt.chip}</span>
        <span class="lv-body">
          <span class="lv-name">+ ${opt.name}</span>
          <span class="lv-desc">${opt.desc || ''}</span>
          <span class="lv-effs">${lines}</span>
        </span>`;
    } else {
      btn.innerHTML = `<span class="lv-icon-box"><span class="lv-icon">${raidModuleIcon(opt.id)}</span><span class="lv-corner">${opt.level}</span></span>
        <span class="lv-body">
          <span class="lv-row"><span class="lv-name">${opt.name}</span><span class="lv-cool">${opt.duration > 0 ? 'Кулдаун: ' + (opt.duration - S.quicken - (S.skills.length === 3 && hasPerk('Cunning') ? 1 : 0)) : 'Одноразовый'}</span></span>
          <span class="lv-desc">${opt.desc}</span>
        </span>`;
    }
    btn.addEventListener('click', () => {
      if (!isCurrent()) return;
      if (picked.has(i)) picked.delete(i);
      else {
        if (picked.size >= 2) return;
        picked.add(i);
        audioPick();
      }
      mark();
      saveRun();
    });
    grid.appendChild(btn);
  });
  body.appendChild(grid);
  actions.appendChild(choiceRow);
  actions.appendChild(confirm);
  body.appendChild(actions);
  mark();
}

// I1: Game+c358+4*n addresses slots, counters, flags and a life-leech label,
// NOT the set of owned skill IDs. classic-memory-v1 is an explicit policy:
// zero fresh/padding bytes, retain label geometry across same-page new games.
// Evidence/limits: LUNAPARK §7, cdriper/DungeonRaid 6c098c1 (field layout),
// coolking70/DungeonRaid a708df8 (first 12 words). No foreign renderer/assets.
// Return a zero/nonzero EQUIVALENCE word; pointers, RGB and UV use 1, never a
// fabricated native address/texture. A supplied raw fixture bypasses this model.
export function classicScrollWord(n, state = S) {
  if (!Number.isInteger(n) || n < 0 || n >= 42 || !state || !Array.isArray(state.skills)) return null;
  if (n < 4) return state.skills[n] ? 1 : 0;
  if (n === 4) return state.skills.length;
  if (n < 10) {
    const keys = ['potion', 'xp', 'coin', 'shield', 'sword'];
    const counts = state.collectionCounts || {};
    const count = key => Object.hasOwn(counts, key) ? counts[key] : 0;
    const value = count(keys[n - 5]), arrows = n === 9 ? count('arrow') : 0;
    return Number.isInteger(value) && value >= 0 && Number.isInteger(arrows) && arrows >= 0
      && value + arrows <= 0x7fffffff ? value + arrows : null;
  }
  if (n === 10) return (state.refillFilter?.enabled ? 1 : 0) | (state.refillFilter?.excludeSwords ? 0x100 : 0)
    | (state.counterattack > 0 ? 0x10000 : 0) | (state.stealActive > 0 ? 0x1000000 : 0);
  if (n === 11) return state.nextTurnFlags?.stealActive > 0 ? 1 : 0;
  const label = state.scrollLeechLabel;
  if (!label || label.version !== 1 || !Number.isInteger(label.number) || label.number < 0 || label.number > 99999
      || typeof label.active !== 'boolean' || typeof label.inFlight !== 'boolean') return null;
  if (n === 12) return label.active ? 1 : 0;
  if (n === 13) return label.number ? 8 : 0;
  const vertex = Math.floor((n - 14) / 5), component = (n - 14) % 5;
  if (component === 2) return 1; // Start sets nonzero RGB for every vertex; fading only changes alpha.
  if (!label.number) return 0;   // Explicit fresh-zero policy until the first positive preview.
  if (component >= 3) return 1; // Every used glyph UV in this range is strictly positive.
  // Only the first six vertices are read. Their layout is: first word,
  // positive number at half scale, final word. Widths are rule data because
  // the erroneous INT comparison observes exactly-zero vertex coordinates.
  const widths = [20,16,20,20,21,20,20,19,19,20];
  const digits = String(label.number).split('').map(digit => widths[Number(digit)] / 2);
  const left = -(38 + 18 + digits.reduce((a,b) => a+b, 0)) / 2;
  const right = left + 38;
  const coordinate = component === 0
    ? [left, right, right, left, right, right + digits[0]][vertex]
    : (vertex === 2 || vertex === 3 ? 0 : -1);
  return coordinate === 0 ? 0 : 1;
}

export function scrollFilterWords() {
  try {
    const raw = S.scrollNativeWords;
    if (raw !== null) {
      if (!raw || typeof raw !== 'object') return null;
      const words = [];
      for (let n = 0; n < 42; n++) {
        if (!Object.hasOwn(raw, n)) return null;
        const word = raw[n]; // Snapshot once; getters cannot change the filter halfway through.
        if (!Number.isInteger(word) || word < -0x80000000 || word > 0xffffffff) return null;
        words.push(word);
      }
      return words;
    }
    if (S.scrollPolicy !== 'classic-memory-v1') return null;
    const words = Array.from({ length: 42 }, (_, n) => classicScrollWord(n));
    return words.every(word => word !== null) ? words : null;
  } catch (e) { return null; } // Malformed external debug/restore data cannot break the shop.
}

export function showScrollLeechLabel(number, inFlight = false) {
  if (!(number > 0)) return;
  clearTimeout(SCROLL_LABEL_TIMER); set_SCROLL_LABEL_TIMER(null);
  set_SCROLL_LABEL_DEADLINE(0);
  S.scrollLeechLabel.number = number;
  S.scrollLeechLabel.active = true;
  S.scrollLeechLabel.inFlight = inFlight;
}
export function fadeScrollLeechLabel(delay = 200) {
  const label = S.scrollLeechLabel;
  if (!label.active || label.inFlight || SCROLL_LABEL_TIMER !== null) return;
  const runId = RUN_ID;
  // Our arrival-order C2 policy: a cancelled preview or settled healing fades
  // for 200ms. Native frame/flight races are not claimed as bit-exact timing.
  set_SCROLL_LABEL_DEADLINE(Date.now() + delay);
  set_SCROLL_LABEL_TIMER(setTimeout(() => {
    if (runId !== RUN_ID || S.scrollLeechLabel !== label) return;
    label.active = false; set_SCROLL_LABEL_TIMER(null); set_SCROLL_LABEL_DEADLINE(0);
    queueRunSave();
  }, delay));
}
export function updateScrollLeechPreview() {
  const effective = effectiveChain(S.selected);
  const skull = effective.some(slot => S.board[slot].type === 'skull' && !isPhylacteryCell(S.board[slot]));
  const swords = effective.reduce((sum, slot) => sum + (S.board[slot].broken ? 0 : swordWeight(S.board[slot])), 0);
  const damage = (skull ? baseDamage() : 0) + S.hero.weaponDamage * swords * (S.swordBoost > 0 ? 2 : 1);
  const number = Math.floor(Math.fround(damage * Math.fround(S.leech)));
  if (number > 0) showScrollLeechLabel(number);
  else fadeScrollLeechLabel();
}

export function noteCompatibility(message) {
  if (!S.compatibilityNotices.includes(message)) S.compatibilityNotices.push(message);
}
export function makeShopOffers() {
  const options = drawItemSlots(3, 2, makeItem);
  if (random(2) >= (clsRace() === 'Sauren' ? .5 : .25)) return options;
  const item = options[randInt(0, 2, 2)];
  const exempt = random(2) < Math.fround(.1);
  const ordered = ALL_SKILLS.slice().sort((a, b) => a.native - b.native)
    .filter(skill => skill.id !== 'wish' && !(S.mode === 'pretzel' && skill.id === 'chamber'));
  // The exemption MUST NOT even read memory. Otherwise snapshot either a
  // complete supplied fixture or the named classic model, never a mix of both.
  const words = exempt ? null : scrollFilterWords();
  if (!exempt && !words) {
    item.scrollBlocked = true;
    noteCompatibility('I1: свиток пропущен — нет полных достоверных данных фильтра.');
    return options;
  }
  const eligible = ordered.filter(skill => (exempt || words[skill.native] === 0)
    && isSkillUnlocked(skill.id) && canActivateSkill(skill.id));
  if (!eligible.length) {
    // Native draws before indexing its empty vector. Consume that ITEM call,
    // but skip the unsafe access and keep all three equipment choices usable.
    random(2);
    item.scrollBlocked = true;
    noteCompatibility('I1: пустой набор кандидатов свитка; покупка предмета доступна.');
    return options;
  }
  item.scroll = prepareSkillOption(eligible[randInt(0, eligible.length - 1, 2)].id);
  // A scroll is a fresh skill template, even if that skill is already owned.
  item.scroll.level = S.mode === 'sprint' ? 5 : 1;
  item.scroll.duration = (item.scroll.id === 'wish' ? -1 : item.scroll.cooldown) - (S.mode === 'sprint' ? 4 : 0);
  item.scroll.charge = item.scroll.duration;
  item.scroll.upgrade = false;
  return options;
}
export function castPurchasedScroll(scroll) {
  if (clsRace() === 'Sauren') queueAchievement(49, 2);
  const continuedAction = S.resolving, continuation = AFTER_ARRIVALS;
  S.resolving = true;
  // Do not call activateSkill: no owned cooldown, slot or Dragonkin hook.
  // Do not replace AFTER_ARRIVALS: it may be the suspended enemy volley.
  withResourceBatch(() => {
    applySkill(scroll.id);
    if (S.board.some(cell => !cell || cell.type === 'empty')) compactBoardAndRefill();
    if (!S.actionCommitted) markExistingSkullsOld();
    if (!hasLegalChain(S.board)) ensureChainable();
  });
  if (!continuedAction && !continuation) continueAfterRewards({ phase: 'skill' });
}
export function purchaseShopItem(index) {
  if (!S || S.pendingModal !== 'gold' || !Number.isInteger(index) || !ownsRunSlot()) return false;
  const item = S.menuCandidates[index];
  if (!item || !itemSlotById(item.slot)) return false;
  equipItem(item); // Recompute BEFORE scroll activation.
  closeModal();   // Remove the shop BEFORE Enchant can open another menu.
  if (item.scroll) castPurchasedScroll(item.scroll);
  renderBoard(); renderHUD(); audioCheck(); saveRun();
  return true;
}
export function appendEquipmentChoices(body, grid) {
  const summaryBtn = document.createElement('button');
  summaryBtn.type = 'button';
  summaryBtn.className = 'btn secondary shop-summary-toggle';
  summaryBtn.textContent = 'Персонаж';
  summaryBtn.setAttribute('aria-controls', 'equipment-summary');
  summaryBtn.setAttribute('aria-expanded', 'false');
  const detailsBtn = document.createElement('button');
  detailsBtn.type = 'button'; detailsBtn.className = 'btn secondary reward-details-toggle';
  detailsBtn.textContent = 'Подробнее'; detailsBtn.setAttribute('aria-label', 'Полные параметры до и после');
  detailsBtn.setAttribute('aria-controls', 'equipment-choices'); detailsBtn.setAttribute('aria-expanded', 'false');
  grid.id = 'equipment-choices';
  detailsBtn.addEventListener('click', () => {
    const show = detailsBtn.getAttribute('aria-expanded') !== 'true';
    grid.querySelectorAll('.item-state').forEach(node => { node.hidden = !show; });
    detailsBtn.setAttribute('aria-expanded', String(show));
    detailsBtn.setAttribute('aria-label', show ? 'Свернуть полное сравнение' : 'Полные параметры до и после');
    detailsBtn.textContent = show ? 'Свернуть' : 'Подробнее';
  });
  const toolbar = document.createElement('div'); toolbar.className = 'reward-toolbar';
  toolbar.appendChild(summaryBtn); toolbar.appendChild(detailsBtn);
  const summary = document.createElement('div');
  summary.id = 'equipment-summary';
  summary.className = 'character-summary';
  summary.hidden = true;
  renderCharacterSummary(summary);
  summaryBtn.addEventListener('click', () => {
    const show = summary.hidden;
    summary.hidden = !show;
    grid.hidden = show;
    detailsBtn.hidden = show;
    summaryBtn.setAttribute('aria-expanded', String(show));
    summaryBtn.textContent = show ? 'К выбору' : 'Персонаж';
  });
  body.appendChild(toolbar);
  body.appendChild(grid);
  body.appendChild(summary);
}
export function renderEquipChoices(body, restoredChoices = null) {
  const options = restoredChoices || makeShopOffers();
  S.menuCandidates = options;
  const grid = document.createElement('div');
  grid.className = 'shop-grid';
  options.forEach((item, index) => {
    const equipped = S.equipment.find(entry => entry.slot === item.slot);
    const changes = itemChanges(equipped, item).map(change =>
      `<span class="item-change ${change.after > change.before ? 'better' : 'worse'}">${change.text}</span>`).join('');
    const scroll = item.scroll
      ? `<span class="shop-scroll">Свиток: ${item.scroll.name} — разово при покупке</span><span class="shop-preview">${item.scroll.desc}</span>`
      : item.scrollBlocked ? '<span class="shop-compatibility">Свиток пропущен: нет подходящего навыка или полных данных фильтра (I1).</span>' : '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'shop-item';
    btn.dataset.slot = item.slot;
    btn.innerHTML = `<span class="shop-icon">${raidItemIcon(item.slot, item)}</span><span class="shop-body">
      <span class="shop-slot">${item.slotName} · замена</span><span class="shop-name">${item.name}</span>
      <span class="shop-current">Вместо: ${equipped.name}</span>
      <span class="item-state item-before" hidden><span class="item-state-title">Сейчас: ${equipped.name}</span><span class="item-mods">${itemModsText(equipped)}</span></span>
      <span class="item-state item-after" hidden><span class="item-state-title">После замены:</span><span class="item-mods">${itemModsText(item)}</span></span>
      ${changes}${scroll}</span>`;
    btn.addEventListener('click', () => { if (S.menuCandidates === options) purchaseShopItem(index); });
    grid.appendChild(btn);
  });
  // Three equipment choices; the fourth is always inert, never a stat scroll.
  const empty = document.createElement('div');
  empty.className = 'shop-item shop-empty';
  empty.hidden = true; // Keep the inert fourth slot, not its decorative height.
  empty.setAttribute('aria-hidden', 'true');
  grid.appendChild(empty);
  appendEquipmentChoices(body, grid);
}

export function upgradeCapNote(key, delta) {
  if (key === 'quicken') return ' · МАКС (−1 КД)';
  if (key === 'leech') {
    const after = Math.min(25, Math.round((S.leech + delta) * 100));
    return after >= 25 ? ' · всего 25%/25% (МАКС)' : ` · всего ${after}%/25%`;
  }
  if (key === 'pierce') {
    const after = Math.min(95, Math.round((S.pierce + delta) * 100));
    return after >= 95 ? ' · всего 95%/95% (МАКС)' : ` · всего ${after}%/95%`;
  }
  if (key === 'durability') {
    const after = Math.min(95, Math.round((S.durability + delta) * 100));
    return after >= 90 ? ` · всего ${after}%/90% (МАКС)` : ` · всего ${after}%/90%`;
  }
  if (['goldPerCoin', 'xpPerSkull', 'upgradePerShield'].includes(key)) {
    const after = resourceYield(S[key] + delta);
    return after >= 4 ? ' · всего 4.00/4 (МАКС)' : ` · всего ${after.toFixed(2)}/4`;
  }
  return '';
}

export function renderUpgradeChoices(body, restoredChoices = null) {
  const options = restoredChoices || drawItemSlots(4, 4, makeUpgradeOffer);
  S.menuCandidates = options;
  const grid = document.createElement('div');
  grid.className = 'lv-grid';
  options.forEach(opt => {
    const item = S.equipment.find(entry => entry.slot === opt.slot);
    const upgraded = { ...item, mods: { ...item.mods } };
    addItemModifier(upgraded, opt.key, opt.value); // Preview only; never mutate worn gear.
    const capHint = upgradeCapNote(opt.key, opt.value);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lv-card lv-stat';
    btn.dataset.slot = opt.slot;
    btn.dataset.modifier = opt.key;
    btn.innerHTML = `<span class="lv-chip">${raidItemIcon(opt.slot, item)}</span>
      <span class="lv-body">
        <span class="lv-name">${opt.slotName} · ${item.name}</span>
        <span class="item-state item-before" hidden><span class="item-state-title">Сейчас на предмете:</span><span class="item-mods">${itemModsText(item)}</span></span>
        <span class="item-state item-after" hidden><span class="item-state-title">После улучшения:</span><span class="item-mods">${itemModsText(upgraded)}</span></span>
        <span class="lv-effs"><span class="lv-line item-change better">${opt.name}: ${opt.comparison} (+${itemNumber(opt.key, opt.value)})${capHint}</span><span class="lv-line">${opt.desc}</span></span>
      </span>`;
    btn.addEventListener('click', () => {
      if (S.pendingModal !== 'armor' || S.menuCandidates !== options || !ownsRunSlot()) return;
      applyUpgradeOffer(opt);
      closeModal(); renderBoard(); renderHUD(); audioCheck(); saveRun();
    });
    grid.appendChild(btn);
  });
  appendEquipmentChoices(body, grid);
}

// The checks also accept manually injected full bars from the debug API.
// Actual resource events cross/pay immediately in addResource above.
export function checkLevelUp() {
  if (S.pendingModal || S.over || S.hero.xp < 100) return;
  S.hero.xp %= 100;
  levelReached(S);
  requestRewardMenu('level');
}
export function checkGoldBox() {
  if (S.pendingModal || S.over || S.hero.gold < GOLD_BOX_MAX) return;
  S.hero.gold %= GOLD_BOX_MAX;
  requestRewardMenu('gold');
}
export function checkUpgradeBar() {
  if (S.pendingModal || S.over || S.upgradeBar < UPGRADE_BAR_MAX) return;
  S.upgradeBar %= UPGRADE_BAR_MAX;
  requestRewardMenu('armor');
}

export function gameOver() {
  if (S.over) return;
  queueAchievement(67);
  S.over = true;
  S.resolving = false;
  S.actionCommitted = false;
  S.arrivals = [];
  S.rewardMenus = [];
  set_AFTER_ARRIVALS(null); set_SCHEDULED_STEP(null);
  clearTimeout(ACTION_TIMER); set_ACTION_TIMER(null);
  saveRun();
  audioGameOver();
  const runId = RUN_ID;
  setTimeout(() => { if (runId === RUN_ID) openModal('gameover'); }, 600);
}

// --- special-ability helpers -------------------------------------------------
// Match adjacent non-skulls in column order. matchCell's shared seen-set
// terminates potion recursion and prevents overlaps from awarding twice.
export function collectBlastResources(idx) {
  return withResourceBatch(() => {
    const x = idx % COLS, y = Math.floor(idx / COLS);
    for (let col = Math.max(0, x - 1); col <= Math.min(COLS - 1, x + 1); col++) {
      for (let row = Math.max(0, y - 1); row <= Math.min(ROWS - 1, y + 1); row++) {
        const slot = row * COLS + col;
        if (slot !== idx && S.board[slot] && S.board[slot].type !== 'skull') matchCell(slot);
      }
    }
  });
}

// Kamikaze collects adjacent resources (rather than destroying their reward).
// Its timeout additionally halves hero HP; killing it does not hurt the hero.
export function explodeKamikazeCell(idx, hurtHero) {
  if (idx == null || idx < 0 || idx >= CELL_COUNT) return;
  return withResourceBatch(() => {
    if (hurtHero) resetCollectionCounts();
    matchCell(idx, { reward: !hurtHero });
    if (hurtHero) {
      const before = S.hero.hp;
      S.hero.hp = Math.max(1, Math.floor(S.hero.hp / 2));
      floatOn(S.hero.hp - before, 'hurt', '#hud-hp', 'HP');
      log('💠 КА-МИ-КАЗЕ: пол-HP → ' + S.hero.hp);
    }
    audioKill();
  });
}

export function createAlchemistTile() {
  return createNewTile();
}

export function unstableTeleport(idx) {
  // Native filter: normally exclude skulls; only Changeling's mortal enemy
  // excludes swords instead. Treasure Chamber does not override this filter.
  const exclude = clsRace() === 'Changeling' ? 'sword' : 'skull';
  if (exclude === 'sword') queueAchievement(38);
  // Native keeps both bytes until the end-of-turn refill boundary. They are
  // observable by I1 independently of Counterattack and the two Steal flags.
  S.refillFilter.enabled = true;
  S.refillFilter.excludeSwords = exclude === 'sword';
  for (let c = 0; c < COLS; c++) for (let r = ROWS - 1; r >= 0; r--) {
    S.board[r * COLS + c] = createNewTile({ exclude });
  }
  flash(exclude === 'sword' ? '🌀 НЕСТАБИЛЬНЫЙ (смертный враг): поле без мечей!' : '🌀 НЕСТАБИЛЬНЫЙ: поле обновлено');
  log(exclude === 'sword' ? '🌀 Нестабильный (смертный враг): поле без мечей!' : '🌀 Нестабильный: поле обновлено');
}

export function enemyGetAttack(skull) {
  const atk = Math.max(0, skull && skull.atk || 0);
  return clsRace() === 'Elf' && atk > 1 && skull.poison && skull.poison[0] > 0 ? Math.floor(atk / 2) : atk;
}

export function oldSkull(cell) {
  return cell && cell.type === 'skull' && !cell.matched && cell.skull.hp > 0
    && (cell.skull.enteredTurn ?? -1) < S.turn;
}
export function frozenSkull(cell) {
  return !!cell.frozen || !!cell.skull.stunned;
}

// Применение особых способностей спец-черепов (end-of-turn).
export function applySpecialAbilities() {
  return withResourceBatch(runSpecialAbilities);
}

export function runSpecialAbilities() {
  const abilityDone = new Set();
  let unstablePending = false;
  // Original activation order is column-major (x outer, y inner), not
  // row-major: EndOfTurn iterates ColumnSlots() when calling ActivateAbility.
  const activationOrder = [];
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) activationOrder.push(r * COLS + c);
  for (const i of activationOrder) {
    const cell = S.board[i];
    if (!cell || cell.type !== 'skull') continue;
    const s = cell.skull;
    if (!s || s.boss || !s.type || abilityDone.has(s.uid)) continue;
    abilityDone.add(s.uid);
    const t = s.type;
    const roundOrCol = Math.floor(i / COLS);
    const col0 = i % COLS;

    if (t === 3) { // Golden — таймер → 0, исчезает без награды
      s.countdown = (s.countdown || 0) - 1;
      if (s.countdown <= 0) {
        S.board[i] = { type: 'empty' };
        compactBoardAndRefill(); markExistingSkullsOld();
        log('🏆 Золотой исчез');
      }
    } else if (t === 4) { // Healer — 2 раненых (до maxHp) или +1 атака
      const wounded = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        const wc = S.board[j];
        if (wc && wc.type === 'skull' && wc.skull.uid !== s.uid && wc.skull.hp < wc.skull.maxHp) wounded.push(j);
      }
      if (wounded.length > 0) {
        shuffle(wounded).slice(0, 2).forEach(wi => {
          const wc = S.board[wi];
          const before = wc.skull.hp;
          wc.skull.hp = wc.skull.maxHp;
          flashOn(wi, wc.skull.hp - before, 'heal', 'HP');
        });
      } else {
        const all = [];
        for (let j = 0; j < CELL_COUNT; j++) {
          const ac = S.board[j];
          if (ac && ac.type === 'skull' && ac.skull.uid !== s.uid) all.push(j);
        }
        shuffle(all).slice(0, 2).forEach(ai => { S.board[ai].skull.atk += 1; flashOn(ai, 1, 'buff', '⚔'); });
      }
    } else if (t === 6) { // Acidic — превращает случайное зелье в кислое
      const potions = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        const p = S.board[j];
        // Original Acidic skips mana, acid and explosive potions.
        if (p && p.type === 'potion' && !p.mana && !p.acid && !p.explosive) potions.push(j);
      }
      if (potions.length > 0) {
        const pick = potions[randInt(0, potions.length - 1, 5)];
        S.board[pick].acid = true;
      }
    } else if (t === 7) { // Flaming — поджигает 8 соседей
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const r = roundOrCol + dr, c = col0 + dc;
        if (r < 0 || r >= ROWS || c < 0 || c >= COLS) continue;
        const ni = r * COLS + c;
        const nc = S.board[ni];
        if (!nc || nc.type === 'empty') continue;
        if (nc.type === 'skull') {
          if (nc.skull && nc.skull.type === 7) continue; // другие Огненные — не поджигать
          nc.skull.fireDamage = (nc.skull.burn ? nc.skull.fireDamage || 0 : 0) + enemyGetAttack(s);
          nc.skull.burn = true; nc.skull.fireSafe = false; nc.skull.stunned = false;
          nc.frozen = false;
        } else {
          nc.burn = (typeof nc.burn === 'number' ? nc.burn : 0) + enemyGetAttack(s);
          nc.frozen = false;
        }
      }
    } else if (t === 8) { // Freezing — замораживает до 2 клеток
      const candidates = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        const nc = S.board[j];
        if (!nc || nc.type === 'empty') continue;
        if (nc.frozen) continue;
        if (nc.type === 'skull' && nc.skull && (nc.skull.special || nc.skull.boss)) continue;
        candidates.push(j);
      }
      shuffle(candidates).slice(0, 2).forEach(ci => {
        const nc = S.board[ci];
        nc.frozen = true;
        const target = nc.type === 'skull' ? nc.skull : nc;
        target.burn = false; target.fireDamage = 0; target.fireSafe = false;
        if (nc.type === 'skull') nc.skull.frozenTurn = S.turn;
      });
    } else if (t === 10) { // Kamikaze — таймер → взрыв
      s.countdown = (s.countdown || 0) - 1;
      if (s.countdown <= 0) {
        explodeKamikazeCell(i, true);
      }
    } else if (t === 11) { // Overseer — превращает меч в череп
      const swords = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        const sj = S.board[j];
        if (sj && sj.type === 'sword') swords.push(j);
      }
      if (swords.length > 0) {
        const pick = swords[randInt(0, swords.length - 1, 5)];
        const created = makeSkull(false, false);
        created.hp = 1; created.enteredTurn = S.turn;
        S.board[pick] = { type: 'skull', skull: created };
        log('🔭 Наблюдатель превратил меч во врага');
      }
    } else if (t === 13) { // Thief — ворует до 2 монет; без них — золото
      const coins = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        const ci = S.board[j];
        if (ci && ci.type === 'coin') coins.push(j);
      }
      if (coins.length > 0) {
        const stolen = Math.min(2, coins.length);
        // Original StealGold marks the coins as matched (no reward token), so
        // they simply vanish; only the mortal enemy (Sauren) loses HP on top.
        shuffle(coins).slice(0, stolen).forEach(j => S.board[j] = { type: 'empty' });
        // Кража монет сама по себе урона не наносит; урон — только для
        // смертного врага (Sauren): 2× атака Вора.
        let hpLoss = 0;
        if (clsRace() === 'Sauren') hpLoss = stolen * enemyGetAttack(s) * 2;
        if (hpLoss > 0) {
          const before = S.hero.hp;
          S.hero.hp = Math.max(0, S.hero.hp - hpLoss);
          floatOn(S.hero.hp - before, 'hurt', '#hud-hp', 'HP');
        }
        log('🏴‍☠️ Вор украл ' + stolen + ' монет' + (hpLoss > 0 ? ': −' + hpLoss + ' HP' : ''));
      } else {
        const stolen = Math.min(2, S.hero.gold);
        S.hero.gold -= stolen;
        floatOn(-stolen, 'gold', '#hud-gold', 'золота');
        if (stolen > 0) {
          const hpLoss = clsRace() === 'Sauren' ? stolen * enemyGetAttack(s) * 2 : 0;
          if (hpLoss > 0) {
            const before = S.hero.hp;
            S.hero.hp = Math.max(0, S.hero.hp - hpLoss);
            floatOn(S.hero.hp - before, 'hurt', '#hud-hp', 'HP');
          }
          log('🏴‍☠️ Вор украл золото: −' + stolen + (hpLoss > 0 ? ', HP −' + hpLoss : ''));
        }
      }
    } else if (t === 14) { // Chaotic — перелет на соседнюю клетку (спец-черепов не трогаем)
      const targets = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        const tj = S.board[j];
        if (!tj || tj.type === 'empty') continue;
        if (j === i) continue;
        if (tj.type === 'skull' && tj.skull && (tj.skull.special || tj.skull.boss)) continue;
        targets.push(j);
      }
      if (targets.length > 0) {
        const pick = targets[randInt(0, targets.length - 1, 5)];
        const tj = S.board[pick];
        if (tj.type === 'skull') {
          log('🌪️ Хаотический поглотил обычного врага без награды');
        }
        S.board[i] = { type: 'empty' };
        S.board[pick] = { type: 'skull', skull: s };
      }
    } else if (t === 16) { // Assassin — bottom row: direct 2× hit; mortal enemy (Faun): kill the tile below
      if (roundOrCol === ROWS - 1) {
        const bonusDmg = 2 * enemyGetAttack(s);
        damageHeroWithHaptics(bonusDmg, false, true);
        log('🗡️ Ассасин: прямой урон −' + bonusDmg + ' HP');
      } else if (clsRace() === 'Faun') {
        // Original StabAttack: only as the Faun's mortal enemy does it match
        // (destroy) the ordinary tile directly below, without a reward.
        const belowIdx = i + COLS;
        const below = S.board[belowIdx];
        if (below && below.type !== 'empty' && !(below.type === 'skull' && below.skull && (below.skull.special || below.skull.boss))) {
          S.board[belowIdx] = { type: 'empty' };
          log('🗡️ Ассасин удалил клетку снизу');
        }
      }
    } else if (t === 17) { // Doppelganger — defence is exactly hero armor
      s.def = Math.max(0, S.hero.armor);
    } else if (t === 18) { // Alchemist — перетасовка до 2 не-черепов
      const candidates = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        const aj = S.board[j];
        if (!aj || aj.type === 'empty') continue;
        if (aj.type === 'skull' && aj.skull && (aj.skull.special || aj.skull.boss)) continue;
        if (j === i) continue;
        candidates.push(j);
      }
      shuffle(candidates).slice(0, 2).forEach(j => {
        S.board[j] = createAlchemistTile();
      });
      if (candidates.length > 0) flash('⚗️ Алхимик перетасовал клетки');
    } else if (t === 19) { // Unstable — таймер → телепорт
      s.countdown = (s.countdown || 0) - 1;
      if (s.countdown <= 0) {
        // Native marks the board for removal but lets the remaining old
        // specials act; refill occurs only after the entire ability pass.
        S.board.forEach(old => { if (old) old.matched = true; });
        unstablePending = true;
        continue;
      }
    } else if (t === 21) { // Vengeful — already applied after chain refill
      // No active end-of-turn ability.
    } else if (t === 22) { // Trampling — ломает щит/меч
      const candidates = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        const tj = S.board[j];
        if (!tj) continue;
        // Original BreakRandomShieldSword skips arrows and already-broken tiles.
        if (tj.type === 'shield' && !tj.broken) candidates.push(j);
        else if (tj.type === 'sword' && !tj.arrow && !tj.broken) candidates.push(j);
      }
      if (candidates.length > 0) {
        const pick = candidates[randInt(0, candidates.length - 1, 5)];
        S.board[pick].broken = true;
        flash('🔨 Хруст: меч или щит сломан');
      }
    } else if (t === 23) { // Greasy — removes the non-skull tile below the first eligible skull per column
      for (let col = 0; col < COLS; col++) {
        for (let r = Math.min(ROWS - 2, 4); r >= 0; r--) {
          const idx = r * COLS + col;
          const c = S.board[idx];
          if (!c || c.type !== 'skull' || c.skull.uid === s.uid) continue;
          const belowIdx = (r + 1) * COLS + col;
          const below = S.board[belowIdx];
          if (below && below.type === 'skull') continue;
          if (below && below.type !== 'empty') {
            S.board[belowIdx] = { type: 'empty' };
            flash('🧎 Скользкий удалил клетку снизу');
          }
          break;
        }
      }
    } else if (t === 24) { // Alpha — swap черепов вне соседства ↔ не-черепа внутри соседства
      const r0 = roundOrCol, c0 = col0;
      const inside = [];
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || r >= ROWS || c < 0 || c >= COLS) continue;
        const ni = r * COLS + c;
        const nc = S.board[ni];
        if (!nc || nc.type === 'empty') continue;
        if (nc.type !== 'skull') inside.push(ni);
      }
      const outside = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        if (j === i) continue;
        const nj = S.board[j];
        if (!nj || nj.type !== 'skull') continue;
        const r = Math.floor(j / COLS), c = j % COLS;
        if (Math.abs(r - r0) <= 1 && Math.abs(c - c0) <= 1) continue;
        outside.push(j);
      }
      shuffle(inside); shuffle(outside);
      const pairs = Math.min(inside.length, outside.length);
      for (let k = 0; k < pairs; k++) {
        const a = inside[k], b = outside[k];
        const tmpA = S.board[a], tmpB = S.board[b];
        S.board[a] = tmpB;
        S.board[b] = tmpA;
      }
    } else if (t === 25) { // Magnetic — swap мечи/щиты вне соседства ↔ не-меч/щит внутри соседства
      const r0 = roundOrCol, c0 = col0;
      const inside = [];
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || r >= ROWS || c < 0 || c >= COLS) continue;
        const ni = r * COLS + c;
        const nc = S.board[ni];
        if (!nc || nc.type === 'empty') continue;
        if (nc.type !== 'sword' && nc.type !== 'shield') inside.push(ni);
      }
      const outside = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        if (j === i) continue;
        const nj = S.board[j];
        if (!nj || nj.type === 'empty') continue;
        if (nj.type !== 'sword' && nj.type !== 'shield') continue;
        const r = Math.floor(j / COLS), c = j % COLS;
        if (Math.abs(r - r0) <= 1 && Math.abs(c - c0) <= 1) continue;
        outside.push(j);
      }
      shuffle(inside); shuffle(outside);
      const pairs = Math.min(inside.length, outside.length);
      for (let k = 0; k < pairs; k++) {
        const a = inside[k], b = outside[k];
        const tmpA = S.board[a], tmpB = S.board[b];
        S.board[a] = tmpB;
        S.board[b] = tmpA;
      }
    } else if (t === 26) { // Brute — выбрасывает обычный череп, урон = HP этого черепа
      const ordinary = [];
      for (let j = 0; j < CELL_COUNT; j++) {
        const cj = S.board[j];
        if (cj && cj.type === 'skull' && !cj.skull.boss && !cj.skull.special && (cj.skull.enteredTurn || 0) < S.turn) ordinary.push(j);
      }
      if (ordinary.length > 0) {
        const pick = ordinary[randInt(0, ordinary.length - 1, 5)];
        const hp = S.board[pick].skull.hp;
        S.board[pick] = { type: 'empty' };
        const before = S.hero.hp;
        S.hero.hp = Math.max(0, S.hero.hp - hp);
        floatOn(S.hero.hp - before, 'hurt', '#hud-hp', 'HP');
        log('🪓 Брутал: −' + hp + ' HP');
      }
    } else if (t === 28) { // Devourer — таймер → уничтожать апгрейд
      s.countdown = (s.countdown || 0) - 1;
      if (s.countdown <= 0) {
        // Original DestroyUpgrade: pick a random equipment slot, then one of
        // its upgrades, and reduce that upgrade by one step.
        const item = S.equipment[randInt(0, S.equipment.length - 1, 5)];
        const keys = ITEM_KEYS.filter(key => itemValue(item, key) > 0);
        if (keys.length) {
          const key = keys[randInt(0, keys.length - 1, 5)];
          const amount = reduceItemModifier(item, key);
          queueAchievement(39);
          const message = '🦷 Пожиратель: −' + itemNumber(key, amount) + ' «' + ITEM_STAT[key].name + '» (' + item.name + ')';
          flash(message); log(message);
        } else flash('🦷 Пожиратель: выбранный предмет без улучшений');
        s.countdown = 5;
      }
    } else if (t === 29) { // Defiler — armor loss per block handled in damageHero
      // (no per-turn effect needed; see damageHero)
    } else if (t === 32 && s.phylactery) { // Lich phylactery: delay once, then revive with current-turn stats
      if (s.lichDelay) {
        s.lichDelay = false;
      } else {
        const fresh = makeSkull(false, true, 32, s); // Stats-only revival, never reroll this Lich's element.
        s.atk = fresh.atk; s.def = fresh.def; s.hp = fresh.hp; s.maxHp = fresh.hp;
        s.phylactery = false; s.countdown = 0;
        s.poison = [0, 0, 0];
        log('💀 Лич возродился из филактерия');
      }
    } else if (t === 31) { // Fleeing — уходит вверх, верхний ряд — исчезает без награды
      if (roundOrCol <= 0) {
        S.board[i] = { type: 'empty' };
        log('🏃 Бегун исчез');
      } else {
        const aboveIdx = (roundOrCol - 1) * COLS + col0;
        const above = S.board[aboveIdx];
        S.board[aboveIdx] = cell;
        S.board[i] = above || { type: 'empty' };
      }
    }
    // t === 5, 12, 15, 20, 30, 32 — handled elsewhere (stats / spawn / cooldown / attack loop / death)
  }

  if (unstablePending) unstableTeleport();
  // Vengeful counter reset — kills this turn
  S.killsThisTurn = 0;
}

// --- pointer input -------------------------------------------------------- --------------------------------------------------------
export let activeDrag = false, activePointerId = null;
export function onPointerMove(e) {
  if (!activeDrag || activePointerId != null && e.pointerId != null && e.pointerId !== activePointerId) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const cell = el ? el.closest('.cell') : null;
  if (!cell) return;
  const idx = parseInt(cell.dataset.idx, 10);
  if (isNaN(idx)) return;
  tryExtendChain(idx);
}

export function cancelPointerGesture() {
  if (!activeDrag) return;
  activeDrag = false; activePointerId = null;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerEnd);
  window.removeEventListener('pointercancel', onPointerEnd);
  if (S && !S.resolving && !S.pendingModal) clearChain();
}

export function onPointerEnd(event) {
  if (activePointerId != null && event?.pointerId != null && event.pointerId !== activePointerId) return;
  if (event?.type === 'pointercancel') { cancelPointerGesture(); return; }
  if (!activeDrag) return;
  activeDrag = false; activePointerId = null;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerEnd);
  window.removeEventListener('pointercancel', onPointerEnd);
  // тап по элитному черепу (без драга) → особенности
  const chain = S.selected.slice();
  if (chain.length === 1) {
    const cell = S.board[chain[0]];
    if (cell && cell.type === 'skull' && cell.skull && (cell.skull.special || cell.skull.boss)) {
      clearChain();
      showSkullModal(cell.skull);
      return;
    }
  }
  resolveChain();
}

export function initInput() {
  const board = qs('#board');
  if (!board) return;

  board.addEventListener('pointerdown', e => {
    if (activeDrag || e.isPrimary === false || e.button > 0 || [...ORB_VIEWS.values()].some(view => view.motion)) return;
    if (!S || UPDATES_OPEN || HISTORY_OPEN || RETUNE_DRAFT || SAVE_CONFLICT || S.over || S.resolving || S.pendingModal) return;
    e.preventDefault();
    const cell = e.target.closest('.cell');
    if (!cell) return;
    const idx = parseInt(cell.dataset.idx, 10);
    if (isNaN(idx)) return;
    activeDrag = true; activePointerId = e.pointerId;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    tryExtendChain(idx);
  });
}

export function flashOnInvalid() {}

// --- class picker / next-run editor ---------------------------------------
export let pickerOpen = false;
export let pickerGeneration = 0;
export let PREPARED_MECH_ID = null;
export const pickerAffinities = new Map(); // unpaid preparation only; NEVER profile storage
export let classEditor = null;

export function renderClassPicker() {
  const grid = el('picker-grid');
  if (!grid) return;
  PREPARED_MECH_ID = null;
  el('class-picker-main').hidden = false;
  el('raid-region-screen').hidden = true;
  el('picker-card')?.classList.remove('region-screen-open');
  el('class-picker')?.classList.remove('region-mode-open');
  grid.innerHTML = '';
  const generation = ++pickerGeneration;
  const current = () => pickerOpen && !classEditor && !NEW_RUN_REQUEST && !UPDATES_OPEN && !HISTORY_OPEN && generation === pickerGeneration;
  el('picker-card')?.querySelector('.mech-detail-popover')?.remove();
  const detail = document.createElement('section');
  let detailOwner = null;
  detail.className = 'mech-detail-popover'; detail.hidden = true;
  detail.setAttribute('role', 'dialog'); detail.setAttribute('aria-modal', 'true'); detail.setAttribute('aria-label', 'Сведения о мехе');
  const detailBody = document.createElement('div'); detailBody.className = 'mech-detail-body';
  detail.appendChild(detailBody); el('picker-card')?.appendChild(detail);
  const restoreDetailControls = () => {
    if (!detailOwner) return;
    for (const selector of ['.picker-affinity-field', '.picker-affinity-note', '.class-config-btn']) {
      const node = detailBody.querySelector(selector); if (node) detailOwner.appendChild(node);
    }
  };
  const closeDetail = () => {
    restoreDetailControls();
    const trigger = detailOwner?.querySelector('.picker-card-btn');
    detailOwner = null; detail.hidden = true; detailBody.replaceChildren();
    trigger?.focus();
  };
  for (const cls of CLASSES) {
    const unlocked = isClassUnlocked(cls.id), config = getClassConfig(cls.id);
    // A mech always has its native pilot unless a valid alternate pilot is explicitly saved.
    let pilotRace = RACE_INFO[config.race] ? config.race : cls.race;
    const row = document.createElement('div'); row.className = 'picker-class';
    const btn = document.createElement('button');
    btn.type = 'button'; btn.dataset.classId = cls.id;
    btn.className = 'picker-card-btn' + (unlocked ? '' : ' locked') + (getSelectedClassId() === cls.id ? ' selected' : '');
    btn.setAttribute('aria-label', (unlocked ? 'Новый забег: ' : 'Закрытый мех: ') + cls.name + (unlocked ? '' : ' — нажми, чтобы узнать как открыть'));
    const desc = [];
    for (const kind of ['perks', 'flaws']) {
      const names = config[kind].filter(Boolean).map(name => CLASS_TRAITS[kind][name].name), positive = kind === 'perks';
      if (names.length) desc.push(`<span class="${positive ? 'pick-perk' : 'pick-flaw'}">Мех · ${positive ? '+' : '−'} ${names.join(' · ')}</span>`);
    }
    const status = unlocked ? `<span class="pick-lvl">Уровень меха ${classLevelOf(cls.id)} · начать новый забег</span>`
      : '<span class="pick-locked">Закрыт · нужен трофей на поле</span>';
    btn.innerHTML = `<span class="mech-portrait"><img src="miniapp_preview/assets/mech_${cls.id}.webp" alt="" draggable="false" decoding="async"><span class="mech-portrait-ring"></span></span><span class="pick-name">${cls.name}</span><span class="mech-card-status">${unlocked ? `УР. ${classLevelOf(cls.id)}` : '🔒 ТРОФЕЙ'}</span>`;
    btn.title = unlocked ? `Открыть карточку меха «${cls.name}»` : `Закрытый мех «${cls.name}» — нажми, чтобы узнать как открыть`;
    btn.setAttribute('aria-haspopup', 'dialog');
    const line = (label, text) => {
      const p = document.createElement('p'); p.className = 'mech-detail-line';
      const b = document.createElement('b'); b.textContent = label;
      p.append(b, document.createTextNode(text)); return p;
    };
    const openGarage = () => {
      if (!current()) return;
      const mechUnlocked = isClassUnlocked(cls.id);
      restoreDetailControls(); detailOwner = row;
      detailBody.classList.remove('mech-info-view');
      detailBody.classList.add('mech-garage-home');
      detailBody.replaceChildren();
      const portrait = document.createElement('div'); portrait.className = 'mech-detail-portrait';
      const image = document.createElement('img'); image.src = `miniapp_preview/assets/mech_${cls.id}.webp`; image.alt = ''; image.draggable = false; image.decoding = 'async'; portrait.appendChild(image);
      const heading = document.createElement('h3'); heading.textContent = cls.name;
      const hero = document.createElement('div'); hero.className = 'mech-garage-hero'; hero.classList.add('mech-garage-mech-button');
      hero.setAttribute('role', 'button'); hero.tabIndex = 0; hero.setAttribute('aria-label', `О мехе: ${cls.name}`);
      hero.append(portrait, heading);
      const cockpit = document.createElement('div'); cockpit.className = 'mech-cockpit-art';
      cockpit.setAttribute('role', 'button'); cockpit.tabIndex = 0;
      cockpit.setAttribute('aria-label', `Пилот: ${RACE_INFO[pilotRace].name}`);
      cockpit.dataset.mechId = cls.id; cockpit.dataset.pilotRace = pilotRace;
      const headArt = document.createElement('img'); headArt.className = 'mech-cockpit-head';
      const artRevision = document.querySelector('meta[name="raid-build"]')?.content || 'dev';
      headArt.src = `${CLASS_HEAD_ART[cls.id] || CLASS_HEAD_ART.adventurer}?v=${encodeURIComponent(artRevision)}`;
      headArt.alt = ''; headArt.draggable = false;
      const cockpitCaption = document.createElement('span'); cockpitCaption.className = 'mech-cockpit-caption';
      cockpitCaption.textContent = `Пилот: ${RACE_INFO[pilotRace].name}`;
      cockpit.append(headArt, cockpitCaption);
      const actions = document.createElement('div'); actions.className = 'mech-detail-actions mech-garage-side-actions';
      const detailsView = (kind) => {
        restoreDetailControls(); detailBody.classList.remove('mech-garage-home'); detailBody.classList.add('mech-info-view'); detailBody.replaceChildren();
        const back = document.createElement('button'); back.type = 'button'; back.className = 'mech-detail-back'; back.textContent = 'Назад'; back.addEventListener('click', openGarage);
        const footer = document.createElement('div'); footer.className = 'mech-detail-footer';
        const tabTitle = document.createElement('h3'); tabTitle.className = 'mech-tab-title';
        tabTitle.textContent = kind === 'pilot' ? RACE_INFO[pilotRace].name : kind === 'unlock' ? `Как открыть «${cls.name}»` : 'О мехе';
        detailBody.append(tabTitle);
        if (kind === 'unlock') {
          const unlockedCount = CLASSES.filter(c => isClassUnlocked(c.id)).length;
          const remaining = Math.max(1, S ? S.trophyRemaining : readTrophyRemaining());
          const diffEl = qs('#difficulty-select');
          const diffVal = Number((diffEl && diffEl.value) ?? (() => { try { return profileStorage.getItem('raid:difficulty') || '1'; } catch (e) { return '1'; } })());
          const trophyIcon = document.createElement('img');
          trophyIcon.className = 'mech-unlock-view-trophy';
          trophyIcon.src = TROPHY_IMAGE; trophyIcon.alt = ''; trophyIcon.draggable = false;
          const wordForm = remaining === 1 ? 'особ. враг' : (remaining >= 2 && remaining <= 4 ? 'особ. врага' : 'особ. врагов');
          const meta = document.createElement('div');
          meta.className = 'mech-unlock-view-meta';
          meta.innerHTML = `<span>Открыто: ${unlockedCount} / ${CLASSES.length}</span>`
            + (diffVal === 0
              ? '<span class="mech-unlock-warn">«Лёгкий» — трофеи не падают</span>'
              : `<span>До трофея: ${remaining} ${wordForm}</span>`);
          const guideBtn = document.createElement('button');
          guideBtn.type = 'button';
          guideBtn.className = 'mech-unlock-guide-btn';
          guideBtn.textContent = 'Показать в гайде →';
          guideBtn.addEventListener('click', () => {
            closeDetail();
            openBeginnerGuide({ scene: 2, autoFirstRun: false });
          });
          footer.append(back, guideBtn);
          detailBody.append(
            trophyIcon,
            meta,
            line('Трофей на поле · ', 'побеждай особых врагов и боссов на Нормальном или Сложном уровне — на их месте выпадет золотой трофей.'),
            line('Открытие · ', 'просто нажми на трофей прямо на поле (враги при этом не ходят). За Авантюриста трофей всегда открывает нового меха!'),
            line('Важно · ', 'на Лёгком уровне трофеи не выпадают.')
          );
        } else if (kind === 'pilot') {
          const selectablePilots = Object.keys(RACE_INFO).filter(isRaceUnlocked);
          const canSelectPilot = classRules(cls.id).canChangeRace && selectablePilots.length > 1;
          let pendingPilotRace = pilotRace;
          const detailPortrait = document.createElement('div'); detailPortrait.className = 'mech-detail-portrait mech-pilot-small-portrait';
          const pilotImage = document.createElement('img'); pilotImage.src = pilotArtPath(pendingPilotRace); pilotImage.alt = RACE_INFO[pendingPilotRace].name; pilotImage.draggable = false;
          detailPortrait.appendChild(pilotImage);
          const pilotDescription = line('Пилот · ', `${RACE_INFO[pendingPilotRace].name} — ${RACE_INFO[pendingPilotRace].desc}`);
          if (canSelectPilot) {
            const selection = document.createElement('div'); selection.className = 'mech-pilot-selection';
            const arrow = (direction, glyph, label) => {
              const button = document.createElement('button'); button.type = 'button'; button.className = `mech-pilot-arrow ${direction}`;
              button.textContent = glyph; button.setAttribute('aria-label', label); selection.appendChild(button); return button;
            };
            const previous = arrow('previous', '', 'Предыдущий пилот');
            selection.appendChild(detailPortrait);
            const next = arrow('next', '', 'Следующий пилот');
            detailBody.appendChild(selection);
            const refreshPilot = () => {
              pilotImage.src = pilotArtPath(pendingPilotRace); pilotImage.alt = RACE_INFO[pendingPilotRace].name;
              pilotDescription.lastChild.textContent = `${RACE_INFO[pendingPilotRace].name} — ${RACE_INFO[pendingPilotRace].desc}`;
              tabTitle.textContent = RACE_INFO[pendingPilotRace].name;
            };
            const stepPilot = delta => {
              const index = selectablePilots.indexOf(pendingPilotRace);
              pendingPilotRace = selectablePilots[(index + delta + selectablePilots.length) % selectablePilots.length];
              refreshPilot();
            };
            previous.addEventListener('click', () => stepPilot(-1));
            next.addEventListener('click', () => stepPilot(1));
            const accept = document.createElement('button'); accept.type = 'button'; accept.className = 'mech-pilot-accept';
            accept.textContent = 'Принять'; accept.addEventListener('click', () => {
              audioCheck();
              if (pendingPilotRace === pilotRace) { openGarage(); return; }
              if (!saveClassConfig(cls.id, { ...config, race: pendingPilotRace })) {
                accept.textContent = 'Ошибка сохранения'; accept.disabled = true; return;
              }
              pilotRace = config.race = pendingPilotRace;
              cockpit.dataset.pilotRace = pilotRace;
              cockpit.setAttribute('aria-label', `Пилот: ${RACE_INFO[pilotRace].name}`);
              cockpitCaption.textContent = `Пилот: ${RACE_INFO[pilotRace].name}`;
              openGarage();
            });
            footer.append(back, accept);
          } else {
            detailBody.appendChild(detailPortrait);
            footer.appendChild(back);
          }
          detailBody.append(pilotDescription);
        } else {
          detailBody.appendChild(portrait.cloneNode(true));
          const unlockedCount = CLASSES.filter(c => isClassUnlocked(c.id)).length;
          detailBody.append(line('Специализация · ', cls.clsDesc || 'Особенности задаются настройками этого меха.'),
            line('Модуль · ', cls.uniqueSkillDesc),
            line('Пассивы · ', config.perks.filter(Boolean).map(name => CLASS_TRAITS.perks[name].name).join(' · ') || 'нет'),
            line('Изъяны · ', config.flaws.filter(Boolean).map(name => CLASS_TRAITS.flaws[name].name).join(' · ') || 'нет'),
            line('Доступ · ', isClassUnlocked(cls.id)
              ? `уровень меха ${classLevelOf(cls.id)} · можно начать новый рейд`
              : `закрыт · побеждай особых врагов и боссов на Нормальном или Сложном уровне, затем нажми на выпавший трофей на поле (открыто ${unlockedCount}/${CLASSES.length}; за Авантюриста трофей всегда открывает нового меха). На Лёгком трофеи не выпадают.`));
          const configButton = row.querySelector('.class-config-btn');
          if (configButton) detailBody.appendChild(configButton);
          footer.appendChild(back);
        }
        detailBody.appendChild(footer);
      };
      hero.addEventListener('click', () => detailsView('mech'));
      hero.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); detailsView('mech'); }
      });
      cockpit.addEventListener('click', () => detailsView('pilot'));
      cockpit.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); detailsView('pilot'); }
      });
      for (const [kind, text, label] of [['pilot', 'Пилот', 'О пилоте'], ['mech', 'Мех', 'О мехе']]) {
        const control = document.createElement('div'); control.className = 'mech-garage-action';
        const action = document.createElement('button'); action.type = 'button'; action.className = `mech-detail-topic mech-garage-icon-button ${kind}`;
        action.setAttribute('aria-label', label);
        if (kind === 'pilot') {
          const pilotIcon = document.createElement('img'); pilotIcon.className = 'mech-garage-pilot-icon';
          pilotIcon.src = pilotArtPath(pilotRace); pilotIcon.alt = ''; pilotIcon.draggable = false; action.appendChild(pilotIcon);
        }
        if (kind === 'mech') {
          const art = document.createElement('img'); art.className = 'mech-garage-icon-art';
          art.src = `miniapp_preview/assets/mech_${cls.id}.webp`; art.alt = ''; art.draggable = false; art.decoding = 'async'; action.appendChild(art);
        }
        const caption = document.createElement('span'); caption.className = 'mech-garage-icon-label'; caption.textContent = text;
        action.addEventListener('click', () => detailsView(kind)); control.append(action, caption); actions.appendChild(control);
      }
      const go = document.createElement('button'); go.type = 'button'; go.className = 'mech-go-button'; go.textContent = 'Поехали!';
      go.disabled = !mechUnlocked;
      go.addEventListener('click', () => {
        if (!current() || !isClassUnlocked(cls.id)) return;
        closeDetail();
        const screen = el('raid-region-screen'), card = el('picker-card');
        if (!screen || !card) { requestNewGame(cls.id); return; }
        PREPARED_MECH_ID = cls.id;
        el('class-picker-main').hidden = true;
        screen.dataset.preparedClassId = cls.id;
        screen.hidden = false; card.classList.add('region-screen-open');
        el('class-picker').classList.add('region-mode-open');
        applyRaidRegion(RAID_REGION);
        syncRaidModeUi(readSavedRaidMode());
        el('region-emblem-launch')?.focus();
      });
      let focusTarget = go;
      if (mechUnlocked) {
        detailBody.append(hero, cockpit, actions, go);
      } else {
        const howToUnlock = document.createElement('button');
        howToUnlock.type = 'button';
        howToUnlock.className = 'mech-unlock-button';
        howToUnlock.textContent = '🔒 Как открыть?';
        howToUnlock.setAttribute('aria-label', `Как открыть меха «${cls.name}»`);
        howToUnlock.addEventListener('click', () => detailsView('unlock'));
        detailBody.append(hero, cockpit, actions, howToUnlock);
        focusTarget = howToUnlock;
      }
      detail.hidden = false; focusTarget.focus();
    };
    // Selecting any mech opens its circular garage card; launch is a deliberate second action.
    bindReadOnlyDismiss(btn, openGarage, () => generation);
    row.appendChild(btn);
    const edit = document.createElement('button');
    edit.type = 'button'; edit.className = 'class-config-btn'; edit.dataset.classId = cls.id;
    edit.textContent = classRules(cls.id).editable ? 'Настроить мех и пилота' : 'О мехе и пилоте';
    edit.setAttribute('aria-label', edit.textContent + ': ' + cls.name);
    edit.addEventListener('click', () => { if (current()) { closeDetail(); openClassEditor(cls.id); } });
    row.appendChild(edit); grid.appendChild(row);
  }
  detail.addEventListener('click', event => { if (event.target === detail) closeDetail(); });
  detail.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closeDetail(); } });
}
export function closeClassEditor(focus = true) {
  const id = classEditor?.id;
  classEditor = null;
  const main = el('class-picker-main'), editor = el('class-editor'), card = el('picker-card'), picker = el('class-picker');
  if (main) main.hidden = false;
  if (editor) editor.hidden = true;
  if (card) card.classList.remove('editor-open');
  if (picker) picker.classList.remove('editor-mode-open');
  if (focus && id) document.querySelector(`.class-config-btn[data-class-id="${id}"]`)?.focus();
}
export function splitPilotDesc(desc) {
  const marker = ' Смертный враг пилота — ';
  const idx = desc.indexOf(marker);
  if (idx < 0) return { bonus: desc, nemesis: '' };
  return { bonus: desc.slice(0, idx), nemesis: desc.slice(idx + marker.length) };
}
export function openClassEditor(id, reset = false) {
  const info = classEditorInfo(id), fields = el('class-editor-fields');
  if (!pickerOpen || !info || !fields) return false;
  const initial = getClassConfig(id);
  const session = { id, runId: RUN_ID, draft: reset ? defaultClassConfig(id) : getClassConfig(id), initial, activeSkillSlot: null };
  classEditor = session;
  const current = () => pickerOpen && classEditor === session && RUN_ID === session.runId;
  el('class-picker-main').hidden = true; el('class-editor').hidden = false;
  el('picker-card').classList.add('editor-open');
  el('class-picker')?.classList.add('editor-mode-open');

  const avatar = el('class-editor-avatar');
  if (avatar) {
    avatar.src = CLASS_HEAD_ART[id] || CLASS_HEAD_ART.adventurer;
    avatar.hidden = false;
  }
  const title = el('class-editor-title');
  title.textContent = info.name;
  title.focus();
  const lvlBadge = el('class-editor-level');
  if (lvlBadge) {
    lvlBadge.textContent = id === 'adventurer' ? 'Стартовый' : info.level > 0 ? `Ур. ${info.level}/10` : 'Закрыт';
    lvlBadge.classList.toggle('is-locked', info.level === 0 && id !== 'adventurer');
  }
  el('class-editor-hint').textContent = !info.editable
    ? (id === 'adventurer' ? 'Стартовый мех · без ручной настройки' : 'Откроется после трофея')
    : 'Настройки действуют на новые забеги';

  const growthBox = el('class-editor-growth'), infoBtn = el('class-editor-info-btn');
  if (growthBox) {
    const lvl = info.level || 0;
    const milestones = [
      [1, 'Ур. 1', 'Основная пара открывается другим мехам'],
      [2, 'Ур. 2·4·6·8·10', 'Замена 2 / 4 / 6 / 8 / 10 навыков в пуле'],
      [3, 'Ур. 3·7·9', 'Новые пары «Пассив + Изъян»'],
      [5, 'Ур. 5', 'Свободный выбор пилота и открытие своего другим'],
      [10, 'Ур. 10', 'Уникальный навык открыт для всех мехов'],
    ];
    growthBox.innerHTML = `<div class="ce-growth-title">Развитие меха (рост — за трофеи)</div><ul class="ce-growth-list">${milestones.map(([req, tag, txt]) =>
      `<li class="${lvl >= req ? 'is-done' : ''}"><span class="ce-growth-tag">${lvl >= req ? '✓ ' : ''}${tag}</span><span>${txt}</span></li>`
    ).join('')}</ul>`;
    growthBox.hidden = true;
  }
  if (infoBtn) {
    infoBtn.setAttribute('aria-expanded', 'false');
    infoBtn.onclick = () => {
      if (!current() || !growthBox) return;
      growthBox.hidden = !growthBox.hidden;
      infoBtn.setAttribute('aria-expanded', growthBox.hidden ? 'false' : 'true');
    };
  }
  const xBtn = el('class-editor-x');
  if (xBtn) xBtn.onclick = () => { if (current()) closeClassEditor(); };

  fields.innerHTML = '';
  const controls = [], draft = session.draft;
  function makeSelect(key, index, options, disabled, visible = false) {
    const input = document.createElement('select');
    input.dataset.kind = key;
    if (index != null) input.dataset.slot = String(index);
    if (!visible) { input.className = 'ce-sr-select'; input.tabIndex = -1; }
    for (const entry of options) {
      const option = document.createElement('option');
      option.value = entry.value || '';
      option.textContent = entry.label;
      option.disabled = !!entry.locked;
      input.appendChild(option);
    }
    input.value = (index == null ? draft[key] : draft[key][index]) || '';
    input.disabled = disabled;
    controls.push({ input, key, index, options });
    input.addEventListener('change', () => {
      if (!current() || input.disabled || input.selectedOptions[0]?.disabled) return;
      if (index == null) draft[key] = input.value;
      else draft[key][index] = input.value || null;
      refresh();
    });
    return input;
  }

  // ---- ACCORDION 1: PILOT ----
  const pilotAcc = document.createElement('details');
  pilotAcc.className = 'ce-acc';
  pilotAcc.dataset.configSource = 'pilot';
  pilotAcc.open = true;
  const pilotSum = document.createElement('summary');
  pilotSum.className = 'ce-acc-sum';
  pilotSum.innerHTML = `<img class="ce-sum-avatar" id="ce-pilot-sum-img" src="" alt=""><div class="ce-sum-text"><span class="ce-sum-kicker">Пилот</span><strong class="ce-sum-val" id="ce-pilot-sum-name"></strong></div><span class="ce-sum-badge" id="ce-pilot-sum-badge"></span><span class="ce-chevron" aria-hidden="true">▾</span>`;
  pilotAcc.appendChild(pilotSum);
  const pilotBody = document.createElement('div');
  pilotBody.className = 'ce-acc-body';

  const raceSelect = makeSelect('race', null,
    Object.entries(RACE_INFO).map(([race, data]) => {
      const donor = CLASSES.find(c => c.race === race);
      const locked = !isRaceUnlocked(race);
      return { value: race, label: data.name + (locked ? ` · ${donor.name}, ур. 5` : ''), locked };
    }), !info.canChangeRace, false);
  pilotBody.appendChild(raceSelect);

  const pilotActiveCard = document.createElement('div');
  pilotActiveCard.className = 'ce-pilot-card';
  pilotBody.appendChild(pilotActiveCard);

  let pilotGrid = null;
  if (info.canChangeRace) {
    pilotGrid = document.createElement('div');
    pilotGrid.className = 'ce-pilot-grid';
    for (const [race, data] of Object.entries(RACE_INFO)) {
      const donor = CLASSES.find(c => c.race === race);
      const locked = !isRaceUnlocked(race);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ce-pilot-option' + (locked ? ' is-locked' : '');
      btn.dataset.race = race;
      btn.disabled = locked;
      btn.innerHTML = `<img src="${pilotArtPath(race, 'portrait')}" alt="" loading="lazy"><span class="ce-po-meta"><b>${data.name}</b><small>${locked ? `🔒 ${donor.name} ур. 5` : donor.id === 'adventurer' ? 'Базовый' : donor.name}</small></span>`;
      btn.addEventListener('click', () => {
        if (!current() || locked) return;
        draft.race = race;
        raceSelect.value = race;
        refresh();
      });
      pilotGrid.appendChild(btn);
    }
    pilotBody.appendChild(pilotGrid);
  } else {
    const lockNote = document.createElement('div');
    lockNote.className = 'ce-lock-banner';
    lockNote.innerHTML = `<span aria-hidden="true">🔒</span><span>${id === 'adventurer' ? 'У Авантюриста всегда пилот Наёмник.' : 'Смена пилота откроется на уровне меха 5 (пилоты других мехов — при их уровне 5).'}</span>`;
    pilotBody.appendChild(lockNote);
  }
  pilotAcc.appendChild(pilotBody);
  fields.appendChild(pilotAcc);

  // ---- ACCORDION 2: PERKS & FLAWS (LUXURY MEDALLION TILES + INLINE PICKER) ----
  const traitsAcc = document.createElement('details');
  traitsAcc.className = 'ce-acc';
  traitsAcc.dataset.configSource = 'mech';
  const traitsSum = document.createElement('summary');
  traitsSum.className = 'ce-acc-sum';
  traitsSum.innerHTML = `<span class="ce-sum-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v18M5 7h14M7 7 4 13a3 3 0 0 0 6 0L7 7Zm10 0-3 6a3 3 0 0 0 6 0l-3-6ZM8 21h8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></span><div class="ce-sum-text"><span class="ce-sum-kicker">Пассивы и изъяны</span><strong class="ce-sum-val" id="ce-traits-sum-val"></strong></div><span class="ce-sum-badge" id="ce-traits-sum-badge"></span><span class="ce-chevron" aria-hidden="true">▾</span>`;
  traitsAcc.appendChild(traitsSum);
  const traitsBody = document.createElement('div');
  traitsBody.className = 'ce-acc-body';
  const traitsNote = document.createElement('p');
  traitsNote.className = 'ce-mini-note';
  traitsNote.textContent = info.editable
    ? 'Пассив работает только в паре с изъяном. Тапни по плитке открытой пары, чтобы выбрать.'
    : 'Пассив работает только в паре с изъяном; повторы не складываются.';
  traitsBody.appendChild(traitsNote);

  const traitsHiddenWrap = document.createElement('div');
  traitsHiddenWrap.className = 'ce-sr-wrap';
  traitsHiddenWrap.setAttribute('aria-hidden', 'true');
  traitsBody.appendChild(traitsHiddenWrap);

  const traitSelects = { perks: [], flaws: [] };
  const pairUi = [];
  session.activeTraitSlot = null; // { kind: 'perks'|'flaws', slot: 1..3 }

  for (let i = 0; i < 4; i++) {
    const isFixed = i === 0;
    const isOpenSlot = info.editable && !isFixed && info.pairSlots[i];
    const pairCard = document.createElement('div');
    pairCard.className = 'ce-pair-card' + (isFixed ? ' is-fixed' : !isOpenSlot ? ' is-locked' : '');

    const perkOpts = [{ value: '', label: 'Нет' }, ...Object.entries(CLASS_TRAITS.perks).map(([name, data]) => ({
      value: name, label: data.name + (isTraitUnlocked('perks', name) ? '' : ' 🔒'), locked: !isTraitUnlocked('perks', name),
    }))];
    const flawOpts = [{ value: '', label: 'Нет' }, ...Object.entries(CLASS_TRAITS.flaws).map(([name, data]) => ({
      value: name, label: data.name + (isTraitUnlocked('flaws', name) ? '' : ' 🔒'), locked: !isTraitUnlocked('flaws', name),
    }))];

    const perkSel = makeSelect('perks', i, perkOpts, !isOpenSlot, false);
    const flawSel = makeSelect('flaws', i, flawOpts, !isOpenSlot, false);
    traitsHiddenWrap.append(perkSel, flawSel);
    traitSelects.perks.push(perkSel);
    traitSelects.flaws.push(flawSel);

    if (isFixed) {
      const pKey = draft.perks[0], fKey = draft.flaws[0];
      const pData = pKey ? CLASS_TRAITS.perks[pKey] : null;
      const fData = fKey ? CLASS_TRAITS.flaws[fKey] : null;
      pairCard.innerHTML = `
        <div class="ce-pair-head"><span>Пара 1 · встроенная</span><span class="ce-pair-lock">Фикс</span></div>
        ${pData || fData ? `<div class="ce-trait-tiles">
          <div class="ce-trait-tile is-perk is-fixed">
            <div class="ce-tt-top">${raidTraitIcon('perks', pKey)}<div class="ce-tt-head"><span class="ce-tt-role">+ Пассив</span><strong class="ce-tt-name">${pData ? pData.name : 'Нет'}</strong></div></div>
            <p class="ce-tt-desc">${pData ? pData.desc : 'Без пассива'}</p>
          </div>
          <div class="ce-trait-tile is-flaw is-fixed">
            <div class="ce-tt-top">${raidTraitIcon('flaws', fKey)}<div class="ce-tt-head"><span class="ce-tt-role">− Изъян</span><strong class="ce-tt-name">${fData ? fData.name : 'Нет'}</strong></div></div>
            <p class="ce-tt-desc">${fData ? fData.desc : 'Без изъяна'}</p>
          </div>
        </div>` : '<p class="ce-mini-note">У Авантюриста нет пассивов и изъянов.</p>'}`;
      pairUi.push(null);
    } else if (!isOpenSlot) {
      const row = document.createElement('div');
      row.className = 'ce-pair-locked-row';
      row.innerHTML = `<span>🔒 Пара ${i + 1}</span><span>Откроется на уровне меха ${CLASS_PAIR_LEVELS[i]}</span>`;
      pairCard.appendChild(row);
      pairUi.push(null);
    } else {
      const head = document.createElement('div');
      head.className = 'ce-pair-head';
      head.innerHTML = `<span>Пара ${i + 1}</span><span class="ce-pair-open">С ур. ${CLASS_PAIR_LEVELS[i]}</span>`;
      pairCard.appendChild(head);

      const tilesRow = document.createElement('div');
      tilesRow.className = 'ce-trait-tiles';

      const perkBtn = document.createElement('button');
      perkBtn.type = 'button';
      perkBtn.className = 'ce-trait-tile is-perk';
      perkBtn.dataset.traitKind = 'perks';
      perkBtn.dataset.traitSlot = String(i);
      perkBtn.addEventListener('click', () => {
        if (!current()) return;
        const active = session.activeTraitSlot;
        session.activeTraitSlot = active && active.kind === 'perks' && active.slot === i ? null : { kind: 'perks', slot: i };
        renderTraitPicker();
      });

      const flawBtn = document.createElement('button');
      flawBtn.type = 'button';
      flawBtn.className = 'ce-trait-tile is-flaw';
      flawBtn.dataset.traitKind = 'flaws';
      flawBtn.dataset.traitSlot = String(i);
      flawBtn.addEventListener('click', () => {
        if (!current()) return;
        const active = session.activeTraitSlot;
        session.activeTraitSlot = active && active.kind === 'flaws' && active.slot === i ? null : { kind: 'flaws', slot: i };
        renderTraitPicker();
      });

      tilesRow.append(perkBtn, flawBtn);
      const pickerPanel = document.createElement('div');
      pickerPanel.className = 'ce-trait-picker';
      pickerPanel.hidden = true;
      pairCard.append(tilesRow, pickerPanel);
      pairUi.push({ pairCard, perkBtn, flawBtn, pickerPanel });
    }
    traitsBody.appendChild(pairCard);
  }
  traitsAcc.appendChild(traitsBody);
  fields.appendChild(traitsAcc);

  function renderTraitPicker() {
    const active = session.activeTraitSlot;
    for (let i = 0; i < 4; i++) {
      const ui = pairUi[i];
      if (!ui) continue;
      const isPerkOpen = !!(active && active.kind === 'perks' && active.slot === i);
      const isFlawOpen = !!(active && active.kind === 'flaws' && active.slot === i);
      ui.perkBtn.classList.toggle('is-picking', isPerkOpen);
      ui.flawBtn.classList.toggle('is-picking', isFlawOpen);
      if (!isPerkOpen && !isFlawOpen) {
        ui.pickerPanel.hidden = true;
        ui.pickerPanel.innerHTML = '';
        continue;
      }
      const kind = active.kind;
      const isFlaw = kind === 'flaws';
      const curVal = draft[kind][i] || '';
      const panel = ui.pickerPanel;
      panel.hidden = false;
      panel.className = 'ce-trait-picker ' + (isFlaw ? 'is-flaw' : 'is-perk');
      panel.innerHTML = '';

      const header = document.createElement('div');
      header.className = 'ce-sp-head';
      header.innerHTML = `<span>Пара ${i + 1} · <b>${isFlaw ? '− Выбор изъяна' : '+ Выбор пассива'}</b></span><button type="button" class="ce-sp-close" aria-label="Закрыть выбор">✕</button>`;
      header.querySelector('.ce-sp-close').addEventListener('click', () => { session.activeTraitSlot = null; renderTraitPicker(); });
      panel.appendChild(header);

      const grid = document.createElement('div');
      grid.className = 'ce-tp-grid';

      if (curVal) {
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'ce-tp-clear';
        clearBtn.textContent = isFlaw ? '↺ Убрать изъян из этой пары' : '↺ Убрать пассив из этой пары';
        clearBtn.addEventListener('click', () => {
          if (!current()) return;
          draft[kind][i] = null;
          traitSelects[kind][i].value = '';
          session.activeTraitSlot = null;
          refresh();
        });
        panel.appendChild(clearBtn);
      }

      for (const [key, data] of Object.entries(CLASS_TRAITS[kind])) {
        const unlocked = isTraitUnlocked(kind, key);
        const usedElsewhere = draft[kind].some((other, idx) => idx !== i && other === key);
        const ownerCls = CLASSES.find(c => (isFlaw ? c.flaw : c.perk) === key);
        const isSelected = curVal === key;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'ce-tp-card ' + (isFlaw ? 'is-flaw' : 'is-perk')
          + (isSelected ? ' is-selected' : '')
          + (usedElsewhere ? ' is-used' : '')
          + (!unlocked ? ' is-locked' : '');
        card.dataset.traitPick = key;
        card.disabled = !unlocked || usedElsewhere;
        const subText = !unlocked
          ? `Откроет мех «${ownerCls ? ownerCls.name : 'донор'}»`
          : usedElsewhere
            ? 'Уже стоит в другой паре'
            : data.desc;
        card.innerHTML = `
          <div class="ce-tp-top">
            ${raidTraitIcon(kind, key)}
            <div class="ce-tp-meta">
              <b>${data.name}${!unlocked ? ' 🔒' : ''}</b>
              ${isSelected ? '<em class="ce-tp-tag">Выбран</em>' : usedElsewhere ? '<em class="ce-tp-tag is-dim">Занят</em>' : ''}
            </div>
          </div>
          <small>${subText}</small>`;
        card.addEventListener('click', () => {
          if (!current() || card.disabled) return;
          draft[kind][i] = key;
          traitSelects[kind][i].value = key;
          session.activeTraitSlot = null;
          refresh();
        });
        grid.appendChild(card);
      }
      panel.appendChild(grid);
      panel.scrollIntoView?.({ block: 'nearest' });
    }
  }

  // ---- ACCORDION 3: SKILLS (20 MEDALLIONS) ----
  const skillsAcc = document.createElement('details');
  skillsAcc.className = 'ce-acc';
  skillsAcc.dataset.configSource = 'mech';
  const skillsSum = document.createElement('summary');
  skillsSum.className = 'ce-acc-sum';
  skillsSum.innerHTML = `<span class="ce-sum-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m12 3 3 6 6 3-6 3-3 6-3-6-6-3 6-3 3-6Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg></span><div class="ce-sum-text"><span class="ce-sum-kicker">Навыки меха</span><strong class="ce-sum-val" id="class-replacement-count" role="status"></strong></div><span class="ce-sum-badge" id="ce-skills-sum-badge"></span><span class="ce-chevron" aria-hidden="true">▾</span>`;
  skillsAcc.appendChild(skillsSum);
  const skillsBody = document.createElement('div');
  skillsBody.className = 'ce-acc-body';

  const count = skillsSum.querySelector('#class-replacement-count');
  const skillNote = document.createElement('p');
  skillNote.className = 'ce-mini-note';
  skillNote.textContent = id === 'adventurer'
    ? 'Пул наград при повышении уровня — все открытые навыки.'
    : info.editable && info.replacementLimit > 0
      ? 'Пул наград при повышении уровня. Тапни по медальону, чтобы заменить навык.'
      : 'Пул наград при повышении уровня. Замены открываются с уровня меха 2.';
  skillsBody.appendChild(skillNote);

  const skillSlotButtons = [];
  const skillSelects = [];
  let skillPickerPanel = null;

  if (id === 'adventurer') {
    const advGrid = document.createElement('div');
    advGrid.className = 'ce-skill-grid ce-skill-grid-readonly';
    const unlockedSkills = activeSkillDefinitions(false).filter(s => isSkillUnlocked(s.id)).sort((a, b) => a.native - b.native);
    for (const sk of unlockedSkills) {
      const tile = document.createElement('div');
      tile.className = 'ce-skill-tile is-readonly';
      tile.innerHTML = `${raidModuleIcon(sk.id)}<span>${sk.name}</span>`;
      advGrid.appendChild(tile);
    }
    skillsBody.appendChild(advGrid);
  } else {
    const skillGrid = document.createElement('div');
    skillGrid.className = 'ce-skill-grid';
    const hiddenSelectWrap = document.createElement('div');
    hiddenSelectWrap.className = 'ce-sr-wrap';
    hiddenSelectWrap.setAttribute('aria-hidden', 'true');
    const allSorted = activeSkillDefinitions(false).filter(s => !s.nativeOnly).sort((a, b) => a.native - b.native);

    for (let i = 0; i < 20; i++) {
      const base = SKILL_BY_ID[info.baseSkills[i]];
      const opts = [{ value: '', label: base.name + ' · по умолчанию' },
        ...allSorted.filter(s => s.id !== base.id).map(skill => ({
          value: skill.id, label: skill.name + (isSkillUnlocked(skill.id) ? '' : ' · мех-источник: ур. 10'), locked: !isSkillUnlocked(skill.id),
        }))];
      const sel = makeSelect('replacements', i, opts, !info.editable || i === 0 || info.replacementLimit === 0, false);
      hiddenSelectWrap.appendChild(sel);
      skillSelects.push(sel);

      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'ce-skill-tile' + (i === 0 ? ' is-native' : '');
      tile.dataset.skillSlot = String(i);
      tile.disabled = !info.editable || i === 0 || info.replacementLimit === 0;
      tile.addEventListener('click', () => {
        if (!current() || tile.disabled) return;
        session.activeSkillSlot = session.activeSkillSlot === i ? null : i;
        renderSkillPicker();
      });
      skillGrid.appendChild(tile);
      skillSlotButtons.push(tile);
    }
    skillsBody.append(hiddenSelectWrap, skillGrid);

    skillPickerPanel = document.createElement('div');
    skillPickerPanel.className = 'ce-skill-picker';
    skillPickerPanel.hidden = true;
    skillsBody.appendChild(skillPickerPanel);
  }
  skillsAcc.appendChild(skillsBody);
  fields.appendChild(skillsAcc);

  // Mutually exclusive accordion: opening any section collapses the other two
  const editorAccordions = [pilotAcc, traitsAcc, skillsAcc];
  for (const acc of editorAccordions) {
    acc.addEventListener('toggle', () => {
      if (!current() || !acc.open) return;
      for (const other of editorAccordions) {
        if (other !== acc && other.open) other.open = false;
      }
      if (acc !== skillsAcc && session.activeSkillSlot != null) {
        session.activeSkillSlot = null;
        renderSkillPicker();
      }
      if (acc !== traitsAcc && session.activeTraitSlot != null) {
        session.activeTraitSlot = null;
        renderTraitPicker();
      }
    });
  }

  function renderSkillPicker() {
    if (!skillPickerPanel) return;
    const slot = session.activeSkillSlot;
    skillSlotButtons.forEach((btn, idx) => btn.classList.toggle('is-picking', idx === slot));
    if (slot == null) { skillPickerPanel.hidden = true; skillPickerPanel.innerHTML = ''; return; }
    const base = SKILL_BY_ID[info.baseSkills[slot]];
    const currentRep = draft.replacements[slot] || '';
    const used = draft.replacements.filter(Boolean).length;
    const canAddNew = !!currentRep || used < info.replacementLimit;
    const allSorted = activeSkillDefinitions(false).filter(s => !s.nativeOnly && s.id !== base.id).sort((a, b) => a.native - b.native);

    skillPickerPanel.hidden = false;
    skillPickerPanel.innerHTML = '';
    const header = document.createElement('div');
    header.className = 'ce-sp-head';
    header.innerHTML = `<span>Слот #${slot + 1} · база: <b>${base.name}</b></span><button type="button" class="ce-sp-close" aria-label="Закрыть выбор">✕</button>`;
    header.querySelector('.ce-sp-close').addEventListener('click', () => { session.activeSkillSlot = null; renderSkillPicker(); });
    skillPickerPanel.appendChild(header);

    if (!canAddNew) {
      const limitMsg = document.createElement('p');
      limitMsg.className = 'ce-mini-note ce-warn-note';
      limitMsg.textContent = `Лимит замен исчерпан (${used} из ${info.replacementLimit}). Сначала верни любой заменённый слот к базовому.`;
      skillPickerPanel.appendChild(limitMsg);
      return;
    }

    const list = document.createElement('div');
    list.className = 'ce-sp-list';

    const defBtn = document.createElement('button');
    defBtn.type = 'button';
    defBtn.className = 'ce-sp-item' + (!currentRep ? ' is-selected' : '');
    defBtn.innerHTML = `${raidModuleIcon(base.id)}<span class="ce-sp-meta"><b>↺ ${base.name} (по умолчанию)</b><small>${base.desc}</small></span>`;
    defBtn.addEventListener('click', () => {
      if (!current()) return;
      draft.replacements[slot] = null;
      skillSelects[slot].value = '';
      session.activeSkillSlot = null;
      refresh();
    });
    list.appendChild(defBtn);

    for (const sk of allSorted) {
      const unlocked = isSkillUnlocked(sk.id);
      const ownerCls = CLASSES.find(c => c.uniqueSkill === sk.id);
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'ce-sp-item' + (currentRep === sk.id ? ' is-selected' : '') + (!unlocked ? ' is-locked' : '');
      item.disabled = !unlocked;
      item.innerHTML = `${raidModuleIcon(sk.id)}<span class="ce-sp-meta"><b>${sk.name}${unlocked ? '' : ` 🔒`}</b><small>${unlocked ? sk.desc : `Откроется на ур. 10 меха «${ownerCls ? ownerCls.name : 'донора'}»`}</small></span>`;
      item.addEventListener('click', () => {
        if (!current() || !unlocked) return;
        draft.replacements[slot] = sk.id;
        skillSelects[slot].value = sk.id;
        session.activeSkillSlot = null;
        refresh();
      });
      list.appendChild(item);
    }
    skillPickerPanel.appendChild(list);
    skillPickerPanel.scrollIntoView?.({ block: 'nearest' });
  }

  const status = el('class-editor-status'), save = el('class-editor-save');
  const back = el('class-editor-back'), defaults = el('class-editor-reset');
  save.hidden = !info.editable; defaults.hidden = !info.editable;
  status.textContent = ''; status.hidden = true;

  function refresh() {
    if (!current()) return;
    const used = draft.replacements.filter(Boolean).length;
    count.textContent = id === 'adventurer' ? 'Все открытые' : `Заменено ${used} из ${info.replacementLimit}`;
    const skillsBadge = skillsSum.querySelector('#ce-skills-sum-badge');
    if (skillsBadge) {
      skillsBadge.textContent = id === 'adventurer' ? 'Пул' : info.replacementLimit > 0 ? `${used}/${info.replacementLimit}` : 'Ур. 2 🔒';
      skillsBadge.classList.toggle('is-accent', used > 0);
    }

    // Update Pilot summary & active card
    const raceData = RACE_INFO[draft.race] || RACE_INFO.Human;
    const parts = splitPilotDesc(raceData.desc);
    const sumImg = pilotSum.querySelector('#ce-pilot-sum-img');
    if (sumImg) sumImg.src = pilotArtPath(draft.race, 'portrait');
    const sumName = pilotSum.querySelector('#ce-pilot-sum-name');
    if (sumName) sumName.textContent = raceData.name;
    const sumBadge = pilotSum.querySelector('#ce-pilot-sum-badge');
    if (sumBadge) {
      sumBadge.textContent = info.canChangeRace ? 'Сменить' : id === 'adventurer' ? 'Фикс' : 'Ур. 5 🔒';
      sumBadge.classList.toggle('is-accent', info.canChangeRace);
    }
    pilotActiveCard.innerHTML = `
      <img class="ce-pilot-img" src="${pilotArtPath(draft.race, 'portrait')}" alt="">
      <div class="ce-pilot-info">
        <div class="ce-pilot-name">${raceData.name}</div>
        <p class="ce-pilot-bonus"><b>✦</b> ${parts.bonus}</p>
        ${parts.nemesis ? `<p class="ce-pilot-nemesis"><b>💀 Смертный враг:</b> ${parts.nemesis}</p>` : ''}
      </div>`;
    if (pilotGrid) {
      pilotGrid.querySelectorAll('.ce-pilot-option').forEach(btn => {
        btn.classList.toggle('is-selected', btn.dataset.race === draft.race);
      });
    }

    // Sync select constraints & disabled options
    for (const { input, key, index, options } of controls) for (let n = 0; n < options.length; n++) {
      const option = options[n], value = option.value;
      const duplicate = ['perks', 'flaws'].includes(key) && value && draft[key].some((other, i) => i !== index && other === value);
      const exhausted = key === 'replacements' && value && !draft.replacements[index] && used >= info.replacementLimit;
      input.options[n].disabled = !!(option.locked || duplicate || exhausted);
    }

    // Update Traits summary & full descriptions
    const unpaired = draft.perks.findIndex((perk, i) => perk && !draft.flaws[i]);
    const activePairsCount = draft.perks.filter((p, i) => p || draft.flaws[i]).length;
    const maxOpenPairs = info.pairSlots.filter(Boolean).length;
    const traitsVal = traitsSum.querySelector('#ce-traits-sum-val');
    const activeTags = [];
    for (let i = 0; i < 4; i++) {
      if (draft.perks[i] && CLASS_TRAITS.perks[draft.perks[i]]) activeTags.push(CLASS_TRAITS.perks[draft.perks[i]].name);
    }
    if (traitsVal) traitsVal.textContent = activeTags.length ? activeTags.join(' · ') : 'Без пассивов';
    const traitsBadge = traitsSum.querySelector('#ce-traits-sum-badge');
    if (traitsBadge) {
      if (unpaired >= 0) {
        traitsBadge.textContent = '⚠ Нужен изъян';
        traitsBadge.className = 'ce-sum-badge is-warn';
      } else {
        traitsBadge.textContent = id === 'adventurer' ? 'Нет' : `${activePairsCount}/${maxOpenPairs} пар`;
        traitsBadge.className = 'ce-sum-badge' + (maxOpenPairs > 1 ? ' is-accent' : '');
      }
    }
    for (let i = 0; i < 4; i++) {
      const ui = pairUi[i];
      if (!ui) continue;
      const pKey = draft.perks[i], fKey = draft.flaws[i];
      const pData = pKey ? CLASS_TRAITS.perks[pKey] : null;
      const fData = fKey ? CLASS_TRAITS.flaws[fKey] : null;
      const needsFlaw = !!(pKey && !fKey);
      ui.pairCard.classList.toggle('is-invalid', needsFlaw);
      ui.perkBtn.classList.toggle('is-empty', !pData);
      ui.flawBtn.classList.toggle('is-empty', !fData);
      ui.flawBtn.classList.toggle('is-needs-flaw', needsFlaw);
      ui.perkBtn.innerHTML = `
        <div class="ce-tt-top">
          ${raidTraitIcon('perks', pKey)}
          <div class="ce-tt-head">
            <span class="ce-tt-role">+ Пассив</span>
            <strong class="ce-tt-name">${pData ? pData.name : 'Выбрать'}</strong>
          </div>
          <em class="ce-tt-action" aria-hidden="true">${pData ? '⇄' : '+'}</em>
        </div>
        <p class="ce-tt-desc">${pData ? pData.desc : 'Нажми, чтобы добавить пассив'}</p>`;
      ui.flawBtn.innerHTML = `
        <div class="ce-tt-top">
          ${raidTraitIcon('flaws', fKey)}
          <div class="ce-tt-head">
            <span class="ce-tt-role">− Изъян</span>
            <strong class="ce-tt-name">${fData ? fData.name : needsFlaw ? 'Выбери!' : 'Выбрать'}</strong>
          </div>
          <em class="ce-tt-action" aria-hidden="true">${fData ? '⇄' : '+'}</em>
        </div>
        <p class="ce-tt-desc">${fData ? fData.desc : needsFlaw ? '⚠ Обязателен в пару к пассиву' : 'Нажми, чтобы добавить изъян'}</p>`;
    }
    renderTraitPicker();

    // Update 20 skill medallion tiles
    skillSlotButtons.forEach((tile, i) => {
      const baseId = info.baseSkills[i];
      const repId = draft.replacements[i];
      const activeId = repId || baseId;
      const sk = SKILL_BY_ID[activeId] || SKILL_BY_ID[baseId];
      tile.classList.toggle('is-replaced', !!repId);
      tile.innerHTML = `${raidModuleIcon(activeId)}<span>${sk.name}</span>${i === 0 ? '<em class="ce-sk-tag">Род.</em>' : repId ? '<em class="ce-sk-tag is-rep">⇄</em>' : ''}`;
    });
    renderSkillPicker();

    // Status & Save button
    const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
    save.disabled = !info.editable || unpaired >= 0 || used > info.replacementLimit;
    if (unpaired >= 0) {
      status.textContent = `Выбери изъян для пары ${unpaired + 1} или убери её пассив.`;
      status.className = 'class-editor-status is-warn';
      status.hidden = false;
    } else if (info.editable && dirty) {
      status.textContent = 'Изменения ещё не сохранены.';
      status.className = 'class-editor-status';
      status.hidden = false;
    } else {
      status.textContent = '';
      status.className = 'class-editor-status';
      status.hidden = true;
    }
  }

  // on* is replaced on every opening; the session identity also guards detached
  // controls and queued events after cancel/reset/newGame or switching classes.
  back.onclick = () => { if (current()) closeClassEditor(); };
  defaults.onclick = () => { if (current()) openClassEditor(id, true); };
  save.onclick = () => {
    if (!current() || save.disabled || !info.editable) return;
    if (!saveClassConfig(id, draft)) {
      status.textContent = 'Не удалось сохранить настройки в браузере. Освободи место или разреши локальное хранилище.';
      status.className = 'class-editor-status is-warn';
      status.hidden = false;
      return;
    }
    renderClassPicker(); closeClassEditor();
  };
  refresh(); return true;
}
export function renderPickerResumeBar() {
  const section = el('picker-resume-section');
  const bar = el('picker-resume-bar');
  const primary = el('picker-resume');
  if (!primary) return;
  if (bar) bar.querySelectorAll('.picker-resume-alt').forEach(node => node.remove());
  const runs = savedRunsList();
  if (!runs.length) {
    primary.hidden = true;
    delete primary.dataset.resumeMode;
    delete primary.dataset.resumeClass;
    if (section) section.hidden = true;
    if (bar) { bar.hidden = true; bar.dataset.count = '0'; bar.style.removeProperty('--resume-cols'); }
    return;
  }
  const count = runs.length;
  if (section) section.hidden = false;
  if (bar) {
    bar.hidden = false;
    bar.dataset.count = String(count);
    bar.style.setProperty('--resume-cols', String(count));
  }
  const fillBtn = (btn, run) => {
    const meta = MODE_RESUME_META[run.mode] || MODE_RESUME_META.classic;
    const loc = Object.hasOwn(RAID_REGIONS, run.region) ? RAID_REGIONS[run.region] : null;
    const turnText = run.mode === 'sprint' ? `Ход ${run.turn}/100` : `Ход ${run.turn}`;
    const mechId = CLASS_BY_ID[run.classId] ? run.classId : 'adventurer';
    const mechName = CLASS_BY_ID[mechId]?.name || 'Мех';
    btn.dataset.resumeMode = run.mode;
    btn.dataset.resumeClass = mechId;
    btn.innerHTML =
      `<span class="resume-mode-caption">${meta.icon} ${meta.name}</span>` +
      `<span class="resume-plate">` +
        `<span class="resume-card-inner">` +
          `<span class="resume-mech"><img class="resume-mech-img" src="miniapp_preview/assets/mech_${mechId}.webp" alt="" draggable="false" decoding="async"></span>` +
          `<span class="resume-turn">${turnText}</span>` +
        `</span>` +
      `</span>` +
      (loc ? `<span class="resume-loc">${loc.short}</span>` : '');
    btn.title = `Продолжить: ${meta.icon} ${meta.name} · «${mechName}»${loc ? ` · ${loc.title}` : ''}, ${turnText.toLowerCase()}`;
    btn.setAttribute('aria-label', btn.title);
  };
  primary.hidden = false;
  fillBtn(primary, runs[0]);
  if (bar && count > 1) {
    for (let i = 1; i < count; i++) {
      const run = runs[i];
      const alt = document.createElement('button');
      alt.type = 'button';
      alt.className = 'btn picker-resume-btn picker-resume-alt';
      fillBtn(alt, run);
      alt.addEventListener('click', () => resumeFromClassPicker(run.mode));
      bar.appendChild(alt);
    }
  }
}
export function showClassPicker() {
  closeGameSettings(false);
  closeRetune(false);
  if (S?.resolving || S?.pendingModal) return false;
  const picker = el('class-picker');
  if (!picker) { newGame(); return true; }
  closeClassEditor(false); pickerAffinities.clear(); renderClassPicker(); pickerOpen = true;
  renderPickerResumeBar();
  syncRaidModeUi(readSavedRaidMode(), false);
  picker.classList.add('show');
  const card = el('picker-card'); if (card) card.scrollTop = 0;
  syncIntroMusic();
  return true;
}
export function resumeFromClassPicker(mode = null) {
  if (!pickerOpen) return;
  const targetMode = mode ? normalizeRunMode(mode) : (el('picker-resume')?.dataset?.resumeMode || null);
  if (!S || S.over) { resumeSavedRun(targetMode); return; }
  if (targetMode && normalizeRunMode(S.mode) !== targetMode) {
    if (SAVE_CONFLICT) { flash('Обнови страницу: сохранение изменено в другой вкладке'); return; }
    saveRun();
    resumeSavedRun(targetMode);
    return;
  }
  if (SAVE_CONFLICT) { flash('Обнови страницу: сохранение изменено в другой вкладке'); return; }
  closeClassEditor(false); pickerOpen = false; el('class-picker').classList.remove('show');
  syncIntroMusic();
  el('menu-btn')?.focus();
}

export function requestNewGame(classId = getSelectedClassId()) {
  if (UPDATES_OPEN) return false;
  if (!isClassUnlocked(classId)) return false;
  const targetMode = normalizeRunMode(el('mode-select')?.value || 'classic');
  const liveSameMode = !!(S && !S.over && normalizeRunMode(S.mode) === targetMode);
  const savedSameMode = savedRunInfo(targetMode);
  if (!liveSameMode && !savedSameMode && !hasPendingProgress()) {
    setSelectedClassId(classId); newGame(); return true;
  }
  const wrap = el('restart-modal');
  if (!wrap) return false;
  set_NEW_RUN_REQUEST({ classId, runId: RUN_ID, focus: document.activeElement, affinity: preparedPilotAffinity(classId) });
  const meta = MODE_RESUME_META[targetMode] || MODE_RESUME_META.classic;
  const text = el('restart-confirm-text');
  if (text) text.textContent = (hasPendingProgress() ? 'Результат или достижения ещё не записаны в историю. Новый может удалить их резервную запись. ' : '')
    + `Забег в режиме «${meta.icon} ${meta.name}» будет заменён новым: «${CLASS_BY_ID[classId].name}». Остальные режимы сохранятся. Настройки и уровни мехов не пропадут.`;
  wrap.classList.add('show'); el('restart-cancel')?.focus();
  return false;
}
export function cancelNewGame() {
  const previous = NEW_RUN_REQUEST; set_NEW_RUN_REQUEST(null);
  el('restart-modal')?.classList.remove('show'); previous?.focus?.focus();
}

// Opt-in Telegram UI bridge. This is NOT authentication: the Pages demo is
// public; admission only controls its bot launcher. Only the SDK numeric ID
// selects a local namespace. No initData/profile is sent to a server or cloud.
export let TELEGRAM_APP = null;
export let TELEGRAM_BACK = null, TELEGRAM_CONFIRM = null, TELEGRAM_EXIT = null;
export function telegramCall(target, method, ...args) {
  try { if (typeof target?.[method] === 'function') { target[method](...args); return true; } }
  catch (ignored) { /* Old clients/SDK failures must not break the game. */ }
  return false;
}
export function telegramNotice(text) {
  for (const id of ['picker-telegram-status', 'menu-telegram-status', 'run-telegram-status']) {
    const node = el(id); if (node) { node.textContent = text; node.hidden = false; }
  }
}
export function telegramLayer(id) { return !!el(id)?.classList.contains('show'); }
export function syncTelegramChrome() {
  if (!TELEGRAM_APP) return;
  const exit = el('gameover-close'); if (exit) exit.hidden = false; // also a late SDK connection
  const live = !!S && !S.over;
  // Back belongs to nested views only. At the board/reward root Telegram
  // must keep its native Close control, not trap the user in a menu loop.
  const back = UPDATES_OPEN || !!GAME_SETTINGS || HISTORY_OPEN || !!RETUNE_DRAFT || !!classEditor || pickerOpen && live
    || ['help-modal', 'beginner-guide', 'restart-modal', 'menu-modal', 'exit-modal'].some(telegramLayer)
    || isReadOnlyModal(S?.pendingModal) || finishedRunView();
  if (back !== TELEGRAM_BACK) { telegramCall(TELEGRAM_APP.BackButton, back ? 'show' : 'hide'); TELEGRAM_BACK = back; }
  if (live !== TELEGRAM_CONFIRM) { telegramCall(TELEGRAM_APP, live ? 'enableClosingConfirmation' : 'disableClosingConfirmation'); TELEGRAM_CONFIRM = live; }
}
export function cancelTelegramExit(focus = true) {
  const previous = TELEGRAM_EXIT; TELEGRAM_EXIT = null;
  const wrap = el('exit-modal');
  if (wrap) { wrap.classList.remove('show'); wrap.hidden = true; }
  if (focus) previous?.focus?.focus();
}
export function requestTelegramClose(discard = false) {
  if (!TELEGRAM_APP) return false;
  closeGameSettings(false);
  closeRetune(false);
  cancelPointerGesture();
  // A pending reward is a resumable checkpoint, not a reason to forbid exit.
  // close() can bypass the native closing prompt, so an unsuccessful write
  // needs our explicit, accessible discard confirmation before that request.
  const saved = !S || saveRun();
  if (!saved && !discard) {
    const wrap = el('exit-modal');
    if (!wrap) return false;
    TELEGRAM_EXIT = { runId: RUN_ID, focus: document.activeElement };
    el('exit-confirm-text').textContent = S?.over
      ? 'Результат завершённого забега не удалось надёжно сохранить. После закрытия результат или достижения могут потеряться. Остаться и повторить запись или всё равно закрыть?'
      : 'Текущий момент не удалось сохранить. После закрытия последние действия могут потеряться; продолжение не гарантируется. Остаться и повторить запись или всё равно закрыть?';
    wrap.hidden = false; wrap.classList.add('show'); el('exit-cancel')?.focus();
    syncTelegramChrome();
    return false;
  }
  cancelTelegramExit(false);
  if (telegramCall(TELEGRAM_APP, 'close')) {
    const exit = el('gameover-close'); if (exit) exit.disabled = true;
    return true;
  }
  telegramNotice('Команда закрытия недоступна. Вернись в игру и используй кнопку закрытия Telegram в шапке.');
  flash('Для выхода используй кнопку закрытия Telegram в шапке');
  syncTelegramChrome();
  return false;
}
export function telegramBack() {
  // A read-only notice has no gesture/reward to cancel underneath it.
  if (UPDATES_OPEN) { closeUpdateNotice(); return; }
  if (GAME_SETTINGS) { closeGameSettings(); return; }
  if (RETUNE_DRAFT) { closeRetune(); return; }
  cancelPointerGesture();
  if (telegramLayer('exit-modal')) cancelTelegramExit();
  else if (telegramLayer('restart-modal')) cancelNewGame();
  else if (telegramLayer('beginner-guide')) { closeBeginnerGuide({ focus: true }); }
  else if (telegramLayer('help-modal')) { el('help-modal').classList.remove('show'); el('menu-btn')?.focus(); }
  else if (HISTORY_OPEN) closeRunHistory();
  else if (classEditor) closeClassEditor();
  else if (pickerOpen && S && !S.over) resumeFromClassPicker();
  else if (telegramLayer('menu-modal')) { el('menu-modal').classList.remove('show'); el('menu-btn')?.focus(); }
  else if (isReadOnlyModal(S?.pendingModal)) closeModal();
  else if (finishedRunView()) leaveFinishedRun();
  else if (S?.pendingModal || S?.resolving) flash('Сначала заверши ход и выбор наград');
  syncTelegramChrome();
}
export function initTelegramPreview() {
  if (new URLSearchParams(window.location.search).get('telegram') !== '1') return;
  telegramNotice('Подключение Telegram… Сохранения здесь могут отличаться от браузерных.');
  const timeout = setTimeout(() => telegramNotice('Telegram SDK не загрузился. Без профиля сохранение недоступно, жесты Telegram не защищены. Открой Mini App заново.'), 8000);
  function connect() {
    clearTimeout(timeout);
    const tg = window.Telegram?.WebApp;
    // Presence is only a UI hint, never a trusted identity/permission check.
    if (!tg?.initData) { telegramNotice('Профиль Telegram не определён: открой Рейд кнопкой в своей личке бота. Игра без профиля не сохраняется.'); return; }
    if (TELEGRAM_APP) return;
    connectLocalProfile();
    TELEGRAM_APP = tg;
    document.documentElement.classList.add('telegram-preview');
    const close = el('menu-close'); if (close) close.textContent = 'Закрыть Mini App';
    const root = document.documentElement.style;
    const validHeight = value => Number.isFinite(value) && value >= 160 && value <= 10000;
    const inset = value => Number.isFinite(value) && value >= 0 && value <= 160 ? value : 0;
    function viewport(event) {
      if (event?.isStateStable === false) return;
      const height = validHeight(tg.viewportStableHeight) ? tg.viewportStableHeight : tg.viewportHeight;
      if (validHeight(height)) root.setProperty('--raid-tg-height', height + 'px');
      for (const side of ['top', 'bottom', 'left', 'right']) {
        root.setProperty('--raid-tg-safe-' + side, inset(tg.safeAreaInset?.[side]) + 'px');
        root.setProperty('--raid-tg-content-' + side, inset(tg.contentSafeAreaInset?.[side]) + 'px');
      }
      positionGameSettings();
    }
    telegramCall(tg, 'ready'); telegramCall(tg, 'expand');
    let canDisable = typeof tg.disableVerticalSwipes === 'function';
    try { if (typeof tg.isVersionAtLeast === 'function') canDisable = canDisable && tg.isVersionAtLeast('7.7'); } catch (ignored) { canDisable = false; }
    const protectedSwipes = canDisable && telegramCall(tg, 'disableVerticalSwipes');
    telegramCall(tg, 'setHeaderColor', '#140e22'); telegramCall(tg, 'setBackgroundColor', '#140e22');
    viewport();
    for (const event of ['viewportChanged', 'safeAreaChanged', 'contentSafeAreaChanged']) telegramCall(tg, 'onEvent', event, viewport);
    telegramCall(tg, 'onEvent', 'activated', event => { set_audioHostActive(true); viewport(event); syncIntroMusic(); });
    telegramCall(tg, 'onEvent', 'deactivated', () => {
      closeGameSettings(false); set_audioHostActive(false); stopMaterialAudio(); stopIntroMusic(); closeRetune(false);
      // Уход в хост бросает недостроенную цепочку: возвращение начинается
      // с чистого выбора, а не с продолжения прежнего.
      cancelPointerGesture(); if (S && !S.resolving) clearChain(); saveRun();
    });
    telegramCall(tg.BackButton, 'onClick', telegramBack);
    document.addEventListener('click', syncTelegramChrome);
    // Includes Escape and programmatic reader/editor changes, without timers
    // or touching any gameplay state. Mutations of host chrome are external.
    if (typeof window.MutationObserver === 'function') {
      const observer = new window.MutationObserver(syncTelegramChrome);
      for (const id of ['class-picker', 'class-editor', 'history-modal', 'help-modal', 'beginner-guide', 'restart-modal', 'exit-modal', 'menu-modal', 'modal', 'updates-modal', 'game-settings']) {
        const node = el(id); if (node) observer.observe(node, { attributes: true, attributeFilter: ['class', 'hidden'] });
      }
    }
    syncTelegramChrome();
    telegramNotice('Telegram · ' + String(tg.platform || 'клиент').slice(0, 24) + ' · облачный профиль' + (protectedSwipes ? '' : ' · свайпы Telegram не отключены: нужен более новый клиент.'));
  }
  if (window.Telegram?.WebApp) { connect(); return; }
  const sdk = document.createElement('script');
  sdk.src = 'https://telegram.org/js/telegram-web-app.js'; sdk.async = true;
  sdk.onload = connect;
  sdk.onerror = () => { clearTimeout(timeout); telegramNotice('Telegram SDK недоступен. Без профиля игра не сохраняется, жесты Telegram не защищены.'); };
  document.head.appendChild(sdk);
}


// Cross-module state setters
export function set_PREPARED_MECH_ID(v) { PREPARED_MECH_ID = v; return PREPARED_MECH_ID; }
export function inc_PREPARED_MECH_ID() { return PREPARED_MECH_ID++; }
export function set_activeDrag(v) { activeDrag = v; return activeDrag; }
export function inc_activeDrag() { return activeDrag++; }
export function set_pickerOpen(v) { pickerOpen = v; return pickerOpen; }
export function inc_pickerOpen() { return pickerOpen++; }
export function set_pickerGeneration(v) { pickerGeneration = v; return pickerGeneration; }
export function inc_pickerGeneration() { return pickerGeneration++; }
