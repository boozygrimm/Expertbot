// miniapp_preview/src/skills_flow.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { PROFILE_ID, PROFILE_PREFIX, TELEGRAM_PROFILE, profileStorage, profileStorageCheck, telegramProfileId } from './profile_visuals.js';
import { isEn, localizedItemName, tData, tx } from './i18n.js';
import { BONUS_BASE_CHANCE, CELL_COUNT, CLASSES, CLASS_BY_ID, CLASS_TRAITS, COLS, ELEMENTAL_COMBAT, GOLD_BOX_MAX, HEAL_PER_POTION, MAX_TROPHIES_PER_RUN, RACE_INFO, RAID_ELEMENTS, RAID_REGION, RAID_REGIONS, RETUNE_DRAFT, ROWS, RUN_REGION, SKILL_BY_ID, UPGRADE_BAR_MAX, applyRaidRegion, classLevelOf, clsRace, defaultClassConfig, equipmentTotals, getClassConfig, getSelectedClassId, hasFlaw, hasPerk, hasRetuneRules, initialEquipment, normaliseRaidMode, pilotAffinityDescription, preparedPilotAffinity, raidEmptyModuleIcon, raidModuleIcon, resourceYield, runPilotAffinity, saveRaidAppearance, set_ELEMENTAL_COMBAT, set_RETUNE_DRAFT, set_RUN_REGION, syncRaidShieldTexture, syncRaidWeaponTexture } from './config_data.js';
import { ACTION_TIMER, AFTER_ARRIVALS, DRAINING_ARRIVALS, HISTORY_OPEN, MODE_BASES, NEW_RUN_REQUEST, RESOURCE_BATCH, RNG_SEEDS, RUN_ID, S, SAVE_CONFLICT, SAVE_REVISION, SAVE_TIMER, SCROLL_LABEL_TIMER, SKULL_IMAGES, achievementCombo, checkPromotionAchievement, el, hasPendingProgress, inc_RUN_ID, newGameState, newHistoryId, normalizeRunMode, ownsRunSlot, qs, qsa, queueAchievement, randInt, random, retryRunHistory, runSaveKeyForMode, saveRun, saveSlotForState, seedRandom, set_ACTION_TIMER, set_ACTIVE_SAVE_MODE, set_AFTER_ARRIVALS, set_DRAINING_ARRIVALS, set_FINISHED_RECORD, set_NEW_RUN_REQUEST, set_RESOURCE_BATCH, set_RUN_SAVE_BASE, set_S, set_SAVE_CONFLICT, set_SAVE_TIMER, set_SCHEDULED_STEP, set_SCROLL_LABEL_TIMER, set_SKULL_UID, syncClassAchievements, withWeaponElement } from './state_storage.js';
import { closeRunHistory } from './cloud_api.js';
import { LAST_BOARD_ANIM_END, ORB_VIEWS, TROPHY_IMAGE, baseDamage, compactBoardAndRefill, createNewTile, effectiveChain, ensureChainable, hasCls, hasLegalChain, makeSkull, orbReducedMotion, primeOrbChain, renderBoard, renderChainTip, resetOrbPresentation, resetSpecialRoster, runScore, set_LAST_BOARD_ANIM_END, setupBoard, shuffle } from './board_combat.js';
import { audioCoinChain, audioKill, audioPotionChain, audioShieldChain, queueCombatHaptic, stopMaterialAudio, syncIntroMusic, trackSkillReadyHaptic } from './media_haptics.js';
import { chainSnapshot, damageHeroWithHaptics, endEnemyTurn, enemyPhase, lastStandTriggerIfNeeded, settleChain } from './turn_resolution.js';
import { activeDrag, advanceTrophyAt, cancelTelegramExit, checkTrophy, chooseLevelOptions, closeClassEditor, collectBlastResources, enemyGetAttack, fadeScrollLeechLabel, gameOver, inc_pickerGeneration, onPointerMove, openModal, pickerAffinities, pickerOpen, readTrophyRemaining, saveTrophyRemaining, set_activeDrag, set_pickerOpen, syncTelegramChrome, telegramLayer, trophyEligible } from './modals_garage.js';
import { GAME_SETTINGS, UPDATES_OPEN, closeGameSettings, openBeginnerGuide, shouldAutoShowBeginnerGuide, stopGuideLoop } from './init_onboarding.js';
import { recordStoryRegionVisited } from './story_lore.js';
import { closeAdventModal, stopGarageSnow } from './advent_cosmetics.js';
import { closeSeasonalModal, rollSeasonalBoardOrnamentDrop, showSeasonalCombatToast } from './seasonal_event.js';
import { isValentineEventWindow, rollValentineBoardDrop } from './valentine_event.js';
import { isSpringEventWindow, rollSpringBoardDrop } from './spring_event.js';
import { hangarPicnicOwnsDropSlot, isHangarPicnicEventWindow, recordHangarPicnicSpecialKill, rollHangarPicnicBoardDrop } from './hangar_picnic_event.js';
// --- HUD ------------------------------------------------------------------
export function fmt(n) { return String(Math.max(0, Math.round(n))); }

export function perShield() {
  return S.armorPerShield + S.hero.stats.dexterity + S.hero.stats.defense * 2;
}

export function bonusPct(kind, baseIncrease = 0) {
  // шанс бонуса (классика): 20% + 5% за соответствующий стат + 5% за хитрость
  const base = BONUS_BASE_CHANCE;
  const luck = S.hero.stats.luck, dex = S.hero.stats.dexterity, vit = S.hero.stats.vitality, str = S.hero.stats.strength, cha = S.hero.stats.charisma;
  const per = { coin: luck, shield: dex, potion: vit, xp: str }[kind] || 0;

  const offset = kind === 'coin' && hasPerk('Frugal') ? 10
    : kind === 'shield' && hasFlaw('Reckless') ? -10 : 0;
  const key = { coin: 'luck', shield: 'dexterity', potion: 'vitality', xp: 'strength' }[kind];
  const equipment = S.equipmentApplied?.[key] || 0;
  return Math.min(100, Math.round((base + .05 * (per - equipment) + .05 * cha) * 100) + offset + baseIncrease) + 5 * equipment;
}

export const HUD_WIDE_WEAPONS = new Set(['techno-hammer-v2', 'techno-axe-v2', 'techno-mace-v2']);
export let hudAnimPrev = null;

export function triggerHudPulse(node, cls, ms = 420) {
  if (!node || document.documentElement.dataset.raidMotion === 'off') return;
  if (!node._hudTimers) node._hudTimers = Object.create(null);
  if (node._hudTimers[cls]) clearTimeout(node._hudTimers[cls]);
  if (node._hudRafs?.[cls]) window.cancelAnimationFrame?.(node._hudRafs[cls]);
  const arm = () => {
    node.classList.add(cls);
    node._hudTimers[cls] = setTimeout(() => {
      node.classList.remove(cls);
      delete node._hudTimers[cls];
    }, ms);
  };
  if (hasCls(node, cls)) {
    node.classList.remove(cls);
    if (!node._hudRafs) node._hudRafs = Object.create(null);
    if (typeof window.requestAnimationFrame === 'function') {
      node._hudRafs[cls] = window.requestAnimationFrame(() => { delete node._hudRafs[cls]; arm(); });
    } else arm();
  } else {
    arm();
  }
}

