// miniapp_preview/src/state_storage.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { HANGAR_PICNIC_ARTIFACT_ID, HANGAR_PICNIC_ITEM_IDS } from '../holiday_foundation/hangar_picnic.mjs';
import { SPRING_POT_IDS } from '../holiday_foundation/spring.mjs';
import { isHangarPicnicPageId } from './hangar_picnic_event.js';
import { profileStorage } from './profile_visuals.js';
import { reservedPilotCallsign } from './pilot_callsigns.js';
import { langLocale, tData, tx } from './i18n.js';
import { AFFINITY_RULES, BASE_DURABILITY, BASE_PIERCING, BOSS_EVERY_TURNS, BOSS_KEY, CELL_COUNT, CLASSES, CLASS_TRAITS, COLS, ELEMENTAL_COMBAT, ELEMENTAL_RULES, GOLD_PER_COIN, HP_PER_SHIELD_ARMOR, ITEM_KEYS, ITEM_SLOTS, RACE_INFO, RAID_ELEMENTS, RAID_REGION, RAID_REGIONS, REGULAR_SKULL_KEY, RETUNE_RULES, RUN_REGION, SHIELD_UPGRADE_POINTS, SKILL_BY_ID, SPECIAL_SKULL_KEYS, START_HP, START_MAX_ARMOR, STATS, XP_PER_SKULL, activeSkillDefinitions, applyRaidRegion, classDefinition, classLevelOf, defaultClassConfig, describeUpgradeOffer, itemSlotById, itemValue, raidAchievementAvailable, rollWeaponElement, runPilotAffinity, runSaveVersion, saveRaidAppearance, set_ELEMENTAL_COMBAT, set_RUN_REGION } from './config_data.js';
import { closeRunHistory, enqueueCloudRun, getLeaderboardPeriod, openRunHistory, renderRunHistory, scheduleActiveRunCloudSync, scheduleCloudProfileSync } from './cloud_api.js';
import { ORB_ELEMENTS, canChainSelect, getBeerSpecialSeq, getRunSpecialRoster, interiorCells, orbElementIndex, renderBoard, renderChainTip, resetOrbPresentation, runScore, setBeerSpecialSeq } from './board_combat.js';
import { clearFloatEffects, closeRetune, collectionResult, flash, hint, log, newGame, renderHUD, scheduleRunStep } from './skills_flow.js';
import { stopMaterialAudio, syncIntroMusic } from './media_haptics.js';
import { resolveChain } from './turn_resolution.js';
import { cancelTelegramExit, closeClassEditor, fadeScrollLeechLabel, inc_pickerGeneration, onPointerMove, openModal, resumeRewards, set_activeDrag, set_pickerOpen } from './modals_garage.js';
import { UPDATES_OPEN, closeGameSettings, stopGuideLoop } from './init_onboarding.js';
export let SKULL_UID = 1;
export const SKULL_IMAGES = new Map(); // uid -> cached <img> (same sprite never re-created)

export let S = null;
// Matching creates resource events; arrival is a separate, ordered pass.
// Nested blasts share the batch, so a physical cell can only pay once.
export let RESOURCE_BATCH = null;
export let AFTER_ARRIVALS = null; // serialisable next step, never a closure
export let SCHEDULED_STEP = null;
export let ACTION_TIMER = null;
export let DRAINING_ARRIVALS = false;
// Идентификатор забега: отложенные setTimeout резолва/enemy phase не должны
// попадать в новый забег после рестарта (см. newGame + resolveChain).
export let RUN_ID = 0;
export let SCROLL_LABEL_TIMER = null;
export let SCROLL_LABEL_DEADLINE = 0;

// --- DOM helpers ---------------------------------------------------------
export const el = id => document.getElementById(id);
export function qs(sel, root) { return (root || document).querySelector(sel); }
export function qsa(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }

// --- helpers -------------------------------------------------------------
// Android-compatible six-stream RNG (RandType 0..5), seedable through RAID.newGame(seed).
export const RNG_SEEDS = new Uint32Array(6);
export function seedRandom(seed) {
  for (let i = 0; i < RNG_SEEDS.length; i++) RNG_SEEDS[i] = Number(seed) >>> 0;
  // Start() calls FlushRandSeeds: advance each independent stream once.
  for (let i = 0; i < RNG_SEEDS.length; i++) RNG_SEEDS[i] = Math.imul(RNG_SEEDS[i], 16807) >>> 0;
}
export function random(stream = 1) {
  const k = Math.max(0, Math.min(5, stream | 0));
  const seed = RNG_SEEDS[k] = Math.imul(RNG_SEEDS[k], 16807) >>> 0;
  if (S && S.rngSeeds) S.rngSeeds[k] = seed;
  return (seed >>> 10) / 4194304;
}
export function randInt(min, max, stream = 1) {
  const lo = Math.min(min, max);
  const span = Math.fround(Math.abs(max - min) + 1);
  return Math.floor(Math.fround(lo + Math.fround(span * random(stream))));
}
export function chance(p, stream = 5) { return random(stream) < p; }
// Independent Mulberry32 stream. No element decision may call random/randInt,
// Math.random, render, or the cosmetic palette hash. State is saved verbatim.
export function elementRandom() {
  let word = ELEMENTAL_COMBAT.rng = (ELEMENTAL_COMBAT.rng + 0x6d2b79f5) >>> 0;
  word = Math.imul(word ^ word >>> 15, word | 1);
  word ^= word + Math.imul(word ^ word >>> 7, word | 61);
  return ((word ^ word >>> 14) >>> 0) / 4294967296;
}
export function withWeaponElement(tile, source) {
  if (ELEMENTAL_COMBAT && ['sword', 'arrow'].includes(tile.type)) {
    // An existing weapon keeps its element through sword/arrow conversions.
    // A genuinely new weapon (including a converted coin/enemy) rolls once.
    tile.element = source && ['sword', 'arrow'].includes(source.type) && RAID_ELEMENTS.includes(source.element)
      ? source.element : rollWeaponElement();
  }
  return tile;
}
export function withSkullElement(skull, source) {
  if (!ELEMENTAL_COMBAT) return skull;
  const local = RUN_REGION || RAID_REGION, index = RAID_ELEMENTS.indexOf(local);
  if (source && RAID_ELEMENTS.includes(source.element)) skull.element = source.element;
  else if (!skull.special || skull.boss) skull.element = local;
  else {
    const roll = Math.floor(elementRandom() * 10);
    skull.element = roll < 7 ? local : RAID_ELEMENTS[(index + 1 + roll - 7) % 4];
  }
  if (skull.boss) skull.secondaryElement = source?.secondaryElement
    || RAID_ELEMENTS[(RAID_ELEMENTS.indexOf(skull.element) + 1 + Math.floor(elementRandom() * 3)) % 4];
  return skull;
}
export function combatElementLabel(skull) {
  const primary = RAID_REGIONS[skull.element]?.element || '';
  return primary + (skull.boss && skull.secondaryElement ? ' + ' + RAID_REGIONS[skull.secondaryElement].element : '');
}
export function isAdjacent(i, j) {
  const r1 = Math.floor(i / COLS), c1 = i % COLS;
  const r2 = Math.floor(j / COLS), c2 = j % COLS;
  const dr = Math.abs(r1 - r2), dc = Math.abs(c1 - c2);
  return dr <= 1 && dc <= 1 && !(dr === 0 && dc === 0);
}
export function randomEmptyCells() {
  return S.board.map((c, i) => c.type === 'empty' || c.type === 'skull' ? i : -1).filter(i => i >= 0);
}

// --- state ----------------------------------------------------------------
export function newGameState() {
  return {
    board: [],
    classId: 'adventurer',       // текущий мех забега (см. CLASSES)
    classConfig: null,           // immutable next-run configuration snapshot
    historyId: '', pretzelStats: emptyPretzelStats(), achievementRun: emptyAchievementRun(),
    seed: 0, rngSeeds: [],
    mode: 'classic',             // classic | sprint | pretzel
    difficulty: 1,               // 0 Easy, 1 Normal, 2 Hard, 3 Harder
    skillLevels: {},             // skill id -> level (Sprint starts at 5)
    won: false,
    hero: {
      hp: START_HP,
      maxHp: START_HP,
      armor: START_MAX_ARMOR,
      maxArmor: START_MAX_ARMOR,
      weaponDamage: 2,
      level: 1,
      xp: 0,
      xpNext: 100,
      xpLevelCum: 0,              // cumulative XP used by score and enemy growth
      gold: 0,
      goldBox: 0,
      stats: { strength: 1, vitality: 1, luck: 1, dexterity: 1, charisma: 0, damage: 0, defense: 0 },
    },
    equipment: [], equipmentApplied: null,
    skillDurations: {}, nextTurnFlags: {}, menuCandidates: [], levelDraft: [],
    compatibilityNotices: [], scrollNativeWords: null,
    scrollPolicy: 'classic-memory-v1',
    scrollLeechLabel: { version: 1, number: 0, active: false, inFlight: false },
    refillFilter: { enabled: false, excludeSwords: false },
    skills: [],                  // active skill ids (class-unique + chosen in level-ups)
    skillCooldowns: {},         // id -> turns remaining (cooldowns may be reduced by Quicken)
    pierce: BASE_PIERCING,        // вероятность пробития брони черепа
    durability: BASE_DURABILITY,  // вероятность, что пункт брони героя не списывается
    regen: 0, blunt: 0, leech: 0, spikes: 0, quicken: 0, weaponPoison: 0,
    goldPerCoin: GOLD_PER_COIN,   // золото за монету (base + boosts)
    armorPerShield: HP_PER_SHIELD_ARMOR, // бронь за щит (base + dexterity + defense×2 + repairs)
    upgradePerShield: SHIELD_UPGRADE_POINTS, // очки upgrade bar за щит
    xpPerSkull: XP_PER_SKULL,     // опыт за черепа (base + boost XP)
    freezeNextTurn: 0, stealActive: 0,
    // Skill flags (native c234..c23b / 1433d/e / 15e72..73).
    swordBoost: 0, shieldBoost: 0, potionBoost: 0, coinBoost: 0,
    counterattack: 0, oneHealthSkulls: 0, forceCoins: 0,
    slashCombo: 0, hackCombo: 0, shockCombo: 0, aweCombo: 0,
    berserkActive: 0,            // лекарство от этого хода (Barbarian perk)
    cooldownAdjust: {},          // skill id -> extra cooldown (−1 для Cunning)
    runeActive: 0,
    runeUsedThisTurn: 0,         // замкнутая цепочка собрана этим ходом
    runeCollected: 0,            // замкнутая цепочка уже собрана
    lastStand: 0,                // полное лечение при смерти этого хода
    lastStandUsed: 0,            // Last Stand уже использован за забег
    brokenShields: 0,            // сколько щитов выпало сломанными (rogue flaw)
    baseDamageBonus: 0,           // equipment stat1: flat chain-damage bonus
    specialsPromoted: 0,
    specialsKilled: 0,            // total rewarded special collections this run
    seasonalOrnamentsDroppedThisRun: 0, // seasonal ornament/gear cells spawned during this raid
    seasonalCookiesDroppedThisRun: 0,   // seasonal fortune cookie cells spawned during this raid (same discipline, own budget)
    seasonalOrnamentKillsSinceDrop: 8,  // 7 full special kills between drops; ready on the first eligible kill
    unlocksThisRun: 0,          // claimed unlocks, not the trophy-generation limit
    trophiesThisRun: 0,         // сколько трофеев забрано за забег
    trophiesGenerated: 0,     // includes unclaimed/lost board trophies (limit 3)
    upgradeBar: 0,
    resourceCarry: { xp: 0, gold: 0, upgrade: 0 },
    collectionCounts: {},       // counts reset by MatchTiles/collection stages, not each token
    arrivals: [],               // ordered resource/healing/damage events, paused by menus
    rewardMenus: [],
    actionCommitted: false,
    turn: 0,
    skullsKilled: 0,
    swordsHits: 0,
    goldEarned: 0,
    upgradeEarned: 0,          // всего очков апгрейда за забег (для счёта)
    pretzelScore: 0,           // очки режима «Крендель» за забег
    potionsUsed: 0,
    chainCount: 0,
    maxLevel: 1,
    log: [],
    over: false,
    spawnsDone: 0,
    bossTurn: BOSS_EVERY_TURNS,
    // Original promotion counter: a new skull becomes a special/boss when
    // this reaches 0.  Starts at 50 (Zealous 49).
    promotionRemaining: 50,
    trophyRemaining: 0,      // persisted countdown, not a per-run kill target
    selected: [],
    chainType: null,
    pendingModal: null,         // null | 'level' | 'armor' | 'gold' | 'gameover'
    resolving: false,
    lastKillCount: 0,           // статистика цепочки (для Guts/Volley/Uppercut)
    killsThisTurn: 0,            // убийств за текущий ход (Vengeful)
    poison: 0,                   // урон длительного яда (Poisonous)
    usedSkillIds: {},            // одноразовые навыки (Wish) — не предлагать повторно
    _runePathSet: null,          // цепочка для uppercut / Armoured
    _chainOrder: null,           // упорядоченный путь для направления атаки Armoured
    _lastChainCells: null,       // клетки цепочки для Burn-тайля
  };
}

