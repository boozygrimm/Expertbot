// miniapp_preview/src/turn_resolution.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { CELL_COUNT, COLS, MORTAL_BY_RACE, RETUNE_DRAFT, clsRace, hasPerk, updateEquipmentStats } from './config_data.js';
import { tx } from './i18n.js';
import { HISTORY_OPEN, RUN_ID, S, addPretzelStats, el, isEdgeSlot, ownsRunSlot, queueAchievement, randInt, saveRun, set_AFTER_ARRIVALS, set_CHAIN_REFILL, set_SCHEDULED_STEP } from './state_storage.js';
import { COMBAT_SWORD_HINT_RUN_ID, LAST_BURST_END, baseDamage, chainPreview, clearChain, compactBoardAndRefill, effectiveChain, hasCls, hasMortalEnemy, interiorCells, isEarlyGame, isPhylacteryCell, orbIdentity, orbReducedMotion, placeNewTiles, renderBoard, renderChainLine, renderChainTip, renderSelection, revealDeferredModalNow, runScore, set_COMBAT_SWORD_HINT_RUN_ID, set_DEFER_MODAL_REVEAL } from './board_combat.js';
import { columnSlots, continueAfterRewards, flash, flashOn, floatOn, heal, hitSkullAt, log, markExistingSkullsOld, matchCell, renderHUD, resetCollectionCounts, rotateTurnFlags, scheduleRunStep, swordWeight, withResourceBatch } from './skills_flow.js';
import { applyChainEffects, audioCoinChain, audioEnemy, audioPotionChain, audioShieldChain, audioSwordChain, checkDamageHaptic, isChainUppercut, primaryChainDamage } from './media_haptics.js';
import { applySpecialAbilities, claimOrnament, claimTrophy, enemyGetAttack, fadeScrollLeechLabel, frozenSkull, gameOver, oldSkull, openModal } from './modals_garage.js';
import { UPDATES_OPEN } from './init_onboarding.js';
import { onSeasonalChainResolved } from './seasonal_event.js';
import { recordHangarPicnicChain } from './hangar_picnic_event.js';

// Pretzel mode: every diagonal step whose (min x, min y) key repeats in the
// chain counts as a crossing; 5/10/15 crossings rate 1/2/3, and 15+ is a
// "legend" worth a flat 100 points (original ProcessPretzels).
export function pretzelCrossings(chain) {
  const seen = new Set();
  let crosses = 0;
  for (let i = 1; i < chain.length; i++) {
    const a = chain[i - 1], b = chain[i];
    const ax = a % COLS, ay = Math.floor(a / COLS), bx = b % COLS, by = Math.floor(b / COLS);
    if (ax === bx || ay === by) continue;
    const key = Math.min(ax, bx) + 6 * Math.min(ay, by);
    if (seen.has(key)) crosses++; else seen.add(key);
  }
  return crosses;
}
export function pretzelPoints(crosses) {
  const rating = [5, 10, 15].filter(t => crosses >= t).length;
  if (rating >= 3) return { rating, points: 100 };
  return { rating, points: crosses * [1, 2, 3][rating] };
}

export function chainSnapshot(chain) {
  const effective = effectiveChain(chain);
  const rune = S.runeActive ? interiorCells(chain) : [];
  const committed = effective.length >= 3;
  const skulls = effective.filter(idx => S.board[idx].type === 'skull' && !isPhylacteryCell(S.board[idx]));
  const swords = effective.reduce((sum, idx) => sum + (S.board[idx].broken ? 0 : swordWeight(S.board[idx])), 0);
  const damage = (skulls.length ? baseDamage() : 0) + S.hero.weaponDamage * swords * (S.swordBoost > 0 ? 2 : 1);
  return { chain, effective, rune, committed, skulls, swords, hasSkull: skulls.length > 0, damage,
    spiky: skulls.some(idx => S.board[idx].skull.type === 2),
    targetDamage: new Map(skulls.map(idx => [idx, primaryChainDamage(idx, chain, effective, damage)])),
    uppercuts: skulls.filter(idx => isChainUppercut(idx, chain)),
    burning: effective.reduce((sum, idx) => {
      const cell = S.board[idx], target = cell.type === 'skull' ? cell.skull : cell;
      return sum + (target.burn && !target.fireSafe ? target.fireDamage ?? (typeof target.burn === 'number' ? target.burn : 0) : 0);
    }, 0) };
}