let lastCombatHeaderSig = '';
export function renderHUD() {
  const affinityEl = runPilotAffinity()?.element || '';
  const headerSig = `${isEn() ? 'en' : 'ru'}|${ELEMENTAL_COMBAT ? 1 : 0}|${affinityEl}`;
  if (headerSig !== lastCombatHeaderSig) {
    lastCombatHeaderSig = headerSig;
    const combatTitle = ELEMENTAL_COMBAT ? tx('RAID / СТИХИИ', 'combatTitleElem') : tx('RAID · МАГИЯ СТАЛИ', 'combatTitleClassic');
    const combatNote = ELEMENTAL_COMBAT
      ? tx('Стихийный бой · ±25% каждого меча/стрелы; вторичные эффекты — как прежде.', 'combatNoteElem') + (affinityEl ? ' ' + pilotAffinityDescription() : '')
      : tx('Классический бой · локация задаёт атмосферу и облик врагов.', 'combatNoteClassic');
    for (const node of qsa('[data-raid-combat-title]')) if (node.textContent !== combatTitle) node.textContent = combatTitle;
    for (const node of qsa('[data-raid-combat-note]')) if (node.textContent !== combatNote) node.textContent = combatNote;
  }
  const h = S.hero;
  const hpPct = Math.max(0, Math.min(100, h.hp / h.maxHp * 100));
  const armorPct = Math.max(0, Math.min(100, h.maxArmor > 0 ? h.armor / h.maxArmor * 100 : 0));
  const xpPct = Math.max(0, Math.min(100, h.xp / h.xpNext * 100));
  const goldPct = Math.max(0, Math.min(100, h.gold / GOLD_BOX_MAX * 100));
  const upPct = Math.max(0, Math.min(100, S.upgradeBar / UPGRADE_BAR_MAX * 100));
  const setBar = (id, pct) => { const n = el(id), v = pct + '%'; if (n && n.style.height !== v) n.style.height = v; };
  const setTxt = (id, txt) => { const n = el(id); if (n && n.textContent !== txt) n.textContent = txt; };
  setBar('hp-bar', hpPct);
  setBar('armor-bar', armorPct);
  setBar('xp-bar', xpPct);
  setBar('gold-bar', goldPct);
  setBar('upgrade-bar', upPct);
  setTxt('hp-text', `${fmt(h.hp)} / ${fmt(h.maxHp)}`);
  setTxt('armor-text', `${fmt(h.armor)} / ${fmt(h.maxArmor)}`);
  setTxt('xp-text', `${fmt(h.xp)}/${fmt(h.xpNext)}`);
  setTxt('gold-text', `${fmt(h.gold)}/${GOLD_BOX_MAX}`);
  setTxt('upgrade-text', `${fmt(S.upgradeBar)}/${UPGRADE_BAR_MAX}`);
  const upIconHost = el('hud-upgrade-icon');
  if (upIconHost && !upIconHost.firstElementChild) upIconHost.innerHTML = raidModuleIcon('enchant');
  const hpSlot = el('hud-hp');
  if (hpSlot) hpSlot.dataset.lowHp = h.hp > 0 && hpPct <= 30 ? '1' : '0';
  const cls = CLASSES.find(entry => entry.id === S.classId) || CLASSES[0];
  const mechArt = el('hud-mech-art');
  if (mechArt && cls) {
    const nextSrc = `miniapp_preview/assets/mech_${cls.id}.webp`;
    if (mechArt.getAttribute('src') !== nextSrc) mechArt.setAttribute('src', nextSrc);
    mechArt.dataset.mechId = cls.id;
  }
  if (el('hud-mech-name') && cls) el('hud-mech-name').textContent = tx('{name} · Ур. {lv}', 'hudMechName', { name: cls.name, lv: h.level });
  const weaponImg = el('hud-weapon-art');
  if (weaponImg) syncRaidWeaponTexture(weaponImg);
  const weaponGlint = el('hud-weapon-glint');
  if (weaponGlint) syncRaidWeaponTexture(weaponGlint);
  const weaponStage = el('hud-weapon-stage');
  if (weaponStage && weaponImg) {
    weaponStage.dataset.weaponWide = HUD_WIDE_WEAPONS.has(weaponImg.dataset.weaponArt) ? '1' : '0';
  }
  const beerBar = el('beer-hud-bar');
  if (beerBar) {
    if (S.beerChallenge) {
      const target = Math.max(0, Number(S.beerChallenge.targetScore || 0));
      const cur = runScore();
      const beaten = cur > target;
      beerBar.hidden = false;
      beerBar.classList.toggle('beaten', beaten);
      const tName = S.beerChallenge.targetName || tx('Соперник', 'beerRival');
      beerBar.textContent = beaten
        ? tx('Рекорд {name} побит! {cur} > {target} (+{margin})', 'beerHudBeaten', { name: tName, cur, target, margin: cur - target })
        : tx('Вызов: обойти {name} · цель {target} (сейчас {cur})', 'beerHudTarget', { name: tName, target, cur });
    } else {
      beerBar.hidden = true;
      beerBar.classList.remove('beaten');
    }
  }
  const shieldImg = el('hud-shield-art');
  if (shieldImg) syncRaidShieldTexture(shieldImg);
  const armorSlot = el('hud-armor');
  if (armorSlot) {
    armorSlot.dataset.empty = h.armor <= 0 ? '1' : '0';
    const shieldItem = S.equipment?.find(entry => entry.slot === 'shield');
    armorSlot.title = tx('{name} · броня {cur} / {max}', 'hudArmorTitle', {
      name: shieldItem ? localizedItemName(shieldItem) : tx('Щит', 'hudArmorDefault'),
      cur: fmt(h.armor),
      max: fmt(h.maxArmor),
    });
  }
  const weapon = h.weaponDamage * (S.swordBoost > 0 ? 2 : 1);
  const baseDmg = baseDamage();
  const weaponVal = el('hud-weapon-val');
  if (weaponVal) {
    weaponVal.textContent = fmt(weapon);
    weaponVal.classList.toggle('boosted', S.swordBoost > 0);
  }
  if (el('hud-weapon-base')) el('hud-weapon-base').textContent = tx('+{val} база', 'hudWeaponBase', { val: fmt(baseDmg) });
  const weaponItem = S.equipment?.find(entry => entry.slot === 'weapon');
  const dmgTitle = tx('{name} · Урон цепочки: база {base} + {weapon} за каждый меч; защита врага поглощает урон до HP.', 'hudWeaponTitle', {
    name: weaponItem ? localizedItemName(weaponItem) : tx('Оружие', 'hudWeaponDefault'),
    base: fmt(baseDmg),
    weapon: fmt(weapon),
  }) + (ELEMENTAL_COMBAT ? tx(' База нейтральна; вклад каждого меча/стрелы ×1,25 / ×1 / ×0,75 по стихии цели.', 'hudWeaponTitleElem') : '')
    + (runPilotAffinity()?.element ? ' ' + pilotAffinityDescription() : '');
  const weaponSlot = el('hud-weapon');
  if (weaponSlot) {
    weaponSlot.dataset.boosted = S.swordBoost > 0 ? '1' : '0';
    weaponSlot.title = dmgTitle;
  }
  const weaponKey = weaponImg ? weaponImg.dataset.weaponKey || '' : '';
  const shieldKey = shieldImg ? shieldImg.dataset.shieldKey || '' : '';
  if (hudAnimPrev && hudAnimPrev.stateRef === S) {
    if (h.hp < hudAnimPrev.hp) triggerHudPulse(hpSlot, 'hud-react-hurt', 380);
    else if (h.hp > hudAnimPrev.hp) triggerHudPulse(hpSlot, 'hud-react-heal', 400);
    if (h.armor < hudAnimPrev.armor) triggerHudPulse(armorSlot, 'hud-react-hit', 360);
    else if (h.armor > hudAnimPrev.armor) triggerHudPulse(armorSlot, 'hud-react-gain', 400);
    if (h.level > hudAnimPrev.level) triggerHudPulse(el('hud-xp'), 'hud-react-full', 500);
    else if (h.xp > hudAnimPrev.xp || (h.xpLevelCum || 0) > hudAnimPrev.xpCum) triggerHudPulse(el('hud-xp'), 'hud-react-gain', 400);
    const upGained = (S.upgradeEarned || 0) > hudAnimPrev.upgradeEarned || S.upgradeBar > hudAnimPrev.upgradeBar;
    if (upGained && S.upgradeBar < hudAnimPrev.upgradeBar) triggerHudPulse(el('hud-upgrade'), 'hud-react-full', 500);
    else if (upGained) triggerHudPulse(el('hud-upgrade'), 'hud-react-gain', 400);
    const goldGained = (S.goldEarned || 0) > hudAnimPrev.goldEarned || h.gold > hudAnimPrev.gold;
    if (goldGained && h.gold < hudAnimPrev.gold) triggerHudPulse(el('hud-gold'), 'hud-react-full', 500);
    else if (goldGained) triggerHudPulse(el('hud-gold'), 'hud-react-gain', 440);
    if (weaponKey && hudAnimPrev.weaponKey && weaponKey !== hudAnimPrev.weaponKey) triggerHudPulse(weaponSlot, 'hud-react-swap', 440);
    if (shieldKey && hudAnimPrev.shieldKey && shieldKey !== hudAnimPrev.shieldKey) triggerHudPulse(armorSlot, 'hud-react-swap', 440);
  }
  hudAnimPrev = {
    stateRef: S,
    hp: h.hp,
    armor: h.armor,
    level: h.level,
    xp: h.xp,
    xpCum: h.xpLevelCum || 0,
    upgradeBar: S.upgradeBar,
    upgradeEarned: S.upgradeEarned || 0,
    gold: h.gold,
    goldEarned: S.goldEarned || 0,
    weaponKey,
    shieldKey,
  };
  const damageLabel = el('dmg-text');
  if (damageLabel) {
    damageLabel.textContent = tx('Меч {weapon} · база {base}', 'hudDmgSr', { weapon: fmt(weapon), base: fmt(baseDmg) });
    damageLabel.title = dmgTitle;
  }
  if (el('turn-text')) el('turn-text').textContent = S.mode === 'sprint'
    ? tx('ХОД {turn}/100', 'hudTurnSprint', { turn: S.turn })
    : tx('ХОД {turn}', 'hudTurnClassic', { turn: S.turn });
  if (el('status-line')) {
    const score = runScore();
    S.score = score;
    el('status-line').textContent = S.mode === 'sprint'
      ? tx('Спринт · Ход {turn}/100 · Ур. {lv} · Очки {score}', 'statusSprint', { turn: S.turn, lv: h.level, score })
      : S.mode === 'pretzel'
        ? tx('Крендель · Ход {turn} · Ур. {lv} · 🥨 {score} оч.', 'statusPretzel', { turn: S.turn, lv: h.level, score })
        : tx('Ход {turn} · Уровень {lv} · Очки {score}', 'statusClassic', { turn: S.turn, lv: h.level, score });
  }
  if (el('mode-badge')) {
    const diffNames = tData(['Лёгкий', 'Обычный', 'Сложный', 'Кошмар'], 'diffNames');
    const diffName = diffNames[S.difficulty || 0];
    el('mode-badge').textContent = S.mode === 'sprint'
      ? tx('⚡ Спринт · {turn}/100', 'modeBadgeSprint', { turn: Math.min(100, S.turn) })
      : S.mode === 'pretzel'
        ? tx('🥨 Крендель · {score} оч.', 'modeBadgePretzel', { score: runScore() })
        : `RAID · ${diffName}`;
  }
  if (el('chain-count')) el('chain-count').textContent = tx('Цепь {n}', 'chainCount', { n: S.selected ? S.selected.length : 0 });
  const trophyImg = el('hud-trophy-img');
  if (trophyImg && trophyImg.getAttribute('src') !== TROPHY_IMAGE) trophyImg.setAttribute('src', TROPHY_IMAGE);
  if (el('trophy-text')) {
    const onBoard = S.board.filter(cell => cell.type === 'trophy').length;
    const prefix = S.mode === 'sprint' && S.trophyRemaining > 0 ? '≥' : '';
    const fullText = onBoard ? tx('на поле: {n}', 'trophyOnBoard', { n: onBoard })
      : S.difficulty === 0 ? tx('не на лёгком', 'trophyNotEasy')
      : S.trophiesGenerated >= MAX_TROPHIES_PER_RUN ? tx('лимит 3/3', 'trophyLimit')
      : !trophyEligible() ? tx('рост закрыт', 'trophyCapped')
      : tx('через {prefix}{n}', 'trophyIn', { prefix, n: Math.max(1, S.trophyRemaining) });
    const compactText = onBoard ? '★' : S.difficulty === 0 ? '—'
      : S.trophiesGenerated >= MAX_TROPHIES_PER_RUN ? '3/3'
      : !trophyEligible() ? '✕'
      : prefix + Math.max(1, S.trophyRemaining);
    el('trophy-text').textContent = compactText;
    const trophyTitle = tx('Трофей {status}. Тап по трофею на поле — рост меха без хода врагов. Не больше 3 появлений за забег; интервал 20–30 переносится между забегами. На Лёгком трофеи не появляются.', 'trophyTitle', { status: fullText });
    el('trophy-text').title = trophyTitle;
    const trophyBadge = el('hud-trophy');
    if (trophyBadge) {
      trophyBadge.title = trophyTitle;
      trophyBadge.setAttribute('aria-label', tx('Трофей {status}', 'trophyAria', { status: fullText }));
      trophyBadge.classList.toggle('is-on-board', onBoard > 0);
    }
  }
  // skills
  renderSkills();
  syncTelegramChrome();
}

export function renderSkills() {
  trackSkillReadyHaptic();
  const row = el('skills');
  if (!row) return;
  let sig = isEn() ? 'en' : 'ru';
  for (let i = 0; i < 4; i++) {
    const skillId = S.skills[i];
    const skill = skillId ? SKILL_BY_ID[skillId] : null;
    if (!skill) { sig += '|'; continue; }
    const left = S.skillCooldowns[skillId] || 0;
    const level = (S.skillLevels && S.skillLevels[skillId]) || 1;
    const duration = skillDuration(skillId);
    const dis = skillId === 'retune' ? (canActivateSkill(skillId) && left <= 0 ? '0' : '1') : '0';
    sig += `|${skillId}:${left}:${level}:${duration}:${dis}`;
  }
  if (row._skillsSig === sig && row.childElementCount === 4) return;
  row._skillsSig = sig;
  row.innerHTML = '';
  // Always show four slots, like the original interface.
  for (let i = 0; i < 4; i++) {
    const skillId = S.skills[i];
    const skill = skillId ? SKILL_BY_ID[skillId] : null;
    if (!skill) {
      const empty = document.createElement('button');
      empty.type = 'button';
      empty.className = 'skill empty';
      empty.dataset.slot = String(i);
      empty.disabled = true;
      empty.innerHTML = `<span class="skill-icon skill-slot-empty" aria-hidden="true">${raidEmptyModuleIcon()}</span><span class="skill-name">${tx('пусто', 'skillEmpty')}</span>`;
      empty.title = tx('Слот навыка откроется на уровне 2', 'skillEmptyTitle');
      row.appendChild(empty);
      continue;
    }
    const left = S.skillCooldowns[skillId] || 0;
    const level = (S.skillLevels && S.skillLevels[skillId]) || 1;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'skill' + (left > 0 ? ' on-cd' : '');
    btn.dataset.slot = String(i); btn.dataset.skillId = skillId;
    if (skillId === 'retune') btn.disabled = !canActivateSkill(skillId) || left > 0;
    const displayName = skillId === 'retune' && !isEn() ? 'Перена<wbr>стройка' : skill.name;
    btn.innerHTML = `<span class="skill-icon">${raidModuleIcon(skill.id)}</span><span class="skill-name">${displayName}</span>${left > 0 ? `<span class="cd">${left}</span>` : (level > 1 ? `<span class="cd">${tx('ур.{lv}', 'histSkillLv', { lv: level })}</span>` : '')}`;
    const duration = skillDuration(skillId);
    btn.title = skill.desc
      + (duration > 0 ? tx(' · готовность: {cur}/{dur}', 'skillReady', { cur: duration - left, dur: duration }) : tx(' · одноразовый', 'skillOneShot'))
      + (level > 1 ? tx(', уровень {lv}', 'skillLevelSuffix', { lv: level }) : '');
    btn.addEventListener('click', () => activateSkill(skillId));
    row.appendChild(btn);
  }
}

// --- log ------------------------------------------------------------------
export function log(msg) {
  S.log.unshift(msg);
  S.log = S.log.slice(0, 5);
  const wrap = el('log');
  if (wrap && !wrap.hidden) wrap.innerHTML = S.log.map(m => `<div>${m}</div>`).join('');
}

// --- main flow -----------------------------------------------------------
function buildBeerClassConfig(classId, rawCfg) {
  const base = defaultClassConfig(classId);
  if (!rawCfg || typeof rawCfg !== 'object' || classId === 'adventurer') return base;
  const race = typeof rawCfg.race === 'string' && Object.hasOwn(RACE_INFO, rawCfg.race) ? rawCfg.race : base.race;
  const normTraits = (rawList, kind) => {
    const out = [base[kind][0], null, null, null];
    const seen = new Set(out[0] ? [out[0]] : []);
    const src = Array.isArray(rawList) ? rawList : [];
    let slot = 1;
    for (const item of src) {
      if (slot >= 4) break;
      if (typeof item !== 'string' || !Object.hasOwn(CLASS_TRAITS[kind], item) || seen.has(item)) continue;
      seen.add(item);
      out[slot++] = item;
    }
    return out;
  };
  const perks = normTraits(rawCfg.perks, 'perks');
  const flaws = normTraits(rawCfg.flaws, 'flaws');
  for (let i = 1; i < 4; i++) if (perks[i] !== null && flaws[i] === null) perks[i] = null;
  const replacements = base.replacements.slice();
  if (Array.isArray(rawCfg.replacements)) {
    for (let i = 1; i < Math.min(20, rawCfg.replacements.length); i++) {
      const id = rawCfg.replacements[i];
      replacements[i] = (typeof id === 'string' && Object.hasOwn(SKILL_BY_ID, id) && id !== 'retune' && !SKILL_BY_ID[id].nativeOnly) ? id : null;
    }
  }
  return { classId: base.classId, race, perks, flaws, replacements };
}