// --- local active-run protocol (not an Android binary import) -------------
// Only complete JS task boundaries are written. Timed actions and reward
// continuations have named steps; choices and result identities are data.
export const RUN_SAVE_KEY = 'raid:activeRun';
export const RUN_SAVE_MODES = ['classic', 'sprint', 'pretzel', 'beer'];
export const MODE_RESUME_META = {
  classic: { icon: '⚔', name: 'Не оглядываясь', short: 'Классика' },
  sprint:  { icon: '⚡', name: 'Спринт',         short: 'Спринт' },
  pretzel: { icon: '🥨', name: 'Крендель',       short: 'Крендель' },
  beer:    { icon: '◎', name: 'Вызов',          short: 'Вызов' },
};
export function normalizeRunMode(mode) { return RUN_SAVE_MODES.includes(mode) ? mode : 'classic'; }
export function saveSlotForState(st = S) {
  if (st?.beerChallenge) return 'beer';
  return normalizeRunMode(st?.mode);
}
export function saveSlotForDecoded(decoded) {
  if (decoded?.beerChallenge || decoded?.beer === true) return 'beer';
  return normalizeRunMode(decoded?.state?.mode);
}
export function runSaveKeyForMode(mode) {
  const m = normalizeRunMode(mode);
  return m === 'classic' ? RUN_SAVE_KEY : `${RUN_SAVE_KEY}:${m}`;
}
export const RUN_SAVE_LIMIT = 512 * 1024;
export const REWARD_KINDS = ['level', 'gold', 'armor'];
export const RUN_SAVE_SKIP = new Set(['selected', 'chainType', 'pendingModal', 'menuCandidates', 'levelDraft',
  'arrivals', 'rngSeeds', '_runePathSet', '_chainOrder', '_lastChainCells']);
export let RUN_SAVE_BASE;
export let SAVED_RUN = null;
export let ACTIVE_SAVE_MODE = 'classic';
export const MODE_BASES = { classic: undefined, sprint: undefined, pretzel: undefined, beer: undefined };
export const MODE_SLOTS = { classic: null, sprint: null, pretzel: null, beer: null };
export const LEGACY_SLOT_SOURCE = { classic: null, sprint: null, pretzel: null, beer: null };
export let LEGACY_RUN_REGION = false;
export let FINISHED_RECORD = null;
export let SAVE_TIMER = null;
export let SAVE_CONFLICT = false;
export let SAVE_REVISION = 0;
export let NEW_RUN_REQUEST = null;
export let RUN_SAVE_STATUS = { state: 'empty', message: 'Сохранённого забега пока нет.' };