export function resolveChain() {
  if (!S || UPDATES_OPEN || HISTORY_OPEN || RETUNE_DRAFT || S.resolving || S.over || S.pendingModal || !ownsRunSlot()) return;
  const chain = S.selected.slice();
  if (chain.length === 1 && S.board[chain[0]].type === 'trophy') { claimTrophy(chain[0]); return; }
  if (chain.length === 1 && S.board[chain[0]].type === 'ornament') { claimOrnament(chain[0]); return; }
  const previewBefore = chainPreview();
  const snapshot = chainSnapshot(chain), { committed, rune, skulls, swords } = snapshot;
  if (!committed && !rune.length) {
    if (chain.length === 2 && chain.every(idx => S.board[idx]?.type === 'skull')) {
      flash(tx('💡 Врагов бьют в одной цепи с мечами! Соедини от 3 клеток (мечи + враги).', 'tipChainWithSwords'));
    }
    clearChain(); return;
  }
  if (committed && skulls.length >= 3 && swords.length === 0 && previewBefore && previewBefore.lethals.length === 0 && !(previewBefore.phylacteries?.length) && COMBAT_SWORD_HINT_RUN_ID !== RUN_ID) {
    set_COMBAT_SWORD_HINT_RUN_ID(RUN_ID);
    flash(tx('💡 Совет: веди цепь через мечи и врагов вместе — каждый меч прибавляет урон!', 'tipDragSwordsAndEnemies'));
  }
  if (committed && S.chainType === 'sword') audioSwordChain();
  else if (committed && S.chainType === 'coin') audioCoinChain();
  else if (committed && S.chainType === 'potion') audioPotionChain();
  else if (committed && S.chainType === 'shield') audioShieldChain();
  if (!committed || !skulls.length) fadeScrollLeechLabel();
  if (committed) onSeasonalChainResolved(chain.length);
  if (committed) recordHangarPicnicChain(chain.length);
  S.resolving = true;
  S.actionCommitted = committed;
  if (committed) {
    S.chainCount++;
    if (S.mode === 'pretzel') {
      const crosses = pretzelCrossings(chain);
      S.pretzelScore += pretzelPoints(crosses).points; addPretzelStats(crosses);
    }
  }
  S.selected = []; S.chainType = null;
  renderSelection(); renderChainLine(); renderChainTip();
  scheduleRunStep({ phase: 'match-chain', snapshot }, 420);
}