export function newGame(seed, dailyContract = null, beerChallenge = null) {
  if (UPDATES_OPEN) return false;
  const isBeer = !!(beerChallenge && typeof beerChallenge === 'object' && beerChallenge.targetTgId && beerChallenge.targetHistoryId && Number(beerChallenge.seed) > 0);
  const isDaily = !isBeer && !!(dailyContract && typeof dailyContract === 'object' && dailyContract.date);
  const affinity = (isDaily || isBeer) ? null : (NEW_RUN_REQUEST?.classId === getSelectedClassId()
    ? NEW_RUN_REQUEST.affinity : preparedPilotAffinity(getSelectedClassId()));
  pickerAffinities.clear();
  for (const input of qsa('select.picker-affinity')) input.value = '';
  closeGameSettings(false);
  closeRetune(false);
  const beerCategory = isBeer ? Math.max(0, Math.min(5, Number(beerChallenge.category ?? 1))) : 1;
  const beerMode = beerCategory === 4 ? 'sprint' : (beerCategory === 5 ? 'pretzel' : 'classic');
  const nextMode = isBeer ? beerMode : (isDaily ? 'sprint' : normalizeRunMode(el('mode-select')?.value || 'classic'));
  const nextSlot = isBeer ? 'beer' : nextMode;
  if (S && !S.over && !S.dailyContract && saveSlotForState(S) !== nextSlot) saveRun();
  const effectiveSeed = isBeer ? beerChallenge.seed : (isDaily ? dailyContract.seed : seed);
  const runSeed = Number.isFinite(Number(effectiveSeed)) ? (Number(effectiveSeed) >>> 0) : (Math.floor(Date.now() / 1000) >>> 0);
  if (hasPendingProgress()) retryRunHistory();
  inc_RUN_ID();
  resetOrbPresentation();
  clearFloatEffects();
  stopMaterialAudio();
  stopGarageSnow();
  set_SAVE_CONFLICT(false); set_NEW_RUN_REQUEST(null); set_FINISHED_RECORD(null);
  cancelTelegramExit(false);
  if (!isDaily) {
    set_ACTIVE_SAVE_MODE(nextSlot);
    try { MODE_BASES[nextSlot] = profileStorage.getItem(runSaveKeyForMode(nextSlot)); } catch (e) { MODE_BASES[nextSlot] = undefined; }
    set_RUN_SAVE_BASE(MODE_BASES[nextSlot]);
  }
  clearTimeout(SAVE_TIMER); set_SAVE_TIMER(null);
  closeRunHistory();
  stopGuideLoop();
  closeAdventModal();
  for (const id of ['restart-modal', 'menu-modal', 'help-modal', 'beginner-guide']) el(id)?.classList.remove('show');
  set_activeDrag(false); window.removeEventListener?.('pointermove', onPointerMove);
  closeClassEditor(false);
  set_pickerOpen(false); inc_pickerGeneration();
  const picker = el('class-picker'); if (picker) picker.classList.remove('show');
  set_AFTER_ARRIVALS(null);
  set_SCHEDULED_STEP(null); clearTimeout(ACTION_TIMER); set_ACTION_TIMER(null);
  set_RESOURCE_BATCH(null);
  seedRandom(runSeed);
  const remaining = S ? S.trophyRemaining : readTrophyRemaining();
  const previousLabel = S?.scrollLeechLabel;
  clearTimeout(SCROLL_LABEL_TIMER); set_SCROLL_LABEL_TIMER(null);
  set_S(newGameState()); S.historyId = newHistoryId();
  resetSpecialRoster();
  if (isBeer) {
    S.beerChallenge = Object.freeze({
      targetTgId: Number(beerChallenge.targetTgId),
      targetHistoryId: String(beerChallenge.targetHistoryId),
      targetName: String(beerChallenge.targetName || ''),
      targetScore: Math.max(0, Math.round(Number(beerChallenge.targetScore || 0))),
      targetTurn: Math.max(1, Math.round(Number(beerChallenge.targetTurn || 1))),
      category: beerCategory,
      difficulty: Math.max(0, Math.min(3, Number(beerChallenge.difficulty ?? (beerCategory <= 3 ? beerCategory : 1)))),
      classId: CLASS_BY_ID[beerChallenge.classId] ? beerChallenge.classId : 'adventurer',
      region: RAID_REGIONS[beerChallenge.region] ? beerChallenge.region : 'earth',
      seed: runSeed,
      classConfig: beerChallenge.classConfig || null,
      specialRoster: Object.freeze(Array.isArray(beerChallenge.specialRoster) ? beerChallenge.specialRoster.slice(0, 120) : []),
    });
  } else if (isDaily) {
    S.dailyContract = Object.freeze({ ...dailyContract });
  }
  set_ELEMENTAL_COMBAT(null);
  if (S.classConfig?.replacements) S.classConfig.replacements = S.classConfig.replacements.map(id => (id === 'retune' ? null : id));
  const activeRegion = isBeer && RAID_REGIONS[beerChallenge.region]
    ? beerChallenge.region
    : (isDaily && RAID_REGIONS[dailyContract.region] ? dailyContract.region : RAID_REGION);
  set_RUN_REGION(activeRegion);
  applyRaidRegion(activeRegion, { keepPreference: true });
  // InitNewGame clears active, not the adjacent label's type/vertices. A page
  // starts fresh unless explicitly resuming a saved run (including history).
  if (previousLabel) S.scrollLeechLabel = { ...previousLabel, active: false, inFlight: false };
  S.trophyRemaining = remaining;
  saveTrophyRemaining();
  const oldModal = el('modal');
  if (oldModal) oldModal.classList.remove('show');
  S.seed = runSeed;
  S.rngSeeds = Array.from(RNG_SEEDS);
  set_SKULL_UID(1);
  SKULL_IMAGES.clear();

  // --- class setup: perks/flaws/race (сохраняем мех между перезапусками) ---
  // Mode / difficulty choose the original rule set independently.
  // RAID's endless structure uses the original Classic rules; the trial
  // retains Sprint/Pretzel/Harder unchanged. No new difficulty curve/gate.
  if (isBeer) {
    S.mode = beerMode;
    S.difficulty = beerMode === 'pretzel' ? 1 : Math.max(0, Math.min(3, Number(S.beerChallenge.difficulty)));
    S.classId = S.beerChallenge.classId;
    S.classConfig = buildBeerClassConfig(S.classId, S.beerChallenge.classConfig);
  } else if (isDaily) {
    S.mode = 'sprint';
    S.difficulty = 1;
    S.classId = CLASS_BY_ID[dailyContract.classId] ? dailyContract.classId : 'adventurer';
    S.classConfig = defaultClassConfig(S.classId);
  } else {
    const diffEl = qs('#difficulty-select');
    const modeEl = qs('#mode-select');
    const rawMode = (modeEl && modeEl.value) || (() => { try { return profileStorage.getItem('raid:mode') || 'classic'; } catch (e) { return 'classic'; } })();
    S.mode = normaliseRaidMode(rawMode);
    S.difficulty = S.mode === 'pretzel'
      ? 1
      : Number((diffEl && diffEl.value) || (() => { try { return profileStorage.getItem('raid:difficulty') || '1'; } catch (e) { return '1'; } })());
    S.difficulty = Math.max(0, Math.min(3, Number.isFinite(S.difficulty) ? S.difficulty : 1));
    try { profileStorage.setItem('raid:mode', S.mode); if (S.mode !== 'pretzel') profileStorage.setItem('raid:difficulty', String(S.difficulty)); } catch (e) {}
    S.classId = getSelectedClassId();
    S.classConfig = getClassConfig(S.classId);
  }
  for (const key of ['perks', 'flaws', 'replacements']) Object.freeze(S.classConfig[key]);
  Object.freeze(S.classConfig);
  syncClassAchievements();
  let cls = CLASS_BY_ID[S.classId];
  if (!cls) {       // мех недоступен (заблокирован) — Adventurer как старт
    S.classId = 'adventurer';
    cls = CLASS_BY_ID.adventurer;
  }

  // Pretzel: base HP 100 and HP growth is removed.
  if (S.mode === 'pretzel') { S.hero.maxHp = 100; S.hero.hp = 100; }
  // Perps мехов (fixed at start):
  if (hasFlaw('Slim')) { S.hero.maxArmor = Math.max(1, S.hero.maxArmor - 1); S.hero.armor = Math.min(S.hero.armor, S.hero.maxArmor); }
  if (hasPerk('Tough')) { S.hero.maxHp += 10; S.hero.hp += 10; }   // Warrior perk
  if (hasFlaw('Frail')) { S.hero.maxHp = Math.max(1, S.hero.maxHp - 10); S.hero.hp = Math.min(S.hero.hp, S.hero.maxHp); }  // Mage flaw

  S.equipment = initialEquipment();
  S.equipmentApplied = equipmentTotals();

  // Priest flaw Cautious: pierce threshold 30% instead of the base 50%.
  if (hasFlaw('Cautious')) S.pierce = 0.30;
  // Original promotion counter (Sprint gets a 200 sentinel, not a delay).
  S.promotionRemaining = S.mode === 'sprint' ? 200 : (hasFlaw('Zealous') ? 49 : 50);

  // Уникальный навык меха добавляется по желанию игрока при выборе 2-из-4
  // на уровень (см. chooseLevelOptions) — не сразу при старте забега.

  setupBoard();
  const board = qs('#board');
  if (board) {
    board.innerHTML = '';
    delete board.dataset.cellsReady;
  }
  renderBoard();
  renderHUD();
  renderChainTip();
  log(tx('✦ Новый забег: {name} спускается в рейд', 'logNewRun', { name: cls.name }));
  recordStoryRegionVisited(RAID_REGION, S.difficulty);
  syncIntroMusic();
  if (saveRun() && !isBeer) saveRaidAppearance();
  if (!isDaily && !isBeer && seed === undefined && shouldAutoShowBeginnerGuide()) {
    openBeginnerGuide({ scene: 0, autoFirstRun: true });
  } else if (isBeer) {
    flash(tx('Подержи моё пиво: обойди {name} ({score} очк.) на его же сиде и мехе!', 'flashBeerStart', {
      name: S.beerChallenge.targetName || tx('соперника', 'beerRivalGen'),
      score: S.beerChallenge.targetScore,
    }));
  } else if (isDaily) {
    // The gift target can be shorter on ★ days. Sprint victory still follows
    // the normal game rules, not the contract's informational goldTurn field.
    const target = Math.max(1, Math.trunc(Number(dailyContract.targetTurn) || 50));
    flash(!dailyContract.dayNum
      ? tx('❄️ Контракт дня ({date}): общий сид и Дневной Топ. Победа в Спринте — на 100-м ходу!', 'flashDailyNoWindowStart', { date: dailyContract.date })
      : dailyContract.star
        ? tx('⭐ Звёздный контракт ({date}): продержись {target}+ ходов ради подарка Адвента. Победи в Спринте за ★!', 'flashDailyStarStart', { date: dailyContract.date, target })
        : tx('❄️ Контракт дня ({date}): продержись {target}+ ходов ради подарка Адвента. Победи в Спринте за ★!', 'flashDailyStart', { date: dailyContract.date, target }));
  } else if (S.mode === 'sprint') {
    flash(tx('⚡ Спринт: продержись 100 ходов до победы! Ресурсы ×2, навыки сразу 5 ур.', 'flashSprintStart'));
  } else if (S.mode === 'pretzel') {
    flash(tx('🥨 Крендель: закручивай цепь крест-накрест ✕ по диагонали — очки дают за перекрёстки!', 'flashPretzelStart'));
  }
}

export function isSelectable(cellType) { return cellType !== 'empty'; }