export function saveCheck(ok) { if (!ok) throw new Error('Invalid local run'); }
export function saveNumber(value, min = 0, max = 1e12, integer = false) {
  saveCheck(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value)));
  return value;
}
export function saveObject(value, keys, required = keys) {
  saveCheck(value && typeof value === 'object' && !Array.isArray(value));
  saveCheck(Object.keys(value).every(key => keys.includes(key)) && required.every(key => Object.hasOwn(value, key)));
  return value;
}
export function saveText(value, max = 300) {
  saveCheck(typeof value === 'string' && value.length <= max && !/[<>&\u0000-\u001f]/u.test(value));
  return value;
}
export function saveArray(value, max, min = 0) { saveCheck(Array.isArray(value) && value.length >= min && value.length <= max); return value; }
export function saveBool(value) { saveCheck(typeof value === 'boolean'); return value; }
export function saveMap(value, keys, min = 0, max = 1e12, integer = false) {
  saveObject(value, keys, []);
  for (const n of Object.values(value)) saveNumber(n, min, max, integer);
  return value;
}
export function saveConfig(value, classId, retuning = false) {
  saveObject(value, ['classId', 'race', 'perks', 'flaws', 'replacements']);
  saveCheck(value.classId === classId && Object.hasOwn(RACE_INFO, value.race));
  const base = defaultClassConfig(classId);
  for (const kind of ['perks', 'flaws']) {
    saveArray(value[kind], 4, 4);
    saveCheck(value[kind][0] === base[kind][0]);
    const used = value[kind].filter(name => name !== null);
    saveCheck(used.every(name => typeof name === 'string' && Object.hasOwn(CLASS_TRAITS[kind], name)) && new Set(used).size === used.length);
  }
  saveCheck(value.perks.every((perk, i) => perk === null || value.flaws[i] !== null));
  saveArray(value.replacements, 20, 20);
  saveCheck(value.replacements[0] === null && value.replacements.every(id => id === null || typeof id === 'string' && Object.hasOwn(SKILL_BY_ID, id) && (id !== 'retune' || retuning) && !SKILL_BY_ID[id].nativeOnly));
  if (classId === 'adventurer') saveCheck(value.race === base.race && ['perks', 'flaws', 'replacements'].every(key => value[key].every(entry => entry === null)));
  // Do not revalidate against today's donor levels/editor. This is the
  // already-started run's frozen configuration, not next-run preferences.
  return value;
}
export function savedSkill(option) {
  return { kind: 'skill', id: option.id, duration: option.duration, charge: option.charge, level: option.level, upgrade: !!option.upgrade };
}
export function readSavedSkill(value, retuning = false) {
  saveObject(value, ['kind', 'id', 'duration', 'charge', 'level', 'upgrade']);
  saveCheck(value.kind === 'skill' && typeof value.id === 'string' && Object.hasOwn(SKILL_BY_ID, value.id) && (value.id !== 'retune' || retuning));
  saveNumber(value.duration, -64, 100000, true); saveNumber(value.charge, -64, 100000, true);
  saveNumber(value.level, 1, 10, true); saveBool(value.upgrade);
  return value;
}
export function savedItem(item) {
  const value = {};
  for (const key of ['slot', 'appearance', 'prefixAnchor', 'displayPrefix', 'suffixIndex', 'name', 'mods']) value[key] = item[key];
  if (item.scroll) value.scroll = savedSkill(item.scroll);
  if (item.scrollBlocked) value.scrollBlocked = true;
  return value;
}
export function readSavedItem(value, offer = false) {
  saveObject(value, ['slot', 'appearance', 'prefixAnchor', 'displayPrefix', 'suffixIndex', 'name', 'mods', ...(offer ? ['scroll', 'scrollBlocked'] : [])],
    ['slot', 'appearance', 'prefixAnchor', 'displayPrefix', 'suffixIndex', 'name', 'mods']);
  const slot = itemSlotById(value.slot); saveCheck(!!slot);
  saveNumber(value.appearance, slot.appearance[0], slot.appearance[1], true);
  for (const key of ['prefixAnchor', 'displayPrefix', 'suffixIndex']) saveNumber(value[key], -1, 10000, true);
  saveText(value.name, 160); saveMap(value.mods, ITEM_KEYS);
  if (Object.hasOwn(value, 'scroll')) { readSavedSkill(value.scroll); saveCheck(!value.scroll.upgrade); }
  if (Object.hasOwn(value, 'scrollBlocked')) saveBool(value.scrollBlocked);
  saveCheck(!(value.scroll && value.scrollBlocked));
  return value;
}
export function readSavedCell(cell, elemental) {
  saveObject(cell, ['type', 'skull', 'broken', 'mana', 'acid', 'explosive', 'magicSword', 'arrow', 'frozen', 'burn', 'fireDamage', 'fireSafe', 'stunned', 'frozenTurn', 'matched', 'appearance', 'ornamentId', 'isArtifact', 'festiveGear', 'valentineLoot', 'springLoot', 'picnicLoot', 'fortune', ...(elemental ? ['element'] : [])], ['type']);
  const weapon = ['sword', 'arrow'].includes(cell.type);
  if (elemental && weapon) saveCheck(typeof cell.element === 'string' && RAID_ELEMENTS.includes(cell.element));
  else saveCheck(!Object.hasOwn(cell, 'element'));
  saveCheck(['potion', 'skull', 'coin', 'shield', 'sword', 'arrow', 'chain', 'trophy', 'ornament'].includes(cell.type));
  for (const [key, value] of Object.entries(cell)) {
    if (key === 'type' || key === 'skull' || key === 'element') continue;
    if (key === 'ornamentId') { saveCheck(cell.type === 'ornament' && typeof value === 'string' && value.length >= 1 && value.length <= 40); continue; }
    if (key === 'isArtifact') { saveCheck(cell.type === 'ornament'); saveBool(value); continue; }
    if (key === 'festiveGear') {
      saveCheck(cell.type === 'ornament');
      saveObject(value, ['kind', 'classId']);
      saveCheck(['hat', 'garland'].includes(value.kind) && !!classDefinition(value.classId));
      continue;
    }
    // A checkpoint may outlive the season. Validate identity here, not the
    // current date, pack state or pilot unlocks; those gate pickup instead.
    if (key === 'picnicLoot' || key === 'springLoot') {
      saveCheck(cell.type === 'ornament');
      const capsule = key === 'springLoot' && value?.kind === 'capsule';
      saveObject(value, ['kind', capsule ? 'capsuleKind' : 'id', 'year']);
      saveNumber(value.year, 2000, 9999, true);
      if (key === 'picnicLoot') {
        saveCheck((value.kind === 'artifact' && value.id === HANGAR_PICNIC_ARTIFACT_ID)
          || (value.kind === 'item' && HANGAR_PICNIC_ITEM_IDS.includes(value.id))
          || (value.kind === 'page' && isHangarPicnicPageId(value.id)));
      } else if (capsule) {
        saveCheck(['pilot', 'monster'].includes(value.capsuleKind));
      } else {
        saveCheck(value.kind === 'seed' && SPRING_POT_IDS.includes(value.id));
      }
      continue;
    }
    if (key === 'valentineLoot') {
      saveCheck(cell.type === 'ornament');
      // Board cell for the February event: structural twin of festiveGear.
      saveObject(value, ['kind', 'id', 'year']);
      saveCheck(['gift', 'card'].includes(value.kind));
      const idOk = typeof value.id === 'string' && (value.kind === 'gift'
        ? /^val_[a-z0-9_]{1,40}$/.test(value.id)
        : /^val_card_(0[1-9]|1[0-9]|2[0-9])$/.test(value.id));
      saveCheck(idOk);
      saveNumber(value.year, 1000, 9999, true);
      continue;
    }
    if (key === 'fortune') { saveCheck(cell.type === 'ornament'); saveBool(value); continue; }
    if (key === 'frozenTurn') saveNumber(value, -1, 1e12, true);
    else if (key === 'burn' && typeof value === 'number' || ['fireDamage', 'appearance'].includes(key)) saveNumber(value);
    else saveBool(value);
  }
  if (cell.type === 'ornament') {
    // Old ornament/artifact saves remain unchanged; event tiles (festive gear,
    // valentine loot, fortune cookies) carry exactly one strictly validated
    // payload, never two kinds and never the artifact marker.
    const payloads = ['ornamentId', 'festiveGear', 'valentineLoot', 'springLoot', 'picnicLoot', 'fortune'].filter(k => Object.hasOwn(cell, k));
    saveCheck(payloads.length === 1);
    saveCheck(!Object.hasOwn(cell, 'isArtifact') || payloads[0] === 'ornamentId');
  }
  if (cell.type !== 'skull') { saveCheck(!Object.hasOwn(cell, 'skull')); return cell; }
  const skull = cell.skull;
  const required = ['boss', 'special', 'type', 'countdown', 'uid', 'art', 'atk', 'def', 'hp', 'maxHp', 'promotionInterval', 'enteredTurn', 'poison', ...(elemental ? ['element'] : [])];
  saveObject(skull, [...required, 'burn', 'fireDamage', 'fireSafe', 'stunned', 'frozenTurn', 'phylactery', 'lichDelay', 'promotedByBigGame', ...(elemental ? ['secondaryElement'] : [])], required);
  if (elemental) {
    saveCheck(typeof skull.element === 'string' && RAID_ELEMENTS.includes(skull.element));
    if (skull.boss) saveCheck(typeof skull.secondaryElement === 'string' && RAID_ELEMENTS.includes(skull.secondaryElement) && skull.secondaryElement !== skull.element);
    else saveCheck(!Object.hasOwn(skull, 'secondaryElement'));
  }
  for (const key of ['boss', 'special', 'fireSafe', 'stunned', 'phylactery', 'lichDelay', 'promotedByBigGame']) if (Object.hasOwn(skull, key)) saveBool(skull[key]);
  for (const key of ['atk', 'def', 'maxHp', 'fireDamage']) if (Object.hasOwn(skull, key)) saveNumber(skull[key]);
  saveNumber(skull.hp, 1); saveNumber(skull.uid, 1, 1e12, true); saveNumber(skull.type, 0, 32, true);
  for (const key of ['countdown', 'enteredTurn', 'frozenTurn']) if (Object.hasOwn(skull, key)) saveNumber(skull[key], -1, 1e12, true);
  if (skull.promotionInterval !== null) saveNumber(skull.promotionInterval, 0, 1e12, true);
  if (Object.hasOwn(skull, 'burn')) typeof skull.burn === 'boolean' ? saveBool(skull.burn) : saveNumber(skull.burn);
  saveCheck([REGULAR_SKULL_KEY, ...SPECIAL_SKULL_KEYS, BOSS_KEY].includes(skull.art));
  saveArray(skull.poison, 3, 3).forEach(n => saveNumber(n));
  return cell;
}
export function readSavedMenu(menu, retuning = false) {
  if (menu === null) return null;
  saveObject(menu, ['kind', 'choices', 'picked']); saveCheck(REWARD_KINDS.includes(menu.kind));
  const count = menu.kind === 'gold' ? 3 : 4;
  saveArray(menu.choices, count, count);
  for (const option of menu.choices) {
    if (menu.kind === 'gold') readSavedItem(option, true);
    else if (menu.kind === 'armor') {
      saveObject(option, ['slot', 'key', 'value']);
      saveCheck(!!itemSlotById(option.slot) && itemSlotById(option.slot).pool.includes(option.key));
      saveNumber(option.value, Number.MIN_VALUE);
    } else if (option?.kind === 'stat') {
      saveObject(option, ['kind', 'id']); saveCheck(STATS.some(stat => stat.id === option.id));
    } else readSavedSkill(option, retuning);
  }
  saveArray(menu.picked, menu.kind === 'level' ? 2 : 0);
  menu.picked.forEach(n => saveNumber(n, 0, count - 1, true));
  saveCheck(new Set(menu.picked).size === menu.picked.length);
  return menu;
}
export function readSavedState(data, legacyId, elemental, retuning = false) {
  const state = newGameState(), keys = Object.keys(state).filter(key => !RUN_SAVE_SKIP.has(key));
  saveCheck(data && typeof data === 'object' && !Array.isArray(data));
  // Compatible extension of released v1: keep the run and RNG; never invent
  // an average for a Pretzel run that already scored before statistics.
  if (!Object.hasOwn(data, 'historyId')) data.historyId = legacyId;
  // Pre-achievement v1 checkpoints have no evidence of past events/combos.
  if (!Object.hasOwn(data, 'achievementRun')) data.achievementRun = emptyAchievementRun();
  if (!Object.hasOwn(data, 'pretzelStats')) data.pretzelStats = data.mode === 'pretzel' && data.pretzelScore > 0 ? null : emptyPretzelStats();
  // Released checkpoints predate seasonal drop pacing; treat them as an untouched raid.
  if (!Object.hasOwn(data, 'seasonalOrnamentsDroppedThisRun')) data.seasonalOrnamentsDroppedThisRun = 0;
  if (!Object.hasOwn(data, 'seasonalCookiesDroppedThisRun')) data.seasonalCookiesDroppedThisRun = 0;
  if (!Object.hasOwn(data, 'seasonalOrnamentKillsSinceDrop')) data.seasonalOrnamentKillsSinceDrop = 8;
  saveObject(data, keys);
  for (const key of keys) {
    const value = data[key];
    if (typeof state[key] === 'number') saveNumber(value);
    else if (typeof state[key] === 'boolean') saveBool(value);
    state[key] = value;
  }
  saveCheck(!!classDefinition(state.classId) && ['classic', 'sprint', 'pretzel'].includes(state.mode));
  saveNumber(state.difficulty, 0, 3, true); saveNumber(state.seed, 0, 0xffffffff, true);
  saveNumber(state.turn, 0, 1e12, true); saveNumber(state.trophyRemaining, 0, 30, true);
  saveNumber(state.seasonalOrnamentsDroppedThisRun, 0, 3, true);
  saveNumber(state.seasonalCookiesDroppedThisRun, 0, 3, true);
  saveNumber(state.seasonalOrnamentKillsSinceDrop, 0, 8, true);
  saveCheck(!state.over && !state.won && state.scrollPolicy === 'classic-memory-v1');
  saveConfig(state.classConfig, state.classId, retuning); readHistoryId(state.historyId); readPretzelStats(state.pretzelStats);
  readAchievementRun(state.achievementRun, state.difficulty);
  const heroKeys = Object.keys(newGameState().hero);
  saveObject(state.hero, heroKeys);
  for (const key of heroKeys.filter(key => key !== 'stats')) saveNumber(state.hero[key]);
  saveNumber(state.hero.level, 1, 1e12, true);
  saveCheck(state.hero.hp <= state.hero.maxHp && state.hero.armor <= state.hero.maxArmor && state.hero.maxHp > 0);
  saveMap(state.hero.stats, Object.keys(newGameState().hero.stats));
  saveCheck(Object.keys(state.hero.stats).length === 7);
  saveArray(state.board, CELL_COUNT, CELL_COUNT).forEach(cell => readSavedCell(cell, elemental));
  const uids = state.board.filter(cell => cell.type === 'skull').map(cell => cell.skull.uid);
  saveCheck(new Set(uids).size === uids.length);
  saveArray(state.equipment, ITEM_SLOTS.length, ITEM_SLOTS.length).forEach(item => readSavedItem(item));
  saveCheck(new Set(state.equipment.map(item => item.slot)).size === ITEM_SLOTS.length);
  saveObject(state.equipmentApplied, [...ITEM_KEYS, 'health']);
  Object.values(state.equipmentApplied).forEach(n => saveNumber(n));
  const skillIds = activeSkillDefinitions(retuning).map(skill => skill.id);
  saveArray(state.skills, 4).forEach(id => saveCheck(typeof id === 'string' && skillIds.includes(id)));
  saveCheck(new Set(state.skills).size === state.skills.length);
  saveMap(state.skillLevels, skillIds, 1, 10, true);
  saveMap(state.skillCooldowns, skillIds, 0, 100000, true);
  saveMap(state.skillDurations, skillIds, -64, 100000, true);
  saveMap(state.cooldownAdjust, skillIds, -1, 0, true);
  saveObject(state.usedSkillIds, skillIds, []); Object.values(state.usedSkillIds).forEach(saveBool);
  saveMap(state.nextTurnFlags, ['runeActive', 'swordBoost', 'shieldBoost', 'potionBoost', 'coinBoost', 'berserkActive', 'stealActive', 'lastStand', 'oneHealthSkulls', 'forceCoins'], 0, 1, true);
  saveObject(state.resourceCarry, ['xp', 'gold', 'upgrade']); Object.values(state.resourceCarry).forEach(n => saveNumber(n, 0, 1));
  saveMap(state.collectionCounts, ['potion', 'xp', 'coin', 'shield', 'sword', 'arrow', 'chain', 'trophy'], 0, 0x7fffffff, true);
  saveObject(state.refillFilter, ['enabled', 'excludeSwords']); Object.values(state.refillFilter).forEach(saveBool);
  saveObject(state.scrollLeechLabel, ['version', 'number', 'active', 'inFlight']);
  saveCheck(state.scrollLeechLabel.version === 1); saveNumber(state.scrollLeechLabel.number, 0, 99999, true);
  saveBool(state.scrollLeechLabel.active); saveBool(state.scrollLeechLabel.inFlight);
  if (state.scrollNativeWords !== null) saveArray(state.scrollNativeWords, 42, 42).forEach(n => saveNumber(n, -0x80000000, 0xffffffff, true));
  saveArray(state.rewardMenus, 128).forEach(kind => saveCheck(REWARD_KINDS.includes(kind)));
  saveArray(state.log, 5).forEach(text => saveText(text, 500));
  saveArray(state.compatibilityNotices, 16).forEach(text => saveText(text, 500));
  return state;
}
export function readSavedBeerChallenge(value) {
  saveObject(value, [
    'targetTgId', 'targetHistoryId', 'targetName', 'targetScore', 'targetTurn',
    'category', 'difficulty', 'classId', 'region', 'seed', 'classConfig', 'specialRoster',
  ], ['targetTgId', 'targetHistoryId', 'targetName', 'targetScore', 'targetTurn', 'category', 'difficulty', 'classId', 'region', 'seed']);
  saveNumber(value.targetTgId, -1e15, 1e15, true);
  saveCheck(value.targetTgId !== 0);
  saveCheck(typeof value.targetHistoryId === 'string' && value.targetHistoryId.length >= 1 && value.targetHistoryId.length <= 96);
  saveCheck(typeof value.targetName === 'string' && value.targetName.length <= 120);
  saveNumber(value.targetScore, 0, 1e9, true);
  saveNumber(value.targetTurn, 1, 1e9, true);
  saveNumber(value.category, 0, 5, true);
  saveNumber(value.difficulty, 0, 3, true);
  saveCheck(!!classDefinition(value.classId));
  saveCheck(typeof value.region === 'string' && Object.hasOwn(RAID_REGIONS, value.region));
  saveNumber(value.seed, 1, 0xffffffff, true);
  if (Object.hasOwn(value, 'classConfig') && value.classConfig !== null) {
    saveCheck(typeof value.classConfig === 'object' && !Array.isArray(value.classConfig));
  }
  const roster = Object.hasOwn(value, 'specialRoster') ? saveArray(value.specialRoster, 120) : [];
  roster.forEach(n => saveNumber(n, 1, 32, true));
  return value;
}
export function decodeRunSave(raw) {
  saveCheck(typeof raw === 'string' && raw.length <= RUN_SAVE_LIMIT);
  const data = JSON.parse(raw, (key, value) => { saveCheck(!['__proto__', 'constructor', 'prototype'].includes(key)); return value; });
  saveCheck(data && data.format === 'lunapark-raid-magitech-run' && [1, 2, 3, 4].includes(data.version));
  if (data.status === 'finished') {
    if (data.beer === true) {
      saveObject(data, ['format', 'version', 'status', 'beer', 'savedAt', 'historyId', 'turn'], ['format', 'version', 'status', 'beer']);
      const savedAt = Object.hasOwn(data, 'savedAt') ? saveNumber(data.savedAt, 0, Number.MAX_SAFE_INTEGER, true) : 0;
      const historyId = Object.hasOwn(data, 'historyId') ? saveText(data.historyId, 96) : '';
      const turn = Object.hasOwn(data, 'turn') ? saveNumber(data.turn, 0, 1e12, true) : 0;
      return { status: 'finished', beer: true, savedAt, historyId, turn };
    }
    saveObject(data, ['format', 'version', 'status', 'record'], ['format', 'version', 'status']);
    if (!Object.hasOwn(data, 'record')) return null; // original v1 tombstone
    readHistoryRecord(data.record, data.version >= 3); return { status: 'finished', record: data.record };
  }
  const keys = ['format', 'version', 'status', 'revision', 'savedAt', 'build', 'state', 'rng', 'skullUid', 'menu', 'results', 'arrivals', 'next', 'leechFadeMs'];
  const elemental = data.version >= 2, retuning = data.version >= 3, affinity = data.version === 4;
  saveObject(data, [...keys, 'orbElements', 'region', 'beerChallenge', 'beerSpecialSeq', ...(elemental ? ['combat'] : [])], [...keys, ...(elemental ? ['region', 'combat'] : [])]);
  if (Object.hasOwn(data, 'beerChallenge')) {
    readSavedBeerChallenge(data.beerChallenge);
    const name = reservedPilotCallsign(data.beerChallenge.targetTgId);
    if (name) data.beerChallenge = { ...data.beerChallenge, targetName: name };
  }
  if (Object.hasOwn(data, 'beerSpecialSeq')) saveNumber(data.beerSpecialSeq, 0, 100000, true);
  if (elemental) {
    saveObject(data.combat, ['rules', 'rng', ...(affinity ? ['affinity'] : [])]);
    saveCheck(data.combat.rules === (affinity ? AFFINITY_RULES : retuning ? RETUNE_RULES : ELEMENTAL_RULES));
    saveNumber(data.combat.rng, 0, 0xffffffff, true);
    if (affinity) {
      const value = data.combat.affinity;
      saveObject(value, ['element', 'level']); saveNumber(value.level, 1, 10, true);
      saveCheck(value.element === null || value.level >= 2 && typeof value.element === 'string' && RAID_ELEMENTS.includes(value.element));
    }
  }
  if (Object.hasOwn(data, 'region')) saveCheck(typeof data.region === 'string' && Object.hasOwn(RAID_REGIONS, data.region));
  if (Object.hasOwn(data, 'orbElements')) saveArray(data.orbElements, CELL_COUNT, CELL_COUNT).forEach(n => saveNumber(n, 0, 3, true));
  saveCheck(data.status === 'active'); saveNumber(data.savedAt, 0, Number.MAX_SAFE_INTEGER, true);
  saveNumber(data.revision, 1, Number.MAX_SAFE_INTEGER, true);
  saveCheck(typeof data.build === 'string' && /^(?:[a-f0-9]{12}|source)$/.test(data.build));
  data.state = readSavedState(data.state, data.state && Object.hasOwn(data.state, 'historyId') ? null : legacyHistoryId(raw, data.savedAt), elemental, retuning);
  saveArray(data.rng, 6, 6).forEach(n => saveNumber(n, 0, 0xffffffff, true));
  saveNumber(data.skullUid, 1, 1e12, true);
  saveCheck(data.state.board.every(cell => cell.type !== 'skull' || cell.skull.uid < data.skullUid));
  readSavedMenu(data.menu, retuning);
  const results = saveArray(data.results, 2048).map(result => {
    saveObject(result, Object.keys(collectionResult())); Object.values(result).forEach(n => saveNumber(n)); return result;
  });
  const resultAt = index => { saveNumber(index, 0, results.length - 1, true); return results[index]; };
  data.state.arrivals = saveArray(data.arrivals, 2048).map(event => {
    saveObject(event, ['kind', 'result', 'token', 'amount', 'leech', 'lastStand', 'cause'], ['kind', 'result']);
    const copy = { ...event, result: resultAt(event.result) };
    if (event.kind === 'resource') {
      saveObject(event, ['kind', 'result', 'token']);
      saveObject(event.token, ['type', 'variant', 'skillSlot'], ['type', 'variant']);
      saveCheck(['potion', 'xp', 'coin', 'shield'].includes(event.token.type)); saveNumber(event.token.variant, 0, 2, true);
      if (Object.hasOwn(event.token, 'skillSlot')) saveNumber(event.token.skillSlot, 0, 3, true);
    } else {
      saveCheck(['healing', 'damage'].includes(event.kind));
      saveObject(event, ['kind', 'result', 'amount', ...(event.kind === 'healing' ? ['leech'] : ['lastStand', 'cause'])], ['kind', 'result', 'amount']);
      saveNumber(event.amount);
      if (Object.hasOwn(event, 'cause')) saveCheck([34, 35].includes(event.cause));
      for (const key of ['leech', 'lastStand']) if (Object.hasOwn(event, key)) saveBool(event[key]);
    }
    return copy;
  });
  if (data.next !== null) {
    const next = data.next;
    saveObject(next, ['phase', 'chain', 'committed', 'result'], ['phase']);
    saveCheck(['skill', 'ready', 'end-turn', 'chain', 'match-chain', 'enemy'].includes(next.phase));
    saveObject(next, next.phase === 'chain' ? ['phase', 'committed', 'result'] : next.phase === 'match-chain' ? ['phase', 'chain'] : ['phase']);
    if (next.phase === 'chain') { saveBool(next.committed); next.result = resultAt(next.result); }
    else if (next.phase === 'match-chain') {
      saveArray(next.chain, CELL_COUNT, 3).forEach(n => saveNumber(n, 0, CELL_COUNT - 1, true));
      saveCheck(new Set(next.chain).size === next.chain.length);
      saveCheck(next.chain.every((slot, i) => canChainSelect(slot, next.chain.slice(0, i), data.state.board) && (!i || isAdjacent(next.chain[i - 1], slot))));
      const effective = next.chain.filter((slot, i) => !i || data.state.board[next.chain[i - 1]].type !== 'arrow' || ['sword', 'arrow', 'skull'].includes(data.state.board[slot].type));
      saveCheck(effective.length >= 3 || data.state.runeActive > 0 && interiorCells(next.chain).length > 0);
      saveCheck(data.state.actionCommitted === (effective.length >= 3));
    }
    if (['match-chain', 'enemy'].includes(next.phase)) saveCheck(data.menu === null && !data.state.arrivals.length && !data.state.rewardMenus.length);
  }
  saveCheck(!data.state.resolving || data.next !== null);
  saveCheck(data.next === null || data.state.resolving);
  saveCheck(!data.state.scrollLeechLabel.inFlight || data.state.scrollLeechLabel.active && data.state.arrivals.some(event => event.kind === 'healing' && event.leech));
  if (data.leechFadeMs !== null) saveNumber(data.leechFadeMs, 0, 200);
  return data;
}
export function encodeRunSave() {
  const state = {};
  for (const key of Object.keys(newGameState())) if (!RUN_SAVE_SKIP.has(key)) state[key] = S[key];
  state.equipment = S.equipment.map(savedItem);
  if (S.scrollNativeWords !== null) state.scrollNativeWords = Array.from({ length: 42 }, (_, n) => S.scrollNativeWords[n]);
  const results = [], resultRef = value => {
    const old = results.indexOf(value); if (old >= 0) return old;
    results.push(value); return results.length - 1;
  };
  let next = SCHEDULED_STEP || AFTER_ARRIVALS;
  if (next?.phase === 'match-chain') next = { phase: next.phase, chain: next.snapshot?.chain || next.chain };
  else if (next?.phase === 'chain') next = { ...next, result: resultRef(next.result) };
  const arrivals = S.arrivals.map(event => ({ ...event, result: resultRef(event.result) }));
  let menu = null;
  if (REWARD_KINDS.includes(S.pendingModal)) {
    const kind = S.pendingModal;
    const choices = S.menuCandidates.map(option => kind === 'gold' ? savedItem(option)
      : kind === 'armor' ? { slot: option.slot, key: option.key, value: option.value }
      : STATS.includes(option) ? { kind: 'stat', id: option.id } : savedSkill(option));
    menu = { kind, choices, picked: kind === 'level' ? [...S.levelDraft] : [] };
  }
  const label = S.scrollLeechLabel;
  const leechFadeMs = SCROLL_LABEL_TIMER !== null ? Math.max(0, Math.min(200, SCROLL_LABEL_DEADLINE - Date.now()))
    : label.active && !label.inFlight && !SCHEDULED_STEP ? 200 : null;
  const beerExtra = S.beerChallenge ? {
    beerChallenge: {
      targetTgId: Number(S.beerChallenge.targetTgId),
      targetHistoryId: String(S.beerChallenge.targetHistoryId || ''),
      targetName: String(S.beerChallenge.targetName || ''),
      targetScore: Math.max(0, Math.round(Number(S.beerChallenge.targetScore || 0))),
      targetTurn: Math.max(1, Math.round(Number(S.beerChallenge.targetTurn || 1))),
      category: Math.max(0, Math.min(5, Number(S.beerChallenge.category ?? 1))),
      difficulty: Math.max(0, Math.min(3, Number(S.beerChallenge.difficulty ?? 1))),
      classId: String(S.beerChallenge.classId || 'adventurer'),
      region: String(S.beerChallenge.region || 'earth'),
      seed: Number(S.beerChallenge.seed || S.seed || 0) >>> 0,
      classConfig: S.beerChallenge.classConfig || null,
      specialRoster: Array.isArray(S.beerChallenge.specialRoster) ? S.beerChallenge.specialRoster.slice(0, 120) : [],
    },
    beerSpecialSeq: getBeerSpecialSeq(),
  } : {};
  return JSON.stringify({ format: 'lunapark-raid-magitech-run', version: runSaveVersion(), ...(ELEMENTAL_COMBAT ? { combat: { ...ELEMENTAL_COMBAT } } : {}), ...beerExtra, status: 'active', revision: SAVE_REVISION + 1, savedAt: Date.now(),
    build: qs('meta[name="raid-build"]')?.content || 'source', state, rng: Array.from(RNG_SEEDS), skullUid: SKULL_UID,
    menu, results, arrivals, next, leechFadeMs, orbElements: S.board.map(orbElementIndex), region: RUN_REGION || RAID_REGION });
}
export function saveStatus(state, message) {
  RUN_SAVE_STATUS = { state, message };
  const isAlert = ['unavailable', 'invalid', 'conflict'].includes(state);
  for (const id of ['picker-save-status', 'menu-save-status', 'save-status', 'run-save-status']) {
    const node = el(id); if (!node) continue;
    if (node.textContent !== message) node.textContent = message;
    if (id === 'picker-save-status') {
      if (isAlert) node.dataset.saveAlert = '1';
      else delete node.dataset.saveAlert;
    }
    if (id === 'save-status' || id === 'run-save-status') {
      const nextHidden = !isAlert;
      if (node.hidden !== nextHidden) node.hidden = nextHidden;
    }
  }
}
export function formatRunProgressShort(mode, turn) {
  return mode === 'sprint' ? `${turn}/100` : tx('х.{turn}', 'saveShortTurn', { turn });
}
export function formatSavedSummaryText() {
  const active = RUN_SAVE_MODES.map(m => MODE_SLOTS[m]).filter(Boolean);
  if (!active.length) return tx('Сохранённого забега пока нет.', 'saveEmpty');
  if (active.length === 1) return tx('Забег сохранён на устройстве · ход {turn}.', 'saveOne', { turn: active[0].state.turn });
  const parts = active.map(d => {
    const slotKey = saveSlotForDecoded(d);
    return `${MODE_RESUME_META[slotKey].icon} ${formatRunProgressShort(d.state.mode, d.state.turn)}`;
  });
  return tx('Сохранено забегов: {n} ({parts}).', 'saveMany', { n: active.length, parts: parts.join(' · ') });
}
export function syncPrimarySavedRun(preferredMode = null) {
  let pickMode = null;
  if (preferredMode && MODE_SLOTS[normalizeRunMode(preferredMode)]) {
    pickMode = normalizeRunMode(preferredMode);
  } else if (S && !S.over && MODE_SLOTS[saveSlotForState(S)]) {
    pickMode = saveSlotForState(S);
  } else {
    let bestAt = -1;
    for (const m of RUN_SAVE_MODES) {
      const slot = MODE_SLOTS[m];
      if (slot && (slot.savedAt || 0) >= bestAt) { bestAt = slot.savedAt || 0; pickMode = m; }
    }
  }
  ACTIVE_SAVE_MODE = pickMode || (S ? saveSlotForState(S) : 'classic');
  SAVED_RUN = pickMode ? MODE_SLOTS[pickMode] : null;
  RUN_SAVE_BASE = MODE_BASES[ACTIVE_SAVE_MODE];
}
export function readRunSlot(mode = null) {
  const rawByMode = {};
  for (const m of RUN_SAVE_MODES) {
    try { rawByMode[m] = profileStorage.getItem(runSaveKeyForMode(m)); }
    catch (e) { saveStatus('unavailable', tx('Хранилище браузера недоступно. Продолжить после закрытия страницы не получится.', 'saveUnavailable')); return false; }
  }
  const prevSlots = { ...MODE_SLOTS };
  for (const m of RUN_SAVE_MODES) {
    MODE_BASES[m] = rawByMode[m];
    MODE_SLOTS[m] = null;
    LEGACY_SLOT_SOURCE[m] = null;
  }
  let hadInvalid = false, invalidRequested = false;
  const reqMode = mode ? normalizeRunMode(mode) : null;
  for (const m of RUN_SAVE_MODES) {
    const raw = rawByMode[m];
    if (raw === null) continue;
    try {
      const decoded = decodeRunSave(raw);
      if (decoded?.status === 'finished') {
        if (!decoded.beer) recordFinishedRun(decoded.record);
        continue;
      }
      if (decoded?.status !== 'active') continue;
      const actualMode = saveSlotForDecoded(decoded);
      const legacyRegion = !Object.hasOwn(decoded, 'region');
      if (legacyRegion) {
        const prev = prevSlots[actualMode];
        decoded.region = prev?.state.historyId === decoded.state.historyId ? prev.region : RAID_REGION;
      }
      decoded._legacyRegion = legacyRegion;
      if (m === actualMode || !MODE_SLOTS[actualMode]) {
        MODE_SLOTS[actualMode] = decoded;
        LEGACY_SLOT_SOURCE[actualMode] = m !== actualMode ? m : null;
      }
      SAVE_REVISION = Math.max(SAVE_REVISION, decoded.revision || 0);
      // Reconcile only already-earned events from a fully validated normal backup;
      // beer challenge runs never write into normal achievement progress.
      if (!decoded.beerChallenge) {
        const earned = decoded.state.achievementRun.earned;
        if (Object.keys(earned).length) {
          ACHIEVEMENT_PENDING.set(decoded.state.historyId, { ...earned });
          flushAchievementProgress();
        }
      }
    } catch (e) {
      hadInvalid = true;
      if (!reqMode || reqMode === m) invalidRequested = true;
    }
  }
  syncPrimarySavedRun(reqMode);
  LEGACY_RUN_REGION = !!SAVED_RUN?._legacyRegion;
  if (invalidRequested && !SAVED_RUN) {
    saveStatus('invalid', tx('Сохранение повреждено или создано несовместимой версией. Оно не загружено; можно начать новый забег.', 'saveInvalid'));
    return false;
  }
  const anyActive = RUN_SAVE_MODES.some(m => !!MODE_SLOTS[m]);
  saveStatus(anyActive ? 'saved' : (hadInvalid ? 'invalid' : 'empty'),
    anyActive ? formatSavedSummaryText()
      : (hadInvalid ? tx('Сохранение повреждено или создано несовместимой версией. Оно не загружено; можно начать новый забег.', 'saveInvalid') : tx('Сохранённого забега пока нет.', 'saveEmpty')));
  return !invalidRequested || !!SAVED_RUN;
}
export function ownsRunSlot(mode = saveSlotForState(S) || ACTIVE_SAVE_MODE) {
  if (S?.dailyContract) return true;
  if (SAVE_CONFLICT) return false;
  const m = normalizeRunMode(mode);
  const key = runSaveKeyForMode(m);
  try {
    const current = profileStorage.getItem(key);
    if (MODE_BASES[m] !== undefined && current !== MODE_BASES[m]) {
      SAVE_CONFLICT = true;
      saveStatus('conflict', tx('Сохранение изменено в другой вкладке. Эта вкладка приостановлена: обнови страницу, чтобы продолжить актуальный забег.', 'saveConflict'));
      return false;
    }
    if (MODE_BASES[m] === undefined) MODE_BASES[m] = current;
    if (m === ACTIVE_SAVE_MODE) RUN_SAVE_BASE = MODE_BASES[m];
  } catch (e) { /* saveRun reports blocked storage; offline play still works. */ }
  return true;
}
export function queueRunSave() {
  clearTimeout(SAVE_TIMER);
  SAVE_TIMER = setTimeout(() => { SAVE_TIMER = null; saveRun(); }, 0);
}
export function saveRun() {
  if (!S || S.dailyContract || RESOURCE_BATCH || DRAINING_ARRIVALS || S.resolving && !AFTER_ARRIVALS && !SCHEDULED_STEP && !S.over) return false;
  const isBeer = !!S.beerChallenge;
  const m = saveSlotForState(S);
  const key = runSaveKeyForMode(m);
  if (!ownsRunSlot(m)) return false;
  let raw, decoded;
  try {
    if (!isBeer && !S.over && S.equipment.some(item => ITEM_KEYS.filter(key => itemValue(item, key) !== 0).length >= 8)) queueAchievement(72);
    if (isBeer) {
      raw = S.over
        ? JSON.stringify({ format: 'lunapark-raid-magitech-run', version: runSaveVersion(), status: 'finished', beer: true, savedAt: Date.now(), historyId: S.historyId, turn: S.turn })
        : encodeRunSave();
    } else {
      if (S.over && !FINISHED_RECORD) FINISHED_RECORD = makeHistoryRecord();
      raw = S.over ? JSON.stringify({ format: 'lunapark-raid-magitech-run', version: runSaveVersion(), status: 'finished', record: FINISHED_RECORD }) : encodeRunSave();
    }
    decoded = decodeRunSave(raw);
  } catch (e) {
    saveStatus('invalid', tx('Текущая точка не записана: состояние не прошло проверку. Предыдущее корректное сохранение не изменено.', 'saveInvalidPoint'));
    return false;
  }
  try {
    if (MODE_BASES[m] !== raw) profileStorage.setItem(key, raw);
    // If this non-classic run was originally resumed from the legacy single-slot key,
    // clear the old duplicate only when it still holds this exact run.
    if (m !== 'classic' && m !== 'beer' && LEGACY_SLOT_SOURCE[m] === 'classic') {
      try {
        const oldRaw = profileStorage.getItem(RUN_SAVE_KEY);
        const oldDecoded = oldRaw ? decodeRunSave(oldRaw) : null;
        if (oldDecoded?.status === 'active' && oldDecoded.state.historyId === S.historyId) {
          profileStorage.removeItem(RUN_SAVE_KEY);
          MODE_BASES.classic = null;
        }
      } catch (ignored) {}
      LEGACY_SLOT_SOURCE[m] = null;
    }
    MODE_BASES[m] = raw;
    MODE_SLOTS[m] = decoded?.status === 'active' ? decoded : null;
    LEGACY_RUN_REGION = false;
    syncPrimarySavedRun(m);
    if (MODE_SLOTS[m]) SAVE_REVISION = Math.max(SAVE_REVISION, MODE_SLOTS[m].revision || 0);
    const anyActive = RUN_SAVE_MODES.some(modeKey => !!MODE_SLOTS[modeKey]);
    saveStatus(anyActive ? 'saved' : 'empty',
      MODE_SLOTS[m] ? formatSavedSummaryText()
        : (anyActive ? formatSavedSummaryText() : tx('Забег завершён. Активного сохранения нет.', 'saveRunFinished')));
    if (isBeer) {
      scheduleActiveRunCloudSync();
    } else if (S.over) {
      recordFinishedRun(FINISHED_RECORD);
    } else {
      rememberAchievementProgress();
      // Avoid synchronous full-history parse+rewrite mid-animation; progress is
      // already persisted inside the active run save and flushes once the turn settles.
      if (!S.resolving) flushAchievementProgress();
      scheduleActiveRunCloudSync();
    }
    return true;
  } catch (e) {
    // Small tombstones/removal usually still work when a large write hits the
    // quota. Never leave a pre-death or pre-trophy checkpoint looking current.
    try { profileStorage.removeItem(key); MODE_BASES[m] = null; MODE_SLOTS[m] = null; syncPrimarySavedRun(); } catch (ignored) {}
    saveStatus('unavailable', tx('Не удалось сохранить забег. Разреши локальное хранилище и освободи место; до успешной записи не закрывай страницу.', 'saveWriteFail'));
    if (!isBeer) {
      if (S.over) recordFinishedRun(FINISHED_RECORD);
      else { rememberAchievementProgress(); flushAchievementProgress(); }
    }
    return false;
  }
}
export function formatSlotInfo(slot) {
  if (!slot) return null;
  const { state, savedAt } = slot;
  const slotKey = saveSlotForDecoded(slot);
  return { slot: slotKey, classId: state.classId, mode: normalizeRunMode(state.mode), difficulty: state.difficulty, turn: state.turn, hp: state.hero.hp, level: state.hero.level,
    region: Object.hasOwn(RAID_REGIONS, slot.region) ? slot.region : RAID_REGION,
    ...(slot.beerChallenge ? { beerChallenge: slot.beerChallenge } : {}),
    pendingModal: slot.menu?.kind || null, combatRules: slot.combat?.rules || 'classic-v1', savedAt };
}
export function savedRunInfo(mode = null) {
  if (MODE_BASES.classic === undefined) readRunSlot();
  if (mode) return formatSlotInfo(MODE_SLOTS[normalizeRunMode(mode)]);
  return formatSlotInfo(SAVED_RUN);
}
export function savedRunsList() {
  if (MODE_BASES.classic === undefined) readRunSlot();
  const list = [];
  for (const m of RUN_SAVE_MODES) {
    if (S && !S.over && saveSlotForState(S) === m) {
      list.push({
        slot: m, mode: normalizeRunMode(S.mode), classId: S.classId, difficulty: S.difficulty, turn: S.turn, hp: S.hero.hp, level: S.hero.level,
        region: Object.hasOwn(RAID_REGIONS, RUN_REGION) ? RUN_REGION : RAID_REGION,
        ...(S.beerChallenge ? { beerChallenge: S.beerChallenge } : {}),
        live: true, savedAt: Date.now(),
      });
    } else if (MODE_SLOTS[m]) {
      list.push({ ...formatSlotInfo(MODE_SLOTS[m]), live: false });
    }
  }
  return list;
}
export function restoreMenuChoices(menu) {
  const skill = value => ({ ...SKILL_BY_ID[value.id], skill: SKILL_BY_ID[value.id],
    duration: value.duration, charge: value.charge, level: value.level, upgrade: value.upgrade });
  if (menu.kind === 'level') return menu.choices.map(value => value.kind === 'stat' ? STATS.find(stat => stat.id === value.id) : skill(value));
  if (menu.kind === 'armor') return menu.choices.map(value => describeUpgradeOffer(value.slot, value.key, value.value));
  return menu.choices.map(value => ({ ...value, slotName: itemSlotById(value.slot).name, icon: itemSlotById(value.slot).icon,
    ...(value.scroll ? { scroll: skill(value.scroll) } : {}) }));
}
export function resumeSavedRun(mode = null) {
  if (UPDATES_OPEN) return false;
  closeGameSettings(false);
  closeRetune(false);
  const reqMode = mode ? normalizeRunMode(mode) : null;
  if (!readRunSlot(reqMode)) return false;
  const data = reqMode ? MODE_SLOTS[reqMode] : SAVED_RUN;
  if (!data) return false;
  ACTIVE_SAVE_MODE = saveSlotForDecoded(data);
  SAVED_RUN = data;
  RUN_SAVE_BASE = MODE_BASES[ACTIVE_SAVE_MODE];
  LEGACY_RUN_REGION = !!data._legacyRegion;
  RUN_ID++; SAVE_CONFLICT = false; NEW_RUN_REQUEST = null; FINISHED_RECORD = null;
  resetOrbPresentation();
  clearFloatEffects();
  stopMaterialAudio();
  cancelTelegramExit(false);
  clearTimeout(ACTION_TIMER); clearTimeout(SAVE_TIMER); clearTimeout(SCROLL_LABEL_TIMER);
  ACTION_TIMER = SAVE_TIMER = SCROLL_LABEL_TIMER = null; SCROLL_LABEL_DEADLINE = 0;
  SCHEDULED_STEP = AFTER_ARRIVALS = RESOURCE_BATCH = null; DRAINING_ARRIVALS = false;
  set_activeDrag(false); window.removeEventListener?.('pointermove', onPointerMove);
  closeRunHistory();
  S = data.state;
  if (data.beerChallenge) {
    S.beerChallenge = Object.freeze({
      ...data.beerChallenge,
      specialRoster: Object.freeze(Array.isArray(data.beerChallenge.specialRoster) ? data.beerChallenge.specialRoster.slice(0, 120) : []),
    });
    setBeerSpecialSeq(data.beerSpecialSeq || 0);
  } else {
    setBeerSpecialSeq(0);
  }
  set_ELEMENTAL_COMBAT(data.combat ? { ...data.combat } : null);
  if (runPilotAffinity()) Object.freeze(ELEMENTAL_COMBAT.affinity);
  // Released v1 checkpoints without region use the profile's appearance once;
  // all subsequent checkpoints pin it independently from next-run preferences.
  set_RUN_REGION(data.region ?? RAID_REGION);
  // Resuming a pinned run must not repaint the next-run preference either.
  applyRaidRegion(S.beerChallenge ? (data.region ?? RAID_REGION) : RAID_REGION, { keepPreference: true });
  if (!ELEMENTAL_COMBAT && data.orbElements) S.board.forEach((cell, idx) => ORB_ELEMENTS.set(cell, data.orbElements[idx]));
  if (!S.beerChallenge) syncClassAchievements();
  S.rngSeeds = [...data.rng]; RNG_SEEDS.set(data.rng); SKULL_UID = data.skullUid; SKULL_IMAGES.clear();
  for (const key of ['perks', 'flaws', 'replacements']) Object.freeze(S.classConfig[key]); Object.freeze(S.classConfig);
  S.equipment = S.equipment.map(item => ({ ...item, slotName: itemSlotById(item.slot).name, icon: itemSlotById(item.slot).icon }));
  closeClassEditor(false); set_pickerOpen(false); inc_pickerGeneration();
  stopGuideLoop();
  for (const id of ['class-picker', 'modal', 'menu-modal', 'help-modal', 'beginner-guide', 'restart-modal']) el(id)?.classList.remove('show');
  const board = el('board'); if (board) { board.innerHTML = ''; delete board.dataset.cellsReady; }
  renderBoard(); renderHUD(); renderChainTip();
  const logNode = el('log'); if (logNode) logNode.innerHTML = S.log.map(text => `<div>${text}</div>`).join('');
  if (data.leechFadeMs !== null) fadeScrollLeechLabel(data.leechFadeMs);
  if (data.next && ['match-chain', 'enemy'].includes(data.next.phase)) scheduleRunStep(data.next, data.next.phase === 'match-chain' ? 420 : 550);
  else {
    AFTER_ARRIVALS = data.next;
    if (data.menu) { S.levelDraft = [...data.menu.picked]; openModal(data.menu.kind, restoreMenuChoices(data.menu)); }
    else resumeRewards();
  }
  syncIntroMusic();
  if (saveRun()) saveRaidAppearance();
  return true;
}