export function settleChain(snapshot) {
  const { committed, rune, skulls, swords } = snapshot;
  // Capture identities before damage/collection/gravity, not refilled slots.
  // This short-lived array is neither a save field nor a gameplay timer.
  const burstOrder = snapshot.effective.map(idx => S.board[idx]).filter(cell => cell && cell.type !== 'empty').map(orbIdentity);
  let result;
  set_DEFER_MODAL_REVEAL(!orbReducedMotion());
  try {
    result = withResourceBatch(batch => {
    // Rune deliberately precedes minimum-chain validation and the normal
    // MatchTiles counter reset. Interior ordinary skulls are COLLECTION,
    // ignoring HP/defence and not contributing to direct kills or Guts.
    let runeCollected = 0;
    for (const idx of rune) {
      const cell = S.board[idx];
      if (cell && cell.type !== 'empty' && cell.type !== 'ornament' && !(cell.type === 'skull' && (cell.skull.special || cell.skull.boss))) { runeCollected++; matchCell(idx); }
    }
    if (runeCollected > snapshot.effective.length) queueAchievement(58);
    if (!committed) {
      // Keep the playable board full after a Rune-only arrow cancellation;
      // no ordinary matching, no counter reset and no enemy turn.
      compactBoardAndRefill(); markExistingSkullsOld();
      return batch.result;
    }
    resetCollectionCounts();
    const path = snapshot.chain, crosses = pretzelCrossings(path);
    if (crosses > 5) queueAchievement(75);
    if (S.mode === 'pretzel' && crosses >= 15 && pretzelPoints(crosses).points > 0) queueAchievement(77);
    if (path.length === 20 && path.every(isEdgeSlot)) queueAchievement(68);
    if (path.length === 36 && snapshot.effective.length === 36 && path.every(idx => S.board[idx]?.type === 'coin')) queueAchievement(69);
    if (path.length === 36 && snapshot.effective.some(idx => S.board[idx]?.type === 'chain')) queueAchievement(59);
    const generated = { total: 0, skulls: 0 }; set_CHAIN_REFILL(generated);
    try {
      applyChainEffects(swords, 0, 0, 0, skulls, snapshot);
      S.killsThisTurn = batch.result.kills;
      markExistingSkullsOld();
      placeNewTiles({});
    } finally { set_CHAIN_REFILL(null); }
    if (generated.total > 9 && generated.total === generated.skulls) queueAchievement(74);
    // AddRevengeHealth and post-kill passives run after refill, so a newly
    // generated Vengeful also receives this chain's direct kill count.
    for (const cell of S.board) if (cell && cell.type === 'skull' && cell.skull.type === 21) cell.skull.atk += batch.result.kills;
    if (clsRace() === 'Halfling' && batch.result.kills >= 15) {
      const armour = S.equipment.find(item => item.slot === 'armour');
      armour.mods.maxArmor = (armour.mods.maxArmor || 0) + 1;
      updateEquipmentStats();
      queueAchievement(52, 10);
      if (S.achievementRun.masochism) queueAchievement(57);
      flash(tx('🍀 Храбрость: 15+ убийств за цепочку — +1 макс. брони!', 'gutsProc'));
    }
    if (S.berserkActive > 0 && batch.berserkHealing > 0) heal(batch.berserkHealing);
    return batch.result;
    });
  } finally {
    set_DEFER_MODAL_REVEAL(false);
  }
  renderBoard(burstOrder); renderHUD();
  if (hasCls(el('modal'), 'modal-deferred') && (!LAST_BURST_END || orbReducedMotion())) revealDeferredModalNow();
  continueAfterRewards({ phase: 'chain', committed, result });
}

export function isCrippleTarget(skull) {
  return skull && !skull.special && !skull.boss && skull.hp > 0 && skull.hp < (skull.def || 0);
}

// Смерть в enemy phase: сначала Last Stand, только потом game over.
export function enemyPhaseDeathCheck() {
  if (S.hero.hp > 0) return false;
  lastStandTriggerIfNeeded();
  if (S.hero.hp > 0) return false;
  renderBoard();
  renderHUD();
  gameOver();
  S.resolving = false;
  return true;
}

// Durability resolves from a single armour snapshot. 0..100 has 101
// outcomes; using a floating-point 50-percent coin toss changes the rule.
export function blockVolley(attack) {
  const armour = Math.max(0, S.hero.armor);
  const blocked = Math.min(attack, armour);
  const defiler = hasMortalEnemy(29);
  const threshold = Math.max(5, Math.round((1 - S.durability) * 100));
  let armourLoss = 0;
  for (let n = 0; n < blocked; n++) if (defiler || randInt(0, 100, 5) < threshold) armourLoss++;
  S.hero.armor -= armourLoss;
  floatOn(-armourLoss, 'armor', '#hud-armor', tx('брони', 'floatArmor'));
  return { attack, blocked, damage: Math.max(0, attack - armour), armourLoss, hadArmour: armour > 0 };
}