// State stores turns LEFT, whereas the native skill stores elapsed charge.
// Retain the total separately so upgrades/Quicken can preserve elapsed charge.
export function skillDuration(id) {
  if (S.skillDurations[id] !== undefined) return S.skillDurations[id];
  const skill = SKILL_BY_ID[id];
  if (!skill) return 0;
  const base = id === 'wish' ? -1 : skill.cooldown;
  const levels = S.mode === 'sprint' ? 4 : (S.skillLevels[id] || 1) - 1;
  return base - levels - S.quicken + (S.cooldownAdjust[id] || 0);
}
export function prepareSkillOption(id) {
  const skill = SKILL_BY_ID[id], upgrade = S.skills.includes(id);
  const oldDuration = upgrade ? skillDuration(id) : (id === 'wish' ? -1 : skill.cooldown);
  const oldLevel = upgrade ? S.skillLevels[id] || 1 : 0;
  const duration = oldDuration - (upgrade && oldLevel < 10 ? 1 : 0) - (S.mode === 'sprint' ? 4 : 0);
  const charge = upgrade ? Math.min(oldDuration - (S.skillCooldowns[id] || 0), duration) : duration;
  return { ...skill, upgrade, skill, duration, charge,
    level: S.mode === 'sprint' ? 5 : Math.min(10, oldLevel + 1) };
}
export function installSkillOption(option) {
  if (option.id === 'retune' && !hasRetuneRules()) return false;
  const id = option.id, existing = S.skills.includes(id);
  if (!existing && S.skills.length >= 4) return false;
  let duration = option.duration;
  if (!existing) {
    S.skills.push(id);
    const cunning = S.skills.length === 4 && hasPerk('Cunning');
    S.cooldownAdjust[id] = cunning ? -1 : 0;
    duration -= S.quicken + (cunning ? 1 : 0);
  }
  S.skillDurations[id] = duration;
  S.skillCooldowns[id] = Math.max(0, duration - Math.min(option.charge, duration));
  S.skillLevels[id] = option.level;
  return true;
}
export function isSkillUnlocked(id) {
  if (typeof id !== 'string' || !Object.hasOwn(SKILL_BY_ID, id)) return false;
  const skill = SKILL_BY_ID[id];
  if (!skill || skill.nativeOnly) return false;
  if (id === 'retune') return true; // next-run editor; active saves gate it separately
  return skill.native < 31 || CLASSES.some(cls => cls.id !== 'adventurer'
    && cls.uniqueSkill === id && classLevelOf(cls.id) === 10);
}
export function canActivateSkill(id) {
  if (id === 'retune') return hasRetuneRules() && S.board.some(cell => retuneWeapon(cell));
  const cells = S.board.filter(cell => cell && cell.type !== 'empty' && !cell.matched);
  const any = predicate => cells.some(predicate);
  const enemy = cell => cell.type === 'skull';
  const ordinary = cell => enemy(cell) && !cell.skull.special && !cell.skull.boss;
  const potion = cell => cell.type === 'potion' && !cell.acid && !cell.mana && !cell.explosive;
  const plainSword = cell => cell.type === 'sword' && !cell.magicSword && !cell.arrow;
  if (['steal', 'freeze', 'counter', 'berserk'].includes(id)) return any(enemy);
  if (['heal', 'explosive', 'elixir', 'mana'].includes(id)) return any(potion);
  if (id === 'repair') return any(cell => cell.type === 'shield');
  if (['shatter', 'disarm', 'biggame'].includes(id)) return any(ordinary);
  if (['goldtouch', 'scavenge'].includes(id)) return any(cell => cell.type === 'sword' || cell.type === 'arrow');
  if (['treasure', 'dazzle', 'masochism'].includes(id)) return any(cell => cell.type === 'coin');
  if (['exorcise', 'banish'].includes(id)) return any(cell => enemy(cell) && !ordinary(cell));
  if (['magicsword', 'volley'].includes(id)) return any(plainSword);
  if (id === 'explosivearmour') return S.hero.armor > 0 && any(enemy);
  if (id === 'greed') return any(ordinary) && any(cell => cell.type === 'coin');
  return !!SKILL_BY_ID[id];
}
export function activateTurnFlag(key) {
  S[key] = 1;
  S.nextTurnFlags[key] = S.actionCommitted ? 1 : 0;
}
export function rotateTurnFlags(keys) {
  for (const key of keys) {
    S[key] = S.nextTurnFlags[key] || 0;
    S.nextTurnFlags[key] = 0;
  }
}

export function activateSkill(id) {
  if (!S || UPDATES_OPEN || HISTORY_OPEN || RETUNE_DRAFT || S.over || S.resolving || S.pendingModal || S.selected.length || !ownsRunSlot()) return;
  if ((S.skillCooldowns[id] || 0) > 0 || !SKILL_BY_ID[id]) return;
  if (id === 'retune') { openRetune(); return; }
  commitSkill(id, () => applySkill(id));
}
export function commitSkill(id, action) {
  S.skillDurations[id] = skillDuration(id);
  S.skillCooldowns[id] = Math.max(0, S.skillDurations[id]);
  S.resolving = true;
  fireBreathOnSkill();
  withResourceBatch(() => {
    action();
    // A1 changes colour only. It cannot change chain legality or vacancies,
    // and must not age/thaw/shuffle any other cell as transformation cleanup.
    // The 42 inherited casts retain their exact original housekeeping; A1
    // still uses their charge, true-cast reaction, resource and save pipeline.
    if (id !== 'retune') {
      if (S.board.some(cell => !cell || cell.type === 'empty')) compactBoardAndRefill();
      if (!S.actionCommitted) markExistingSkullsOld();
      if (!hasLegalChain(S.board)) ensureChainable();
    }
  });
  renderHUD(); renderBoard();
  continueAfterRewards({ phase: 'skill' });
}