// --- local records / class statistics (one atomic profile value) ----------
// Gameplay RNG never creates IDs or sorts records. Receipts make retrying the
// terminal checkpoint idempotent; they are not a cross-tab transaction/lock.
export const RUN_HISTORY_KEY = 'raid:history';
export const RUN_HISTORY_LIMIT = 256 * 1024;
export const SCORE_TYPES = ['Классика · Лёгкий', 'Классика · Обычный', 'Классика · Сложный', 'Классика · Кошмар', 'Спринт', 'Крендель'];
export let HISTORY_NONCE = 0;
export let HISTORY_PENDING = null;
export let HISTORY_FOCUS = null;
export let HISTORY_OPEN = false;
export let HISTORY_STATUS = { state: 'empty', message: 'Рекордов пока нет. Они появятся после завершённого забега.' };

// Local achievements: own catalogue/UI and event ledger. Conditions/numbers:
// coolking70/DungeonRaid a708df8, spec 06 (A1/45 intentionally unresolved).
// Native percentages, NOT points/rewards. Easy suppresses everything but 67.
export const ACHIEVEMENT_PENDING = new Map();
export let ACHIEVEMENT_TIMER = null;
export let CHAIN_REFILL = null;
export const ACHIEVEMENT_RACES = ['Elf', 'Dwarf', 'Sauren', 'Faun', 'Orc', 'Halfling', 'Werewolf', 'Dragonkin', 'Changeling'];
export const ACHIEVEMENTS = [null];
export function initAchievementsCatalog() {
  for (let id = 1; id <= 9; id++) {
    const cls = CLASSES.find(entry => entry.native === id);
    ACHIEVEMENTS[id] = { title: `Мех «${cls.name}»`, description: `Открыть мех «${cls.name}» трофеем.` };
    ACHIEVEMENTS[id + 9] = { title: RACE_INFO[ACHIEVEMENT_RACES[id - 1]].name,
      description: `Поднять до уровня меха 5 мех с этим родным пилотом. Выбранный в редакторе пилот не учитывается.` };
    ACHIEVEMENTS[id + 18] = { title: `Мастер: ${cls.name}`, description: `Довести мех «${cls.name}» до уровня 10.` };
  }
  [
  ['Все мастера', 'Довести все девять мехов, кроме Авантюриста, до уровня меха 10.'],
  ['Первые открытия', 'Достичь уровня героя 5.'],
  ['Опытный герой', 'Достичь уровня героя 10.'],
  ['Героический путь', 'Достичь уровня героя 25.'],
  ['Легенда рейда', 'Достичь уровня героя 50.'],
  ['На вершине', 'Достичь уровня героя 100.'],
  ['Острый конец', 'Урон отражённых шипов должен опустить HP строго ниже нуля, до проверки Последнего рубежа.'],
  ['Поджаренный', 'Урон горящих клеток цепочки должен опустить HP строго ниже нуля, до спасения.'],
  ['Отравленный герой', 'Урон ядом героя должен опустить HP строго ниже нуля, до спасения.'],
  ['Растворённый', 'Кислотное зелье должно опустить HP строго ниже нуля, до спасения.'],
  ['Непредвиденный поворот', 'Нестабильный — смертный враг пилота «Тактик» — обновляет поле без мечей.'],
  ['Приятного аппетита', 'Пожиратель действительно уменьшает положительный параметр выбранной вещи.'],
  ['Немезида', 'Дойти до HP ≤ 0, пока на поле есть смертный враг выбранного пилота. Последний рубеж может спасти.'],
  ['Уже тесно', 'Когда появляется новый особый враг, на поле уже должно быть не меньше трёх особых, включая боссов.'],
  ['Не дотронешься', 'Пилотом «Проломщик» собрать Хаотического — смертного врага этого пилота — с наградой особого.'],
  ['Ответный укол', 'Убить Острого врага шипами при блокировании. Контратака не считается.'],
  ['Джекпот', 'Собрать Золотого с наградой особого, не дать ему уйти по таймеру.'],
  ['Я всё вижу', 'Убить Невидимого с наградой особого врага (на сложности Нормальный и выше).'],
  ['Жажда битвы', 'Получить награду за 100 особых врагов. За каждого — 1%.'],
  ['Всего лишь царапина', 'Пилотом «Биохимик» добить ядом 50 врагов в конце хода. За каждого — 2%.'],
  ['Удар снизу', 'Пилотом «Проломщик» убить 50 врагов прямым апперкотом снизу вверх по вертикали. За каждого — 2%.'],
  ['Останься и послушай', 'Пилотом «Снабженец» купить и применить 50 свитков, прикреплённых к вещам. За каждый — 2%.'],
  ['Ещё жив', 'Пилотом «Выживальщик» 20 раз поднять HP до четверти максимума при повышении уровня героя. За лечение — 5%.'],
  ['Время молота', 'Пилотом «Штурмовик» 50 раз успешно оглушить пережившую прямой удар цель. За успех — 2%.'],
  ['Чем они больше', 'Пилотом «Бронник» 10 раз убить одной цепочкой не менее 15 врагов и улучшить доспех. За цепь — 10%.'],
  ['Ещё один пал', 'Пилотом «Перехватчик» собрать Калечением 50 обычных врагов с HP ниже их защиты. За каждого — 2%.'],
  ['Пламя дракона', 'Пилотом «Термит» 50 раз добить врага огнём в конце хода. Источник огня может быть любым. За каждого — 2%.'],
  ['Слёзы под дождём', 'Пилотом «Тактик» 50 раз урвать «Хоть шерсти клок...» с особого врага и зарядить навык. За каждый — 2%.'],
  ['Снайпер', 'Убить особого на конце цепочки после пропуска стрелой: стрела за два узла до цели, разница по строке или столбцу больше 1.'],
  ['Что не убивает', 'Пилотом «Бронник» совершить атаку с 15+ прямыми убийствами в том же ходу после Мазохизма.'],
  ['Мастер Руны', 'Руной собрать внутри больше клеток, чем эффективных узлов в её контуре. Особые внутри не считаются.'],
  ['Ожерелье', 'Провести цепочку по всем 36 клеткам и собрать хотя бы одну цепную клетку.'],
  ['Чистая строка', 'Одним Рассечением собрать строку из шести обычных врагов.'],
  ['Вернулся с того света', 'Последний рубеж должен действительно спасти при HP ≤ 0.'],
  ['Предчувствие', 'Под Ловушкой создать особого врага с 1 HP.'],
  ['Шок и трепет', 'В одном окне до конца хода применить Рассечение, Огненный шар, Рывок и сбор всей доски (Желание либо связка Рассечения со Взломом). Это не навыки Шок и Благоговение.'],
  ['Загадай желание', 'Применить Желание, когда на поле не менее 20 обычных врагов.'],
  ['Храбрый беглец', '100 раз применить Телепорт при наличии хотя бы одного особого врага. За применение — 1%, не за число врагов.'],
  ['Сафари', 'Особый, созданный Крупной дичью, должен действительно превратиться в трофей. Просто убийство или подбор другого трофея не считаются.'],
  ['Миссия завершена', 'Завершить забег смертью или победой в Спринте. Доступно и на Лёгком; рестарт не считается.'],
  ['Вокруг света', 'Провести цепочку из всех 20 клеток по границе поля.'],
  ['Золотоискатель', 'Одной цепочкой собрать поле из 36 монет без пропущенных стрелой узлов.'],
  ['Трагический герой', 'На «Кошмаре» достичь уровня героя 10 с одним пассивом и четырьмя изъянами в замороженной конфигурации забега.'],
  ['Проще простого', 'На «Кошмаре» достичь уровня героя 5, не имея ни одного надетого навыка в этот момент.'],
  ['Вооружён и опасен', 'При записи активного забега иметь на одной надетой вещи не менее восьми ненулевых параметров. Предложения магазина не считаются.'],
  ['Собиратель обломков', 'Собрать 100 сломанных клеток. За каждую — 1%; награда ресурсом не нужна.'],
  ['Просто шучу', 'После подтверждённой цепи заполнить более девяти клеток, причём все новые клетки должны занять враги.'],
  ['Вот это крендель', 'Провести цепочку с шестью или более повторными диагональными пересечениями. В любом режиме.'],
  ['Выживший', 'Действительно победить в Спринте на 100-м ходу; смертельный яд в конце хода отменяет победу.'],
  ['Легенда Кренделя', 'В режиме Крендель провести цепь с очками и не менее чем 15 пересечениями.'],
  ].forEach(([title, description], index) => { ACHIEVEMENTS[index + 28] = { title, description }; });
}