// One normal volley. Kept separate from EndOfTurn so regressions can test
// the snapshot, poison, spikes and Counterattack without later abilities.
export function processEnemyAttack() {
  return withResourceBatch(() => {

    const attackers = S.board.filter(cell => oldSkull(cell) && !frozenSkull(cell) && enemyGetAttack(cell.skull) > 0);
    if (!attackers.length || (hasPerk('Unexpected') && isEarlyGame())) return null;
    const attack = attackers.reduce((sum, cell) => sum + enemyGetAttack(cell.skull), 0);
    const incomingPoison = attackers.reduce((sum, cell) => sum + (cell.skull.type === 9 ? enemyGetAttack(cell.skull) : 0), 0);
    if (S.counterattack > 0) {
      resetCollectionCounts();
      for (const idx of columnSlots()) {
        const cell = S.board[idx];
        if (oldSkull(cell)) hitSkullAt(idx, enemyGetAttack(cell.skull), { direct: false });
      }
      compactBoardAndRefill();
      markExistingSkullsOld();
      return { attack, blocked: 0, damage: 0, armourLoss: 0, counter: true };
    }
    const volley = blockVolley(attack);
    if (volley.hadArmour) {
      if (S.blunt > 0) for (const idx of columnSlots()) {
        const cell = S.board[idx];
        if (oldSkull(cell) && cell.skull.atk > 1) cell.skull.atk = Math.max(1, cell.skull.atk - S.blunt);
      }
      if (S.spikes > 0) {
        resetCollectionCounts();
        // Frozen old enemies also take spikes. Defence applies, and Lich
        // transforms instead of paying a premature special reward.
        for (const idx of columnSlots()) if (oldSkull(S.board[idx])) {
          const type = S.board[idx].skull.type;
          if (hitSkullAt(idx, S.spikes, { direct: false }) && type === 2) queueAchievement(43);
        }
        compactBoardAndRefill();
        markExistingSkullsOld();
      }
    }
    if (volley.damage > 0) {
      S.poison = Math.max(S.poison, incomingPoison);
      // ProcessVampires follows spikes/refill, before the snapshotted HP hit.
      for (const idx of columnSlots()) {
        const cell = S.board[idx];
        if (!cell || cell.type !== 'skull' || cell.matched || cell.skull.type !== 20) continue;
        const skull = cell.skull, before = skull.hp, hp = skull.hp + enemyGetAttack(skull);
        if (clsRace() === 'Werewolf') { skull.hp = hp; skull.maxHp = Math.max(hp, skull.maxHp); }
        else skull.hp = Math.min(skull.maxHp, hp);
        flashOn(idx, skull.hp - before, 'heal', 'HP');
      }
      damageHero(volley.damage, false, true);
    } else audioEnemy();
    return volley;
  });
}

export function enemyPhase() {
  if (S.over || S.pendingModal || !ownsRunSlot()) return;
  S.resolving = true;
  S.actionCommitted = true;
  const prevHp = S.hero.hp;
  const incoming = processEnemyAttack();
  checkDamageHaptic(prevHp, incoming?.damage || 0);
  renderBoard(); renderHUD();
  // Spikes/counter resources (and their menus) settle before turn++.
  continueAfterRewards({ phase: 'end-turn' });
}