// A1 input is an unpaid, cancellable draft, not S.pendingModal/a reward.
export function retuneWeapon(cell, element = null) {
  return !!cell && ['sword', 'arrow'].includes(cell.type) && !cell.frozen && !cell.stunned && !cell.broken && !cell.matched
    && RAID_ELEMENTS.includes(cell.element) && (!element || cell.element !== element);
}
export function retuneContext(draft) {
  if (TELEGRAM_PROFILE && telegramProfileId() !== PROFILE_ID) {
    try { profileStorageCheck(); } catch (ignored) { /* shows the identity warning */ }
    return false;
  }
  return !!draft && draft === RETUNE_DRAFT && draft.runId === RUN_ID && draft.state === S
    && draft.prefix === PROFILE_PREFIX && PROFILE_PREFIX !== null
    && (!TELEGRAM_PROFILE || telegramProfileId() === PROFILE_ID)
    && hasRetuneRules() && S.skills.includes('retune') && !(S.skillCooldowns.retune > 0)
    && !S.over && !S.resolving && !S.pendingModal && !S.selected.length && !UPDATES_OPEN && !HISTORY_OPEN
    && !pickerOpen && !['menu-modal', 'help-modal', 'exit-modal', 'restart-modal'].some(telegramLayer)
    && S.board.every((cell, i) => cell === draft.board[i]) && ownsRunSlot();
}
export function renderRetuneTargets() {
  const draft = RETUNE_DRAFT;
  for (const node of qsa('#board > .cell')) {
    const idx = Number(node.dataset.idx), eligible = !!draft?.element && retuneWeapon(S.board[idx], draft.element);
    node.classList.toggle('retune-eligible', eligible);
    node.classList.toggle('retune-chosen', !!draft?.selected.has(idx));
    if (draft) {
      node.setAttribute('role', 'button'); node.tabIndex = eligible ? 0 : -1;
      node.setAttribute('aria-disabled', String(!eligible)); node.setAttribute('aria-pressed', String(draft.selected.has(idx)));
    } else for (const attr of ['role', 'tabindex', 'aria-disabled', 'aria-pressed']) node.removeAttribute(attr);
  }
  if (el('board')) el('board').classList.toggle('retuning', !!draft);
  if (!draft) return;
  for (const node of qsa('[data-retune-element]')) node.setAttribute('aria-pressed', String(node.dataset.retuneElement === draft.element));
  el('retune-status').textContent = draft.element
    ? tx('{elem} · выбрано {n} из 3. Отметь оружие на поле.', 'retuneSelected', { elem: RAID_REGIONS[draft.element].element, n: draft.selected.size })
    : tx('Выбери стихию, затем 1–3 целых незамороженных меча/стрелы.', 'retunePrompt');
  el('retune-apply').disabled = !draft.selected.size;
}
export function closeRetune(focus = true) {
  if (!RETUNE_DRAFT) return;
  set_RETUNE_DRAFT(null);
  if (el('retune-panel')) el('retune-panel').hidden = true;
  renderRetuneTargets(); syncTelegramChrome();
  if (focus) qs('[data-skill-id="retune"]')?.focus();
}
export function openRetune() {
  if (!hasRetuneRules() || !S.skills.includes('retune') || !canActivateSkill('retune')
    || activeDrag || pickerOpen || ['menu-modal', 'help-modal', 'exit-modal', 'restart-modal'].some(telegramLayer)
    || [...ORB_VIEWS.values()].some(view => view.motion) || !el('retune-panel')
    || PROFILE_PREFIX === null || TELEGRAM_PROFILE && telegramProfileId() !== PROFILE_ID) return false;
  set_RETUNE_DRAFT({ runId: RUN_ID, state: S, prefix: PROFILE_PREFIX, board: [...S.board], element: null, selected: new Set() });
  el('retune-panel').hidden = false; renderRetuneTargets(); syncTelegramChrome();
  qs('[data-retune-element]')?.focus();
  return true;
}
export function toggleRetuneTarget(idx) {
  const draft = RETUNE_DRAFT;
  if (!retuneContext(draft)) { closeRetune(false); return; }
  if (!draft.element || !Number.isInteger(idx) || !retuneWeapon(S.board[idx], draft.element)) return;
  if (draft.selected.has(idx)) draft.selected.delete(idx);
  else if (draft.selected.size < 3) draft.selected.add(idx);
  renderRetuneTargets();
}
export function confirmRetune() {
  const draft = RETUNE_DRAFT;
  if (!retuneContext(draft)) { closeRetune(false); return false; }
  const slots = [...draft.selected];
  if (!RAID_ELEMENTS.includes(draft.element) || slots.length < 1 || slots.length > 3
    || !slots.every(idx => retuneWeapon(S.board[idx], draft.element))) return false;
  closeRetune(false); // invalidates queued/double clicks BEFORE any effect
  commitSkill('retune', () => { for (const idx of slots) S.board[idx].element = draft.element; });
  qs('[data-skill-id="retune"]')?.focus();
  return true;
}
export function initRetune() {
  for (const button of qsa('[data-retune-element]')) button.addEventListener('click', () => {
    const draft = RETUNE_DRAFT;
    if (!retuneContext(draft)) { closeRetune(false); return; }
    if (draft.element !== button.dataset.retuneElement) draft.selected.clear();
    draft.element = button.dataset.retuneElement; renderRetuneTargets();
  });
  el('retune-cancel')?.addEventListener('click', () => closeRetune());
  el('retune-apply')?.addEventListener('click', confirmRetune);
  el('board')?.addEventListener('click', event => {
    if (!RETUNE_DRAFT) return;
    const cell = event.target.closest('.cell');
    if (cell) toggleRetuneTarget(Number(cell.dataset.idx));
  });
  document.addEventListener('keydown', event => {
    if (!RETUNE_DRAFT || GAME_SETTINGS) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRetune(); return; }
    const cell = event.target.closest?.('#board > .cell');
    if (cell && ['Enter', ' '].includes(event.key)) { event.preventDefault(); toggleRetuneTarget(Number(cell.dataset.idx)); }
    if (event.key === 'Tab') {
      const controls = [el('settings-btn'), ...qsa('#retune-panel button:not(:disabled)'), ...qsa('#board .retune-eligible')];
      const index = controls.indexOf(document.activeElement);
      // Explicit order skips unrelated header/skill buttons between the
      // settings opener and A1 panel in DOM order, in BOTH directions.
      const next = index < 0 ? (event.shiftKey ? controls.length - 1 : 0)
        : (index + (event.shiftKey ? controls.length - 1 : 1)) % controls.length;
      event.preventDefault(); controls[next]?.focus();
    }
  });
  for (const kind of ['pointerdown', 'click']) document.addEventListener(kind, event => {
    if (!RETUNE_DRAFT) return;
    if (!retuneContext(RETUNE_DRAFT)) { closeRetune(false); }
    else if (el('retune-panel').contains(event.target) || el('board').contains(event.target)
      || el('settings-btn').contains(event.target) || GAME_SETTINGS && el('game-settings').contains(event.target)) return;
    // Leave native vertical scrolling available outside the board. Only
    // activations are blocked; a non-control pointerdown need not cancel pan.
    if (kind === 'click' || event.target.closest?.('button,select,a,input')) event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  document.addEventListener('focusin', event => {
    if (RETUNE_DRAFT && !GAME_SETTINGS && !el('retune-panel').contains(event.target) && !el('board').contains(event.target)
      && !el('settings-btn').contains(event.target)) qs('[data-retune-element]')?.focus();
  });
}

export function fireBreathOnSkill() {
  if (S.classId && clsRace() === 'Dragonkin') {
    // Original Fire Breath (skills.ts @0x29c34): a random ORDINARY enemy is
    // ignited for base damage; specials and the boss are immune.
    const skulls = S.board
      .filter(c => c && c.type === 'skull' && c.skull && !c.skull.special && !c.skull.boss)
      .map(c => c.skull);
    if (skulls.length > 0) {
      const target = skulls[randInt(0, skulls.length - 1, 5)];
      const cell = S.board.find(cell => cell && cell.skull === target);
      if (cell) cell.frozen = false;
      target.stunned = false;
      target.fireDamage = (target.burn ? target.fireDamage || 0 : 0) + baseDamage();
      target.burn = true; target.fireSafe = true;
      flash(tx('🔥 Дыхание дракона: «{target}» подожжен', 'flashDragonBreath', { target: targetArtName(target) }));
    }
  }
}

export function targetArtName(s) { return s && s.boss ? tx('босс', 'targetBoss') : tx('враг', 'targetEnemy'); }

// --- helpers for native skills -------------------------------------------
export function swordWeight(cell) {
  if (!cell) return 0;
  if (cell.type === 'sword') return cell.magicSword ? 5 : 1;
  if (cell.type === 'arrow') return 1;
  return 0;
}

export function liveSkullIndices(includeSpecial) {
  const out = [];
  for (let i = 0; i < CELL_COUNT; i++) {
    const c = S.board[i];
    if (c && c.type === 'skull' && c.skull && c.skull.hp > 0) {
      if (includeSpecial || (!c.skull.special && !c.skull.boss)) out.push(i);
    }
  }
  return out;
}

// Shared AttackSkull arithmetic: this hit loses max(D - E, 0) HP, then
// each of min(D, E) armour points gets its own R(0,100)<pierce erosion roll.
// Direct effects (Orc Stun) are only rolled on survivors, including D=0.
export function damageSkull(skull, amount, opts) {
  opts = opts || {};
  const damage = Math.max(0, Math.round(amount));
  const defence = Math.max(0, skull.def || 0);
  const loss = opts.ignoreDefence ? damage : Math.max(0, damage - defence);
  skull.hp -= loss;
  if (skull.hp <= 0) return loss;
  if (!opts.ignoreDefence) {
    for (let n = Math.min(damage, defence); n > 0; n--) {
      if (randInt(0, 100, 5) < S.pierce * 100) skull.def--;
    }
  }
  if (opts.direct && S.weaponPoison > 0 && skull.type !== 9) {
    skull.poison = (skull.poison || [0, 0, 0]).map(value => value + S.weaponPoison);
  }
  if (opts.direct && clsRace() === 'Orc' && randInt(1, 100, 5) <= 10) {
    queueAchievement(51, 2);
    skull.stunned = true;
    skull.burn = false;
    skull.fireDamage = 0;
    skull.fireSafe = false;
  }
  return loss;
}

export function hitSkullAt(idx, amount, opts) {
  return withResourceBatch(batch => {
    opts = opts || {};
    const cell = S.board[idx];
    if (!cell || cell.type !== 'skull' || !cell.skull || cell.skull.hp <= 0 || cell.matched) return false;
    const skull = cell.skull;
    if (skull.phylactery) return false;
    if (opts.direct && S.stealActive > 0) queueResource('coin');
    const defence = skull.def;
    const dmg = damageSkull(skull, amount, opts);
    flashOn(idx, -dmg, 'hurt', 'HP');
    flashOn(idx, skull.def - defence, 'armor', tx('брони', 'floatArmor'));
    if (skull.hp > 0) { queueCombatHaptic('hit'); return false; }
    if (skull.type === 32) {
      // AttackSkull transforms Lich; collection/poison are different paths.
      Object.assign(skull, { phylactery: true, lichDelay: true, countdown: 1,
        atk: 0, def: 0, hp: 1, poison: [0, 0, 0] });
      return false;
    }
    S.skullsKilled++;
    batch.result.kills++;
    if (skull.boss) batch.result.bossKills++;
    batch.berserkHealing += enemyGetAttack(skull);
    matchCell(idx, { reward: opts.reward !== false });
    audioKill();
    return true;
  });
}

// Skills and Rune COLLECT ordinary skulls; they do not call AttackSkull.
// Resource counting, potion variants and explosions are shared with chains.
export function collectIndices(indices, opts) {
  opts = opts || {};
  return withResourceBatch(batch => {
    if (opts.resetCounts !== false) resetCollectionCounts();
    for (const idx of columnSlots().filter(slot => indices.includes(slot))) {
      const cell = S.board[idx];
      if (!cell || cell.type === 'empty' || cell.type === 'ornament' || cell.matched) continue;
      if (cell.type === 'skull' && (opts.noSkulls || (!opts.includeSpecial && (cell.skull.special || cell.skull.boss)))) continue;
      const skip = cell.type === 'potion' && ((opts.skipAcid && cell.acid) || (opts.skipMana && cell.mana));
      matchCell(idx, { reward: !skip, rewardType: opts.rewardType });
    }
    if (!opts.noRefill) {
      compactBoardAndRefill();
      if (!S.actionCommitted) markExistingSkullsOld();
      if (!hasLegalChain(S.board)) ensureChainable();
    }
    return batch.result;
  });
}

export function columnSlots() {
  return Array.from({ length: CELL_COUNT }, (_, n) => (n % ROWS) * COLS + Math.floor(n / ROWS));
}
export function markExistingSkullsOld() {
  for (const cell of S.board) if (cell && cell.type === 'skull') cell.skull.enteredTurn = S.turn - 1;
}

export function fillAfterConversion() {
  compactBoardAndRefill();
  if (!hasLegalChain(S.board)) ensureChainable();
}

export function applySkill(id) {
  if (id === 'bribe') id = 'steal';
  const rndTile = () => {
    if (S.forceCoins > 0) return { type: 'coin' };
    return createNewTile();
  };

  if (id === 'steal') {
    activateTurnFlag('stealActive');
    flash(tx('🦊 Воровство: атаки врагов в этом ходу приносят золото', 'flashSteal'));
  } else if (id === 'freeze') {
    let frozen = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'skull' && c.skull) {
        c.skull.frozenTurn = S.turn;
        c.skull.burn = false; c.skull.fireDamage = 0; c.skull.fireSafe = false;
        c.frozen = true;
        frozen++;
      }
    }
    flash(tx('❄ Заморожено врагов: {n}', 'flashFreeze', { n: frozen }));
  } else if (id === 'heal') {
    const idxs = [];
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'potion' && !c.acid && !c.mana) idxs.push(i);
    }
    collectIndices(idxs, { noSkulls: true, skipAcid: true, skipMana: true });
    if (idxs.length) audioPotionChain();
    flash(tx('❤ Собрано обычных зелий: {n}', 'flashHeal', { n: idxs.length }));
  } else if (id === 'repair') {
    const idxs = [];
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'shield') idxs.push(i);
    }
    collectIndices(idxs, { noSkulls: true });
    if (idxs.length) audioShieldChain();
    flash(tx('⚒ Собрано щитов: {n} — ремонт или UP', 'flashRepair', { n: idxs.length }));
  } else if (id === 'counter') {
    S.counterattack = 1;
    flash(tx('↩ Контратака: враги бьют себя вместо героя', 'flashCounter'));
  } else if (id === 'shatter') {
    let n = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'skull' && c.skull && !c.skull.special && !c.skull.boss) {
        flashOn(i, -c.skull.def, 'armor', tx('брони', 'floatArmor'));
        flashOn(i, Math.min(c.skull.atk, 1) - c.skull.atk, 'buff', '⚔');
        c.skull.def = 0;
        c.skull.atk = Math.min(c.skull.atk, 1);
        n++;
      }
    }
    flash(tx('💥 Раскол: ослаблено обычных врагов — {n}', 'flashShatter', { n }));
  } else if (id === 'goldtouch') {
    let n = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      // Original ConvertTiles skips arrows and special/boss skulls.
      if (c && c.type === 'sword' && !c.arrow) { S.board[i] = { type: 'coin' }; n++; }
    }
    flash(tx('🪙 Золотое касание: мечей → монет {n}', 'flashGoldtouch', { n }));
  } else if (id === 'teleport') {
    if (S.board.some(cell => cell.type === 'skull' && (cell.skull.special || cell.skull.boss))) queueAchievement(65, 1);
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && (c.type === 'trophy' || c.type === 'ornament')) continue;
      S.board[i] = S.forceCoins > 0 ? { type: 'coin' } : createNewTile({ exclude: 'skull' });
    }
    fillAfterConversion();
    flash(tx('✦ Телепорт: новая комната без врагов', 'flashTeleport'));
  } else if (id === 'explosive') {
    let n = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'potion' && !c.acid && !c.mana) { c.explosive = true; n++; }
    }
    flash(tx('🧨 Взрывных зелий: {n}', 'flashExplosive', { n }));
  } else if (id === 'elixir') {
    const idxs = columnSlots().filter(i => {
      const cell = S.board[i];
      return cell && cell.type === 'potion' && !cell.acid && !cell.mana && !cell.explosive;
    });
    collectIndices(idxs, { noSkulls: true, rewardType: 'xp' });
    if (idxs.length) audioPotionChain();
    flash(tx('⚗ Эликсир: {n} обычных зелий → токены XP', 'flashElixir', { n: idxs.length }));
  } else if (id === 'enchant') {
    requestRewardMenu('armor');
    flash(tx('🛠 Апгрейд: выбери улучшение', 'flashEnchant'));
  } else if (id === 'slash') {
    achievementCombo(1);
    S.slashCombo = 1;
    let idxs;
    if (S.hackCombo > 0) {
      idxs = [];
      for (let i = 0; i < CELL_COUNT; i++) {
        const c = S.board[i];
        if (c && c.type !== 'skull') idxs.push(i);
      }
      achievementCombo(8);
      flash(tx('🗡 Рассечение + Хлобысь!: собрана вся доска', 'flashSlashCombo'));
    } else {
      const r = randInt(0, ROWS - 1, 5);
      idxs = [];
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c;
        if (S.board[i]) idxs.push(i);
      }
      flash(tx('🗡 Рассечение: строка {row}', 'flashSlashRow', { row: r + 1 }));
    }
    if (!S.hackCombo && idxs.filter(i => S.board[i]?.type === 'skull' && !S.board[i].skull.special && !S.board[i].skull.boss).length === 6) queueAchievement(60);
    collectIndices(idxs, { skipAcid: true });
  } else if (id === 'treasure') {
    const idxs = [];
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'coin') idxs.push(i);
    }
    collectIndices(idxs, { noSkulls: true });
    if (idxs.length) audioCoinChain();
    flash(tx('💎 Это всё моё!: собрано монет {n}', 'flashTreasure', { n: idxs.length }));
  } else if (id === 'scavenge') {
    let n = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'sword' && !c.arrow) { S.board[i] = { type: 'shield' }; n++; }
    }
    flash(tx('🛡 Черепаха!: мечей → щитов {n}', 'flashScavenge', { n }));
  } else if (id === 'disarm') {
    let n = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'skull' && c.skull && !c.skull.special && !c.skull.boss) {
        S.board[i] = withWeaponElement({ type: 'sword' });
        n++;
      }
    }
    flash(tx('⚔ Сдать оружие!: врагов → мечи {n}', 'flashDisarm', { n }));
  } else if (id === 'dazzle') {
    let n = 0;
    // Original ConvertTiles: skipping special tiles only; coins are not special.
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'coin') { S.board[i] = withWeaponElement({ type: 'sword' }); n++; }
    }
    flash(tx('✦ Военный налог: монет → мечей {n}', 'flashDazzle', { n }));
  } else if (id === 'boostdmg') {
    activateTurnFlag('swordBoost');
    flash(tx('⚔ Усиление урона: оружие ×2 в этом ходу', 'flashBoostDmg'));
  } else if (id === 'boostgold') {
    activateTurnFlag('coinBoost');
    flash(tx('🪙 Усиление золота: золото ×2 в этом ходу', 'flashBoostGold'));
  } else if (id === 'boosthealth') {
    activateTurnFlag('potionBoost');
    flash(tx('❤ Усиление лечения: зелья ×2 в этом ходу', 'flashBoostHealth'));
  } else if (id === 'boostarmour') {
    activateTurnFlag('shieldBoost');
    flash(tx('🛡 Усиление брони: щиты и апгрейд ×2 в этом ходу', 'flashBoostArmour'));
  } else if (id === 'exorcise') {
    const idxs = liveSkullIndices(true).filter(i => S.board[i].skull.special || S.board[i].skull.boss);
    if (idxs.length === 0) { flash(tx('{icon} Нет особых врагов', 'flashNoSpecials', { icon: '✝' })); return; }
    const i = idxs[randInt(0, idxs.length - 1, 5)];
    const s = S.board[i].skull;
    s.special = false;
    s.type = 0;
    s.boss = false;
    // Same enemy keeps its primary assignment; only a boss has two elements.
    if (ELEMENTAL_COMBAT) delete s.secondaryElement;
    s.maxHp = Math.max(1, s.maxHp);
    flash(tx('✝ Разжаловать!: особый враг стал обычным', 'flashExorcise'));
  } else if (id === 'banish') {
    const idxs = liveSkullIndices(true).filter(i => S.board[i].skull.special || S.board[i].skull.boss);
    if (idxs.length === 0) { flash(tx('{icon} Нет особых врагов', 'flashNoSpecials', { icon: '☄' })); return; }
    const i = idxs[randInt(0, idxs.length - 1, 5)];
    S.board[i] = { type: 'empty' };
    flash(tx('☄ Изгнать!: особый враг вышвырнут без награды', 'flashBanish'));
    compactBoardAndRefill();
  } else if (id === 'trap') {
    activateTurnFlag('oneHealthSkulls');
    flash(tx('🕸 Ловушка: новые враги появятся с 1 HP', 'flashTrap'));
  } else if (id === 'biggame') {
    const idxs = liveSkullIndices(false).filter(i => !S.board[i].skull.special && !S.board[i].skull.boss);
    if (idxs.length === 0) { flash(tx('👹 Нет обычных врагов', 'flashNoRegulars')); return; }
    const i = idxs[randInt(0, idxs.length - 1, 5)];
    const cell = S.board[i];
    const old = cell.skull;
    // Promotion changes stats/type, not an already assigned primary element.
    const fresh = makeSkull(false, true, undefined, old);
    fresh.promotedByBigGame = true;
    fresh.hp = Math.min(fresh.hp, old ? old.hp : fresh.hp);
    fresh.maxHp = fresh.hp;
    fresh.enteredTurn = old && old.enteredTurn != null ? old.enteredTurn : S.turn;
    S.board[i] = { type: 'skull', skull: fresh };
    checkPromotionAchievement();
    flash(tx('👹 Крупная дичь: обычный враг стал особым', 'flashBigGame'));
  } else if (id === 'chamber') {
    activateTurnFlag('forceCoins');
    flash(tx('🪙 Джекпот: новые клетки станут монетами', 'flashChamber'));
  } else if (id === 'magicsword') {
    const idxs = [];
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'sword' && !c.magicSword) idxs.push(i);
    }
    if (idxs.length === 0) { flash(tx('✨ Нет подходящих мечей', 'flashNoSwords')); return; }
    const i = idxs[randInt(0, idxs.length - 1, 5)];
    S.board[i].magicSword = true;
    flash(tx('✨ Магический меч: случайный меч бьёт как 5', 'flashMagicSword'));
  } else if (id === 'earthquake') {
    for (let k = 0; k < 36; k++) {
      const a = randInt(0, CELL_COUNT - 1, 5), b = randInt(0, CELL_COUNT - 1, 5);
      if (a === b) continue;
      const tmp = S.board[a]; S.board[a] = S.board[b]; S.board[b] = tmp;
    }
    fillAfterConversion();
    flash(tx('🌋 Землетрясение: поле перемешано', 'flashEarthquake'));
  } else if (id === 'explosivearmour') {
    const amount = Math.max(0, S.hero.armor) * 2;
    let hit = 0;
    // Original Explosive Armour: AttackSkull(armour × 2) — defence still applies.
    liveSkullIndices(true).forEach(i => { if (hitSkullAt(i, amount)) hit++; });
    flash(tx('🛡 Взрывная броня: {n} урона по всем врагам', 'flashExplosiveArmour', { n: amount }));
  } else if (id === 'fireball') {
    achievementCombo(2);
    // Original Fireball draws both coordinates in 1..4 and collects the whole
    // 3×3 area, enemies included.
    const r = randInt(1, Math.max(1, ROWS - 2), 5), c = randInt(1, Math.max(1, COLS - 2), 5);
    const idxs = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
        const i = nr * COLS + nc;
        if (S.board[i]) idxs.push(i);
      }
    }
    collectIndices(idxs, { skipAcid: true });
    flash(tx('🔥 Огненный шар: область 3×3', 'flashFireball'));
  } else if (id === 'mana') {
    let n = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (c && c.type === 'potion' && !c.acid) { c.mana = true; n++; }
    }
    flash(tx('🔹 Зелья маны: {n}', 'flashMana', { n }));
  } else if (id === 'hack') {
    let idxs;
    if (S.slashCombo > 0) {
      idxs = [];
      for (let i = 0; i < CELL_COUNT; i++) {
        const c = S.board[i];
        if (c && c.type !== 'skull') idxs.push(i);
      }
      achievementCombo(8);
      flash(tx('🪓 Хлобысь! + Рассечение: собрана вся доска', 'flashHackCombo'));
    } else {
      S.hackCombo = 1;
      const col = randInt(0, COLS - 1, 5);
      idxs = [];
      for (let r = 0; r < ROWS; r++) {
        const i = r * COLS + col;
        if (S.board[i] && S.board[i].type !== 'skull' && S.board[i].type !== 'ornament') idxs.push(i);
      }
      flash(tx('🪓 Хлобысь!: столбец {col} → мечи', 'flashHackCol', { col: col + 1 }));
      idxs.forEach(i => { S.board[i] = withWeaponElement({ type: 'sword' }, S.board[i]); });
      return;
    }
    collectIndices(idxs, { skipAcid: true });
  } else if (id === 'shock' || id === 'awe') {
    const both = id === 'shock' ? S.aweCombo > 0 : S.shockCombo > 0;
    if (id === 'shock') S.shockCombo = 1; else S.aweCombo = 1;
    if (both) {
      const idxs = [];
      for (let i = 0; i < CELL_COUNT; i++) {
        const c = S.board[i];
        if (c && c.type !== 'skull' && c.type !== 'ornament' && c.type !== 'empty') idxs.push(i);
      }
      if (idxs.length > 0) {
        const pick = idxs[randInt(0, idxs.length - 1, 5)];
        S.board[pick] = { type: 'chain' };
        flash(tx('⚡🌀 Шок + Благоговение: создана цепная клетка', 'flashShockAweCombo'));
      }
      return;
    }
    const idxs = [];
    const from = id === 'shock' ? 0 : Math.floor(ROWS / 2);
    const to = id === 'shock' ? Math.floor(ROWS / 2) : ROWS;
    for (let r = from; r < to; r++) for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c;
      const cell = S.board[i];
      if (!cell) continue;
      if (id === 'shock' && (cell.type === 'shield' || cell.type === 'coin')) idxs.push(i);
      if (id === 'awe' && (cell.type === 'shield' || cell.type === 'potion')) idxs.push(i);
    }
    const collectedTypes = new Set(idxs.map(i => S.board[i]?.type));
    collectIndices(idxs, { noSkulls: true, skipAcid: true });
    if (collectedTypes.has('shield')) audioShieldChain();
    if (collectedTypes.has('coin')) audioCoinChain();
    if (collectedTypes.has('potion')) audioPotionChain();
    flash(id === 'shock' ? tx('⚡ Шок: собрано клеток {n}', 'flashShockCollect', { n: idxs.length }) : tx('🌀 Благоговение: собрано клеток {n}', 'flashAweCollect', { n: idxs.length }));
  } else if (id === 'berserk') {
    activateTurnFlag('berserkActive');
    flash(tx('🪓 БЕРСЕРК: HP за убийства этого хода', 'flashBerserk'));
  } else if (id === 'rune') {
    activateTurnFlag('runeActive');
    S.runeUsedThisTurn = 0;
    flash(tx('🔮 РУНА: замкни 4+ узла — соберутся ресурсы и обычные враги внутри', 'flashRune'));
  } else if (id === 'haste') {
    // Original Haste (skill 39) = CreateChain: up to 10 tries to turn a
    // random non-special cell into a wildcard chain tile.
    let placed = false;
    for (let n = 0; n < 10 && !placed; n++) {
      const idx = randInt(0, CELL_COUNT - 1, 5);
      const cell = S.board[idx];
      if (!cell || cell.type === 'empty' || cell.type === 'ornament') continue;
      // Original CreateChain skips only *special* enemies — ordinary skulls
      // and every resource tile can become the wildcard.
      if (cell.type === 'skull' && cell.skull && (cell.skull.special || cell.skull.boss)) continue;
      S.board[idx] = { type: 'chain' };
      placed = true;
    }
    flash(placed ? tx('🗡 СПЕШКА: создана цепная клетка (подходит к любому типу)', 'flashHastePlaced') : tx('🗡 СПЕШКА: некуда поставить цепную клетку', 'flashHasteNoRoom'));
  } else if (id === 'greed') {
    let killed = 0;
    const coinCells = [];
    for (let i = 0; i < CELL_COUNT; i++) {
      if (S.board[i] && S.board[i].type === 'coin') coinCells.push(i);
    }
    coinCells.forEach(ci => {
      const r = Math.floor(ci / COLS), c = ci % COLS;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
        const j = nr * COLS + nc;
        const cell = S.board[j];
        if (cell && cell.type === 'skull' && !cell.skull.special && !cell.skull.boss) {
          matchCell(j, { reward: false });
          killed++;
          audioKill();
        }
      }
    });
    flash(tx('🗡 Жадность: убрано {n} обычных врагов без награды', 'flashGreed', { n: killed }));
  } else if (id === 'laststand') {
    activateTurnFlag('lastStand');
    flash(tx('🛡 Последний рубеж готов: смерть → полное HP', 'flashLastStand'));
  } else if (id === 'wish') {
    achievementCombo(8);
    if (liveSkullIndices(false).length >= 20) queueAchievement(64);
    const idxs = [];
    for (let i = 0; i < CELL_COUNT; i++) {
      const c = S.board[i];
      if (!c || (c.type === 'skull' && (c.skull.special || c.skull.boss))) continue;
      idxs.push(i);
    }
    collectIndices(idxs);
    if (!S.usedSkillIds) S.usedSkillIds = {};
    S.usedSkillIds.wish = true;
    S.skills = S.skills.filter(sid => sid !== 'wish');
    flash(tx('✨ ЖЕЛАНИЕ: собрана доска, кроме особых и боссов', 'flashWish'));
  } else if (id === 'masochism') {
    S.achievementRun.masochism = true;
    let skullCount = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      if (S.board[i] && S.board[i].type === 'coin') {
        const skull = makeSkull(false);
        skull.maxHp = skull.hp;
        skull.enteredTurn = S.turn;
        S.board[i] = { type: 'skull', skull };
        skullCount++;
      }
    }
    flash(tx('🏴 Мазохизм: {n} монет → враги', 'flashMasochism', { n: skullCount }));
  } else if (id === 'volley') {
    let converted = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      const cell = S.board[i];
      if (cell && cell.type === 'sword') { S.board[i] = withWeaponElement({ type: 'arrow' }, cell); converted++; }
    }
    flash(tx('🏹 Навесом!: {n} мечей → стрелы', 'flashVolley', { n: converted }));
  } else if (id === 'charge') {
    achievementCombo(4);
    const idxs = [];
    for (let i = 0; i < CELL_COUNT; i++) {
      const r = Math.floor(i / COLS), c = i % COLS;
      if (r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1) {
        // Original Charge collects the whole rim, enemies included.
        if (S.board[i]) idxs.push(i);
      }
    }
    collectIndices(idxs, { skipAcid: true });
    flash(tx('⚔ Рывок: собран край поля', 'flashCharge'));
  }
}