export function emptyAchievementRun() { return { version: 1, earned: {}, combo: 0, masochism: false }; }
export function emptyAchievementHistory() { return { version: 1, progress: {}, runs: [] }; }
export function readAchievementMap(value, difficulty = 1) {
  saveObject(value, Array.from({ length: 77 }, (_, i) => String(i + 1)), []);
  for (const [key, amount] of Object.entries(value)) {
    saveCheck(difficulty !== 0 || key === '67');
    saveNumber(amount, 1, 100, true);
  }
}
export function readAchievementRun(value, difficulty) {
  saveObject(value, ['version', 'earned', 'combo', 'masochism']); saveCheck(value.version === 1);
  readAchievementMap(value.earned, difficulty); saveNumber(value.combo, 0, 15, true); saveBool(value.masochism);
}
export function readAchievementHistory(value) {
  saveObject(value, ['version', 'progress', 'runs']); saveCheck(value.version === 1); readAchievementMap(value.progress);
  const ids = [];
  saveArray(value.runs, 64).forEach(run => {
    saveObject(run, ['id', 'earned']); ids.push(readHistoryId(run.id)); readAchievementMap(run.earned);
    saveCheck(Object.entries(run.earned).every(([id, amount]) => amount <= (value.progress[id] || 0)));
  });
  saveCheck(new Set(ids).size === ids.length);
}
export function queueAchievement(id, amount = 100) {
  if (!S?.classConfig || S.over || !ACHIEVEMENTS[id] || !Number.isInteger(amount) || amount <= 0 || S.difficulty === 0 && id !== 67) return;
  const earned = S.achievementRun.earned;
  earned[id] = Math.min(100, (earned[id] || 0) + amount);
}
export function syncClassAchievements() {
  if (!S?.classConfig || S.over) return;
  for (const cls of CLASSES) {
    if (!cls.native || !classLevelOf(cls.id)) continue;
    queueAchievement(cls.native);
    if (classLevelOf(cls.id) >= 5) queueAchievement(10 + ACHIEVEMENT_RACES.indexOf(cls.race));
    if (classLevelOf(cls.id) === 10) queueAchievement(cls.native + 18);
  }
  if (CLASSES.filter(cls => cls.native).every(cls => classLevelOf(cls.id) >= 10)) queueAchievement(28);
}
export function achievementCombo(bit) {
  S.achievementRun.combo |= bit;
  if (S.achievementRun.combo === 15) queueAchievement(63);
}
export function checkPromotionAchievement(newSkull) {
  // Refilling columns can temporarily contain the same moved object twice.
  // Count distinct enemy identities, never those transient duplicate slots.
  const ids = new Set(S.board.filter(cell => cell?.type === 'skull' && !cell.matched && cell.skull.type > 0).map(cell => cell.skull.uid));
  if (newSkull?.type > 0) ids.add(newSkull.uid);
  if (ids.size > 2) queueAchievement(41);
}
export function noteChainRefill(cell) {
  if (CHAIN_REFILL) { CHAIN_REFILL.total++; if (cell.type === 'skull') CHAIN_REFILL.skulls++; }
  return cell;
}
export function isEdgeSlot(idx) { return idx % COLS === 0 || idx % COLS === COLS - 1 || idx < COLS || idx >= CELL_COUNT - COLS; }
export function hasPendingProgress() { return !!HISTORY_PENDING || ACHIEVEMENT_PENDING.size > 0; }
export let ACHIEVEMENT_FLUSHED_ID = '', ACHIEVEMENT_FLUSHED_SIG = '';
export function rememberAchievementProgress(force = false) {
  if (!S || S.over) return;
  if (!Object.keys(S.achievementRun.earned).length) return;
  const sig = JSON.stringify(S.achievementRun.earned);
  if (!force && S.historyId === ACHIEVEMENT_FLUSHED_ID && sig === ACHIEVEMENT_FLUSHED_SIG) return;
  ACHIEVEMENT_PENDING.set(S.historyId, { ...S.achievementRun.earned });
}
export function isCompletedHistory(data, id) { return data.completed.includes(id) || data.records.some(rows => rows.some(row => row.id === id)); }
export function mergeAchievementProgress(data, id, earned) {
  if (isCompletedHistory(data, id)) return false;
  const history = data.achievements, before = JSON.stringify(history);
  let receipt = history.runs.find(run => run.id === id);
  if (!receipt) { receipt = { id, earned: {} }; history.runs.push(receipt); }
  for (const [key, total] of Object.entries(earned)) {
    const old = receipt.earned[key] || 0, progress = history.progress[key] || 0;
    if (total > old) history.progress[key] = Math.min(100, progress + total - old);
    receipt.earned[key] = Math.max(old, total);
  }
  // Saturated percentages need no per-run receipts. The bounded journal is
  // replay protection for normal save/resume, not against manual rollback.
  for (const run of history.runs) for (const key of Object.keys(run.earned)) if (history.progress[key] === 100) delete run.earned[key];
  history.runs = history.runs.filter(run => Object.keys(run.earned).length).slice(-64);
  return before !== JSON.stringify(history);
}
export function flushAchievementProgress() {
  if (!ACHIEVEMENT_PENDING.size) return true;
  if (!ownsRunSlot()) { historyStatus('conflict', tx('Достижения не записаны: сохранение изменилось в другой вкладке. Обнови страницу.', 'achConflictTab')); return false; }
  const stored = readRunHistory(); if (!stored) return false;
  const data = stored.data, before = { ...data.achievements.progress };
  let changed = false;
  try {
    for (const [id, earned] of ACHIEVEMENT_PENDING) { readAchievementMap(earned); changed = mergeAchievementProgress(data, id, earned) || changed; }
    if (changed) {
      data.revision++;
      const raw = JSON.stringify(data); decodeRunHistory(raw);
      if (profileStorage.getItem(RUN_HISTORY_KEY) !== stored.raw) {
        historyStatus('conflict', tx('История изменилась в другой вкладке. Нажми «Повторить запись»; прогресс пока остаётся в сохранении забега.', 'achConflictRetry')); return false;
      }
      profileStorage.setItem(RUN_HISTORY_KEY, raw);
    }
    if (S && !S.over && ACHIEVEMENT_PENDING.has(S.historyId)) {
      ACHIEVEMENT_FLUSHED_ID = S.historyId;
      ACHIEVEMENT_FLUSHED_SIG = JSON.stringify(ACHIEVEMENT_PENDING.get(S.historyId));
    }
    ACHIEVEMENT_PENDING.clear(); announceAchievements(before, data.achievements.progress);
    if (!HISTORY_PENDING) historyStatus('saved', tx('Достижения сохранены в этом браузере.', 'achSaved'));
    return true;
  } catch (e) { historyStatus('unavailable', tx('Достижения пока не записаны в профиль. Разреши хранилище и нажми «Повторить запись». До этого не заменяй сохранённый забег.', 'achUnavailable')); return false; }
}
export function announceAchievements(before, after) {
  const unlocked = Object.keys(after).filter(id => after[id] === 100 && before[id] !== 100);
  const node = el('achievement-notice'); if (!unlocked.length || !node) return;
  clearTimeout(ACHIEVEMENT_TIMER);
  const list = unlocked.slice(0, 2).map(id => ACHIEVEMENTS[id].title).join(' · ');
  const more = unlocked.length > 2 ? tx(' · ещё {n}', 'achToastMore', { n: unlocked.length - 2 }) : '';
  node.textContent = tx('Достижение: {list}{more}', 'achToast', { list, more });
  node.hidden = false;
  ACHIEVEMENT_TIMER = setTimeout(() => { node.hidden = true; }, 5000);
}
export function getLocalAchievements() {
  const data = readRunHistory()?.data; if (!data) return null;
  const catalog = ACHIEVEMENTS.slice(1).map((entry, index) => ({ id: index + 1, ...entry, available: raidAchievementAvailable(index + 1),
    progress: data.achievements.progress[index + 1] || 0, unlocked: data.achievements.progress[index + 1] === 100 }));
  return { catalog, unlocked: catalog.filter(entry => entry.unlocked).length, available: catalog.filter(entry => entry.available).length, total: 77 };
}
export const HISTORY_SECTION_META = Object.freeze({
  records: {
    title: 'Рекорды',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v4a5 5 0 0 1-10 0V4Zm-3 1h3v3a3 3 0 0 1-3-3Zm16 0h-3v3a3 3 0 0 0 3-3ZM12 13v4m-4 3h8m-6 0 1-3h2l1 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    rules: '<b>Правила записи:</b> сохраняются до 10 лучших результатов в каждой категории (4 сложности классики, Спринт и Крендель). Запись идёт по завершении забега, а лучшие рекорды автоматически отправляются в общий топ.',
  },
  leaderboard: {
    title: 'Общий топ',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3.8 12h16.4M12 3.5c2.5 2.4 3.8 5.2 3.8 8.5s-1.3 6.1-3.8 8.5c-2.5-2.4-3.8-5.2-3.8-8.5s1.3-6.1 3.8-8.5Z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    rules: '<b>Общий топ игроков:</b> по одному лучшему результату от каждого игрока в каждой из 6 категорий — за <b>день</b>, <b>неделю</b> или <b>всё время</b>. Нажми <b>«Лучше!»</b> на чужом рекорде, чтобы сыграть точно тот же сид и мех в режиме «Подержи моё пиво».',
  },
  challenges: {
    title: 'Вызовы недели',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 17.5 3 6V3h3l11.5 11.5M14.5 6.5 18 3h3v3l-3.5 3.5M13 19l6-6M16 16l4 4m-1 1 2-2M5 14l4 4m-2-1-3 3m-1-1 2 2"/></g></svg>',
    rules: '<b>Режим «Подержи моё пиво»:</b> нажми <b>«Лучше!»</b> в Общем топе и обгони чужой рекорд на том же сиде, локации, порядке особых врагов и мехе (мех выдаётся в аренду). Забег-вызов сохраняется в отдельный слот <b>«Вызов»</b> в Гараже (можно прерваться и продолжить позже). Каждый уникальный побитый рекорд даёт +1 победу за неделю (Пн–Вс UTC). Топ-3 недели получают золотую, серебряную или бронзовую боевую рамку меха на всю следующую неделю. Забеги-вызовы не меняют Общий топ и обычные сохранения.',
  },
  classes: {
    title: 'Статистика мехов',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 6.5V12c0 4.5 3 7.6 7 9 4-1.4 7-4.5 7-9V6.5L12 3Zm-3 7.5h6M9.5 14h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    rules: '<b>Статистика мехов:</b> учитываются только завершённые забеги (включая Лёгкий). Убийства — прямые атаки мечами и стрелами (без Руны, яда и Калечения). Лучшие рекорды показаны для «Нормы», «Сложного» и «Кошмара».',
  },
  achievements: {
    title: 'Достижения',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.4 5 5.6.7-4.1 3.8 1 5.5L12 15.8l-4.9 2.7 1-5.5L4 9.2l5.6-.7Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    rules: '<b>Достижения:</b> доступны все 77 достижений каталога (все 4 сложности, Спринт и Крендель; на Лёгком — только «Миссия завершена»). Прогресс копится между забегами до 100% и сохраняется в облаке.',
  },
});
export const HISTORY_METRIC_ICONS = Object.freeze({
  xp: '<svg class="hr-ico hr-ico-xp" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 9.9 5.6 14.3 6.2 11 9.2 11.9 13.6 8 11.4 4.1 13.6 5 9.2 1.7 6.2 6.1 5.6Z" fill="currentColor"/></svg>',
  gp: '<svg class="hr-ico hr-ico-gp" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="8" r="2.4" fill="currentColor"/></svg>',
  up: '<svg class="hr-ico hr-ico-up" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8 13.2 4v4c0 3.1-2.1 5.3-5.2 6.3C4.9 13.3 2.8 11.1 2.8 8V4Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 5.2v5.4M5.8 7.5 8 5.2l2.2 2.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cross: '<svg class="hr-ico hr-ico-cross" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  sword: '<svg class="hr-ico hr-ico-sword" viewBox="0 0 16 16" aria-hidden="true"><path d="M12.8 2.4 6 9.2M4.3 7.7l4 4M3.2 12.8l2.2-2.2M10.4 2.4h2.4v2.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  runs: '<svg class="hr-ico hr-ico-runs" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 13V3.4h7.4l-1.6 2.8 1.6 2.8H3.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
});