export function endEnemyTurn() {
  if (S.over) return;
  S.turn++;
  if (enemyPhaseDeathCheck()) return;
  withResourceBatch(() => {
    // Recovery checks Mage BEFORE fire/poison can remove it this turn.
    if (!hasMortalEnemy(15)) {
      for (const id of Object.keys(S.skillCooldowns)) S.skillCooldowns[id] = Math.max(0, S.skillCooldowns[id] - 1);
    }
    S.slashCombo = S.hackCombo = S.shockCombo = S.aweCombo = 0;
    S.achievementRun.combo = 0; S.achievementRun.masochism = false;
    S.runeUsedThisTurn = S.counterattack = 0;
    rotateTurnFlags(['runeActive', 'swordBoost', 'shieldBoost', 'potionBoost', 'coinBoost', 'berserkActive', 'stealActive']);
    resetCollectionCounts();
    // Thaw OR burn, in column order. Burning does not pre-empt a normal
    // volley; frozen cells thaw without also taking their fire tick.
    for (const idx of columnSlots()) {
      const cell = S.board[idx];
      if (!cell || cell.type === 'empty') continue;
      const target = cell.type === 'skull' ? cell.skull : cell;
      if (cell.frozen || target.stunned) {
        cell.frozen = false;
        target.stunned = false;
        target.frozenTurn = -1;
      } else if (target.burn) {
        const amount = target.fireDamage ?? (typeof target.burn === 'number' ? target.burn : baseDamage());
        target.burn = false; target.fireDamage = 0; target.fireSafe = false;
        if (cell.type === 'skull') {
          if (target.hp <= amount) {
            hitSkullAt(idx, amount, { direct: false, ignoreDefence: true });
            if (clsRace() === 'Dragonkin') queueAchievement(54, 2);
          }
          else { target.hp -= amount; flashOn(idx, -amount, 'hurt', 'HP'); }
        }
      }
    }
    if (S.regen > 0) heal(S.regen);
    if (S.poison > 0) {
      damageHero(S.poison, false, true, 36);
      log(tx('☠ Яд: −{val} HP', 'logPoison', { val: S.poison }));
    }
    if (enemyPhaseDeathCheck()) return;
    // Enemy poison is direct collection on a lethal tick: no kill counter,
    // no Lich transformation. GetAttack used slot[0] BEFORE this shift.
    for (const idx of columnSlots()) {
      const cell = S.board[idx];
      if (!cell || cell.type !== 'skull') continue;
      const skull = cell.skull, poison = skull.poison || [0, 0, 0];
      skull.poison = [poison[1], poison[2], 0];
      if (poison[0] > 0) {
        flashOn(idx, -poison[0], 'hurt', 'HP');
        if (skull.hp <= poison[0]) { matchCell(idx); if (clsRace() === 'Elf') queueAchievement(47, 2); }
        else skull.hp -= poison[0];
      }
    }
    if (clsRace() === 'Werewolf') {
      let crippled = 0;
      for (let idx = 0; idx < CELL_COUNT; idx++) {
        const cell = S.board[idx];
        if (cell && cell.type === 'skull' && isCrippleTarget(cell.skull)) { matchCell(idx); crippled++; queueAchievement(53, 2); }
      }
      if (crippled > 0) {
        const message = tx('🐺 Калечение пилота «Перехватчик»: уничтожено врагов с HP ниже их защиты — {count}', 'crippleMsg', { count: crippled });
        log(message); flash(message);
      }
    }
    applySpecialAbilities();
    if (enemyPhaseDeathCheck()) return;
    rotateTurnFlags(['lastStand']);
    compactBoardAndRefill();
    markExistingSkullsOld();
    rotateTurnFlags(['oneHealthSkulls', 'forceCoins']);
    S.refillFilter.enabled = S.refillFilter.excludeSwords = false;
    S.freezeNextTurn = 0;
    if (S.promotionRemaining > 0) S.promotionRemaining--;
    S.actionCommitted = false;
    // Victory is at the tail, never before lethal turn-100 poison/abilities.
    if (S.mode === 'sprint' && S.turn >= 100) {
      queueAchievement(67); queueAchievement(76);
      S.won = true; S.over = true; S.resolving = false; S.actionCommitted = false;
      S.arrivals = []; S.rewardMenus = []; set_AFTER_ARRIVALS(null); set_SCHEDULED_STEP(null);
      // Commit the final score (including the win bonus) before the game-over
      // card reads it, so the Daily Sprint result is not halved by stale state.
      S.score = runScore();
      saveRun();
      openModal('gameover');
    }
  });
  renderBoard(); renderHUD();
  continueAfterRewards({ phase: 'ready' });
}

export function damageHero(amount, isBoss, bypassArmor, cause = 0) {
  if (amount <= 0) return 0;
  const damage = bypassArmor ? amount : blockVolley(amount).damage;
  if (damage > 0) {
    const rawHp = S.hero.hp - damage;
    if (rawHp < 0 && [34, 35, 36].includes(cause)) queueAchievement(cause);
    S.hero.hp = Math.max(0, rawHp);
    floatOn(-damage, 'hurt', '#hud-hp', 'HP');
  }
  audioEnemy();
  return damage;
}

export function damageHeroWithHaptics(...args) {
  const prevHp = S.hero.hp;
  const damage = damageHero(...args);
  checkDamageHaptic(prevHp, damage);
  return damage;
}

// Last Stand (Paladin, классный уникальный навык): если герой погиб — полное лечение.
// Вызывается всегда после урона в бою, если Hero.hp <= 0.
export function lastStandTriggerIfNeeded() {
  if (S.hero.hp <= 0 && clsRace() !== 'Human' && hasMortalEnemy(MORTAL_BY_RACE[clsRace()])) queueAchievement(40);
  if (S.lastStand > 0 && S.hero.hp <= 0) {
    queueAchievement(61);
    const before = S.hero.hp;
    S.hero.hp = S.hero.maxHp;
    floatOn(S.hero.hp - before, 'heal', '#hud-hp', 'HP');
    S.lastStand = S.nextTurnFlags.lastStand = 0;
    flash(tx('🛡 Последний рубеж: полное лечение!', 'lastStandProc'));
    return true;
  }
  return false;
}