export function swordCountFrom(board) {
  let n = 0;
  for (let i = 0; i < board.length; i++) {
    const c = board[i];
    if (c && c.type === 'sword') n += swordWeight(c);
  }
  return n;
}

// спец-череп (босс или спец-череп): счётчик для трофея
export function registerSkullEnd(s, slot) {
  if (!s || !(s.boss || s.special)) return;
  S.specialsKilled = (S.specialsKilled || 0) + 1;
  queueAchievement(46, 1);
  if (s.type === 14 && clsRace() === 'Dwarf') queueAchievement(42);
  if (s.type === 3) queueAchievement(44);
  if (s.type === 5) queueAchievement(45);
  // Native charge=cooldown means ZERO turns remaining in our representation.
  // Shapeshift may hit a ready slot (unlike mana) and applies to every special
  // collection path, not just deaths inside a manually selected chain.
  if (clsRace() === 'Changeling') queueAchievement(55, 2);
  if (clsRace() === 'Changeling' && S.skills.length > 0) {
    const pick = S.skills[randInt(0, S.skills.length - 1, 5)];
    S.skillCooldowns[pick] = 0;
    flash(tx('🔮 Хоть шерсти клок...: навык «{skill}» заряжен!', 'flashTacticianProc', { skill: SKILL_BY_ID[pick] ? SKILL_BY_ID[pick].name : pick }));
  }
  // Roll seasonal board loot before the trophy so two rewards cannot overwrite each other.
  // Seasonal drops belong to every normal raid ruleset, not only runs carrying
  // elemental-combat metadata. Fresh classic runs intentionally keep that field
  // null, so gating on ELEMENTAL_COMBAT silently disabled the whole event.
  const hasSeasonalModal = !!el('seasonal-modal');
  // Daily / Beer contracts pin their own board; physical seasonal loot belongs
  // to normal raids only.
  const canSpawnOrnament = hasSeasonalModal && !S.dailyContract && !S.beerChallenge
    && Number.isInteger(slot) && (!S.board[slot] || S.board[slot].type === 'empty');
  const picnicSlot = hasSeasonalModal && hangarPicnicOwnsDropSlot();
  if (hasSeasonalModal && isValentineEventWindow()) {
    const boardLoot = S.board.filter(cell => cell?.type === 'ornament' && cell.valentineLoot).map(cell => cell.valentineLoot);
    const drop = rollValentineBoardDrop({
      region: RUN_REGION || RAID_REGION || 'earth', isBoss: !!s.boss,
      boardLoot, canSpawn: canSpawnOrnament, runState: S,
    });
    if (canSpawnOrnament && drop?.loot) {
      S.board[slot] = { type: 'ornament', valentineLoot: { ...drop.loot } };
      queueCombatHaptic('trophySpawn');
      if (drop.toast) showSeasonalCombatToast(drop.toast);
    }
  } else if (hasSeasonalModal && !picnicSlot) {
    const boardOrnamentIds = [];
    const boardFestiveGear = [];
    let boardHasArtifact = false;
    for (const c of S.board) {
      if (c && c.type === 'ornament') {
        if (c.ornamentId) boardOrnamentIds.push(c.ornamentId);
        if (c.festiveGear) boardFestiveGear.push(c.festiveGear);
        if (c.isArtifact) boardHasArtifact = true;
      }
    }
    const drop = rollSeasonalBoardOrnamentDrop({
      region: RUN_REGION || RAID_REGION || 'earth',
      isBoss: !!s.boss,
      boardOrnamentIds,
      boardFestiveGear,
      boardHasArtifact,
      canSpawn: canSpawnOrnament,
      runState: S,
    });
    if (canSpawnOrnament && drop && ((drop.item && (drop.kind === 'artifact' || drop.kind === 'ornament')) || (drop.kind === 'festive_gear' && drop.gear) || drop.kind === 'fortune')) {
      S.board[slot] = drop.kind === 'festive_gear'
        ? { type: 'ornament', festiveGear: { ...drop.gear } }
        : drop.kind === 'fortune'
          ? { type: 'ornament', fortune: true }
          : { type: 'ornament', ornamentId: drop.item.id, ...(drop.isArtifact ? { isArtifact: true } : {}) };
      queueCombatHaptic('trophySpawn');
      if (drop.toast) showSeasonalCombatToast(drop.toast);
    }
  }
  if (hasSeasonalModal && !picnicSlot && isSpringEventWindow() && (!S.board[slot] || S.board[slot].type === 'empty')) {
    const springBoardLoot = S.board.filter(cell => cell?.type === 'ornament' && cell.springLoot).map(cell => cell.springLoot);
    const springDrop = rollSpringBoardDrop({
      region: RUN_REGION || RAID_REGION || 'earth', isBoss: !!s.boss,
      boardLoot: springBoardLoot, canSpawn: canSpawnOrnament, runState: S,
    });
    if (canSpawnOrnament && springDrop?.loot && (!S.board[slot] || S.board[slot].type === 'empty')) {
      S.board[slot] = { type: 'ornament', springLoot: { ...springDrop.loot } };
      queueCombatHaptic('trophySpawn');
      if (springDrop.toast) showSeasonalCombatToast(springDrop.toast);
    }
  }
  if (hasSeasonalModal && isHangarPicnicEventWindow()) recordHangarPicnicSpecialKill();
  if (picnicSlot) {
    const picnicBoardLoot = S.board.filter(cell => cell?.type === 'ornament' && cell.picnicLoot).map(cell => cell.picnicLoot);
    const picnicDrop = rollHangarPicnicBoardDrop({
      region: RUN_REGION || RAID_REGION || 'earth', isBoss: !!s.boss,
      boardLoot: picnicBoardLoot, canSpawn: canSpawnOrnament, runState: S,
    });
    if (canSpawnOrnament && picnicDrop?.loot && (!S.board[slot] || S.board[slot].type === 'empty')) {
      S.board[slot] = { type: 'ornament', picnicLoot: { ...picnicDrop.loot } };
      queueCombatHaptic('trophySpawn');
      if (picnicDrop.toast) showSeasonalCombatToast(picnicDrop.toast);
    }
  }
  // Seasonal physical loot gets first use of the killed enemy's cell. If a
  // trophy is due too, advanceTrophyAt defers it rather than replacing loot.
  if (advanceTrophyAt(slot) && s.promotedByBigGame) queueAchievement(66);
}