export function renderAchievements(body, progress) {
  const unlockedCount = Object.values(progress).filter(amount => amount === 100).length;
  const totalAvail = 77;
  const pct = Math.round((unlockedCount / totalAvail) * 100);
  const overview = document.createElement('div');
  overview.className = 'ach-overview';
  overview.innerHTML = `<div class="ach-overview-row"><span class="ach-overview-label">${tx('Открыто <strong>{unlocked}</strong> из {total}', 'achOverview', { unlocked: unlockedCount, total: totalAvail })}</span><span class="ach-overview-pct">${pct}%</span></div><div class="ach-overview-bar" aria-hidden="true"><span style="width:${pct}%"></span></div>`;
  body.appendChild(overview);
  const filter = el('achievement-filter')?.value || 'all';
  let shown = 0;
  ACHIEVEMENTS.forEach((entry, id) => {
    if (!entry) return;
    const amount = progress[id] || 0, available = raidAchievementAvailable(id);
    if (filter === 'unlocked' && amount !== 100 || filter === 'pending' && (!available || amount === 100) || filter === 'unavailable' && available) return;
    const card = document.createElement('article');
    card.className = 'history-record achievement-record' + (amount === 100 ? ' unlocked' : '') + (!available ? ' unavailable' : '');
    card.dataset.achievementId = String(id);
    const badge = document.createElement('span');
    badge.className = 'ach-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = amount === 100 ? '✓' : available ? '◇' : '×';
    const content = document.createElement('div');
    content.className = 'ach-content';
    const head = document.createElement('div');
    head.className = 'ach-head';
    const title = document.createElement('h4');
    title.textContent = entry.title;
    const status = document.createElement('span');
    status.className = 'achievement-progress';
    status.textContent = !available ? tx('Скрыто', 'achHidden') : amount === 100 ? '100%' : `${amount}%`;
    head.append(title, status);
    const description = document.createElement('p');
    description.className = 'ach-desc';
    description.textContent = !available
      ? (id === 45 ? tx('Условие не подтверждено в этой сборке.', 'achUnconfirmed') : tx('{desc} (требуется 4-я сложность)', 'achNeedsNightmare', { desc: entry.description }))
      : entry.description;
    content.append(head, description);
    if (available) {
      const bar = document.createElement('progress'); bar.max = 100; bar.value = amount;
      bar.setAttribute('aria-label', entry.title + ': ' + amount + '%');
      content.appendChild(bar);
    }
    card.append(badge, content);
    body.appendChild(card); shown++;
  });
  if (!shown) {
    const empty = document.createElement('div'); empty.className = 'history-empty';
    empty.innerHTML = `<span class="history-empty-ico" aria-hidden="true">◇</span><p>${tx('В этом фильтре пока нет достижений.', 'achFilterEmpty')}</p>`;
    body.appendChild(empty);
  }
}
export function openHistorySection(value) {
  if (S?.resolving || S?.pendingModal && S.pendingModal !== 'gameover') { flash(tx('Сначала заверши ход и выбор наград', 'finishTurnFirst')); return false; }
  const section = el('history-section'); if (!section) return false;
  section.value = value;
  if (HISTORY_OPEN) { renderRunHistory(); return true; }
  return openRunHistory();
}
export function openAchievements() { return openHistorySection('achievements'); }
export function openRunRecords() { return openHistorySection('records'); }

