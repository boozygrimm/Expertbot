import { isExpiredPicnicLoot, isHangarPicnicLootCollectible, hangarPicnicBoardArtUrl, hangarPicnicBoardLabel } from './hangar_picnic_event.js';
// miniapp_preview/src/board_combat.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { VISUAL_PREFERENCES, getCursorTrailEnabled, isAndroidApp, isMobileWebView, profileStorage, systemReducedMotion } from './profile_visuals.js';
import { localizedItemName, tx } from './i18n.js';
import { BASE_DAMAGE, BOSS_EVERY_TURNS, BOSS_KEY, BOSS_STATS, CELL_COUNT, CLASS_BY_ID, COLS, COUNTDOWN_TYPES, EARLY_TURNS, ELEMENTAL_COMBAT, ENEMY_FEATS, ENEMY_STAT_OVERRIDES, MORTAL_BY_RACE, RAID_ELEMENTS, RAID_REGION, RAID_REGIONS, REGULAR_SKULL_KEY, RETUNE_DRAFT, ROWS, RUN_REGION, SPAWN_EVERY_TURNS, SPECIAL_EVERY_TURNS, SPECIAL_SKULL_KEYS, clsRace, hasFlaw, hasPerk, raidArrowTexture, raidPortrait, raidPortraitKey, raidShieldTexture, raidWeaponTexture, runPilotAffinity, syncRaidArrowTexture, syncRaidShieldTexture, syncRaidWeaponTexture } from './config_data.js';
import { HISTORY_OPEN, RESOURCE_BATCH, RUN_ID, S, SAVE_CONFLICT, SKULL_IMAGES, checkPromotionAchievement, combatElementLabel, el, inc_SKULL_UID, isAdjacent, noteChainRefill, qs, qsa, queueAchievement, queueRunSave, randInt, random, withSkullElement, withWeaponElement } from './state_storage.js';
import { addResource, collectionResult, columnSlots, damageSkull, flash, floatOn, hint, log, swordWeight } from './skills_flow.js';
import { audioBoss, audioCoinSelect, audioHostActive, audioPotionSelect, audioShieldSelect, audioSwordSelect, playRewardModalAudio, primaryChainDamage, queueCombatHaptic } from './media_haptics.js';
import { isCrippleTarget, pretzelCrossings, pretzelPoints } from './turn_resolution.js';
import { isReadOnlyModal, updateScrollLeechPreview } from './modals_garage.js';
import { UPDATES_OPEN } from './init_onboarding.js';
import { frameBudgetMs, PROBE_MODE, perfFrameDue, registerCalmEffectHooks, registerPerfStorage, setAutoBattleLowEnd } from './perf_settings.js';
import { getCombatTrailCosmetics, getEquippedRibbonPalette } from './advent_cosmetics.js';
import { festiveGearArtUrl, getFestivePilotNameFor, ornamentArtUrl } from './seasonal_event.js';
import { isValentineLootCollectible, valentineBoardArtUrl, valentineBoardLabel } from './valentine_event.js';
import { isSpringLootCollectible, springBoardArtUrl, springBoardLabel } from './spring_event.js';
// Original TileType order is POTION(0), SKULL(1), COIN(2), SHIELD(3), SWORD(4),
// so a refill tile is a skull 1 time in 5 — the "20% of new tiles" rule.
export function rollTileType() {
  const t = randInt(0, 4, 1);
  return t === 0 ? 'potion' : t === 1 ? 'skull' : t === 2 ? 'coin' : t === 3 ? 'shield' : 'sword';
}
// Resource tiles only (used where a skull must not appear).
export function randomTileType() {
  let t = rollTileType();
  while (t === 'skull') t = rollTileType();
  return t;
}

// Клетка с возможной сломанностью щита (Rogue Flaw: 3%)
// Original RandomiseTile: R(1,100)<4 breaks 3% of shields; <6 makes
// 5% of potions mana potions / 5% of swords arrows.
// Perk/flaw decorations of a freshly generated resource tile.
export function decorateTile(t) {

  if (t === 'shield' && hasFlaw('Clumsy') && randInt(1, 100, 1) < 4) {
    S.brokenShields++;
    return { type: 'shield', broken: true };
  }
  if (t === 'potion' && hasPerk('Gifted') && randInt(1, 100, 1) < 6) {
    return { type: 'potion', mana: true };
  }
  if (t === 'sword' && hasPerk('Agile') && randInt(1, 100, 1) < 6) {
    return withWeaponElement({ type: 'arrow' });
  }
  return withWeaponElement({ type: t });
}

export function createTile() {
  return decorateTile(randomTileType());
}