export function collectionResult() {
  return { xpGained: 0, goldGained: 0, upGained: 0, armorGained: 0,
    healGained: 0, dmgShown: 0, kills: 0, bossKills: 0, manaCollected: 0 };
}

export function resetCollectionCounts() {
  S.collectionCounts = {};
  if (RESOURCE_BATCH) RESOURCE_BATCH.counts = S.collectionCounts;
}

export function withResourceBatch(action) {
  if (RESOURCE_BATCH) return action(RESOURCE_BATCH);
  const batch = { counts: S.collectionCounts, events: [], seen: new Set(), source0: S.board[0],
    result: collectionResult(), berserkHealing: 0 };
  set_RESOURCE_BATCH(batch);
  let value;
  try { value = action(batch); }
  finally { set_RESOURCE_BATCH(null); }
  if (!S.over) S.arrivals.push(...batch.events);
  drainArrivals();
  return value;
}

export function queueArrival(event) {
  RESOURCE_BATCH.events.push({ ...event, result: RESOURCE_BATCH.result });
}

// This prototype settles arrivals in creation order. Native animation races
// between resources/leech/fire/spikes (C2) are not claimed to be reproduced.
// A full bar opens its menu immediately; the remaining events wait unchanged.
export function drainArrivals() {
  if (DRAINING_ARRIVALS || RESOURCE_BATCH || S.pendingModal || S.over || SAVE_CONFLICT) return;
  set_DRAINING_ARRIVALS(true);
  let drained = false;
  try {
    while (S.arrivals.length && !S.pendingModal && !S.over) {
      drained = true;
      const event = S.arrivals.shift();
      if (event.kind === 'resource') {
        const delta = addResource(event.token);
        for (const key of ['xpGained', 'goldGained', 'upGained', 'armorGained', 'healGained', 'manaCollected']) event.result[key] += delta[key];
      } else if (event.kind === 'healing') {
        heal(event.amount);
        if (event.leech) { S.scrollLeechLabel.inFlight = false; fadeScrollLeechLabel(); }
      } else if (event.kind === 'damage') {
        damageHeroWithHaptics(event.amount, false, true, event.cause);
        const borrowed = event.lastStand && !S.lastStand;
        if (borrowed) S.lastStand = 1;
        if (S.hero.hp <= 0 && !lastStandTriggerIfNeeded()) gameOver();
        if (borrowed) S.lastStand = 0;
      }
    }
  } finally { set_DRAINING_ARRIVALS(false); }
  if (drained) renderHUD();
  if (!S.pendingModal && !S.over && !S.arrivals.length && AFTER_ARRIVALS) {
    const next = AFTER_ARRIVALS;
    set_AFTER_ARRIVALS(null);
    runContinuation(next);
  }
}

export function continueAfterRewards(next) {
  if (S.over) { S.resolving = false; saveRun(); return; }
  set_AFTER_ARRIVALS(next);
  const revBefore = SAVE_REVISION;
  drainArrivals();
  if (SAVE_REVISION === revBefore) saveRun();
}

// These named steps are also the save/resume boundary. An interrupted menu
// must not recreate a closure, reroll rewards, or run an enemy volley twice.
export function runContinuation(next) {
  if (S.over || SAVE_CONFLICT) return;
  if (next.phase === 'end-turn') { endEnemyTurn(); return; }
  if (next.phase === 'chain') {
    const result = next.result;
    if (result.xpGained > 0 || result.goldGained > 0) log(tx('⚔ +{xp} XP · +{gold} золота · убийств {kills}', 'logChainGain', { xp: result.xpGained, gold: result.goldGained, kills: result.kills }));
    if (next.committed) {
      const enemyDelay = LAST_BOARD_ANIM_END > 0 ? Math.max(550, Math.round(LAST_BOARD_ANIM_END + 90)) : 550;
      set_LAST_BOARD_ANIM_END(0);
      scheduleRunStep({ phase: 'enemy' }, enemyDelay);
      return;
    }
  } else if (next.phase === 'ready' && !hasLegalChain(S.board)) {
    ensureChainable(); log(tx('♻ Нет ходов — поле перемешано', 'logShuffle'));
  }
  S.resolving = false;
  renderBoard(); renderHUD();
  if (next.phase === 'ready') checkTrophy();
}

export function scheduleRunStep(step, delay) {
  const runId = RUN_ID;
  clearTimeout(ACTION_TIMER);
  set_SCHEDULED_STEP(step);
  if (step.phase === 'match-chain') primeOrbChain(step.snapshot?.effective || effectiveChain(step.chain));
  set_ACTION_TIMER(setTimeout(() => {
    if (runId !== RUN_ID || S.over || !ownsRunSlot()) return;
    set_SCHEDULED_STEP(null); set_ACTION_TIMER(null);
    if (step.phase === 'match-chain') settleChain(step.snapshot || chainSnapshot(step.chain));
    else enemyPhase();
  }, delay));
  saveRun();
}

export function requestRewardMenu(kind) {
  if (S.pendingModal) S.rewardMenus.push(kind);
  else openModal(kind);
}

export function levelReached(state) {
  state.hero.level++;
  state.maxLevel = Math.max(state.maxLevel, state.hero.level);
  if (state === S) {
    const milestone = [5, 10, 25, 50, 100].indexOf(state.hero.level);
    if (milestone >= 0) queueAchievement(29 + milestone);
    if (state.difficulty === 3 && state.hero.level === 10 && state.classConfig.perks.filter(Boolean).length === 1 && state.classConfig.flaws.filter(Boolean).length === 4) queueAchievement(70);
    if (state.difficulty === 3 && state.hero.level === 5 && !state.skills.length) queueAchievement(71);
  }
  if (clsRace(state) !== 'Faun') return 0;
  const before = state.hero.hp;
  state.hero.hp = Math.max(before, Math.floor(state.hero.maxHp * .25));
  if (state === S && state.hero.hp > before) {
    queueAchievement(50, 5);
    floatOn(state.hero.hp - before, 'heal', '#hud-hp', 'HP');
  }
  return state.hero.hp - before;
}

// Token targets are bound at creation, before any arrivals. Even non-potion
// special rewards inherit board[0]'s variant and can be hidden by no mana target.
export function queueResource(type, source) {
  const token = { type, variant: source && source.type === 'potion' && source.mana ? 1 : source && source.type === 'potion' && source.acid ? 2 : 0 };
  if (token.variant === 1) {
    const targets = (S.skills || []).flatMap((id, slot) => id && id !== 'mana' && (S.skillCooldowns[id] || 0) > 0 ? [slot] : []);
    if (!targets.length) return;
    token.skillSlot = targets[randInt(0, targets.length - 1, 5)];
  }
  queueArrival({ kind: 'resource', token });
}

// GetRewards: count TOKEN EVENTS, not points. Preserve the TILE stream and
// the native (sometimes reversed) integer ranges and ordering.
export function specialRewardTypes(type) {
  let remaining = randInt(15, 25, 1);
  if (type === 3) return Array(remaining).fill('coin');
  const rewards = [];
  if (type === 4 || type === 27) {
    const first = randInt(Math.floor(remaining / 4), Math.floor(remaining / 3), 1);
    rewards.push(...Array(first).fill(type === 4 ? 'potion' : 'shield'));
    remaining -= first;
  }
  const low = Math.floor(remaining / (type === 13 ? 2 : type === 4 || type === 27 ? 4 : 3));
  const coins = randInt(Math.floor(3 * remaining / 4), low, 1);
  return rewards.concat(Array(coins).fill('coin'), Array(remaining - coins).fill('xp'));
}