export function newHistoryId() {
  return 'run-' + (window.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${++HISTORY_NONCE}-${Math.random().toString(36).slice(2)}`);
}
export function legacyHistoryId(raw, savedAt) {
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) hash = Math.imul(hash ^ raw.charCodeAt(i), 16777619);
  return `v1-${savedAt.toString(36)}-${(hash >>> 0).toString(36)}`;
}
export function readHistoryId(value) {
  saveCheck(typeof value === 'string' && /^[a-z0-9-]{6,100}$/.test(value)); return value;
}
export function emptyPretzelStats() { return { scoringChains: 0, avgTimes10: 0, maxCross: 0 }; }
export function readPretzelStats(value) {
  if (value === null) return null; // pre-statistics v1 save: the old mean is unknowable
  saveObject(value, ['scoringChains', 'avgTimes10', 'maxCross']);
  saveNumber(value.scoringChains, 0, 1e12, true); saveNumber(value.avgTimes10, 0, 360, true); saveNumber(value.maxCross, 0, 36, true);
  saveCheck(value.scoringChains ? value.avgTimes10 >= 10 && value.avgTimes10 <= value.maxCross * 10 : value.avgTimes10 === 0 && value.maxCross === 0);
  return value;
}
export function addPretzelStats(crosses) {
  const stats = S.pretzelStats;
  if (!stats || crosses <= 0) return;
  stats.avgTimes10 = Math.trunc((stats.avgTimes10 * stats.scoringChains + 10 * crosses) / (stats.scoringChains + 1));
  stats.scoringChains++; stats.maxCross = Math.max(stats.maxCross, crosses);
}
export function scoreType() { return S.mode === 'classic' ? S.difficulty : S.mode === 'sprint' ? 4 : 5; }
export function makeHistoryRecord() {
  const quarter = value => Math.floor(Math.round(value || 0) / (S.mode === 'sprint' ? 4 : 1));
  return { id: S.historyId, type: scoreType(), classId: S.classId, difficulty: S.difficulty, turn: S.turn,
    xp: quarter(S.hero.xpLevelCum), gold: quarter(S.goldEarned), upgrade: quarter(S.upgradeEarned),
    score: runScore(), kills: S.skullsKilled, won: S.won, finishedAt: Date.now(),
    skills: S.skills.map(id => ({ id, level: S.skillLevels[id] || 1 })),
    pretzel: S.mode === 'pretzel' && S.pretzelStats ? { ...S.pretzelStats } : null,
    achievements: { ...S.achievementRun.earned } };
}
export function readHistoryRecord(record, retuning = true) {
  const keys = ['id', 'type', 'classId', 'difficulty', 'turn', 'xp', 'gold', 'upgrade', 'score', 'kills', 'won', 'finishedAt', 'skills', 'pretzel'];
  saveObject(record, [...keys, 'achievements'], keys);
  if (Object.hasOwn(record, 'achievements')) readAchievementMap(record.achievements, record.difficulty);
  readHistoryId(record.id); saveNumber(record.type, 0, 5, true); saveNumber(record.difficulty, 0, 3, true);
  saveCheck(!!classDefinition(record.classId) && (record.type > 3 || record.type === record.difficulty));
  for (const key of ['turn', 'xp', 'gold', 'upgrade', 'score', 'kills']) saveNumber(record[key], 0, Number.MAX_SAFE_INTEGER, true);
  saveNumber(record.finishedAt, 0, 8640000000000000, true); saveBool(record.won);
  saveCheck(!record.won || record.type === 4 && record.turn >= 100);
  saveArray(record.skills, 4).forEach(skill => {
    saveObject(skill, ['id', 'level']); saveCheck(typeof skill.id === 'string' && Object.hasOwn(SKILL_BY_ID, skill.id) && (skill.id !== 'retune' || retuning)); saveNumber(skill.level, 1, 10, true);
  });
  saveCheck(new Set(record.skills.map(skill => skill.id)).size === record.skills.length);
  readPretzelStats(record.pretzel); saveCheck(record.type === 5 || record.pretzel === null);
  return record;
}
export function emptyRunHistory() {
  return { format: 'lunapark-raid-magitech-history', version: 1, revision: 0, records: SCORE_TYPES.map(() => []),
    classes: Object.fromEntries(CLASSES.map(cls => [cls.id, { games: 0, kills: 0, best: [0, 0, 0] }])), completed: [], last: null, achievements: emptyAchievementHistory() };
}
export function decodeRunHistory(raw) {
  saveCheck(typeof raw === 'string' && raw.length <= RUN_HISTORY_LIMIT);
  const data = JSON.parse(raw, (key, value) => { saveCheck(!['__proto__', 'constructor', 'prototype'].includes(key)); return value; });
  // Compatible history-v1 extension; a read only adds detached defaults.
  // Rankings, class totals and terminal receipts are never rebuilt/reset.
  if (!Object.hasOwn(data, 'achievements')) data.achievements = emptyAchievementHistory();
  saveObject(data, ['format', 'version', 'revision', 'records', 'classes', 'completed', 'last', 'achievements']);
  readAchievementHistory(data.achievements);
  saveCheck(data.format === 'lunapark-raid-magitech-history' && data.version === 1); saveNumber(data.revision, 0, Number.MAX_SAFE_INTEGER, true);
  const ids = [];
  saveArray(data.records, 6, 6).forEach((rows, type) => {
    saveArray(rows, 10).forEach((row, i) => {
      readHistoryRecord(row); saveCheck(row.type === type && (!i || rows[i - 1].score >= row.score)); ids.push(row.id);
    });
  });
  saveCheck(new Set(ids).size === ids.length);
  saveObject(data.classes, CLASSES.map(cls => cls.id));
  Object.values(data.classes).forEach(stats => {
    saveObject(stats, ['games', 'kills', 'best']);
    saveNumber(stats.games, 0, Number.MAX_SAFE_INTEGER, true); saveNumber(stats.kills, 0, Number.MAX_SAFE_INTEGER, true);
    saveArray(stats.best, 3, 3).forEach(n => saveNumber(n, 0, Number.MAX_SAFE_INTEGER, true));
  });
  saveArray(data.completed, 512).forEach(readHistoryId); saveCheck(new Set(data.completed).size === data.completed.length);
  if (data.last !== null) {
    saveObject(data.last, ['type', 'index', 'id']); saveNumber(data.last.type, 0, 5, true); saveNumber(data.last.index, 0, 9, true); readHistoryId(data.last.id);
    saveCheck(data.records[data.last.type][data.last.index]?.id === data.last.id);
  }
  return data;
}
export function historyStatus(state, message) {
  HISTORY_STATUS = { state, message };
  for (const id of ['picker-history-status', 'history-status', 'run-history-status', 'progress-status']) {
    const node = el(id); if (!node) continue;
    const achievements = el('history-section')?.value === 'achievements';
    const short = achievements ? {
      saved: tx('Прогресс сохранён.', 'histShortAchSaved'),
      empty: tx('Пока ничего не открыто.', 'histShortAchEmpty'),
      unavailable: tx('Прогресс пока не записан. Разреши хранилище и повтори запись.', 'histShortAchUnavail'),
      conflict: tx('История изменилась в другой вкладке. Повтори запись или обнови страницу.', 'histShortAchConflict'),
      invalid: tx('История повреждена или несовместима. Она не перезаписана.', 'histShortAchInvalid'),
    }[state]
      : {
        saved: tx('История сохранена.', 'histShortSaved'),
        empty: tx('Рекордов пока нет.', 'histShortEmpty'),
      }[state];
    node.textContent = id === 'history-status' && short ? short : message;
    if (['picker-history-status', 'progress-status', 'history-status'].includes(id)) node.hidden = !['invalid', 'unavailable', 'conflict'].includes(state);
  }
  const retry = el('history-retry'); if (retry) retry.hidden = !hasPendingProgress();
}
let VALIDATED_HISTORY_RAW = null;
let VALIDATED_HISTORY_NORM = null;
export function readRunHistory() {
  let raw;
  try { raw = profileStorage.getItem(RUN_HISTORY_KEY); }
  catch (e) { historyStatus('unavailable', tx('Рекорды и статистика недоступны: браузер запретил чтение хранилища.', 'histReadFail')); return null; }
  try {
    let data;
    if (raw === null) {
      data = emptyRunHistory();
    } else if (raw === VALIDATED_HISTORY_RAW && VALIDATED_HISTORY_NORM) {
      data = JSON.parse(VALIDATED_HISTORY_NORM);
    } else {
      data = decodeRunHistory(raw);
      VALIDATED_HISTORY_RAW = raw;
      VALIDATED_HISTORY_NORM = JSON.stringify(data);
    }
    if (!hasPendingProgress()) historyStatus(
      raw === null ? 'empty' : 'saved',
      raw === null
        ? tx('Рекордов пока нет. Они появятся после завершённого забега.', 'histEmptyDefault')
        : tx('Рекорды и статистика сохраняются локально и синхронизируются в облаке.', 'histSavedBrowser'),
    );
    return { raw, data };
  } catch (e) { VALIDATED_HISTORY_RAW = null; VALIDATED_HISTORY_NORM = null; historyStatus('invalid', tx('История повреждена или несовместима. Она не перезаписана; настройки мехов и активный забег не затронуты.', 'histCorrupt')); return null; }
}
export function recordFinishedRun(record) {
  HISTORY_PENDING = record;
  if (!ownsRunSlot()) { historyStatus('conflict', tx('Результат не записан: сохранение изменилось в другой вкладке. Обнови страницу.', 'histConflictResult')); return false; }
  const stored = readRunHistory(); if (!stored) return false;
  const data = stored.data;
  if (data.completed.includes(record.id) || data.records.some(rows => rows.some(row => row.id === record.id))) {
    ACHIEVEMENT_PENDING.delete(record.id);
    HISTORY_PENDING = null; historyStatus('saved', tx('Результат уже записан. Рекорды и статистика не дублируются.', 'histAlreadySaved')); return true;
  }
  try {
    readHistoryRecord(record);
    const before = { ...data.achievements.progress };
    mergeAchievementProgress(data, record.id, record.achievements || {});
    data.achievements.runs = data.achievements.runs.filter(run => run.id !== record.id);
    const rows = data.records[record.type];
    const lower = rows.findIndex(row => row.score < record.score);
    // Classic quirk: even a new lowest score replaces the tenth entry.
    const index = Math.min(lower < 0 ? rows.length : lower, 9);
    rows.splice(index, 0, record); if (rows.length > 10) rows.pop();
    const stats = data.classes[record.classId]; stats.games++; stats.kills += record.kills;
    if (record.type >= 1 && record.type <= 3) stats.best[record.type - 1] = Math.max(stats.best[record.type - 1], record.score);
    data.completed.push(record.id); data.completed = data.completed.slice(-512);
    data.last = { type: record.type, index, id: record.id }; data.revision++;
    const raw = JSON.stringify(data); decodeRunHistory(raw);
    if (profileStorage.getItem(RUN_HISTORY_KEY) !== stored.raw) {
      historyStatus('conflict', tx('История изменилась в другой вкладке. Нажми «Повторить запись», не запускай два забега одновременно.', 'histConflictTwoRuns')); return false;
    }
    profileStorage.setItem(RUN_HISTORY_KEY, raw);
    ACHIEVEMENT_PENDING.delete(record.id);
    announceAchievements(before, data.achievements.progress);
    HISTORY_PENDING = null; historyStatus('saved', tx('Результат записан в рекорды и статистику меха.', 'histRecorded'));
    const runMeta = (S && S.historyId === record.id)
      ? {
          seed: Number(S.seed || 0) >>> 0,
          region: RUN_REGION || 'earth',
          classConfig: S.classConfig || null,
          specialRoster: getRunSpecialRoster(),
        }
      : null;
    enqueueCloudRun(record, runMeta);
    scheduleCloudProfileSync(300);
    return true;
  } catch (e) { historyStatus('unavailable', tx('Результат пока не записан. Разреши хранилище, освободи место и нажми «Повторить запись» в рекордах.', 'histWriteFail')); return false; }
}
export function retryRunHistory() {
  if (HISTORY_PENDING && !recordFinishedRun(HISTORY_PENDING)) return false;
  rememberAchievementProgress(true);
  return flushAchievementProgress() && !!readRunHistory();
}
export function appendHistoryHint(body, title, text) {
  const hint = document.createElement('details'); hint.className = 'history-hint';
  const summary = document.createElement('summary'); summary.textContent = title; hint.appendChild(summary);
  const note = document.createElement('p'); note.textContent = text + tx(' Прогресс и рекорды автоматически синхронизируются в облаке для аккаунта Telegram.', 'histCloudNote');
  hint.appendChild(note); body.appendChild(hint);
}
export function syncHistoryControlsUi() {
  const sectionVal = el('history-section')?.value || 'records';
  const typeVal = el('history-type')?.value || '1';
  const filterVal = el('achievement-filter')?.value || 'all';
  const baseMeta = HISTORY_SECTION_META[sectionVal] || HISTORY_SECTION_META.records;
  const locMeta = tData(null, 'HISTORY_META')?.[sectionVal];
  const title = el('history-title'); if (title) title.textContent = locMeta?.title || baseMeta.title;
  const headIcon = el('history-head-icon'); if (headIcon) headIcon.innerHTML = baseMeta.icon;
  const rulesBox = el('history-rules-box'); if (rulesBox) rulesBox.innerHTML = locMeta?.rules || baseMeta.rules;
  const tabs = el('history-section-tabs');
  if (tabs) tabs.querySelectorAll('[data-history-section]').forEach(btn => {
    const on = btn.dataset.historySection === sectionVal;
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const typeChips = el('history-type-chips');
  if (typeChips) {
    typeChips.hidden = sectionVal !== 'records' && sectionVal !== 'leaderboard';
    typeChips.querySelectorAll('[data-history-type]').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.historyType === String(typeVal));
    });
  }
  const periodChips = el('lb-period-chips');
  if (periodChips) {
    periodChips.hidden = sectionVal !== 'leaderboard';
    const curPeriod = getLeaderboardPeriod();
    periodChips.querySelectorAll('[data-lb-period]').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.lbPeriod === curPeriod);
    });
  }
  const achChips = el('achievement-filter-chips');
  if (achChips) {
    achChips.hidden = sectionVal !== 'achievements';
    achChips.querySelectorAll('[data-ach-filter]').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.achFilter === String(filterVal));
    });
  }
}
export function formatHistoryDate(ts) {
  try {
    return new Date(ts).toLocaleDateString(langLocale(), { day: '2-digit', month: '2-digit', year: '2-digit' });
  } catch (e) { return ''; }
}


// Cross-module state setters
export function set_RUN_SAVE_BASE(v) { RUN_SAVE_BASE = v; return RUN_SAVE_BASE; }
export function inc_RUN_SAVE_BASE() { return RUN_SAVE_BASE++; }
export function set_HISTORY_FOCUS(v) { HISTORY_FOCUS = v; return HISTORY_FOCUS; }
export function inc_HISTORY_FOCUS() { return HISTORY_FOCUS++; }
export function set_HISTORY_OPEN(v) { HISTORY_OPEN = v; return HISTORY_OPEN; }
export function inc_HISTORY_OPEN() { return HISTORY_OPEN++; }
export function set_SKULL_UID(v) { SKULL_UID = v; return SKULL_UID; }
export function inc_SKULL_UID() { return SKULL_UID++; }
export function set_S(v) { S = v; return S; }
export function inc_S() { return S++; }
export function set_RESOURCE_BATCH(v) { RESOURCE_BATCH = v; return RESOURCE_BATCH; }
export function inc_RESOURCE_BATCH() { return RESOURCE_BATCH++; }
export function set_AFTER_ARRIVALS(v) { AFTER_ARRIVALS = v; return AFTER_ARRIVALS; }
export function inc_AFTER_ARRIVALS() { return AFTER_ARRIVALS++; }
export function set_SCHEDULED_STEP(v) { SCHEDULED_STEP = v; return SCHEDULED_STEP; }
export function inc_SCHEDULED_STEP() { return SCHEDULED_STEP++; }
export function set_ACTION_TIMER(v) { ACTION_TIMER = v; return ACTION_TIMER; }
export function inc_ACTION_TIMER() { return ACTION_TIMER++; }
export function set_DRAINING_ARRIVALS(v) { DRAINING_ARRIVALS = v; return DRAINING_ARRIVALS; }
export function inc_DRAINING_ARRIVALS() { return DRAINING_ARRIVALS++; }
export function set_RUN_ID(v) { RUN_ID = v; return RUN_ID; }
export function inc_RUN_ID() { return RUN_ID++; }
export function set_SCROLL_LABEL_TIMER(v) { SCROLL_LABEL_TIMER = v; return SCROLL_LABEL_TIMER; }
export function inc_SCROLL_LABEL_TIMER() { return SCROLL_LABEL_TIMER++; }
export function set_ACTIVE_SAVE_MODE(v) { ACTIVE_SAVE_MODE = v; return ACTIVE_SAVE_MODE; }
export function inc_ACTIVE_SAVE_MODE() { return ACTIVE_SAVE_MODE++; }
export function set_FINISHED_RECORD(v) { FINISHED_RECORD = v; return FINISHED_RECORD; }
export function inc_FINISHED_RECORD() { return FINISHED_RECORD++; }
export function set_SAVE_TIMER(v) { SAVE_TIMER = v; return SAVE_TIMER; }
export function inc_SAVE_TIMER() { return SAVE_TIMER++; }
export function set_SAVE_CONFLICT(v) { SAVE_CONFLICT = v; return SAVE_CONFLICT; }
export function inc_SAVE_CONFLICT() { return SAVE_CONFLICT++; }
export function set_NEW_RUN_REQUEST(v) { NEW_RUN_REQUEST = v; return NEW_RUN_REQUEST; }
export function inc_NEW_RUN_REQUEST() { return NEW_RUN_REQUEST++; }
export function set_CHAIN_REFILL(v) { CHAIN_REFILL = v; return CHAIN_REFILL; }
export function inc_CHAIN_REFILL() { return CHAIN_REFILL++; }
export function set_SCROLL_LABEL_DEADLINE(v) { SCROLL_LABEL_DEADLINE = v; return SCROLL_LABEL_DEADLINE; }
export function inc_SCROLL_LABEL_DEADLINE() { return SCROLL_LABEL_DEADLINE++; }