// Promote uses the TILE stream: any of the 32 types, then a mortal-enemy
// override (including a rolled boss). Explicit makeSkull typeId pins a fixture.
function dailySeededHash(seed, index, salt) {
  let x = (Number(seed) ^ Math.imul((index + 1) | 0, 0x9e3779b1) ^ (salt | 0)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

let RUN_SPECIAL_ROSTER = [];
let BEER_SPECIAL_SEQ = 0;
export function resetSpecialRoster() { RUN_SPECIAL_ROSTER = []; BEER_SPECIAL_SEQ = 0; }
export function getRunSpecialRoster() { return RUN_SPECIAL_ROSTER.slice(0, 120); }
export function getBeerSpecialSeq() { return BEER_SPECIAL_SEQ; }
export function setBeerSpecialSeq(n) { BEER_SPECIAL_SEQ = Math.max(0, Math.trunc(Number(n) || 0)); }

export function randSpecialType() {
  const cls = S.classId ? CLASS_BY_ID[S.classId] : null;
  if (S.beerChallenge) {
    const seq = BEER_SPECIAL_SEQ++;
    const roster = S.beerChallenge.specialRoster;
    if (Array.isArray(roster) && seq < roster.length) {
      const pinned = Math.trunc(Number(roster[seq]) || 0);
      if (pinned >= 1 && pinned <= 32) return pinned;
    }
    const baseSeed = Number(S.beerChallenge.seed || S.seed || 0) >>> 0;
    let type = 1 + (dailySeededHash(baseSeed, seq, 0x51a7c3d1) % 32);
    if (cls && cls.id !== 'adventurer') {
      const mortalRoll = 1 + (dailySeededHash(baseSeed, seq, 0x2f6e2b1d) % 200);
      if (mortalRoll <= (hasPerk('Intimidating') ? 5 : 10)) {
        type = MORTAL_BY_RACE[clsRace()];
      }
    }
    return type;
  }
  if (S.dailyContract) {
    // Daily Contract shares a fixed special-enemy roster across all attempts/pilots
    // on the same seed, independent of how many regular skulls fell on earlier turns.
    const seq = S.dailySpecialSeq || 0;
    S.dailySpecialSeq = seq + 1;
    const baseSeed = S.dailyContract.seed >>> 0;
    let type = 1 + (dailySeededHash(baseSeed, seq, 0x51a7c3d1) % 32);
    if (cls && cls.id !== 'adventurer') {
      const mortalRoll = 1 + (dailySeededHash(baseSeed, seq, 0x2f6e2b1d) % 200);
      if (mortalRoll <= (hasPerk('Intimidating') ? 5 : 10)) {
        type = MORTAL_BY_RACE[clsRace()];
      }
    }
    return type;
  }
  let type = randInt(1, 32, 1);
  if (cls && cls.id !== 'adventurer' && randInt(1, 200, 1) <= (hasPerk('Intimidating') ? 5 : 10)) {
    type = MORTAL_BY_RACE[clsRace()];
  }
  if (RUN_SPECIAL_ROSTER.length < 120) {
    RUN_SPECIAL_ROSTER.push(type);
  }
  return type;
}

export function makeSkull(boss, special, typeId, elementsFrom) {

  const effType = boss ? 1 : special ? (typeId != null ? typeId : randSpecialType()) : 0;
  boss = effType === 1;
  special = effType > 1;
  // Оригинал (Tile::GenerateStats @0x63098, Classic + Normal):
  //   level = trunc(totalXP/100);  q = trunc(t · max(1, 1+(t−500)/700));
  //   level > 40 → q = trunc(q·(1+(level−40)/60))
  // Обычные черепы — 1⚔️·0🛡·4❤️ у старта, рост ~q/65…/55 атк, q/50…/40 броня, q/20…/15 HP.
  const turn = S.turn;
  const difficulty = S.mode === 'pretzel' ? 1 : (S.difficulty || 0);
  const totalXp = (S.hero && S.hero.xpLevelCum) || 0;
  const level = Math.floor((S.mode === 'sprint' ? Math.floor(totalXp / 4) : totalXp) / 100);
  let q = turn;
  if (difficulty !== 0) {
    const k = difficulty === 1 ? 700 : difficulty === 2 ? 750 : 500;
    q = Math.floor(turn * Math.max(1, 1 + (turn - 500) / k));
  }
  if (difficulty !== 0 && level > 40) q = Math.floor(q * (1 + (level - 40) / 60));
  let a, d, h;
  if (difficulty === 0) {
    a = Math.max(1, randInt(Math.floor(q / 80), Math.floor(q / 70)));
    d = Math.max(0, randInt(Math.floor(q / 70), Math.floor(q / 55)));
    h = Math.max(3, randInt(Math.floor(q / 25), Math.floor(q / 20)));
  } else if (difficulty === 2) {
    a = Math.max(1, randInt(Math.floor(q / 50), Math.floor(q / 40)));
    d = Math.max(0, randInt(Math.floor(q / 40), Math.floor(q / 37)));
    h = Math.max(4, randInt(Math.floor(q / 17), Math.floor(q / 12)));
  } else if (difficulty === 3) {
    a = Math.max(1, randInt(Math.floor(q / 40), Math.floor(q / 35)));
    d = Math.max(0, randInt(Math.floor(q / 30), Math.floor(q / 35)));
    h = Math.max(4, randInt(Math.floor(q / 15), Math.floor(q / 10)));
  } else {
    a = Math.max(1, randInt(Math.floor(q / 65), Math.floor(q / 55)));
    d = Math.max(0, randInt(Math.floor(q / 50), Math.floor(q / 40)));
    h = Math.max(4, randInt(Math.floor(q / 20), Math.floor(q / 15)));
  }
  // GenerateStats always consumes the interval draw, even for an ordinary
  // skull. q=0 native float-to-int bounds are unresolved: consume its draw,
  // but do not invent a finite promotion interval for that fixture.
  let promotionInterval = null;
  if (q > 0) {
    const root = Math.fround(Math.sqrt(q));
    promotionInterval = randInt(Math.floor(Math.fround((difficulty >= 2 ? 150 : 200) / root)),
      Math.floor(Math.fround(300 / root)), 1) + (difficulty === 0 ? 5 : 0);
    if (hasFlaw('Zealous')) promotionInterval = Math.max(1, promotionInterval - 1);
  } else {
    random(1);
  }
  // Sprint overrides the three base stats after the normal rolls.
  if (S.mode === 'sprint') {
    a = Math.max(1, randInt(Math.floor(q / 20), Math.floor(q / 12)));
    d = Math.max(0, randInt(Math.floor(q / 10), Math.floor(q / 6)));
    h = Math.max(4, randInt(Math.floor(q / 8), Math.floor(q / 4)));
  }
  let atk = a, def = d, hp = h;
  if (boss || special) {
    const mod = boss ? BOSS_STATS : (ENEMY_STAT_OVERRIDES[effType] || { atk: 2, def: 2, hp: 4 });
    // GenerateStats clamps BASE defence before applying special multipliers;
    // Doppelganger then replaces it with the hero's current armour (even 0).
    atk = Math.floor(a * mod.atk);
    def = effType === 17 ? Math.max(0, S.hero.armor) : Math.max(1, d) * mod.def;
    hp = Math.floor(h * mod.hp);
  }
  // Halfling's mortal enemy (Invisible): while it is alive, every other
  // generated monster gets double armour.
  if (clsRace() === 'Halfling' && S && S.board && effType !== 5
      && S.board.some(c => c && c.type === 'skull' && c.skull && c.skull.type === 5 && c.skull.hp > 0)) {
    def *= 2;
  }
  // Оригинал (Tile::GenerateStats): Sneaky (flaw=3) даёт +1 HP только обычным черепам
  const flawBonusHp = (!boss && !special && hasFlaw('Sneaky')) ? 1 : 0;
  // Оригинал: Noisy (flaw=9) → спец/босс +5% HP
  const noisy = (boss || special) && hasFlaw('Noisy') ? 1.05 : 1;
  hp = Math.floor(Math.fround(Math.fround(hp) * Math.fround(noisy))) + flawBonusHp;
  // Спец/босс: минимальные значения
  if (boss) atk = Math.max(1, atk);
  if (special && effType !== 3 && effType !== 30) atk = Math.max(1, atk); // Golden (3): A=0; Meat Shield (30): trunc(A/2)
  // Orc's mortal enemy (Corrosive): its appearance drops the hero's armour to 0.
  if (special && effType === 12 && clsRace() === 'Orc' && S && S.hero) {
    floatOn(-S.hero.armor, 'armor', '#hud-armor', tx('брони', 'floatArmor'));
    S.hero.armor = 0;
    log(tx('☣️ Едкий появился: броня героя обнулена!', 'corrosiveSpawnLog'));
  }
  if (S.oneHealthSkulls > 0) hp = 1;
  return withSkullElement({
    boss: !!boss,
    special: !!special,
    type: effType,
    countdown: special && COUNTDOWN_TYPES.has(effType) ? 5 : 0,
    uid: inc_SKULL_UID(),
    art: boss ? BOSS_KEY
      : (special ? SPECIAL_SKULL_KEYS[randInt(0, SPECIAL_SKULL_KEYS.length - 1, 0)] : REGULAR_SKULL_KEY),
    atk: atk,
    def: def,
    hp: hp,
    maxHp: hp,
    promotionInterval,
    enteredTurn: (S && S.turn != null) ? S.turn : 0,
    poison: [0, 0, 0],
  }, elementsFrom);
}

// Compact the board bottom-up (skulls pack with tiles) and refill empty
// cells with fresh tiles — keeps the board full and empty cells out of the
// middle of the grid after enemy-phase kills (burn / spikes / cripple).
export function compactBoardAndRefill() {
  const emptySlots = [];
  for (let c = 0; c < COLS; c++) {
    const columnItems = [];
    for (let r = ROWS - 1; r >= 0; r--) {
      const cell = S.board[r * COLS + c];
      if (cell && cell.type !== 'empty') columnItems.push(cell);
    }
    let writeRow = ROWS - 1;
    for (const cell of columnItems) {
      S.board[writeRow * COLS + c] = cell;
      writeRow--;
    }
    for (let r = writeRow; r >= 0; r--) emptySlots.push({ col: c, row: r });
  }
  emptySlots.forEach(slot => {
    S.board[slot.row * COLS + slot.col] = createNewTile();
  });
  if (RESOURCE_BATCH) RESOURCE_BATCH.source0 = S.board[0];
}

// guarantee at least one legal chain exists (classic dead-board rule)
export function ensureChainable() {
  // Ситуация «ходов нет» — снимаем заморозку, иначе замороженные клетки
  // останутся недоступными и перемешивание не поможет.
  for (let j = 0; j < CELL_COUNT; j++) {
    const cell = S.board[j];
    if (!cell) continue;
    if (cell.frozen) cell.frozen = false;
    if (cell.type === 'skull' && cell.skull) cell.skull.frozenTurn = 0;
  }
  for (let tries = 0; tries < 30; tries++) {
    if (hasLegalChain(S.board)) return;
    for (let j = 0; j < CELL_COUNT; j++) {
      const cell = S.board[j];
      if (!cell || cell.type === 'skull' || cell.type === 'trophy' || cell.type === 'ornament') continue;
      S.board[j] = withWeaponElement({ type: randomTileType() }, cell);
    }
  }
}

// Three effective nodes can require up to five physical nodes when arrows
// skip resource cells. Test actual path rules, not a type component (Chain
// wildcards, phylacteries and frozen skulls are not a symmetric type graph).
export function hasLegalChain(board) {
  function extend(path, effective) {
    if (effective >= 3) return true;
    if (path.length >= 5) return false;
    const last = path[path.length - 1];
    for (let slot = 0; slot < CELL_COUNT; slot++) {
      if (path.includes(slot) || !isAdjacent(last, slot) || !canChainSelect(slot, path, board)) continue;
      const ignored = board[last].type === 'arrow' && !['sword', 'arrow', 'skull'].includes(board[slot].type);
      if (extend([...path, slot], effective + (ignored ? 0 : 1))) return true;
    }
    return false;
  }
  return board.some((cell, slot) => canChainSelect(slot, [], board) && extend([slot], 1));
}

export function setupBoard() {
  let cells = null;
  for (let tries = 0; tries < 30; tries++) {
    cells = new Array(CELL_COUNT).fill(null).map(() => createTile());
    // Original new-game board contains no skulls: enemies enter later with
    // refills and are promoted by the 50-turn counter.
    // compact each column to the bottom
    for (let c = 0; c < COLS; c++) {
      const columnItems = [];
      for (let r = ROWS - 1; r >= 0; r--) {
        const cell = cells[r * COLS + c];
        if (cell && cell.type !== 'empty') columnItems.push(cell);
      }
      let writeRow = ROWS - 1;
      for (const cell of columnItems) {
        cells[writeRow * COLS + c] = cell;
        writeRow--;
      }
    }
    if (hasLegalChain(cells)) break;
  }
  S.board = cells;
}

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(0, i, 5);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// gradual deterministic ramp: 2 at turn 3, +1 every 6 turns, cap 4
export function skullSpawnCount() {
  const t = S.turn;
  if (t < SPAWN_EVERY_TURNS || t % SPAWN_EVERY_TURNS !== 0 || t % BOSS_EVERY_TURNS === 0) return 0;
  return Math.min(4, 2 + Math.floor((t - SPAWN_EVERY_TURNS) / 6));
}

// «спец» череп: появляется каждые SPECIAL_EVERY_TURNS ходов (кроме бонусных ходов с боссом).
// Классика: трофей за 20..30 убитых спец-черепов (перебрасывается после каждого трофея).
export function specialSpawnCount() {
  const t = S.turn;
  if (t < 2) return 0;
  if (t % BOSS_EVERY_TURNS === 0) return 0;
  if (t % SPECIAL_EVERY_TURNS !== 0) return 0;
  return 1;
}

// ★ days of a month pack name their challenge; the cadence follows the name.
function starChallenge() {
  const challenge = S.dailyContract && S.dailyContract.starChallenge;
  return typeof challenge === 'string' ? challenge : '';
}
// A double-boss day arms exactly one twin per turn (transient, never saved).
let TWIN_ARMED_TURN = -1;

export function isTimeToPromote() {
  if (S.promotionRemaining === 0) return true;
  if (S.mode !== 'sprint' || S.promotionRemaining === 200) return false;
  const zealous = hasFlaw('Zealous');
  // Fast days bring the boss twice as often: the same sprint, less breathing.
  const fast = starChallenge() === 'fast_boss' || starChallenge() === 'fast_double_boss';
  const interval = fast ? 5 : 10;
  if ((S.turn - (zealous ? 3 : 4)) % interval !== 0) return false;
  S.promotionRemaining = 0;
  return true;
}

export function createNewTile(options) {
  const exclude = options && options.exclude;
  // Force Coin skips the type draw except during a filtered refill.
  let type = S.forceCoins > 0 && !exclude ? 'coin' : rollTileType();
  if (S.mode === 'sprint' && isTimeToPromote()) type = 'skull';
  while (type === exclude) type = rollTileType();
  if (type === 'skull') {
    const promote = isTimeToPromote();
    const specialType = promote ? randSpecialType() : 0;
    const skull = makeSkull(specialType === 1, specialType > 1, specialType);
    if (promote) {
      checkPromotionAchievement(skull);
      S.promotionRemaining = S.mode === 'sprint' ? 200 : (skull.promotionInterval ?? 0);
      S.specialsPromoted = (S.specialsPromoted || 0) + 1;
      // Double-boss days arm exactly one twin: the next refilled tile promotes
      // too, then the gate closes for this turn. One extra titan, not a swarm.
      const challenge = starChallenge();
      if (challenge === 'double_boss' || challenge === 'fast_double_boss') {
        if (TWIN_ARMED_TURN !== S.turn) { TWIN_ARMED_TURN = S.turn; S.promotionRemaining = 0; }
      }
    }
    if (S.oneHealthSkulls > 0 && skull.type > 0) queueAchievement(62);
    return noteChainRefill({ type: 'skull', skull });
  }
  return noteChainRefill(decorateTile(type));
}

// Gravity: each column compacts its non-empty cells to the bottom (skulls
// fall with the rest). New tiles fill the top. Skull spawns enter from the
// top of random columns (like new tiles) and cannot attack this turn
// (enteredTurn tag).
export function placeNewTiles(options) {
  const skullCount = Math.max(0, (options && options.skullCount) || 0);
  const bossSpawn = !!(options && options.boss);
  const specialCount = Math.max(0, (options && options.specialCount) || 0);
  const skullUnits = skullCount + (bossSpawn ? 1 : 0) + specialCount;

  // 1. compact each column bottom-up
  const emptySlots = [];
  for (let c = 0; c < COLS; c++) {
    const columnItems = [];
    for (let r = ROWS - 1; r >= 0; r--) {
      const cell = S.board[r * COLS + c];
      if (cell && cell.type !== 'empty') columnItems.push(cell);
    }
    let writeRow = ROWS - 1;
    for (const cell of columnItems) {
      S.board[writeRow * COLS + c] = cell;
      writeRow--;
    }
    for (let r = writeRow; r >= 0; r--) emptySlots.push({ col: c, row: r });
  }

  // 2. assign skulls to top slots of random columns (1 skull per column)
  let placed = 0, bossPlaced = false;
  if (skullUnits > 0 && emptySlots.length > 0) {
    const slotsByCol = new Map();
    for (const slot of emptySlots) {
      if (!slotsByCol.has(slot.col)) slotsByCol.set(slot.col, []);
      slotsByCol.get(slot.col).push(slot);
    }
    const cols = shuffle([...slotsByCol.keys()]);
    for (let i = 0; i < skullUnits && i < cols.length; i++) {
      const col = cols[i];
      const slot = slotsByCol.get(col)[0]; // topmost empty slot
      const isBoss = bossSpawn && i === 0;
      const isSpecial = !isBoss && specialCount > 0 && (bossSpawn ? i >= skullCount + 1 : i >= skullCount);
      const skull = makeSkull(isBoss, isSpecial);
      if (isSpecial) skull.special = true;
      skull.maxHp = skull.hp;
      skull.enteredTurn = S.turn;
      S.board[slot.row * COLS + slot.col] = { type: 'skull', skull };
      emptySlots.splice(emptySlots.indexOf(slot), 1);
      placed++;
      if (isBoss) { bossPlaced = true; audioBoss(); queueCombatHaptic('bossSpawn'); }
      else if (isSpecial) { queueCombatHaptic('specialSpawn'); }
    }
  }

  // 3. remaining empty slots: new tiles
  for (const slot of emptySlots) {
    S.board[slot.row * COLS + slot.col] = createNewTile();
  }

  if (RESOURCE_BATCH) RESOURCE_BATCH.source0 = S.board[0];
  return { placed, bossPlaced };
}

// --- chain rules ----------------------------------------------------------
// Стрелы (Ranger): особые меч-клетки — идут в одну цепочку с мечами.
// «Стрелять на 1 клетку» — стреляющие на 1 клетку: череп может быть добавлен
// в цепочку, если он в 1 клетке от стрелы (1 ячейка зазором).
export function chainTypeForCell(cell) {
  if (!cell) return null;
  if (isPhylacteryCell(cell)) return 'coin';
  if (cell.type === 'skull' || cell.type === 'arrow') return 'sword';
  // Chain tiles (Shock+Awe / Haste) are wildcards and never define a type.
  if (cell.type === 'chain') return S.chainType || 'sword';
  return cell.type;
}
export function chainAllows(cellType, chainType) {
  if (cellType === 'chain' || chainType === 'chain') return true;
  if (chainType === 'sword') return cellType === 'sword' || cellType === 'arrow' || cellType === 'skull' || cellType === 'chain';
  return cellType === chainType || cellType === 'chain';
}

export function cellTypeAt(i) {
  return S.board[i].type;
}

// стрелка: череп в 1 клетке от стрелы (Chebyshev-расстояние 2 = 1 ячейка зазора)
export function isAdjacentArrow(i, j) {
  const r1 = Math.floor(i / COLS), c1 = i % COLS;
  const r2 = Math.floor(j / COLS), c2 = j % COLS;
  return Math.max(Math.abs(r1 - r2), Math.abs(c1 - c2)) === 2;
}

export function isPhylacteryCell(cell) {
  return !!cell && cell.type === 'skull' && !!cell.skull.phylactery;
}

export function canChainSelect(slot, path, board = S.board) {
  const cell = board[slot];
  if (!cell || cell.matched || cell.type === 'empty' || (cell.frozen && cell.type !== 'skull')) return false;
  if (!path.length || cell.type === 'chain') return true;
  if (cell.type === 'trophy' || cell.type === 'ornament') return false;
  const last = board[path[path.length - 1]];
  if (last.type === 'arrow' || last.type === 'chain') return true;
  if (last.type === 'trophy' || last.type === 'ornament') return false;
  const before = board[path[path.length - 2]];
  if (before && before.type === 'arrow') return !isPhylacteryCell(cell) && ['sword', 'arrow', 'skull'].includes(cell.type);
  if (isPhylacteryCell(cell)) return last.type === 'coin' || isPhylacteryCell(last);
  if (isPhylacteryCell(last)) return cell.type === 'coin';
  const combat = type => ['sword', 'arrow', 'skull'].includes(type);
  return cell.type === last.type || (combat(cell.type) && combat(last.type));
}

export function effectiveChain(path) {
  return path.filter((slot, index) => index === 0 || S.board[path[index - 1]].type !== 'arrow'
    || ['sword', 'arrow', 'skull'].includes(S.board[slot].type));
}

export function tryExtendChain(cellIdx, opts = null) {
  // Пока пользователь в хосте (Telegram-пауза), ввод не наш: иначе первое
  // же нажатие после возврата «доклеивалось» к цепочке, начатой до паузы.
  if (!audioHostActive) return;
  if (!S || UPDATES_OPEN || HISTORY_OPEN || RETUNE_DRAFT || SAVE_CONFLICT || S.resolving || S.over || S.pendingModal || cellIdx < 0 || cellIdx >= CELL_COUNT) return;
  const chain = S.selected;
  const repeated = chain.indexOf(cellIdx);
  if (repeated >= 0) {
    if (repeated === chain.length - 1) return;
    chain.splice(repeated + 1);
    onChainChanged(!!opts?.dragging);
    return;
  }
  if (!canChainSelect(cellIdx, chain) || (chain.length && !isAdjacent(chain[chain.length - 1], cellIdx))) return;
  const firstSelection = chain.length === 0;
  chain.push(cellIdx);
  if (S.board[cellIdx].type === 'skull') queueCombatHaptic('selection');
  S.chainType = chainTypeForCell(S.board[chain[0]]);
  if (firstSelection && S.board[cellIdx].type === 'sword') audioSwordSelect();
  else if (firstSelection && S.board[cellIdx].type === 'coin') audioCoinSelect();
  else if (firstSelection && S.board[cellIdx].type === 'potion') audioPotionSelect();
  else if (firstSelection && S.board[cellIdx].type === 'shield') audioShieldSelect();
  onChainChanged(!!opts?.dragging);
}

export function clearChain() {
  S.selected = [];
  S.chainType = null;
  onChainChanged(false);
}

export function onChainChanged(skipSave = false) {
  updateScrollLeechPreview();
  if (!skipSave) queueRunSave();
  const preview = chainPreview();
  renderSelection(preview);
  renderChainLine();
  renderChainTip(preview);
}

// --- board rendering ------------------------------------------------------
// A drag visits an unchanged grid, but its selection classes and SVG line are
// updated on every tile. Read the exact socket geometry once before those writes
// so a longer chain does not force layout for every previously selected tile.
let CHAIN_GESTURE_GEOMETRY = null;
export function cacheChainGestureGeometry(boardRect) {
  const board = el('board');
  if (!board || !boardRect?.width || !boardRect?.height) { CHAIN_GESTURE_GEOMETRY = null; return; }
  const line = [], canvas = [];
  for (let i = 0; i < CELL_COUNT; i++) {
    const node = cellNode(i);
    if (!node) { line.push({ x: 0, y: 0 }); canvas.push({ x: 0, y: 0 }); continue; }
    const rect = node.getBoundingClientRect();
    const center = { x: rect.left - boardRect.left + rect.width / 2, y: rect.top - boardRect.top + rect.height / 2 };
    canvas.push(center);
    const width = node.offsetWidth, height = node.offsetHeight;
    line.push(width > 0 && height > 0 && node.offsetParent === board
      ? { x: node.offsetLeft + width / 2, y: node.offsetTop + height / 2 }
      : center);
  }
  CHAIN_GESTURE_GEOMETRY = {
    board, line, canvas,
    boardRect: { left: boardRect.left, top: boardRect.top, width: boardRect.width, height: boardRect.height },
  };
}
export function clearChainGestureGeometry() { CHAIN_GESTURE_GEOMETRY = null; }
export function hasChainGestureGeometry() { return CHAIN_GESTURE_GEOMETRY?.board === el('board'); }
export function cellCenter(idx, boardRect = null) {
  const cell = cellNode(idx);
  if (!cell) return { x: 0, y: 0 };
  const bRect = boardRect || qs('#board').getBoundingClientRect();
  const rect = cell.getBoundingClientRect();
  return { x: rect.left - bRect.left + rect.width / 2, y: rect.top - bRect.top + rect.height / 2 };
}

export function tileSymbol(cell, cellIdx = 0) {
  if (!cell || cell.type === 'empty') return '';
  if (cell.type === 'skull' && cell.skull?.phylactery) return `<img class="phylactery-art" src="${PHYLACTERY_IMAGE}" alt="" decoding="async">`;
  const start = '<svg viewBox="0 0 48 48" class="ic" aria-hidden="true">', end = '</svg>';
  if (cell.type === 'sword') return '<span class="weapon-art">' + raidWeaponTexture('ic') + raidWeaponTexture('weapon-glint') + '<span class="weapon-tip-sparkle" aria-hidden="true"></span></span>';
  // An arrow is painted art like a sword, not a flat polygon: the same
  // painted-metal sprite gets this tile's silhouette plus the sword's glint.
  if (cell.type === 'arrow') return '<span class="weapon-art arrow-art">' + raidArrowTexture('ic') + raidArrowTexture('weapon-glint') + '</span>';
  if (cell.type === 'shield') return raidShieldTexture('shield-texture');
  if (cell.type === 'coin') return '<span class="ic coin-3d coin-sway" aria-hidden="true">'
    + '<i class="coin-edge"></i>'
    + '<span class="coin-face coin-obverse"><svg viewBox="0 0 48 48"><path d="m24 7 12 17-12 17L12 24Z" fill="#9b6213" stroke="#ffedaa" stroke-width="1.6"/><path d="m24 13 7 11-7 11-7-11Z" fill="#edbb4c"/><path d="m24 17 4 7-4 7-4-7Z" fill="#ffdf83"/><path d="M8 20 5 24l3 4m32-8 3 4-3 4" fill="none" stroke="#8e5710" stroke-width="1.5"/></svg></span></span>';
  if (cell.type === 'potion') {
    const kind = cell.acid ? 'acid' : cell.mana ? 'mana' : cell.explosive ? 'explosive' : 'health';
    const sparkleColor = { health: '#fff2f6', acid: '#f4ffb8', mana: '#e8f8ff', explosive: '#fff0c8' }[kind];
    const delay = (((Number(cellIdx) || 0) * 7) % 19) / 10;
    if (kind === 'explosive') {
      return start
        + `<g class="potion-vessel" data-potion="explosive" style="--potion-delay:-${delay.toFixed(1)}s">`
        + `<image class="potion-art" href="miniapp_preview/assets/raid_potion_explosive.webp" x="0" y="0" width="48" height="48" preserveAspectRatio="xMidYMid meet"/>`
        + `<circle class="explosive-core-glow" cx="24" cy="31" r="6.2" fill="#ffb84d"/>`
        + `<path class="potion-glass-sheen" d="M16.2 26.2q-1.8 4.4 0.5 8.8" fill="none" stroke="${sparkleColor}" stroke-width="1.15" stroke-linecap="round"/>`
        + `<path class="potion-sparkle" d="M33.2 1.6 34 4.3 36.7 5.1 34 5.9 33.2 8.6 32.4 5.9 29.7 5.1 32.4 4.3Z" fill="${sparkleColor}"/>`
        + `<circle class="explosive-ember" cx="33.5" cy="4.6" r="1.25" fill="#ffd97d"/>`
        + `<circle class="explosive-ember explosive-ember-delay" cx="32.4" cy="5.2" r="0.95" fill="#ff9238"/>`
        + `</g>`
        + end;
    }
    const mark = kind === 'mana'
      ? '<path class="potion-mark" d="m24 25 4 6-4 7-4-7Z" fill="#f4fbff" stroke="#bfe8ff" stroke-width=".8"/>'
      : kind === 'acid'
        ? '<circle class="potion-mark potion-bubble" cx="20.5" cy="31.5" r="1.5"/><circle class="potion-mark potion-bubble potion-bubble-delay" cx="27.5" cy="34.5" r="1.1"/>'
        : '<path class="potion-mark" d="M24 28v10m-5-5h10" stroke="#fff1e5" stroke-width="2.2" stroke-linecap="round"/>';
    return start
      + `<g class="potion-vessel" data-potion="${kind}" style="--potion-delay:-${delay.toFixed(1)}s">`
      + `<image class="potion-art" href="miniapp_preview/assets/raid_potion_${kind}.webp" x="0" y="0" width="48" height="48" preserveAspectRatio="xMidYMid meet"/>`
      + `<path class="potion-glass-sheen" d="M17.5 23.5q-2.8 6.2 0 12.6" fill="none" stroke="${sparkleColor}" stroke-width="1.35" stroke-linecap="round"/>`
      + `<path class="potion-sparkle" d="M18 19.6 18.7 22.1 21.2 22.8 18.7 23.5 18 26 17.3 23.5 14.8 22.8 17.3 22.1Z" fill="${sparkleColor}"/>`
      + `<path class="potion-sparkle potion-sparkle-delay" d="M30.2 31.8 30.7 33.7 32.6 34.2 30.7 34.7 30.2 36.6 29.7 34.7 27.8 34.2 29.7 33.7Z" fill="${sparkleColor}"/>`
      + `${mark}</g>`
      + end;
  }
  if (cell.type === 'trophy') return `<img class="trophy-art" src="${TROPHY_IMAGE}" alt="" decoding="async">`;
  if (cell.type === 'ornament') {
    if (cell.fortune) return '<img class="cookie-art" src="__RAID_FORTUNE_COOKIE__" alt="" decoding="async">';
    if (cell.picnicLoot) {
      const art = hangarPicnicBoardArtUrl(cell.picnicLoot);
      const glyph = cell.picnicLoot.id?.startsWith('tale_') ? '📜' : '🍖';
      return art ? `<img class="ornament-art spring-loot-art" src="${art}" alt="" decoding="async">`
        : `<span class="hp-loot" aria-hidden="true">${glyph}</span>`;
    }
    if (cell.springLoot) {
      const art = springBoardArtUrl(cell.springLoot);
      return art ? `<img class="ornament-art spring-loot-art" src="${art}" alt="" decoding="async">`
        : '<span class="spring-loot-expired" aria-hidden="true">🌱</span>';
    }
    if (cell.valentineLoot) {
      const art = valentineBoardArtUrl(cell.valentineLoot);
      return art ? `<img class="ornament-art valentine-loot-art" src="${art}" alt="" decoding="async">`
        : '<span class="valentine-loot-expired" aria-hidden="true">♡</span>';
    }
    const art = cell.festiveGear ? festiveGearArtUrl(cell.festiveGear.kind) : ornamentArtUrl(cell.ornamentId);
    if (!art) return '<span class="tree-loot-expired" aria-hidden="true">🎄</span>';
    return `<img class="ornament-art${cell.festiveGear ? ' festive-gear-art' : ''}" src="${art}" alt="" decoding="async">`;
  }
  if (cell.type === 'chain') return start + '<path d="m21 9-9 9a9 9 0 0 0 13 13l4-4m-10-6-4 4a9 9 0 0 0 13 13l9-9a9 9 0 0 0-13-13Z" stroke="#a6dce0" stroke-width="5" fill="none"/><path d="m17 30 14-14" stroke="#e9d597" stroke-width="3"/>' + end;
  return start + '<circle cx="24" cy="24" r="17" fill="#607c73"/><path d="m14 19 7 2-3 7-6-2m22-7-7 2 3 7 6-2M20 34h8" stroke="#142826" stroke-width="3" fill="none"/>' + end;
}

// Alchemy reference: discovery.css/js on arena/771875a3-expertbot
// (37a857da), consolidated in PR87. Six resource/enemy materials plus the
// weapon selection haze display assignments; legacy v1 palettes stay cosmetic.
export const ORB_ELEMENT_ORDER = ['fire', 'air', 'earth', 'water'];
export const PHYLACTERY_IMAGE = 'assets/lich_phylactery.webp';
export const TROPHY_IMAGE = 'assets/raid_trophy.webp';
export const ORB_ELEMENT_LOOKS = [
  { state: 'fire', rgb: '249 111 65', light: '#ffd9a4', mid: '#a4492c', dark: '#361b22' },
  { state: 'gas', rgb: '177 222 241', light: '#e8faff', mid: '#537c91', dark: '#172b42' },
  { state: 'sand', rgb: '171 197 111', light: '#e2e9ad', mid: '#63733b', dark: '#1c3028' },
  { state: 'liquid', rgb: '71 185 232', light: '#b2eeff', mid: '#266c99', dark: '#112b44' },
];
export const ORB_ICE = '<svg viewBox="0 0 100 100" fill="none" aria-hidden="true"><path d="m11 31 16-20 24 5L69 9l20 23-5 22 7 17-24 19-18-7-22 7-16-22 8-19Z" fill="#c5f5ff" fill-opacity=".16" stroke="#dcfbff" stroke-opacity=".8" stroke-width="1.4"/><path d="m27 11 9 24-17 14m32-33-5 22 20 5L89 32M11 68l25-9 13 24m18 7-1-24 18-12M36 35l10 3-10 21 16-7 14 14m-20-28 6 14 14-9" stroke="#ebfcff" stroke-opacity=".7" stroke-width="1.1"/><path d="M52 29v36M36 38l32 18M36 56l32-18m-22-2 6 5 6-5m-12 22 6-5 6 5" stroke="#f1feff" stroke-width="1.7" stroke-linecap="round"/></svg>';
export const ORB_FIRE = '<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M8 82c7-12 4-22 14-34-1 14 7 15 10 4 2-9 0-17 10-30 0 15 7 20 11 27 4-13 2-25 13-39 1 18 13 23 13 40 7-7 8-13 13-17-2 19 7 32 1 47-6 15-21 21-45 21S13 96 8 82Z" fill="#ff622b" fill-opacity=".72"/><path d="M24 84c8-11 1-17 11-29-1 12 7 14 12 3 4 11 11 12 13-2 11 13 6 21 17 30-5 9-16 13-28 13S31 93 24 84Z" fill="#ffd35e" fill-opacity=".78"/><path d="M43 87c1-10 5-15 10-22 3 9 10 13 9 22-2 7-6 10-10 10s-8-3-9-10Z" fill="#fff1a6" fill-opacity=".85"/></svg>';

export let ORB_ELEMENTS = new WeakMap();
export let ORB_VIEWS = new Map(); // resource object / enemy UID -> one movable DOM orb
export let ORB_VIEW_UID = 0, POTION_CLIP_UID = 0;
export let CELL_NODES = [];
export const ORB_ANIMATIONS = new Map();
// Ignition is decoration only. Invalidate queued frames whenever visual work
// is reset so an old pulse cannot reappear after a resize, mute or new run.
let FIRE_PULSE_GENERATION = 0;
function installFirePulseCleanup(board) {
  if (board._firePulseCleanup) return;
  board._firePulseCleanup = true;
  board.addEventListener('animationend', event => {
    if (event.animationName === 'orb-ignite-pop' && event.target?.classList?.contains('orb-fire')) {
      event.target.classList.remove('ignite-pop');
    }
  });
}
function firePulseIsLive(pulse, generation) {
  const { view, overlay, version } = pulse;
  return generation === FIRE_PULSE_GENERATION && !orbReducedMotion()
    && view.burned && view.firePulseVersion === version && view.node.classList.contains('burned')
    && overlay?.isConnected && overlay.parentElement === view.node
    && view.node.parentElement?.classList.contains('cell');
}
function queueFirePulses(pulses) {
  if (!pulses.length || orbReducedMotion()) return;
  const generation = FIRE_PULSE_GENERATION;
  // Batch every ignition in this render into two frames, rather than one
  // callback per neighbour. Both frames recheck the current orb/status: a
  // burn can be extinguished or its orb removed before the browser paints.
  requestAnimationFrame(() => {
    const pending = pulses.filter(pulse => firePulseIsLive(pulse, generation));
    for (const { overlay } of pending) overlay.classList.remove('ignite-pop');
    if (!pending.length) return;
    requestAnimationFrame(() => {
      for (const pulse of pending) if (firePulseIsLive(pulse, generation)) pulse.overlay.classList.add('ignite-pop');
    });
  });
}
export function cellNode(idx) {
  const cached = CELL_NODES[idx];
  if (cached && cached.isConnected) return cached;
  const found = qs(`.cell[data-idx="${idx}"]`);
  if (found) CELL_NODES[idx] = found;
  return found;
}

export function orbElementIndex(cell, idx) {
  if (ELEMENTAL_COMBAT && (cell?.type === 'skull' || ['sword', 'arrow'].includes(cell?.type))) {
    const element = ORB_ELEMENT_ORDER.indexOf(cell.type === 'skull' ? cell.skull.element : cell.element);
    // Only mirror gameplay into the presentation cache (also read by SFX).
    // Rendering/saving cannot assign or reroll a gameplay element.
    ORB_ELEMENTS.set(cell, Math.max(0, element));
    return Math.max(0, element);
  }
  if (cell?.type === 'skull') return ORB_ELEMENT_ORDER.indexOf(RUN_REGION || RAID_REGION);
  if (!cell || !['sword', 'arrow'].includes(cell.type)) return 0;
  if (!ORB_ELEMENTS.has(cell)) {
    // Stable cosmetic hash, not any of the six gameplay streams. Cache by
    // object, not slot: gravity cannot recolour a sword. The optional save
    // array preserves that palette through explicit Continue, even mid-drop.
    let word = (S.seed ^ Math.imul(S.turn + 1, 0x9e3779b1) ^ Math.imul(idx + 1, 0x85ebca6b)) >>> 0;
    word = Math.imul(word ^ word >>> 16, 0x45d9f3b);
    ORB_ELEMENTS.set(cell, (word ^ word >>> 16) & 3);
  }
  return ORB_ELEMENTS.get(cell);
}
export function orbIdentity(cell) { return cell.type === 'skull' ? 'skull:' + cell.skull.uid : cell; }
export function orbReducedMotion() { return !VISUAL_PREFERENCES.animations || systemReducedMotion(); }
// Looping decorative work (coin sway, potion bubbles, fog, HUD glitter) is
// what burns the battery while the player is just looking at the board.
// Calm mode switches the whole decorative layer off through the same CSS
// gate the OS "reduce motion" setting uses, without touching a single
// gameplay timer. It is a separate switch from "Анимации": that one also
// drops tile movement, which the player needs to read the board.
let CALM_EFFECTS_ON = false;
function calmModeOn() { return CALM_EFFECTS_ON; }
export function decorativeMotionReduced() { return calmModeOn() || orbReducedMotion(); }
export function isCalmEffectsActive() { return calmModeOn(); }
// The calm switch pulls the existing lite profile in and pushes the CSS gate
// that stops decorative loops. `undefined` means "restore what the hardware
// rule wanted", never "force off": a weak GPU keeps its protective profile.
function applyCalmProfile(on) {
  CALM_EFFECTS_ON = !!on;
  document.documentElement?.setAttribute('data-raid-calm', CALM_EFFECTS_ON ? 'on' : 'off');
  // The CSS keyframes gate lives on the same attribute the JS reads, so the
  // stylesheet needs no second selector to stay in sync with this switch.
  document.documentElement?.setAttribute('data-raid-decor',
    decorativeMotionReduced() ? 'off' : 'on');
  setLitePerfProfile(CALM_EFFECTS_ON || HARDWARE_LOW_END || hasCachedLitePerf() || undefined);
  setAutoBattleLowEnd(RAID_LOW_END);
}
registerCalmEffectHooks({ setLiteProfile: applyCalmProfile });
// Device-wide store for the frame-rate cap (see perf_settings.js): raw
// localStorage without the profile prefix, with the profile store kept as
// the read-once migration source for choices saved before the move.
registerPerfStorage({
  getItem: key => { try { return localStorage.getItem(key); } catch (ignored) { return null; } },
  setItem: (key, value) => { try { localStorage.setItem(key, value); } catch (ignored) {} },
  key: key => key,
}, profileStorage);
let ORB_GUARD_TIMER = 0;
function scheduleOrbGuard(waitMs) {
  if (typeof setTimeout !== 'function') return;
  if (ORB_GUARD_TIMER) { clearTimeout(ORB_GUARD_TIMER); ORB_GUARD_TIMER = 0; }
  ORB_GUARD_TIMER = setTimeout(() => {
    ORB_GUARD_TIMER = 0;
    sweepStaleOrbAnimations();
  }, Math.max(1650, Math.round(waitMs)));
}
// Reliable requestAnimationFrame orb animator for Android APK / budget WebViews
// (e.g. Honor MagicOS / Adreno 610) where Chromium WAAPI Element.animate() can
// silently snap/teleport tiles under ANIMATOR_DURATION_SCALE=0, slow first-frame
// layout stalls, or freshly reparented nodes.
let WAAPI_UNRELIABLE = false;
let WAAPI_FAST_FINISH_STREAK = 0;
const RAF_ORB_ENTRIES = new Set();
let RAF_ORB_ID = 0;
function isJsdomEnv() {
  const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : '';
  return /jsdom/i.test(ua);
}
export function shouldUseRafOrbAnimator() {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return false;
  if (isJsdomEnv()) return false;
  return WAAPI_UNRELIABLE || isAndroidApp() || (RAID_LOW_END && isMobileWebView());
}
export function canAnimateOrbs(node) {
  return !!node && (typeof node.animate === 'function' || shouldUseRafOrbAnimator());
}
function parseOrbTransform(str) {
  const res = { hasTx: false, tx: 0, ty: 0, hasSc: false, sc: 1, hasRot: false, rot: 0 };
  if (!str) return res;
  const tm = str.match(/translate(?:3d)?\(\s*([+-]?[\d.]+)(?:px)?\s*,\s*([+-]?[\d.]+)(?:px)?/i);
  if (tm) { res.hasTx = true; res.tx = Number(tm[1]) || 0; res.ty = Number(tm[2]) || 0; }
  const sm = str.match(/scale\(\s*([+-]?[\d.]+)/i);
  if (sm) { res.hasSc = true; res.sc = Number(sm[1]); }
  const rm = str.match(/rotate\(\s*([+-]?[\d.]+)deg/i);
  if (rm) { res.hasRot = true; res.rot = Number(rm[1]) || 0; }
  return res;
}
function parseOrbKeyframes(frames) {
  if (!Array.isArray(frames) || !frames.length) return [];
  const lastIdx = Math.max(1, frames.length - 1);
  return frames.map((f, i) => {
    const tr = parseOrbTransform(f?.transform || '');
    const hasOp = f && f.opacity !== undefined && f.opacity !== null;
    const off = typeof f?.offset === 'number' ? f.offset : i / lastIdx;
    return { offset: Math.max(0, Math.min(1, off)), ...tr, hasOp, op: hasOp ? Number(f.opacity) : 1 };
  });
}
function resolveOrbEasing(name) {
  const e = String(name || '');
  if (e.includes('.33,.07,.67,.40')) return t => 0.2 * t + 0.8 * t * t;
  if (e.includes('.22,1,.36,1')) return t => 1 - Math.pow(1 - t, 3);
  if (e.includes('ease-out')) return t => 1 - (1 - t) * (1 - t);
  return t => t;
}
function applyRafFrame(node, a, b, u) {
  const parts = [];
  if (a.hasTx || b.hasTx) {
    const x = a.tx + (b.tx - a.tx) * u;
    const y = a.ty + (b.ty - a.ty) * u;
    parts.push(`translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)`);
  }
  if (a.hasSc || b.hasSc) {
    const s = a.sc + (b.sc - a.sc) * u;
    parts.push(`scale(${s.toFixed(4)})`);
  }
  if (a.hasRot || b.hasRot) {
    const r = a.rot + (b.rot - a.rot) * u;
    parts.push(`rotate(${r.toFixed(2)}deg)`);
  }
  if (parts.length) node.style.transform = parts.join(' ');
  if (a.hasOp || b.hasOp) {
    const op = a.op + (b.op - a.op) * u;
    node.style.opacity = op.toFixed(3);
  }
}
function tickRafOrbs(now) {
  RAF_ORB_ID = 0;
  // Frame cap: a skipped frame is a skipped paint, not a skipped tick. Waiting
  // falls still get their first frame restored (a long transition ending over
  // them would otherwise show the previous animation's last frame).
  const due = perfFrameDue(now, { battleActive: battleActiveNow(), mode: undefined, track: 'orbs' });
  // Iterate the live Set directly: deleting the current entry is safe during
  // Set iteration, and avoids allocating a snapshot on every display frame.
  for (const entry of RAF_ORB_ENTRIES) {
    if (entry.done) { RAF_ORB_ENTRIES.delete(entry); continue; }
    if (!entry.node.isConnected) { entry.finish(); continue; }
    if (entry.t0 === 0) entry.t0 = now;
    const elapsed = now - entry.t0 - entry.delay;
    // The initial frame was applied synchronously. Avoid writing it again on
    // every delayed frame, but restore it if an overlapping animation changed
    // one of its properties in the meantime (the old fill behavior).
    if (elapsed < 0) {
      const style = entry.node.style;
      if ((entry.startTransform !== null && style.transform !== entry.startTransform)
        || (entry.startOpacity !== null && style.opacity !== entry.startOpacity)) {
        applyRafFrame(entry.node, entry.kf[0], entry.kf[0], 0);
      }
      continue;
    }
    if (!due) continue;
    if (elapsed >= entry.dur) {
      entry.finish();
      continue;
    }
    const p = entry.ease(elapsed / entry.dur);
    const kf = entry.kf;
    let a = kf[0], b = kf[kf.length - 1];
    for (let i = 1; i < kf.length; i++) {
      if (p <= kf[i].offset) { a = kf[i - 1]; b = kf[i]; break; }
    }
    const span = b.offset - a.offset;
    const u = span > 1e-4 ? (p - a.offset) / span : 1;
    applyRafFrame(entry.node, a, b, Math.max(0, Math.min(1, u)));
  }
  if (RAF_ORB_ENTRIES.size) {
    RAF_ORB_ID = window.requestAnimationFrame(tickRafOrbs);
  }
}
function animateOrbRaf(node, frames, options, cleanup) {
  const kf = parseOrbKeyframes(frames);
  if (!kf.length) { cleanup?.(); return null; }
  const delayMs = Math.max(0, Number(options?.delay) || 0);
  const durMs = Math.max(1, Number(options?.duration) || 1);
  const maxMs = delayMs + durMs;
  // Apply the starting frame synchronously so the tile never flashes at its destination.
  applyRafFrame(node, kf[0], kf[0], 0);
  const first = kf[0];
  const entry = {
    node, kf, delay: delayMs, dur: durMs,
    startTransform: first.hasTx || first.hasSc || first.hasRot ? node.style.transform : null,
    startOpacity: first.hasOp ? node.style.opacity : null,
    ease: resolveOrbEasing(options?.easing),
    t0: 0, done: false, finish: null,
  };
  const handle = {
    playState: 'running',
    onfinish: null,
    oncancel: null,
    cancel() { finish(true); },
    finish() { finish(false); },
  };
  const finish = (cancelled = false) => {
    if (entry.done) return;
    entry.done = true;
    handle.playState = cancelled ? 'idle' : 'finished';
    RAF_ORB_ENTRIES.delete(entry);
    ORB_ANIMATIONS.delete(handle);
    node.style.transform = '';
    node.style.opacity = '';
    cleanup?.();
    handle.onfinish = handle.oncancel = null;
    if (!ORB_ANIMATIONS.size && ORB_GUARD_TIMER) { clearTimeout(ORB_GUARD_TIMER); ORB_GUARD_TIMER = 0; }
    syncBoardAnimating();
  };
  entry.finish = () => finish(false);
  finish.startedAt = nowMs();
  finish.deadline = finish.startedAt + maxMs + 480;
  ORB_ANIMATIONS.set(handle, finish);
  RAF_ORB_ENTRIES.add(entry);
  syncBoardAnimating();
  if (!RAF_ORB_ID) RAF_ORB_ID = window.requestAnimationFrame(tickRafOrbs);
  scheduleOrbGuard(maxMs + 600);
  return handle;
}
export function animateOrb(node, frames, options, cleanup) {
  if (!node || orbReducedMotion()) { cleanup?.(); return null; }
  if (shouldUseRafOrbAnimator()) return animateOrbRaf(node, frames, options, cleanup);
  if (typeof node.animate !== 'function') {
    if (!isJsdomEnv() && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      WAAPI_UNRELIABLE = true;
      return animateOrbRaf(node, frames, options, cleanup);
    }
    cleanup?.();
    return null;
  }
  let animation;
  try { animation = node.animate(frames, options); }
  catch (ignored) {
    if (!isJsdomEnv() && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      WAAPI_UNRELIABLE = true;
      return animateOrbRaf(node, frames, options, cleanup);
    }
    cleanup?.();
    return null;
  }
  const delayMs = Math.max(0, Number(options?.delay) || 0);
  const durMs = Math.max(0, Number(options?.duration) || 0);
  const maxMs = delayMs + durMs;
  let done = false;
  const finish = (fromOnFinish = false) => {
    if (done) return;
    done = true;
    if (fromOnFinish && !isJsdomEnv() && durMs >= 150) {
      const elapsed = nowMs() - finish.startedAt;
      if (elapsed >= 0 && elapsed < 35) {
        if (++WAAPI_FAST_FINISH_STREAK >= 2) WAAPI_UNRELIABLE = true;
      } else {
        WAAPI_FAST_FINISH_STREAK = 0;
      }
    }
    ORB_ANIMATIONS.delete(animation); cleanup?.();
    animation.onfinish = animation.oncancel = null;
    try { animation.cancel(); } catch (ignored) {} // no retained fill/opacity/transform on a surviving orb
    if (!ORB_ANIMATIONS.size && ORB_GUARD_TIMER) { clearTimeout(ORB_GUARD_TIMER); ORB_GUARD_TIMER = 0; }
    syncBoardAnimating();
  };
  finish.startedAt = nowMs();
  finish.deadline = finish.startedAt + maxMs + 240;
  ORB_ANIMATIONS.set(animation, finish);
  syncBoardAnimating();
  animation.onfinish = () => finish(true);
  animation.oncancel = () => finish(false);
  // Single coalesced safety timer in case Android WebView drops WAAPI onfinish.
  scheduleOrbGuard(maxMs + 420);
  return animation;
}
export function sweepStaleOrbAnimations() {
  const now = nowMs();
  for (const finish of [...ORB_ANIMATIONS.values()]) {
    if ((finish.deadline && now > finish.deadline) || (finish.startedAt && now - finish.startedAt > 2500)) finish();
  }
  for (const view of ORB_VIEWS.values()) {
    const m = view?.motion;
    if (!m) continue;
    if (!ORB_ANIMATIONS.has(m) || m.playState === 'finished' || m.playState === 'idle') {
      view.motion = null;
      if (view.node?.dataset) delete view.node.dataset.motion;
    }
  }
  const layer = el('board-fx');
  if (layer) {
    for (const node of [...layer.querySelectorAll('.orb-burst')]) {
      const born = Number(node.dataset.bornAt) || 0;
      if (born && now - born > 2200) node.remove();
    }
  }
}
export const BOARD_FX = {
  canvas: null, ctx: null, w: 0, h: 0, dpr: 1, raf: 0, items: [],
  trailPts: [], trailSparks: [], trailActive: false, trailStyle: 'default', trailColors: null,
  trailLastSparkX: 0, trailLastSparkY: 0, glowSprites: new Map(), clearBox: null,
};
export let LAST_BOARD_ANIM_END = 0, LAST_BURST_END = 0;
export let DEFER_MODAL_REVEAL = false, MODAL_REVEAL_AT = 0, MODAL_REVEAL_TIMER = 0, FRESH_CELL_TIMER = 0;
export function syncBoardAnimating() {
  const board = el('board');
  if (!board?.classList?.toggle) return;
  board.classList.toggle('board-animating', ORB_ANIMATIONS.size > 0 || BOARD_FX.items.length > 0);
}

export const hasCls = (node, cls) => typeof node?.classList?.contains === 'function' && node.classList.contains(cls);
export const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
export let PENDING_MODAL_OPEN_AUDIO = null;
export function revealDeferredModalNow() {
  if (MODAL_REVEAL_TIMER) { clearTimeout(MODAL_REVEAL_TIMER); MODAL_REVEAL_TIMER = 0; }
  MODAL_REVEAL_AT = 0;
  const wrap = el('modal');
  if (wrap) wrap.classList.remove('modal-deferred');
  if (PENDING_MODAL_OPEN_AUDIO) {
    const kind = PENDING_MODAL_OPEN_AUDIO;
    PENDING_MODAL_OPEN_AUDIO = null;
    playRewardModalAudio(kind);
  }
}
export function scheduleDeferredModalReveal(delayMs) {
  if (MODAL_REVEAL_TIMER) { clearTimeout(MODAL_REVEAL_TIMER); MODAL_REVEAL_TIMER = 0; }
  const wrap = el('modal');
  if (!hasCls(wrap, 'modal-deferred')) return;
  if (!delayMs || delayMs <= 0 || orbReducedMotion()) { revealDeferredModalNow(); return; }
  const runId = RUN_ID;
  MODAL_REVEAL_TIMER = setTimeout(() => {
    MODAL_REVEAL_TIMER = 0;
    if (runId === RUN_ID) revealDeferredModalNow();
  }, Math.round(delayMs));
}
export function clearFreshCells() {
  if (FRESH_CELL_TIMER) { clearTimeout(FRESH_CELL_TIMER); FRESH_CELL_TIMER = 0; }
  qs('#board')?.querySelectorAll('.cell.cell-fresh').forEach(c => c.classList.remove('cell-fresh'));
}

export function clearBoardFxCanvas() {
  BOARD_FX.items.length = 0;
  BOARD_FX.trailPts.length = 0;
  BOARD_FX.trailSparks.length = 0;
  BOARD_FX.trailActive = false;
  BOARD_FX.clearBox = null;
  if (BOARD_FX.raf) { cancelAnimationFrame(BOARD_FX.raf); BOARD_FX.raf = 0; }
  if (BOARD_FX.ctx && BOARD_FX.canvas) {
    BOARD_FX.ctx.setTransform(1, 0, 0, 1, 0, 0);
    BOARD_FX.ctx.clearRect(0, 0, BOARD_FX.canvas.width, BOARD_FX.canvas.height);
  }
  syncBoardAnimating();
}
export function ensureBoardFx() {
  const board = el('board');
  if (!board) return null;
  let layer = el('board-fx');
  if (!layer) {
    layer = document.createElement('div'); layer.id = 'board-fx';
    layer.setAttribute('aria-hidden', 'true'); board.appendChild(layer);
  }
  return layer;
}
// Automatic low-end & thermal-throttling mobile WebView optimization.
// Ignore the old session flag: the old startup probe could mark a fast phone
// lite after only four dropped frames while the app was loading.
const LITE_PERF_SESSION_KEY = 'raid:perf:lite:v2';
const LOW_END_GPU_RE = /Adreno\s*\(TM\)\s*(?:3\d\d|4\d\d|50[0-9]|51[0-2]|61[0-2])\b|Mali-(?:4\d\d|T\d\d\d|G31|G51|G52|G57|G71|G72)\b|PowerVR\s*(?:GE|GM|SGX|Rogue\s*GE)|IMG8322|SwiftShader|llvmpipe|Software/i;
function detectLowEndGpu() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : '';
  if (/jsdom/i.test(ua) || !isMobileWebView()) return false;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl', { failIfMajorPerformanceCaveat: false })
      || c.getContext('experimental-webgl');
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(
      (ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
      || gl.getParameter(gl.RENDERER)
      || ''
    );
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    if (renderer && LOW_END_GPU_RE.test(renderer)) return true;
  } catch (ignored) {}
  return false;
}
function hasCachedLitePerf() {
  if (typeof window === 'undefined') return false;
  const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : '';
  if (/jsdom/i.test(ua)) return false;
  try { return window.sessionStorage?.getItem(LITE_PERF_SESSION_KEY) === '1'; }
  catch (ignored) { return false; }
}
// Hardware and the old v2 session flag were previously indistinguishable.
// Recheck hardware even with a cached flag: only frame-time downgrades can be
// retried, while known weak hardware retains its protective profile.
const HARDWARE_LOW_END = (() => {
  if (typeof navigator === 'undefined') return false;
  const cores = Number(navigator.hardwareConcurrency);
  const mem = Number(navigator.deviceMemory);
  return (Number.isFinite(cores) && cores > 0 && cores <= 4)
    || (Number.isFinite(mem) && mem > 0 && mem <= 3)
    || detectLowEndGpu();
})();
// A frame is "slow" only if it is clearly worse than the budget we asked
// for. The old check was a hard-coded 32 ms, i.e. "worse than 60 fps":
// once the player caps the frame rate at 30, every healthy 33 ms frame
// looked like jank and the game quietly downgraded itself to lite. Keep
// the 60 fps baseline when no cap is active, otherwise allow ~1.5x the
// current budget before counting it against the device.
function battleActiveNow() { return !!(S && !S.over && !document.hidden); }
function frameBudgetForLoops() { return frameBudgetMs(PROBE_MODE); }
function slowFrameMs(budgetMs) { return Math.max(32, Math.round((budgetMs || 1000 / 60) * 1.5)); }
const LITE_RETRY_INITIAL_MS = 30000, LITE_RETRY_MAX_MS = 300000;
const LITE_RECOVERY_RESET_MS = 120000, RECOVERY_PROBE_LIMIT_MS = 20000;
let PERF_RECOVERY_READY = false, PERF_RECOVERY_TIMER = 0, PERF_RECOVERY_FRAME = 0;
let PERF_RECOVERY_PHASE = '', PERF_RECOVERY_GENERATION = 0;
let PERF_RETRY_WAIT = LITE_RETRY_INITIAL_MS, PERF_RETRY_AT = 0, PERF_LAST_RECOVERED = null;
let INITIAL_FPS_PROBED = false, INITIAL_FPS_PROBE_FRAME = 0;
export let RAID_LOW_END = false;
export let SLOW_FRAME_COUNT = 0, LAST_FX_TICK = 0;
function setLitePerfProfile(lite) {
  const changed = RAID_LOW_END !== lite;
  RAID_LOW_END = lite;
  if (typeof document !== 'undefined' && document.documentElement?.dataset) {
    if (lite) document.documentElement.dataset.raidPerf = 'lite';
    else delete document.documentElement.dataset.raidPerf;
  }
  if (!changed) return;
  // A previous effect's slow frames cannot immediately undo a recovery. Resize
  // a live canvas in BOTH directions, without ever setting its DPR to zero.
  SLOW_FRAME_COUNT = 0; LAST_FX_TICK = 0;
  if (BOARD_FX.canvas && BOARD_FX.ctx && BOARD_FX.w && BOARD_FX.h) {
    resizeBoardFxCanvas(BOARD_FX.canvas, BOARD_FX.w, BOARD_FX.h);
  }
}
function cancelLiteRecovery(restoreTrial = true) {
  if (PERF_RECOVERY_TIMER) { clearTimeout(PERF_RECOVERY_TIMER); PERF_RECOVERY_TIMER = 0; }
  if (PERF_RECOVERY_FRAME && typeof window !== 'undefined') window.cancelAnimationFrame?.(PERF_RECOVERY_FRAME);
  PERF_RECOVERY_FRAME = 0; PERF_RECOVERY_GENERATION++;
  const wasTrial = PERF_RECOVERY_PHASE === 'trial';
  PERF_RECOVERY_PHASE = '';
  // The cached lite flag stays until a full-profile trial actually succeeds.
  if (restoreTrial && wasTrial) setLitePerfProfile(true);
}
export function enableLitePerf() {
  const now = nowMs();
  const retryFailed = PERF_RECOVERY_PHASE === 'trial'
    || (PERF_LAST_RECOVERED !== null && now - PERF_LAST_RECOVERED < LITE_RECOVERY_RESET_MS);
  if (retryFailed) PERF_RETRY_WAIT = Math.min(LITE_RETRY_MAX_MS, PERF_RETRY_WAIT * 2);
  else if (!RAID_LOW_END) PERF_RETRY_WAIT = LITE_RETRY_INITIAL_MS;
  cancelLiteRecovery(false);
  setLitePerfProfile(true);
  try { window.sessionStorage?.setItem(LITE_PERF_SESSION_KEY, '1'); } catch (ignored) {}
  PERF_RETRY_AT = now + PERF_RETRY_WAIT;
  scheduleLiteRecovery();
}
if (HARDWARE_LOW_END || hasCachedLitePerf()) enableLitePerf();

function recoveryEnvironmentReady() {
  if (!PERF_RECOVERY_READY || HARDWARE_LOW_END || typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof window.requestAnimationFrame !== 'function' || document.hidden || document.visibilityState === 'hidden') return false;
  const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : '';
  return !/jsdom/i.test(ua) && !document.documentElement?.dataset?.raidIdle && !orbReducedMotion();
}
function recoveryBoardReady() {
  // Check real battle load rather than "proving" a full profile while the
  // empty field is covered by the Garage. The next input retries if necessary.
  return !!S && !!el('board') && !el('class-picker')?.classList.contains('show');
}
function scheduleLiteRecovery() {
  if (!RAID_LOW_END || PERF_RECOVERY_PHASE || PERF_RECOVERY_TIMER || !recoveryEnvironmentReady()) return;
  const wait = PERF_RETRY_AT - nowMs();
  if (wait > 0) {
    PERF_RECOVERY_TIMER = setTimeout(() => { PERF_RECOVERY_TIMER = 0; scheduleLiteRecovery(); }, Math.ceil(wait));
  } else if (recoveryBoardReady()) {
    startLiteRecoveryProbe('lite');
  }
}
function retryLiteRecovery(failed) {
  cancelLiteRecovery();
  if (failed) PERF_RETRY_WAIT = Math.min(LITE_RETRY_MAX_MS, PERF_RETRY_WAIT * 2);
  PERF_RETRY_AT = nowMs() + PERF_RETRY_WAIT;
  scheduleLiteRecovery();
}
function startLiteRecoveryProbe(phase) {
  const generation = ++PERF_RECOVERY_GENERATION;
  PERF_RECOVERY_PHASE = phase;
  if (phase === 'trial') setLitePerfProfile(false);
  let startedAt = null, last = null, samples = 0, slow = 0, measuredMs = 0, slowMs = 0, slowStreak = 0;
  const step = now => {
    if (generation !== PERF_RECOVERY_GENERATION) return;
    PERF_RECOVERY_FRAME = 0;
    if (!recoveryEnvironmentReady() || !recoveryBoardReady()) { cancelLiteRecovery(); return; }
    if (startedAt === null) startedAt = now;
    // Do not leave a trial running indefinitely if tile-drop animations occupy
    // the whole window; sample only while the ordinary board loops can run.
    if (now - startedAt >= RECOVERY_PROBE_LIMIT_MS) { retryLiteRecovery(false); return; }
    if (el('board')?.classList.contains('board-animating')) {
      last = null; slowStreak = 0;
    } else {
      if (last !== null) {
        const dt = now - last;
        // A suspend/resume or very long stall is not evidence of recovery.
        if (dt < 0 || dt >= 900) { retryLiteRecovery(false); return; }
        if (dt > 0) {
          samples++; measuredMs += dt;
          const slowLimit = slowFrameMs(frameBudgetForLoops());
          if (dt > slowLimit) { slow++; slowMs += dt; slowStreak++; }
          else slowStreak = Math.max(0, slowStreak - 1);
          // Quickly protect the device if the restored effects cause sustained
          // jank, even if no Canvas effect happens to be active at the time.
          if (phase === 'trial' && slowStreak >= 12) { retryLiteRecovery(true); return; }
          const neededMs = phase === 'lite' ? 3000 : 5000;
          if (measuredMs >= neededMs) {
            // Require both a high fraction of fast frames and little time spent
            // on slow ones: a few very long stalls cannot look "mostly fast".
            const stable = samples >= 30 && slow * 5 <= samples && slowMs * 4 <= measuredMs;
            if (!stable) { retryLiteRecovery(true); return; }
            if (phase === 'lite') {
              startLiteRecoveryProbe('trial');
            } else {
              PERF_RECOVERY_PHASE = '';
              PERF_LAST_RECOVERED = nowMs();
              INITIAL_FPS_PROBED = true;
              try { window.sessionStorage?.removeItem(LITE_PERF_SESSION_KEY); } catch (ignored) {}
            }
            return;
          }
        }
      }
      last = now;
    }
    PERF_RECOVERY_FRAME = window.requestAnimationFrame(step);
  };
  PERF_RECOVERY_FRAME = window.requestAnimationFrame(step);
}

// One-shot probe for budget mobile GPUs whose renderer strings are masked.
// Let startup settle first: a few expensive initial frames are not evidence
// that the whole device is slow. Only sustained slow frames trigger lite mode.
function cancelInitialMobileFrameRate() {
  if (!INITIAL_FPS_PROBE_FRAME || typeof window === 'undefined') return;
  window.cancelAnimationFrame?.(INITIAL_FPS_PROBE_FRAME);
  INITIAL_FPS_PROBE_FRAME = 0; INITIAL_FPS_PROBED = false;
}
function probeInitialMobileFrameRate() {
  if (INITIAL_FPS_PROBED || RAID_LOW_END || PERF_RECOVERY_PHASE || !isMobileWebView() || document.hidden || orbReducedMotion()) return;
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
  const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : '';
  if (/jsdom/i.test(ua)) return;
  INITIAL_FPS_PROBED = true;
  let startedAt = null, last = null, samples = 0, slow = 0, measuredMs = 0;
  const step = now => {
    INITIAL_FPS_PROBE_FRAME = 0;
    if (RAID_LOW_END) return;
    if (document.hidden || orbReducedMotion()) { INITIAL_FPS_PROBED = false; return; }
    if (startedAt === null) startedAt = now;
    const elapsed = now - startedAt;
    if (elapsed >= 1000 && last !== null) {
      const dt = now - last;
      if (dt > 0 && dt < 900) {
        samples++; measuredMs += dt;
        if (dt > slowFrameMs(frameBudgetForLoops())) slow++;
      }
    }
    last = now;
    // Use time and a fraction of slow frames, not just a frame count: this also
    // catches very low frame rates before the bounded probe expires.
    if (samples >= 6 && measuredMs >= 1500 && slow * 3 >= samples * 2) { enableLitePerf(); return; }
    if (samples < 60 && elapsed < 6000) INITIAL_FPS_PROBE_FRAME = window.requestAnimationFrame(step);
  };
  INITIAL_FPS_PROBE_FRAME = window.requestAnimationFrame(step);
}
// Called after applying user/system motion settings. Never sample or restore
// animations while either setting asks for reduced motion.
export function syncPerfRecoveryWithMotion() {
  if (!PERF_RECOVERY_READY) return;
  if (orbReducedMotion()) { cancelInitialMobileFrameRate(); cancelLiteRecovery(); }
  else { probeInitialMobileFrameRate(); scheduleLiteRecovery(); }
}
// Android WebView may pause timers without sending a visibilitychange. Discard
// interrupted measurements and restart the ordinary idle timer on resume.
export function resumeAndroidMotion() {
  cancelInitialMobileFrameRate();
  cancelLiteRecovery();
  if (typeof document === 'undefined' || document.hidden || document.visibilityState === 'hidden') return;
  noteUserActivity();
  probeInitialMobileFrameRate();
}
// Anti-overheating idle pause: cools down mobile GPU after 12s without input.
export let IDLE_COOL_TIMER = 0;
export function noteUserActivity() {
  if (typeof document === 'undefined' || !document.documentElement?.dataset || document.hidden || document.visibilityState === 'hidden') return;
  if (document.documentElement.dataset.raidIdle) delete document.documentElement.dataset.raidIdle;
  clearTimeout(IDLE_COOL_TIMER);
  IDLE_COOL_TIMER = setTimeout(() => {
    IDLE_COOL_TIMER = 0;
    if (typeof document !== 'undefined' && document.documentElement?.dataset && !ORB_ANIMATIONS.size && !BOARD_FX.items.length) {
      document.documentElement.dataset.raidIdle = '1';
      cancelLiteRecovery();
    }
  }, 12000);
  scheduleLiteRecovery();
}
export function initIdleCoolDown() {
  if (typeof document === 'undefined') return;
  PERF_RECOVERY_READY = true;
  if (document.hidden || document.visibilityState === 'hidden') {
    if (document.documentElement?.dataset) document.documentElement.dataset.raidIdle = '1';
  } else {
    noteUserActivity();
    probeInitialMobileFrameRate();
  }
  for (const kind of ['pointerdown', 'keydown']) {
    document.addEventListener(kind, noteUserActivity, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      clearTimeout(IDLE_COOL_TIMER); IDLE_COOL_TIMER = 0;
      cancelInitialMobileFrameRate();
      cancelLiteRecovery();
      if (document.documentElement?.dataset) document.documentElement.dataset.raidIdle = '1';
    } else {
      noteUserActivity();
      probeInitialMobileFrameRate();
    }
  });
}
export function ensureBoardFxCanvas(boardRect) {
  if (orbReducedMotion() || !boardRect?.width || !boardRect?.height) return null;
  const layer = ensureBoardFx();
  if (!layer) return null;
  let canvas = BOARD_FX.canvas;
  if (!canvas || canvas.parentNode !== layer) {
    canvas = el('board-fx-canvas') || document.createElement('canvas');
    canvas.id = 'board-fx-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    layer.appendChild(canvas);
    BOARD_FX.canvas = canvas;
    if (typeof window.CanvasRenderingContext2D === 'function' && !/jsdom/i.test(navigator.userAgent || '')) {
      try {
        BOARD_FX.ctx = isMobileWebView()
          ? (canvas.getContext('2d', { alpha: true, desynchronized: true }) || canvas.getContext('2d'))
          : canvas.getContext('2d');
      }
      catch (ignored) { BOARD_FX.ctx = null; }
    } else {
      BOARD_FX.ctx = null;
    }
  }
  if (!BOARD_FX.ctx) return null;
  resizeBoardFxCanvas(canvas, boardRect.width, boardRect.height);
  return BOARD_FX.ctx;
}
function resizeBoardFxCanvas(canvas, width, height) {
  const maxDpr = (RAID_LOW_END || isMobileWebView()) ? 1.5 : 2;
  const dpr = Math.min(window.devicePixelRatio || 1, RAID_LOW_END ? 1 : maxDpr);
  const w = Math.round(width), h = Math.round(height);
  if (BOARD_FX.w !== w || BOARD_FX.h !== h || BOARD_FX.dpr !== dpr) {
    BOARD_FX.w = w; BOARD_FX.h = h; BOARD_FX.dpr = dpr;
    BOARD_FX.clearBox = null;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
  }
}
export function parseOrbRgb(rgbStr) {
  const m = String(rgbStr || '').match(/(\d+)\D+(\d+)\D+(\d+)/);
  return m ? `${m[1]},${m[2]},${m[3]}` : '244,223,161';
}
export const CHAIN_ENERGY_PALETTES = {
  combat: [[110, 236, 255], [255, 184, 78], [255, 82, 120], [212, 130, 255]],
  sword:  [[118, 238, 255], [172, 216, 255], [255, 214, 122], [210, 146, 255]],
  coin:   [[255, 236, 116], [255, 168, 54], [120, 255, 214], [255, 244, 186]],
  shield: [[106, 242, 255], [86, 164, 255], [192, 144, 255], [156, 255, 232]],
  potion: [[255, 108, 162], [255, 176, 98], [220, 118, 255], [255, 222, 168]],
  acid:   [[184, 255, 78],  [54, 238, 162], [255, 236, 102], [126, 255, 234]],
  mana:   [[198, 126, 255], [102, 152, 255], [104, 244, 255], [246, 164, 255]],
  prism:  [[255, 214, 96],  [104, 242, 255], [214, 126, 255], [255, 106, 154]],
};
export function chainPaletteKey(cells, runeActive = false) {
  if (!cells?.length) return 'prism';
  if (runeActive || cells.length >= 9) return 'prism';
  let hasSkull = false, hasSword = false, hasCoin = false, hasShield = false;
  let hasPotion = false, hasAcid = false, hasMana = false, hasChain = false;
  for (const c of cells) {
    if (!c) continue;
    const t = typeof c === 'string' ? c : c.type;
    if (t === 'chain') hasChain = true;
    else if (t === 'skull') { if (typeof c === 'object' && (c.phylactery || (c.skull && isPhylacteryCell(c)))) hasCoin = true; else hasSkull = true; }
    else if (t === 'sword' || t === 'arrow') hasSword = true;
    else if (t === 'coin' || t === 'trophy' || t === 'ornament') hasCoin = true;
    else if (t === 'shield') hasShield = true;
    else if (t === 'potion') { hasPotion = true; if (c.acid) hasAcid = true; if (c.mana) hasMana = true; }
  }
  const groups = (hasSkull || hasSword ? 1 : 0) + (hasCoin ? 1 : 0) + (hasShield ? 1 : 0) + (hasPotion ? 1 : 0);
  if (hasChain || groups > 1) return 'prism';
  if (hasSkull) return 'combat';
  if (hasSword) return 'sword';
  if (hasCoin) return 'coin';
  if (hasShield) return 'shield';
  if (hasAcid) return 'acid';
  if (hasMana) return 'mana';
  if (hasPotion) return 'potion';
  return 'prism';
}
export function resolveChainEnergyPalette(cells, runeActive = false) {
  const custom = typeof getEquippedRibbonPalette === 'function' ? getEquippedRibbonPalette() : null;
  if (custom && custom.length) return custom;
  return CHAIN_ENERGY_PALETTES[chainPaletteKey(cells, runeActive)] || CHAIN_ENERGY_PALETTES.prism;
}
export function samplePaletteRgb(colors, u) {
  const arr = colors && colors.length ? colors : CHAIN_ENERGY_PALETTES.prism;
  if (arr.length === 1) return `${arr[0][0]},${arr[0][1]},${arr[0][2]}`;
  const clamped = Math.max(0, Math.min(1, u));
  const scaled = clamped * (arr.length - 1);
  const idx = Math.min(arr.length - 2, Math.floor(scaled));
  const f = scaled - idx;
  const a = arr[idx], b = arr[idx + 1];
  return `${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)}`;
}
const TRAIL_POINT_TTL_MS = 480;
const TRAIL_MAX_POINTS = 48;
function hasBoardFxWork() {
  return BOARD_FX.items.length > 0 || BOARD_FX.trailPts.length > 0 || BOARD_FX.trailSparks.length > 0;
}
export function resolveCursorTrailStyle() {
  const { trail: cfg, ribbon } = getCombatTrailCosmetics();
  if (cfg && cfg.colors?.length) {
    return { id: cfg.id, style: cfg.particleStyle || 'default', colors: cfg.colors };
  }
  const selectedCells = S?.selected?.length ? S.selected.map(i => S.board?.[i]).filter(Boolean) : [];
  const colors = ribbon?.length ? ribbon
    : CHAIN_ENERGY_PALETTES[chainPaletteKey(selectedCells, !!S?.runeActive)] || CHAIN_ENERGY_PALETTES.prism;
  return { id: 'default', style: 'default', colors };
}
function spawnTrailSparks(x, y, count, style, colors, now, speedBoost = 1) {
  const cap = RAID_LOW_END ? 14 : 44;
  const maxAdd = Math.min(count, Math.max(0, cap - BOARD_FX.trailSparks.length));
  if (maxAdd <= 0) return;
  for (let i = 0; i < maxAdd; i++) {
    const ang = Math.random() * Math.PI * 2;
    const baseSpd = style === 'sparkler' ? (72 + Math.random() * 125)
      : style === 'firework' ? (80 + Math.random() * 125)
      : style === 'frost' ? (22 + Math.random() * 44)
      : style === 'ember' ? (28 + Math.random() * 58)
      : (46 + Math.random() * 82);
    const spd = baseSpd * speedBoost;
    let vx = Math.cos(ang) * spd;
    let vy = Math.sin(ang) * spd;
    let gravity = 0;
    let dur = 360 + Math.random() * 240;
    let size = 2.0 + Math.random() * 2.2;
    if (style === 'sparkler') {
      gravity = 220;
      dur = 280 + Math.random() * 220;
      size = 2.2 + Math.random() * 2.5;
    } else if (style === 'firework') {
      gravity = 190;
      dur = 360 + Math.random() * 240;
      size = 2.2 + Math.random() * 2.3;
    } else if (style === 'ember') {
      vy = -Math.abs(vy) - 38;
      gravity = -85;
      dur = 420 + Math.random() * 260;
      size = 1.9 + Math.random() * 2.2;
    } else if (style === 'frost') {
      gravity = 42;
      dur = 460 + Math.random() * 260;
      size = 2.5 + Math.random() * 2.2;
    } else if (style === 'stardust') {
      gravity = 18;
      dur = 400 + Math.random() * 240;
      size = 2.5 + Math.random() * 2.2;
    } else if (style === 'neon') {
      gravity = 0;
      dur = 240 + Math.random() * 180;
      size = 1.8 + Math.random() * 2.0;
    }
    BOARD_FX.trailSparks.push({
      x, y, vx, vy, gravity,
      born: now, dur, size,
      color: samplePaletteRgb(colors, Math.random()),
      style,
      spin: Math.random() * Math.PI,
    });
  }
}
export function pushCursorTrailPoint(clientX, clientY, boardRect, { burst = false } = {}) {
  if (!getCursorTrailEnabled() || orbReducedMotion() || !boardRect?.width || !boardRect?.height) return false;
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
  const x = Math.max(-6, Math.min(boardRect.width + 6, clientX - boardRect.left));
  const y = Math.max(-6, Math.min(boardRect.height + 6, clientY - boardRect.top));
  const now = nowMs();
  const resolved = resolveCursorTrailStyle();
  BOARD_FX.trailStyle = resolved.style;
  BOARD_FX.trailColors = resolved.colors;
  BOARD_FX.trailActive = true;

  const pts = BOARD_FX.trailPts;
  const prev = pts.length ? pts[pts.length - 1] : null;
  const dist = prev ? Math.hypot(x - prev.x, y - prev.y) : 99;
  const maxPts = RAID_LOW_END ? 18 : TRAIL_MAX_POINTS;
  if (!prev || dist >= (RAID_LOW_END ? 6 : 4)) {
    pts.push({ x, y, t: now });
    if (pts.length > maxPts) pts.splice(0, pts.length - maxPts);
  } else {
    prev.t = now;
  }

  const sparkDist = Math.hypot(x - BOARD_FX.trailLastSparkX, y - BOARD_FX.trailLastSparkY);
  const stepThreshold = resolved.style === 'sparkler' ? 7 : resolved.style === 'default' ? 10 : 9;
  if (burst || !prev || sparkDist >= stepThreshold) {
    BOARD_FX.trailLastSparkX = x;
    BOARD_FX.trailLastSparkY = y;
    const count = burst
      ? (resolved.style === 'firework' ? 10 : resolved.style === 'sparkler' ? 8 : 5)
      : (resolved.style === 'sparkler' ? 3 : 2);
    spawnTrailSparks(x, y, count, resolved.style, resolved.colors, now, burst ? 1.2 : 0.95);
  }

  ensureBoardFxCanvas(boardRect);
  startBoardFxLoop();
  return true;
}
export function emitCursorTrailTileBurst(cellIdx, boardRect) {
  if (!getCursorTrailEnabled() || orbReducedMotion() || !boardRect?.width || !boardRect?.height) return false;
  if (!Number.isInteger(cellIdx) || cellIdx < 0 || cellIdx >= CELL_COUNT) return false;
  const col = cellIdx % COLS;
  const row = Math.floor(cellIdx / COLS);
  const x = ((col + 0.5) / COLS) * boardRect.width;
  const y = ((row + 0.5) / ROWS) * boardRect.height;
  const now = nowMs();
  const resolved = resolveCursorTrailStyle();
  BOARD_FX.trailStyle = resolved.style;
  BOARD_FX.trailColors = resolved.colors;
  const count = resolved.style === 'firework' ? 10 : resolved.style === 'sparkler' ? 8 : resolved.style === 'default' ? 4 : 6;
  spawnTrailSparks(x, y, count, resolved.style, resolved.colors, now, 1.15);
  ensureBoardFxCanvas(boardRect);
  startBoardFxLoop();
  return true;
}
export function endCursorTrail() {
  BOARD_FX.trailActive = false;
}
const GLOW_SPRITE_PX = 128;
// Baked radial-glow sprites: several draw sites (trail tip, surge comet,
// detonation hand-off, orb bursts) re-create a radial gradient every painted
// frame. Baking each color scheme once and scaling it with drawImage gives
// the same radial falloff without per-frame gradient allocation; globalAlpha
// replaces the per-stop alpha scaling. Falls back to live gradients wherever
// canvas sprites are unavailable (tests, exotic WebViews).
function glowSprite(key, stops) {
  const cache = BOARD_FX.glowSprites;
  let spr = cache.get(key);
  if (spr) return spr;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const c = document.createElement('canvas');
  c.width = GLOW_SPRITE_PX; c.height = GLOW_SPRITE_PX;
  const g = typeof c.getContext === 'function' ? c.getContext('2d') : null;
  if (!g || typeof g.createRadialGradient !== 'function') return null;
  const half = GLOW_SPRITE_PX / 2;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  for (const [offset, color] of stops) grad.addColorStop(offset, color);
  g.fillStyle = grad;
  g.fillRect(0, 0, GLOW_SPRITE_PX, GLOW_SPRITE_PX);
  if (cache.size >= 160) cache.clear();
  cache.set(key, c);
  return c;
}
function fillGlowSprite(ctx, x, y, r, alpha, spr) {
  if (!spr || typeof ctx.drawImage !== 'function') return false;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(spr, x - r, y - r, r * 2, r * 2);
  ctx.restore();
  return true;
}
// Bounding box (CSS px) of everything the FX tick is about to paint, so the
// tick clears only the union of the previous and current boxes instead of
// the whole board each frame. Null means the caller paints a full clear.
function boardFxDrawBox(now) {
  let box = null;
  const grow = (x0, y0, x1, y1) => {
    box = box
      ? [Math.min(box[0], x0), Math.min(box[1], y0), Math.max(box[2], x1), Math.max(box[3], y1)]
      : [x0, y0, x1, y1];
  };
  for (const fx of BOARD_FX.items) {
    if (now < fx.start) continue;
    if ((now - fx.start) / fx.dur >= 1) continue;
    if (fx.kind === 'burst') {
      const scale = (fx.climax || fx.boss || fx.explosive ? 1.28 : 1.04) + (fx.popBoost || 0) * 0.16;
      let reach = fx.r * 1.9 * scale + 6;
      for (const p of fx.particles || []) {
        reach = Math.max(reach, Math.abs(p.dx) + Math.abs(p.dy) + Math.abs(p.grav) + p.sz * 2 + 4);
      }
      grow(fx.cx - reach, fx.cy - reach, fx.cx + reach, fx.cy + reach);
    } else {
      const pad = fx.kind === 'surge' ? 30 : 24;
      for (const s of fx.segs || []) {
        grow(Math.min(s.x0, s.x1) - pad, Math.min(s.y0, s.y1) - pad,
          Math.max(s.x0, s.x1) + pad, Math.max(s.y0, s.y1) + pad);
      }
      if (fx.kind === 'surge') {
        for (const p of fx.pts || []) grow(p.x - pad, p.y - pad, p.x + pad, p.y + pad);
      }
    }
  }
  for (const p of BOARD_FX.trailPts) grow(p.x - 26, p.y - 26, p.x + 26, p.y + 26);
  for (const sp of BOARD_FX.trailSparks) {
    const ageMs = now - sp.born;
    if (ageMs < 0 || ageMs >= sp.dur) continue;
    const e = ageMs * 0.001;
    const px = sp.x + sp.vx * e;
    const py = sp.y + sp.vy * e + 0.5 * sp.gravity * e * e;
    const m = Math.max(14, sp.size * 2 + 10);
    grow(px - m, py - m, px + m, py + m);
  }
  return box;
}
export function drawCursorTrailFx(ctx, now) {
  const pts = BOARD_FX.trailPts;
  while (pts.length && (now - pts[0].t) > TRAIL_POINT_TTL_MS) pts.shift();

  const sparks = BOARD_FX.trailSparks;
  if (!pts.length && !sparks.length) return;

  const colors = BOARD_FX.trailColors || CHAIN_ENERGY_PALETTES.prism;
  const style = BOARD_FX.trailStyle || 'default';

  ctx.save();
  if (!RAID_LOW_END) ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Glowing blade ribbon tapering smoothly from finger tip to tail.
  if (pts.length >= 2) {
    const n = pts.length;
    const isBlade = style === 'neon' || style === 'sparkler' || style === 'ember';
    const glowScale = isBlade ? 19.0 : 16.5;
    const midScale = isBlade ? 8.0 : 7.0;
    const coreScale = isBlade ? 3.4 : 3.0;
    for (let i = 1; i < n; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      const u = i / (n - 1);
      const age = Math.max(0, 1 - (now - p1.t) / TRAIL_POINT_TTL_MS);
      const taper = Math.pow(u, 0.7);
      const fade = Math.pow(u, 0.58) * Math.pow(age, 0.72);
      if (fade <= 0.02) continue;
      const rgb = samplePaletteRgb(colors, (1 - u) * 0.85);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y);
      if (!RAID_LOW_END) {
        // Outer neon halo
        ctx.strokeStyle = `rgba(${rgb},${(0.36 * fade).toFixed(3)})`;
        ctx.lineWidth = 3.2 + glowScale * taper;
        ctx.stroke();
      }
      // Main luminous beam
      ctx.strokeStyle = `rgba(${rgb},${(0.90 * fade).toFixed(3)})`;
      ctx.lineWidth = 1.6 + midScale * taper;
      ctx.stroke();
      // Hot white core
      ctx.strokeStyle = `rgba(255,255,255,${(0.98 * fade).toFixed(3)})`;
      ctx.lineWidth = 0.8 + coreScale * taper;
      ctx.stroke();
    }
  }

  // 2. Tip flare (with prickly sparkling star rays for Sparkler style).
  if (pts.length && BOARD_FX.trailActive) {
    const tip = pts[pts.length - 1];
    const age = Math.max(0, 1 - (now - tip.t) / TRAIL_POINT_TTL_MS);
    if (age > 0.1) {
      const tipRgb = samplePaletteRgb(colors, 0);
      const r = style === 'sparkler' ? 22 : 18;
      if (RAID_LOW_END) {
        ctx.fillStyle = `rgba(${tipRgb},${(0.45 * age).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(tip.x, tip.y, r * 0.85, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${(0.9 * age).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(tip.x, tip.y, r * 0.34, 0, Math.PI * 2); ctx.fill();
      } else if (!fillGlowSprite(ctx, tip.x, tip.y, r, age, glowSprite(`tip|${tipRgb}`, [
        [0, 'rgba(255,255,255,0.96)'],
        [0.42, `rgba(${tipRgb},0.72)`],
        [1, `rgba(${tipRgb},0)`],
      ]))) {
        const g = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, r);
        g.addColorStop(0, `rgba(255,255,255,${(0.96 * age).toFixed(3)})`);
        g.addColorStop(0.42, `rgba(${tipRgb},${(0.72 * age).toFixed(3)})`);
        g.addColorStop(1, `rgba(${tipRgb},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (style === 'sparkler') {
        const rays = 6;
        const rot = now * 0.018;
        ctx.strokeStyle = `rgba(255,248,210,${(0.92 * age).toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let k = 0; k < rays; k++) {
          const a = rot + (k * Math.PI * 2) / rays;
          const len = 7 + ((k % 2) ? 6 : 2) + Math.sin(now * 0.04 + k * 2.1) * 3.5;
          ctx.moveTo(tip.x, tip.y);
          ctx.lineTo(tip.x + Math.cos(a) * len, tip.y + Math.sin(a) * len);
        }
        ctx.stroke();
      }
    }
  }

  // 3. Thematic sparks & particles emitted along the finger path.
  const aliveSparks = [];
  for (let i = 0; i < sparks.length; i++) {
    const sp = sparks[i];
    const elapsed = now - sp.born;
    if (elapsed >= sp.dur) continue;
    aliveSparks.push(sp);
    const t = Math.max(0, elapsed / sp.dur);
    const dtSec = elapsed * 0.001;
    const px = sp.x + sp.vx * dtSec;
    const py = sp.y + sp.vy * dtSec + 0.5 * sp.gravity * dtSec * dtSec;
    const alpha = Math.max(0, 1 - t * t);
    const sz = sp.size * (1 - t * 0.55);

    if (sp.style === 'sparkler' || sp.style === 'neon') {
      const vxCur = sp.vx;
      const vyCur = sp.vy + sp.gravity * dtSec;
      const tailLen = sp.style === 'sparkler' ? 0.032 : 0.026;
      ctx.strokeStyle = `rgba(${sp.color},${(0.95 * alpha).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, sz * 0.72);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - vxCur * tailLen, py - vyCur * tailLen);
      ctx.stroke();
      ctx.fillStyle = `rgba(255,255,255,${(0.92 * alpha).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(0.7, sz * 0.45), 0, Math.PI * 2);
      ctx.fill();
    } else if (sp.style === 'stardust' || sp.style === 'frost') {
      const arm = sz * (sp.style === 'frost' ? 1.55 : 1.7);
      const rot = sp.spin + t * 1.4;
      ctx.strokeStyle = `rgba(${sp.color},${(0.9 * alpha).toFixed(3)})`;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      const axes = sp.style === 'frost' ? 3 : 2;
      for (let a = 0; a < axes; a++) {
        const ang = rot + (a * Math.PI) / axes;
        const dx = Math.cos(ang) * arm, dy = Math.sin(ang) * arm;
        ctx.moveTo(px - dx, py - dy);
        ctx.lineTo(px + dx, py + dy);
      }
      ctx.stroke();
    } else {
      ctx.fillStyle = `rgba(${sp.color},${(0.88 * alpha).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(0.8, sz), 0, Math.PI * 2);
      ctx.fill();
      if (sp.style === 'firework' || sp.style === 'ember') {
        ctx.fillStyle = `rgba(255,255,255,${(0.7 * alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.5, sz * 0.45), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  BOARD_FX.trailSparks = aliveSparks;
  ctx.restore();
}
export function startBoardFxLoop() {
  if (BOARD_FX.raf || !BOARD_FX.ctx || !hasBoardFxWork()) return;
  syncBoardAnimating();
  // Don't combine a handful of unrelated slow frames across separate bursts.
  LAST_FX_TICK = 0; SLOW_FRAME_COUNT = 0;
  const tick = now => {
    BOARD_FX.raf = 0;
    if (!RAID_LOW_END && LAST_FX_TICK) {
      const dt = now - LAST_FX_TICK;
      if (dt > slowFrameMs(frameBudgetForLoops()) && dt < 900) {
        if (++SLOW_FRAME_COUNT >= 12) enableLitePerf();
      } else if (dt > 0 && dt < Math.max(22, frameBudgetForLoops() * 0.7) && SLOW_FRAME_COUNT > 0) {
        SLOW_FRAME_COUNT--;
      }
    }
    LAST_FX_TICK = now;
    const ctx = BOARD_FX.ctx;
    if (!ctx || !BOARD_FX.canvas?.isConnected || orbReducedMotion()) { clearBoardFxCanvas(); return; }
    // Frame cap: paint this burst only when its slot is due. The loop keeps
    // running, so gameplay timing is untouched; we simply draw less often.
    if (!perfFrameDue(now, { mode: undefined, battleActive: battleActiveNow(), track: 'fx' })) {
      BOARD_FX.raf = requestAnimationFrame(tick);
      return;
    }
    const dpr = BOARD_FX.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const drawBox = boardFxDrawBox(now);
    if (!BOARD_FX.clearBox || !drawBox) {
      ctx.clearRect(0, 0, BOARD_FX.w, BOARD_FX.h);
    } else {
      const cx0 = Math.max(0, Math.min(BOARD_FX.clearBox[0], drawBox[0]));
      const cy0 = Math.max(0, Math.min(BOARD_FX.clearBox[1], drawBox[1]));
      const cx1 = Math.min(BOARD_FX.w, Math.max(BOARD_FX.clearBox[2], drawBox[2]));
      const cy1 = Math.min(BOARD_FX.h, Math.max(BOARD_FX.clearBox[3], drawBox[3]));
      ctx.clearRect(cx0, cy0, Math.max(0, cx1 - cx0), Math.max(0, cy1 - cy0));
    }
    BOARD_FX.clearBox = drawBox;
    const alive = [];
    for (const fx of BOARD_FX.items) {
      if (now < fx.start) { alive.push(fx); continue; }
      const t = (now - fx.start) / fx.dur;
      if (t >= 1) continue;
      alive.push(fx);
      if (fx.kind === 'surge') drawChainSurgeFx(ctx, fx, t);
      else if (fx.kind === 'detonate') drawChainDetonateFx(ctx, fx, t);
      else drawOrbBurstFx(ctx, fx, t);
    }
    BOARD_FX.items = alive;
    drawCursorTrailFx(ctx, now);
    if (hasBoardFxWork()) BOARD_FX.raf = requestAnimationFrame(tick);
    else { LAST_FX_TICK = 0; BOARD_FX.clearBox = null; ctx.clearRect(0, 0, BOARD_FX.w, BOARD_FX.h); syncBoardAnimating(); }
  };
  BOARD_FX.raf = requestAnimationFrame(tick);
}
function traceEnergyStrand(ctx, seg, amp, freq, phase, steps = 4) {
  const dx = seg.x1 - seg.x0, dy = seg.y1 - seg.y0;
  const inv = seg.len > 0.01 ? 1 / seg.len : 0;
  const nx = -dy * inv, ny = dx * inv;
  ctx.moveTo(seg.x0, seg.y0);
  for (let k = 1; k < steps; k++) {
    const u = k / steps;
    const env = Math.sin(u * Math.PI);
    const wave = Math.sin((seg.start + u * seg.len) * freq - phase) * amp * env;
    ctx.lineTo(seg.x0 + dx * u + nx * wave, seg.y0 + dy * u + ny * wave);
  }
  ctx.lineTo(seg.x1, seg.y1);
}
export function drawChainSurgeFx(ctx, fx, t) {
  const pts = fx.pts, segs = fx.segs, total = fx.total;
  const colors = fx.colors || CHAIN_ENERGY_PALETTES.prism;
  if (pts.length < 2 || total < 1) return;
  const fade = t < .12 ? t / .12 : t > .82 ? (1 - t) / .18 : 1;
  const phase = t * 24;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // 1. Multi-color energy ribbon glow & intertwined dual plasma strands per segment.
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const uMid = (s.start + s.len * 0.5) / total;
    const c1 = samplePaletteRgb(colors, uMid);
    const c2 = samplePaletteRgb(colors, (uMid + 0.36) % 1);
    ctx.beginPath();
    ctx.moveTo(s.x0, s.y0); ctx.lineTo(s.x1, s.y1);
    ctx.strokeStyle = `rgba(${c1},${(0.32 * fade).toFixed(3)})`;
    ctx.lineWidth = 12; ctx.stroke();
    ctx.beginPath();
    traceEnergyStrand(ctx, s, 5.4, 0.13, phase, 4);
    ctx.strokeStyle = `rgba(${c1},${(0.86 * fade).toFixed(3)})`;
    ctx.lineWidth = 3.2; ctx.stroke();
    ctx.beginPath();
    traceEnergyStrand(ctx, s, -4.8, 0.17, phase * 1.25 + 1.9, 4);
    ctx.strokeStyle = `rgba(${c2},${(0.76 * fade).toFixed(3)})`;
    ctx.lineWidth = 2.2; ctx.stroke();
  }
  // 2. High-energy comet head racing along the chain with multi-color tail & sparks.
  const prog = Math.min(1, t / .86);
  const eased = prog < .5 ? 2 * prog * prog : 1 - Math.pow(-2 * prog + 2, 2) / 2;
  const headDist = eased * total;
  const tailDist = Math.max(0, headDist - Math.min(96, total * .42));
  let headX = pts[0].x, headY = pts[0].y, tailStarted = false;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.end < tailDist) continue;
    if (s.start > headDist) break;
    const u0 = Math.max(0, (tailDist - s.start) / s.len);
    const u1 = Math.min(1, (headDist - s.start) / s.len);
    const x0 = s.x0 + (s.x1 - s.x0) * u0, y0 = s.y0 + (s.y1 - s.y0) * u0;
    const x1 = s.x0 + (s.x1 - s.x0) * u1, y1 = s.y0 + (s.y1 - s.y0) * u1;
    const cSeg = samplePaletteRgb(colors, (s.start + s.len * u1) / total);
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
    ctx.strokeStyle = `rgba(${cSeg},${(0.92 * fade).toFixed(3)})`;
    ctx.lineWidth = 6.8; ctx.stroke();
    ctx.strokeStyle = `rgba(255,255,255,${(0.95 * fade).toFixed(3)})`;
    ctx.lineWidth = 2.6; ctx.stroke();
    headX = x1; headY = y1; tailStarted = true;
  }
  // 3. Node flare pulses as the energy wave passes each tile center.
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) acc += segs[i - 1]?.len || 0;
    const delta = headDist - acc;
    if (delta > -14 && delta < 56) {
      const nf = Math.max(0, 1 - Math.abs(delta - 12) / 42) * fade;
      const nc = samplePaletteRgb(colors, total > 0 ? acc / total : 0);
      ctx.strokeStyle = `rgba(${nc},${(0.85 * nf).toFixed(3)})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 6 + (1 - nf) * 10, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  if (tailStarted) {
    const headRgb = samplePaletteRgb(colors, eased);
    const r = 13 + 4 * fade;
    if (!fillGlowSprite(ctx, headX, headY, r, fade, glowSprite(`surge|${headRgb}`, [
      [0, 'rgba(255,255,255,0.98)'],
      [0.42, `rgba(${headRgb},0.82)`],
      [1, `rgba(${headRgb},0)`],
    ]))) {
      const g = ctx.createRadialGradient(headX, headY, 0, headX, headY, r);
      g.addColorStop(0, `rgba(255,255,255,${(0.98 * fade).toFixed(3)})`);
      g.addColorStop(0.42, `rgba(${headRgb},${(0.82 * fade).toFixed(3)})`);
      g.addColorStop(1, `rgba(${headRgb},0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(headX, headY, r, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
}
export function drawChainDetonateFx(ctx, fx, t) {
  const segs = fx.segs, colors = fx.colors || CHAIN_ENERGY_PALETTES.prism;
  const elapsed = t * fx.dur;
  if (!segs?.length) return;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const total = fx.total || 1;
  const phase = elapsed * 0.055;
  // Keep the full route legible as one quiet stroke. The old waiting branch
  // rebuilt a wavy path, sampled two colors and stroked each future segment on
  // every frame (up to 35 independently glowing lines on a full board).
  ctx.beginPath();
  for (const s of segs) {
    ctx.moveTo(s.x0, s.y0);
    ctx.lineTo(s.x1, s.y1);
  }
  ctx.strokeStyle = `rgba(${samplePaletteRgb(colors, 0)},0.24)`;
  ctx.lineWidth = 2;
  ctx.stroke();

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const t0 = s.t0, t1 = s.t1;
    // Future links stay quiet; only the current link gets the moving plasma arc.
    if (elapsed < t0) continue;
    if (elapsed > t1 + 95) continue;
    const uMid = (s.start + s.len * 0.5) / total;
    const c1 = samplePaletteRgb(colors, uMid);
    const c2 = samplePaletteRgb(colors, (uMid + 0.35) % 1);
    if (elapsed <= t1) {
      // Active hand-off arc between two popping orbs!
      const p = t1 > t0 ? (elapsed - t0) / (t1 - t0) : 1;
      ctx.beginPath();
      traceEnergyStrand(ctx, s, 7.2, 0.18, phase * 1.7 + i * 2.1, 4);
      ctx.strokeStyle = `rgba(${c1},0.55)`;
      ctx.lineWidth = 10; ctx.stroke();
      ctx.strokeStyle = `rgba(${c2},0.95)`;
      ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.96)';
      ctx.lineWidth = 1.9; ctx.stroke();
      const sx = s.x0 + (s.x1 - s.x0) * p, sy = s.y0 + (s.y1 - s.y0) * p;
      if (!fillGlowSprite(ctx, sx, sy, 12, 1, glowSprite(`det|${c1}|${c2}`, [
        [0, 'rgba(255,255,255,0.98)'],
        [0.5, `rgba(${c2},0.78)`],
        [1, `rgba(${c1},0)`],
      ]))) {
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, 12);
        g.addColorStop(0, 'rgba(255,255,255,0.98)');
        g.addColorStop(0.5, `rgba(${c2},0.78)`);
        g.addColorStop(1, `rgba(${c1},0)`);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(sx, sy, 12, 0, Math.PI * 2); ctx.fill();
      }
    } else {
      // Rapid burnout trail behind the pop.
      const fade = 1 - (elapsed - t1) / 95;
      ctx.beginPath();
      ctx.moveTo(s.x0, s.y0); ctx.lineTo(s.x1, s.y1);
      ctx.strokeStyle = `rgba(${c2},${(0.7 * fade).toFixed(3)})`;
      ctx.lineWidth = 5.5 * fade; ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${(0.8 * fade).toFixed(3)})`;
      ctx.lineWidth = 2 * fade; ctx.stroke();
    }
  }
  ctx.restore();
}
export function drawOrbBurstFx(ctx, fx, t) {
  const { cx, cy, r, rgb, rgb2, type, climax, boss, explosive, particles, popBoost } = fx;
  const alt = rgb2 || rgb;
  const scale = (climax || boss || explosive ? 1.28 : 1.04) + (popBoost || 0) * 0.16;
  ctx.save();
  // 1. Vivid dual-tone core bloom flash
  if (t < .58) {
    const ft = t / .58;
    const alpha = (ft < .2 ? ft / .2 : 1 - (ft - .2) / .8) * .94;
    const fr = r * (.46 + ft * 1.12) * scale;
    if (!fillGlowSprite(ctx, cx, cy, fr, alpha, glowSprite(`burst|${rgb}|${alt}`, [
      [0, 'rgba(255,255,255,1)'],
      [.36, `rgba(${rgb},0.88)`],
      [.72, `rgba(${alt},0.48)`],
      [1, `rgba(${alt},0)`],
    ]))) {
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, fr);
      grad.addColorStop(0, `rgba(255,255,255,${alpha.toFixed(3)})`);
      grad.addColorStop(.36, `rgba(${rgb},${(alpha * .88).toFixed(3)})`);
      grad.addColorStop(.72, `rgba(${alt},${(alpha * .48).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${alt},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(cx, cy, fr, 0, Math.PI * 2); ctx.fill();
    }
  }
  // 2. Primary expanding shockwave ring
  if (t < .84) {
    const rt = t / .84, ease = 1 - Math.pow(1 - rt, 2.3);
    const rr = r * (.36 + ease * 1.24) * scale;
    ctx.strokeStyle = `rgba(${rgb},${((1 - rt) * .94).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.1, (2.9 - rt * 1.7) * scale);
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke();
  }
  // 3. Secondary contrasting energy ring (crisp pop-pop echo!)
  if (t > .08 && t < .92) {
    const et = (t - .08) / .84, ease = 1 - Math.pow(1 - et, 2.1);
    const er = r * (.28 + ease * (climax || boss || explosive ? 1.48 : 1.16)) * scale;
    ctx.strokeStyle = climax || boss || explosive
      ? `rgba(255,255,255,${((1 - et) * .78).toFixed(3)})`
      : `rgba(${alt},${((1 - et) * .72).toFixed(3)})`;
    ctx.lineWidth = Math.max(.9, 2.0 - et * 1.2);
    ctx.beginPath(); ctx.arc(cx, cy, er, 0, Math.PI * 2); ctx.stroke();
  }
  // 4. 4-point star flare for coins, trophy, climax, bosses & surging chains
  if ((type === 'coin' || type === 'trophy' || type === 'ornament' || climax || boss || explosive || (popBoost || 0) >= 0.4) && t < .64) {
    const st = t / .64, alpha = st < .22 ? st / .22 : 1 - (st - .22) / .78;
    const len = r * (.58 + st * .92) * scale, wid = Math.max(1.7, r * .14 * (1 - st * .55));
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(.32 * st);
    ctx.fillStyle = `rgba(255,252,232,${(alpha * .95).toFixed(3)})`;
    for (let a = 0; a < 2; a++) {
      ctx.beginPath();
      ctx.moveTo(-len, 0); ctx.lineTo(0, -wid); ctx.lineTo(len, 0); ctx.lineTo(0, wid);
      ctx.closePath(); ctx.fill();
      ctx.rotate(Math.PI / 2);
    }
    ctx.restore();
  }
  // 5. Crisp diagonal slash for swords
  if (type === 'sword' && t < .58) {
    const st = t / .58, alpha = st < .2 ? st / .2 : 1 - (st - .2) / .8;
    const half = r * (0.45 + st * 1.15);
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.73);
    ctx.strokeStyle = `rgba(${alt},${(alpha * .82).toFixed(3)})`;
    ctx.lineWidth = Math.max(2, 5.2 * (1 - st * .5));
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-half, 0); ctx.lineTo(half, 0); ctx.stroke();
    ctx.strokeStyle = `rgba(245,254,255,${(alpha * .98).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.2, 2.4 * (1 - st * .5));
    ctx.beginPath(); ctx.moveTo(-half * .85, 0); ctx.lineTo(half * .85, 0); ctx.stroke();
    ctx.restore();
  }
  // 6. Ballistic dual-color sparks, droplets, star-glints & shards
  const easeP = 1 - Math.pow(1 - t, 1.9);
  const alphaP = t < .1 ? t / .1 : Math.max(0, 1 - (t - .1) / .9);
  for (const p of particles) {
    const px = cx + p.dx * easeP;
    const py = cy + p.dy * easeP + p.grav * t * t;
    const sz = p.sz * (1 - t * .66);
    if (sz < .4 || alphaP <= .01) continue;
    const pRgb = p.alt ? alt : rgb;
    if (p.shape === 'spark') {
      const prevEase = Math.max(0, 1 - Math.pow(1 - Math.max(0, t - .1), 1.9));
      const tx = cx + p.dx * prevEase;
      const ty = cy + p.dy * prevEase + p.grav * Math.max(0, t - .1) * Math.max(0, t - .1);
      ctx.strokeStyle = p.bright ? `rgba(255,255,255,${alphaP.toFixed(3)})` : `rgba(${pRgb},${alphaP.toFixed(3)})`;
      ctx.lineWidth = Math.max(1.2, sz * .62);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(px, py); ctx.stroke();
    } else if (p.shape === 'droplet') {
      ctx.fillStyle = `rgba(${pRgb},${(alphaP * .92).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(px, py, sz, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${(alphaP * .78).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(px - sz * .28, py - sz * .28, sz * .34, 0, Math.PI * 2); ctx.fill();
    } else if (p.shape === 'glint') {
      ctx.save(); ctx.translate(px, py); ctx.rotate(p.rot * t);
      ctx.fillStyle = p.alt ? `rgba(${alt},${alphaP.toFixed(3)})` : `rgba(255,248,214,${alphaP.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(0, -sz * 1.5); ctx.lineTo(sz * .46, 0); ctx.lineTo(0, sz * 1.5); ctx.lineTo(-sz * .46, 0);
      ctx.closePath(); ctx.fill();
      ctx.rotate(Math.PI / 2); ctx.fill();
      ctx.restore();
    } else {
      ctx.save(); ctx.translate(px, py); ctx.rotate(p.rot * t);
      ctx.fillStyle = p.bright ? `rgba(255,255,255,${alphaP.toFixed(3)})` : `rgba(${pRgb},${(alphaP * .95).toFixed(3)})`;
      ctx.fillRect(-sz * .72, -sz * .56, sz * 1.44, sz * 1.12);
      ctx.restore();
    }
  }
  ctx.restore();
}
export function finishOrbAnimations() {
  clearChainGestureGeometry();
  FIRE_PULSE_GENERATION++;
  el('board')?.querySelectorAll('.orb-fire.ignite-pop').forEach(overlay => overlay.classList.remove('ignite-pop'));
  for (const finish of [...ORB_ANIMATIONS.values()]) finish();
  if (RAF_ORB_ID) { window.cancelAnimationFrame?.(RAF_ORB_ID); RAF_ORB_ID = 0; }
  RAF_ORB_ENTRIES.clear();
  clearBoardFxCanvas();
  clearFreshCells();
  LAST_BOARD_ANIM_END = 0; LAST_BURST_END = 0;
  if (hasCls(el('modal'), 'modal-deferred')) revealDeferredModalNow();
  else { if (MODAL_REVEAL_TIMER) { clearTimeout(MODAL_REVEAL_TIMER); MODAL_REVEAL_TIMER = 0; } MODAL_REVEAL_AT = 0; }
  // Also clear anticipation; cancellation never runs a gameplay continuation.
  for (const view of ORB_VIEWS.values()) {
    view.motion = null; delete view.node.dataset.motion;
    view.node.classList.remove('primed');
    view.node.style.removeProperty('--prime-delay');
  }
  el('board-fx')?.replaceChildren();
  BOARD_FX.canvas = null; BOARD_FX.ctx = null; BOARD_FX.w = 0; BOARD_FX.h = 0;
}
export function resetOrbPresentation() {
  finishOrbAnimations();
  ORB_VIEWS.clear(); ORB_ELEMENTS = new WeakMap(); ORB_VIEW_UID = 0;
}
export function orbLook(cell, idx) {
  if (isPhylacteryCell(cell)) return { state: 'sand', rgb: '228 190 94', light: '#ffeab0', mid: '#907331', dark: '#352c20' };
  if (['sword', 'arrow'].includes(cell.type) && !ELEMENTAL_COMBAT) {
    return { state: 'gas', rgb: '192 224 236', light: '#e8f5fa', mid: '#3a5060', dark: '#101e2b' };
  }
  const index = orbElementIndex(cell, idx), elemental = ORB_ELEMENT_LOOKS[index];
  // Unselected glass is clear. Elemental metal tint is CSS-only; the old
  // 2/3-height body appears only on selection (air above, water below).
  if (['sword', 'arrow'].includes(cell.type)) return { ...elemental, state: 'gas', light: '#d9e7ed', mid: '#344957', dark: '#101e2b' };
  if (cell.type === 'skull') {
    if (index === 2) return { ...elemental, state: /ent|worm/.test(raidPortraitKey(cell.skull)) ? 'organic' : 'solid' };
    return elemental;
  }
  if (cell.type === 'coin' || cell.type === 'trophy' || cell.type === 'ornament') return { state: cell.type === 'coin' ? 'sand' : 'solid', rgb: '228 190 94', light: '#ffeab0', mid: '#907331', dark: '#352c20' };
  if (cell.type === 'shield') return { state: 'solid', rgb: '117 192 195', light: '#d0ece7', mid: '#3b666c', dark: '#152e38' };
  if (cell.type === 'chain') return { state: 'gas', rgb: '183 151 235', light: '#e7d8ff', mid: '#6a548d', dark: '#29223e' };
  if (cell.acid) return { state: 'liquid', rgb: '167 218 84', light: '#e7fca7', mid: '#5b7930', dark: '#253627' };
  if (cell.mana) return { ...ORB_ELEMENT_LOOKS[3], light: '#e0d6ff', mid: '#4e65a7' };
  return { state: 'liquid', rgb: '237 128 153', light: '#ffdade', mid: '#9b4e68', dark: '#3e2438' };
}
export function primeOrbChain(indices) {
  if (!indices?.length) return;
  const step = indices.length > 1 ? Math.min(28, 150 / (indices.length - 1)) : 0;
  let surgeRgb = '';
  for (let i = 0; i < indices.length; i++) {
    const cell = S.board[indices[i]];
    if (!cell || cell.type === 'empty') continue;
    const node = ORB_VIEWS.get(orbIdentity(cell))?.node;
    if (!node) continue;
    node.style.setProperty('--prime-delay', Math.round(i * step) + 'ms');
    node.classList.add('primed');
    if (!surgeRgb) surgeRgb = node.style.getPropertyValue('--orb-rgb').trim();
  }
  if (indices.length < 2) return;
  const board = el('board');
  const geometry = CHAIN_GESTURE_GEOMETRY?.board === board ? CHAIN_GESTURE_GEOMETRY : null;
  if (orbReducedMotion()) {
    const layer = ensureBoardFx();
    if (!layer) return;
    layer.querySelectorAll('.reduced-chain-hint').forEach(n => n.remove());
    const boardRect = geometry?.boardRect || board?.getBoundingClientRect();
    const pts = geometry ? indices.map(i => geometry.canvas[i] || { x: 0, y: 0 }) : indices.map(i => cellCenter(i, boardRect));
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (len < 2) return;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'reduced-chain-hint');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' '));
    svg.appendChild(path);
    layer.appendChild(svg);
    return;
  }
  const boardRect = geometry?.boardRect || board?.getBoundingClientRect();
  if (!ensureBoardFxCanvas(boardRect)) return;
  const pts = geometry ? indices.map(i => geometry.canvas[i] || { x: 0, y: 0 }) : indices.map(i => cellCenter(i, boardRect));
  const segs = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (len > .5) {
      segs.push({ x0: pts[i - 1].x, y0: pts[i - 1].y, x1: pts[i].x, y1: pts[i].y, start: total, end: total + len, len });
      total += len;
    }
  }
  if (total < 2) return;
  const cells = indices.map(i => S.board[i]).filter(Boolean);
  const colors = resolveChainEnergyPalette(cells, !!S.runeActive);
  BOARD_FX.items = BOARD_FX.items.filter(item => item.kind !== 'surge');
  BOARD_FX.items.push({ kind: 'surge', pts, segs, total, colors, rgb: parseOrbRgb(surgeRgb), start: performance.now(), dur: 405 });
  // A live finger trail can already own the FX loop, in which case its early
  // return cannot pause idle tile motion for this newly queued surge.
  if (BOARD_FX.raf && !board.classList.contains('board-animating')) syncBoardAnimating();
  startBoardFxLoop();
}
export function addOrbBurstFx(boardRect, cx, cy, size, rgbStr, type, delay, orbId, opts = {}) {
  if (!ensureBoardFxCanvas(boardRect)) return;
  const climax = !!opts.climax, boss = !!opts.boss, explosive = !!opts.explosive;
  const intensity = Math.max(.9, Math.min(1.4, opts.intensity ?? 1));
  const seed = Math.imul(Number(orbId) || 1, 2654435761) >>> 0;
  // Long chains create many burst records at once; keep their individual
  // visuals legible but reduce particle work starting at nine removed orbs.
  const baseCount = opts.longChain ? 5 : boss || explosive ? 13 : climax ? 11 : opts.dense ? 7 : 10;
  const count = RAID_LOW_END ? Math.max(4, Math.round(baseCount * .65)) : baseCount;
  const radius = size * (.72 + intensity * .22);
  const particles = [];
  for (let i = 0; i < count; i++) {
    const h1 = (Math.imul(seed ^ (i + 1) * 2246822519, 3266489917) >>> 0) / 4294967296;
    const h2 = (Math.imul(seed ^ (i + 7) * 3266489917, 668265263) >>> 0) / 4294967296;
    const angle = (i / count) * Math.PI * 2 + (h1 - .5) * .55;
    const dist = radius * (.58 + h2 * .58);
    const shape = type === 'potion' ? 'droplet'
      : type === 'coin' || type === 'trophy' || type === 'ornament' ? (i % 2 ? 'glint' : 'spark')
      : type === 'sword' || type === 'arrow' || type === 'chain' ? 'spark'
      : (i % 2 ? 'shard' : 'spark');
    particles.push({
      dx: Math.cos(angle) * dist,
      dy: Math.sin(angle) * dist - size * .08,
      grav: 10 + h1 * 16,
      sz: 2.3 + h2 * 2.9,
      rot: (h2 - .5) * 6.5,
      bright: i % 3 === 0,
      alt: i % 2 === 1,
      shape,
    });
  }
  BOARD_FX.items.push({
    kind: 'burst', cx, cy, r: size * .54, rgb: parseOrbRgb(rgbStr),
    rgb2: opts.rgb2 ? parseOrbRgb(opts.rgb2) : '',
    popBoost: opts.progress || 0,
    type, climax, boss, explosive, particles,
    start: performance.now() + delay, dur: 300,
  });
  startBoardFxLoop();
}
export function burstOrb(view, rect, boardRect, delay = 0, duration = 240, opts = {}) {
  view.motion?.cancel();
  view.node.classList.remove('primed');
  view.node.style.removeProperty('--prime-delay');
  if (!rect?.width || orbReducedMotion() || !canAnimateOrbs(view.node)) { view.node.remove(); return; }
  const board = el('board'), layer = ensureBoardFx();
  if (!board || !layer) { view.node.remove(); return; }
  const type = view.node.dataset.type || '';
  const climax = !!opts.climax, boss = !!opts.boss || view.node.classList.contains('boss');
  const explosive = !!opts.explosive || view.node.classList.contains('explosive');
  const clientLeft = opts.clientLeft ?? board.clientLeft;
  const clientTop = opts.clientTop ?? board.clientTop;
  const left = rect.left - boardRect.left - clientLeft;
  const top = rect.top - boardRect.top - clientTop;
  const rgb = view.node.style.getPropertyValue('--orb-rgb');
  addOrbBurstFx(boardRect, left + rect.width / 2, top + rect.height / 2, rect.width, rgb, type, delay, view.node.dataset.orbId, {
    intensity: opts.intensity, climax, boss, explosive, dense: opts.dense, longChain: opts.longChain,
    rgb2: opts.rgb2, progress: opts.progress,
  });
  // Minimal 1-node DOM ghost for the collapsing orb; all sparks/rings/flashes render on the single canvas.
  const burst = document.createElement('div');
  burst.className = 'orb-burst';
  burst.dataset.orbId = view.node.dataset.orbId;
  burst.dataset.bornAt = String(Math.round(nowMs()));
  burst.dataset.type = type;
  if (view.node.dataset.element) burst.dataset.element = view.node.dataset.element;
  burst.style.cssText = `left:${left}px;top:${top}px;width:${rect.width}px;height:${rect.height}px;--orb-rgb:${rgb};--burst-delay:${delay}ms`;
  view.node.classList.add('orb-ghost'); burst.appendChild(view.node);
  (opts.fragment || layer).appendChild(burst);
  const popScale = climax || boss ? 1.26 : +(1.15 + Math.min(0.08, (opts.progress || 0) * 0.08)).toFixed(2);
  animateOrb(view.node, [
    { transform: 'scale(1)', opacity: 1 },
    { transform: `scale(${popScale})`, opacity: .98, offset: .24 },
    { transform: 'scale(.08)', opacity: 0 },
  ], { duration, delay, easing: 'ease-out', fill: 'both' }, () => burst.remove());
}
export function moveOrb(view, dx, dy, incoming, delay, pitch = 0) {
  if (Math.abs(dx) + Math.abs(dy) < 1) return 0;
  view.motion?.cancel();
  const falling = Math.abs(dx) < 1 && dy < 0;
  view.node.dataset.motion = incoming ? 'refill' : falling ? 'fall' : 'shift';
  let frames, duration, easing;
  if (falling) {
    const cellPitch = pitch > 1 ? pitch : Math.max(44, Math.abs(dy));
    const rows = Math.max(1, Math.abs(dy) / cellPitch);
    // Natural Newtonian gravity (t ∝ √rows): continuous acceleration straight into
    // the landing socket with no mid-air (~0.5 tile) deceleration tail
    // (1 row ~195ms, 2 rows ~276ms, 3 rows ~338ms, 6 rows ~478ms).
    duration = Math.round(195 * Math.sqrt(rows));
    frames = [
      { transform: `translate3d(0,${dy}px,0)`, opacity: 1 },
      { transform: 'translate3d(0,0,0)', opacity: 1 },
    ];
    // y(t) = 0.2t + 0.8t²: immediate lift-off, monotonically accelerating to landing.
    easing = 'cubic-bezier(.33,.07,.67,.40)';
  } else {
    duration = 340;
    frames = [
      { transform: `translate3d(${dx}px,${dy}px,0)`, opacity: incoming ? .35 : 1 },
      { transform: 'translate3d(0,0,0)', opacity: 1 },
    ];
    easing = 'cubic-bezier(.22,1,.36,1)';
  }
  let animation;
  animation = animateOrb(view.node, frames, { duration, delay, easing, fill: 'both' }, () => {
    if (view.motion === animation) { view.motion = null; delete view.node.dataset.motion; }
  });
  view.motion = animation;
  if (!animation) { delete view.node.dataset.motion; return 0; }
  return delay + duration;
}

export function renderCell(cell, idx, view) {
  const cellEl = cellNode(idx);
  if (!cellEl) return;
  if (!view) {
    cellEl.className = 'cell empty'; cellEl.replaceChildren();
    cellEl.title = ''; cellEl.removeAttribute('aria-label'); return;
  }
  const orb = view.node, s = cell.skull, phylactery = isPhylacteryCell(cell);
  const isSkull = cell.type === 'skull' && !phylactery;
  const frozen = !!cell.frozen || !!(isSkull ? s.stunned : cell.stunned);
  const burned = !!(isSkull ? s.burn : cell.burn), boss = !!s?.boss && !phylactery, special = !!s?.special && !boss && !phylactery;
  const look = orbLook(cell, idx), element = ORB_ELEMENT_ORDER[orbElementIndex(cell, idx)];
  const status = (cell.broken ? ' broken' : '') + (cell.acid ? ' acid' : '') + (cell.mana ? ' mana' : '')
    + (burned ? ' burned' : '') + (frozen ? ' frozen' : '') + (boss ? ' boss' : special ? ' special' : '')
    + (cell.explosive ? ' explosive' : '') + (cell.magicSword ? ' magic-sword' : '') + (s?.phylactery ? ' phylactery' : '');
  const cellClass = 'cell tile type-' + cell.type + status;
  if (cellEl.className !== cellClass) cellEl.className = cellClass;
  const orbClass = 'raid-orb fx state-' + look.state + status;
  if (orb.className !== orbClass) orb.className = orbClass;
  if (orb.dataset.type !== cell.type) orb.dataset.type = cell.type;
  if (orb.dataset.state !== look.state) orb.dataset.state = look.state;
  const elemVal = (cell.type === 'skull' || (ELEMENTAL_COMBAT && ['sword', 'arrow'].includes(cell.type))) ? element : '';
  if (elemVal) { if (orb.dataset.element !== elemVal) orb.dataset.element = elemVal; }
  else if (orb.dataset.element !== undefined) delete orb.dataset.element;
  const lookKey = `${look.rgb}|${look.light}|${look.mid}|${look.dark}`;
  if (view.lookKey !== lookKey) {
    orb.style.setProperty('--orb-rgb', look.rgb); orb.style.setProperty('--orb-light', look.light);
    orb.style.setProperty('--orb-mid', look.mid); orb.style.setProperty('--orb-dark', look.dark);
    view.lookKey = lookKey;
  }
  const key = `${cell.type}:${!!cell.acid}:${!!cell.mana}:${!!cell.explosive}:${!!cell.magicSword}:${isSkull ? s.uid : ''}:${cell.ornamentId || ''}:${cell.festiveGear?.kind || ''}:${cell.festiveGear?.classId || ''}:${cell.fortune ? 'fortune' : ''}:${cell.valentineLoot?.kind || ''}:${cell.valentineLoot?.id || ''}:${cell.valentineLoot?.year || ''}:${cell.valentineLoot ? valentineBoardLabel(cell.valentineLoot) : ''}:${cell.picnicLoot?.id || ''}:${cell.picnicLoot?.year || ''}:${cell.picnicLoot ? hangarPicnicBoardLabel(cell.picnicLoot) : ''}:${cell.springLoot?.kind || ''}:${cell.springLoot?.id || ''}:${cell.springLoot?.capsuleKind || ''}:${cell.springLoot?.year || ''}:${cell.springLoot ? springBoardLabel(cell.springLoot) : ''}`;
  if (view.key !== key) {
    const weapon = ['sword', 'arrow'].includes(cell.type);
    // Parse each new orb and its resource art together, instead of reparsing an
    // empty core for every tile in a refill. Enemy portraits retain their UID.
    const symbol = isSkull ? '' : tileSymbol(cell, idx);
    orb.innerHTML = (weapon
      ? '<span class="orb-material orb-fog" aria-hidden="true"><i class="orb-fog-wisp"></i><i class="orb-fog-wisp orb-fog-back"></i></span>'
      : '<span class="orb-material" aria-hidden="true"></span>') + '<span class="orb-core">' + symbol + '</span>'
      + (isSkull ? '<div class="skull-badge"></div><span class="orb-countdown"></span>' : cell.magicSword ? '<span class="orb-charge">5</span>' : '')
      + '<span class="orb-ice">' + ORB_ICE + '</span><span class="orb-fire" aria-hidden="true">' + ORB_FIRE + '</span><span class="orb-crack" aria-hidden="true"></span>';
    view.key = key;
    if (isSkull) {
      let img = SKULL_IMAGES.get(s.uid);
      if (!img) { img = document.createElement('img'); SKULL_IMAGES.set(s.uid, img); }
      img.className = 'skull-art'; img.alt = ''; img.draggable = false; img.decoding = 'async';
      orb.querySelector('.orb-core').appendChild(img);
    }
  }
  if (cell.type === 'sword') orb.querySelectorAll('.weapon-texture,.weapon-glint').forEach(syncRaidWeaponTexture);
  if (cell.type === 'arrow') orb.querySelectorAll('.weapon-texture,.weapon-glint').forEach(syncRaidArrowTexture);
  if (cell.type === 'shield') syncRaidShieldTexture(orb.querySelector('.shield-texture'));
  let label;
  if (isSkull) {
    const img = orb.querySelector('img'), portrait = raidPortraitKey(s);
    if (img.dataset.portrait !== portrait) { img.decoding = 'async'; img.src = raidPortrait(s); img.dataset.portrait = portrait; }
    const badge = orb.querySelector('.skull-badge');
    const badgeClass = 'skull-badge' + (boss ? ' boss' : special ? ' special' : '');
    if (badge.className !== badgeClass) badge.className = badgeClass;
    const text = `${s.atk}·${s.def}·${s.hp}`;
    if (badge.textContent !== text) {
      badge.textContent = text;
      const badgePct = Math.min(19, 160 / text.length);
      badge.style.setProperty('--badge-scale', (badgePct / 19).toFixed(3));
      badge.style.setProperty('--badge-font', badgePct + 'cqw');
    }
    const countdown = orb.querySelector('.orb-countdown');
    const cdText = s.countdown > 0 ? String(s.countdown) : '';
    if (countdown.textContent !== cdText) countdown.textContent = cdText;
    const cdHidden = !(s.countdown > 0);
    if (countdown.hidden !== cdHidden) countdown.hidden = cdHidden;
    const cripple = clsRace() === 'Werewolf' && isCrippleTarget(s);
    cellEl.classList.toggle('cripple-target', cripple);
    const kind = boss ? tx('Титан', 'enemyTitan') : special ? ENEMY_FEATS[s.type]?.name || tx('Особый враг', 'enemySpecial') : tx('Враг', 'enemyRegular');
    label = tx('{kind}: атака {atk}, защита {def}, HP {hp}', 'tileEnemyAria', { kind, atk: s.atk, def: s.def, hp: s.hp })
      + (s.countdown > 0 ? tx(', таймер {n}', 'tileTimer', { n: s.countdown }) : '')
      + (cripple ? tx('. Калечение: HP ниже защиты; сбор в конце хода', 'tileCripple') : '')
      + (ELEMENTAL_COMBAT ? ' · ' + combatElementLabel(s) + (boss ? tx(' (среднее двух стихий)', 'tileBossAvg') : '') : ' · ' + RAID_REGIONS[RUN_REGION || RAID_REGION].title);
    if (s.type === 7) label += tx(' · Опасность для героя — обычная атака Огненного (×2), она входит в общий залп. Каждый ход он также поджигает до 8 занятых соседних клеток: после залпа горящие соседи-враги получают урон, равный его атаке, но сам поджог герою не вредит. Убей Огненного, чтобы прекратить будущие поджоги.', 'tileFlamingNote');
  } else {
    // Resolve only this tile's label. An eager object of translated values
    // recalculated every other label (and the weapon name) for all 36 cells.
    if (phylactery) {
      label = tx('Филактерий Лича: включи в цепочку из 3+ монет в следующем ходу, иначе Лич воскреснет', 'tilePhylacteryAria');
    } else {
      switch (cell.type) {
        case 'sword': {
          const wep = S.equipment.find(item => item.slot === 'weapon');
          label = tx('Оружие: {name}', 'tileWeaponPrefix', { name: localizedItemName(wep) }); break;
        }
        case 'arrow': label = tx('Стрела', 'tileArrow'); break;
        case 'shield': label = tx('Щит', 'tileShield'); break;
        case 'potion': label = cell.acid ? tx('Кислотное зелье', 'tilePotionAcid') : cell.mana ? tx('Зелье маны', 'tilePotionMana') : tx('Зелье', 'tilePotionHealth'); break;
        case 'coin': label = tx('Монета', 'tileCoin'); break;
        case 'chain': label = tx('Цепь', 'tileChainWild'); break;
        case 'trophy': label = tx('Трофей: рост или открытие меха без хода врагов', 'tileTrophy'); break;
        case 'ornament':
          label = cell.fortune
            ? tx('Печенька судьбы: тапни, чтобы забрать без хода врагов', 'tileFortuneCookie')
            : cell.picnicLoot
            ? hangarPicnicBoardLabel(cell.picnicLoot) + (isHangarPicnicLootCollectible(cell.picnicLoot)
              ? tx(': тапни, чтобы забрать без хода врагов', 'tileEventLootPickup') : '')
            : cell.springLoot
            ? springBoardLabel(cell.springLoot) + (isSpringLootCollectible(cell.springLoot)
              ? tx(': тапни, чтобы забрать без хода врагов', 'tileEventLootPickup') : '')
            : cell.valentineLoot
            ? valentineBoardLabel(cell.valentineLoot) + (isValentineLootCollectible(cell.valentineLoot)
              ? tx(': тапни, чтобы забрать без хода врагов', 'tileEventLootPickup') : '')
            : cell.festiveGear?.kind === 'hat'
            ? tx('Шапочка для пилота {pilot}: тапни, чтобы забрать без хода врагов', 'tileFestiveHat', { pilot: getFestivePilotNameFor(cell.festiveGear.classId) })
            : cell.festiveGear?.kind === 'garland'
              ? tx('Гирлянда для меха «{mech}»: тапни, чтобы забрать без хода врагов', 'tileFestiveGarland', { mech: CLASS_BY_ID[cell.festiveGear.classId]?.name || cell.festiveGear.classId })
              : tx('Ёлочная игрушка: тапни, чтобы забрать без хода врагов', 'tileOrnament');
          break;
        default: label = '';
      }
    }
    if (ELEMENTAL_COMBAT && ['sword', 'arrow'].includes(cell.type)) label += ' · ' + RAID_REGIONS[element].element + tx(' (×1,25 / ×1 / ×0,75 по цели)', 'tileElementMult');
    if (cell.magicSword) label += tx(', сила 5 мечей', 'tileMagicSword');
    if (cell.explosive) label += tx(', взрывное', 'tileExplosive');
    if (cell.broken) label += tx(', сломано: без награды', 'tileBroken');
  }
  if (frozen) label += tx(', заморожено', 'tileFrozen');
  if (burned) label += tx(', горит: {dmg} огненного урона в конце хода', 'tileBurning', { dmg: isSkull ? (s.fireDamage ?? (typeof s.burn === 'number' ? s.burn : baseDamage())) : (cell.fireDamage ?? (typeof cell.burn === 'number' ? cell.burn : baseDamage())) });
  if (cellEl.title !== label) {
    cellEl.title = label; cellEl.setAttribute('aria-label', label);
  }
  if (orb.parentNode !== cellEl) cellEl.appendChild(orb);
  // Remove an orb vacating this socket, never rebuild the incoming object.
  if (cellEl.childElementCount > 1) {
    for (const child of [...cellEl.children]) if (child !== orb) child.remove();
  }
  if (view.burned !== burned) {
    view.firePulseVersion = (view.firePulseVersion || 0) + 1;
    // Removing the status also cancels the transient CSS layer immediately;
    // a queued callback from the old status is rejected by the version check.
    if (!burned) orb.querySelector('.orb-fire')?.classList.remove('ignite-pop');
  }
  view.burned = burned;
  if (view.initialized && view.frozen !== frozen) {
    animateOrb(orb.querySelector('.orb-ice'), frozen
      ? [{ transform: 'scale(.15) rotate(-12deg)', opacity: 0 }, { transform: 'scale(1.06)', opacity: 1, offset: .75 }, { transform: 'scale(1)', opacity: 1 }]
      : [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.15)', opacity: 0 }], { duration: frozen ? 380 : 260, easing: 'ease-out' });
  }
  view.frozen = frozen; view.initialized = true;
}

export function renderBoard(chainOrder = []) {
  // Also covers a checkpoint reopened after the season. A missing pack alone
  // must never consume a pickup. Use a plain tile without advancing combat RNG.
  S.board?.forEach((cell, index) => {
    if (cell?.type === 'ornament' && cell.picnicLoot && isExpiredPicnicLoot(cell.picnicLoot)) {
      S.board[index] = { type: 'shield' };
    }
  });
  const board = qs('#board');
  if (!board) return;
  clearChainGestureGeometry();
  installFirePulseCleanup(board);
  if (!board.dataset.cellsReady) {
    board.innerHTML = '';
    CELL_NODES = [];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('id', 'chain-line'); svg.setAttribute('aria-hidden', 'true'); board.appendChild(svg);
    for (let i = 0; i < CELL_COUNT; i++) {
      const cellEl = document.createElement('div'); cellEl.className = 'cell'; cellEl.dataset.idx = String(i); board.appendChild(cellEl);
      CELL_NODES[i] = cellEl;
    }
    board.dataset.cellsReady = '1';
  }
  sweepStaleOrbAnimations();
  const previous = ORB_VIEWS, next = new Map(), rects = new Map();
  const keys = S.board.map(cell => cell && cell.type !== 'empty' ? orbIdentity(cell) : null);
  const nextSlotByKey = new Map();
  for (let i = 0; i < keys.length; i++) if (keys[i]) nextSlotByKey.set(keys[i], i);
  let hasAddedOrMoved = false;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k && (!previous.has(k) || previous.get(k).slot !== i)) { hasAddedOrMoved = true; break; }
  }
  // FIRST: capture ALL layout geometry before touching a single DOM node.
  // Skip expensive getBoundingClientRect() forced reflows entirely when the
  // board topology did not change (e.g. enemy volley / HP-only updates).
  const removed = [];
  for (const [key, view] of previous) {
    const newSlot = nextSlotByKey.get(key);
    if (newSlot === undefined) {
      rects.set(key, view.node.getBoundingClientRect());
      removed.push([key, view]);
    } else if (newSlot !== view.slot) {
      rects.set(key, view.node.getBoundingClientRect());
    }
  }
  const needsGeometry = removed.length > 0 || hasAddedOrMoved;
  const boardRect = needsGeometry ? board.getBoundingClientRect() : null;
  const boardClientLeft = board.clientLeft, boardClientTop = board.clientTop;
  const reducedMotion = orbReducedMotion();
  let gridFirst = null, gridColPitch = 0, gridRowPitch = 0;
  if (needsGeometry && previous.size && !reducedMotion) {
    const c0 = cellNode(0) || qs('.cell[data-idx="0"]');
    const c1 = cellNode(1) || qs('.cell[data-idx="1"]');
    const c6 = cellNode(6) || qs('.cell[data-idx="6"]');
    if (c0 && c1 && c6) {
      gridFirst = c0.getBoundingClientRect();
      gridColPitch = c1.getBoundingClientRect().left - gridFirst.left;
      gridRowPitch = c6.getBoundingClientRect().top - gridFirst.top;
    }
  }
  el('board-fx')?.querySelectorAll('.reduced-chain-hint').forEach(n => n.remove());
  clearFreshCells();
  if (removed.length) BOARD_FX.items = BOARD_FX.items.filter(item => item.kind !== 'surge' && item.kind !== 'detonate');
  // Gesture order is local presentation data captured before settlement.
  // Only actual disappearances participate: never burst a surviving target
  // or an arrow-skipped resource. Area/Rune victims have no gesture order.
  const ordered = chainOrder.filter(key => previous.has(key) && !keys.includes(key));
  // Snappy sequential pop-pop-pop cadence: 58ms/orb for short chains, tightening
  // smoothly down to 36ms on long snakes with a crisp 115ms collapse.
  const step = ordered.length > 1 ? Math.max(36, 58 - Math.max(0, ordered.length - 5) * 3) : 0;
  const corePopDur = 115;
  const delays = new Map(ordered.map((key, index) => [key, index * step]));
  const orderIdx = new Map(ordered.map((key, index) => [key, index]));
  const chainColors = ordered.length
    ? resolveChainEnergyPalette(ordered.map(k => {
        const node = previous.get(k)?.node;
        return node ? { type: node.dataset.type, acid: node.classList.contains('acid'), mana: node.classList.contains('mana'), phylactery: node.classList.contains('phylactery') } : null;
      }).filter(Boolean), !!S.runeActive)
    : (getEquippedRibbonPalette() || CHAIN_ENERGY_PALETTES.prism);
  // Per-column readiness: each column starts dropping right after all its own
  // disappearing orbs finish popping (+16ms breather), never waiting on the far side.
  const colFallDelay = Array(COLS).fill(null);
  const chainIntensity = ordered.length >= 8 ? 1.38 : ordered.length >= 5 ? 1.2 : 1.04;
  const dense = removed.length >= 12;
  let animEndMs = 0, burstEndMs = 0;
  const canAnimate = previous.size > 0 && !reducedMotion && canAnimateOrbs(board);
  if (canAnimate && ordered.length >= 2 && ensureBoardFxCanvas(boardRect)) {
    const detSegs = [];
    let detTotal = 0;
    for (let i = 1; i < ordered.length; i++) {
      const r0 = rects.get(ordered[i - 1]), r1 = rects.get(ordered[i]);
      if (!r0?.width || !r1?.width) continue;
      const x0 = r0.left - boardRect.left - boardClientLeft + r0.width / 2;
      const y0 = r0.top - boardRect.top - boardClientTop + r0.height / 2;
      const x1 = r1.left - boardRect.left - boardClientLeft + r1.width / 2;
      const y1 = r1.top - boardRect.top - boardClientTop + r1.height / 2;
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len > .5) {
        detSegs.push({
          x0, y0, x1, y1, start: detTotal, end: detTotal + len, len,
          t0: (i - 1) * step, t1: i * step,
        });
        detTotal += len;
      }
    }
    if (detSegs.length) {
      BOARD_FX.items.push({
        kind: 'detonate', segs: detSegs, total: detTotal, colors: chainColors,
        start: performance.now(), dur: (ordered.length - 1) * step + 130,
      });
      startBoardFxLoop();
    }
  }
  const burstFrag = removed.length && canAnimate ? document.createDocumentFragment() : null;
  for (const [key, view] of removed) {
    const col = typeof view.slot === 'number' ? view.slot % COLS : -1;
    const d = delays.get(key) || 0, coreDur = delays.has(key) ? corePopDur : 240;
    const doneAt = d + coreDur;
    if (col >= 0 && col < COLS) colFallDelay[col] = Math.max(colFallDelay[col] ?? 0, doneAt + 16);
    const isBoss = view.node.classList.contains('boss'), isExplosive = view.node.classList.contains('explosive');
    const idxInChain = orderIdx.get(key);
    const climax = isBoss || isExplosive || (ordered.length >= 5 && idxInChain === ordered.length - 1);
    const progress = ordered.length > 1 && idxInChain !== undefined ? idxInChain / (ordered.length - 1) : 0;
    const rgb2 = idxInChain !== undefined ? samplePaletteRgb(chainColors, (progress + 0.38) % 1) : '';
    const r = rects.get(key);
    if (canAnimate && r?.width) {
      burstEndMs = Math.max(burstEndMs, doneAt);
      animEndMs = Math.max(animEndMs, doneAt);
    }
    burstOrb(view, r, boardRect, d, coreDur, {
      intensity: chainIntensity + progress * .24,
      climax, boss: isBoss, explosive: isExplosive, dense, longChain: ordered.length >= 9,
      rgb2, progress,
      clientLeft: boardClientLeft, clientTop: boardClientTop, fragment: burstFrag,
    });
    if (typeof key === 'string' && key.startsWith('skull:')) SKULL_IMAGES.delete(Number(key.slice(6)));
  }
  if (burstFrag && burstFrag.childNodes.length) {
    const layer = ensureBoardFx();
    if (layer) layer.appendChild(burstFrag);
  }
  const fallDelay = ordered.length ? Math.max(...removed.map(([key]) => (delays.has(key) ? delays.get(key) + corePopDur : 240) + 16)) : 55;
  const incoming = Array(COLS).fill(0);
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) {
    const key = keys[r * COLS + c];
    if (!key || previous.has(key)) break;
    incoming[c]++;
  }
  // LAST: pure DOM write phase with zero post-write layout reads.
  // Target orb rects come from the pre-measured uniform 6x6 cell grid (inset 2%),
  // while interrupted moves still start at their pre-measured on-screen rect.
  const plans = [], firePulses = [];
  for (let idx = 0; idx < CELL_COUNT; idx++) {
    const key = keys[idx]; let view = key && previous.get(key);
    const wasBurned = view?.burned;
    if (key && !view) {
      const node = document.createElement('div'); node.dataset.orbId = String(++ORB_VIEW_UID);
      node.style.setProperty('--orb-phase', -(ORB_VIEW_UID * 137 % 3100) + 'ms');
      view = { node, slot: idx, initialized: false, motion: null };
    }
    const moved = previous.has(key) && view.slot !== idx;
    if (moved) view.motion?.cancel();
    renderCell(S.board[idx], idx, view);
    if (view && wasBurned === false && view.burned) {
      firePulses.push({ view, overlay: view.node.querySelector('.orb-fire'), version: view.firePulseVersion });
    }
    if (!view) continue;
    next.set(key, view);
    if (moved || !previous.has(key)) plans.push({ view, idx, old: rects.get(key), moved });
    view.slot = idx;
  }
  if (previous.size && !reducedMotion && plans.length) {
    const pitch = gridRowPitch;
    if (gridFirst && gridFirst.width) {
      const insetX = gridFirst.width * 0.02, insetY = gridFirst.height * 0.02;
      const orbW = gridFirst.width * 0.96, orbH = gridFirst.height * 0.96;
      for (const plan of plans) {
        const col = plan.idx % COLS, row = Math.floor(plan.idx / COLS);
        plan.rect = {
          left: gridFirst.left + col * gridColPitch + insetX,
          top: gridFirst.top + row * gridRowPitch + insetY,
          width: orbW,
          height: orbH,
        };
      }
    } else {
      for (const plan of plans) plan.rect = { left: 0, top: 0, width: 0, height: 0 };
    }
    // Rank falling orbs bottom-up inside each column for a natural cascade.
    const colRanks = Array.from({ length: COLS }, () => []);
    for (const plan of plans) if (plan.rect.width) colRanks[plan.idx % COLS].push(plan);
    const rankOf = new Map();
    for (const colPlans of colRanks) {
      colPlans.sort((a, b) => b.idx - a.idx);
      colPlans.forEach((plan, rank) => rankOf.set(plan, rank));
    }
    // All animate() calls stay pending until the SAME next rendering frame.
    // Never force startTime to document.timeline.currentTime here: during a
    // long input/layout task it is the PREVIOUS frame's timestamp and would
    // skip the beginning (or all) of a fall on a slow device.
    // Each orb drops individually at its own natural pace (+36ms per orb bottom-up
    // in the column), never squeezed into a fixed global time cap.
    for (const plan of plans) {
      const { view, idx, old, moved, rect } = plan;
      if (!rect.width) continue;
      const col = idx % COLS, baseColDelay = colFallDelay[col] ?? fallDelay;
      const rank = rankOf.get(plan) || 0;
      const orbDelay = baseColDelay + rank * 36;
      if (moved && old?.width) animEndMs = Math.max(animEndMs, moveOrb(view, old.left - rect.left, old.top - rect.top, false, orbDelay, pitch));
      else if (!old) {
        const row = Math.floor(idx / COLS), count = incoming[col];
        if (row < count) {
          // Incoming tiles form one rigid stack above the board: every new
          // tile starts `count` cells above the top row and falls the same
          // distance, so spacing never stretches and no tile starts inside
          // the board crossing a socket another new tile is headed to.
          // (Per-row start heights made lower tiles spawn inside the field
          // and slip through their neighbours.)
          animEndMs = Math.max(animEndMs, moveOrb(view, 0, -pitch * count, true, orbDelay, pitch));
        }
        else {
          const appearDelay = ordered.length ? baseColDelay : 0;
          if (animateOrb(view.node, [{ transform: 'scale(.72)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 260, delay: appearDelay, fill: 'both' })) {
            animEndMs = Math.max(animEndMs, appearDelay + 260);
          }
        }
      }
    }
  } else if (previous.size && orbReducedMotion() && removed.length) {
    // Static non-animated highlight on newly arrived tiles so reduced-motion
    // players clearly see what changed instead of an abrupt board swap.
    const freshCells = [];
    for (const plan of plans) {
      if (plan.moved || plan.old) continue;
      const cellEl = qs(`.cell[data-idx="${plan.idx}"]`);
      if (cellEl) { cellEl.classList.add('cell-fresh'); freshCells.push(cellEl); }
    }
    if (freshCells.length) {
      const runId = RUN_ID;
      FRESH_CELL_TIMER = setTimeout(() => {
        FRESH_CELL_TIMER = 0;
        if (runId === RUN_ID) for (const cellEl of freshCells) cellEl.classList.remove('cell-fresh');
      }, 280);
    }
  }
  if (chainOrder.length || removed.length) {
    LAST_BOARD_ANIM_END = animEndMs;
    LAST_BURST_END = burstEndMs;
    const modalWrap = el('modal');
    if (burstEndMs > 0 && !orbReducedMotion()) {
      const revealDelay = burstEndMs + 140;
      MODAL_REVEAL_AT = nowMs() + revealDelay;
      if (hasCls(modalWrap, 'show') && S?.pendingModal && !isReadOnlyModal(S.pendingModal)) {
        modalWrap.classList.add('modal-deferred');
        scheduleDeferredModalReveal(revealDelay);
      }
    } else if (hasCls(modalWrap, 'modal-deferred')) {
      revealDeferredModalNow();
    }
  }
  ORB_VIEWS = next;
  if (SKULL_IMAGES.size > 40) {
    for (const uid of [...SKULL_IMAGES.keys()]) {
      if (!next.has('skull:' + uid)) SKULL_IMAGES.delete(uid);
    }
  }
  queueFirePulses(firePulses);
  renderSelection(); renderChainLine();
}

// Rune uses row parity at CHAIN NODES, not an arbitrary polygon fill. Only
// rows 1..4 and columns 0..4 are scanned, and a right-hand boundary is needed.
// A selected node flips parity when its neighbours straddle the row's upper
// half-plane. This also handles horizontal runs without inventing crossings.
export function interiorCells(chain) {
  if (!chain || chain.length < 4 || !isAdjacent(chain[0], chain[chain.length - 1])) return [];
  const positions = new Map(chain.map((slot, index) => [slot, index]));
  const interior = [];
  for (let row = 1; row < ROWS - 1; row++) {
    const rightEdge = Math.max(-1, ...chain.filter(slot => Math.floor(slot / COLS) === row).map(slot => slot % COLS));
    let inside = false;
    for (let col = 0; col < COLS - 1 && col <= rightEdge; col++) {
      const slot = row * COLS + col;
      if (positions.has(slot)) {
        const index = positions.get(slot);
        const previous = chain[(index + chain.length - 1) % chain.length];
        const next = chain[(index + 1) % chain.length];
        const fromAbove = Math.floor(previous / COLS) < row;
        const toAbove = Math.floor(next / COLS) < row;
        if (fromAbove !== toAbove) inside = !inside;
      } else if (inside && col < rightEdge) interior.push(slot);
    }
  }
  return interior;
}

// --- классические формулы урона ---
export function baseDamage() {
  // Классика: урон = база (+Сила + 2×Урон + Ускорение) + оружие × (число мечей)

  const raw = BASE_DAMAGE + S.hero.stats.strength + 2 * S.hero.stats.damage + (hasPerk('Strong') ? 1 : 0) + (S.baseDamageBonus || 0);
  // Mortal enemy Frozen: пока он на доске, базовый урон героя усечён вдвое.
  if (clsRace() === 'Dragonkin' && hasMortalEnemy(8)) return Math.floor(raw / 2);
  return raw;
}

// Original GetScore @0x2f868: classic counts collected XP, gold and upgrade
// points plus one point per turn and 100 per skill level; Sprint divides the
// three resources by 4 (and doubles everything on a win); Pretzel uses its own
// pretzel points.
export function skillLevelPoints() {
  return (S.skills || []).reduce((sum, id) => sum + (((S.skillLevels && S.skillLevels[id]) || 1) * 100), 0);
}
export function runScore() {
  const xp = Math.round(S.hero.xpLevelCum || 0);
  const gold = Math.round(S.goldEarned || 0);
  const up = Math.round(S.upgradeEarned || 0);
  if (S.mode === 'pretzel') return Math.round(S.pretzelScore || 0);
  if (S.mode === 'sprint') {
    const base = Math.floor(xp / 4) + Math.floor(gold / 4) + Math.floor(up / 4);
    return base * (S.won ? 2 : 1);
  }
  return xp + gold + up + S.turn + skillLevelPoints();
}

// Confused flaw: no chain damage for the first five turns.
export function isEarlyGame() { return (S.turn || 0) < EARLY_TURNS; }
export function damageBlockedEarly() {

  return hasFlaw('Confused') && isEarlyGame();
}

// Pактический враг расы присутствует на доске (mortal enemy).
export function hasMortalEnemy(type) {
  if (!S || !S.board) return false;
  return S.board.some(c => c && c.type === 'skull' && c.skull && c.skull.type === type && c.skull.hp > 0);
}
export function swordDamage(swordCount) {
  if (damageBlockedEarly()) return 0;   // Confused: no damage in the first 5 turns
  // Boost Damage doubles the sword contribution, not the base damage.
  return Math.round(baseDamage() + S.hero.weaponDamage * swordCount * (S.swordBoost > 0 ? 2 : 1));
}

export function chainPreview() {
  const chain = S.selected;
  if (!chain || !chain.length) return null;
  const effective = effectiveChain(chain);
  const skulls = effective.filter(idx => S.board[idx].type === 'skull' && !isPhylacteryCell(S.board[idx]))
    .map(idx => ({ idx, skull: S.board[idx].skull }));
  const swordCount = effective.reduce((sum, idx) => sum + (S.board[idx].broken ? 0 : swordWeight(S.board[idx])), 0);
  const damage = damageBlockedEarly() ? 0
    : (skulls.length ? baseDamage() : 0) + S.hero.weaponDamage * swordCount * (S.swordBoost > 0 ? 2 : 1);
  for (const target of skulls) target.damage = primaryChainDamage(target.idx, chain, effective, damage);
  // Fractional elemental sums round ONCE in damageSkull, not per sword.
  // Keep legacy previews unchanged, including their old fractional boundary.
  const targetLethal = target => (ELEMENTAL_COMBAT ? Math.round(target.damage) : target.damage) >= target.skull.hp + Math.max(0, target.skull.def || 0);
  const lethals = skulls.filter(target => target.skull.type !== 32 && targetLethal(target));
  const phylacteries = skulls.filter(target => target.skull.type === 32 && targetLethal(target));
  // Meat Shield (Желе-Щит, type 30) outside the chain intercepts full chain damage!
  const meatShields = damage > 0
    ? columnSlots()
      .filter(idx => S.board[idx]?.type === 'skull' && !isPhylacteryCell(S.board[idx]) && S.board[idx].skull.type === 30 && !chain.includes(idx))
      .map(idx => {
        const skull = S.board[idx].skull;
        const dealt = Math.max(0, (ELEMENTAL_COMBAT ? Math.round(damage) : damage) - Math.max(0, skull.def || 0));
        return { idx, skull, damage, dealt, remHp: Math.max(0, skull.hp - dealt), lethal: dealt >= skull.hp };
      })
    : [];
  const meatShieldLethals = meatShields.filter(target => target.lethal);
  const interior = S.runeActive ? interiorCells(chain) : [];
  // Base-resource projection only: no RNG, no menu selection assumptions.
  // Extra tokens, special rewards and new Corrosive spawns are not predicted.
  const projected = { ...S, hero: { ...S.hero, stats: { ...S.hero.stats } }, board: [...S.board],
    resourceCarry: { ...S.resourceCarry }, skills: [...S.skills], skillCooldowns: { ...S.skillCooldowns } };
  const resources = collectionResult(), tokens = [], removed = new Set();
  let specialRewards = false, acid = 0, mana = 0;
  function collect(slot, allowSpecial = false) {
    const cell = S.board[slot];
    if (!cell || cell.type === 'empty' || cell.type === 'ornament' || removed.has(slot)) return;
    if (cell.type === 'skull' && (cell.skull.special || cell.skull.boss) && !allowSpecial) return;
    removed.add(slot);
    const blast = cell.type === 'skull' && cell.skull.type === 10 || cell.type === 'potion' && cell.explosive;
    if (blast) for (const next of columnSlots()) {
      if (isAdjacent(slot, next) && S.board[next].type !== 'skull') collect(next);
    }
    if (cell.broken) return;
    if (cell.type === 'skull' && (cell.skull.special || cell.skull.boss)) { specialRewards = true; return; }
    if (blast) return;
    const type = cell.type === 'skull' ? 'xp' : cell.type;
    if (!['xp', 'coin', 'shield', 'potion'].includes(type)) return;
    if (cell.type === 'potion' && cell.mana) { mana++; return; }
    tokens.push({ type, variant: cell.type === 'potion' && cell.acid ? 2 : 0 });
  }
  for (const slot of interior) collect(slot);
  const cocky = hasFlaw('Cocky') && chain.length <= 3;
  for (const slot of effective) {
    const cell = S.board[slot];
    if (cell.type === 'skull' && !isPhylacteryCell(cell)) {
      if (lethals.some(target => target.idx === slot)) collect(slot, true);
      if (S.stealActive > 0) tokens.push({ type: 'coin', variant: 0 });
    } else if (!cocky) collect(slot, true);
  }
  for (const target of meatShieldLethals) collect(target.idx, true);
  for (const slot of removed) projected.board[slot] = { type: 'empty' };
  for (const token of tokens) {
    const before = projected.hero.hp;
    const delta = addResource(token, projected);
    if (token.variant === 2) acid += before - projected.hero.hp;
    for (const key of ['xpGained', 'goldGained', 'upGained', 'armorGained', 'healGained']) resources[key] += delta[key];
  }
  const spikyDamage = damage > 0 && skulls.some(target => target.skull.type === 2) ? damage : 0;
  const burnDamage = effective.reduce((sum, idx) => {
    const cell = S.board[idx];
    if (!cell) return sum;
    const target = cell.type === 'skull' ? cell.skull : cell;
    return sum + (target.burn && !target.fireSafe ? (target.fireDamage ?? (typeof target.burn === 'number' ? target.burn : 0)) : 0);
  }, 0);
  const leechGain = S.leech > 0 && skulls.length > 0 ? Math.floor(Math.fround(damage * Math.fround(S.leech))) : 0;
  const hpAfterChainHeal = Math.min(S.hero.maxHp, projected.hero.hp + leechGain);
  const burnLethal = burnDamage > 0 && burnDamage >= hpAfterChainHeal;
  const spikyLethal = spikyDamage > 0 && (spikyDamage + burnDamage) >= hpAfterChainHeal;
  return { kind: S.chainType, count: chain.length, effectiveLength: effective.length, damage,
    swordCount, skulls, lethals, phylacteries, meatShields, meatShieldLethals, spikyDamage, spikyLethal, burnDamage, burnLethal, interior, resources, specialRewards, acid, mana };
}

export let COMBAT_SWORD_HINT_RUN_ID = -1;

export function renderChainTip(precomputedPreview = undefined) {
  const tip = el('chain-tip');
  if (!tip) return;
  const preview = precomputedPreview === undefined ? chainPreview() : precomputedPreview;
  if (el('chain-count')) el('chain-count').textContent = tx('Цепь {n}', 'chainCount', { n: preview ? preview.effectiveLength : 0 });
  if (!preview || (preview.effectiveLength < 3 && !preview.interior.length)) {
    if (preview && preview.effectiveLength === 2 && preview.skulls.length === 2 && preview.swordCount === 0 && S.turn <= 6) {
      tip.classList.add('show');
      tip.innerHTML = tx('<b>2</b> врага · <span class="chain-tip-hint">💡 Веди к мечу! Мечи и враги соединяются в одну цепь (3+)</span>', 'chainTip2Enemies');
      return;
    }
    tip.classList.remove('show'); tip.textContent = ''; return;
  }
  const parts = [], res = preview.resources;
  if (preview.swordCount || preview.skulls.length) {
    const dmgSuffix = runPilotAffinity()?.element ? tx(' (до стихий и склонности)', 'chainDmgBeforeElem') : ELEMENTAL_COMBAT ? tx(' (нейтр.)', 'chainDmgNeutral') : '';
    parts.push(tx('Урон {dmg}{suffix}', 'chainDamage', { dmg: preview.damage, suffix: dmgSuffix }));
    const phylacteryCount = preview.phylacteries?.length || 0;
    const killableCount = preview.skulls.length - phylacteryCount;
    if (killableCount > 0 || (!phylacteryCount && !(preview.meatShields?.length))) parts.push(tx('Убито {kills}/{total}', 'chainKills', { kills: preview.lethals.length, total: killableCount }));
    if (phylacteryCount > 0) parts.push(phylacteryCount === 1 ? tx('Лич → филактерий', 'chainLichOne') : tx('Лич → филактерий ×{n}', 'chainLichMany', { n: phylacteryCount }));
    if (preview.meatShields?.length) {
      const ms = preview.meatShields;
      const msKills = preview.meatShieldLethals?.length || 0;
      if (ms.length === 1) {
        const m = ms[0];
        parts.push(m.lethal
          ? tx('🛡 Бурдюк перехват: убит!', 'chainMeatKill')
          : m.dealt > 0
            ? tx('🛡 Бурдюк перехват (−{dealt} HP, ост. {rem})', 'chainMeatHit', { dealt: m.dealt, rem: m.remHp })
            : tx('🛡 Бурдюк перехват (броня {def}, урон 0)', 'chainMeatBlocked', { def: m.skull.def || 0 }));
      } else {
        parts.push(tx('🛡 Бурдюк ×{n} перехват (убито {kills}/{n})', 'chainMeatMulti', { n: ms.length, kills: msKills }));
      }
    }
    if (preview.spikyDamage > 0) {
      parts.push(preview.spikyLethal
        ? tx('<span class="chain-tip-spiky-lethal">☠️ Шипы: −{dmg} HP (убьёт!)</span>', 'chainSpikyLethal', { dmg: preview.spikyDamage })
        : tx('<span class="chain-tip-spiky">⚠️ Шипы: −{dmg} HP (мимо брони)</span>', 'chainSpikyWarn', { dmg: preview.spikyDamage }));
    }
    if (preview.skulls.length > 0 && preview.swordCount === 0 && preview.lethals.length === 0 && !phylacteryCount && !(preview.meatShields?.length)) {
      parts.push(tx('<span class="chain-tip-hint">💡 Добавь меч в цепь — урон вырастет!</span>', 'chainAddSwordHint'));
    }
  }
  if (res.armorGained) parts.push(tx('+{n} брони', 'chainArmorGain', { n: res.armorGained }));
  if (res.upGained) parts.push(`+${res.upGained} UP`);
  if (res.goldGained) parts.push(tx('+{n} золота', 'chainGoldGain', { n: res.goldGained }));
  if (res.xpGained) parts.push(`+${res.xpGained} XP`);
  if (res.healGained) parts.push(`+${res.healGained} HP`);
  if (preview.burnDamage > 0) {
    parts.push(preview.burnLethal
      ? tx('<span class="chain-tip-spiky-lethal">☠️ Ожог: −{dmg} HP (убьёт!)</span>', 'chainBurnLethal', { dmg: preview.burnDamage })
      : tx('<span class="chain-tip-spiky">🔥 Ожог: −{dmg} HP (мимо брони)</span>', 'chainBurnWarn', { dmg: preview.burnDamage }));
  }
  if (preview.acid) parts.push(`−${preview.acid} HP`);
  if (preview.mana) parts.push(tx('{n} маны', 'chainManaGain', { n: preview.mana }));
  if (preview.specialRewards) parts.push(tx('награда особых — случайная', 'chainSpecialReward'));
  if (preview.interior.length) parts.push(tx('Руна внутри: {n} (особые остаются)', 'chainRuneInterior', { n: preview.interior.length }));
  if (S.mode === 'pretzel' && preview.effectiveLength >= 3) {
    const crosses = pretzelCrossings(S.selected);
    const p = pretzelPoints(crosses);
    if (crosses > 0) {
      const mult = p.rating >= 3 ? tx(' · ЛЕГЕНДА!', 'chainPretzelLegend') : p.rating === 2 ? ' · ×3' : p.rating === 1 ? ' · ×2' : '';
      parts.unshift(tx('<span class="chain-tip-pretzel">🥨 {n} перекр. (+{pts} оч.{mult})</span>', 'chainPretzelCross', { n: crosses, pts: p.points, mult }));
    } else {
      parts.push(tx('<span class="chain-tip-hint">🥨 сделай перекрёсток ✕ по диагонали для очков</span>', 'chainPretzelHint'));
    }
  }
  if (preview.effectiveLength < 3) parts.push(tx('без хода врагов', 'chainNoEnemyTurn'));
  tip.classList.add('show');
  tip.innerHTML = tx('<b>{n}</b> клеток · {parts}', 'chainSummary', { n: preview.effectiveLength, parts: parts.join(' · ') || tx('сбор без награды', 'chainNoReward') });
  tip.title = tx('Базовые эффекты без случайных бонусов и наград особых; новое поле и выбор в меню могут изменить итог.', 'chainTipTitle');
}

export function renderSelection(precomputedPreview = undefined) {
  const selectedSet = new Set(S.selected);
  const interiorSet = S.runeActive && S.selected.length >= 3 ? new Set(interiorCells(S.selected)) : null;
  let lethalSet = null, phylacterySet = null, meatLethalSet = null, meatInterceptSet = null;
  if (S.selected.length >= 3) {
    const p = precomputedPreview === undefined ? chainPreview() : precomputedPreview;
    if (p) {
      if (p.skulls && p.skulls.length > 0) {
        if (p.lethals?.length) lethalSet = new Set(p.lethals.map(x => x.idx));
        if (p.phylacteries?.length) phylacterySet = new Set(p.phylacteries.map(x => x.idx));
      }
      if (p.meatShields?.length) {
        for (const x of p.meatShields) {
          if (x.lethal) (meatLethalSet ||= new Set()).add(x.idx);
          else (meatInterceptSet ||= new Set()).add(x.idx);
        }
      }
    }
  }
  for (let i = 0; i < CELL_COUNT; i++) {
    const node = cellNode(i);
    if (!node) continue;
    const cl = node.classList;
    cl.toggle('selected', selectedSet.has(i));
    const inRune = !!(interiorSet && interiorSet.has(i));
    cl.toggle('rune-inside', inRune);
    if (inRune) {
      const cell = S.board[i];
      cl.toggle('rune-protected', !!(cell && cell.type === 'skull' && (cell.skull.special || cell.skull.boss)));
    } else {
      cl.remove('rune-protected');
    }
    cl.toggle('lethal', !!((lethalSet && lethalSet.has(i)) || (meatLethalSet && meatLethalSet.has(i))));
    cl.toggle('phylactery-ready', !!(phylacterySet && phylacterySet.has(i)));
    cl.toggle('meat-intercept', !!(meatInterceptSet && meatInterceptSet.has(i)));
  }
}

export function renderChainLine() {
  const svg = qs('#chain-line');
  if (!svg) return;
  if (S.selected.length < 2) {
    if (svg.firstChild) svg.replaceChildren();
    svg._gradKind = '';
    return;
  }
  const board = el('board');
  const geometry = CHAIN_GESTURE_GEOMETRY?.board === board ? CHAIN_GESTURE_GEOMETRY : null;
  let bRect = null;
  const pts = S.selected.map(idx => {
    if (geometry) return geometry.line[idx] || { x: 0, y: 0 };
    const node = cellNode(idx);
    if (!node) return { x: 0, y: 0 };
    if (node.offsetWidth > 0 && node.offsetHeight > 0 && node.offsetParent === board) {
      return { x: node.offsetLeft + node.offsetWidth / 2, y: node.offsetTop + node.offsetHeight / 2 };
    }
    if (!bRect && board) bRect = board.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    return { x: rect.left - (bRect ? bRect.left : 0) + rect.width / 2, y: rect.top - (bRect ? bRect.top : 0) + rect.height / 2 };
  });
  const d = pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');
  // Build a gentle alternating quadratic wave along segments so the energy ribbon
  // looks alive instead of a plain flat stick.
  let waveD = 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      const sign = i % 2 ? 1 : -1;
      const amp = Math.min(8, len * 0.14) * sign;
      const cx = (a.x + b.x) / 2 - (dy / len) * amp;
      const cy = (a.y + b.y) / 2 + (dx / len) * amp;
      waveD += ' Q' + cx.toFixed(1) + ' ' + cy.toFixed(1) + ' ' + b.x.toFixed(1) + ' ' + b.y.toFixed(1);
    } else {
      waveD += ' L' + b.x.toFixed(1) + ' ' + b.y.toFixed(1);
    }
  }
  const ns = 'http://www.w3.org/2000/svg';
  const kind = chainPaletteKey(S.selected.map(idx => S.board[idx]).filter(Boolean), !!S.runeActive);
  let grad = svg.querySelector('#chain-energy-grad');
  let glow = svg.querySelector('path.line-glow');
  let path = svg.querySelector('path.line');
  let wave = svg.querySelector('path.line-wave');
  if (!grad || !glow || !path || !wave) {
    svg.replaceChildren();
    svg._gradKind = '';
    const defs = document.createElementNS(ns, 'defs');
    grad = document.createElementNS(ns, 'linearGradient');
    grad.setAttribute('id', 'chain-energy-grad');
    grad.setAttribute('gradientUnits', 'userSpaceOnUse');
    for (const off of ['0%', '36%', '72%', '100%']) {
      const stop = document.createElementNS(ns, 'stop');
      stop.setAttribute('offset', off);
      grad.appendChild(stop);
    }
    defs.appendChild(grad);
    svg.appendChild(defs);
    glow = document.createElementNS(ns, 'path');
    glow.setAttribute('class', 'line-glow');
    path = document.createElementNS(ns, 'path');
    path.setAttribute('class', 'line');
    wave = document.createElementNS(ns, 'path');
    wave.setAttribute('class', 'line-wave');
    svg.appendChild(glow);
    svg.appendChild(path);
    svg.appendChild(wave);
  }
  const p0 = pts[0], pn = pts[pts.length - 1];
  let gx1 = p0.x, gy1 = p0.y, gx2 = pn.x, gy2 = pn.y;
  if (Math.hypot(gx2 - gx1, gy2 - gy1) < 20) {
    gx1 = Math.min(...pts.map(p => p.x)); gy1 = Math.min(...pts.map(p => p.y));
    gx2 = Math.max(...pts.map(p => p.x)) + 1; gy2 = Math.max(...pts.map(p => p.y)) + 1;
  }
  grad.setAttribute('x1', gx1.toFixed(1)); grad.setAttribute('y1', gy1.toFixed(1));
  grad.setAttribute('x2', gx2.toFixed(1)); grad.setAttribute('y2', gy2.toFixed(1));
  const customPalette = typeof getEquippedRibbonPalette === 'function' ? getEquippedRibbonPalette() : null;
  const gradSig = customPalette ? `custom:${customPalette[0].join(',')}:${customPalette[1]?.join(',') || ''}` : kind;
  if (svg._gradKind !== gradSig) {
    svg._gradKind = gradSig;
    const palette = customPalette || CHAIN_ENERGY_PALETTES[kind] || CHAIN_ENERGY_PALETTES.prism;
    const stops = grad.children;
    for (let i = 0; i < stops.length; i++) {
      const c = palette[Math.min(palette.length - 1, i)];
      stops[i].setAttribute('stop-color', `rgb(${c[0]},${c[1]},${c[2]})`);
    }
    svg.dataset.chainKind = kind;
  }
  glow.setAttribute('d', d);
  path.setAttribute('d', d);
  wave.setAttribute('d', waveD);
  // rune: closed chain → dashed line back to the first cell
  const first = S.selected[0], last = S.selected[S.selected.length - 1];
  const needsClose = S.runeActive && S.selected.length > 3 && isAdjacent(first, last);
  let closing = svg.querySelector('path.line-close');
  if (needsClose) {
    if (!closing) {
      closing = document.createElementNS(ns, 'path');
      closing.setAttribute('class', 'line-close');
      svg.appendChild(closing);
    }
    closing.setAttribute('d', 'M' + pn.x.toFixed(1) + ' ' + pn.y.toFixed(1) + ' L' + p0.x.toFixed(1) + ' ' + p0.y.toFixed(1));
  } else if (closing) {
    closing.remove();
  }
}


// Cross-module state setters
export function set_LAST_BOARD_ANIM_END(v) { LAST_BOARD_ANIM_END = v; return LAST_BOARD_ANIM_END; }
export function inc_LAST_BOARD_ANIM_END() { return LAST_BOARD_ANIM_END++; }
export function set_DEFER_MODAL_REVEAL(v) { DEFER_MODAL_REVEAL = v; return DEFER_MODAL_REVEAL; }
export function inc_DEFER_MODAL_REVEAL() { return DEFER_MODAL_REVEAL++; }
export function set_COMBAT_SWORD_HINT_RUN_ID(v) { COMBAT_SWORD_HINT_RUN_ID = v; return COMBAT_SWORD_HINT_RUN_ID; }
export function inc_COMBAT_SWORD_HINT_RUN_ID() { return COMBAT_SWORD_HINT_RUN_ID++; }
export function set_MODAL_REVEAL_TIMER(v) { MODAL_REVEAL_TIMER = v; return MODAL_REVEAL_TIMER; }
export function inc_MODAL_REVEAL_TIMER() { return MODAL_REVEAL_TIMER++; }
export function set_PENDING_MODAL_OPEN_AUDIO(v) { PENDING_MODAL_OPEN_AUDIO = v; return PENDING_MODAL_OPEN_AUDIO; }
export function inc_PENDING_MODAL_OPEN_AUDIO() { return PENDING_MODAL_OPEN_AUDIO++; }