export function matchCell(idx, opts) {
  opts = opts || {};
  const batch = RESOURCE_BATCH;
  const cell = S.board[idx];
  if (!cell || cell.matched || cell.type === 'empty' || batch.seen.has(cell)) return;
  if (cell.type === 'skull') queueCombatHaptic('kill', !!cell.skull?.boss);
  batch.seen.add(cell);
  const type = opts.rewardType || (cell.type === 'skull' ? 'xp' : cell.type);
  S.board[idx] = { type: 'empty' };
  if (opts.reward !== false) batch.counts[type] = (batch.counts[type] || 0) + 1;
  if (cell.type === 'skull' && cell.skull.type === 10) collectBlastResources(idx);
  if (cell.broken) queueAchievement(73, 1);
  if (opts.reward === false || cell.broken || type === 'sword' || type === 'arrow' || type === 'chain') return;
  if (cell.type === 'skull' && (cell.skull.special || cell.skull.boss)) {
    for (const reward of specialRewardTypes(cell.skull.type)) queueResource(reward, batch.source0);
    registerSkullEnd(cell.skull, idx);
    return;
  }
  if (cell.type === 'potion' && cell.explosive) { collectBlastResources(idx); return; }
  if (!['xp', 'coin', 'shield', 'potion'].includes(type)) return;
  queueResource(type, cell);
  if (cell.type === 'potion' && (cell.mana || cell.acid)) return;
  const count = batch.counts[type];
  if (count >= 4) {

    const threshold = hasPerk('Daring') && count >= 10 ? 100 : bonusPct(type);
    if (randInt(1, 100, 5) <= threshold) queueResource(type);
  }
}

export function resourcePointValue(type, state) {
  const key = type === 'coin' ? 'gold' : type === 'shield' ? 'upgrade' : 'xp';
  const perToken = key === 'gold' ? state.goldPerCoin : key === 'upgrade' ? state.upgradePerShield : state.xpPerSkull;
  const boost = key === 'gold' && state.coinBoost > 0 || key === 'upgrade' && state.shieldBoost > 0 ? 2 : 1;
  const multiplier = (state.mode === 'sprint' ? 2 : 1) * boost;
  const bonus = resourceYield(perToken) - 2;
  const carry = Math.fround(state.resourceCarry[key] + Math.fround(multiplier * Math.fround(bonus)));
  const extra = Math.floor(carry);
  state.resourceCarry[key] = Math.fround(carry - extra);
  return 2 * multiplier + extra;
}

// The only resource-arrival arithmetic, also used by deterministic previews.
// Bars retain all unspent points; each menu consumes 100, never the remainder.
export function addResource(token, state) {
  state = state || S;
  const result = collectionResult(), hero = state.hero;
  const hasEnemy = type => state.board.some(cell => cell && cell.type === 'skull' && cell.skull.type === type);

  if (token.type === 'potion') {
    const skillId = state.skills[token.skillSlot];
    if (token.variant === 1 && skillId) {
      const before = state.skillCooldowns[skillId] || 0;
      state.skillCooldowns[skillId] = Math.max(0, before - 1);
      result.manaCollected = before - state.skillCooldowns[skillId];
      if (state === S) floatOn(-result.manaCollected, 'mana', `.skill[data-slot="${token.skillSlot}"]`, tx('КД', 'floatCd'));
      return result;
    }
    const amount = HEAL_PER_POTION + hero.stats.luck;
    if (token.variant === 2) {
      const rawHp = hero.hp - amount;
      if (state === S && rawHp < 0) queueAchievement(37);
      const before = hero.hp;
      hero.hp = Math.max(0, rawHp);
      if (state === S) floatOn(hero.hp - before, 'hurt', '#hud-hp', 'HP');
      if (state === S && hero.hp <= 0 && !lastStandTriggerIfNeeded()) gameOver();
    } else {
      const before = hero.hp;
      hero.hp = Math.min(hero.maxHp, hero.hp + amount * (state.potionBoost > 0 ? 2 : 1));
      result.healGained = hero.hp - before;
      if (!(clsRace(state) === 'Elf' && hasEnemy(9))) state.poison = 0;
    }
  } else if (token.type === 'shield' && hero.armor !== hero.maxArmor && !hasEnemy(12)) {
    const before = hero.armor;
    const amount = (state.armorPerShield + hero.stats.dexterity + hero.stats.defense * 2) * (state.shieldBoost > 0 ? 2 : 1);
    hero.armor = Math.min(hero.maxArmor, hero.armor + amount);
    result.armorGained = hero.armor - before;
  } else if (['xp', 'coin', 'shield'].includes(token.type)) {
    const points = resourcePointValue(token.type, state);
    const before = token.type === 'xp' ? hero.xp : token.type === 'coin' ? hero.gold : state.upgradeBar;
    const total = before + points;
    const crossed = total >= 100;
    const remainder = crossed ? total % 100 : total;
    // AddResource uses one if, not while: even a synthetic huge carry banks
    // only 100. Normal tokens are small; this also preserves that edge case.
    const earned = (crossed ? 100 : 0) + remainder - before;
    if (token.type === 'xp') {
      hero.xp = remainder; hero.xpLevelCum += earned; result.xpGained = earned;
      if (crossed) result.healGained = levelReached(state);
    } else if (token.type === 'coin') {
      hero.gold = remainder; state.goldEarned += earned; result.goldGained = earned;
    } else {
      state.upgradeBar = remainder; state.upgradeEarned += earned; result.upGained = earned;
    }
    if (crossed && state === S) requestRewardMenu(token.type === 'xp' ? 'level' : token.type === 'coin' ? 'gold' : 'armor');
  }
  if (state === S) {
    if (token.type === 'potion') floatOn(result.healGained, 'heal', '#hud-hp', 'HP');
    floatOn(result.armorGained, 'armor', '#hud-armor', tx('брони', 'floatArmor'));
    floatOn(result.xpGained, 'xp', '#hud-xp', 'XP');
    floatOn(result.goldGained, 'gold', '#hud-gold', tx('золота', 'floatGold'));
    floatOn(result.upGained, 'upgrade', '#hud-upgrade', 'UP');
  }
  return result;
}

export function refillRandomSkill(count) {
  const before = Object.values(S.skillCooldowns).reduce((sum, n) => sum + n, 0);
  withResourceBatch(() => { for (let i = 0; i < count; i++) queueResource('potion', { type: 'potion', mana: true }); });
  return before - Object.values(S.skillCooldowns).reduce((sum, n) => sum + n, 0);
}

export function heal(amount) {
  const before = S.hero.hp;
  S.hero.hp = Math.min(S.hero.maxHp, S.hero.hp + amount);
  floatOn(S.hero.hp - before, 'heal', '#hud-hp', 'HP');
}

export function repair(amount) {
  const before = S.hero.armor;
  S.hero.armor = Math.min(S.hero.maxArmor, S.hero.armor + amount);
  floatOn(S.hero.armor - before, 'armor', '#hud-armor', tx('брони', 'floatArmor'));
}

export function flash(msg) {
  const f = el('flash');
  if (!f) return;
  f.textContent = msg;
  f.classList.add('show');
  clearTimeout(f._t);
  f._t = setTimeout(() => f.classList.remove('show'), 1600);
}

export function hint(msg) { flash(msg); }

export function flashHint(msg) { flash(msg); }

// Decorations are not state/RNG, save data, arrival events or continuations.
// One short burst per recipient/sign/kind is summed rather than overprinted.
// A selector survives renderSkills/board redraw; no center-screen fallback.
export const FLOAT_EFFECTS = new Set();
export let FLOAT_FRAME = 0, FLOAT_TIMER = null;
export function clearFloatEffects() {
  if (FLOAT_FRAME) window.cancelAnimationFrame?.(FLOAT_FRAME);
  clearTimeout(FLOAT_TIMER); FLOAT_TIMER = null;
  FLOAT_FRAME = 0;
  for (const effect of FLOAT_EFFECTS) effect.node.remove();
  FLOAT_EFFECTS.clear();
}
export function renderFloatEffects() {
  FLOAT_FRAME = 0;
  clearTimeout(FLOAT_TIMER); FLOAT_TIMER = null;
  const now = Date.now(), shell = qs('.shell')?.getBoundingClientRect();
  const top = Math.max(0, shell?.top || 0), left = Math.max(0, shell?.left || 0);
  const right = Math.min(window.innerWidth, shell?.right || window.innerWidth);
  const bottom = Math.min(window.innerHeight, shell?.bottom || window.innerHeight);
  const expired = [], positions = [];
  // Read all geometry before writing styles: a board-wide hit must not cause
  // a separate forced layout for every label on every Android frame.
  for (const effect of FLOAT_EFFECTS) {
    const anchor = qs(effect.target);
    if (now >= effect.until || !anchor) { expired.push(effect); continue; }
    const rect = anchor.getBoundingClientRect();
    // Offscreen HP in a short landscape stays offscreen, never jumps to the
    // board. No auto-scroll can interrupt the player's current touch chain.
    const hidden = !rect.width || !rect.height || rect.bottom <= top || rect.top >= bottom
      || rect.right <= left || rect.left >= right;
    if (!effect.half) effect.half = (effect.node.offsetWidth || effect.node.textContent.length * 9) / 2 + 4;
    const half = Math.min(effect.half, (right - left) / 2);
    const x = Math.max(left + half, Math.min(right - half, rect.left + rect.width / 2));
    const y = Math.max(top + 36, Math.min(bottom - 10, rect.top + rect.height / 2 - effect.lane * 18));
    positions.push({ node: effect.node, hidden, x: x + 'px', y: y + 'px' });
  }
  for (const effect of expired) { effect.node.remove(); FLOAT_EFFECTS.delete(effect); }
  for (const { node, hidden, x, y } of positions) {
    if (node.hidden !== hidden) node.hidden = hidden;
    if (node.style.left !== x) node.style.left = x;
    if (node.style.top !== y) node.style.top = y;
  }
  if (FLOAT_EFFECTS.size) {
    const nextExpiry = Math.max(1, Math.min(...[...FLOAT_EFFECTS].map(effect => effect.until)) - now);
    // Motion off runs only a single expiry timer; normal motion polls at ~8 Hz
    // instead of 60 Hz so floating numbers never trigger per-frame layout reads
    // during board burst/fall animations while still tracking scroll/resize.
    const stepMs = orbReducedMotion() ? nextExpiry : Math.min(120, nextExpiry);
    FLOAT_TIMER = setTimeout(renderFloatEffects, stepMs);
  }
}
export function floatOn(amount, kind, target, label) {
  if (!Number.isFinite(amount) || !amount) return;
  const layer = el('raid-effects');
  if (!layer || !qs(target)) return;
  const now = Date.now();
  let effect = [...FLOAT_EFFECTS].find(old => old.target === target && old.kind === kind && old.label === label
    && Math.sign(old.amount) === Math.sign(amount) && now - old.started < 100);
  if (effect) { effect.amount += amount; effect.half = 0; }
  else {
    // Bounded even for synthetic board-wide repeated effects.
    if (FLOAT_EFFECTS.size >= 64) {
      const oldest = FLOAT_EFFECTS.values().next().value;
      oldest.node.remove(); FLOAT_EFFECTS.delete(oldest);
    }
    const node = document.createElement('div');
    node.className = 'float-fx ' + kind; node.dataset.target = target;
    const lane = [...FLOAT_EFFECTS].filter(old => old.target === target).length % 3;
    effect = { node, target, kind, label, amount, lane, half: 0, started: now, until: now + 900 };
    FLOAT_EFFECTS.add(effect); layer.appendChild(node);
  }
  const value = Number(Math.abs(effect.amount).toFixed(2));
  effect.node.textContent = (effect.amount < 0 ? '−' : '+') + value + (label ? ' ' + label : '');
  if (!FLOAT_FRAME) {
    if (typeof window.requestAnimationFrame === 'function' && !orbReducedMotion()) {
      FLOAT_FRAME = window.requestAnimationFrame(renderFloatEffects);
    } else {
      renderFloatEffects();
    }
  }
}
export function flashOn(idx, amount, kind, label) {
  floatOn(amount, kind, `.cell[data-idx="${idx}"]`, label);
}


// Cross-module state setters
export function set_FLOAT_FRAME(v) { FLOAT_FRAME = v; return FLOAT_FRAME; }
export function inc_FLOAT_FRAME() { return FLOAT_FRAME++; }
